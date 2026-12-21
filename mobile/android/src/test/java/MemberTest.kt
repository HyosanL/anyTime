package app.rokafa.anytime

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class MemberTest {
    private fun api(post: Post) = MemberApi("demo-local", "stub", post)

    @Test fun libraryUsesOnlyOwnSessionAndValidatesThreadIdentity() {
        val client = api { url, token, payload ->
            assertTrue(url.endsWith("/mobileLibrary"))
            assertEquals("self", token)
            val data = payload.getJSONObject("data")
            assertFalse(data.has("uid"))
            val item = JSONObject().put("id", "p").put("title", "공지").put("detail", "실습")
            val response = JSONObject().put("items", org.json.JSONArray().put(item)).put("ok", true)
            200 to JSONObject().put("result", response)
        }
        assertEquals("실습", client.library("self", "thread", "p").items.single().detail)
        assertThrows(IllegalArgumentException::class.java) { client.library("self", "thread", "other") }
        client.changeTable("self", "2026_1", null, "시간표")
        client.changeTable("self", "2026_1", "id", null)
        assertThrows(IllegalArgumentException::class.java) { client.changeTable("self", "", "id", "name") }
    }

    @Test fun boardWriteContractsAndNoAutomaticRetry() {
        val calls = mutableListOf<String>()
        val client = api { url, _, payload ->
            val route = url.substringAfterLast('/')
            calls.add(route)
            val input = payload.getJSONObject("data")
            if (route == "boardReact") assertEquals("report", input.getString("kind"))
            else assertEquals("synthetic", input.getString("postPassword"))
            val result = JSONObject().put("id", "entry").put("status", "OK").put("deleted", true)
            200 to JSONObject().put("result", result)
        }
        client.publish("self", "board", false, "합성", "synthetic")
        client.publish("self", "post", true, "댓글", "synthetic")
        client.reportPost("self", "post")
        client.deleteText("self", "post", "entry", "synthetic")
        client.deleteText("self", "post", null, "synthetic")
        assertEquals(listOf("createPost", "createComment", "boardReact", "deleteComment", "deletePost"), calls)
        var requests = 0
        val denied = api { _, _, _ -> requests++; 403 to JSONObject() }
        assertThrows(MemberError::class.java) { denied.publish("self", "board", false, "합성", "synthetic") }
        assertEquals(1, requests)
    }

    @Test fun catalogAndReviewActionsKeepExactTermAndSection() {
        val routes = mutableListOf<String>()
        val client = api { url, _, raw ->
            val route = url.substringAfterLast('/')
            val input = raw.getJSONObject("data")
            routes.add(input.optString("action", route))
            assertFalse(input.has("uid"))
            if (route == "createReview") {
                assertEquals(2, input.getInt("sectionNo"))
                assertEquals(4, input.getInt("overall"))
                assertFalse(input.has("professorCode"))
            }
            val course = JSONObject().put("courseCode", "sky").put("year", 2026).put("term", 1).put("sectionNo", 2)
            val row = JSONObject().put("id", "sky_2026_1_2").put("title", "실습").put("course", course)
            val output = JSONObject().put("table", "mine").put("items", org.json.JSONArray().put(row))
                .put("ok", true).put("id", "review").put("status", "OK").put("deleted", true)
            200 to JSONObject().put("result", output)
        }
        client.library("self", "search", "실습")
        val page = client.library("self", "sections", "sky")
        val item = page.items.single()
        client.changeSection("self", page.table, item)
        client.changeSection("self", page.table, item.copy(selected = true))
        val key = requireNotNull(item.course)
        assertThrows(IllegalArgumentException::class.java) { client.review("self", key, 6, "실습", "synthetic") }
        client.review("self", key, 4, "실습", "synthetic")
        client.moderateReview("self", "r", null)
        client.moderateReview("self", "r", "synthetic")
        client.hide("self", "p")
        client.hide("self", null)
        assertEquals(listOf("search", "sections", "enroll", "drop", "createReview", "reportReview",
            "deleteReview", "hide", "unhide"), routes)
    }

    @Test fun attachmentHasNoClientStoragePath() {
        val client = api { _, _, raw ->
            val input = raw.getJSONObject("data")
            assertEquals(3, input.length())
            assertEquals("image", input.getString("action"))
            assertEquals("p", input.getString("id"))
            assertEquals(0, input.getInt("index"))
            200 to JSONObject().put("result", JSONObject().put("image", "AQID"))
        }
        assertArrayEquals(byteArrayOf(1, 2, 3), client.image("self", "p", 0))
        assertThrows(IllegalArgumentException::class.java) { client.image("self", "p", 10) }
    }

    @Test fun attachmentNeedsConfirmedVersionAndPushCannotReplay() {
        val tag = "a".repeat(32)
        val client = api { _, _, raw ->
            assertTrue(raw.getJSONObject("data").has("etag"))
            200 to JSONObject().put("result", JSONObject().put("unchanged", true).put("etag", tag))
        }
        assertNull(client.imageVersion("self", "p", 0, tag).second)
        assertThrows(IllegalArgumentException::class.java) { client.imageVersion("self", "p", 0, "b".repeat(32)) }
        val event = mapOf("session" to "s", "kind" to "scheduleChanged", "until" to "200")
        assertTrue(acceptChange(event, "s", 100, 199))
        assertFalse(acceptChange(event, "s", 100, 200))
        assertFalse(acceptChange(event, "s", 100, 201))
    }

    @Test fun remoteMessagesRequireLiveMatchingSession() {
        val payload = mapOf("session" to "active", "kind" to "scheduleChanged", "until" to "200")
        assertTrue(acceptChange(payload, "active", 100))
        assertFalse(acceptChange(payload, "", 100))
        assertFalse(acceptChange(payload, "other", 100))
        assertFalse(acceptChange(payload, "active", 200))
        assertFalse(acceptChange(payload + ("kind" to "unknown"), "active", 100))
        val client = api { url, _, data ->
            assertTrue(url.endsWith("/setNativePush"))
            assertFalse(data.getJSONObject("data").has("device"))
            200 to JSONObject().put("result", JSONObject().put("ok", true))
        }
        client.push("token", "active", null)
    }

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
                assertTrue(url.endsWith("/deleteMobileAccount"))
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

    @Test fun joinAndResetAreSeparateFromEachOtherAndFromLogin() {
        val proof = "A".repeat(32)
        val calls = mutableListOf<String>()
        val client = api { url, token, body ->
            assertNull(token)
            val action = url.substringAfterLast('/')
            calls.add(action)
            val data = body.getJSONObject("data")
            assertEquals(action == "signup", data.has("lat") && data.has("lng"))
            assertEquals(if (action == "signup") 5 else 3, data.length())
            assertFalse(data.has("uid"))
            200 to JSONObject("""{"result":{"status":"OK"}}""")
        }
        assertFalse(validInput("sample", "synthetic", "different", proof, true))
        assertFalse(validInput("sample", "synthetic", "synthetic", "wrong", false))
        assertThrows(IllegalArgumentException::class.java) { client.signup("sample", "synthetic", proof, Double.NaN, 0.0) }
        client.signup("sample", "synthetic", proof, 0.0, 0.0)
        client.reset("sample", "synthetic", proof.chunked(4).joinToString("-"))
        assertEquals(listOf("signup", "recoverMobileAccount"), calls)
    }

    @Test fun issuanceRequiresTheSameAccountAndNeverSendsPasswordToTheCallable() {
        val old = Member("old", "self", "sample")
        val client = api { url, token, body ->
            assertEquals("fresh", token)
            assertTrue(url.endsWith("/issueMobileRecovery"))
            assertEquals(0, body.getJSONObject("data").length())
            200 to JSONObject().put("result", JSONObject().put("code", "B".repeat(32)))
        }
        assertThrows(MemberError::class.java) { client.issue(old, Member("fresh", "other", "sample")) }
        assertThrows(MemberError::class.java) { client.issue(old, old) }
        assertEquals(32, client.issue(old, Member("fresh", "self", "sample")).length)
    }

    @Test fun oneTimeReminderUsesSeoulAndOnlyOwnerToday() {
        val now = java.time.Instant.parse("2026-01-05T00:00:00Z").toEpochMilli()
        val plan = Today(listOf(Block(1, 560, 610, "실습", "")), 540, editor = Editor("primary", 1, emptyList()))
        assertEquals(now + 600000, reminder(plan, 10, now)?.fire)
        assertNull(reminder(plan, 10, now + 600000))
        assertNull(reminder(plan, 10, now + 86400000))
        assertNull(reminder(plan.copy(editor = null), 10, now))
        assertNull(reminder(plan.copy(isToday = false), 10, now))
        assertNull(reminder(plan, 1, now))
        assertFalse(plan.copy(rows = emptyList()).containsStart(now + 1200000, now))
    }

    @Test fun canceledReplacedOrLateAlarmCannotNotify() {
        assertFalse(shouldDeliver(0, 100, 200, 101))
        assertFalse(shouldDeliver(120, 100, 200, 120))
        assertFalse(shouldDeliver(100, 100, 200, 99))
        assertTrue(shouldDeliver(100, 100, 200, 100))
        assertFalse(shouldDeliver(100, 100, 200, 200))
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
