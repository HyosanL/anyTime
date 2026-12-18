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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Reminders.clear(this)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val config = packageManager.getApplicationInfo(packageName, android.content.pm.PackageManager.GET_META_DATA).metaData
        val api = runCatching {
            MemberApi(config?.getString("memberProject").orEmpty(), config?.getString("memberClient").orEmpty())
        }.getOrNull()
        setContent {
            MaterialTheme {
                Surface {
                    if (api == null) Text("회원 서비스 연결 준비 중입니다.", Modifier.safeDrawingPadding().padding(20.dp))
                    else if (active) key(generation) { MemberScreen(api, member) { Reminders.clear(this@MemberActivity); member = it } }
                }
            }
        }
    }

    override fun onStart() { super.onStart(); generation++; active = true }
    override fun onStop() { active = false; super.onStop() }
    override fun onDestroy() { member = null; super.onDestroy() }
}

@Composable
private fun MemberScreen(api: MemberApi, member: Member?, session: (Member?) -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val token = member?.token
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
        CourseScreen(api, token, { Reminders.clear(context) }) { courses = false; reload("") }
        return
    }
    var library by remember { mutableStateOf<Boolean?>(null) }
    val tables = library
    if (tables != null && token != null) {
        LibraryScreen(api, token, tables, { Reminders.clear(context) }) { library = null; reload("") }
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
            if (friend.isEmpty() || issue == Issue.SESSION || issue == Issue.ELIGIBILITY) Reminders.clear(context)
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
            WeekdayPicker(day) { day = it; reload(friend) }
            Text(if (friend.isEmpty()) "내 시간표" else "친구 시간표 · $friend")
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
            if (friend.isEmpty() && it.isToday && it.editor != null) ReminderControls(it)
            if (friend.isEmpty() && it.editor != null) OutlinedButton(onClick = {
                Reminders.clear(context)
                editing = it.editor
                plan = null
            }) { Text("직접 추가 수업 관리") }
            if (friend.isEmpty() && it.sharing != null) Sharing(it.sharing, ::setSharing)
        }
        if (member != null) TextButton(onClick = { plan = null; route = Route.ISSUE }) { Text("복구 코드 발급") }
        if (member != null) TextButton(onClick = { Reminders.clear(context); plan = null; closing = true }) { Text("회원 탈퇴") }
    }
}
