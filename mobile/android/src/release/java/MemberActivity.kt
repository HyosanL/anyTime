package app.rokafa.anytime

import android.os.Bundle
import androidx.compose.ui.Alignment
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Color
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.background
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.foundation.clickable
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
private fun LoginField(label: String, text: String, update: (String) -> Unit,
                       passwordFocus: FocusRequester? = null, next: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    val password = passwordFocus != null
    val ink = MaterialTheme.colorScheme.onSurface
    BasicTextField(text, update, textStyle = MaterialTheme.typography.bodyLarge.copy(color = ink),
        singleLine = true, modifier = Modifier.fillMaxWidth()
            .then(if (passwordFocus != null) Modifier.focusRequester(passwordFocus) else Modifier)
            .onFocusChanged { focused = it.isFocused }.semantics { contentDescription = label },
        cursorBrush = androidx.compose.ui.graphics.SolidColor(MaterialTheme.colorScheme.primary),
        keyboardOptions = KeyboardOptions(keyboardType = if (password) KeyboardType.Password else KeyboardType.Ascii,
            imeAction = if (password) ImeAction.Go else ImeAction.Next, autoCorrectEnabled = false),
        keyboardActions = KeyboardActions(onGo = { next() }, onNext = { next() }),
        visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
        decorationBox = { field ->
            val caption: @Composable () -> Unit = {
                Text(label, Modifier.clearAndSetSemantics {}, style = MaterialTheme.typography.titleSmall)
            }
            val input: @Composable () -> Unit = {
                Box(contentAlignment = Alignment.CenterStart, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    if (text.isEmpty()) Text(label, Modifier.clearAndSetSemantics {}, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    field()
                }
            }
            val row = Modifier.background(if (focused) MaterialTheme.colorScheme.primary.copy(alpha = .09f) else Color.Transparent)
                .padding(horizontal = 16.dp, vertical = 3.dp)
            if (androidx.compose.ui.platform.LocalDensity.current.fontScale > 1.35f) Column(row) { caption(); input() }
            else Row(row, verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.width(84.dp)) { caption() }
                Box(Modifier.weight(1f)) { input() }
            }
        })
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
private fun StudyLink(calculator: Boolean, open: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = open).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Box(Modifier.size(36.dp).background(if (calculator) Color(0xFF0D9488) else MaterialTheme.colorScheme.primary,
            RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) {
            Icon(painterResource(if (calculator) R.drawable.nav_calc else R.drawable.nav_book), null, tint = Color.White)
        }
        Column(Modifier.weight(1f)) {
            Text(if (calculator) "학점·과락 계산" else "내 이수과정", style = MaterialTheme.typography.titleMedium)
            Text(if (calculator) "평점, 기말에서 필요한 점수" else "다음 학기 과목, 남은 학점",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text("›", Modifier.clearAndSetSemantics {})
    }
}

@Composable
private fun PrivacySummary(existing: Boolean, inline: Boolean = false) {
    var open by remember { mutableStateOf(inline) }
    if (!inline) TextButton(onClick = { open = !open }) { Text(if (open) "개인정보 안내 닫기" else "개인정보 처리 안내") }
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
            val palette = if (androidx.compose.foundation.isSystemInDarkTheme())
                darkColorScheme(primary = Color(0xFF7AA7E6), surface = Color(0xFF161B24), background = Color(0xFF0B0F16), onBackground = Color(0xFFE7EDF4),
                    onPrimary = androidx.compose.ui.graphics.Color(0xFF0D265E))
            else lightColorScheme(primary = Color(0xFF1E4D8C), surface = Color.White, background = Color(0xFFF5F6F8), onBackground = Color(0xFF0F172A),
                onPrimary = androidx.compose.ui.graphics.Color.White)
            MaterialTheme(colorScheme = palette) {
                Surface(color = MaterialTheme.colorScheme.background) {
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
    var friendsOpen by remember(token) { mutableStateOf(false) }
    var study by remember(token) { mutableStateOf<Boolean?>(null) }
    val calculator = study
    if (token != null && (friendsOpen || calculator != null)) {
        val close = { friendsOpen = false; study = null; reload("") }
        androidx.activity.compose.BackHandler(onBack = close)
        if (calculator != null) StudyTools(api, token, calculator, close)
        else FriendDirectory(api, token, close)
        return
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
    val outsideSchedule = tab == 2 || (api.existing && tab in listOf(1, 4, 5))
    LaunchedEffect(token, friend, attempt, day, outsideSchedule) {
        plan = null
        if (token == null || outsideSchedule) { days.clear(); return@LaunchedEffect }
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
    val status = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
    fun navigate(target: Int) {
        if (target == tab) return
        view.signal(Cue.SELECT)
        if (friend.isNotEmpty()) { input = ""; reload("") }
        tab = target
    }
    androidx.activity.compose.BackHandler(enabled = tab != 0 && member != null) { navigate(0) }
    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
    Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
    if (member != null && tab == 2) {
        LibraryScreen(api, member.token, false, {}) { navigate(0) }
    } else if (member != null && api.existing && tab in listOf(1, 4, 5)) {
        CampusDirectory(api, member.token, tab)
    } else {
    Column(Modifier.widthIn(max = 600.dp).fillMaxSize().verticalScroll(key(tab) { rememberScrollState() })
        .padding(16.dp), verticalArrangement = if (member == null) Arrangement.spacedBy(16.dp, Alignment.CenterVertically)
            else Arrangement.spacedBy(12.dp)) {
        if (member != null) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(when (tab) { 1 -> "수업"; 3 -> "내 정보"; else -> "시간표" },
                Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
            if (tab == 0) TextButton(onClick = { navigate(3) }, modifier = Modifier.widthIn(max = 144.dp)) {
                Icon(painterResource(R.drawable.nav_prof), contentDescription = "내 정보")
                Spacer(Modifier.width(6.dp))
                Text(member.name, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
            }
            if (tab == 3) TextButton(onClick = { navigate(0) }) { Text("시간표") }
        }
        if (token == null) {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(9.dp)) {
                Surface(shape = RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.primary) {
                    Box(Modifier.sizeIn(minWidth = 62.dp, minHeight = 62.dp), contentAlignment = Alignment.Center) {
                        Text("애", Modifier.clearAndSetSemantics {}, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.ExtraBold)
                    }
                }
                Text("애타", Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.ExtraBold)
                Text("다시 만나서 반가워요. 로그인하세요.", style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            val passwordFocus = remember { FocusRequester() }
            val focus = androidx.compose.ui.platform.LocalFocusManager.current
            fun signIn() {
                if (loading) return
                if (name.isBlank() || password.isEmpty()) { notice = "아이디와 비밀번호를 입력하세요."; return }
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
            Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp)) {
            Column {
                LoginField("아이디", name, { name = it }, next = { passwordFocus.requestFocus() })
                LoginField("비밀번호", password, { password = it }, passwordFocus, ::signIn)
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (notice.isNotEmpty()) Text(notice)
            if (deleted) Text("회원 탈퇴가 완료되었습니다.")
            issue?.let { Text(it.messageKo, status, color = MaterialTheme.colorScheme.error) }
            Button(modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp), shape = RoundedCornerShape(12.dp), enabled = !loading, onClick = ::signIn) { Text(if (loading) "로그인 중…" else "로그인", style = MaterialTheme.typography.titleMedium) }
                }
            }
            }
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                var support by remember { mutableStateOf(false) }
                var privacy by remember { mutableStateOf(false) }
                val links: @Composable () -> Unit = {
                    TextButton(onClick = { privacy = !privacy }) { Text("개인정보 처리방침") }
                    TextButton(onClick = { support = !support }) { Text("지원 및 계정 삭제") }
                }
                if (androidx.compose.ui.platform.LocalDensity.current.fontScale > 1.1f) Column { links() }
                else Row { links() }
                if (privacy) PrivacySummary(api.existing, true)
                if (support) Text("내 정보에서 비밀번호를 변경하거나 회원 탈퇴를 선택할 수 있어요. 탈퇴 전 남기지 않을 게시글과 첨부를 먼저 삭제하세요. 로그인에 문제가 있으면 스토어의 앱 지원 창구를 이용하세요.")
                TextButton(enabled = !loading, onClick = { password = ""; route = Route.JOIN }) { Text("계정이 없나요?  가입하기") }
                var about by remember { mutableStateOf(false) }
                OutlinedButton(onClick = { about = !about }, modifier = Modifier.fillMaxWidth()) { Text("애타는 어떤 앱인가요?") }
                if (about) Text("한 주의 시간표와 공강을 살펴보고 강의와 빈 강의실을 찾을 수 있어요. 게시판은 이용 권한이 있는 회원에게 열립니다.")
            }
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
            if (!api.existing) OutlinedButton(onClick = { plan = null; courses = true }) { Text("정규 분반 · 강의평") }
            } else {
            if (notice.isNotEmpty()) Text(notice)
            if (api.existing) plan?.let { schedule ->
                Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp)) {
                    Column(Modifier.padding(12.dp)) {
                        TextButton(onClick = { plan = null; library = true }) {
                            Text(schedule.tableLabel + "  ▾", style = MaterialTheme.typography.titleMedium)
                        }
                        WeeklyGrid(schedule, friends = { plan = null; friendsOpen = true }, addClass = {
                            if (schedule.editor == null) notice = "수업을 추가할 확정 시간표가 없습니다."
                            else { editing = schedule.editor; plan = null }
                        }, onPickerStart = { (context as? MemberActivity)?.beginPhotoChoice() },
                            onPickerEnd = { (context as? MemberActivity)?.endPhotoChoice() })
                    }
                }
            }
            if (api.existing) Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp)) {
                Column {
                    StudyLink(false) { plan = null; study = false }
                    HorizontalDivider()
                    StudyLink(true) { plan = null; study = true }
                }
            }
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
        if (paused) OutlinedButton(onClick = { reload(friend) }) { Text("시간표 다시 확인") }
        if (token != null && loading) Text("확인 중…", status)
        if (token != null) issue?.let {
            Text(it.messageKo, status)
            if (token != null && it == Issue.ELIGIBILITY) {
                Reverify(api, token) { reload(friend) }
                if (!api.existing) Sharing(null, ::setSharing)
            }
            if (token != null) Button(onClick = { reload(friend) }) { Text("다시 시도") }
        }
        plan?.let {
            if (tab == 0) TodayContent(it)
            if (friend.isEmpty() && it.isToday && it.editor != null) {
                if (tab == 3) QuickControls(it)
                if (tab == 0) {
                    var expanded by remember { mutableStateOf(false) }
                    TextButton(onClick = { expanded = !expanded }) { Text(if (expanded) "수업 알림 접기" else "수업 알림 설정") }
                    if (expanded) ReminderControls(it)
                }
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
    if (member != null) {
        val items = if (api.existing) listOf(0 to "시간표", 1 to "강의", 4 to "교수", 5 to "빈 강의실", 2 to "게시판")
            else listOf(0 to "시간표", 1 to "수업", 2 to "게시판", 3 to "내 정보")
        Surface(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), shape = RoundedCornerShape(40.dp),
            shadowElevation = 5.dp) {
        NavigationBar(windowInsets = WindowInsets(0, 0, 0, 0), containerColor = MaterialTheme.colorScheme.surface) {
            items.forEach { (index, title) ->
                val icon = when (index) {
                    0 -> R.drawable.nav_home
                    1 -> R.drawable.nav_search
                    5 -> R.drawable.nav_room
                    2 -> R.drawable.nav_chat
                    else -> R.drawable.nav_prof
                }
                NavigationBarItem(selected = tab == index, onClick = { navigate(index) },
                    icon = { Icon(painterResource(icon), contentDescription = null) },
                    label = { Text(title, textAlign = androidx.compose.ui.text.style.TextAlign.Center) })
            }
        }
        }
    }
    }
}
