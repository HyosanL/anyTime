package app.rokafa.anytime

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SummaryTest {
    @Test fun limits() {
        val s = Summary()
        s.ready(810000)
        s.record(RequestKind.AUTH, true, 2000)
        s.record(RequestKind.FILE, false, 10)
        s.record(RequestKind.PUSH, true, 3)
        val now = Summary.END - 1
        assertNull(s.take(now, now - 59999, 2))
        assertNull(s.take(now, now + 1, 2))
        assertNull(s.take(now, 0, 0))
        assertNull(s.take(now, 0, 1001))
        assertNull(s.take(Summary.END, 0, 2))
        val data = s.take(now, now - 60000, 2)!!
        assertTrue(data.size <= 1024)
        val json = JSONObject(String(data))
        assertEquals(setOf("os","app","build","metrics"), json.keys().asSequence().toSet())
        val m = json.getJSONObject("metrics")
        assertEquals(setOf("launch","readyMs","apiMs","apiOk","apiFail","slow","authOk","fileFail","pushOk","errors"), m.keys().asSequence().toSet())
        assertEquals(600000, m.getInt("readyMs"))
        assertEquals(671, m.getInt("apiMs"))
        assertEquals(1, m.getInt("errors"))
        assertNull(s.take(now, 0, 2))
    }
}
