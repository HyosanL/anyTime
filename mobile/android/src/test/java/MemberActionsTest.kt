package app.rokafa.anytime

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class MemberActionsTest {
    private val member = Member("old", "self", "demo")
    private fun session(uid: String) =
        JSONObject().put("idToken", "new").put("localId", uid)

    @Test fun existingMemberActionsUseOnlyTheSelectedTableAndAllowedRoutes() {
        var calls = 0
        val api = MemberApi("demo-local", "mock", { url, bearer, body ->
            calls++
            assertEquals("mock", bearer)
            val input = body.getJSONObject("data")
            when (url.substringAfterLast("/")) {
                "addCustomClass" -> {
                    assertEquals("primary", input.getString("timetableId"))
                    assertFalse(input.has("table") || input.has("operation"))
                    assertEquals(2, input.getInt("day"))
                    assertEquals(540, input.getInt("startMin"))
                    200 to JSONObject("""{"result":{"id":"synthetic"}}""")
                }
                "getSharedGallery" -> 200 to JSONObject("""{"result":[]}""")
                else -> error("unexpected call")
            }
        }, existing = true)
        api.edit("mock", Editor("primary", 2, emptyList()), null, Draft("Lab", "", "09:00", "10:00"))
        assertEquals(0, (api.friendCall("mock", "getSharedGallery", JSONObject()) as org.json.JSONArray).length())
        assertThrows(IllegalArgumentException::class.java) { api.friendCall("mock", "other", JSONObject()) }
        assertEquals(2, calls)
    }

    @Test fun changesPasswordOnlyWithFreshSameAccountAndNoRetry() {
        val paths = mutableListOf<String>()
        var user = "other"
        val api = MemberApi("demo-local", "mock", { url, bearer, input ->
            assertNull(bearer)
            val method = url.substringAfter("accounts:").substringBefore("?")
            paths.add(method)
            if (method == "signInWithPassword") 200 to session(user)
            else {
                assertEquals("update", method)
                assertEquals("new", input.getString("idToken"))
                assertEquals("new pass!", input.getString("password"))
                assertFalse(input.getBoolean("returnSecureToken"))
                assertEquals(3, input.length())
                200 to JSONObject().put("localId", user)
            }
        }, true)
        assertThrows(MemberError::class.java) { api.changePassword(member, "password", "new pass!") }
        assertThrows(IllegalArgumentException::class.java) { api.changePassword(member, "password", "password") }
        user = "self"
        api.changePassword(member, "password", "new pass!")
        assertEquals(listOf("signInWithPassword", "signInWithPassword", "update"), paths)
    }

    @Test fun cancellationOrDeniedDeletionCannotReachAnotherRoute() {
        var calls = 0
        val api = MemberApi("demo-local", "mock", { url, bearer, input ->
            calls++
            assertTrue(url.endsWith("/deleteAccount"))
            assertEquals("fresh", bearer)
            assertEquals(0, input.getJSONObject("data").length())
            401 to JSONObject()
        }, true)
        assertThrows(MemberError::class.java) { api.closeAccount(member, member) }
        assertThrows(MemberError::class.java) { api.closeAccount(member, Member("fresh", "other", "other")) }
        assertEquals(0, calls)
        assertThrows(MemberError::class.java) { api.closeAccount(member, Member("fresh", "self", "demo")) }
        assertEquals(1, calls)
    }

    @Test fun uploadKeysStayInPostsAndNeverBecomeUrls() {
        var requests = 0
        val key = "board/00000000-0000-0000-0000-000000000000.jpg"
        val api = MemberApi("demo-local", "mock", { url, bearer, input ->
            requests++
            assertEquals("token", bearer)
            assertTrue(url.endsWith("/createPost"))
            val data = input.getJSONObject("data")
            assertEquals(key, data.getJSONArray("imageKeys").getString(0))
            assertEquals("b", data.getString("boardId"))
            200 to JSONObject().put("result", JSONObject().put("id", "p"))
        }, true)
        fun publish(list: List<String>, comment: Boolean = false) =
            api.publish("token", "b", comment, "demo", "synthetic", list)
        publish(listOf(key))
        for (bad in listOf(listOf("https://example.invalid/x"), listOf("board/../x"), listOf(key, key))) {
            assertThrows(IllegalArgumentException::class.java) { publish(bad) }
        }
        assertThrows(IllegalArgumentException::class.java) { publish(listOf(key), true) }
        assertEquals(1, requests)
    }
}
