package app.rokafa.anytime

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject

private data class DirectoryRow(val name: String, val alias: String?, val status: String, val following: Boolean)

// Discard raw objects, IDs and class details before crossing back to the UI.
private fun directoryRows(raw: JSONArray, search: Boolean): List<DirectoryRow> {
    val valid = Regex("[A-Za-z0-9_]{3,20}")
    return List(minOf(raw.length(), if (search) 20 else 30)) { index ->
        val row = raw.getJSONObject(index)
        val name = row.get("username") as String
        require(valid.matches(name))
        val shared = row.get("public") as Boolean
        if (search) {
            DirectoryRow(name, null, if (shared) "" else "비공개", row.opt("following") == true)
        } else {
            val alias = (row.opt("nickname") as? String)?.trim()?.take(40)?.ifEmpty { null }
            val status = when {
                !shared -> "아직 확정시간표를 공개하지 않았어요.\n공개하면 여기 자동으로 떠요."
                row.optJSONObject("timetable") == null -> "이번 학기 확정 시간표가 없어요."
                else -> {
                    val regular = row.getJSONArray("entries").length()
                    val custom = row.getJSONArray("customs").length()
                    if (regular + custom == 0) "담긴 강의가 없어요."
                    else "이번 학기 확정 시간표 · 정규 ${regular}개 · 직접 추가 ${custom}개"
                }
            }
            DirectoryRow(name, alias, status, true)
        }
    }
}

@Composable
fun FriendDirectory(api: MemberApi, token: String, close: () -> Unit) {
    BackHandler(onBack = close)
    key(api, token) { DirectoryPage(api, token, close) }
}

@Composable
private fun DirectoryPage(api: MemberApi, token: String, close: () -> Unit) {
    val dark = isSystemInDarkTheme()
    val border = if (dark) Color(0xFF242C38) else Color(0xFFE4E8EE)
    val muted = if (dark) Color(0xFF8B98A8) else Color(0xFF5F6B7C)
    val label = if (dark) Color(0xFFA7B3C2) else Color(0xFF475569)
    val ink = MaterialTheme.colorScheme.onBackground
    val focus = LocalFocusManager.current
    var query by remember { mutableStateOf("") }
    var submitted by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var gallery by remember { mutableStateOf<List<DirectoryRow>?>(null) }
    var results by remember { mutableStateOf<List<DirectoryRow>?>(null) }
    var limited by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var invalid by remember { mutableStateOf(false) }

    fun edit(value: String) {
        query = value
        submitted = null
        results = null
        invalid = false
    }

    LaunchedEffect(attempt) {
        val version = attempt
        while (isActive && version == attempt) {
            failed = false
            gallery = null
            results = null
            try {
                require(api.existing && token.isNotBlank())
                val page = runInterruptible(Dispatchers.IO) {
                    val raw = api.friendCall(token, "getSharedGallery", JSONObject()) as JSONArray
                    directoryRows(raw, false) to (raw.length() > 30)
                }
                if (!isActive || attempt != version) return@LaunchedEffect
                gallery = page.first
                limited = page.second
                val term = submitted
                if (term != null) {
                    val found = runInterruptible(Dispatchers.IO) {
                        val raw = api.friendCall(token, "searchSharedUsers", JSONObject().put("q", term))
                        directoryRows(raw as JSONArray, true)
                    }
                    if (!isActive || attempt != version) return@LaunchedEffect
                    if (submitted == term) results = found
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                if (!isActive || attempt != version) return@LaunchedEffect
                gallery = null
                results = null
                failed = true
                return@LaunchedEffect
            }
            delay(60_000)
            if (!isActive || version != attempt) return@LaunchedEffect
            // Expire the search instead of transmitting the ID again on a timer.
            submitted = null
        }
    }

    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
        Surface(color = if (dark) MaterialTheme.colorScheme.background else Color.White, contentColor = ink) {
            Box(Modifier.fillMaxWidth().padding(8.dp)) {
                IconButton(onClick = close, modifier = Modifier.align(Alignment.CenterStart)
                    .semantics { contentDescription = "뒤로 가기" }) {
                    Canvas(Modifier.size(24.dp)) {
                        val tip = Offset(size.width * .33f, center.y)
                        for (y in listOf(.17f, .83f)) {
                            drawLine(ink, tip, Offset(size.width * .67f, size.height * y), 2.dp.toPx())
                        }
                    }
                }
                Text("시간표 공유", Modifier.align(Alignment.Center).padding(horizontal = 52.dp)
                    .semantics { heading() }, fontSize = 17.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            }
        }
        HorizontalDivider(color = border)
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(18.dp, 14.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)) {
            item {
                DirectoryCard(border) {
                    Text("친구 찾기", Modifier.semantics { heading() }, color = label, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        .border(1.dp, border, RoundedCornerShape(50)).padding(start = 14.dp, end = 4.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Canvas(Modifier.size(18.dp)) {
                            drawCircle(muted, size.width * .33f, Offset(size.width * .4f, size.height * .4f),
                                style = Stroke(1.6.dp.toPx()))
                            drawLine(muted, Offset(size.width * .64f, size.height * .64f),
                                Offset(size.width * .94f, size.height * .94f), 1.6.dp.toPx())
                        }
                        BasicTextField(value = query, onValueChange = ::edit, singleLine = true,
                            modifier = Modifier.weight(1f).padding(horizontal = 8.dp)
                                .semantics { contentDescription = "아이디 검색" },
                            textStyle = MaterialTheme.typography.bodyLarge.copy(color = ink),
                            cursorBrush = SolidColor(ink),
                            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
                            keyboardActions = KeyboardActions(onSearch = {
                                val term = query.trim()
                                invalid = term.isNotEmpty() && !Regex("[A-Za-z0-9_]{2,20}").matches(term)
                                if (term.isNotEmpty() && !invalid) {
                                    focus.clearFocus()
                                    submitted = term
                                    results = null
                                    attempt++
                                }
                            }),
                            decorationBox = { field ->
                                Box(Modifier.heightIn(min = 48.dp), contentAlignment = Alignment.CenterStart) {
                                    if (query.isEmpty()) Text("아이디 검색", color = muted)
                                    field()
                                }
                            })
                        if (query.isNotEmpty()) IconButton(onClick = { edit("") },
                            modifier = Modifier.semantics { contentDescription = "검색어 지우기" }) {
                            Text("×", color = muted, fontSize = 20.sp)
                        }
                    }
                    if (invalid) DirectoryNote("영문, 숫자, 밑줄로 2~20자를 입력해 주세요.", muted)
                    if (submitted != null && results == null && !failed) DirectoryNote("검색 중…", muted)
                    results?.let { rows ->
                        if (rows.isEmpty()) DirectoryNote("일치하는 아이디가 없어요.", muted)
                        rows.forEachIndexed { index, row ->
                            if (index > 0) HorizontalDivider(color = border)
                            Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
                                horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(row.name, Modifier.weight(1f), fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                                if (row.status.isNotEmpty()) Text(row.status, Modifier.border(1.dp, border,
                                    RoundedCornerShape(10.dp)).padding(5.dp), color = muted, fontSize = 12.sp)
                                if (row.following) Text("추가됨", color = muted, fontSize = 13.sp)
                            }
                        }
                    }
                }
            }
            item {
                Text("친구 시간표", Modifier.padding(start = 16.dp).semantics { heading() },
                    color = label, fontSize = 13.sp, fontWeight = FontWeight.Bold)
            }
            val friends = gallery
            when {
                failed -> item {
                    DirectoryNote("친구 정보를 확인하지 못했어요.", muted)
                    TextButton(onClick = { attempt++ }, modifier = Modifier.fillMaxWidth()) { Text("다시 시도") }
                }
                friends == null -> item { DirectoryNote("불러오는 중…", muted) }
                friends.isEmpty() -> item { DirectoryNote("아직 담은 친구가 없어요.", muted) }
                else -> {
                    items(friends.size) { index ->
                        val row = friends[index]
                        DirectoryCard(border) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(row.alias ?: row.name, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                                if (row.alias != null) Text(row.name, color = muted, fontSize = 12.sp)
                            }
                            DirectoryNote(row.status, muted)
                        }
                    }
                    if (limited) item { DirectoryNote("앞의 30명만 표시해요.", muted) }
                }
            }
        }
    }
}

@Composable
private fun DirectoryCard(border: Color, content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp),
        border = BorderStroke(1.dp, border), color = MaterialTheme.colorScheme.surface,
        contentColor = MaterialTheme.colorScheme.onBackground) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
    }
}

@Composable
private fun DirectoryNote(message: String, color: Color) {
    Text(message, Modifier.fillMaxWidth().padding(vertical = 12.dp), textAlign = TextAlign.Center,
        color = color, fontSize = 14.sp)
}
