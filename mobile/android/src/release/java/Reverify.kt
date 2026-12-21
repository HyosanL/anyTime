package app.rokafa.anytime

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Looper
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.*
import kotlin.coroutines.resume

@SuppressLint("MissingPermission")
@Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
internal suspend fun locate(context: Context): Location = withTimeout(20000) {
    val manager = context.getSystemService(LocationManager::class.java) ?: throw MemberError(Issue.LOCATION)
    val provider = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
        .firstOrNull { manager.isProviderEnabled(it) } ?: throw MemberError(Issue.LOCATION)
    suspendCancellableCoroutine { continuation ->
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                if (continuation.isActive) continuation.resume(location)
            }
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }
        manager.requestSingleUpdate(provider, listener, Looper.getMainLooper())
        continuation.invokeOnCancellation { manager.removeUpdates(listener) }
    }
}

@Composable
internal fun LocationChoice(accepted: Boolean, busy: Boolean, change: (Boolean) -> Unit) {
    Text("가입·자격 재확인 때 정확한 위치(위도·경도)를 한 번 서버로 보내 허용 구역인지 확인합니다. 좌표는 판정에만 쓰고 회원 기록에는 저장하지 않습니다. 마지막 확인 시각은 다음 확인 또는 계정 삭제까지 보관합니다. 거부하면 가입이나 자격 갱신이 제한됩니다. 기기 설정에서 권한을 끄고 지원 창구에 철회·삭제를 요청할 수 있습니다.")
    androidx.compose.material3.TextButton(enabled = !busy, onClick = { change(!accepted) }) {
        androidx.compose.material3.Checkbox(checked = accepted, onCheckedChange = null)
        Text("[필수] 이번 자격 확인을 위한 개인위치정보 수집·이용에 동의합니다.")
    }
}

@Composable
fun SignupLocationPermission(): Boolean {
    val context = LocalContext.current
    val fine = Manifest.permission.ACCESS_FINE_LOCATION
    var granted by remember { mutableStateOf(context.checkSelfPermission(fine) == PackageManager.PERMISSION_GRANTED) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        granted = it[fine] == true
    }
    if (!granted) {
        Text("정확한 위치 권한이 필요합니다. 거부했다면 기기 설정에서 변경할 수 있습니다.")
        Button(onClick = { permission.launch(arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION, fine)) }) {
            Text("가입용 위치 권한 허용")
        }
    }
    return granted
}

@Composable
fun Reverify(api: MemberApi, token: String, success: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<Issue?>(null) }
    val fine = Manifest.permission.ACCESS_FINE_LOCATION
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (it[fine] != true) problem = Issue.LOCATION
    }
    var accepted by remember { mutableStateOf(false) }
    LocationChoice(accepted, busy) { accepted = it }
    Button(enabled = accepted && !busy, onClick = {
        if (!accepted || busy) return@Button
        if (context.checkSelfPermission(fine) != PackageManager.PERMISSION_GRANTED) {
            permission.launch(arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION, fine))
        } else {
            accepted = false
            busy = true
            problem = null
            scope.launch {
                try {
                    val point = locate(context)
                    withContext(Dispatchers.IO) { api.reverify(token, point.latitude, point.longitude) }
                    success()
                } catch (e: TimeoutCancellationException) {
                    problem = Issue.LOCATION
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    problem = (e as? MemberError)?.issue ?: Issue.LOCATION
                } finally { busy = false }
            }
        }
    }) { Text(if (busy) "위치 확인 중…" else "현재 위치로 자격 재확인") }
    problem?.let { Text(it.messageKo) }
}
