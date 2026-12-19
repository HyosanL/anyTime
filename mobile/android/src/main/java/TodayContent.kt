package app.rokafa.anytime

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp

@Composable
fun TodayContent(plan: Today) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val preferences = androidx.compose.runtime.remember { context.getSharedPreferences("display", 0) }
    val showRooms = androidx.compose.runtime.remember {
        androidx.compose.runtime.mutableStateOf(preferences.getBoolean("rooms", true))
    }
    val announce = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
    if (plan.rows.isEmpty()) Text(if (plan.isToday) "오늘 수업이 없습니다." else "이 요일에는 수업이 없습니다.", announce)
    else {
        if (plan.isToday) ElevatedCard(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp).semantics(mergeDescendants = true) {}) {
                Text("현재 · " + (plan.current?.subject ?: if (plan.next == null) "수업 종료" else "빈 시간"),
                    style = MaterialTheme.typography.titleLarge)
                Text("다음 · " + (plan.next?.let { hm(it.startMin) + " " + it.subject } ?: "없음"))
            }
        }
        if (plan.rows.any { it.room.isNotBlank() }) TextButton(onClick = {
            showRooms.value = !showRooms.value
            preferences.edit().putBoolean("rooms", showRooms.value).apply()
        }) { Text(if (showRooms.value) "강의실 숨기기" else "강의실 표시하기") }
        plan.rows.forEach { row ->
            Column(Modifier.semantics(mergeDescendants = true) {}) {
                Text(hm(row.startMin) + " – " + hm(row.endMin))
                Text(row.subject, style = MaterialTheme.typography.titleMedium)
                if (showRooms.value && row.room.isNotBlank()) Text(row.room)
            }
            plan.gaps.find { it.first == row.endMin }?.let { (start, end) ->
                Text("공강 · ${hm(start)} – ${hm(end)} · ${end - start}분")
            }
        }
    }
}
