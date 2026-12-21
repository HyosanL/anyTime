package app.rokafa.anytime

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.*

enum class Route(val title: String) {
    JOIN("회원가입"), CHANGE("비밀번호 변경"), ISSUE("복구 코드 발급"), RESET("계정 복구")
}

@Composable
fun AccessScreen(api: MemberApi, member: Member?, route: Route, finish: (String) -> Unit) {
    var name by remember { mutableStateOf("") }
    var secret by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var issued by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val issue = route == Route.ISSUE
    val change = route == Route.CHANGE
    val join = route == Route.JOIN
    var accepted by remember(route) { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState())
        .padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text(route.title, style = MaterialTheme.typography.headlineMedium)
        if (issued.isNotEmpty()) {
            Text("한 번만 표시됩니다. 안전한 곳에 따로 보관하세요. 다른 사람이나 운영자에게 보내지 마세요.")
            Text(issued.chunked(4).joinToString("-"), style = MaterialTheme.typography.titleLarge)
            Button(onClick = { issued = ""; finish("") }) { Text("보관 완료") }
            return@Column
        }
        Text(when (route) {
            Route.CHANGE -> "현재 비밀번호로 본인을 확인한 후 변경합니다. 저장되면 이 기기에서 로그아웃됩니다."
            Route.JOIN -> "계정 생성·인증에 아이디와 비밀번호를 사용하고 가입 코드는 자격 확인에 사용합니다. 아이디와 인증 정보는 탈퇴 또는 장기 미인증 정리까지 유지합니다. 입력하지 않으면 가입할 수 없습니다."
            Route.ISSUE -> "현재 비밀번호로 확인합니다. 새 코드는 90일간 한 번만 사용할 수 있고 이전 코드는 즉시 만료됩니다."
            Route.RESET -> "로그인 후 발급해 둔 일회용 코드로 새 비밀번호를 설정합니다. 이전 세션이 종료됩니다. 코드가 없으면 지원팀에 문의하세요. 비밀번호와 코드는 보내지 마세요."
        })
        if (!join && !change) Text("계정 지원 · rokafaapp@gmail.com")
        OutlinedButton(enabled = !busy, onClick = { finish("") }) { Text("돌아가기") }
        if (join && error.isNotEmpty()) Text(error)
        if (join) {
            LocationChoice(accepted, busy) { accepted = it }
            if (!accepted || !SignupLocationPermission()) return@Column
        }
        if (change) {
            OutlinedTextField(code, { code = it }, enabled = !busy, singleLine = true, label = { Text("현재 비밀번호") },
                visualTransformation = PasswordVisualTransformation())
        } else if (!issue) {
            OutlinedTextField(name, { name = it }, enabled = !busy, singleLine = true,
                label = { Text("아이디 · 영문, 숫자, 밑줄 3~20자") })
            OutlinedTextField(code, { code = it }, enabled = !busy, singleLine = true,
                label = { Text(if (join) "가입 코드" else "복구 코드") },
                visualTransformation = PasswordVisualTransformation())
        }
        OutlinedTextField(secret, { secret = it }, enabled = !busy, singleLine = true,
            label = { Text(if (issue) "현재 비밀번호" else "새 비밀번호 · 8~128자") },
            visualTransformation = PasswordVisualTransformation())
        if (!issue) OutlinedTextField(again, { again = it }, enabled = !busy, singleLine = true,
            label = { Text("비밀번호 확인") }, visualTransformation = PasswordVisualTransformation())
        if (!join && error.isNotEmpty()) Text(error)
        Button(enabled = !busy && secret.isNotEmpty(), onClick = {
            if (join && !accepted) return@Button
            if (change && (code.isEmpty() || secret == code || secret != again || secret.isBlank() || secret.length !in 8..128)) {
                error = "현재와 다른 새 비밀번호 8~128자를 두 번 동일하게 입력해 주세요."
                return@Button
            }
            if (!issue && !change && !validInput(name, secret, again, code, join)) {
                error = "아이디와 코드 형식, 비밀번호 길이와 일치 여부를 확인해 주세요."
                return@Button
            }
            val password = secret
            val proof = code
            secret = ""
            again = ""
            code = ""
            error = ""
            busy = true
            scope.launch {
                try {
                    when (route) {
                        Route.CHANGE -> {
                            withContext(Dispatchers.IO) { api.changePassword(requireNotNull(member), proof, password) }
                            finish("변경했습니다. 새 비밀번호로 다시 로그인해 주세요.")
                        }
                        Route.JOIN -> {
                            val point = locate(context)
                            withContext(Dispatchers.IO) { api.signup(name, password, proof, point.latitude, point.longitude) }
                            finish("가입이 완료되었습니다. 로그인해 주세요.")
                        }
                        Route.RESET -> {
                            withContext(Dispatchers.IO) { api.reset(name, password, proof) }
                            finish("새 비밀번호로 로그인하고 복구 코드를 다시 발급해 주세요.")
                        }
                        Route.ISSUE -> {
                            val current = requireNotNull(member)
                            val fresh = withContext(Dispatchers.IO) { api.reauthenticate(current, password) }
                            issued = withContext(Dispatchers.IO) { api.issue(current, fresh) }
                        }
                    }
                } catch (e: TimeoutCancellationException) {
                    error = Issue.LOCATION.messageKo
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    error = (e as? MemberError)?.issue?.messageKo ?: Issue.NETWORK.messageKo
                } finally { busy = false; accepted = false }
            }
        }) {
            Text(if (busy) "처리 중…" else when (route) {
                Route.CHANGE -> "비밀번호 변경 후 로그아웃"
                Route.JOIN -> "현재 위치 확인 후 가입"
                Route.ISSUE -> "기존 코드 폐기 후 발급"
                Route.RESET -> "비밀번호 재설정"
            })
        }
    }
}
