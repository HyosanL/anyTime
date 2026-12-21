package app.rokafa.anytime

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.time.Instant
import java.time.ZoneId

private const val CHANNEL = "class-reminder"
private const val ID = 701

object Reminders {
    private fun intent(context: Context, fireAt: Long = 0L) =
        Intent(context, ReminderReceiver::class.java).putExtra("fire", fireAt)

    private fun store(context: Context) = context.getSharedPreferences(CHANNEL, Context.MODE_PRIVATE)
    fun pending(context: Context) = store(context).getLong("fire", 0L)

    fun clear(context: Context) {
        store(context).edit().clear().apply()
        val previous = PendingIntent.getBroadcast(context, ID, intent(context),
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)
        previous?.let {
            context.getSystemService(AlarmManager::class.java)?.cancel(it)
            it.cancel()
        }
        context.getSystemService(NotificationManager::class.java)?.cancel(ID)
    }

    fun schedule(context: Context, plan: Today, lead: Int): String {
        val now = System.currentTimeMillis()
        val alarm = reminder(plan, lead, now) ?: return "다음 수업과 알림 시각을 확인해 주세요."
        val notifications = context.getSystemService(NotificationManager::class.java) ?: return "알림을 사용할 수 없습니다."
        notifications.createNotificationChannel(NotificationChannel(CHANNEL, "다음 수업", NotificationManager.IMPORTANCE_DEFAULT))
        if (!notifications.areNotificationsEnabled() ||
            notifications.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE) {
            return "기기 설정에서 수업 알림을 허용해 주세요."
        }
        if (pending(context) == alarm.fire && store(context).getLong("start", 0L) == alarm.start &&
            PendingIntent.getBroadcast(context, ID, intent(context), PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE) != null)
            return "이미 같은 알림이 예약되어 있습니다."
        val manager = context.getSystemService(AlarmManager::class.java) ?: return "예약을 사용할 수 없습니다."
        clear(context)
        val request = PendingIntent.getBroadcast(context, ID, intent(context, alarm.fire),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        store(context).edit().putLong("fire", alarm.fire).putLong("start", alarm.start).apply()
        return try {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, alarm.fire, request)
            "다음 수업 알림을 예약했습니다."
        } catch (_: SecurityException) {
            clear(context)
            "기기 알림 설정을 확인해 주세요."
        }
    }

    fun reconcile(context: Context, plan: Today) {
        val start = store(context).getLong("start", 0L)
        val now = System.currentTimeMillis()
        if (start != 0L && (start <= now || (plan.isToday && !plan.containsStart(start, now)))) clear(context)
    }

    fun deliver(context: Context, fire: Long) {
        val prefs = store(context)
        val saved = pending(context)
        val start = prefs.getLong("start", 0L)
        val now = System.currentTimeMillis()
        if (saved == fire && start <= now) prefs.edit().clear().apply()
        if (!shouldDeliver(saved, fire, start, now)) return
        prefs.edit().clear().apply()
        if (Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val launch = PendingIntent.getActivity(context, ID, Intent(context, MemberActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("애타 · 수업 알림")
            .setContentText("다음 수업이 곧 시작됩니다.").setContentIntent(launch)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setTimeoutAfter((start - System.currentTimeMillis()).coerceAtLeast(1))
            .setAutoCancel(true).build()
        try { manager.notify(ID, notification) } catch (_: SecurityException) { /* Permission was revoked. */ }
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        Reminders.deliver(context, intent.getLongExtra("fire", 0L))
    }
}

@Composable
fun ReminderControls(plan: Today) {
    val context = LocalContext.current
    val view = androidx.compose.ui.platform.LocalView.current
    var status by remember { mutableStateOf("") }
    var pending by remember(plan.minute) { mutableLongStateOf(Reminders.pending(context)) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        status = if (it) "권한이 허용됐습니다. 원하는 시각을 다시 눌러 주세요." else "기기 설정에서 알림을 허용해 주세요."
    }
    Text("다음 수업 한 번만 알림", style = MaterialTheme.typography.titleMedium)
    Text("수업 내용은 표시하지 않습니다. 절전 상태에서는 늦거나 생략될 수 있습니다.")
    if (plan.next != null) {
        for (minutes in listOf(5, 10, 15)) {
            OutlinedButton(enabled = plan.next.startMin - minutes > plan.minute, onClick = {
                if (Build.VERSION.SDK_INT >= 33 &&
                    context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                } else {
                    val previous = pending
                    status = Reminders.schedule(context, plan, minutes)
                    pending = Reminders.pending(context)
                    if (pending > 0 && pending != previous) view.signal(Cue.CONFIRM)
                    else if (pending == 0L) view.signal(Cue.REJECT)
                }
            }) { Text("${minutes}분 전 예약") }
        }
    }
    if (pending > 0) {
        val time = Instant.ofEpochMilli(pending).atZone(ZoneId.of("Asia/Seoul"))
        TextButton(onClick = { Reminders.clear(context); pending = 0; status = "예약을 취소했습니다." }) {
            Text("서울 " + hm(time.hour * 60 + time.minute) + " 알림 취소")
        }
    }
    if (status.isNotEmpty()) Text(status)
}
