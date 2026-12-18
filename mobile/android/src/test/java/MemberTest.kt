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
                200 to JSONObject().put("idToken", "synthetic").put("localId", "self")
            } else {
                assertEquals("synthetic", token)
                assertTrue(url.endsWith(".cloudfunctions.net/mobileToday"))
                assertEquals("{}", payload.getJSONObject("data").toString())
                200 to JSONObject("""{"result":{"scope":"owner","day":1,"minute":550,"blocks":[
                    {"day":1,"startMin":540,"endMin":590,"subject":"별빛 관찰","room":""}]}}""")
            }
        }
        val session = client.login(" Sample ", "synthetic")
        assertEquals("별빛 관찰", client.fetch(session.token, "").current?.subject)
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

    @Test fun selectedDayMustMatchAndCannotShowLiveStatus() {
        val client = api { _, _, body ->
            assertEquals(2, body.getJSONObject("data").getInt("day"))
            200 to JSONObject("""{"result":{"scope":"owner","day":2,"today":1,"minute":540,"blocks":[]}}""")
        }
        assertFalse(client.fetch("synthetic", "", 2).isToday)
        assertThrows(IllegalArgumentException::class.java) { client.fetch("synthetic", "", 8) }
        val mismatch = api { _, _, _ ->
            200 to JSONObject("""{"result":{"scope":"owner","day":3,"today":1,"minute":540,"blocks":[]}}""")
        }
        assertThrows(IllegalArgumentException::class.java) { mismatch.fetch("synthetic", "", 2) }
    }

    @Test fun closeOnlyWithFreshSameAccount() {
        val original = Member("previous", "self", "sample")
        var closed = 0
        val client = api { url, token, payload ->
            if (token == null) {
                assertEquals("sample@anytime.app", payload.getString("email"))
                200 to JSONObject("""{"localId":"self","idToken":"fresh"}""")
            } else {
                assertEquals("fresh", token)
                assertTrue(url.endsWith("/deleteAccount"))
                assertEquals(0, payload.getJSONObject("data").length())
                closed++
                200 to JSONObject("""{"result":{"status":"OK"}}""")
            }
        }
        assertThrows(MemberError::class.java) { client.closeAccount(original, original) }
        val fresh = client.reauthenticate(original, "synthetic")
        assertEquals(0, closed)
        client.closeAccount(original, fresh)
        assertEquals(1, closed)
    }

    @Test fun changedIdentityOrWrongPasswordNeverDeletes() {
        val original = Member("previous", "self", "sample")
        for (status in listOf(400, 200)) {
            val client = api { url, token, _ ->
                assertNull(token)
                assertTrue(url.contains("signInWithPassword"))
                status to JSONObject("""{"localId":"other","idToken":"fresh"}""")
            }
            assertThrows(MemberError::class.java) { client.reauthenticate(original, "synthetic") }
        }
    }

    @Test fun sharingUsesNoTargetAndRequiresAnExactServerAcknowledgement() {
        val client = api { url, token, body ->
            assertTrue(url.endsWith("/setMobileSharing"))
            assertEquals("synthetic", token)
            val data = body.getJSONObject("data")
            assertEquals(1, data.length())
            assertTrue(data.get("enabled") is Boolean)
            200 to JSONObject("""{"result":{"sharing":false}}""")
        }
        client.setSharing("synthetic", false)
        assertThrows(IllegalStateException::class.java) { client.setSharing("synthetic", true) }
    }

    @Test fun friendResponseCannotChangeOwnerControls() {
        val client = api { _, _, _ ->
            200 to JSONObject("""{"result":{"scope":"sharedPrimary","sharing":true,"day":2,"today":1,"minute":540,
                "blocks":[{"day":2,"startMin":540,"endMin":600,"subject":"실습","room":""}]}}""")
        }
        val result = client.fetch("synthetic", "Peer", 2)
        assertNull(result.sharing)
        assertNull(result.editor)
        assertNull(result.current)
        assertNull(result.next)
        assertEquals(1, result.rows.size)
    }

    @Test fun customEditorUsesCurrentTableAndRevision() {
        val row = Custom("row", "v1", "실습", "", 540, 590)
        val editor = Editor("primary", 2, listOf(row))
        val requests = mutableListOf<JSONObject>()
        val client = api { url, token, body ->
            assertTrue(url.endsWith("/editMobileClass"))
            assertEquals("synthetic", token)
            requests.add(body.getJSONObject("data"))
            200 to JSONObject("""{"result":{"ok":true}}""")
        }
        val draft = Draft("독서", "", "9:00", "10:00")
        client.edit("synthetic", editor, null, draft)
        client.edit("synthetic", editor, row, draft)
        client.edit("synthetic", editor, row, null)
        assertEquals(listOf("add", "update", "delete"), requests.map { it.getString("operation") })
        assertTrue(requests.all { it.getInt("day") == 2 && it.getString("table") == "primary" && !it.has("uid") })
        assertFalse(requests[0].has("id"))
        assertEquals(540, requests[0].getInt("startMin"))
        assertEquals("v1", requests[1].getString("version"))
        assertFalse(requests[2].has("title"))
    }

    @Test fun invalidTimesAreLocalAndOverlapsAreServerChecked() {
        val editor = Editor("primary", 1, emptyList())
        val client = api { _, _, _ -> 409 to JSONObject("""{"error":{"status":"ALREADY_EXISTS"}}""") }
        for (start in listOf("-1:00", "09:60", "24:00", "24:01", "12:00")) {
            assertThrows(IllegalArgumentException::class.java) {
                client.edit("synthetic", editor, null, Draft("수업", "", start, "12:00"))
            }
        }
        assertEquals(Issue.CONFLICT, assertThrows(MemberError::class.java) {
            client.edit("synthetic", editor, null, Draft("수업", "", "23:00", "24:00"))
        }.issue)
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
