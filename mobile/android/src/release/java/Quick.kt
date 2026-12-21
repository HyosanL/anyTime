package app.rokafa.anytime

import android.app.*
import android.appwidget.*
import android.content.*
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.widget.RemoteViews
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import java.security.KeyStore
import javax.crypto.*
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.*

private const val ALIAS = "today-offline-v1"
private const val WIDGET = "widget-times"
private const val OFFLINE = "offline"
private fun Context.copies() = getSharedPreferences("today-copy", Context.MODE_PRIVATE)

object Quick {
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance("AES", "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        return generator.generateKey()
    }

    fun available(context: Context, widget: Boolean = false): Boolean {
        val prefs = context.copies()
        val time = prefs.getLong(if (widget) "shown" else "saved", 0)
        return time > 0 && DayCopy(time, emptyList()).at(System.currentTimeMillis()) != null &&
            prefs.contains(if (widget) WIDGET else OFFLINE)
    }

    fun clear(context: Context) {
        context.copies().edit().clear().apply()
        TimeWidget.refresh(context)
    }

    fun prune(context: Context) {
        val prefs = context.copies()
        if (prefs.contains(OFFLINE) && !available(context)) prefs.edit().remove(OFFLINE).remove("saved").apply()
        if (prefs.contains(WIDGET) && !available(context, true)) {
            prefs.edit().remove(WIDGET).remove("shown").apply()
            TimeWidget.refresh(context)
        }
    }

    suspend fun save(context: Context, plan: Today, widget: Boolean) {
        val copy = requireNotNull(DayCopy.from(plan, System.currentTimeMillis()))
        val prefs = context.copies()
        if (widget) {
            prefs.edit().putString(WIDGET, copy.encode(true)).putLong("shown", copy.saved).apply()
            TimeWidget.refresh(context)
        } else {
            require(context.getSystemService(KeyguardManager::class.java)?.isDeviceSecure == true)
            val encrypted = withContext(Dispatchers.IO) {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, key())
                Base64.encodeToString(cipher.iv + cipher.doFinal(copy.encode(false).toByteArray()), Base64.NO_WRAP)
            }
            prefs.edit().putString(OFFLINE, encrypted).putLong("saved", copy.saved).apply()
        }
    }

    fun read(context: Context): DayCopy {
        check(available(context))
        val bytes = Base64.decode(context.copies().getString(OFFLINE, ""), Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        return DayCopy.decode(String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
    }
}

class TimeWidget : AppWidgetProvider() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == BOUNDARY) refresh(context) else super.onReceive(context, intent)
    }

    override fun onDisabled(context: Context) {
        context.copies().edit().remove(WIDGET).remove("shown").apply()
        schedule(context, null)
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        refresh(context)
    }

    companion object {
        private const val BOUNDARY = "app.rokafa.anytime.WIDGET_BOUNDARY"

        private fun schedule(context: Context, moment: Long?) {
            val alarm = context.getSystemService(AlarmManager::class.java) ?: return
            val intent = Intent(context, TimeWidget::class.java).setAction(BOUNDARY)
            val request = PendingIntent.getBroadcast(context, 705, intent, PendingIntent.FLAG_IMMUTABLE)
            if (moment == null) alarm.cancel(request)
            else alarm.set(AlarmManager.RTC, moment, request)
        }

        fun refresh(context: Context) {
            val manager = AppWidgetManager.getInstance(context) ?: return
            val component = ComponentName(context, TimeWidget::class.java)
            if (manager.getAppWidgetIds(component).isEmpty()) return
            val now = System.currentTimeMillis()
            val value = context.copies().getString(WIDGET, null)
            val copy = runCatching { value?.let { DayCopy.decode(it) }?.takeIf { it.at(now) != null } }.getOrNull()
            schedule(context, copy?.nextBoundary(now))
            val lines = copy?.at(now)?.widgetLines()
            if (lines == null && value != null) context.copies().edit().remove(WIDGET).remove("shown").apply()
            val clock = java.time.Instant.ofEpochMilli(now).atZone(java.time.ZoneId.of("Asia/Seoul"))
            val label = java.time.format.DateTimeFormatter.ofPattern("M/d HH:mm").format(clock)
            val res = context.resources
            val layout = res.getIdentifier("today_widget", "layout", context.packageName)
            val views = RemoteViews(context.packageName, layout)
            views.setTextViewText(android.R.id.text1, if (lines == null) "애타 · 오늘 시간표" else "애타 · 서울 $label 기준")
            views.setTextViewText(android.R.id.text2, lines?.let { it.first + "\n" + it.second } ?: "앱에서 위젯 시간 표시를 눌러 주세요.")
            val intent = Intent(context, MemberActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            views.setOnClickPendingIntent(android.R.id.content, PendingIntent.getActivity(context, 704, intent, PendingIntent.FLAG_IMMUTABLE))
            manager.updateAppWidget(component, views)
        }
    }
}

@Composable
fun QuickControls(plan: Today) {
    val context = LocalContext.current
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    var status by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    Text("오늘 시간표 보관", style = MaterialTheme.typography.titleMedium)
    Text("서울 자정까지 보관합니다. 오프라인에는 과목과 시간만, 위젯에는 시간만 표시합니다. 변경 후 다시 저장하세요.")
    for (widget in listOf(false, true)) {
        OutlinedButton(enabled = !saving, onClick = {
            saving = true
            scope.launch {
                try {
                    Quick.save(context, plan, widget)
                    status = if (widget) "홈 화면에 애타 위젯을 추가하세요." else "기기 잠금 확인 후 오프라인에서 볼 수 있습니다."
                    view.signal(Cue.CONFIRM)
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { view.signal(Cue.REJECT); status = "기기 화면 잠금 설정과 시간을 확인해 주세요." }
                finally { saving = false }
            }
        }) { Text(if (widget) "위젯 시간 표시" else "오프라인 저장") }
    }
    TextButton(enabled = !saving, onClick = { Quick.clear(context); status = "저장한 시간표와 위젯을 비웠습니다." }) {
        Text("오프라인 자료와 위젯 지우기")
    }
    if (status.isNotEmpty()) Text(status)
}

@Composable
fun OfflineView(copy: DayCopy, close: () -> Unit) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(copy) {
        while (isActive) {
            val next = copy.nextDisplay(now) ?: run { close(); return@LaunchedEffect }
            delay((next - System.currentTimeMillis()).coerceAtLeast(1L))
            now = System.currentTimeMillis()
            if (now < copy.saved) { close(); return@LaunchedEffect }
        }
    }
    Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Button(onClick = close) { Text("닫기") }
        val time = java.time.Instant.ofEpochMilli(copy.saved).atZone(java.time.ZoneId.of("Asia/Seoul"))
        Text("오프라인 · 서울 " + hm(time.hour * 60 + time.minute) + " 저장본", style = MaterialTheme.typography.titleLarge)
        Text("저장 이후 변경은 반영되지 않습니다.")
        copy.at(now)?.let { TodayContent(it) }
    }
}
