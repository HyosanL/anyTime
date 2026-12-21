package app.rokafa.anytime

import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.*

@Composable
fun Attachment(api: MemberApi, token: String, post: String, count: Int) {
    val context = LocalContext.current
    val origin = remember(context) { boardOrigin(context) }
    if (api.existing && origin == null) { Text("첨부 서버 설정을 확인할 수 없습니다."); return }
    var cached by remember(token, post) { mutableStateOf<Triple<Int, String, android.graphics.Bitmap>?>(null) }
    var selected by remember(token, post) { mutableIntStateOf(-1) }
    Text("첨부 이미지 · JPEG, PNG, WebP · 각 2MB 이하")
    repeat(count.coerceIn(0, 10)) { index ->
        OutlinedButton(onClick = { selected = if (selected == index) -1 else index }) {
            Text("이미지 ${index + 1}" + if (selected == index) " 닫기" else " 보기")
        }
    }
    if (selected < 0) return
    val index = selected
    val bytes = remember(token, post, index) { mutableStateOf<android.graphics.Bitmap?>(null) }
    var failed by remember(token, post, index) { mutableStateOf(false) }
    val width = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp
    val bound = (width * androidx.compose.ui.platform.LocalDensity.current.density).toInt().coerceIn(720, 1600)
    var retry by remember(token, post, index) { mutableIntStateOf(0) }
    LaunchedEffect(token, post, index, retry) {
        failed = false
        try {
            val old = cached?.takeIf { it.first == index }
            cached = null
            val (tag, bitmap) = runInterruptible(Dispatchers.IO) {
                if (api.existing) {
                    val key = api.existingImage(token, post, index)
                    val (mime, data) = BoardFiles(requireNotNull(origin)).download(token, post, key)
                    return@runInterruptible null to sampledBoardImage(data, bound, mime)
                }
                val (etag, raw) = api.imageVersion(token, post, index, old?.second)
                if (raw == null) return@runInterruptible etag to requireNotNull(old).third
                etag to sampledBoardImage(raw, bound)
            }
            cached = tag?.let { Triple(index, it, bitmap) }
            bytes.value = bitmap
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { failed = true }
    }
    val image = bytes.value
    if (image != null) Image(image.asImageBitmap(), "게시글 첨부 이미지 ${index + 1}", Modifier.fillMaxWidth())
    else if (failed) {
        Text("이미지를 열 수 없습니다. 권한, 형식 및 연결을 확인해 주세요.")
        OutlinedButton(onClick = { retry++ }) { Text("이미지 다시 열기") }
    } else Text("이미지를 여는 중…")
}
