package app.rokafa.anytime

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import kotlin.math.roundToInt

@Composable
fun StudyTools(api: MemberApi, token: String, calculator: Boolean, close: () -> Unit) {
    BackHandler(onBack = close)
    if (!api.existing || token.isBlank()) {
        LaunchedEffect(Unit) { close() }
        return
    }
    val lifecycle = LocalView.current.findViewTreeLifecycleOwner()?.lifecycle ?: return
    var active by remember(lifecycle) { mutableStateOf(lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) active = false
            if (event == Lifecycle.Event.ON_START) active = true
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    if (!active) return
    val dark = isSystemInDarkTheme()
    val colors = MaterialTheme.colorScheme.copy(
        background = if (dark) Color(0xFF0B0F16) else Color(0xFFF5F6F8),
        surface = if (dark) Color(0xFF161B24) else Color.White,
        onSurface = if (dark) Color(0xFFE7EDF4) else Color(0xFF0F172A),
        primary = if (dark) Color(0xFF7AA7E6) else Color(0xFF1E4D8C),
        secondaryContainer = if (dark) Color(0xFF172338) else Color(0xFFE9EFF7)
    )
    key(api, token, calculator) {
        MaterialTheme(colorScheme = colors) {
            Surface(Modifier.fillMaxSize(), color = colors.background, contentColor = colors.onSurface) {
                Column(Modifier.safeDrawingPadding().imePadding()) {
                    Surface {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            TextButton(onClick = close, modifier = Modifier.semantics { contentDescription = "홈으로 돌아가기" }) {
                                Text("‹", style = MaterialTheme.typography.headlineMedium)
                            }
                            Text(if (calculator) "학점·과락 계산" else "내 이수과정",
                                Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge,
                                fontWeight = FontWeight.Bold)
                        }
                    }
                    if (calculator) Calculators() else StudyCurriculum(api, token)
                }
            }
        }
    }
}

@Composable
internal fun StudyPanel(modifier: Modifier = Modifier, warning: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp),
        border = BorderStroke(1.dp, if (warning) colors.error else colors.outlineVariant)) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

@Composable
internal fun StudyChoice(label: String, chosen: Boolean, modifier: Modifier = Modifier, action: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    OutlinedButton(onClick = action, modifier = modifier.heightIn(min = 48.dp).semantics { selected = chosen },
        shape = RoundedCornerShape(14.dp), contentPadding = PaddingValues(6.dp),
        border = BorderStroke(1.dp, if (chosen) colors.primary.copy(alpha = .45f) else colors.outlineVariant),
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = if (chosen) colors.secondaryContainer else colors.surface,
            contentColor = if (chosen) colors.primary else colors.onSurfaceVariant)
    ) { Text(label, fontWeight = FontWeight.Bold) }
}

@Composable
internal fun StudyMenu(label: String, entries: List<String>, modifier: Modifier = Modifier, pick: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box(modifier) {
        StudyChoice("$label ▾", false, Modifier.fillMaxWidth()) { expanded = true }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            entries.forEach { option ->
                DropdownMenuItem(text = { Text(option) }, onClick = { expanded = false; pick(option) })
            }
        }
    }
}

private val points = linkedMapOf("A+" to 43, "A0" to 40, "A-" to 37, "B+" to 33, "B0" to 30,
    "B-" to 27, "C+" to 23, "C0" to 20, "C-" to 17, "D+" to 13, "D0" to 10, "D-" to 7, "F" to 0)
private class GradeLine(val semester: String) {
    var name by mutableStateOf("")
    var credit by mutableStateOf("")
    var grade by mutableStateOf("—")
}
private class ExamLine {
    var name by mutableStateOf("새 과목")
    var threshold by mutableStateOf("60")
    val weights = mutableStateListOf("30", "30", "40")
    val scores = mutableStateListOf("", "", "")
}

private fun String.tenths() = ((toDoubleOrNull() ?: 0.0) * 10).roundToInt()
private fun decimal(n: Int) = if (n % 10 == 0) (n / 10).toString() else "${n / 10}.${n % 10}"
private fun average(rows: List<GradeLine>): Pair<String, String> {
    var credits = 0
    var weighted = 0.0
    for (row in rows) {
        val value = points[row.grade] ?: continue
        val amount = row.credit.tenths()
        credits += amount
        weighted += (amount / 10.0) * (value / 10.0)
    }
    val gpa = if (credits == 0) "—" else String.format(Locale.US, "%.2f",
        ((weighted / (credits / 10.0) * 100).roundToInt() / 100.0))
    return gpa to "${decimal(credits)}학점"
}

@Composable
private fun Entry(value: String, hint: String, modifier: Modifier, max: Int? = null, change: (String) -> Unit) {
    OutlinedTextField(value, { raw ->
        val s = if (max == null) raw.take(60) else raw.replace(',', '.')
        if (max == null || s.isEmpty() || (s.matches(Regex("[0-9]{1,3}([.][0-9]?)?")) && s.toDouble() <= max)) change(s)
    }, modifier.semantics { contentDescription = hint }, singleLine = true,
        placeholder = { Text(hint, style = MaterialTheme.typography.bodySmall) },
        keyboardOptions = KeyboardOptions(keyboardType = if (max == null) KeyboardType.Text else KeyboardType.Decimal))
}

@Composable
private fun Calculators() {
    val today = remember { LocalDate.now(ZoneId.of("Asia/Seoul")) }
    val year = today.year - if (today.monthValue < 3) 1 else 0
    val term = if (today.monthValue in 3..7) 1 else 2
    val terms = remember { mutableStateListOf<String>().apply {
        for (y in year downTo year - 4) for (t in 2 downTo 1)
            if (y < year || t <= term) add("${y}년 ${t}학기")
    } }
    var semester by remember { mutableStateOf(terms.first()) }
    val grades = remember { mutableStateListOf<GradeLine>() }
    val ranks = remember { mutableMapOf<String, androidx.compose.runtime.snapshots.SnapshotStateList<String>>() }
    val exams = remember { mutableStateListOf<ExamLine>() }
    var warn by remember { mutableIntStateOf(80) }
    var fail by remember { mutableStateOf(false) }
    var extra by remember { mutableStateOf(false) }
    if (extra) {
        var y by remember { mutableStateOf("") }
        AlertDialog(onDismissRequest = { extra = false }, title = { Text("다른 학기") },
            text = { Entry(y, "연도 (2000~2100)", Modifier.fillMaxWidth()) { y = it.filter(Char::isDigit).take(4) } },
            confirmButton = {
                for (t in 1..2) TextButton(enabled = (y.toIntOrNull() ?: 0) in 2000..2100, onClick = {
                    semester = "${y}년 ${t}학기"
                    if (semester !in terms) terms.add(semester)
                    extra = false
                }) { Text("${t}학기") }
            }, dismissButton = { TextButton(onClick = { extra = false }) { Text("취소") } })
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            StudyChoice("학점계산기", !fail, Modifier.weight(1f)) { fail = false }
            StudyChoice("과락점수계산기", fail, Modifier.weight(1f)) { fail = true }
        }
        Text("이 화면에서만 계산합니다. 나가면 입력한 내용이 사라집니다.", style = MaterialTheme.typography.bodySmall)
        if (fail) {
            StudyPanel {
                Text("경고 기준 원점수    $warn", fontWeight = FontWeight.Bold)
                Slider(value = warn.toFloat(), onValueChange = { warn = it.roundToInt() },
                    valueRange = 0f..100f, steps = 99, modifier = Modifier.semantics { contentDescription = "경고 기준 원점수" })
                Text("남은 평가에 필요한 원점수가 이 값을 넘으면 빨갛게 표시해요.", style = MaterialTheme.typography.bodySmall)
            }
            if (exams.isEmpty()) Text("과목을 추가하세요.")
            exams.forEach { exam -> key(exam) { ExamPanel(exam, warn) { exams.remove(exam) } } }
            OutlinedButton({ exams.add(ExamLine()) }) { Text("＋ 과목 추가") }
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("학기")
                StudyMenu(semester, terms.sortedDescending(), Modifier.weight(1f)) { semester = it }
                TextButton({ extra = true }) { Text("＋ 다른 학기") }
            }
            val rows = grades.filter { it.semester == semester }
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row {
                    Text("과목", Modifier.weight(1f))
                    Text("학점", Modifier.width(70.dp))
                    Text("성적", Modifier.width(110.dp))
                }
                if (rows.isEmpty()) Text("아래 버튼으로 과목을 추가하세요.", style = MaterialTheme.typography.bodySmall)
                rows.forEach { row -> key(row) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Entry(row.name, "과목명", Modifier.weight(1f)) { row.name = it }
                        Entry(row.credit, "학점", Modifier.width(70.dp), 30) { row.credit = it }
                        StudyMenu(row.grade, listOf("—") + points.keys, Modifier.width(64.dp)) { row.grade = it }
                        TextButton({ grades.remove(row) }, Modifier.width(48.dp), contentPadding = PaddingValues(0.dp)) { Text("삭제") }
                    }
                } }
            }
            OutlinedButton({ grades.add(GradeLine(semester)) }) { Text("＋ 과목 추가") }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((label, group) in listOf("이 학기 평점" to rows, "누적 평점" to grades)) {
                    val (value, amount) = average(group)
                    StudyPanel(Modifier.weight(1f)) {
                        Text(label)
                        Text(value, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.headlineMedium)
                        Text(amount, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            val rank = ranks.getOrPut(semester) { mutableStateListOf("", "", "", "") }
            StudyPanel {
                for ((i, label) in listOf("학위교육", "생활훈련").withIndex()) {
                    val pos = rank[i * 2].toIntOrNull() ?: 0
                    val size = rank[i * 2 + 1].toIntOrNull() ?: 0
                    val pct = if (pos in 1..size) decimal(((size - pos + 1) * 1000.0 / size).roundToInt()) else "—"
                    Text("$label   백분위 $pct", fontWeight = FontWeight.Bold)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("등수", "총원").forEachIndexed { j, hint ->
                            val k = i * 2 + j
                            Entry(rank[k], hint, Modifier.weight(1f)) { rank[k] = it.filter(Char::isDigit).take(6) }
                        }
                    }
                }
            }
            val history = grades.groupBy { it.semester }.toSortedMap().mapNotNull { (label, list) ->
                average(list).first.toFloatOrNull()?.let { label to listOf<Float?>(it) }
            }
            StudyTrend("학기별 평점 추이", history, 4.3f)
            val percentiles = ranks.toSortedMap().mapNotNull { (label, fields) ->
                val pair = listOf(0, 2).map { k ->
                    val a = fields[k].toIntOrNull() ?: 0
                    val b = fields[k + 1].toIntOrNull() ?: 0
                    if (a in 1..b) ((b - a + 1) * 1000.0 / b).roundToInt() / 10f else null
                }
                if (pair.all { it == null }) null else label to pair
            }
            StudyTrend("등수 추이 (백분위 · 높을수록 상위권)", percentiles, 100f)
        }
    }
}

@Composable
private fun StudyTrend(title: String, rows: List<Pair<String, List<Float?>>>, maximum: Float) {
    val colors = listOf(MaterialTheme.colorScheme.primary, MaterialTheme.colorScheme.tertiary)
    val grid = MaterialTheme.colorScheme.outlineVariant
    StudyPanel {
        Text(title, fontWeight = FontWeight.Bold)
        if (rows.isEmpty()) Text("입력한 기록이 없습니다.", style = MaterialTheme.typography.bodySmall)
        else {
            if (maximum == 100f) Row {
                Text("학위교육   ", color = colors[0])
                Text("생활훈련", color = colors[1])
            }
            Canvas(Modifier.fillMaxWidth().height(104.dp).padding(6.dp)) {
                for (i in 0..4) {
                    val y = size.height * i / 4
                    drawLine(grid, androidx.compose.ui.geometry.Offset(0f, y),
                        androidx.compose.ui.geometry.Offset(size.width, y))
                }
                for (index in rows.first().second.indices) {
                    var previous: androidx.compose.ui.geometry.Offset? = null
                    rows.forEachIndexed { i, row ->
                        val value = row.second[index] ?: return@forEachIndexed
                        val x = if (rows.size == 1) size.width / 2 else size.width * i / rows.lastIndex
                        val point = androidx.compose.ui.geometry.Offset(x, size.height * (1 - value / maximum))
                        previous?.let { drawLine(colors[index], it, point, 2.dp.toPx()) }
                        drawCircle(colors[index], 3.dp.toPx(), point)
                        previous = point
                    }
                }
            }
            rows.forEach { (semester, values) ->
                Text(semester + "    " + values.joinToString("  /  ") { it?.toString() ?: "—" },
                    style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable
private fun ExamPanel(course: ExamLine, warn: Int, remove: () -> Unit) {
    // Scores and percentages are tenths. Compare exact contributions before display rounding.
    val ratios = course.weights.map { it.tenths() }
    val blank = ratios.indices.filter { course.scores[it].isBlank() }.sumOf { ratios[it] }
    val earned = ratios.indices.sumOf { course.scores[it].tenths() * ratios[it] }
    val target = course.threshold.tenths() * 1000
    val remaining = (target - earned).coerceAtLeast(0)
    val needed = if (blank == 0) 0 else (remaining.toDouble() / blank).roundToInt()
    val impossible = remaining > blank * 1000
    val valid = course.threshold.isNotEmpty() && course.weights.none { it.isEmpty() } && ratios.sum() == 1000
    val warning = valid && (needed > warn * 10 || impossible)
    StudyPanel(warning = warning) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Entry(course.name, "과목명", Modifier.weight(1f)) { course.name = it }
            Text("과락")
            Entry(course.threshold, "기준", Modifier.width(78.dp), 100) { course.threshold = it }
            TextButton(remove, Modifier.width(48.dp), contentPadding = PaddingValues(0.dp)) { Text("삭제") }
        }
        if (!valid) Text("과락 기준과 반영비율을 확인하세요. 합계 ${decimal(ratios.sum())}% / 100%",
            color = MaterialTheme.colorScheme.error)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf("수시", "중간", "기말").forEachIndexed { i, label ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("$label (%)", fontWeight = FontWeight.Bold)
                    Entry(course.weights[i], "비율", Modifier.fillMaxWidth(), 100) { course.weights[i] = it }
                    Entry(course.scores[i], "점수", Modifier.fillMaxWidth(), 100) { course.scores[i] = it }
                    if (course.scores[i].isNotBlank()) {
                        val part = (course.scores[i].tenths() * ratios[i] / 1000.0).roundToInt()
                        Text("확보 ${decimal(part)}점", style = MaterialTheme.typography.bodySmall)
                    } else if (valid && ratios[i] > 0) {
                        TextButton({ course.scores[i] = decimal(needed) }, enabled = !impossible,
                            contentPadding = PaddingValues(0.dp)) {
                            Text(if (impossible) "불가" else "${decimal(needed)}\n필요한 점수")
                        }
                    }
                }
            }
        }
        Text("현재 원점수합 ${decimal((earned / 1000.0).roundToInt())} / 과락 ${course.threshold}")
        if (valid) Text(when {
            blank == 0 -> if (earned >= target) "통과 ✓" else "과락"
            impossible -> "현 점수로 통과 불가"
            warning -> "경고 · 남은 평가에 필요한 점수가 기준을 넘습니다."
            else -> "빈칸은 남은 평가에서 같은 점수를 받을 때의 예상치입니다."
        }, color = if (warning) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
    }
}
