package app.rokafa.anytime

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.*

@Composable
private fun PrivacySummary(existing: Boolean) {
    var open by remember { mutableStateOf(false) }
    TextButton(onClick = { open = !open }) { Text(if (open) "개인정보 안내 닫기" else "개인정보 처리 안내") }
    if (open) {
        if (existing) Text("게시글과 댓글은 게시판 회원에게 보입니다. 사진을 선택하면 업로드 전 크기를 줄입니다. 첨부에 개인정보를 넣지 마세요.")
        Text("회원 인증과 개인 시간표를 위해 아이디·인증 정보·수업 및 설정을 처리합니다. 가입과 자격 갱신에만 위치 확인을 요청합니다. 시간표는 가입 시 비공개입니다.")
        Text("시간표 공유, 기기 보관과 알림은 선택입니다. 내 정보에서 공유와 알림을 끄거나 저장본을 지울 수 있습니다. 위젯에 표시한 시간은 기기를 보는 다른 사람도 볼 수 있습니다.")
        Text("인증과 저장에는 Google Firebase를, 첨부 처리에는 Cloudflare를 이용합니다. 원격 알림을 켜면 Google FCM을 사용하며 iPhone에서는 Apple을 통해 전달합니다.")
        Text("내 정보에서 탈퇴하면 계정과 개인 시간표가 삭제됩니다. 게시물·강의평·첨부 등은 남을 수 있으니 먼저 삭제하세요. 열람·정정·삭제·처리정지와 동의 철회는 계정 지원 창구로 요청하세요. 비밀번호와 복구 코드는 보내지 마세요.")
    }
}

class MemberActivity : ComponentActivity() {
    private var choosingPhoto = false
    private val timer = android.os.Handler(android.os.Looper.getMainLooper())
    private val expireChoice = Runnable {
        choosingPhoto = false
        if (!lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED)) active = false
    }
    fun beginPhotoChoice() {
        choosingPhoto = true
        timer.removeCallbacks(expireChoice)
        timer.postDelayed(expireChoice, 120000L)
    }
    fun endPhotoChoice() {
        timer.removeCallbacks(expireChoice)
        choosingPhoto = false
    }

    private var generation by mutableIntStateOf(0)
    private var active by mutableStateOf(false)
    private var member by mutableStateOf<Member?>(null)

    private var activeApi: MemberApi? = null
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
        val start = android.os.SystemClock.elapsedRealtime()
        super.onCreate(savedInstanceState)
        Quick.prune(this)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val config = packageManager.getApplicationInfo(packageName, android.content.pm.PackageManager.GET_META_DATA).metaData
        val api = runCatching {
            MemberApi(config?.getString("memberProject").orEmpty(), config?.getString("memberClient").orEmpty(), existing = config?.getString("memberMode") == "existing-v1")
        }.getOrNull()
        activeApi = api
        api?.let(Solo::attach)
        setContent {
            MaterialTheme {
                Surface {
                    if (api == null) Text("회원 서비스 연결 준비 중입니다.", Modifier.safeDrawingPadding().padding(20.dp))
                    else if (active) key(generation) {
                        LaunchedEffect(Unit) { Solo.observe(applicationContext, start) }
                        val copy = offline
                        if (copy != null) OfflineView(copy) { offline = null }
                        else MemberScreen(api, member, ::openCopy) {
                            ChangePush.clear(this@MemberActivity, api, member)
                            Quick.clear(this@MemberActivity)
                            Reminders.clear(this@MemberActivity)
                            member = it
                        }
                    }
                }
            }
        }
    }

    override fun onStart() { super.onStart(); if (!active) generation++; active = true }
    override fun onStop() { offline = null; if (!choosingPhoto) active = false; super.onStop() }
    override fun onDestroy() {
        endPhotoChoice()
        activeApi?.let { ChangePush.clear(this, it, member) }
        member = null
        super.onDestroy()
    }
}

@Composable
private fun MemberScreen(api: MemberApi, member: Member?, openCopy: () -> Unit, session: (Member?) -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val token = member?.token
    val view = androidx.compose.ui.platform.LocalView.current
    var tab by remember(token) { mutableIntStateOf(0) }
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
        androidx.activity.compose.BackHandler { courses = false; reload("") }
        CourseScreen(api, token, { Quick.clear(context); Reminders.clear(context) }) { courses = false; reload("") }
        return
    }
    var library by remember { mutableStateOf<Boolean?>(null) }
    val tables = library
    if (tables != null && token != null) {
        androidx.activity.compose.BackHandler { library = null; reload("") }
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
            if (access == Route.CHANGE && message.isNotEmpty()) { day = null; input = ""; session(null) }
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
    val days = remember(token, friend, attempt) { OwnerDays() }
    var paused by remember(token, friend, attempt, day) { mutableStateOf(false) }
    LaunchedEffect(token, friend, attempt, day) {
        plan = null
        if (token == null) return@LaunchedEffect
        issue = null
        try {
            val budget = PageBudget()
            while (isActive) {
                loading = true
                val start = android.os.SystemClock.elapsedRealtime()
                val minute = System.currentTimeMillis() / 60000
                val hit = if (friend.isEmpty()) days.read(day, start, minute) else null
                val result = hit ?: withContext(Dispatchers.IO) { api.fetch(token, friend, day) }
                if (friend.isEmpty() && hit == null) days.put(result, start, minute)
                plan = result
                if (friend.isEmpty()) plan?.let { Reminders.reconcile(context, it) }
                loading = false
                delay(if (hit == null) 60000L else days.remaining(android.os.SystemClock.elapsedRealtime()))
                days.clear()
                plan = null
                val saving = context.getSystemService(android.os.PowerManager::class.java)?.isPowerSaveMode == true
                if (api.existing || saving || tab != 0 || !result.isToday || friend.isNotEmpty() || !budget.take()) {
                    paused = true
                    return@LaunchedEffect
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            days.clear()
            issue = (e as? MemberError)?.issue ?: Issue.NETWORK
            if (issue == Issue.SESSION || issue == Issue.ELIGIBILITY ||
                (friend.isEmpty() && issue == Issue.DENIED)) {
                ChangePush.clear(context, api, member)
                Quick.clear(context)
                Reminders.clear(context)
            }
            if (issue == Issue.SESSION) { input = ""; friend = ""; session(null) }
        } finally { loading = false }
    }
    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
    if (member != null) {
        TabRow(selectedTabIndex = tab) {
            listOf("시간표", "수업", "게시판", "내 정보").forEachIndexed { index, title ->
                Tab(selected = tab == index, onClick = {
                    if (tab != index) view.signal(Cue.SELECT)
                    if (index == 2) { plan = null; library = false }
                    else {
                        if (friend.isNotEmpty()) { input = ""; reload("") }
                        tab = index
                    }
                }, text = { Text(title) })
            }
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(key(tab) { rememberScrollState() })
        .padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(when { token == null -> "애타"; tab == 1 -> "수업 관리"; tab == 3 -> "내 정보"; day == null -> "오늘 시간표"; else -> "요일별 시간표" }, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium)
        if (token == null) {
            if (notice.isNotEmpty()) Text(notice)
            if (deleted) Text("회원 탈퇴가 완료되었습니다.")
            PrivacySummary(api.existing)
            val passwordFocus = remember { FocusRequester() }
            val focus = androidx.compose.ui.platform.LocalFocusManager.current
            fun signIn() {
                if (loading || name.isBlank() || password.isEmpty()) return
                focus.clearFocus()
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
                        view.signal(Cue.CONFIRM)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        view.signal(Cue.REJECT)
                        issue = (e as? MemberError)?.issue ?: Issue.NETWORK
                    } finally { loading = false }
                }
            }
            OutlinedTextField(name, { name = it }, label = { Text("회원 아이디") }, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Next, autoCorrectEnabled = false),
                keyboardActions = KeyboardActions(onNext = { passwordFocus.requestFocus() }))
            OutlinedTextField(password, { password = it }, label = { Text("비밀번호") },
                modifier = Modifier.focusRequester(passwordFocus), singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { signIn() }))
            Button(enabled = !loading && name.isNotBlank() && password.isNotEmpty(), onClick = ::signIn) { Text("기존 회원 로그인") }
            OutlinedButton(enabled = !loading, onClick = { password = ""; route = Route.JOIN }) { Text("회원가입") }
            if (!api.existing) TextButton(enabled = !loading, onClick = { password = ""; route = Route.RESET }) { Text("계정 복구") }
        } else {
            if (tab == 3) {
                PrivacySummary(api.existing)
                ChangeControls(api, requireNotNull(member))
                HorizontalDivider()
                Text("계정", style = MaterialTheme.typography.titleMedium)
            TextButton(onClick = { notice = ""; day = null; input = ""; reload(""); session(null) }) { Text("로그아웃") }
            } else if (tab == 1) {
            if (!api.existing) {
            Text("친구 시간표", style = MaterialTheme.typography.titleMedium)
            OutlinedTextField(input, { input = it }, label = { Text("팔로우한 친구 아이디") }, singleLine = true)
            Button(onClick = { tab = 0; reload(input.trim()) }, enabled = input.isNotBlank()) { Text("공개 시간표 보기") }
            OutlinedButton(onClick = { tab = 0; input = ""; reload("") }) { Text("내 시간표 보기") }
            HorizontalDivider()
            }
            Text("이번 학기", style = MaterialTheme.typography.titleMedium)
            OutlinedButton(onClick = { plan = null; library = true }) { Text(if (api.existing) "이번 학기 시간표 목록" else "시간표 만들기 · 전환") }
            if (api.existing) Text("시간표의 요일을 선택해 수업과 공강을 확인하세요.")
            else OutlinedButton(onClick = { plan = null; courses = true }) { Text("정규 분반 · 강의평") }
            } else {
            if (notice.isNotEmpty()) Text(notice)
            WeekdayPicker(day) {
                if (day != it) {
                    view.signal(Cue.SELECT)
                    day = it
                } else if (issue != null) reload(friend)
            }
            if (friend.isNotEmpty()) TextButton(onClick = { input = ""; reload("") }) { Text("친구 시간표 · $friend  /  내 시간표로") }
            }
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
        if (paused) OutlinedButton(onClick = { reload(friend) }) { Text("시간표 다시 확인") }
        if (loading) Text("확인 중…", status)
        issue?.let {
            Text(it.messageKo, status)
            if (token != null && it == Issue.ELIGIBILITY) {
                Reverify(api, token) { reload(friend) }
                if (!api.existing) Sharing(null, ::setSharing)
            }
            if (token != null) Button(onClick = { reload(friend) }) { Text("다시 시도") }
        }
        plan?.let {
            if (tab == 0 && it.isToday) Text("서울 · " + hm(it.minute))
            if (tab == 0) TodayContent(it)
            if (friend.isEmpty() && it.isToday && it.editor != null) {
                if (tab == 3) QuickControls(it)
                if (tab == 0) ReminderControls(it)
            }
            if (!api.existing && tab == 1 && friend.isEmpty() && it.editor != null) OutlinedButton(onClick = {
                Quick.clear(context)
                Reminders.clear(context)
                editing = it.editor
                plan = null
            }) { Text("직접 추가 수업 관리") }
            if (!api.existing && tab == 3 && friend.isEmpty() && it.sharing != null) Sharing(it.sharing, ::setSharing)
        }
        if (!api.existing && member != null && tab == 3) TextButton(onClick = { plan = null; route = Route.ISSUE }) { Text("복구 코드 발급") }
        if (member != null && tab == 3) OutlinedButton(onClick = { plan = null; route = Route.CHANGE }) { Text("비밀번호 변경") }
        if (member != null && tab == 3) TextButton(onClick = { plan = null; closing = true }) { Text("회원 탈퇴") }
    }
    }
}
