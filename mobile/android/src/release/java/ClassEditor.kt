package app.rokafa.anytime

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.*

@Composable
fun ClassEditor(api: MemberApi, token: String, editor: Editor, finish: () -> Unit) {
    var selected by remember { mutableStateOf<Custom?>(null) }
    var title by remember { mutableStateOf("") }
    var room by remember { mutableStateOf("") }
    var start by remember { mutableStateOf("") }
    var end by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    fun choose(item: Custom?) {
        selected = item
        title = item?.title.orEmpty()
        room = item?.room.orEmpty()
        start = item?.let { hm(it.startMin) }.orEmpty()
        end = item?.let { hm(it.endMin) }.orEmpty()
        error = ""
    }
    fun submit(remove: Boolean) {
        if (busy) return
        val target = selected
        val draft = if (remove) null else Draft(title, room, start, end)
        busy = true
        error = ""
        scope.launch {
            try {
                withContext(Dispatchers.IO) { api.edit(token, editor, target, draft) }
                finish()
            } catch (e: CancellationException) {
                throw e
            } catch (e: MemberError) {
                error = e.issue.messageKo
            } catch (e: IllegalArgumentException) {
                error = "수업 이름과 시작·종료 시각을 확인해 주세요."
            } catch (e: Exception) {
                error = "저장 결과를 확인할 수 없습니다. 시간표로 돌아가 다시 확인해 주세요."
            } finally { busy = false }
        }
    }
    Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState())
        .padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("월화수목금토일"[editor.day - 1] + "요일 · 직접 추가 수업",
            style = MaterialTheme.typography.headlineSmall)
        Text("이번 학기 확정 시간표에 반영됩니다. 공개 중이면 나를 팔로우하는 회원도 볼 수 있습니다.")
        OutlinedButton(enabled = !busy, onClick = finish) { Text("저장하지 않고 돌아가기") }
        editor.items.forEach { item ->
            TextButton(enabled = !busy, onClick = { choose(item) }) {
                Text(hm(item.startMin) + " · " + item.title + " 수정")
            }
        }
        if (selected != null) TextButton(enabled = !busy, onClick = { choose(null) }) { Text("새 수업 입력") }
        Text(if (selected == null) "새 수업" else "수업 수정", style = MaterialTheme.typography.titleLarge)
        OutlinedTextField(title, { title = it }, enabled = !busy, label = { Text("수업 이름") }, singleLine = true)
        OutlinedTextField(room, { room = it }, enabled = !busy, label = { Text("강의실 · 선택") }, singleLine = true)
        OutlinedTextField(start, { start = it }, enabled = !busy, label = { Text("시작 · 예시 09:00") }, singleLine = true)
        OutlinedTextField(end, { end = it }, enabled = !busy, label = { Text("종료 · 예시 09:50") }, singleLine = true)
        if (error.isNotEmpty()) Text(error)
        Button(enabled = !busy, onClick = { submit(false) }) { Text(if (busy) "처리 중…" else "저장") }
        if (selected != null) OutlinedButton(enabled = !busy, onClick = { confirm = true }) { Text("수업 삭제") }
    }
    if (confirm) AlertDialog(onDismissRequest = { confirm = false },
        title = { Text("선택한 수업을 삭제할까요?") }, text = { Text(selected?.title.orEmpty()) },
        confirmButton = { TextButton(onClick = { confirm = false; submit(true) }) { Text("삭제") } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text("취소") } })
}
