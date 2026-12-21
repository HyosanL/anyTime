package app.rokafa.anytime

import android.content.Context
import android.os.SystemClock
import kotlinx.coroutines.*
import java.net.CookieHandler
import java.net.URL
import javax.net.ssl.HttpsURLConnection

internal object Solo {
    private val summary = Summary()
    private const val endpoint = "https://aceteam.rokafa.app/api/solo-diagnostics"
    private const val key = "lastAttempt"

    fun attach(api: MemberApi) {
        api.measure = { kind, ok, ms ->
            if (System.currentTimeMillis() < Summary.END) summary.record(kind, ok, ms)
        }
    }

    @Suppress("DEPRECATION")
    suspend fun observe(context: Context, start: Long) {
        if (System.currentTimeMillis() >= Summary.END) return
        summary.ready(SystemClock.elapsedRealtime() - start)
        delay(10000)
        while (currentCoroutineContext().isActive && System.currentTimeMillis() < Summary.END) {
            withContext(Dispatchers.IO) { runCatching { flush(context) } }
            delay(60000)
        }
    }

    @Suppress("DEPRECATION")
    @Synchronized private fun flush(context: Context) {
        if (CookieHandler.getDefault() != null) return
        val prefs = context.getSharedPreferences("solo-v1", Context.MODE_PRIVATE)
        val build = context.packageManager.getPackageInfo(context.packageName, 0).versionCode
        val now = System.currentTimeMillis()
        val bytes = summary.take(now, prefs.getLong(key, 0L), build) ?: return
        if (!prefs.edit().putLong(key, now).commit() || System.currentTimeMillis() >= Summary.END) return
        val conn = URL(endpoint).openConnection() as HttpsURLConnection
        try {
            conn.instanceFollowRedirects = false
            conn.useCaches = false
            conn.allowUserInteraction = false
            conn.connectTimeout = 5000
            conn.readTimeout = 5000
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("X-Ace-Consent", "solo-v1")
            conn.doOutput = true
            conn.setFixedLengthStreamingMode(bytes.size)
            conn.outputStream.use { it.write(bytes) }
            conn.responseCode
        } finally { conn.disconnect() }
    }
}
