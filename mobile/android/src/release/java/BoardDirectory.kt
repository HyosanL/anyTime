package app.rokafa.anytime

import android.content.Context
import android.content.pm.PackageManager
import android.util.Base64
import java.net.URL
import java.text.Normalizer
import javax.net.ssl.HttpsURLConnection
import org.json.JSONArray
import org.json.JSONObject

// Used only after library("boards") has checked active membership and community access.
// The token subject selects the path. Firestore enforces isOwner and inCommunity.
internal class BoardDirectory(context: Context, private val token: String) {
    private val project = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
        .metaData.getString("memberProject")!!.also { require(it.matches(Regex("[a-z][a-z0-9-]{4,28}[a-z0-9]"))) }
    private val root = "projects/$project/databases/(default)/documents"
    private val owner: String get() {
        val claims = JSONObject(String(Base64.decode(token.split('.')[1], Base64.URL_SAFE), Charsets.UTF_8))
        val uid = claims.getString("sub")
        require(uid.matches(Regex("[A-Za-z0-9_-]{1,128}")))
        return "/users/$uid"
    }

    private fun send(path: String, input: JSONObject): String {
        val connection = URL("https://firestore.googleapis.com/v1/$root$path").openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 10000
            connection.readTimeout = 15000
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("Authorization", "Bearer $token")
            connection.outputStream.use { it.write(input.toString().toByteArray()) }
            when (connection.responseCode) {
                200 -> Unit
                401 -> throw MemberError(Issue.SESSION)
                403 -> throw MemberError(Issue.RESTRICTED)
                else -> throw MemberError(Issue.NETWORK)
            }
            return connection.inputStream.bufferedReader().use { it.readText() }.also { require(it.length < 600000) }
        } finally { connection.disconnect() }
    }

    private fun query(parent: String, name: String, limit: Int, mask: String): List<JSONObject> {
        fun field(key: String) = JSONObject().put("fieldPath", key)
        val q = JSONObject().put("from", JSONArray().put(JSONObject().put("collectionId", name)))
            .put("select", JSONObject().put("fields", JSONArray(mask.split(',').map { field(it) }))).put("limit", limit)
        if (name == "boardPosts") {
            q.put("where", JSONObject().put("fieldFilter", JSONObject().put("field", field("hot"))
                .put("op", "EQUAL").put("value", JSONObject().put("booleanValue", true))))
            q.put("orderBy", JSONArray().put(JSONObject().put("field", field("createdAt")).put("direction", "DESCENDING")))
        }
        val rows = JSONArray(send("$parent:runQuery", JSONObject().put("structuredQuery", q)))
        require(rows.length() in 1..limit)
        return (0 until rows.length()).mapNotNull { i ->
            val row = rows.getJSONObject(i)
            require(!row.has("error"))
            row.optJSONObject("document")?.also {
                val path = it.getString("name")
                require(path == "$root$parent/$name/" + path.substringAfterLast('/'))
            }
        }
    }

    fun favorites(): Set<String> = query(owner, "favoriteBoards", 501, "__name__")
        .also { require(it.size <= 500) }.map { it.getString("name").substringAfterLast('/') }.toSet()

    fun toggle(id: String, remove: Boolean) {
        require(boardPostId.matches(id))
        val path = "$root$owner/favoriteBoards/$id"
        val write = if (remove) JSONObject().put("delete", path)
        else JSONObject().put("update", JSONObject().put("name", path).put("fields", JSONObject()))
            .put("updateTransforms", JSONArray().put(JSONObject().put("fieldPath", "createdAt").put("setToServerValue", "REQUEST_TIME")))
        val response = JSONObject(send(":commit", JSONObject().put("writes", JSONArray().put(write))))
        require(response.getJSONArray("writeResults").length() == 1)
    }

    fun hot(): LibraryPage {
        val items = query("", "boardPosts", 15, "title,content,commentCount,hot").map { doc ->
            val id = doc.getString("name").substringAfterLast('/')
            val fields = doc.getJSONObject("fields")
            require(boardPostId.matches(id) && fields.getJSONObject("hot").getBoolean("booleanValue"))
            val title = fields.optJSONObject("title")?.optString("stringValue").orEmpty().ifBlank {
                fields.optJSONObject("content")?.optString("stringValue").orEmpty().ifBlank { "(제목 없음)" }
            }
            val clean = Normalizer.normalize(title, Normalizer.Form.NFKC)
                .replace(Regex("[\\u200b-\\u200f\\u202a-\\u202e\\ufeff]"), "")
                .replace(Regex("(?i)(?:\\+82[ .-]?1[016789]|01[016789])[ .-]?\\d{3,4}[ .-]?\\d{4}|[\\w.+-]+@[\\w.-]+\\.[a-z]{2,}"), "[연락처 숨김]")
            val count = fields.optJSONObject("commentCount")?.optInt("integerValue") ?: 0
            LibraryItem(id, clean.take(100), "댓글 $count", false, 0)
        }
        return LibraryPage("", items)
    }
}
