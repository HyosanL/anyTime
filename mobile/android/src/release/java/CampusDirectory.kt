package app.rokafa.anytime

import android.os.SystemClock
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.util.Base64

private const val WEEK = "월화수목금토일"
internal data class Cell(val day: Int, val period: Int) {
    val label get() = "${WEEK[day - 1]}요일 ${period}교시"
}
internal data class Bell(val no: Int, val start: LocalTime, val end: LocalTime)
internal data class Listing(val name: String, val department: String)
internal data class Lecture(val title: String, val code: String, val teacher: String,
                           val professor: String, val schedule: String)
internal class CampusData(
    val semester: String, val lectures: List<Lecture>, val faculty: Map<String, Listing>,
    val periods: List<Bell>, val days: List<Int>, val occupied: Map<Cell, Set<String>>,
    val rooms: List<String>, val deadline: Long
) {
    val byProfessor = lectures.groupBy { it.professor }
    fun available(selected: Set<Cell>) = rooms.filter { room ->
        selected.isNotEmpty() && selected.none { room in occupied[it].orEmpty() }
    }
}

private class IncompleteCatalog : Exception()

// Use the current semester's snapshot for every projection. A sentinel row is
// never silently discarded: an incomplete timetable cannot prove availability.
internal class CampusReader(private val send: (JSONObject) -> JSONArray) {
    lateinit var snapshot: String
    private fun equal(field: String, type: String, value: Any) = JSONObject().put("fieldFilter",
        JSONObject().put("field", JSONObject().put("fieldPath", field)).put("op", "EQUAL")
            .put("value", JSONObject().put(type, value)))

    private suspend fun query(collection: String, mask: String, cap: Int, where: JSONObject? = null): Map<String, JSONObject> {
        currentCoroutineContext().ensureActive()
        val fields = mask.split(',').map { JSONObject().put("fieldPath", it) }
        val query = JSONObject().put("from", JSONArray().put(JSONObject().put("collectionId", collection)))
            .put("select", JSONObject().put("fields", JSONArray(fields))).put("limit", cap + 1)
        if (where != null) query.put("where", where)
        val body = JSONObject().put("structuredQuery", query)
        if (::snapshot.isInitialized) body.put("readTime", snapshot)
        val rows = send(body)
        val docs = linkedMapOf<String, JSONObject>()
        require(rows.length() > 0)
        for (i in 0 until rows.length()) {
            val row = rows.getJSONObject(i)
            require(!row.has("error") && row.optInt("skippedResults") == 0)
            if (!::snapshot.isInitialized) snapshot = row.getString("readTime")
            if (!row.has("document")) {
                require(rows.length() == 1 && row.has("readTime"))
                continue
            }
            if (docs.size >= cap) throw IncompleteCatalog()
            val doc = row.getJSONObject("document")
            val path = doc.getString("name")
            val id = path.substringAfterLast('/')
            require(id.isNotBlank() && path.endsWith("/documents/$collection/$id"))
            require(docs.put(id, doc.getJSONObject("fields")) == null)
        }
        return docs
    }

    private fun JSONObject.text(name: String): String {
        if (!has(name)) return ""
        val value = getJSONObject(name)
        return if (value.has("nullValue")) "" else value.getString("stringValue").trim()
    }

    private fun JSONObject.number(name: String): Int {
        val field = getJSONObject(name)
        return (if (field.has("integerValue")) field.getString("integerValue")
                else field.getString("stringValue")).toInt()
    }

    suspend fun load(token: String, started: Long): CampusData {
        val term = query("semesters", "year,term", 1, equal("isCurrent", "booleanValue", true)).values.single()
        val year = term.number("year")
        val half = term.number("term")
        // The token is authorized by the server. Its expiry can only shorten the local display window.
        val payload = Base64.getUrlDecoder().decode(token.split('.')[1])
        val expires = JSONObject(String(payload, Charsets.UTF_8)).getLong("exp")
        val ttl = minOf(120000L, Instant.ofEpochSecond(expires).toEpochMilli() - Instant.parse(snapshot).toEpochMilli())
        if (ttl <= 0) throw MemberError(Issue.SESSION)
        fun bellTime(value: String) = LocalTime.parse(
            if (value.indexOf(':') == 1) "0$value" else value
        )
        val periods = query("periods", "startTime,endTime", 32).map { (key, row) ->
            Bell(key.toInt(), bellTime(row.text("startTime")), bellTime(row.text("endTime")))
                .also { require(it.start < it.end) }
        }.sortedBy { it.no }
        val numbers = periods.map { it.no }.toSet()
        require(periods.isNotEmpty() && numbers.size == periods.size)
        val filter = JSONObject().put("compositeFilter", JSONObject().put("op", "AND").put("filters",
            JSONArray().put(equal("year", "integerValue", year.toString()))
                .put(equal("term", "integerValue", half.toString()))))
        val sections = query("sections", "courseCode,sectionNo,professorCode,sectionTimes", 2000, filter)
        val courses = query("courses", "name", 2000).mapValues { it.value.text("name") }
        val faculty = query("professors", "name,department", 1000).mapValues { (_, row) ->
            Listing(row.text("name"), row.text("department"))
        }.toList().sortedBy { it.second.name }.toMap()
        val used = mutableMapOf<Cell, MutableSet<String>>()
        val days = (1..5).toMutableSet()
        val lectures = sections.values.map { row ->
            val code = row.text("courseCode").also { require(it.isNotEmpty()) }
            val prof = row.text("professorCode")
            val slots = if (!row.has("sectionTimes")) JSONArray() else {
                val array = row.getJSONObject("sectionTimes").getJSONObject("arrayValue")
                if (array.has("values")) array.getJSONArray("values") else JSONArray()
            }
            val times = List(slots.length()) { i ->
                val slot = slots.getJSONObject(i).getJSONObject("mapValue").getJSONObject("fields")
                val day = slot.number("dayOfWeek")
                val first = slot.number("startPeriod")
                val last = slot.number("endPeriod")
                require(day in 1..7 && first in numbers && last in numbers && first <= last)
                days.add(day)
                val room = slot.text("room")
                if (room.isNotEmpty()) for (no in numbers) if (no in first..last)
                    used.getOrPut(Cell(day, no)) { mutableSetOf() }.add(room)
                val span = if (first == last) "$first" else "$first–$last"
                "${WEEK[day - 1]} ${span}교시 $room".trim()
            }
            Lecture(courses[code].orEmpty().ifBlank { code }, "$code-${row.number("sectionNo")}",
                faculty[prof]?.name.orEmpty().ifBlank { "교수 미정" }, prof,
                times.joinToString(" · ").ifEmpty { "시간 미정" })
        }.sortedBy { it.title }
        return CampusData("${year}년 ${half}학기", lectures, faculty, periods, days.sorted(), used,
            used.values.flatten().distinct().sorted(), started + ttl)
    }
}

@Composable
fun CampusDirectory(api: MemberApi, token: String, tab: Int) {
    if (!api.existing || token.isBlank() || tab !in listOf(1, 4, 5)) return
    val lifecycle = LocalView.current.findViewTreeLifecycleOwner()?.lifecycle ?: return
    var visible by remember(lifecycle) { mutableStateOf(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) visible = true
            if (event == Lifecycle.Event.ON_PAUSE || event == Lifecycle.Event.ON_STOP) visible = false
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    if (!visible) return
    // No ViewModel, saved state or process-wide cache. All three tabs share this call site.
    key(api, token) {
        var attempt by remember { mutableIntStateOf(0) }
        var data by remember { mutableStateOf<CampusData?>(null) }
        var error by remember { mutableStateOf<String?>(null) }
        LaunchedEffect(attempt) {
            val started = SystemClock.elapsedRealtime()
            try {
                val result = withContext(Dispatchers.IO) {
                    CampusReader(api.campusReads(token)).load(token, started)
                }
                val remaining = result.deadline - SystemClock.elapsedRealtime()
                if (remaining > 0) {
                    data = result
                    delay(remaining)
                }
                data = null
                error = "조회 시간이 지났습니다. 다시 확인해 주세요."
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = when (e) {
                    is MemberError -> e.issue.messageKo
                    is IncompleteCatalog -> "조회 한도를 넘어 전체 시간표를 확인할 수 없습니다."
                    else -> "이번 학기 자료를 확인하지 못했습니다. 연결과 학기 정보를 확인해 주세요."
                }
            }
        }
        val dark = isSystemInDarkTheme()
        val palette = MaterialTheme.colorScheme.copy(
            primary = if (dark) Color(0xFF7AA7E6) else Color(0xFF1E4D8C),
            surface = if (dark) Color(0xFF161B24) else Color.White,
            onSurface = if (dark) Color(0xFFE7EDF4) else Color(0xFF0F172A),
            onSurfaceVariant = if (dark) Color(0xFFA7B3C2) else Color(0xFF475569),
            secondaryContainer = if (dark) Color(0xFF172338) else Color(0xFFE9EFF7)
        )
        MaterialTheme(colorScheme = palette) {
            val title = when (tab) { 1 -> "강의 검색"; 4 -> "교수 검색"; else -> "빈 강의실" }
            val current = data
            if (current != null && SystemClock.elapsedRealtime() < current.deadline) {
                key(tab) {
                    if (tab == 5) RoomPicker(current, title) else DirectorySearch(current, title, tab == 4)
                }
            } else {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item { DirectoryTitle(title) }
                    item {
                        if (error == null) LinearProgressIndicator(Modifier.fillMaxWidth())
                        else {
                            Text(error.orEmpty(), Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                            TextButton(onClick = { error = null; attempt++ }) { Text("다시 시도") }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DirectoryTitle(title: String) {
    Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium,
        fontWeight = FontWeight.Bold)
}

@Composable
private fun DirectoryCard(content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp), content = content)
    }
}

@Composable
private fun LectureInfo(item: Lecture) {
    Text(item.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
    Text("${item.code} · ${item.teacher}", color = MaterialTheme.colorScheme.primary)
    Text(item.schedule, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun DirectorySearch(data: CampusData, title: String, professors: Boolean) {
    var text by remember { mutableStateOf("") }
    val query = text.trim()
    val people = remember(query) {
        if (!professors || query.isEmpty()) emptyList() else data.faculty.entries.filter {
            it.value.name.contains(query, true) || it.value.department.contains(query, true)
        }
    }
    val classes = remember(query) {
        if (professors || query.isEmpty()) emptyList() else data.lectures.filter {
            it.title.contains(query, true) || it.code.contains(query, true) || it.teacher.contains(query, true)
        }
    }
    LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp),
        contentPadding = PaddingValues(start = 16.dp, top = 16.dp, end = 16.dp, bottom = 24.dp)) {
        item {
            DirectoryTitle(title)
            Text(data.semester, color = MaterialTheme.colorScheme.primary)
        }
        item {
            OutlinedTextField(text, { text = it.take(80) }, Modifier.fillMaxWidth(), singleLine = true,
                shape = RoundedCornerShape(20.dp),
                label = { Text(if (professors) "교수명 · 학과" else "과목명 · 과목코드 · 교수명") },
                trailingIcon = { if (text.isNotEmpty()) TextButton(onClick = { text = "" }) { Text("지우기") } })
        }
        item {
            val count = people.size + classes.size
            Text(when {
                query.isEmpty() -> "검색어를 입력해 주세요."
                count == 0 -> "검색 결과가 없습니다."
                else -> "검색 결과 ${count}건"
            }, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        }
        items(classes) { item -> DirectoryCard { LectureInfo(item) } }
        items(people) { (code, person) ->
            DirectoryCard {
                Text(person.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                if (person.department.isNotBlank()) Text(person.department)
                val taught = data.byProfessor[code].orEmpty()
                if (taught.isEmpty()) Text("이번 학기 담당 강의가 없습니다.")
                for (lecture in taught) {
                    HorizontalDivider()
                    LectureInfo(lecture)
                }
            }
        }
    }
}

@Composable
private fun RoomPicker(data: CampusData, title: String) {
    val view = LocalView.current
    var selected by remember { mutableStateOf(emptySet<Cell>()) }
    var note by remember { mutableStateOf("") }
    val free = remember(selected) { data.available(selected) }
    fun toggle(cells: List<Cell>) {
        view.signal(Cue.SELECT)
        note = ""
        selected = if (selected.containsAll(cells)) selected - cells.toSet() else selected + cells
    }
    LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp),
        contentPadding = PaddingValues(start = 16.dp, top = 16.dp, end = 16.dp, bottom = 24.dp)) {
        item {
            DirectoryTitle(title)
            Text("${data.semester} · 시간표 기준이며 실제 사용 여부와 다를 수 있습니다.")
        }
        item {
            DirectoryCard {
                Text("요일·교시 선택", style = MaterialTheme.typography.titleMedium)
                Row {
                    TextButton(onClick = {
                        val now = Instant.now().atZone(ZoneId.of("Asia/Seoul"))
                        val day = now.dayOfWeek.value
                        val bell = data.periods.firstOrNull { now.toLocalTime() < it.end }
                        if (day !in data.days || bell == null) {
                            selected = emptySet()
                            note = "오늘 남은 교시가 없습니다."
                        } else {
                            selected = setOf(Cell(day, bell.no))
                            note = if (now.toLocalTime() < bell.start) "다음 교시를 선택했습니다." else ""
                            view.signal(Cue.SELECT)
                        }
                    }) { Text("지금") }
                    TextButton(onClick = { selected = emptySet(); note = "" }) { Text("초기화") }
                }
                if (note.isNotBlank()) Text(note)
                Text("숫자는 빈 강의실 수입니다. 요일이나 교시를 누르면 한 줄을 선택합니다.")
                Column(Modifier.horizontalScroll(rememberScrollState())) {
                    Row {
                        Spacer(Modifier.width(84.dp))
                        for (day in data.days) TextButton(
                            onClick = { toggle(data.periods.map { Cell(day, it.no) }) },
                            modifier = Modifier.width(54.dp), contentPadding = PaddingValues(0.dp)
                        ) { Text(WEEK[day - 1].toString()) }
                    }
                    for (period in data.periods) Row {
                        TextButton(onClick = { toggle(data.days.map { Cell(it, period.no) }) },
                            modifier = Modifier.width(84.dp), contentPadding = PaddingValues(0.dp)) {
                            Column {
                                Text("${period.no}교시")
                                Text(period.start.toString().take(5), style = MaterialTheme.typography.bodySmall)
                            }
                        }
                        for (day in data.days) {
                            val cell = Cell(day, period.no)
                            val count = data.rooms.size - data.occupied[cell].orEmpty().size
                            FilterChip(selected = cell in selected, onClick = { toggle(listOf(cell)) },
                                label = { Text(count.toString()) },
                                modifier = Modifier.width(54.dp).heightIn(min = 48.dp).semantics {
                                    contentDescription = "${cell.label}, 빈 강의실 ${count}개"
                                })
                        }
                    }
                }
            }
        }
        item {
            if (selected.isNotEmpty()) Text(selected.joinToString { it.label })
            Text(when {
                data.rooms.isEmpty() -> "등록된 강의실이 없습니다."
                selected.isEmpty() -> "원하는 교시를 선택해 주세요."
                free.isEmpty() -> "선택한 모든 교시에 비는 강의실이 없습니다."
                else -> "모두 비는 강의실 ${free.size}개"
            }, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, fontWeight = FontWeight.Bold)
        }
        items(free) { room -> DirectoryCard { Text(room) } }
    }
}
