package app.rokafa.anytime

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.clickable
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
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
    var boardTitle by remember { mutableStateOf("") }
    val hot = api.existing && board == ""
    var favorites by remember { mutableStateOf<Set<String>?>(null) }
    var post by remember { mutableStateOf<String?>(null) }
    var searching by remember(board, post) { mutableStateOf(false) }
    val focus = androidx.compose.ui.platform.LocalFocusManager.current
    var composing by remember { mutableStateOf(false) }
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
    fun cancelDraft() {
        composing = false; password = ""; text = ""; clearPhoto()
    }
    fun reload(note: String = "") {
        composing = false
        clearPhoto()
        list = null; error = ""; message = note; text = ""; password = ""; confirm = null; report = false
        attempt++
    }
    fun save(note: String, hiding: Boolean = false, attachment: BoardPhoto? = null, write: (List<String>) -> Unit) {
        if (busy) return
        val uploadBoard = board
        val returnToList = hiding || (post != null && confirm != null && confirm?.id == list?.items?.firstOrNull()?.id)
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
        focus.clearFocus()
        if (post != null) post = null else board = null
        reload()
    }
    androidx.activity.compose.BackHandler(enabled = composing || busy || board != null || report || confirm != null) {
        if (!busy) {
            if (report || confirm != null) { report = false; confirm = null; password = "" }
            else if (composing) cancelDraft() else back()
        }
    }
    LaunchedEffect(attempt, busy, picking) {
        if (busy || picking) return@LaunchedEffect
        val budget = PageBudget()
        while (isActive && budget.take()) {
            try {
                val parent = post ?: board
                val (fresh, stars) = runInterruptible(Dispatchers.IO) {
                    if (hot && action == "posts") {
                        api.library(token, "boards", null)
                        BoardDirectory(context, token).hot() to null
                    } else {
                        val result = api.library(token, action, parent)
                        val ids = if (api.existing && action == "boards") try {
                            BoardDirectory(context, token).favorites()
                        } catch (e: MemberError) {
                            if (e.issue != Issue.NETWORK) throw e
                            null
                        } else null
                        result to ids
                    }
                }
                if (!isActive || picking || busy) return@LaunchedEffect
                if (confirm != null && fresh.items.none { it.id == confirm?.id }) { confirm = null; password = "" }
                favorites = stars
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
    val dark = isSystemInDarkTheme()
    val line = if (dark) Color(0xFF242C38) else Color(0xFFE4E8EE)
    val tile = RoundedCornerShape(20.dp)
    val group = Modifier.fillMaxWidth().clip(tile).background(MaterialTheme.colorScheme.surface).border(1.dp, line, tile)
    @Composable
    fun editor(page: LibraryPage) {
        Column(if (tables) Modifier.fillMaxWidth() else group.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            val label = when (action) { "tables" -> "시간표 이름"; "posts" -> "무슨 생각을 하고 있나요?"; else -> "댓글을 입력하세요" }
            if (!tables) Text("개인정보·비방·불법 게시물을 올리지 마세요. 계정과 다른 삭제 암호를 따로 보관하세요.", style = MaterialTheme.typography.bodySmall)
            OutlinedTextField(text, { if (it.length <= (if (tables) 20 else 3000)) text = it }, modifier = Modifier.fillMaxWidth(), minLines = if (action == "posts") 4 else 1, label = { Text(label) })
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
            }) { Text(if (tables) "시간표 만들기" else if (post == null) "글 등록" else "등록") }
            if (!tables) TextButton(onClick = ::cancelDraft) { Text("작성 취소") }
        }
    }
    val colors = MaterialTheme.colorScheme
    val type = MaterialTheme.typography
    val frame = if (tables) Modifier.fillMaxSize().safeDrawingPadding().imePadding() else Modifier.fillMaxSize()
    Column(frame.verticalScroll(key(board, post) { rememberScrollState() })
        .padding(horizontal = if (tables) 20.dp else 18.dp, vertical = if (tables) 20.dp else 12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (board != null) TextButton(enabled = !busy, onClick = ::back) {
                Text("‹", fontSize = 26.sp, modifier = Modifier.clearAndSetSemantics { contentDescription = if (post != null) "글 목록" else "게시판 목록" })
            }
            if (board == null) Text(if (tables) "이번 학기 시간표" else "익명게시판",
                style = if (tables) type.headlineMedium else type.headlineLarge, fontWeight = FontWeight.ExtraBold,
                modifier = Modifier.weight(1f).semantics { heading() })
            else Text(if (post == null) boardTitle else "게시글", Modifier.weight(1f).semantics { heading() },
                textAlign = androidx.compose.ui.text.style.TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis,
                fontWeight = FontWeight.Bold, fontSize = 17.sp)
            if (tables) TextButton(enabled = !busy, onClick = close) { Text("돌아가기") }
            if (!busy && ((list != null && !composing) || error.isNotEmpty())) {
                IconButton(onClick = { focus.clearFocus(); error = ""; list = null; attempt++ }) { Text("↻", fontSize = 21.sp, modifier = Modifier.clearAndSetSemantics { contentDescription = "새로고침" }) }
            }
            if (action == "posts" && !hot && list != null) TextButton(onClick = {
                if (composing) cancelDraft() else composing = true
            }) { Text(if (composing) "닫기" else "글쓰기") }
        }
        if (message.isNotEmpty()) Text(message, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        if (error.isNotEmpty()) Text(error, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = colors.error)
        if (upload != null) {
            Text("사진을 올리는 중…", Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            OutlinedButton(onClick = { upload?.cancel() }) { Text("등록 취소") }
        } else if (busy || (error.isEmpty() && list == null)) Text("확인 중…")
        val page = list ?: return@Column
        if (tables && !api.existing) Text("확정 시간표가 내 수업과 공유 화면에 표시됩니다. 공개 설정은 유지됩니다.")
        if (action == "posts" && !hot && composing) editor(page)
        if (action == "boards" || (action == "posts" && searching)) {
            val hint = if (board == null) "최근 게시판 40개 검색" else "최근 글 제목 검색"
            OutlinedTextField(query, { query = it.take(100) }, Modifier.fillMaxWidth().padding(top = 12.dp)
                .semantics { contentDescription = hint }, singleLine = true, shape = RoundedCornerShape(50),
                placeholder = { Text(hint) },
                leadingIcon = { androidx.compose.foundation.Canvas(Modifier.size(18.dp)) {
                    val ink = Color(0xFF90A0B3)
                    drawCircle(ink, size.width * .34f, center * .82f, style = androidx.compose.ui.graphics.drawscope.Stroke(2.dp.toPx()))
                    drawLine(ink, center * 1.32f, center * 1.95f, 2.dp.toPx())
                } },
                colors = OutlinedTextFieldDefaults.colors(unfocusedContainerColor = colors.surface,
                    focusedContainerColor = colors.surface, unfocusedBorderColor = if (dark) Color(0xFF323C4B) else Color(0xFFD3D9E2)),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
                trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { query = "" }) {
                    Text("×", modifier = Modifier.clearAndSetSemantics { contentDescription = "검색어 지우기" })
                } })
        }
        if (action == "boards") Text("게시판 목록", Modifier.padding(start = 4.dp, top = 22.dp, bottom = 8.dp).semantics { heading() },
                fontWeight = FontWeight.Bold, fontSize = 17.sp)
        if (action == "posts") Spacer(Modifier.height(12.dp))
        val rows = remember(page, query, favorites) {
            val term = query.trim()
            val filtered = if (term.isEmpty()) page.items else page.items.filter { it.title.contains(term, ignoreCase = true) }
            if (action == "boards") filtered.sortedByDescending { favorites?.contains(it.id) == true } else filtered
        }
        Column(if (tables || post != null) Modifier.fillMaxWidth() else group) {
        if (api.existing && action == "boards") {
            Row(Modifier.fillMaxWidth().background(if (dark) Color(0xFF352615) else Color(0xFFFDF3E3)).clickable(role = Role.Button) {
                focus.clearFocus(); boardTitle = "HOT 게시판"; board = ""; reload()
            }.padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("HOT 게시판", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = if (dark) Color(0xFFFBBF24) else Color(0xFFA35104))
                    Text("지금 가장 화제인 글 모아보기", fontSize = 13.sp, color = colors.onSurfaceVariant)
                }
                Text("›", fontSize = 20.sp, color = colors.onSurfaceVariant)
            }
            HorizontalDivider(color = line)
        }
        if (rows.isEmpty()) Text(when {
            action == "boards" && page.items.isEmpty() -> "아직 게시판이 없습니다."
            hot && page.items.isEmpty() -> "아직 글이 없습니다."
            page.items.isNotEmpty() -> "검색 결과가 없습니다."
            tables && !api.existing -> "첫 시간표를 만들면 확정 시간표가 됩니다."
            action == "posts" -> "아직 글이 없습니다. 첫 글을 남겨보세요."
            else -> "아직 등록된 항목이 없습니다."
        }, Modifier.padding(20.dp).semantics { liveRegion = LiveRegionMode.Polite })
        rows.forEachIndexed { index, item ->
            if (action == "thread") {
                val first = index == 0
                val reply = !first && item.title == "답글"
                val top = if (index <= 1) 20.dp else 0.dp
                val bottom = if (first || index == rows.lastIndex) 20.dp else 0.dp
                val section = RoundedCornerShape(top, top, bottom, bottom)
                Column(Modifier.fillMaxWidth().clip(section).background(colors.surface)
                    .border(0.5.dp, line, section).padding(horizontal = 16.dp)) {
                Row(Modifier.fillMaxWidth().padding(start = if (reply) 16.dp else 0.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Text((if (reply) "↳ " else "") + item.title.ifBlank { "게시글" },
                        Modifier.weight(1f).semantics { if (first) heading() },
                        style = if (first) type.titleMedium else type.labelMedium,
                        fontSize = if (first) 19.sp else 13.sp,
                        fontWeight = FontWeight.Bold, color = if (first) colors.onSurface else colors.onSurfaceVariant)
                    Box {
                        var expanded by remember(item.id) { mutableStateOf(false) }
                        IconButton(onClick = { expanded = true }, modifier = Modifier.semantics {
                            contentDescription = if (first) "게시글 더보기" else "댓글 더보기"
                        }) { Text("•••", color = colors.onSurfaceVariant) }
                        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                            if (first && !api.existing) DropdownMenuItem(text = { Text("내 목록에서 이 글 숨기기") }, onClick = {
                                expanded = false
                                val id = requireNotNull(post)
                                save("게시글을 숨겼습니다.", hiding = true) { api.hide(token, id) }
                            })
                            if (first) DropdownMenuItem(text = { Text("게시글 신고") }, onClick = {
                                expanded = false; password = ""; confirm = null; report = true
                            })
                            DropdownMenuItem(text = { Text(if (first) "게시글 삭제" else "댓글 삭제", color = colors.error) }, onClick = {
                                expanded = false; password = ""; report = false; confirm = item
                            })
                        }
                    }
                }
                Text(item.detail, Modifier.padding(start = if (reply) 16.dp else 0.dp, bottom = 12.dp),
                    style = if (first) type.bodyLarge else type.bodyMedium)
                if (first && item.attachments > 0) Attachment(api, token, item.id, item.attachments)
                }
                if (first) {
                    Row(Modifier.padding(start = 4.dp, top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("댓글 " + (rows.size - 1), Modifier.weight(1f).semantics { heading() }, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                        if (!composing) TextButton(onClick = { composing = true }) { Text("댓글 쓰기") }
                    }
                    if (composing && !report && confirm == null) editor(page)
                    if (rows.size == 1) Text("첫 댓글을 남겨보세요.", group.padding(24.dp),
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center, color = colors.onSurfaceVariant)
                }
            } else if (tables && (item.selected || api.existing)) {
                Text((if (item.selected) "확정 · " else "") + item.title, Modifier.padding(vertical = 12.dp))
            } else {
                Row(Modifier.fillMaxWidth().clickable(role = Role.Button) {
                    focus.clearFocus()
                    if (tables) confirm = item
                    else {
                        if (board == null) { boardTitle = item.title; board = item.id } else post = item.id
                        reload()
                    }
                }.heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = if (action == "boards") 4.dp else 13.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (board == null && !tables) Surface(shape = RoundedCornerShape(14.dp), color = if (dark) Color(0xFF172338) else Color(0xFFE9EFF7)) {
                        Text(item.title.trim().ifEmpty { "#" }.let { it.substring(0, it.offsetByCodePoints(0, 1)) }, Modifier.clearAndSetSemantics {}.padding(horizontal = 9.dp, vertical = 6.dp),
                            color = colors.primary, style = type.labelLarge, fontWeight = FontWeight.Bold)
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text((if (tables) "확정하기 · " else "") + item.title.ifBlank { "(제목 없음)" },
                            fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = if (androidx.compose.ui.platform.LocalDensity.current.fontScale > 1.3f) 3 else 1, overflow = TextOverflow.Ellipsis)
                        if (item.detail.isNotBlank()) Text(item.detail, style = type.bodySmall, color = colors.onSurfaceVariant)
                    }
                    if (action == "boards" && boardPostId.matches(item.id)) favorites?.let { ids ->
                        val starred = item.id in ids
                        IconButton(onClick = {
                            save(if (starred) "즐겨찾기를 해제했습니다." else "즐겨찾기에 추가했습니다.") {
                                BoardDirectory(context, token).toggle(item.id, starred)
                            }
                        }, modifier = Modifier.semantics { contentDescription = item.title + if (starred) " 즐겨찾기 해제" else " 즐겨찾기 추가" }) {
                            Text(if (starred) "★" else "☆", fontSize = 20.sp, color = if (starred) Color(0xFFF59E0B) else colors.onSurfaceVariant)
                        }
                    }
                    if (action != "posts") Text("›", Modifier.clearAndSetSemantics {}, style = type.titleLarge, color = colors.onSurfaceVariant)
                }
                if (index < rows.lastIndex) HorizontalDivider(color = line)
            }
        }
        }
        if (action == "posts") TextButton(onClick = { focus.clearFocus(); query = ""; searching = !searching }) {
            Text(if (searching) "검색 닫기" else "최근 글 제목 검색")
        }
        if (!api.existing && action == "boards") TextButton(onClick = {
            save("숨긴 글을 다시 표시합니다.") { api.hide(token, null) }
        }) { Text("숨긴 게시글 모두 다시 표시") }
        if (api.existing && tables) return@Column
        val target = confirm
        if (report || target != null) {
            fun dismiss() { report = false; confirm = null; password = "" }
            AlertDialog(onDismissRequest = ::dismiss,
                title = { Text(when { report -> "이 게시글을 신고할까요?"; tables -> "시간표를 전환할까요?"; else -> "영구 삭제할까요?" }) },
                text = {
                    if (target != null) Column {
                        Text(if (tables) target.title else target.detail.take(40))
                        if (!tables) OutlinedTextField(password, { password = it }, label = { Text("작성 시 설정한 삭제 암호") },
                            singleLine = true, visualTransformation = PasswordVisualTransformation())
                    }
                },
                dismissButton = { TextButton(onClick = ::dismiss) { Text("취소") } },
                confirmButton = {
                    TextButton(enabled = tables || report || password.isNotBlank(), onClick = {
                        val secret = password
                        val id = post
                        if (report) save("신고를 처리했습니다.", hiding = true) { api.reportPost(token, requireNotNull(id)) }
                        else if (target != null) save(if (tables) "확정 시간표를 변경했습니다." else "삭제했습니다.") {
                            if (tables) api.changeTable(token, page.semester, target.id, null)
                            else api.deleteText(token, requireNotNull(id), if (target.id == page.items.first().id) null else target.id, secret)
                        }
                    }) { Text(when { report -> "신고 확인"; tables -> "전환 확인"; else -> "삭제 확인" }) }
                })
        } else if (tables && page.items.size < 5) editor(page)
    }
}
