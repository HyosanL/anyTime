package app.rokafa.anytime

data class Block(val day: Int, val startMin: Int, val endMin: Int, val subject: String, val room: String)
// Keep permission checks at one minute while visible. Expire instead of polling forever.
class PageBudget {
    private var remaining = 3
    fun take(): Boolean {
        if (remaining == 0) return false
        remaining--
        return true
    }
}

enum class Access { OWNER, SHARED_PRIMARY, DENIED }

// Owned by a single foreground screen. Never persist credentials or shared schedules.
class OwnerDays {
    private val byDay = mutableMapOf<Int, Today>()
    private var started = 0L
    private var wallMinute = 0L

    fun clear() = byDay.clear()

    fun remaining(now: Long) = (60000L - (now - started)).coerceIn(0, 60000)

    fun read(selected: Int?, now: Long, minute: Long): Today? {
        if (now < started || remaining(now) == 0L || minute != wallMinute) clear()
        return byDay[selected ?: 0]
    }

    fun put(plan: Today, now: Long, minute: Long) {
        val editor = plan.editor
        if (editor == null || plan.sharing == null || editor.day !in 1..7) return clear()
        read(null, now, minute)
        val previous = byDay.values.firstOrNull()
        if (previous?.editor?.table != editor.table || previous.sharing != plan.sharing ||
            previous.minute != plan.minute) clear()
        if (byDay.isEmpty()) { started = now; wallMinute = minute }
        // Existing member reads include the whole primary table in one server snapshot.
        // Never manufacture editable or shared records from a daily-only response.
        if (plan.week != null && plan.serverDay != null && editor.items.isEmpty()) {
            byDay.clear()
            val grouped = plan.week.groupBy { it.day }
            for (day in 1..7) {
                val rows = grouped[day].orEmpty()
                if (rows.zipWithNext().any { (a, b) -> a.endMin > b.startMin }) continue
                val daily = plan.copy(rows = rows, isToday = day == plan.serverDay, editor = editor.copy(day = day))
                byDay[day] = daily
                if (daily.isToday) byDay[0] = daily
            }
        }
        byDay[editor.day] = plan
        if (plan.isToday) byDay[0] = plan
    }
}

data class Today(val rows: List<Block>, val minute: Int, val isToday: Boolean = true, val sharing: Boolean? = null,
                 val editor: Editor? = null, val week: List<Block>? = null,
                 val tableLabel: String = "이번 학기 시간표", internal val serverDay: Int? = null) {
    val current = if (!isToday) null else rows.firstOrNull { minute >= it.startMin && minute < it.endMin }
    val next = if (!isToday) null else rows.firstOrNull { it.startMin > minute }
    val gaps = rows.zipWithNext().mapNotNull { (a, b) ->
        if (a.endMin < b.startMin) a.endMin to b.startMin else null
    }
}

fun today(access: Access?, day: Int, minute: Int, read: () -> List<Block>): Today? {
    if (access != Access.OWNER && access != Access.SHARED_PRIMARY) return null
    require(day in 1..7 && minute in 0..1439)
    val rows = read().filter { it.day == day }.sortedBy { it.startMin }
    require(rows.all { it.startMin >= 0 && it.startMin < it.endMin && it.endMin <= 1440 })
    require(rows.zipWithNext().all { (a, b) -> a.endMin <= b.startMin })
    return Today(rows, minute)
}

fun hm(m: Int) = "%02d:%02d".format(java.util.Locale.ROOT, m / 60, m % 60)

data class DayCopy(val saved: Long, val rows: List<Block>) {
    fun at(now: Long): Today? {
        val clock = seoul(now)
        if (now < saved || clock.toLocalDate() != seoul(saved).toLocalDate()) return null
        if (rows.any { it.day != clock.dayOfWeek.value }) return null
        return today(Access.OWNER, clock.dayOfWeek.value, clock.hour * 60 + clock.minute) { rows }
    }

    fun nextDisplay(now: Long): Long? {
        val plan = at(now) ?: return null
        if (plan.current != null || plan.next != null) return now + 60000L - now % 60000L
        return nextBoundary(now)
    }

    fun nextBoundary(now: Long): Long? {
        val plan = at(now) ?: return null
        val clock = seoul(now)
        val midnight = clock.toLocalDate().atStartOfDay(clock.zone).toInstant().toEpochMilli()
        val minute = plan.current?.endMin ?: plan.next?.startMin ?: 1440
        return midnight + minute * 60000L
    }

    fun encode(timesOnly: Boolean): String {
        val entries = org.json.JSONArray()
        for (row in rows) {
            val value = org.json.JSONArray().put(row.day).put(row.startMin).put(row.endMin)
            if (!timesOnly) value.put(row.subject)
            entries.put(value)
        }
        return org.json.JSONArray().put(saved).put(entries).toString()
    }

    companion object {
        fun from(plan: Today, now: Long): DayCopy? {
            if (!plan.isToday || plan.editor?.day != seoul(now).dayOfWeek.value) return null
            val copy = DayCopy(now, plan.rows.map { it.copy(room = "") })
            return copy.takeIf { it.at(now) != null }
        }
        fun decode(value: String): DayCopy {
            val data = org.json.JSONArray(value)
            val rows = data.getJSONArray(1)
            return DayCopy(data.getLong(0), List(rows.length()) { index ->
                val row = rows.getJSONArray(index)
                Block(row.getInt(0), row.getInt(1), row.getInt(2), row.optString(3, ""), "")
            })
        }
    }
}

fun Today.widgetLines(): Pair<String, String> {
    val currentLine = current?.let { "수업 중 · " + hm(it.endMin) + " 종료" }
        ?: if (rows.isEmpty()) "수업 없음" else if (next == null) "수업 종료" else "빈 시간"
    return currentLine to (next?.let { "다음 " + hm(it.startMin) } ?: "남은 수업 없음")
}

data class Reminder(val fire: Long, val start: Long)

fun shouldDeliver(saved: Long, fire: Long, start: Long, now: Long) =
    saved > 0 && saved == fire && now in fire until start

private fun seoul(now: Long) = java.time.Instant.ofEpochMilli(now).atZone(java.time.ZoneId.of("Asia/Seoul"))

fun Today.containsStart(start: Long, now: Long): Boolean {
    val time = seoul(now)
    val midnight = time.toLocalDate().atStartOfDay(time.zone).toInstant().toEpochMilli()
    return isToday && editor?.day == time.dayOfWeek.value && rows.any { midnight + it.startMin * 60000L == start }
}

fun reminder(plan: Today, lead: Int, now: Long): Reminder? {
    if (lead !in listOf(5, 10, 15)) return null
    val next = plan.next ?: return null
    val time = seoul(now)
    val start = time.toLocalDate().atStartOfDay(time.zone).plusMinutes(next.startMin.toLong()).toInstant().toEpochMilli()
    val fire = start - lead * 60000L
    if (!plan.containsStart(start, now) || fire <= now || next.startMin - lead <= plan.minute) return null
    return Reminder(fire, start)
}
