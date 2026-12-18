package app.rokafa.anytime

data class Block(val day: Int, val startMin: Int, val endMin: Int, val subject: String, val room: String)
enum class Access { OWNER, SHARED_PRIMARY, DENIED }

data class Today(val rows: List<Block>, val minute: Int, val isToday: Boolean = true, val sharing: Boolean? = null,
                 val editor: Editor? = null) {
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
