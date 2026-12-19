package app.rokafa.anytime

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.*

class MemberActivity : ComponentActivity() {
    private var generation by mutableIntStateOf(0)
    private var active by mutableStateOf(false)
    private var member by mutableStateOf<Member?>(null)

    private var offline by mutableStateOf<DayCopy?>(null)
    private val unlock = registerForActivityResult(androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult()) {
        if (it.resultCode == RESULT_OK) {
            val scope = MainScope()
            val version = generation
            scope.launch {
                try {
                    val copy = withContext(Dispatchers.IO) { Quick.read(applicationContext) }
                    if (active && version == generation && Quick.available(applicationContext)) offline = copy
                } catch (_: Exception) { if (active && version == generation) Quick.clear(applicationContext) }
                finally { scope.cancel() }
            }
        }
    }

    @Suppress("DEPRECATION")
    fun openCopy() {
        val manager = getSystemService(android.app.KeyguardManager::class.java)
        manager?.createConfirmDeviceCredentialIntent("오프라인 시간표", "기기 잠금을 확인해 주세요.")?.let { unlock.launch(it) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Quick.prune(this)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val config = packageManager.getApplicationInfo(packageName, android.content.pm.PackageManager.GET_META_DATA).metaData
        val api = runCatching {
            MemberApi(config?.getString("memberProject").orEmpty(), config?.getString("memberClient").orEmpty())
        }.getOrNull()
        setContent {
            MaterialTheme {
                Surface {
                    if (api == null) Text("회원 서비스 연결 준비 중입니다.", Modifier.safeDrawingPadding().padding(20.dp))
                    else if (active) key(generation) {
                        val copy = offline
                        if (copy != null) OfflineView(copy) { offline = null }
                        else MemberScreen(api, member, ::openCopy) {
                            Quick.clear(this@MemberActivity)
                            Reminders.clear(this@MemberActivity)
                            member = it
                        }
                    }
                }
            }
        }
    }

    override fun onStart() { super.onStart(); generation++; active = true }
    override fun onStop() { offline = null; active = false; super.onStop() }
    override fun onDestroy() { member = null; super.onDestroy() }
}

@Composable
private fun MemberScreen(api: MemberApi, member: Member?, openCopy: () -> Unit, session: (Member?) -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val token = member?.token
    val view = androidx.compose.ui.platform.LocalView.current
    var route by remember { mutableStateOf<Route?>(null) }
    var editing by remember { mutableStateOf<Editor?>(null) }
    var changing by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf("") }
    var closing by remember { mutableStateOf(false) }
    var deleted by remember { mutableStateOf(false) }
    var day by remember { mutableStateOf<Int?>(null) }
    var name by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var input by remember { mutableStateOf("") }
    var friend by remember { mutableStateOf("") }
    var plan by remember { mutableStateOf<Today?>(null) }
    var issue by remember { mutableStateOf<Issue?>(null) }
    var loading by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    fun reload(target: String) {
        plan = null
        issue = null
        friend = target
        attempt++
    }
    var courses by remember { mutableStateOf(false) }
    if (courses && token != null) {
        CourseScreen(api, token, { Quick.clear(context); Reminders.clear(context) }) { courses = false; reload("") }
        return
    }
    var library by remember { mutableStateOf<Boolean?>(null) }
    val tables = library
    if (tables != null && token != null) {
        LibraryScreen(api, token, tables, { Quick.clear(context); Reminders.clear(context) }) { library = null; reload("") }
        return
    }
    val access = route
    if (access != null) {
        AccessScreen(api, member, access) { message ->
            route = null
            notice = message
            deleted = false
            password = ""
            reload("")
        }
        return
    }
    val editor = editing
    if (editor != null && token != null) {
        ClassEditor(api, token, editor) { editing = null; reload("") }
        return
    }
    if (closing && member != null) {
        CloseAccount(api, member, cancel = { closing = false }, done = {
            closing = false
            input = ""
            day = null
            reload("")
            session(null)
            deleted = true
        })
        return
    }
    fun setSharing(enabled: Boolean) {
        if (token == null || changing) return
        notice = ""
        plan = null
        changing = true
        scope.launch {
            try {
                withContext(Dispatchers.IO) { api.setSharing(token, enabled) }
                notice = if (enabled) "공개했습니다." else "비공개로 전환했습니다."
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                notice = "공개 설정 결과를 확인할 수 없습니다. 다시 확인해 주세요."
            } finally {
                changing = false
                reload("")
            }
        }
    }
    if (changing) {
        Text("공개 설정 변경 중…", Modifier.safeDrawingPadding().padding(20.dp))
        return
    }
    LaunchedEffect(token, friend, attempt, day) {
        plan = null
        if (token == null) return@LaunchedEffect
        issue = null
        try {
            while (isActive) {
                loading = true
                plan = withContext(Dispatchers.IO) { api.fetch(token, friend, day) }
                if (friend.isEmpty()) plan?.let { Reminders.reconcile(context, it) }
                loading = false
                delay(60000)
                plan = null
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            issue = (e as? MemberError)?.issue ?: Issue.NETWORK
            if (issue == Issue.SESSION || issue == Issue.ELIGIBILITY ||
                (friend.isEmpty() && issue == Issue.DENIED)) {
                Quick.clear(context)
                Reminders.clear(context)
            }
            if (issue == Issue.SESSION) { input = ""; friend = ""; session(null) }
        } finally { loading = false }
    }
    Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState())
        .padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(if (day == null) "오늘 시간표" else "요일별 시간표", Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium)
        if (token == null) {
            if (notice.isNotEmpty()) Text(notice)
            if (deleted) Text("회원 탈퇴가 완료되었습니다.")
            OutlinedTextField(name, { name = it }, label = { Text("회원 아이디") }, singleLine = true)
            OutlinedTextField(password, { password = it }, label = { Text("비밀번호") },
                singleLine = true, visualTransformation = PasswordVisualTransformation())
            Button(enabled = !loading && password.isNotEmpty(), onClick = {
                notice = ""
                deleted = false
                day = null
                val secret = password
                val username = name
                password = ""
                issue = null
                loading = true
                scope.launch {
                    try {
                        val result = withContext(Dispatchers.IO) { api.login(username, secret) }
                        name = ""
                        reload("")
                        session(result)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        issue = (e as? MemberError)?.issue ?: Issue.NETWORK
                    } finally { loading = false }
                }
            }) { Text("기존 회원 로그인") }
            OutlinedButton(enabled = !loading, onClick = { password = ""; route = Route.JOIN }) { Text("회원가입") }
            TextButton(enabled = !loading, onClick = { password = ""; route = Route.RESET }) { Text("계정 복구") }
        } else {
            TextButton(onClick = { notice = ""; day = null; input = ""; reload(""); session(null) }) { Text("로그아웃") }
            OutlinedTextField(input, { input = it }, label = { Text("팔로우한 친구 아이디") }, singleLine = true)
            Button(onClick = { reload(input.trim()) }, enabled = input.isNotBlank()) { Text("공개 시간표 보기") }
            OutlinedButton(onClick = { input = ""; reload("") }) { Text("내 시간표 보기") }
            OutlinedButton(onClick = { plan = null; library = true }) { Text("시간표 만들기 · 전환") }
            OutlinedButton(onClick = { plan = null; courses = true }) { Text("정규 분반 · 강의평") }
            OutlinedButton(onClick = { plan = null; library = false }) { Text("익명 게시판") }
            if (notice.isNotEmpty()) Text(notice)
            WeekdayPicker(day) {
                if (day != it) view.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY)
                day = it
                reload(friend)
            }
            Text(if (friend.isEmpty()) "내 시간표" else "친구 시간표 · $friend")
        }

        if ((token == null || issue == Issue.NETWORK) && !loading) {
            if (Reminders.pending(context) > 0) TextButton(onClick = {
                Reminders.clear(context); notice = "예약을 취소했습니다."; attempt++
            }) { Text("예약한 수업 알림 취소") }
            if (Quick.available(context)) OutlinedButton(onClick = openCopy) {
                Text("저장한 오늘 시간표 열기")
            }
            if (Quick.available(context) || Quick.available(context, true)) TextButton(onClick = {
                Quick.clear(context); notice = "저장한 시간표와 위젯을 비웠습니다."; attempt++
            }) { Text("오프라인 자료와 위젯 지우기") }
        }
        val status = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
        if (loading) Text("확인 중…", status)
        issue?.let {
            Text(it.messageKo, status)
            if (token != null && it == Issue.ELIGIBILITY) {
                Reverify(api, token) { reload(friend) }
                Sharing(null, ::setSharing)
            }
            if (token != null) Button(onClick = { reload(friend) }) { Text("다시 시도") }
        }
        plan?.let {
            if (it.isToday) Text("서울 · " + hm(it.minute))
            TodayContent(it)
            if (friend.isEmpty() && it.isToday && it.editor != null) {
                QuickControls(it)
                ReminderControls(it)
            }
            if (friend.isEmpty() && it.editor != null) OutlinedButton(onClick = {
                Quick.clear(context)
                Reminders.clear(context)
                editing = it.editor
                plan = null
            }) { Text("직접 추가 수업 관리") }
            if (friend.isEmpty() && it.sharing != null) Sharing(it.sharing, ::setSharing)
        }
        if (member != null) TextButton(onClick = { plan = null; route = Route.ISSUE }) { Text("복구 코드 발급") }
        if (member != null) TextButton(onClick = { Quick.clear(context); Reminders.clear(context); plan = null; closing = true }) { Text("회원 탈퇴") }
    }
}
