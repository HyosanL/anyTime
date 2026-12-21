package app.rokafa.anytime

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class TodayTest {
    @Test fun boundedPollingAndQuietOfflineEvening() {
        val budget = PageBudget()
        assertEquals(3, (0 until 30).count { budget.take() })
        assertTrue(PageBudget().take())
        val evening = java.time.Instant.parse("2026-01-05T09:00:00Z").toEpochMilli()
        val midnight = java.time.Instant.parse("2026-01-05T15:00:00Z").toEpochMilli()
        val empty = DayCopy(evening, emptyList())
        assertEquals(midnight, empty.nextDisplay(evening))
        assertNull(empty.nextDisplay(midnight))
        val later = DayCopy(evening, listOf(Block(1, 1090, 1100, "test", "")))
        assertEquals(evening + 60000L, later.nextDisplay(evening + 23))
        assertEquals(midnight, later.nextDisplay(evening + 20 * 60000L))
    }

    @Test fun onlyOwnerDaysWithinOriginalWindowCanBeReused() {
        val days = OwnerDays()
        val plan = Today(emptyList(), 540, sharing = false, editor = Editor("one", 1, emptyList()))
        var calls = 0
        for (day in listOf(null, 2, null, 2, 1)) {
            if (days.read(day, 1000L + calls, 12) == null) {
                calls++
                days.put(plan.copy(isToday = day == null, editor = Editor("one", day ?: 1, emptyList())), 1000L + calls, 12)
            }
        }
        assertEquals(2, calls)
        assertNotNull(days.read(2, 61000, 12))
        assertNull(days.read(2, 61001, 12))
        days.put(plan, 70000, 13)
        assertNull(days.read(1, 70001, 14))
        days.put(plan, 80000, 15)
        days.put(plan.copy(editor = Editor("two", 3, emptyList()), isToday = false), 80001, 15)
        assertNull(days.read(1, 80002, 15))
        days.put(plan.copy(sharing = null, editor = null), 80003, 15)
        assertNull(days.read(3, 80004, 15))
        days.put(plan, 90000, 16)
        days.clear()
        assertNull(days.read(null, 90001, 16))
    }
    private val input = JSONArray(javaClass.getResourceAsStream("/today.json")!!.bufferedReader().use { it.readText() })
    private val rows = List(input.length()) { i ->
        val r = input.getJSONObject(i)
        Block(r.getInt("day"), r.getInt("startMin"), r.getInt("endMin"), r.getString("subject"), r.getString("room"))
    }
    private fun at(minute: Int, day: Int = 1) = today(Access.OWNER, day, minute) { rows }!!

    @Test fun copiesAreOwnerOnlyAndWidgetContainsTimesOnly() {
        val now = java.time.Instant.parse("2026-01-05T00:10:00Z").toEpochMilli()
        val mine = at(550).copy(editor = Editor("secret", 1, emptyList()))
        assertNull(DayCopy.from(at(550), now))
        assertNull(DayCopy.from(mine.copy(isToday = false), now))
        val copy = requireNotNull(DayCopy.from(mine, now))
        val offline = DayCopy.decode(copy.encode(false)).at(now)!!
        assertEquals(mine.current?.subject, offline.current?.subject)
        assertTrue(offline.rows.all { it.room.isEmpty() })
        assertNull(offline.editor)
        val widget = DayCopy.decode(copy.encode(true)).at(now)!!
        assertTrue(widget.rows.all { it.subject.isEmpty() && it.room.isEmpty() })
        assertEquals("수업 중 · 09:50 종료" to "다음 11:00", widget.widgetLines())
    }

    @Test fun copyExpiresAtSeoulMidnightAndRejectsRollback() {
        val now = java.time.Instant.parse("2026-01-05T00:10:00Z").toEpochMilli()
        val copy = DayCopy.from(at(550).copy(editor = Editor("primary", 1, emptyList())), now)!!
        assertNull(copy.at(now - 1))
        assertEquals("빈 시간", copy.at(now + 40 * 60000)!!.widgetLines().first)
        assertNull(copy.at(java.time.Instant.parse("2026-01-05T15:00:00Z").toEpochMilli()))
        assertNull(copy.at(now + 7 * 86400000L))
    }

    @Test fun widgetRefreshesAtEndThenNextStartThenMidnight() {
        val now = java.time.Instant.parse("2026-01-05T00:10:00Z").toEpochMilli()
        val copy = DayCopy.from(at(550).copy(editor = Editor("primary", 1, emptyList())), now)!!
        assertEquals(now + 40 * 60000L, copy.nextBoundary(now))
        assertEquals(now + 110 * 60000L, copy.nextBoundary(now + 40 * 60000L))
        val midnight = java.time.Instant.parse("2026-01-05T15:00:00Z").toEpochMilli()
        assertEquals(midnight, copy.nextBoundary(midnight - 1))
        assertNull(copy.nextBoundary(midnight))
    }

    @Test fun timing() {
        assertEquals(540, at(539).next?.startMin)
        assertEquals(540, at(540).current?.startMin)
        assertNull(at(590).current)
        assertEquals(660, at(590).next?.startMin)
        assertEquals(listOf(590 to 660), at(600).gaps)
        assertEquals(710, at(710).current?.startMin)
        assertNull(at(760).current)
        assertNull(at(760).next)
        assertTrue(at(550, 7).rows.isEmpty())
        assertEquals("09:00", hm(540))
    }

    @Test fun access() {
        for (scope in listOf(null, Access.DENIED)) assertNull(today(scope, 1, 550) { error("read") })
        assertEquals(3, today(Access.SHARED_PRIMARY, 1, 550) { rows }?.rows?.size)
        assertThrows(IllegalArgumentException::class.java) { today(Access.OWNER, 1, 550) { rows + rows } }
    }
}
