package app.rokafa.anytime

import java.util.Base64
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CampusDirectoryTest {
    private val stamp = "2026-01-05T00:00:00Z"
    private val claims = Base64.getUrlEncoder().withoutPadding()
        .encodeToString("""{"exp":1800000000}""".toByteArray())

    private fun response(body: JSONObject): JSONArray {
        val query = body.getJSONObject("structuredQuery")
        val name = query.getJSONArray("from").getJSONObject(0).getString("collectionId")
        if (name != "semesters") assertEquals(stamp, body.getString("readTime"))
        val rows = JSONArray()
        fun fields(vararg pairs: Pair<String, Any>): JSONObject = JSONObject().apply {
            pairs.forEach { (k, v) ->
                put(k, when (v) {
                    is String -> JSONObject().put("stringValue", v)
                    is Int -> JSONObject().put("integerValue", v.toString())
                    else -> v
                })
            }
        }
        fun doc(id: String, data: JSONObject) {
            val doc = JSONObject().put("name", "demo/documents/$name/$id").put("fields", data)
            rows.put(JSONObject().put("readTime", stamp).put("document", doc))
        }
        when (name) {
            "semesters" -> doc("term", fields("year" to 2026, "term" to 1))
            "periods" -> {
                doc("1", fields("startTime" to "09:00", "endTime" to "09:50"))
                doc("2", fields("startTime" to "10:00", "endTime" to "10:50"))
            }
            "courses" -> doc("demo", fields("name" to "예시 강의"))
            "professors" -> doc("p", fields("name" to "예시 교수"))
            "sections" -> {
                assertTrue(query.has("where"))
                for (day in 1..2) {
                    val slot = fields("dayOfWeek" to day, "startPeriod" to 1, "endPeriod" to 2, "room" to "R$day")
                    val times = JSONArray().put(JSONObject().put("mapValue", JSONObject().put("fields", slot)))
                    doc("s$day", fields("courseCode" to "demo", "sectionNo" to day, "professorCode" to "p",
                        "sectionTimes" to JSONObject().put("arrayValue", JSONObject().put("values", times))))
                }
            }
            else -> error("Unexpected request")
        }
        return rows
    }

    @Test fun roomIntersectionAndTeacherShareOneAuthorizedSnapshot() = runBlocking {
        var calls = 0
        val data = CampusReader { calls++; response(it) }.load("mock.$claims.mock", 1000)
        assertEquals(121000L, data.deadline)
        assertEquals(2, data.byProfessor.getValue("p").size)
        assertEquals("예시 교수", data.lectures.first().teacher)
        assertEquals("예시 강의", data.lectures.first().title)
        assertTrue(data.available(emptySet()).isEmpty())
        assertEquals(listOf("R2"), data.available(setOf(Cell(1, 2))))
        assertTrue(data.available(setOf(Cell(1, 1), Cell(2, 2))).isEmpty())
        assertEquals(listOf("R1", "R2"), data.available(setOf(Cell(3, 1))))
        assertEquals(5, calls)
    }

    @Test fun incompleteSnapshotCannotSuggestEmptyRooms() {
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking {
                CampusReader { body -> response(body).apply { getJSONObject(0).put("skippedResults", 1) } }
                    .load("mock.$claims.mock", 1000)
            }
        }
    }
}
