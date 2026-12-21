package app.rokafa.anytime

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.Base64
import android.os.SystemClock

private fun studyFields(fields: JSONObject): JSONObject {
    fun decode(value: JSONObject): Any = when {
        value.has("stringValue") -> value.getString("stringValue")
        value.has("doubleValue") -> value.getDouble("doubleValue")
        value.has("integerValue") -> value.getInt("integerValue")
        value.has("booleanValue") -> value.getBoolean("booleanValue")
        value.has("mapValue") -> studyFields(value.getJSONObject("mapValue").optJSONObject("fields") ?: JSONObject())
        else -> {
            val array = value.getJSONObject("arrayValue").optJSONArray("values") ?: JSONArray()
            JSONArray(List(array.length()) { decode(array.getJSONObject(it)) })
        }
    }
    val out = JSONObject()
    for (key in fields.keys()) out.put(key, decode(fields.getJSONObject(key)))
    return out
}

private fun JSONObject.records(name: String): List<JSONObject> {
    val list = getJSONArray(name)
    return List(list.length()) { list.getJSONObject(it) }
}
private fun JSONObject.words(name: String): List<String> {
    val list = optJSONArray(name) ?: return emptyList()
    return List(list.length()) { list.getString(it) }
}

private fun List<JSONObject>.credits() = fold(java.math.BigDecimal.ZERO) { sum, item ->
    sum + item.get("credit").toString().toBigDecimal()
}.stripTrailingZeros().toPlainString()

private class Plans(val year: Int, val term: Int, val list: List<JSONObject>, val until: Long)

private suspend fun readPlans(api: MemberApi, token: String): Plans {
    val started = SystemClock.elapsedRealtime()
    val read = api.campusReads(token)
    var time: String? = null
    suspend fun fetch(collection: String, field: String, mask: String, limit: Int): List<JSONObject> {
        currentCoroutineContext().ensureActive()
        val query = JSONObject()
            .put("from", JSONArray().put(JSONObject().put("collectionId", collection)))
            .put("select", JSONObject().put("fields", JSONArray(mask.split(',').map { JSONObject().put("fieldPath", it) })))
            .put("where", JSONObject().put("fieldFilter", JSONObject()
                .put("field", JSONObject().put("fieldPath", field)).put("op", "EQUAL")
                .put("value", JSONObject().put("booleanValue", true))))
            .put("limit", limit + 1)
        val request = JSONObject().put("structuredQuery", query)
        time?.let { request.put("readTime", it) }
        val rows = read(request)
        require(rows.length() in 1..limit)
        return (0 until rows.length()).mapNotNull { i ->
            val row = rows.getJSONObject(i)
            require(!row.has("error") && row.optInt("skippedResults") == 0)
            if (time == null) time = row.getString("readTime")
            val doc = row.optJSONObject("document")
            if (doc == null) {
                require(rows.length() == 1 && row.has("readTime"))
                return@mapNotNull null
            }
            require(doc.getString("name").substringBeforeLast('/').endsWith("/documents/$collection"))
            studyFields(doc.getJSONObject("fields")).also { require(it.getBoolean(field)) }
        }
    }
    val sem = fetch("semesters", "isCurrent", "isCurrent,year,term", 1).single()
    val claims = JSONObject(String(Base64.getUrlDecoder().decode(token.split('.')[1]), Charsets.UTF_8))
    val ttl = Instant.ofEpochSecond(claims.getLong("exp")).toEpochMilli() - Instant.parse(requireNotNull(time)).toEpochMilli()
    if (ttl <= 0) throw MemberError(Issue.SESSION)
    val list = fetch("curricula", "published",
        "published,cohort,total,areas,majors,courses,electiveAreas,electiveNeed,electives", 24)
    for (plan in list) {
        plan.getInt("total")
        for (row in plan.records("majors") + plan.records("areas") + plan.records("courses")) {
            row.getString("id")
            row.getString("name")
        }
        plan.records("courses").forEach { row ->
            row.getInt("year"); row.getInt("term"); row.getDouble("credit"); row.getString("area")
        }
    }
    return Plans(sem.getInt("year"), sem.getInt("term"), list.sortedBy { it.getInt("cohort") },
        started + minOf(300000L, ttl))
}

@Composable
internal fun StudyCurriculum(api: MemberApi, token: String) {
    var data by remember { mutableStateOf<Plans?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var error by remember { mutableStateOf("") }
    LaunchedEffect(attempt) {
        try {
            val plans = withContext(Dispatchers.IO) { readPlans(api, token) }
            val remaining = plans.until - SystemClock.elapsedRealtime()
            if (remaining > 0) {
                data = plans
                delay(remaining)
            }
            data = null
            error = "조회 시간이 지났습니다. 다시 확인해 주세요."
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            error = (e as? MemberError)?.issue?.messageKo ?: "이수과정을 불러오지 못했습니다. 연결과 학기 정보를 확인하세요."
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("교육안내서를 바탕으로 한 참고용 정보이며 공식 자료가 아닙니다. 교육과정은 변경될 수 있으니 반드시 교무 부서의 공지로 직접 확인하세요. 이 정보의 오류나 이용 결과에 대해 운영자는 책임지지 않습니다.",
            style = MaterialTheme.typography.bodySmall)
        val plans = data
        when {
            error.isNotEmpty() -> {
                Text(error)
                TextButton({ error = ""; attempt++ }) { Text("다시 시도") }
            }
            plans == null -> LinearProgressIndicator(Modifier.fillMaxWidth())
            plans.list.isEmpty() -> Text("아직 게시된 이수과정이 없습니다.")
            else -> PlanSelection(plans)
        }
    }
}

@Composable
private fun PlanSelection(plans: Plans) {
    var cohort by remember { mutableStateOf<JSONObject?>(null) }
    var chosen by remember { mutableStateOf<JSONObject?>(null) }
    var crossed by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(true) }
    val cur = cohort
    val major = chosen
    val marks = remember { mutableStateMapOf<String, Boolean>() }
    val picks = remember { mutableStateMapOf<String, String>() }
    if (editing || cur == null || major == null) {
        StudyPanel {
            Text("몇 기인가요?", fontWeight = FontWeight.Bold)
            for (group in plans.list.chunked(3)) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for (plan in group) StudyChoice("${plan.getInt("cohort")}기", plan == cur, Modifier.weight(1f)) {
                    if (plan != cohort) { chosen = null; crossed = false }
                    cohort = plan
                }
            }
            if (cur != null) {
                Text("전공을 누르세요", fontWeight = FontWeight.Bold)
                for (pair in cur.records("majors").chunked(2)) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (option in pair) StudyChoice(option.getString("name"), option == major, Modifier.weight(1f)) {
                        if (major != option) { marks.clear(); picks.clear() }
                        chosen = option
                        editing = false
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(crossed, { crossed = it })
                    Text("1학년 때 계열(문과·이과)이 전공과 달랐어요")
                }
            }
        }
        return
    }
    val track = if (!crossed) major.optString("track") else if (major.optString("track") == "hum") "sci" else "hum"
    val courses = remember(cur, major, track) {
        val rows = cur.records("courses").filter {
            val majors = it.words("majors")
            (majors.isEmpty() || major.getString("id") in majors) && it.optString("track") in listOf("", track)
        }.toMutableList()
        if (crossed && track == "hum") rows.add(JSONObject().put("id", "x-linear").put("name", "선형대수학")
            .put("credit", 3).put("area", "gen").put("year", 3).put("term", 2)
            .put("note", "문→이 계열변경자는 3-2까지 필수 이수"))
        rows
    }
    val number = cur.getInt("cohort")
    val grade = plans.year - (number + 1948) + 1
    val now = if (grade == 1) 10 else grade * 10 + plans.term
    fun slot(row: JSONObject) = if (row.getInt("year") == 1) 10 else row.getInt("year") * 10 + row.getInt("term")
    fun done(row: JSONObject) = marks[row.getString("id")] ?: (slot(row) < now && !row.optBoolean("optional"))
    val passed = courses.filter { done(it) }
    var fixing by remember { mutableStateOf(false) }
    StudyPanel {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("${number}기 ${major.getString("name")}", Modifier.weight(1f), fontWeight = FontWeight.Bold)
            TextButton({ editing = true }) { Text("바꾸기") }
        }
        Text("${passed.credits()} / ${cur.get("total")}+α 학점",
            style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        for (area in cur.records("areas")) {
            val earned = passed.filter { it.getString("area") == area.getString("id") }.credits()
            Text("${area.getString("name")}    $earned / ${area.opt("need") ?: "—"}")
        }
        Text("성적 기록을 불러오지 않습니다. 지난 학기 필수 과목을 이수한 것으로 추정하며 수정 내용은 저장되지 않습니다.",
            style = MaterialTheme.typography.bodySmall)
    }
    val areas = if (cur.has("electiveAreas")) cur.records("electiveAreas") else emptyList()
    val taken = passed.mapNotNull { picks[it.getString("id")] }.filter { it.isNotEmpty() }.toSet()
    val electives = areas.flatMap { it.words("courses") }.ifEmpty { cur.words("electives") }
    if (areas.isNotEmpty()) StudyPanel {
        Text("교양선택 현황    ${taken.size * 3}/${cur.optJSONObject("electiveNeed")?.optInt(track) ?: 0}학점",
            fontWeight = FontWeight.Bold)
        for (area in areas) {
            val names = area.words("courses")
            Text("${area.optString("name")} · ${names.count { it in taken } * 3}학점")
            Text(names.joinToString("   ") { if (it in taken) "✓ $it" else it }, style = MaterialTheme.typography.bodySmall)
        }
    }
    val groups = courses.groupBy { slot(it) }.toSortedMap()
    val next = groups.keys.firstOrNull { it > now }
    for (term in groups.keys.sortedBy { it != next }) key(term) {
        val group = groups.getValue(term)
        val title = if (term == 10) "1학년" else "${term / 10}-${term % 10}"
        val tag = when (term) { now -> "이번 학기"; next -> "다음 학기"; else -> "" }
        var open by remember { mutableStateOf(term == next) }
        StudyPanel {
            Row(Modifier.fillMaxWidth().clickable { open = !open }.heightIn(min = 48.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Text("$title   $tag", Modifier.weight(1f), fontWeight = FontWeight.Bold)
                val required = group.filterNot { it.optBoolean("optional") }.credits()
                Text("${required}학점 ${if (open) "▴" else "▾"}")
            }
            if (open) for (row in group) {
                HorizontalDivider()
                val id = row.getString("id")
                val name = row.getString("name")
                val alias = row.words("aka").firstOrNull()
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (fixing) Checkbox(done(row), { marks[id] = it })
                    Text(alias ?: name, Modifier.weight(1f))
                    if (done(row)) Text("✓  ", color = MaterialTheme.colorScheme.primary)
                    else if (term < now && !row.optBoolean("optional")) Text("미이수  ", color = MaterialTheme.colorScheme.error)
                    Text(row.get("credit").toString())
                }
                if (alias != null && alias != name) Text("기존: $name", style = MaterialTheme.typography.bodySmall)
                if (row.has("note")) Text(row.optString("note"), style = MaterialTheme.typography.bodySmall)
                val elective = name.startsWith("교양선택")
                if (elective && term <= now && electives.isNotEmpty()) {
                    val prompt = "들은 과목 고르기"
                    StudyMenu(picks[id] ?: prompt, listOf(prompt) + electives) {
                        if (it == prompt) picks.remove(id) else picks[id] = it
                    }
                } else {
                    val options = row.words("options").ifEmpty { if (elective) electives else emptyList() }
                    if (options.isNotEmpty()) Text("이 중에서 선택 · ${options.joinToString()}", style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
    TextButton({ fixing = !fixing }) { Text(if (fixing) "고치기 끝" else "이수 내역이 다른가요?") }
}
