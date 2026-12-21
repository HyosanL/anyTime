package app.rokafa.anytime

import androidx.compose.material3.*
import androidx.compose.runtime.*

@Composable
fun Sharing(enabled: Boolean?, submit: (Boolean) -> Unit) {
    var confirm by remember(enabled) { mutableStateOf(false) }
    val action = if (enabled == false) "내 시간표 공개하기" else "내 시간표 비공개로 전환"
    enabled?.let { Text(if (it) "내 시간표 · 공개 중" else "내 시간표 · 비공개") }
    OutlinedButton(onClick = {
        if (enabled == false) confirm = true else submit(false)
    }) { Text(action) }
    if (confirm) AlertDialog(
        onDismissRequest = { confirm = false },
        title = { Text("내 시간표를 공개할까요?") },
        text = { Text("나를 팔로우하는 회원이 이번 학기 확정 시간표와 직접 추가한 수업, 강의실을 볼 수 있습니다. 기기에서 강의실을 숨겨도 공유됩니다.") },
        confirmButton = {
            TextButton(onClick = { confirm = false; submit(true) }) { Text("공개하기") }
        },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text("취소") } }
    )
}
