package app.rokafa.anytime

import org.json.JSONObject
import java.net.URL
import javax.net.ssl.HttpsURLConnection

enum class Issue(val messageKo: String) {
    LOGIN("아이디와 비밀번호를 확인해 주세요."),
    SESSION("로그인이 만료되었습니다. 다시 로그인해 주세요."),
    ELIGIBILITY("회원 자격 재확인이 필요합니다."),
    LOCATION("위치 권한과 허용 구역을 확인해 주세요."),
    DENIED("시간표를 볼 권한이 없습니다."),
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
        return status to JSONObject(response)
    } finally {
        connection.disconnect()
    }
}

class Member(val token: String, val uid: String, val name: String)

class MemberApi(private val project: String, private val clientKey: String, private val post: Post = ::postJson) {
    init {
        require(project.matches(Regex("[a-z][a-z0-9-]{4,28}[a-z0-9]")))
        require(clientKey.matches(Regex("[A-Za-z0-9_-]+")))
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

    fun reauthenticate(member: Member, password: String): Member {
        val fresh = login(member.name, password)
        if (member.uid != fresh.uid) throw MemberError(Issue.SESSION)
        return fresh
    }

    fun closeAccount(member: Member, fresh: Member) {
        if (member.uid != fresh.uid || member === fresh) throw MemberError(Issue.SESSION)
        val (status, body) = post("https://asia-northeast3-$project.cloudfunctions.net/deleteAccount",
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

    fun fetch(token: String, friend: String, selected: Int? = null): Today {
        val data = JSONObject()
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
        return requireNotNull(today(access, day, result.getInt("minute")) {
            val rows = result.getJSONArray("blocks")
            List(rows.length()) { i ->
                val r = rows.getJSONObject(i)
                require(r.getInt("day") == day)
                Block(day, r.getInt("startMin"), r.getInt("endMin"), r.getString("subject"), r.getString("room"))
            }
        }).copy(isToday = day == currentDay,
            sharing = if (access == Access.OWNER) result.opt("sharing") as? Boolean else null)
    }
}
