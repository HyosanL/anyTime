package app.rokafa.anytime

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ExistingReadsTest {
    private val root = "projects/demo-local/databases/(default)/documents"
    private fun rows(name: String, fields: String, found: Boolean = false): JSONObject {
        val doc = JSONObject().put("name", "$root/$name").put("fields", JSONObject(fields))
        return JSONObject().put("rows", JSONArray().put(JSONObject().put("readTime", "2026-01-05T00:00:00Z")
            .put(if (found) "found" else "document", doc)))
    }
    private var calls = 0
    private fun testApi(expired: Boolean = false) = MemberApi("demo-local", "mock", { url, token, input ->
        calls++
        if (url.contains("accounts:lookup")) {
            assertNull(token)
            assertEquals("mock", input.getString("idToken"))
            200 to JSONObject("""{"users":[{"localId":"self"}]}""")
        } else if (url.endsWith("/searchSharedUsers")) {
            assertEquals("", input.getJSONObject("data").getString("q"))
            if (expired) 400 to JSONObject("""{"error":{"status":"FAILED_PRECONDITION"}}""")
            else 200 to JSONObject().put("result", JSONArray())
        } else {
            assertEquals("mock", token)
            assertTrue(url.startsWith("https://firestore.googleapis.com/v1/$root"))
            val name = input.optJSONArray("documents")?.getString(0)?.removePrefix("$root/")
                ?: input.getJSONObject("structuredQuery").getJSONArray("from").getJSONObject(0).getString("collectionId")
            200 to when (name) {
                "users/self" -> rows(name, """{"ttPublic":{"booleanValue":false}}""", true)
                "semesters" -> rows("semesters/s", """{"year":{"integerValue":"2026"},"term":{"integerValue":"1"}}""")
                "timetables" -> {
                    assertTrue(url.endsWith("/users/self:runQuery"))
                    assertTrue(input.has("readTime"))
                    rows("users/self/timetables/a", """{"year":{"integerValue":"2026"},"term":{"integerValue":"1"},"isPrimary":{"booleanValue":true},"name":{"stringValue":"Spring"}}""")
                }
                "entries" -> rows("users/self/timetables/a/entries/x", "{}")
                "sections/x" -> rows(name, """{"year":{"integerValue":"2026"},"term":{"integerValue":"1"},"courseCode":{"stringValue":"sky"},"sectionTimes":{"arrayValue":{"values":[{"mapValue":{"fields":{"dayOfWeek":{"integerValue":"1"},"startPeriod":{"integerValue":"1"},"endPeriod":{"integerValue":"1"}}}},{"mapValue":{"fields":{"dayOfWeek":{"integerValue":"7"},"startPeriod":{"integerValue":"1"},"endPeriod":{"integerValue":"1"},"room":{"stringValue":"R7"}}}}]}}}""", true)
                "courses/sky" -> rows(name, """{"name":{"stringValue":"Sky"}}""", true)
                "periods/1" -> rows(name, """{"startTime":{"stringValue":"09:00"},"endTime":{"stringValue":"09:50"}}""", true)
                "customClasses" -> rows("users/self/timetables/a/customClasses/x", """{"day":{"integerValue":"1"},"title":{"stringValue":"Lab"},"startMin":{"integerValue":"660"},"endMin":{"integerValue":"700"}}""")
                "config/app" -> rows(name, """{"boardOpen":{"booleanValue":true}}""", true)
                "boards" -> rows("boards/a", """{"name":{"stringValue":"demo@example.invalid"}}""")
                else -> error("Unexpected request")
            }
        }
    }, existing = true)

    @Test fun existingMemberOwnRowsAndBoard() {
        val api = testApi()
        val result = api.fetch("mock", "")
        assertEquals("Sky", result.current?.subject)
        assertEquals("Lab", result.next?.subject)
        assertEquals(listOf(590 to 660), result.gaps)
        assertTrue(api.fetch("mock", "", 2).rows.isEmpty())
        assertTrue(api.library("mock", "tables", null).items.single().selected)
        assertEquals("[연락처 숨김]", api.library("mock", "boards", null).items.single().title)
    }

    @Test fun weeklyOwnerSnapshotIncludesWeekendsAndUsesServerDay() {
        val api = testApi()
        val sunday = api.fetch("mock", "", 7)
        assertEquals("Spring", sunday.tableLabel)
        assertEquals(listOf(1, 1, 7), sunday.week!!.map { it.day })
        assertEquals("R7", sunday.rows.single().room)
        assertFalse(sunday.isToday)
        val days = OwnerDays()
        days.put(sunday, 1000, 50)
        val count = calls
        for (day in 1..7) assertEquals(day, days.read(day, 1100, 50)?.editor?.day)
        val monday = requireNotNull(days.read(null, 1100, 50))
        assertTrue(monday.isToday)
        assertEquals(listOf("Sky", "Lab"), monday.rows.map { it.subject })
        assertTrue(days.read(2, 1100, 50)!!.rows.isEmpty())
        assertEquals(count, calls)
        assertNull(days.read(7, 61000, 50))
    }

    @Test fun deniedSessionNeverReadsAndNoSharedFallback() {
        val api = testApi(true)
        assertThrows(MemberError::class.java) { api.fetch("mock", "friend") }
        assertEquals(0, calls)
        assertThrows(MemberError::class.java) { api.fetch("mock", "") }
        assertEquals(2, calls)
        assertThrows(MemberError::class.java) { api.library("mock", "boards", null) }
        assertEquals(4, calls)
    }
}
