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

private const val TOPIC = "anytime_service_v1"
private const val SERVICE = "service-notice"

// Only shorten the local lifetime. Authentication remains the member API's responsibility.
private fun noticeExpiry(token: String): Long = runCatching {
    val payload = android.util.Base64.decode(token.split('.')[1], android.util.Base64.URL_SAFE)
    val seconds = org.json.JSONObject(String(payload, Charsets.UTF_8)).getLong("exp")
    minOf(Math.multiplyExact(seconds, 1000L), System.currentTimeMillis() + 3600000L)
}.getOrDefault(0L)

object ChangePush {
    private val work = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val main = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var delivered = 0L
    private var lastNotice = 0L // Keep the replay fence across account switches, never persist it.
    @Volatile private var session = ""
    private var expires = 0L
    private var expiry: Job? = null
    private var timeout: Job? = null
    private var topicClient: FirebaseMessaging? = null
    private var deviceToken = ""
    private var attempt = 0L
    private var consent = ""
    var enabled by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var status by mutableStateOf("")
        private set

    fun beginPermission(): String = UUID.randomUUID().toString().also { consent = it }

    fun permissionResult(context: Context, api: MemberApi, member: Member, request: String, granted: Boolean) {
        if (request.isEmpty() || request != consent) return
        consent = ""
        if (granted) enable(context, api, member)
        else status = "기기 설정에서 알림을 허용해 주세요."
    }

    private fun stop(context: Context, message: String = "") {
        consent = ""
        session = ""
        delivered = 0L
        expires = 0L
        deviceToken = ""
        attempt++
        expiry?.cancel()
        timeout?.cancel()
        enabled = false
        busy = false
        status = message
        context.getSystemService(NotificationManager::class.java)?.cancel(ID)
        val client = topicClient
        topicClient = null
        if (client != null) unsubscribe(context, client)
    }

    fun clear(context: Context, api: MemberApi, member: Member?) {
        val previous = session
        stop(context.applicationContext)
        if (!api.existing && member != null && previous.isNotBlank()) work.launch {
            runCatching { api.push(member.token, previous, null) }
        }
    }

    private fun active(context: Context): Boolean {
        if (session.isEmpty() || expires == 0L) return false
        if (System.currentTimeMillis() < expires) return true
        stop(context, "로그인이 만료되었습니다.")
        return false
    }

    private fun unsubscribe(context: Context, client: FirebaseMessaging) {
        runCatching {
            client.unsubscribeFromTopic(TOPIC).addOnCompleteListener { result ->
                // A previous logout can finish after a new opt-in.
                if (topicClient === client && result.isSuccessful && active(context)) subscribe(context, client)
                else if (!result.isSuccessful && session.isEmpty()) status = "기기 알림은 꺼졌지만 구독 해제를 확인하지 못했습니다."
            }
        }.onFailure { status = "구독 해제를 확인하지 못했습니다." }
    }

    private fun subscribe(context: Context, client: FirebaseMessaging) {
        val current = ++attempt
        enabled = false
        busy = true
        timeout?.cancel()
        timeout = main.launch {
            delay(30000)
            if (attempt == current && busy) stop(context, "공지 등록 시간이 초과되었습니다.")
        }
        runCatching {
            client.subscribeToTopic(TOPIC).addOnCompleteListener { result ->
                if (current != attempt) {
                    if (result.isSuccessful && topicClient == null) unsubscribe(context, client)
                } else if (active(context)) {
                    timeout?.cancel()
                    if (!result.isSuccessful) stop(context, "공지 등록에 실패했습니다. 다시 시도해 주세요.")
                    else {
                        enabled = true
                        busy = false
                        status = "현재 로그인 동안 전체 공지를 받습니다."
                    }
                }
            }
        }.onFailure { stop(context, "공지 등록에 실패했습니다.") }
    }

    fun refreshed(context: Context, token: String) {
        val client = topicClient ?: return
        if (token.isBlank() || token == deviceToken || !active(context)) return
        deviceToken = token
        subscribe(context, client)
    }

    fun enable(context: Context, api: MemberApi, member: Member) {
        if (busy || enabled) return
        consent = ""
        val app = context.applicationContext
        val meta = app.packageManager.getApplicationInfo(app.packageName, PackageManager.GET_META_DATA).metaData
        val appId = meta?.getString("pushApp").orEmpty()
        if (!appId.matches(Regex("1:[0-9]+:android:[a-fA-F0-9]+"))) {
            status = "이 빌드에는 원격 알림 설정이 없습니다."
            return
        }
        val manager = app.getSystemService(NotificationManager::class.java) ?: return
        val channel = if (api.existing) SERVICE else CHANGE
        manager.createNotificationChannel(NotificationChannel(channel, if (api.existing) "전체 공지" else "시간표 변경", NotificationManager.IMPORTANCE_DEFAULT))
        if (!manager.areNotificationsEnabled() || manager.getNotificationChannel(channel)?.importance == 0) {
            status = "설정에서 알림을 허용해 주세요."
            return
        }
        val nonce = UUID.randomUUID().toString().replace("-", "")
        delivered = 0L
        session = nonce
        if (api.existing) {
            expires = noticeExpiry(member.token)
            if (expires <= System.currentTimeMillis()) return stop(app, "다시 로그인해 주세요.")
            expiry = main.launch {
                delay((expires - System.currentTimeMillis()).coerceAtLeast(1L))
                if (session == nonce) stop(app, "공지 수신 기간이 끝났습니다.")
            }
        }
        busy = true
        status = "이 기기를 등록하고 있습니다."
        work.launch {
            val registration = runCatching {
                if (FirebaseApp.getApps(app).isEmpty()) {
                    FirebaseApp.initializeApp(app, FirebaseOptions.Builder().setApplicationId(appId)
                        .setGcmSenderId(appId.split(':')[1]).setProjectId(requireNotNull(meta).getString("memberProject")!!)
                        .setApiKey(requireNotNull(meta).getString("memberClient")!!).build())
                }
                val client = FirebaseMessaging.getInstance()
                val device = Tasks.await(client.token, 20, TimeUnit.SECONDS)
                if (!api.existing && nonce == session) api.push(member.token, nonce, device)
                client to device
            }
            withContext(Dispatchers.Main) {
                if (nonce == session) {
                    val pair = registration.getOrNull()
                    if (api.existing) {
                        if (pair == null) stop(app, "기기 등록에 실패했습니다. 다시 시도해 주세요.")
                        else if (active(app)) {
                            topicClient = pair.first
                            deviceToken = pair.second
                            subscribe(app, pair.first)
                        }
                    } else {
                        busy = false
                        enabled = pair != null
                        status = if (enabled) "현재 로그인 동안 이 기기로 알립니다." else "기기 등록에 실패했습니다. 다시 시도해 주세요."
                    }
                } else if (!api.existing && registration.isSuccess) work.launch { runCatching { api.push(member.token, nonce, null) } }
            }
        }
    }

    fun receive(context: Context, data: Map<String, String>, from: String?) {
        if (!enabled || session.isEmpty()) return
        val notice = topicClient != null
        val now = System.currentTimeMillis()
        val raw = data["until"] ?: return
        val end = raw.toLongOrNull() ?: return
        if (notice) {
            if (!active(context) || from != "/topics/$TOPIC" || data.size != 2 ||
                data["kind"] != "serviceNotice" || raw != end.toString() ||
                end <= maxOf(now, lastNotice) || end > now + 120000L) return
        } else if (!acceptChange(data, session, now, delivered)) return
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val open = PendingIntent.getActivity(context, ID, Intent(context, MemberActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(context, if (notice) SERVICE else CHANGE).setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(if (notice) "애타 · 전체 공지" else "애타 · 시간표 변경")
            .setContentText(if (notice) "새 서비스 공지가 있습니다." else "앱에서 최신 시간표를 확인하세요.")
            .setVisibility(Notification.VISIBILITY_PRIVATE).setOnlyAlertOnce(true)
            .setTimeoutAfter(if (notice) minOf(end, expires) - now else 120000L)
            .setContentIntent(open).setAutoCancel(true).build()
        runCatching {
            context.getSystemService(NotificationManager::class.java)?.notify(ID, notification)?.also {
                if (notice) lastNotice = end else delivered = end
            }
        }
    }
}

class ChangeService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        android.os.Handler(mainLooper).post { ChangePush.refreshed(applicationContext, token) }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        if (message.notification != null) return
        android.os.Handler(mainLooper).post { ChangePush.receive(applicationContext, message.data, message.from) }
    }
}

@Composable
fun ChangeControls(api: MemberApi, member: Member) {
    val context = LocalContext.current
    var pending by remember(member) { mutableStateOf("") }
    val label = if (api.existing) "전체 공지" else "변경"
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        ChangePush.permissionResult(context, api, member, pending, it)
        pending = ""
    }
    Text(if (api.existing) "전체 공지 알림" else "시간표 변경 알림", style = MaterialTheme.typography.titleMedium)
    Text(if (api.existing) "[선택] 전체 공지를 받기 위해 Google Firebase에서 기기 푸시 토큰으로 공개 공지 채널을 구독합니다. 개인 메시지는 받지 않습니다. 현재 로그인 중 최대 1시간 표시하며 끄거나 로그아웃하면 구독 해제를 요청합니다. 앱 강제 종료나 연결 실패 시 구독이 남을 수 있습니다. 거부해도 앱을 이용할 수 있습니다." else "[선택] 시간표 변경 알림을 위해 기기 푸시 토큰과 임시 식별자를 서버에 등록합니다. 로그인 중 최대 1시간 사용합니다. 끄거나 로그아웃하면 등록 해제를 요청합니다. 연결 실패 시 만료된 기록은 다음 변경·재등록·계정 삭제까지 남을 수 있습니다. 거부해도 시간표를 이용할 수 있습니다. 마지막 기기 한 대만 받습니다.")
    OutlinedButton(enabled = api.existing || !ChangePush.busy, onClick = {
        if (ChangePush.enabled || ChangePush.busy) ChangePush.clear(context, api, member)
        else if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            pending = ChangePush.beginPermission()
            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        else ChangePush.enable(context, api, member)
    }) { Text(if (ChangePush.busy) "등록 취소" else if (ChangePush.enabled) "$label 알림 끄기" else "동의하고 $label 알림 켜기") }
    if (ChangePush.status.isNotEmpty()) Text(ChangePush.status)
    val unavailable = androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    androidx.compose.material3.TextButton(onClick = {
        val settings = android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName)
        unavailable.value = runCatching { context.startActivity(settings) }.isFailure
    }) { Text("기기 알림 설정 열기") }
    if (unavailable.value) Text("기기 설정에서 애타의 알림 항목을 열어 주세요.")
}
