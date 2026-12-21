package app.rokafa.anytime

import org.json.JSONObject

internal class Summary {
    companion object {
        const val END = 1799020800000L
        fun allowed(now: Long, last: Long, build: Int) =
            now in 60000 until END && last in 0..(now - 60000) && build in 1..1000
    }
    private var ready: Long? = null
    private var launched = false
    private var total = 0L
    private var count = 0L
    private val values = mutableMapOf<String, Int>()

    @Synchronized fun ready(ms: Long) {
        if (!launched) {
            launched = true
            ready = ms.coerceIn(0, 600000)
        }
    }
    private fun add(key: String) { values[key] = ((values[key] ?: 0) + 1).coerceAtMost(600000) }

    @Synchronized fun record(kind: RequestKind, ok: Boolean, elapsed: Long) {
        total += elapsed.coerceIn(0, 600000)
        count++
        val suffix = if (ok) "Ok" else "Fail"
        add("api" + suffix)
        if (!ok) add("errors")
        if (elapsed >= 2000) add("slow")
        if (kind != RequestKind.API) add(kind.name.lowercase() + suffix)
    }

    @Synchronized fun take(now: Long, last: Long, build: Int): ByteArray? {
        if (!allowed(now, last, build) || (ready == null && count == 0L)) return null
        val metrics = JSONObject(values)
        ready?.let { metrics.put("launch", 1).put("readyMs", it) }
        if (count > 0) metrics.put("apiMs", total / count)
        val data = JSONObject().put("app", "anytime").put("os", "android")
            .put("build", build).put("metrics", metrics).toString().toByteArray()
        ready = null
        count = 0
        total = 0
        values.clear()
        return data.takeIf { it.size <= 1024 }
    }
}
