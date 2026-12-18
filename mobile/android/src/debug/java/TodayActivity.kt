package app.rokafa.anytime

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.json.JSONArray
import java.time.ZoneId
import java.time.ZonedDateTime

class TodayActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { MaterialTheme { Surface { PreviewScreen() } } }
    }
}

private enum class Sample(val title: String, val minute: Int = 550, val access: Access = Access.OWNER) {
    Lesson("수업 중"), Gap("공강", 600), Done("종료", 760), Empty("빈 날"),
    Live("서울 현재 시각"), Friend("친구 공개", access = Access.SHARED_PRIMARY),
    Hidden("공유 철회", access = Access.DENIED), Failure("오류")
}

@Composable
private fun PreviewScreen() {
    var sample by remember { mutableStateOf(Sample.Lesson) }
    var attempt by remember { mutableIntStateOf(0) }
    var menu by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState())
        .padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("오늘 시간표", Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium)
        Text("개발용 합성 자료 · 위치 사용 안 함")
        Box {
            Button(onClick = { menu = true }) { Text("상황 선택 · ${sample.title}") }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                Sample.entries.forEach { option ->
                    DropdownMenuItem(text = { Text(option.title) }, onClick = {
                        sample = option
                        attempt = 0
                        menu = false
                    })
                }
            }
        }
        key(sample, attempt) { Schedule(sample, attempt) { attempt++ } }
    }
}

@Composable
private fun Schedule(sample: Sample, attempt: Int, retry: () -> Unit) {
    val assets = LocalContext.current.assets
    var result by remember { mutableStateOf<Result<Today?>?>(null) }
    LaunchedEffect(Unit) {
        delay(450)
        var blocks: List<Block>? = null
        do {
            val now = ZonedDateTime.now(ZoneId.of("Asia/Seoul"))
            val day = when (sample) {
                Sample.Live -> now.dayOfWeek.value
                Sample.Empty -> 7
                else -> 1
            }
            val minute = if (sample == Sample.Live) now.hour * 60 + now.minute else sample.minute
            result = runCatching {
                check(sample != Sample.Failure || attempt > 0)
                today(sample.access, day, minute) {
                    blocks ?: assets.open("today.json").bufferedReader().use { reader ->
                        val array = JSONArray(reader.readText())
                        List(array.length()) { i ->
                            val r = array.getJSONObject(i)
                            Block(r.getInt("day"), r.getInt("startMin"), r.getInt("endMin"),
                                r.getString("subject"), r.getString("room"))
                        }
                    }.also { blocks = it }
                }
            }
            if (sample != Sample.Live) break
            delay(1000)
        } while (true)
    }
    val state = result
    val plan = state?.getOrNull()
    val announce = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
    when {
        state == null -> Text("시간표 불러오는 중…", announce)
        state.isFailure -> {
            Text("시간표를 불러오지 못했습니다.", announce)
            Button(onClick = retry) { Text("다시 시도") }
        }
        plan == null -> Text("공유 권한이 없습니다.", announce)
        else -> {
            Text(when (sample) {
                Sample.Live -> "서울"
                Sample.Empty -> "일요일"
                else -> "월요일"
            } + " · " + hm(plan.minute))
            if (plan.rows.isEmpty()) Text("오늘 수업이 없습니다.", announce)
            else {
                ElevatedCard(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp).semantics(mergeDescendants = true) {}) {
                        Text("현재 · " + (plan.current?.subject ?: if (plan.next == null) "수업 종료" else "빈 시간"),
                            style = MaterialTheme.typography.titleLarge)
                        Text("다음 · " + (plan.next?.let { hm(it.startMin) + " " + it.subject } ?: "없음"))
                    }
                }
                plan.rows.forEach { row ->
                    Column(Modifier.semantics(mergeDescendants = true) {}) {
                        Text(hm(row.startMin) + " – " + hm(row.endMin))
                        Text(row.subject, style = MaterialTheme.typography.titleMedium)
                        if (row.room.isNotBlank()) Text(row.room)
                    }
                    plan.gaps.find { it.first == row.endMin }?.let { (start, end) ->
                        Text("공강 · ${hm(start)} – ${hm(end)} · ${end - start}분")
                    }
                }
            }
        }
    }
}
