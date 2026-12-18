package app.rokafa.anytime

import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class TodayTest {
    private val input = JSONArray(javaClass.getResourceAsStream("/today.json")!!.bufferedReader().use { it.readText() })
    private val rows = List(input.length()) { i ->
        val r = input.getJSONObject(i)
        Block(r.getInt("day"), r.getInt("startMin"), r.getInt("endMin"), r.getString("subject"), r.getString("room"))
    }
    private fun at(minute: Int, day: Int = 1) = today(Access.OWNER, day, minute) { rows }!!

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
