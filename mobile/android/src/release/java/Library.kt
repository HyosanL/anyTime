package app.rokafa.anytime

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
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
fun LibraryScreen(api: MemberApi, token: String, tables: Boolean, switched: () -> Unit, close: () -> Unit) {
    key(token, tables) { LibraryContent(api, token, tables, switched, close) }
}

@Composable
private fun LibraryContent(api: MemberApi, token: String, tables: Boolean, switched: () -> Unit, close: () -> Unit) {
    var board by remember { mutableStateOf<String?>(null) }
    var post by remember { mutableStateOf<String?>(null) }
    var list by remember { mutableStateOf<LibraryPage?>(null) }
    var error by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf<LibraryItem?>(null) }
    var report by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    val action = when { tables -> "tables"; post != null -> "thread"; board != null -> "posts"; else -> "boards" }
    var query by remember(token, board, post) { mutableStateOf("") }
    val context = LocalContext.current
    val activity = context as? MemberActivity
    val origin = remember(context) { boardOrigin(context) }
    var picking by remember { mutableStateOf(false) }
    var selected by remember(board, post) { mutableStateOf<android.net.Uri?>(null) }
    var photo by remember(board, post) { mutableStateOf<BoardPhoto?>(null) }
    var photoError by remember(board, post) { mutableStateOf(false) }
    var uploaded by remember(board, post) { mutableStateOf<String?>(null) }
    var upload by remember { mutableStateOf<Job?>(null) }
    fun clearPhoto() {
        selected = null; photo = null; uploaded = null; photoError = false
    }
    val picker = rememberLauncherForActivityResult(PickVisualMedia()) { uri ->
        activity?.endPhotoChoice()
        if (picking) {
            picking = false
            list = null // Recheck access before exposing the draft or enabling publish.
            attempt++
            if (uri != null) {
                clearPhoto()
                selected = uri
            }
        }
    }
    LaunchedEffect(selected) {
        val uri = selected ?: return@LaunchedEffect
        try {
            photo = runInterruptible(Dispatchers.IO) { preparePhoto(context.contentResolver, uri) }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { photoError = true }
        if (isActive) selected = null
    }
    fun reload(note: String = "") {
        clearPhoto()
        list = null; error = ""; message = note; text = ""; password = ""; confirm = null; report = false
        attempt++
    }
    fun save(note: String, hiding: Boolean = false, attachment: BoardPhoto? = null, write: (List<String>) -> Unit) {
        if (busy) return
        val uploadBoard = board
        val returnToList = hiding || (post != null && confirm != null && confirm == list?.items?.firstOrNull())
        busy = true
        list = null
        password = ""
        scope.launch {
            try {
                val keys = if (attachment == null) emptyList() else {
                    upload = coroutineContext.job
                    val key = uploaded ?: runInterruptible(Dispatchers.IO) {
                        if (api.existing) api.library(token, "posts", requireNotNull(uploadBoard))
                        check(!Thread.currentThread().isInterrupted)
                        BoardFiles(requireNotNull(origin)).upload(token, attachment)
                    }
                    ensureActive()
                    uploaded = key
                    upload = null
                    listOf(key)
                }
                withContext(Dispatchers.IO) { write(keys) }
                if (tables) switched()
                if (returnToList) post = null
                reload(note)
            } catch (e: CancellationException) {
                if (upload != null) message = "등록을 취소했습니다. 이미 전송된 사진은 서버에 남을 수 있습니다."
                throw e
            } catch (e: Exception) {
                if (e is MemberError && e.issue in listOf(Issue.SESSION, Issue.RESTRICTED, Issue.ELIGIBILITY)) {
                    reload(e.issue.messageKo)
                } else {
                    message = when {
                        upload != null -> "사진 업로드에 실패했습니다. 삭제 암호를 입력해 다시 시도하거나 사진을 빼세요."
                        e is MemberError && e.issue == Issue.BUSY -> e.issue.messageKo
                        else -> "결과를 확인할 수 없습니다. 다시 보내기 전에 목록을 확인해 주세요."
                    }
                }
            } finally { upload = null; busy = false; if (list == null) attempt++ }
        }
    }
    fun back() {
        if (post != null) post = null else board = null
        reload()
    }
    androidx.activity.compose.BackHandler(enabled = busy || board != null || report || confirm != null) {
        if (!busy) {
            if (report || confirm != null) { report = false; confirm = null; password = "" }
            else back()
        }
    }
    LaunchedEffect(attempt, busy, picking) {
        if (busy || picking) return@LaunchedEffect
        val budget = PageBudget()
        while (isActive && budget.take()) {
            try {
                val parent = post ?: board
                val fresh = runInterruptible(Dispatchers.IO) { api.library(token, action, parent) }
                if (!isActive || picking || busy) return@LaunchedEffect
                list = fresh
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                clearPhoto()
                list = null; query = ""; text = ""; password = ""; confirm = null; report = false; message = ""
                error = if (e is MemberError) e.issue.messageKo else Issue.NETWORK.messageKo
                return@LaunchedEffect
            }
            delay(60000)
            if (busy) return@LaunchedEffect
            list = null
        }
        if (isActive) {
            confirm = null; report = false; password = ""
            error = "자동 조회를 쉬고 있습니다. 새로고침하면 다시 볼 수 있어요."
        }
    }
    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(key(board, post) { rememberScrollState() })
        .padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(when (action) { "tables" -> "이번 학기 시간표"; "boards" -> "익명 게시판"; "posts" -> "최근 글 30개"; else -> "게시글과 최근 댓글 30개" },
            style = MaterialTheme.typography.headlineSmall, modifier = Modifier.semantics { heading() })
        TextButton(enabled = !busy, onClick = close) { Text("내 시간표로 돌아가기") }
        if (board != null) TextButton(enabled = !busy, onClick = ::back) { Text(if (post != null) "글 목록" else "게시판 목록") }
        if (message.isNotEmpty()) Text(message, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (error.isNotEmpty()) Text(error, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (upload != null) {
            Text("사진을 올리는 중…", Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            OutlinedButton(onClick = { upload?.cancel() }) { Text("등록 취소") }
        } else if (busy || (error.isEmpty() && list == null)) Text("확인 중…")
        else OutlinedButton(onClick = { if (error.isEmpty()) reload() else { error = ""; attempt++ } }) { Text("새로고침") }
        val page = list ?: return@Column
        if (page.items.isEmpty()) Text(if (tables && !api.existing) "첫 시간표를 만들면 확정 시간표가 됩니다." else "아직 등록된 항목이 없습니다.")
        if (tables && !api.existing) Text("확정 시간표가 내 수업과 공유 화면에 표시됩니다. 공개 설정은 유지됩니다.")
        if (!api.existing && action == "boards") TextButton(onClick = {
            save("숨긴 글을 다시 표시합니다.") { api.hide(token, null) }
        }) { Text("숨긴 게시글 모두 다시 표시") }
        if (!api.existing && action == "thread") TextButton(onClick = {
            val id = requireNotNull(post)
            save("게시글을 숨겼습니다.", hiding = true) { api.hide(token, id) }
        }) { Text("내 목록에서 이 글 숨기기") }
        if (action == "boards" || action == "posts") {
            OutlinedTextField(query, { query = it.take(100) }, Modifier.fillMaxWidth(), singleLine = true,
                label = { Text(if (board == null) "게시판 이름 검색" else "최근 글 제목 검색") },
                trailingIcon = { if (query.isNotEmpty()) TextButton(onClick = { query = "" }) { Text("지우기") } })
        }
        val rows = remember(page, query) {
            val term = query.trim()
            if (term.isEmpty()) page.items else page.items.filter { it.title.contains(term, ignoreCase = true) }
        }
        if (rows.isEmpty() && page.items.isNotEmpty()) Text("검색 결과가 없습니다.", Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        rows.forEachIndexed { index, item ->
            if (action == "thread") {
                HorizontalDivider()
                Text(item.title, style = MaterialTheme.typography.titleMedium)
                Text(item.detail)
                if (index == 0 && item.attachments > 0) Attachment(api, token, item.id, item.attachments)
                if (index == 0) TextButton(onClick = { password = ""; confirm = null; report = true }) { Text("게시글 신고") }
                TextButton(onClick = { password = ""; report = false; confirm = item }) { Text(if (index == 0) "게시글 삭제" else "댓글 삭제") }
            } else if (item.selected) Text("확정 · " + item.title)
            else if (tables && api.existing) Text(item.title)
            else OutlinedButton(onClick = {
                if (tables) confirm = item
                else { if (board == null) board = item.id else post = item.id; reload() }
            }) { Text((if (tables) "확정하기 · " else "") + item.title + " " + item.detail) }
        }
        if (api.existing && tables) return@Column
        if (report && confirm == null) {
            Text("이 게시글을 신고할까요?")
            Button(onClick = {
                val id = requireNotNull(post)
                save("신고를 처리했습니다.", hiding = true) { api.reportPost(token, id) }
            }) { Text("신고 확인") }
            TextButton(onClick = { report = false }) { Text("취소") }
        }
        val target = confirm
        if (target != null) {
            Text(if (tables) target.title + " 시간표로 전환할까요?" else "선택한 항목을 영구 삭제할까요? " + target.detail.take(40))
            if (!tables) OutlinedTextField(password, { password = it }, label = { Text("작성 시 설정한 삭제 암호") },
                singleLine = true, visualTransformation = PasswordVisualTransformation())
            Button(enabled = tables || password.isNotBlank(), onClick = {
                val secret = password
                val id = post
                save(if (tables) "확정 시간표를 변경했습니다." else "삭제했습니다.") {
                    if (tables) api.changeTable(token, page.semester, target.id, null)
                    else api.deleteText(token, requireNotNull(id), if (target == page.items.first()) null else target.id, secret)
                }
            }) { Text(if (tables) "전환 확인" else "삭제 확인") }
            TextButton(onClick = { confirm = null; password = "" }) { Text("취소") }
        } else if (!report && action != "boards" && (!tables || page.items.size < 5)) {
            val label = when (action) { "tables" -> "시간표 이름"; "posts" -> "새 글"; else -> "새 댓글" }
            if (!tables) Text("개인정보·비방·불법 게시물을 올리지 마세요. 계정과 다른 삭제 암호를 따로 보관하세요.")
            OutlinedTextField(text, { if (it.length <= (if (tables) 20 else 3000)) text = it }, label = { Text(label) })
            if (action == "posts" && origin != null && activity != null) {
                Text("사진 1장 선택 · 원본 12MB 이하. 등록 시 위치 등 메타데이터를 제거한 JPEG와 미리보기를 전송합니다. 얼굴과 문서 등 사진 속 개인정보는 직접 가려 주세요. 삭제·탈퇴 후에도 첨부가 남을 수 있습니다.")
                if (selected != null) Text("사진을 줄이는 중…")
                if (photoError) Text("사진을 준비하지 못했습니다. 다른 사진을 선택하거나 첨부를 취소하세요.",
                    Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                photo?.let { prepared ->
                    val preview by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, prepared) {
                        value = withContext(Dispatchers.Default) { sampledBoardImage(prepared.thumb, 360).asImageBitmap() }
                    }
                    preview?.let { Image(it, "등록할 사진 미리보기", Modifier.fillMaxWidth().heightIn(max = 180.dp)) }
                }
                OutlinedButton(enabled = !picking && selected == null, onClick = {
                    try {
                        picking = true
                        activity.beginPhotoChoice()
                        picker.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly))
                    } catch (_: Exception) {
                        activity.endPhotoChoice()
                        picking = false
                        message = "사진 선택기를 열 수 없습니다. 다시 시도해 주세요."
                    }
                }) { Text(if (photo == null) "사진 선택" else "사진 바꾸기") }
                if (selected != null || photo != null || photoError) {
                    TextButton(onClick = ::clearPhoto) { Text("첨부 취소") }
                }
            }
            if (!tables) OutlinedTextField(password, { if (it.length <= 16) password = it },
                label = { Text("삭제 암호 8~16자") }, singleLine = true, visualTransformation = PasswordVisualTransformation())
            Button(enabled = !picking && selected == null && !photoError && text.isNotBlank() && (tables || (password.isNotBlank() && password.length >= 8)), onClick = {
                val content = text.trim()
                val secret = password
                val parent = post ?: board
                save("등록했습니다.", attachment = if (action == "posts") photo else null) { keys ->
                    if (tables) api.changeTable(token, page.semester, null, content)
                    else api.publish(token, requireNotNull(parent), action == "thread", content, secret, keys)
                }
            }) { Text(if (tables) "시간표 만들기" else "익명으로 등록") }
        }
    }
}
