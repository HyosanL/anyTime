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
