package app.rokafa.anytime

import org.json.JSONObject
import java.net.URL
import javax.net.ssl.HttpsURLConnection

enum class Issue(val messageKo: String) {
    RESTRICTED("이용 권한이 없거나 삭제된 항목입니다."),
    SIGNUP("가입 코드와 허용 구역, 아이디를 확인해 주세요."),
    EXISTS("이미 사용 중인 아이디입니다."),
    RECOVERY("아이디와 복구 코드를 확인해 주세요. 발급이 제한된 계정은 지원팀에 문의하세요."),
    LOGIN("아이디와 비밀번호를 확인해 주세요."),
    SESSION("로그인이 만료되었습니다. 다시 로그인해 주세요."),
    ELIGIBILITY("회원 자격 재확인이 필요합니다."),
    LOCATION("위치 권한과 허용 구역을 확인해 주세요."),
    DENIED("시간표를 볼 권한이 없습니다."),
    CONFLICT("다른 수업과 시간이 겹칩니다."),
    STALE("시간표가 바뀌었습니다. 돌아가서 다시 선택해 주세요."),
    BUSY("요청이 많습니다. 잠시 후 다시 시도해 주세요."),
    NETWORK("연결을 확인하고 다시 시도해 주세요.")
}

class MemberError(val issue: Issue) : Exception()
typealias Post = (String, String?, JSONObject) -> Pair<Int, JSONObject>

private fun postJson(endpoint: String, token: String?, body: JSONObject): Pair<Int, JSONObject> {
    val connection = URL(endpoint).openConnection() as HttpsURLConnection
    try {
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        connection.connectTimeout = 10000
        connection.readTimeout = 15000
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json")
        if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
        connection.outputStream.use { it.write(body.toString().toByteArray()) }
        val status = connection.responseCode
        val stream = if (status == 200) connection.inputStream else connection.errorStream
        val response = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
        return status to if (response.trimStart().startsWith("[")) JSONObject().put("rows", org.json.JSONArray(response))
            else JSONObject(response)
    } finally {
        connection.disconnect()
    }
}

data class CourseKey(val code: String, val year: Int, val term: Int, val number: Int)
data class LibraryItem(val id: String, val title: String, val detail: String, val selected: Boolean, val attachments: Int, val course: CourseKey? = null)
data class LibraryPage(val semester: String, val items: List<LibraryItem>, val table: String = "")
data class Custom(val id: String, val version: String, val title: String, val room: String,
                  val startMin: Int, val endMin: Int)
data class Editor(val table: String, val day: Int, val items: List<Custom>)
data class Draft(val title: String, val room: String, val start: String, val end: String)

private fun clockValue(text: String): Int {
    require(Regex("([01]?[0-9]|2[0-3]):[0-5][0-9]|24:00").matches(text))
    return text.substringBefore(':').toInt() * 60 + text.substringAfter(':').toInt()
}

class Member(val token: String, val uid: String, val name: String)

private fun cleanCode(code: String) = code.replace("-", "").replace(" ", "").uppercase()

fun validInput(name: String, secret: String, again: String, code: String, join: Boolean): Boolean =
    name.trim().matches(Regex("[A-Za-z0-9_]{3,20}")) && secret.length in 8..128 && secret == again &&
        cleanCode(code).matches(if (join) Regex("[A-Z0-9]+") else Regex("[A-F0-9]{32}"))

fun acceptChange(data: Map<String, String>, session: String, now: Long, delivered: Long = 0): Boolean =
    session.isNotBlank() && data["session"] == session && data["kind"] == "scheduleChanged" &&
        (data["until"]?.toLongOrNull() ?: 0) in (maxOf(now, delivered) + 1)..(now + 120000)

internal enum class RequestKind { API, AUTH, FILE, PUSH }

class MemberApi(private val project: String, private val clientKey: String, private val transport: Post = ::postJson, val existing: Boolean = false) {
    internal var measure: ((RequestKind, Boolean, Long) -> Unit)? = null
    private fun post(url: String, token: String?, body: JSONObject): Pair<Int, JSONObject> {
        val report = measure ?: return transport(url, token, body)
        val kind = when {
            url.startsWith("https://identitytoolkit.googleapis.com/") -> RequestKind.AUTH
            url.endsWith("/setNativePush") -> RequestKind.PUSH
            body.optJSONObject("data")?.optString("action") == "image" -> RequestKind.FILE
            else -> RequestKind.API
        }
        val start = System.nanoTime()
        var ok = false
        try {
            return transport(url, token, body).also { ok = it.first == 200 && !it.second.has("error") }
        } finally {
            report(kind, ok, (System.nanoTime() - start) / 1000000)
        }
    }
    init {
        require(project.matches(Regex("[a-z][a-z0-9-]{4,28}[a-z0-9]")))
        require(clientKey.matches(Regex("[A-Za-z0-9_-]+")))
    }

    private fun accountRequest(action: String, data: JSONObject, token: String? = null): JSONObject {
        val (status, body) = post("https://asia-northeast3-$project.cloudfunctions.net/$action",
            token, JSONObject().put("data", data))
        if (status != 200 || body.has("error")) {
            val reason = body.optJSONObject("error")?.optString("status")
            throw MemberError(when {
                status == 429 -> Issue.BUSY
                status == 401 -> Issue.SESSION
                status >= 500 -> Issue.NETWORK
                action == "signup" && reason == "ALREADY_EXISTS" -> Issue.EXISTS
                action == "signup" -> Issue.SIGNUP
                reason == "FAILED_PRECONDITION" -> Issue.ELIGIBILITY
                else -> Issue.RECOVERY
            })
        }
        return body.getJSONObject("result")
    }

    fun signup(name: String, password: String, code: String, lat: Double, lng: Double) {
        require(validInput(name, password, password, code, true))
        require(lat in -90.0..90.0 && lng in -180.0..180.0)
        val data = JSONObject().put("username", name.trim()).put("password", password)
            .put("code", cleanCode(code)).put("lat", lat).put("lng", lng)
        check(accountRequest("signup", data).getString("status") == "OK")
    }

    fun issue(member: Member, fresh: Member): String {
        if (member.uid != fresh.uid || member === fresh) throw MemberError(Issue.SESSION)
        val result = accountRequest("issueMobileRecovery", JSONObject(), fresh.token)
        return result.getString("code").also { check(it.matches(Regex("[A-F0-9]{32}"))) }
    }

    fun reset(name: String, password: String, code: String) {
        require(validInput(name, password, password, code, false))
        val data = JSONObject().put("username", name.trim()).put("password", password).put("code", cleanCode(code))
        check(accountRequest("recoverMobileAccount", data).getString("status") == "OK")
    }

    fun login(username: String, password: String): Member {
        val name = username.trim()
        if (!name.matches(Regex("[A-Za-z0-9_]{3,20}")) || password.isEmpty()) throw MemberError(Issue.LOGIN)
        val (status, body) = post("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=$clientKey",
            null, JSONObject().put("email", name.lowercase() + "@anytime.app")
                .put("password", password).put("returnSecureToken", true))
        if (status != 200) throw MemberError(when (status) {
            400 -> Issue.LOGIN
            429 -> Issue.BUSY
            else -> Issue.NETWORK
        })
        val token = body.getString("idToken")
        val uid = body.getString("localId")
        require(token.isNotBlank() && uid.isNotBlank() && !body.isNull("localId") && !body.isNull("idToken"))
        return Member(token, uid, name)
    }

    private fun service(token: String, route: String, input: JSONObject): JSONObject {
        val (status, body) = post("https://asia-northeast3-$project.cloudfunctions.net/$route",
            token, JSONObject().put("data", input))
        if (status != 200 || body.has("error")) throw MemberError(when (status) {
            401 -> Issue.SESSION
            429 -> Issue.BUSY
            403, 404 -> Issue.RESTRICTED
            else -> Issue.NETWORK
        })
        return body.getJSONObject("result")
    }

    fun library(token: String, action: String, id: String?): LibraryPage {
        require(action in listOf("boards", "tables", "posts", "thread", "search", "sections", "reviews"))
        require((id != null) == (action !in listOf("boards", "tables")))
        if (existing) return ExistingReads(project, clientKey, token, ::post).library(action, id)
        val result = service(token, "mobileLibrary", JSONObject().put("action", action).put(if (action == "search") "name" else "id", id))
        val rows = result.getJSONArray("items")
        val items = List(rows.length()) { index ->
            val row = rows.getJSONObject(index)
            LibraryItem(row.getString("id"), row.getString("title"), row.optString("detail"),
                row.optBoolean("selected"), row.optInt("attachments"), row.optJSONObject("course")?.let { c ->
                    CourseKey(c.getString("courseCode"), c.getInt("year"), c.getInt("term"), c.getInt("sectionNo"))
                })
        }
        if (action == "thread") require(items.first().id == id)
        return LibraryPage(result.optString("semester"), items, result.optString("table"))
    }

    fun changeSection(token: String, table: String, item: LibraryItem) {
        require(table.isNotBlank())
        val input = JSONObject().put("action", if (item.selected) "drop" else "enroll")
            .put("table", table).put("id", item.id)
        check(service(token, "mobileLibrary", input).getBoolean("ok"))
    }

    fun review(token: String, course: CourseKey, stars: Int, text: String, password: String) {
        require(stars in 1..5 && text.isNotBlank() && text.length <= 3000 && password.isNotBlank() && password.length in 8..16)
        val input = JSONObject().put("courseCode", course.code).put("year", course.year).put("term", course.term)
            .put("sectionNo", course.number).put("overall", stars).put("courseComment", text).put("postPassword", password)
        check(service(token, "createReview", input).getString("id").isNotBlank())
    }

    fun moderateReview(token: String, id: String, password: String?) {
        val input = JSONObject().put("id", id)
        if (password == null) check(service(token, "reportReview", input).getString("status") in listOf("OK", "DELETED", "ALREADY"))
        else {
            require(password.isNotBlank())
            check(service(token, "deleteReview", input.put("postPassword", password)).getBoolean("deleted"))
        }
    }

    fun image(token: String, id: String, index: Int): ByteArray = requireNotNull(imageVersion(token, id, index, null).second)

    fun imageVersion(token: String, id: String, index: Int, previous: String?): Pair<String?, ByteArray?> {
        require(index in 0..9)
        val input = JSONObject().put("action", "image").put("id", id).put("index", index)
        if (previous != null) input.put("etag", previous)
        val result = service(token, "mobileLibrary", input)
        val tag = result.optString("etag").takeIf { it.matches(Regex("[0-9a-f]{32}")) }
        if (result.optBoolean("unchanged")) {
            require(tag != null && tag == previous)
            return tag to null
        }
        val encoded = result.getString("image")
        require(encoded.length <= 2796204)
        return tag to java.util.Base64.getDecoder().decode(encoded).also { require(it.size in 1..2097152) }
    }

    fun push(token: String, session: String, device: String?) {
        val input = JSONObject().put("session", session).put("device", device)
        check(service(token, "setNativePush", input).getBoolean("ok"))
    }

    fun hide(token: String, id: String?) {
        val input = JSONObject().put("action", if (id == null) "unhide" else "hide").put("id", id)
        check(service(token, "mobileLibrary", input).getBoolean("ok"))
    }

    fun changeTable(token: String, semester: String, id: String?, name: String?) {
        require(semester.isNotBlank() && (id == null) != (name == null))
        val input = JSONObject().put("action", if (id == null) "create" else "select")
            .put("semester", semester).put("id", id).put("name", name)
        check(service(token, "mobileLibrary", input).getBoolean("ok"))
    }

    internal fun friendCall(token: String, route: String, data: JSONObject): Any {
        require(existing && token.isNotEmpty() && route in setOf("getSharedGallery", "searchSharedUsers"))
        val (status, response) = post("https://asia-northeast3-$project.cloudfunctions.net/$route",
            token, JSONObject().put("data", data))
        if (status != 200 || response.has("error")) throw MemberError(when (status) {
            401 -> Issue.SESSION
            403 -> Issue.RESTRICTED
            429 -> Issue.BUSY
            else -> Issue.NETWORK
        })
        return response.getJSONArray("result")
    }

    internal fun campusReads(token: String): (JSONObject) -> org.json.JSONArray {
        require(existing && token.isNotBlank())
        ExistingReads(project, clientKey, token, ::post).authorize()
        return { query ->
            val (status, response) = post("https://firestore.googleapis.com/v1/projects/$project/databases/(default)/documents:runQuery", token, query)
            if (status != 200 || response.has("error")) throw MemberError(when (status) {
                401 -> Issue.SESSION
                403 -> Issue.RESTRICTED
                429 -> Issue.BUSY
                else -> Issue.NETWORK
            })
            response.getJSONArray("rows")
        }
    }

    fun existingImage(token: String, id: String, index: Int): String {
        require(existing && index in 0..9)
        return ExistingReads(project, clientKey, token, ::post).imageKey(id, index)
    }

    fun publish(token: String, parent: String, comment: Boolean, content: String, password: String,
                imageKeys: List<String> = emptyList()) {
        require(imageKeys.size <= 10 && (!comment || imageKeys.isEmpty()))
        require(imageKeys.distinct().size == imageKeys.size && imageKeys.all { it.matches(Regex("board/[a-f0-9-]{36}[.a-z0-9]{0,40}")) })
        require(content.isNotBlank() && content.length <= 3000 && password.length in 8..16)
        val input = JSONObject().put(if (comment) "postId" else "boardId", parent)
            .put("content", content).put("postPassword", password)
        if (imageKeys.isNotEmpty()) input.put("imageKeys", org.json.JSONArray(imageKeys))
        check(service(token, if (comment) "createComment" else "createPost", input).getString("id").isNotBlank())
    }

    fun reportPost(token: String, id: String) {
        val input = JSONObject().put("postId", id).put("kind", "report")
        check(service(token, "boardReact", input).getString("status") in listOf("OK", "DELETED", "ALREADY"))
    }

    fun deleteText(token: String, postId: String, commentId: String?, password: String) {
        require(password.isNotBlank())
        val input = JSONObject().put("postId", postId).put("commentId", commentId).put("postPassword", password)
        check(service(token, if (commentId == null) "deletePost" else "deleteComment", input).getBoolean("deleted"))
    }

    fun reauthenticate(member: Member, password: String): Member {
        val fresh = login(member.name, password)
        if (member.uid != fresh.uid) throw MemberError(Issue.SESSION)
        return fresh
    }

    fun changePassword(member: Member, current: String, password: String) {
        require(current.isNotEmpty() && password.length in 8..128 && password != current && password.isNotBlank())
        val fresh = reauthenticate(member, current)
        val input = JSONObject().put("idToken", fresh.token).put("password", password).put("returnSecureToken", false)
        val (status, response) = post("https://identitytoolkit.googleapis.com/v1/accounts:update?key=$clientKey", null, input)
        if (status != 200 || response.has("error") || response.optString("localId") != member.uid)
            throw MemberError(if (status == 429) Issue.BUSY else Issue.NETWORK)
    }

    fun closeAccount(member: Member, fresh: Member) {
        if (member.uid != fresh.uid || member === fresh) throw MemberError(Issue.SESSION)
        val url = if (existing) "https://asia-northeast3-$project.cloudfunctions.net/deleteAccount"
            else "https://asia-northeast3-$project.cloudfunctions.net/deleteMobileAccount"
        val (status, body) = post(url,
            fresh.token, JSONObject().put("data", JSONObject()))
        if (status == 401) throw MemberError(Issue.SESSION)
        check(status == 200 && !body.has("error") && body.optJSONObject("result")?.optString("status") == "OK")
    }

    fun reverify(token: String, latitude: Double, longitude: Double) {
        require(latitude in -90.0..90.0 && longitude in -180.0..180.0)
        val data = JSONObject().put("lat", latitude).put("lng", longitude)
        val (status, body) = post("https://asia-northeast3-$project.cloudfunctions.net/geoVerify",
            token, JSONObject().put("data", data))
        if (status == 401) throw MemberError(Issue.SESSION)
        if (status != 200 || body.optJSONObject("result")?.optString("status") != "OK")
            throw MemberError(Issue.LOCATION)
    }

    fun setSharing(token: String, enabled: Boolean) {
        val (status, body) = post("https://asia-northeast3-$project.cloudfunctions.net/setMobileSharing",
            token, JSONObject().put("data", JSONObject().put("enabled", enabled)))
        if (status == 401) throw MemberError(Issue.SESSION)
        if (status == 429) throw MemberError(Issue.BUSY)
        if (body.optJSONObject("error")?.optString("status") == "FAILED_PRECONDITION")
            throw MemberError(Issue.ELIGIBILITY)
        check(status == 200 && !body.has("error") && body.optJSONObject("result")?.opt("sharing") == enabled)
    }

    fun edit(token: String, editor: Editor, target: Custom?, draft: Draft?) {
        require(target != null || draft != null)
        require(target == null || target in editor.items)
        val action = if (draft == null) "delete" else if (target == null) "add" else "update"
        val data = JSONObject().put("operation", action).put("table", editor.table).put("day", editor.day)
        if (target != null) data.put("id", target.id).put("version", target.version)
        if (draft != null) {
            val start = clockValue(draft.start)
            val end = clockValue(draft.end)
            require(start < end && draft.title.isNotBlank() && draft.title.length <= 60 && draft.room.length <= 60)
            data.put("title", draft.title.trim()).put("room", draft.room.trim())
                .put("startMin", start).put("endMin", end)
        }
        if (existing) {
            require(target == null && draft != null && editor.table.isNotBlank() && editor.day in 1..7)
            data.remove("operation")
            data.put("timetableId", data.remove("table"))
            check(service(token, "addCustomClass", data).getString("id").isNotBlank())
            return
        }
        val (status, body) = post("https://asia-northeast3-$project.cloudfunctions.net/editMobileClass",
            token, JSONObject().put("data", data))
        if (status != 200 || body.optJSONObject("result")?.opt("ok") != true) {
            throw MemberError(when (body.optJSONObject("error")?.optString("status")) {
                "ALREADY_EXISTS" -> Issue.CONFLICT
                "ABORTED" -> Issue.STALE
                "FAILED_PRECONDITION" -> Issue.ELIGIBILITY
                "UNAUTHENTICATED" -> Issue.SESSION
                "RESOURCE_EXHAUSTED" -> Issue.BUSY
                else -> Issue.NETWORK
            })
        }
    }

    fun fetch(token: String, friend: String, selected: Int? = null): Today {
        val data = JSONObject()
        if (existing) {
            if (friend.isNotEmpty()) throw MemberError(Issue.DENIED)
            return ExistingReads(project, clientKey, token, ::post).day(selected)
        }
        if (selected != null) {
            require(selected in 1..7)
            data.put("day", selected)
        }
        if (friend.isNotEmpty()) data.put("friend", friend)
        val (status, body) = post("https://asia-northeast3-$project.cloudfunctions.net/mobileToday",
            token, JSONObject().put("data", data))
        if (status != 200 || body.has("error")) {
            throw MemberError(when (body.optJSONObject("error")?.optString("status")) {
                "UNAUTHENTICATED" -> Issue.SESSION
                "FAILED_PRECONDITION" -> Issue.ELIGIBILITY
                "PERMISSION_DENIED", "INVALID_ARGUMENT" -> Issue.DENIED
                "RESOURCE_EXHAUSTED" -> Issue.BUSY
                else -> Issue.NETWORK
            })
        }
        val result = body.getJSONObject("result")
        val access = when {
            friend.isEmpty() && result.getString("scope") == "owner" -> Access.OWNER
            friend.isNotEmpty() && result.getString("scope") == "sharedPrimary" -> Access.SHARED_PRIMARY
            else -> throw MemberError(Issue.DENIED)
        }
        val day = result.getInt("day")
        val currentDay = if (selected == null) day else result.getInt("today")
        require(currentDay in 1..7 && (selected == null || selected == day))
        val editor = if (access != Access.OWNER) null else result.optJSONObject("editor")?.let { raw ->
            require(raw.getInt("day") == day)
            val items = raw.getJSONArray("items")
            Editor(raw.getString("table"), day, List(items.length()) { index ->
                val c = items.getJSONObject(index)
                Custom(c.getString("id"), c.getString("version"), c.getString("title"), c.getString("room"),
                    c.getInt("startMin"), c.getInt("endMin"))
            }.sortedBy { it.startMin })
        }
        return requireNotNull(today(access, day, result.getInt("minute")) {
            val rows = result.getJSONArray("blocks")
            List(rows.length()) { i ->
                val r = rows.getJSONObject(i)
                require(r.getInt("day") == day)
                Block(day, r.getInt("startMin"), r.getInt("endMin"), r.getString("subject"), r.getString("room"))
            }
        }).copy(isToday = day == currentDay, editor = editor,
            sharing = if (access == Access.OWNER) result.opt("sharing") as? Boolean else null)
    }
}
