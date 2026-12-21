package app.rokafa.anytime

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.horizontalScroll
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.*

@Composable
fun CloseAccount(api: MemberApi, member: Member, cancel: () -> Unit, done: () -> Unit) {
    var password by remember { mutableStateOf("") }
    var confirmed by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState())
        .padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("회원 탈퇴", style = MaterialTheme.typography.headlineMedium)
        Text("${member.name} 계정과 개인 시간표가 삭제됩니다. 탈퇴 후에는 복구할 수 없습니다. 익명 글과 강의평은 남을 수 있습니다.")
        OutlinedTextField(password, { password = it }, enabled = !busy,
            label = { Text("현재 비밀번호") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation())
        OutlinedButton(enabled = !busy, onClick = cancel) { Text("취소하고 돌아가기") }
        Button(enabled = !busy && password.isNotEmpty(), onClick = { confirmed = true }) {
            Text(if (busy) "처리 중…" else "탈퇴 확인")
        }
        error?.let { Text(it) }
    }
    if (confirmed) AlertDialog(onDismissRequest = { confirmed = false },
        title = { Text("계정을 영구 삭제할까요?") },
        text = { Text("삭제 후 되돌릴 수 없습니다.") },
        dismissButton = { TextButton(onClick = { confirmed = false }) { Text("취소") } },
        confirmButton = {
            TextButton(onClick = {
                val secret = password
                password = ""
                confirmed = false
                error = null
                busy = true
                scope.launch {
                    try {
                        val fresh = withContext(Dispatchers.IO) { api.reauthenticate(member, secret) }
                        withContext(Dispatchers.IO) { api.closeAccount(member, fresh) }
                        done()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        error = (e as? MemberError)?.issue?.messageKo ?: "처리 결과를 확인할 수 없습니다. 다시 로그인해 확인해 주세요."
                    } finally { busy = false }
                }
            }) { Text("영구 삭제") }
        })
}

@Composable
fun WeekdayPicker(day: Int?, select: (Int?) -> Unit) {
    val labels = listOf("오늘", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일")
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        labels.forEachIndexed { index, label ->
            FilterChip(selected = (day ?: 0) == index, onClick = { select(index.takeIf { it > 0 }) },
                modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).semantics { contentDescription = label },
                label = { Text(if (index == 0) label else label.take(1)) },
                colors = FilterChipDefaults.filterChipColors(selectedContainerColor = MaterialTheme.colorScheme.primary,
                    selectedLabelColor = MaterialTheme.colorScheme.onPrimary))
        }
    }
}
