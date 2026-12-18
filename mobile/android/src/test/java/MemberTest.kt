package app.rokafa.anytime

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class MemberTest {
    private fun api(post: Post) = MemberApi("demo-local", "stub", post)

    @Test fun ownerSession() {
        val client = api { url, token, payload ->
            if (token == null) {
                assertTrue(url.startsWith("https://identitytoolkit.googleapis.com/"))
                assertEquals("sample@anytime.app", payload.getString("email"))
                200 to JSONObject().put("idToken", "synthetic")
            } else {
                assertEquals("synthetic", token)
                assertTrue(url.endsWith(".cloudfunctions.net/mobileToday"))
                assertEquals("{}", payload.getJSONObject("data").toString())
                200 to JSONObject("""{"result":{"scope":"owner","day":1,"minute":550,"blocks":[
                    {"day":1,"startMin":540,"endMin":590,"subject":"별빛 관찰","room":""}]}}""")
            }
        }
        val session = client.login(" Sample ", "synthetic")
        assertEquals("별빛 관찰", client.fetch(session, "").current?.subject)
    }

    @Test fun friendMustBeExplicitlyGranted() {
        val client = api { _, _, payload ->
            assertEquals("Peer", payload.getJSONObject("data").getString("friend"))
            200 to JSONObject("""{"result":{"scope":"owner"}}""")
        }
        assertEquals(Issue.DENIED, assertThrows(MemberError::class.java) {
            client.fetch("synthetic", "Peer")
        }.issue)
    }

    @Test fun locationOnlyOnSeparateReverificationRequest() {
        var calls = 0
        val client = api { url, _, body ->
            calls++
            if (url.endsWith("/mobileToday")) {
                assertEquals(0, body.getJSONObject("data").length())
                400 to JSONObject("""{"error":{"status":"FAILED_PRECONDITION"}}""")
            } else {
                assertTrue(url.endsWith("/geoVerify"))
                assertEquals(2, body.getJSONObject("data").length())
                200 to JSONObject("""{"result":{"status":"OK"}}""")
            }
        }
        assertThrows(MemberError::class.java) { client.fetch("synthetic", "") }
        assertEquals(1, calls)
        client.reverify("synthetic", 0.0, 0.0)
        assertEquals(2, calls)
    }

    @Test fun failedAccessHasNoPlan() {
        for ((status, issue) in mapOf("UNAUTHENTICATED" to Issue.SESSION,
            "FAILED_PRECONDITION" to Issue.ELIGIBILITY, "PERMISSION_DENIED" to Issue.DENIED,
            "RESOURCE_EXHAUSTED" to Issue.BUSY, "UNAVAILABLE" to Issue.NETWORK)) {
            val client = api { _, _, _ -> 403 to JSONObject().put("error", JSONObject().put("status", status)) }
            assertEquals(issue, assertThrows(MemberError::class.java) {
                client.fetch("synthetic", "")
            }.issue)
        }
    }
}
