package app.rokafa.anytime

import android.Manifest
import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.*
import java.util.UUID
import java.util.concurrent.TimeUnit

private const val CHANGE = "schedule-change"
private const val ID = 708

object ChangePush {
    private val work = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var delivered = 0L
    @Volatile private var session = ""
    var enabled by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var status by mutableStateOf("")
        private set

    fun clear(context: Context, api: MemberApi, member: Member?) {
        val previous = session
        delivered = 0L
        session = ""
        enabled = false
        busy = false
        status = ""
        context.getSystemService(NotificationManager::class.java)?.cancel(ID)
        if (member != null && previous.isNotBlank()) work.launch {
            runCatching { api.push(member.token, previous, null) }
        }
    }

    fun enable(context: Context, api: MemberApi, member: Member) {
        if (busy || enabled) return
        val app = context.applicationContext
        val meta = app.packageManager.getApplicationInfo(app.packageName, PackageManager.GET_META_DATA).metaData
        val appId = meta?.getString("pushApp").orEmpty()
        if (!appId.matches(Regex("1:[0-9]+:android:[a-fA-F0-9]+"))) {
            status = "이 빌드에는 원격 알림 설정이 없습니다."
            return
        }
        val manager = app.getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(NotificationChannel(CHANGE, "시간표 변경", NotificationManager.IMPORTANCE_DEFAULT))
        if (!manager.areNotificationsEnabled() || manager.getNotificationChannel(CHANGE)?.importance == 0) {
            status = "설정에서 시간표 변경 알림을 허용해 주세요."
            return
        }
        val nonce = UUID.randomUUID().toString().replace("-", "")
        delivered = 0L
        session = nonce
        busy = true
        status = "이 기기를 등록하고 있습니다."
        work.launch {
            val ok = runCatching {
                if (FirebaseApp.getApps(app).isEmpty()) {
                    FirebaseApp.initializeApp(app, FirebaseOptions.Builder().setApplicationId(appId)
                        .setGcmSenderId(appId.split(':')[1]).setProjectId(requireNotNull(meta).getString("memberProject")!!)
                        .setApiKey(requireNotNull(meta).getString("memberClient")!!).build())
                }
                val device = Tasks.await(FirebaseMessaging.getInstance().token, 20, TimeUnit.SECONDS)
                if (nonce == session) api.push(member.token, nonce, device)
            }.isSuccess
            withContext(Dispatchers.Main) {
                if (nonce == session) {
                    busy = false
                    enabled = ok
                    status = if (ok) "현재 로그인 동안 이 기기로 알립니다." else "기기 등록에 실패했습니다. 다시 시도해 주세요."
                } else if (ok) work.launch { runCatching { api.push(member.token, nonce, null) } }
            }
        }
    }

    fun receive(context: Context, data: Map<String, String>) {
        if (!enabled || !acceptChange(data, session, System.currentTimeMillis(), delivered)) return
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val open = PendingIntent.getActivity(context, ID, Intent(context, MemberActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(context, CHANGE).setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("애타 · 시간표 변경").setContentText("앱에서 최신 시간표를 확인하세요.")
            .setVisibility(Notification.VISIBILITY_PRIVATE).setOnlyAlertOnce(true).setTimeoutAfter(120000)
            .setContentIntent(open).setAutoCancel(true).build()
        runCatching { context.getSystemService(NotificationManager::class.java)?.notify(ID, notification)?.also { delivered = data.getValue("until").toLong() } }
    }
}

class ChangeService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        android.os.Handler(mainLooper).post { ChangePush.receive(applicationContext, message.data) }
    }
}

@Composable
fun ChangeControls(api: MemberApi, member: Member) {
    val context = LocalContext.current
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) ChangePush.enable(context, api, member)
    }
    Text("시간표 변경 알림", style = MaterialTheme.typography.titleMedium)
    Text("[선택] 시간표 변경 알림을 위해 기기 푸시 토큰과 임시 식별자를 서버에 등록합니다. 로그인 중 최대 1시간 사용합니다. 끄거나 로그아웃하면 등록 해제를 요청합니다. 연결 실패 시 만료된 기록은 다음 변경·재등록·계정 삭제까지 남을 수 있습니다. 거부해도 시간표를 이용할 수 있습니다. 마지막 기기 한 대만 받습니다.")
    OutlinedButton(enabled = !ChangePush.busy, onClick = {
        if (ChangePush.enabled) ChangePush.clear(context, api, member)
        else if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        else ChangePush.enable(context, api, member)
    }) { Text(if (ChangePush.enabled) "변경 알림 끄기" else "동의하고 변경 알림 켜기") }
    if (ChangePush.status.isNotEmpty()) Text(ChangePush.status)
    val unavailable = androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    androidx.compose.material3.TextButton(onClick = {
        val settings = android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName)
        unavailable.value = runCatching { context.startActivity(settings) }.isFailure
    }) { Text("기기 알림 설정 열기") }
    if (unavailable.value) Text("기기 설정에서 애타의 알림 항목을 열어 주세요.")
}
