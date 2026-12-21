package app.rokafa.anytime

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

@Composable
fun CourseScreen(api: MemberApi, token: String, changed: () -> Unit, close: () -> Unit) {
    var query by remember { mutableStateOf("") }
    var prefix by remember { mutableStateOf("") }
    var subject by remember { mutableStateOf<LibraryItem?>(null) }
    var reviews by remember { mutableStateOf(false) }
    var page by remember { mutableStateOf<LibraryPage?>(null) }
    var target by remember { mutableStateOf<LibraryItem?>(null) }
    var action by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var comment by remember { mutableStateOf("") }
    var stars by remember { mutableIntStateOf(0) }
    var attempt by remember { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    fun clear() {
        target = null; action = ""; password = ""; comment = ""; stars = 0
    }
    fun load(message: String = "") { clear(); note = message; page = null; attempt++ }
    LaunchedEffect(attempt, busy) {
        if (busy || prefix.isEmpty()) return@LaunchedEffect
        val course = subject
        var previous: String? = null
        try {
            val budget = PageBudget()
            while (isActive && budget.take()) {
                val updated = withContext(Dispatchers.IO) {
                    when {
                        course == null -> api.library(token, "search", prefix)
                        reviews -> api.library(token, "reviews", course.id)
                        else -> api.library(token, "sections", course.id)
                    }
                }
                if (previous != null && previous != updated.table) clear()
                previous = updated.table
                page = updated
                delay(60000)
                page = null
            }
            if (isActive) {
                target = null; action = ""; password = ""
                note = "자동 조회를 쉬고 있습니다. 새로고침하면 다시 볼 수 있어요."
            }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { clear(); page = null; note = "조회할 수 없습니다. 로그인과 자격을 확인해 주세요." }
    }

    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(rememberScrollState())
        .padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(subject?.title ?: "정규 수업과 강의평", Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
        TextButton(enabled = !busy, onClick = close) { Text("내 시간표로 돌아가기") }
        if (subject == null) {
            OutlinedTextField(query, { if (it.length <= 20) query = it }, label = { Text("과목명 앞부분") }, singleLine = true)
            Button(enabled = query.isNotBlank(), onClick = { prefix = query.trim(); load() }) { Text("과목 검색 · 최대 25개") }
        } else {
            TextButton(enabled = !busy, onClick = { subject = null; reviews = false; load() }) { Text("검색 결과") }
            Button(enabled = !busy, onClick = { reviews = !reviews; load() }) {
                Text(if (reviews) "이번 학기 분반 보기" else "최근 강의평 보기")
            }
        }
        if (note.isNotEmpty()) Text(note, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        val result = page
        if (result == null) {
            if (busy || (prefix.isNotEmpty() && note.isEmpty())) Text("확인 중…")
            if (!busy && prefix.isNotEmpty()) TextButton(onClick = { note = ""; attempt++ }) { Text("새로고침") }
            return@Column
        }
        if (result.items.isEmpty()) Text("결과가 없습니다.")
        if (subject != null && !reviews && result.table.isEmpty()) Text("먼저 이번 학기 시간표를 만들고 확정하세요.")
        val selected = target
        if (selected != null) {
            Text(selected.title + " · " + action)
            if (action == "분반 빼기") Text("수업 보유 기간이 초기화됩니다. 공개 시간표에도 반영됩니다.")
            if (action == "분반 담기") Text("확정 시간표에 추가합니다. 기존 공유 범위가 유지됩니다.")
            if (action == "강의평 작성") {
                Text("확정 시간표 보유 기간을 서버에서 확인합니다. 개인정보나 비방을 담지 마세요.")
                Text("종합 별점 · " + (if (stars == 0) "미선택" else "${stars}점"))
                for (i in 1..5) OutlinedButton(onClick = { stars = i }) { Text("${i}점") }
                OutlinedTextField(comment, { if (it.length <= 3000) comment = it }, label = { Text("수업 후기") })
            }
            if (action == "강의평 작성" || action == "강의평 삭제")
                OutlinedTextField(password, { password = it }, label = { Text("별도 삭제 암호 · 작성 시 8~16자") },
                    singleLine = true, visualTransformation = PasswordVisualTransformation())
            val allowed = when (action) {
                "강의평 작성" -> stars in 1..5 && comment.isNotBlank() && password.isNotBlank() && password.length in 8..16
                "강의평 삭제" -> password.isNotBlank()
                else -> true
            }
            Button(enabled = allowed, onClick = {
                val secret = password
                val score = stars
                val body = comment.trim()
                val intent = action
                busy = true; page = null; clear()
                scope.launch {
                    try {
                        withContext(Dispatchers.IO) {
                            when (intent) {
                                "분반 담기", "분반 빼기" -> api.changeSection(token, result.table, selected)
                                "강의평 작성" -> api.review(token, requireNotNull(selected.course), score, body, secret)
                                else -> api.moderateReview(token, selected.id, if (intent == "강의평 삭제") secret else null)
                            }
                        }
                        if (intent.startsWith("분반")) changed()
                        load("처리했습니다.")
                    } catch (e: CancellationException) { throw e }
                    catch (_: Exception) { load("처리 결과와 시간 중복, 자격 또는 삭제 암호를 확인해 주세요.") }
                    finally { busy = false }
                }
            }) { Text("확인") }
            TextButton(onClick = { clear() }) { Text("취소") }
            return@Column
        }
        result.items.forEach { item ->
            HorizontalDivider()
            if (subject == null) {
                OutlinedButton(onClick = { subject = item; load() }) { Text(item.title + " · " + item.id) }
            } else {
                Text(item.title, style = MaterialTheme.typography.titleMedium)
                Text(item.detail)
                if (reviews) {
                    TextButton(onClick = { target = item; action = "강의평 신고" }) { Text("신고") }
                    TextButton(onClick = { target = item; action = "강의평 삭제" }) { Text("삭제") }
                } else if (result.table.isNotEmpty()) {
                    val label = if (item.selected) "분반 빼기" else "분반 담기"
                    Button(onClick = { target = item; action = label }) { Text(label) }
                    if (item.selected) OutlinedButton(onClick = { target = item; action = "강의평 작성" }) { Text("강의평 작성") }
                }
            }
        }
    }
}
