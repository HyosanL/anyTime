package app.rokafa.anytime

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.text.Normalizer

// Existing service reads. Never retry a denied callable on a different interface.
internal class ExistingReads(private val project: String, private val key: String,
                             private val token: String, private val post: Post) {
    private val root = "projects/$project/databases/(default)/documents"
    private val api = "https://firestore.googleapis.com/v1/$root"
    private var stamp: String? = null
    private fun id(value: String) = value.also {
        require(it.isNotBlank() && it.length <= 256 && '/' !in it && it != "." && it != "..")
    }
    private fun send(url: String, body: JSONObject, auth: String? = token): JSONObject {
        val (status, json) = post(url, auth, body)
        if (status != 200 || json.has("error")) throw MemberError(when {
            json.optJSONObject("error")?.optString("status") == "FAILED_PRECONDITION" -> Issue.ELIGIBILITY
            status == 401 || auth == null -> Issue.SESSION
            status == 403 -> Issue.RESTRICTED
            status == 429 -> Issue.BUSY
            else -> Issue.NETWORK
        })
        return json
    }
    private fun call(name: String, payload: JSONObject) =
        send("https://asia-northeast3-$project.cloudfunctions.net/$name", JSONObject().put("data", payload))
    fun authorize(): String {
        val users = send("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=$key",
            JSONObject().put("idToken", token), null).getJSONArray("users")
        if (users.length() != 1 || users.getJSONObject(0).optBoolean("disabled")) throw MemberError(Issue.SESSION)
        // Empty query runs the existing requireActive gate without searching for other users.
        check(call("searchSharedUsers", JSONObject().put("q", "")).getJSONArray("result").length() == 0)
        return id(users.getJSONObject(0).getString("localId"))
    }

    private fun decode(field: JSONObject): Any = when {
        field.has("stringValue") -> field.getString("stringValue")
        field.has("integerValue") -> field.getLong("integerValue")
        field.has("booleanValue") -> field.getBoolean("booleanValue")
        field.has("mapValue") -> fields(field.getJSONObject("mapValue").optJSONObject("fields"))
        field.has("arrayValue") -> {
            val values = field.getJSONObject("arrayValue").optJSONArray("values") ?: JSONArray()
            JSONArray(List(values.length()) { decode(values.getJSONObject(it)) })
        }
        else -> JSONObject.NULL
    }
    private fun fields(values: JSONObject?): JSONObject {
        val out = JSONObject()
        if (values != null) for (name in values.keys()) out.put(name, decode(values.getJSONObject(name)))
        return out
    }
    private fun read(path: String, data: JSONObject): List<JSONObject> {
        if (stamp != null) data.put("readTime", stamp)
        val results = send(api + path, data).getJSONArray("rows")
        return (0 until results.length()).mapNotNull { i ->
            val row = results.getJSONObject(i)
            if (stamp == null) stamp = row.getString("readTime")
            val doc = row.optJSONObject("found") ?: row.optJSONObject("document") ?: return@mapNotNull null
            val name = doc.getString("name")
            require(name.startsWith("$root/"))
            fields(doc.optJSONObject("fields")).put("_id", id(name.substringAfterLast('/')))
        }
    }
    private fun docs(paths: List<String>, mask: String): List<JSONObject> {
        if (paths.isEmpty()) return emptyList()
        require(paths.size <= 100)
        val many = paths.distinct().map { "$root/$it" }
        return read(":batchGet", JSONObject().put("documents", JSONArray(many))
            .put("mask", JSONObject().put("fieldPaths", JSONArray(mask.split(',')))))
    }
    private fun query(path: String, limit: Int, mask: String, filter: String? = null,
                      value: Any = true, order: String? = null): List<JSONObject> {
        val parent = path.substringBeforeLast('/', "")
        val q = JSONObject().put("from", JSONArray().put(JSONObject().put("collectionId", path.substringAfterLast('/'))))
            .put("select", JSONObject().put("fields", JSONArray(mask.split(',').map { JSONObject().put("fieldPath", it) })))
            .put("limit", limit)
        if (filter != null) q.put("where", JSONObject().put("fieldFilter", JSONObject()
            .put("field", JSONObject().put("fieldPath", filter)).put("op", "EQUAL")
            .put("value", JSONObject().put(if (value is String) "stringValue" else "booleanValue", value))))
        if (order != null) q.put("orderBy", JSONArray().put(JSONObject().put("field", JSONObject().put("fieldPath", order))
            .put("direction", "DESCENDING")))
        return read((if (parent.isEmpty()) "" else "/$parent") + ":runQuery", JSONObject().put("structuredQuery", q))
    }
    private fun activeTables(uid: String): Pair<JSONObject, List<JSONObject>> {
        val sem = query("semesters", 2, "year,term", "isCurrent").single()
        val list = query("users/$uid/timetables", 101, "year,term,name,isPrimary")
        require(list.size <= 100)
        return sem to list.filter { it.getInt("year") == sem.getInt("year") && it.getInt("term") == sem.getInt("term") }
    }
    fun day(selected: Int?): Today {
        val uid = authorize()
        val profile = docs(listOf("users/$uid"), "ttPublic").single()
        val (sem, tables) = activeTables(uid)
        val clock = Instant.parse(requireNotNull(stamp)).atZone(ZoneId.of("Asia/Seoul"))
        val day = selected ?: clock.dayOfWeek.value
        require(day in 1..7)
        val minute = clock.hour * 60 + clock.minute
        val sharing = profile.optBoolean("ttPublic")
        val primary = tables.filter { it.optBoolean("isPrimary") }
        if (primary.isEmpty()) return Today(emptyList(), minute, day == clock.dayOfWeek.value, sharing)
        val table = primary.single().getString("_id")
        val label = (primary.single().opt("name") as? String)?.trim().orEmpty().ifBlank { "이번 학기 시간표" }
        val path = "users/$uid/timetables/$table"
        val entries = query("$path/entries", 101, "sectionId")
        val custom = query("$path/customClasses", 201, "day,title,room,startMin,endMin")
        require(entries.size <= 100 && custom.size <= 200)
        val sections = docs(entries.map { "sections/" + it.getString("_id") }, "year,term,courseCode,sectionTimes")
        require(sections.size == entries.size)
        val slots = sections.filter { it.getInt("year") == sem.getInt("year") && it.getInt("term") == sem.getInt("term") }
            .flatMap { section ->
                val times = section.optJSONArray("sectionTimes") ?: JSONArray()
                List(times.length()) { times.getJSONObject(it) }.filter { it.getInt("dayOfWeek") in 1..7 }
                    .map { id(section.getString("courseCode")) to it }
            }
        val courses = docs(slots.map { "courses/" + it.first }.distinct(), "name").associateBy { it.getString("_id") }
        val periods = docs(slots.flatMap { listOf(it.second.getInt("startPeriod"), it.second.getInt("endPeriod")) }
            .distinct().map { "periods/$it" }, "startTime,endTime").associateBy { it.getString("_id").toInt() }
        fun minutes(value: String): Int {
            val parts = value.split(':')
            val hour = parts.first().toInt()
            val min = parts[1].toInt()
            require(hour in 0..24 && min in 0..59)
            return hour * 60 + min
        }
        val blocks = slots.map { (code, slot) ->
            Block(slot.getInt("dayOfWeek"), minutes(periods.getValue(slot.getInt("startPeriod")).getString("startTime")),
                minutes(periods.getValue(slot.getInt("endPeriod")).getString("endTime")),
                courses[code]?.getString("name") ?: code, slot.optString("room", ""))
        } + custom.filter { it.getInt("day") in 1..7 }.map {
            Block(it.getInt("day"), it.getInt("startMin"), it.getInt("endMin"), it.getString("title"), it.optString("room", ""))
        }
        val merged = mutableListOf<Block>()
        for (row in blocks.sortedWith(compareBy<Block> { it.day }.thenBy { it.startMin })) {
            require(row.startMin in 0 until row.endMin && row.endMin <= 1440)
            val prior = merged.lastOrNull()
            if (prior != null && row.day == prior.day && row.subject == prior.subject && row.startMin - prior.endMin <= 20)
                merged[merged.lastIndex] = prior.copy(endMin = maxOf(prior.endMin, row.endMin), room = prior.room.ifEmpty { row.room })
            else merged.add(row)
        }
        return requireNotNull(today(Access.OWNER, day, minute) { merged })
            .copy(isToday = day == clock.dayOfWeek.value, sharing = sharing, editor = Editor(table, day, emptyList()),
                week = merged, tableLabel = label, serverDay = clock.dayOfWeek.value)
    }
    private fun clean(text: String) = Normalizer.normalize(text, Normalizer.Form.NFKC)
        .replace(Regex("[\\u200b-\\u200f\\u202a-\\u202e\\ufeff]"), "")
        .replace(Regex("(?i)(?:\\+82[ .-]?1[016789]|01[016789])[ .-]?\\d{3,4}[ .-]?\\d{4}|[\\w.+-]+@[\\w.-]+\\.[a-z]{2,}"), "[연락처 숨김]")
    private fun title(row: JSONObject, fallback: String) =
        if (row.isNull("title")) fallback else row.optString("title").ifBlank { fallback }

    private fun community() {
        val config = docs(listOf("config/app"), "boardOpen,boardEnabled").single()
        if (!config.optBoolean("boardOpen", config.optBoolean("boardEnabled", true))) throw MemberError(Issue.RESTRICTED)
    }

    private fun boardPost(postId: String): JSONObject {
        require(boardPostId.matches(postId))
        val result = call("getPost", JSONObject().put("postId", postId).put("view", false))
            .optJSONObject("result") ?: throw MemberError(Issue.RESTRICTED)
        require(result.get("id") == postId)
        return result
    }

    // Only the existing mode uses this. Full mode must keep mobileLibrary's hidden-post check.
    fun imageKey(id: String, index: Int): String {
        require(index in 0..9 && boardPostId.matches(id))
        authorize()
        community()
        val images = boardPost(id).getJSONArray("images")
        require(images.length() in 1..10)
        val key = images.getJSONObject(index).get("objectKey")
        require(key is String && boardObjectKey.matches(key))
        return key
    }

    fun library(action: String, value: String?): LibraryPage {
        val uid = authorize()
        fun item(row: JSONObject, title: String, detail: String = "", selected: Boolean = false) =
            LibraryItem(row.getString("_id"), clean(title), clean(detail), selected, 0, null)
        if (action == "tables") {
            val (sem, list) = activeTables(uid)
            return LibraryPage(sem.getInt("year").toString() + "_" + sem.getInt("term"), list.map {
                item(it, it.optString("name", "시간표"), selected = it.optBoolean("isPrimary"))
            })
        }
        community()
        val rows = when (action) {
            "boards" -> query("boards", 40, "name", order = "lastActivityAt").map { item(it, it.getString("name")) }
            "posts" -> query("boardPosts", 30, "title,content,commentCount", "boardId", id(requireNotNull(value)), "createdAt").map {
                item(it, title(it, it.optString("content")).take(100), "댓글 " + it.optInt("commentCount"))
            }
            "thread" -> {
                val postId = id(requireNotNull(value))
                val main = boardPost(postId)
                val comments = query("boardPosts/$postId/comments", 30, "content,parentId", order = "createdAt")
                listOf(item(main.put("_id", postId), title(main, "게시글"), main.getString("content"))
                    .copy(attachments = main.optJSONArray("images")?.length()?.takeIf { it in 1..10 } ?: 0)) +
                    comments.reversed().map { item(it, if (it.isNull("parentId")) "댓글" else "답글", it.getString("content")) }
            }
            else -> throw MemberError(Issue.RESTRICTED)
        }
        return LibraryPage("", rows)
    }
}

internal val boardPostId = Regex("""[\p{L}\p{N}_()-][\p{L}\p{N}_.()-]{0,127}""")
internal val boardObjectKey = Regex("""board/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[a-z0-9]{1,12})?""")
