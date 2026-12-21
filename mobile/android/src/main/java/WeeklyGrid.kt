package app.rokafa.anytime

import android.graphics.Bitmap
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.PathParser
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import android.content.SharedPreferences
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun rememberRoomVisibility(): Boolean {
    val context = LocalContext.current
    val prefs = remember(context) { context.getSharedPreferences("display", 0) }
    var visible by remember(prefs) { mutableStateOf(prefs.getBoolean("rooms", true)) }
    DisposableEffect(prefs) {
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { store, key ->
            if (key == "rooms" || key == null) visible = store.getBoolean("rooms", true)
        }
        prefs.registerOnSharedPreferenceChangeListener(listener)
        onDispose { prefs.unregisterOnSharedPreferenceChangeListener(listener) }
    }
    return visible
}

@Composable
internal fun RoomToggle(visible: Boolean) {
    val context = LocalContext.current
    TextButton(onClick = {
        context.getSharedPreferences("display", 0).edit().putBoolean("rooms", !visible).apply()
    }) { Text(if (visible) "강의실 숨기기" else "강의실 표시하기") }
}

// Matches src/lib/palettes.js. Only the display preference is saved.
private data class GridStyle(val name: String, val ink: Color, val colors: List<Color>)
private val gridStyles = listOf(
    GridStyle("기본", Color(0xFF1f2937), listOf(Color(0xFFdbeafe), Color(0xFFdcfce7), Color(0xFFfef9c3), Color(0xFFfce7f3), Color(0xFFede9fe), Color(0xFFffedd5), Color(0xFFcffafe), Color(0xFFfee2e2), Color(0xFFe0e7ff), Color(0xFFd1fae5))),
    GridStyle("파스텔", Color(0xFF26303c), listOf(Color(0xFFfed1d3), Color(0xFFf8c9af), Color(0xFFf5e3b4), Color(0xFFc7e3b8), Color(0xFFbdf7e1), Color(0xFFa4e2ee), Color(0xFFcce7fe), Color(0xFFcdcdfc), Color(0xFFfdd8ff), Color(0xFFffcadd))),
    GridStyle("마카롱", Color(0xFF26303c), listOf(Color(0xFFfdd0b8), Color(0xFFc4d9b0), Color(0xFFb5ebfd), Color(0xFFf6c6db), Color(0xFFe4e1fe), Color(0xFFe5d0a6), Color(0xFFb9edda), Color(0xFFf4c0c3), Color(0xFFcfe6ff), Color(0xFFe0d9ac))),
    GridStyle("솜사탕", Color(0xFF26303c), listOf(Color(0xFFffcee4), Color(0xFFaedbfb), Color(0xFFe9dffe), Color(0xFFfad0af), Color(0xFFbbf7e5), Color(0xFFefc7eb), Color(0xFFd9e2fe), Color(0xFFfbc2c1), Color(0xFFb3f4f7), Color(0xFFe8cffc))),
    GridStyle("피치", Color(0xFF26303c), listOf(Color(0xFFfed2ca), Color(0xFFf4cbaf), Color(0xFFfedadc), Color(0xFFf1d4ae), Color(0xFFffdde9), Color(0xFFe2d6aa), Color(0xFFfedacd), Color(0xFFf6c3cd), Color(0xFFffe0c3), Color(0xFFf5cceb))),
    GridStyle("블러쉬", Color(0xFF26303c), listOf(Color(0xFFf6cedf), Color(0xFFf0c4c9), Color(0xFFf5d6f1), Color(0xFFf5cac5), Color(0xFFefdcfe), Color(0xFFf1c8ba), Color(0xFFdedbfe), Color(0xFFebc2d1), Color(0xFFf2d9f8), Color(0xFFf6cad3))),
    GridStyle("라벤더", Color(0xFF26303c), listOf(Color(0xFFd6d2fd), Color(0xFFbecdf6), Color(0xFFead4fc), Color(0xFFb5d6f9), Color(0xFFf9d4f5), Color(0xFFa8d7f0), Color(0xFFe2d4ff), Color(0xFFc4c9f3), Color(0xFFf2d3f9), Color(0xFFbed6fc))),
    GridStyle("민트", Color(0xFF26303c), listOf(Color(0xFFbdead5), Color(0xFFace1d9), Color(0xFFcfefcf), Color(0xFFafe4ea), Color(0xFFdfefc7), Color(0xFFb0def1), Color(0xFFc7eed3), Color(0xFFa9dfde), Color(0xFFd7efca), Color(0xFFb2e5f2))),
    GridStyle("스카이", Color(0xFF26303c), listOf(Color(0xFFb8e1fa), Color(0xFFa8dbe8), Color(0xFFcfe3fe), Color(0xFFace2e1), Color(0xFFdde3ff), Color(0xFFaedfd0), Color(0xFFc6e4fe), Color(0xFFa9d8eb), Color(0xFFd6e3ff), Color(0xFFade3e9))),
    GridStyle("세이지", Color(0xFF26303c), listOf(Color(0xFFc8dfc3), Color(0xFFb5d7c4), Color(0xFFdae3c2), Color(0xFFb3ddd6), Color(0xFFe8e3c1), Color(0xFFaed8e0), Color(0xFFecdabc), Color(0xFFafd2e4), Color(0xFFcbe9d0), Color(0xFFebceb7))),
    GridStyle("라떼", Color(0xFF26303c), listOf(Color(0xFFead3c1), Color(0xFFe3c7bd), Color(0xFFe9ddc4), Color(0xFFcbd8c0), Color(0xFFf8d9d8), Color(0xFFb6d7d8), Color(0xFFe0d8f1), Color(0xFFdbc9b4), Color(0xFFe1e2c8), Color(0xFFe7cbd7))),
    GridStyle("프렌치", Color(0xFF26303c), listOf(Color(0xFFc9daeb), Color(0xFFe1c6c6), Color(0xFFd7e2ce), Color(0xFFbdd9da), Color(0xFFf2dae4), Color(0xFFd4d0ba), Color(0xFFc9e1ed), Color(0xFFdec6be), Color(0xFFd0e6d9), Color(0xFFd7d0e6))),
    GridStyle("버터", Color(0xFF26303c), listOf(Color(0xFFeee6b5), Color(0xFFefd8aa), Color(0xFFe9f1c0), Color(0xFFfcd9b1), Color(0xFFe0f8ca), Color(0xFFfed2b6), Color(0xFFcff6cf), Color(0xFFfeccbb), Color(0xFFc8fbde), Color(0xFFfed6d2))),
    GridStyle("코랄", Color(0xFF1c2430), listOf(Color(0xFFfb9890), Color(0xFFed946c), Color(0xFFff9cb3), Color(0xFFe7a25b), Color(0xFFf8a1d3), Color(0xFFeb8eb3), Color(0xFFff9f87), Color(0xFFee8c94), Color(0xFFfbaa71), Color(0xFFe496d3))),
    GridStyle("선셋", Color(0xFF1c2430), listOf(Color(0xFFfd9976), Color(0xFFf58a8b), Color(0xFFff9bba), Color(0xFFf08fbe), Color(0xFFf0a1e9), Color(0xFFeb9a53), Color(0xFFf1ac56), Color(0xFFc694ea), Color(0xFFfca49d), Color(0xFFfa90a1))),
    GridStyle("캔디", Color(0xFF1c2430), listOf(Color(0xFFfda9b5), Color(0xFFf1a77d), Color(0xFFe5c878), Color(0xFF9bd08f), Color(0xFF74e4d7), Color(0xFF69caef), Color(0xFFafc9ff), Color(0xFFc3aaf3), Color(0xFFf7b2e7), Color(0xFFfea69f))),
    GridStyle("트로피컬", Color(0xFF1c2430), listOf(Color(0xFF52d7c1), Color(0xFFee94bf), Color(0xFFdcc363), Color(0xFF6cd19e), Color(0xFFf4abec), Color(0xFF3ccae0), Color(0xFFfbaf70), Color(0xFF99c26e), Color(0xFFc4bcfe), Color(0xFFfe9c8c))),
    GridStyle("레인보우", Color(0xFF1c2430), listOf(Color(0xFFfdaba4), Color(0xFFf3a768), Color(0xFFe3ca69), Color(0xFF95d288), Color(0xFF65e7d1), Color(0xFF50cef1), Color(0xFFa6ccfd), Color(0xFFb8acfd), Color(0xFFf4b1f7), Color(0xFFfea0c5))),
    GridStyle("시트러스", Color(0xFF1c2430), listOf(Color(0xFFe3d058), Color(0xFFb9d162), Color(0xFFfecb74), Color(0xFF96df86), Color(0xFFfdcca6), Color(0xFF67e1a6), Color(0xFFffc3ae), Color(0xFF2ee0c6), Color(0xFFfecc92), Color(0xFFd0d25d))),
    GridStyle("초원", Color(0xFF1c2430), listOf(Color(0xFF99d079), Color(0xFF73cb87), Color(0xFFb9d06b), Color(0xFF58d3a4), Color(0xFFd4cc60), Color(0xFF33d0b9), Color(0xFFe3be55), Color(0xFF06cccc), Color(0xFFb2d473), Color(0xFFc0c257))),
    GridStyle("하늘바다", Color(0xFF1c2430), listOf(Color(0xFF70ccee), Color(0xFF5ac7d2), Color(0xFF8fcbfe), Color(0xFF64cec1), Color(0xFFaec7fd), Color(0xFF74caa6), Color(0xFF7fcdfa), Color(0xFF5dc3da), Color(0xFFa0c9fd), Color(0xFF62cfce))),
    GridStyle("베리", Color(0xFF1c2430), listOf(Color(0xFFe68aaf), Color(0xFFcf84bf), Color(0xFFf39098), Color(0xFFc38eda), Color(0xFFf6977f), Color(0xFFa993e6), Color(0xFFe690c1), Color(0xFFc685c9), Color(0xFFf391a8), Color(0xFFb994e4))),
    GridStyle("옥", Color(0xFF1c2430), listOf(Color(0xFF73d4ac), Color(0xFF7fc88f), Color(0xFF68dcc7), Color(0xFF9ac981), Color(0xFF62dedd), Color(0xFFadc06e), Color(0xFF71dab8), Color(0xFF76c894), Color(0xFF65ddcf), Color(0xFF94cc88))),
    GridStyle("데님", Color(0xFF1c2430), listOf(Color(0xFF89afd6), Color(0xFF76a9c7), Color(0xFF9bb1de), Color(0xFF73b1c5), Color(0xFFabb0e1), Color(0xFF6cb0b8), Color(0xFF92b2dc), Color(0xFF78a6c8), Color(0xFFa1b1e0), Color(0xFF76b2c9))),
    GridStyle("테라코타", Color(0xFF1c2430), listOf(Color(0xFFe39e86), Color(0xFFdb918b), Color(0xFFe5a880), Color(0xFFdf959f), Color(0xFFe0b17a), Color(0xFFd792ac), Color(0xFFe7a486), Color(0xFFd99185), Color(0xFFe4ac7e), Color(0xFFe1979c))),
    GridStyle("자수정", Color(0xFF1c2430), listOf(Color(0xFFbca1ed), Color(0xFF9aa0ec), Color(0xFFd7a0e3), Color(0xFF83adf2), Color(0xFFea9ed1), Color(0xFF63b2e7), Color(0xFFcba2eb), Color(0xFFa59ae7), Color(0xFFe19fdb), Color(0xFF93aaf4))),
    GridStyle("미드나잇", Color(0xFFeef2f7), listOf(Color(0xFF293b64), Color(0xFF153a5e), Color(0xFF393b67), Color(0xFF00405c), Color(0xFF453965), Color(0xFF004150), Color(0xFF303d67), Color(0xFF1a385d), Color(0xFF3d3b67), Color(0xFF0a405e))),
    GridStyle("심해", Color(0xFFeef2f7), listOf(Color(0xFF045256), Color(0xFF024e47), Color(0xFF085463), Color(0xFF11513f), Color(0xFF1a536b), Color(0xFF204f33), Color(0xFF00555c), Color(0xFF004d4a), Color(0xFF0f5466), Color(0xFF0b5244))),
    GridStyle("갤럭시", Color(0xFFeef2f7), listOf(Color(0xFF4b346f), Color(0xFF353570), Color(0xFF5d3166), Color(0xFF1e3e74), Color(0xFF692f58), Color(0xFF044365), Color(0xFF55336c), Color(0xFF3d316d), Color(0xFF633060), Color(0xFF2d3c75))),
    GridStyle("와인", Color(0xFFeef2f7), listOf(Color(0xFF6a2433), Color(0xFF5f2042), Color(0xFF6e2a21), Color(0xFF592656), Color(0xFF6d3103), Color(0xFF4f295f), Color(0xFF6e272b), Color(0xFF621e33), Color(0xFF6e2d14), Color(0xFF5f254e))),
    GridStyle("에스프레소", Color(0xFFeef2f7), listOf(Color(0xFF583b23), Color(0xFF563425), Color(0xFF574122), Color(0xFF5a352e), Color(0xFF534622), Color(0xFF583232), Color(0xFF593e24), Color(0xFF543422), Color(0xFF564322), Color(0xFF5a362d))),
    GridStyle("딥포레스트", Color(0xFFeef2f7), listOf(Color(0xFF214d2c), Color(0xFF2c461b), Color(0xFF10523b), Color(0xFF3b4511), Color(0xFF035349), Color(0xFF454004), Color(0xFF1d5033), Color(0xFF26461f), Color(0xFF085340), Color(0xFF384716))),
    GridStyle("오로라", Color(0xFFeef2f7), listOf(Color(0xFF065541), Color(0xFF004d51), Color(0xFF224d77), Color(0xFF453c6f), Color(0xFF663a62), Color(0xFF1b502a), Color(0xFF045365), Color(0xFF313e6f), Color(0xFF5a3e6e), Color(0xFF01524b))),
    GridStyle("차콜", Color(0xFFeef2f7), listOf(Color(0xFF373e45), Color(0xFF403634), Color(0xFF3b433c), Color(0xFF3f383f), Color(0xFF394445), Color(0xFF3d3831), Color(0xFF3e3f47), Color(0xFF3f3536), Color(0xFF40423a), Color(0xFF343d42)))
)
private val weekdays = listOf("", "월", "화", "수", "목", "금", "토", "일")

private const val imagePath = "M4 5h16v14H4zM4 16l4.5-4.5 4 4 3-3L20 16M9 9.5v.01"
private const val peoplePath = "M9 11a3.2 3.2 0 1 0 0-6.4A3.2 3.2 0 0 0 9 11zM3 19a6 6 0 0 1 12 0M16 5.2a3.2 3.2 0 0 1 0 5.6M18 14a6 6 0 0 1 3 5"
private const val palettePath = "M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 1.8-1 1.3-2-.5-1 0-2.2 1.3-2.2H17a3.5 3.5 0 0 0 3.5-3.5C20.5 7 16.8 3.5 12 3.5zM7.5 11v.01M10 7.5v.01M14 7.5v.01"
private const val plusPath = "M12 5v14M5 12h14"
private val cellShape = RoundedCornerShape(10.dp)

private data class GridCell(val hour: Int, val span: Int, val blocks: List<Block>) {
    val title = blocks.joinToString(" · ") { it.subject }
    val rooms = blocks.map { it.room }.filter { it.isNotBlank() }.distinct().joinToString(" · ")
}

// Both display and PNG use every occupied day and the same hour spans, independent of scroll.
private class WeekLayout(week: List<Block>, val style: GridStyle) {
    val first = (week.minOfOrNull { it.startMin } ?: 0) / 60
    val end = ((week.maxOfOrNull { it.endMin } ?: 0) + 59) / 60
    val days = (1..7).filter { day -> day <= 5 || week.any { it.day == day } }
    private val colors = week.map { it.subject }.distinct().mapIndexed { i, name ->
        name to style.colors[i % style.colors.size]
    }.toMap()
    fun color(cell: GridCell) = colors.getValue(cell.blocks.first().subject)
    val columns = days.associateWith { day ->
        val rows = week.filter { it.day == day }.sortedBy { it.startMin }
        buildList {
            var index = 0
            var hour = first
            while (hour < end) {
                val start = index
                var untilHour = hour + 1
                while (index < rows.size && rows[index].startMin < untilHour * 60) {
                    untilHour = maxOf(untilHour, (rows[index].endMin + 59) / 60)
                    index++
                }
                add(GridCell(hour, untilHour - hour, rows.subList(start, index)))
                hour = untilHour
            }
        }
    }
}

@Composable
fun WeeklyGrid(
    plan: Today,
    friends: (() -> Unit)? = null,
    addClass: (() -> Unit)? = null,
    onPickerStart: () -> Unit = {},
    onPickerEnd: () -> Unit = {}
) {
    val week = plan.week.orEmpty()
    val showRooms = rememberRoomVisibility()
    val context = LocalContext.current
    val prefs = remember(context) { context.getSharedPreferences("display", 0) }
    var choice by remember { mutableStateOf(prefs.getString("palette", "기본")) }
    var expanded by remember { mutableStateOf(false) }
    val style = gridStyles.firstOrNull { it.name == choice } ?: gridStyles.first()
    val layout = remember(week, style) { WeekLayout(week, style) }
    val dark = MaterialTheme.colorScheme.surface.luminance() < 0.5f
    val line = if (dark) Color(0xFF242C38) else Color(0xFFE4E8EE)
    val export = rememberExport(layout, plan.tableLabel, showRooms, onPickerStart, onPickerEnd)
    Column(Modifier.fillMaxWidth()) {
        if (week.isEmpty()) Text("아직 시간표가 비어 있어요", style = MaterialTheme.typography.titleMedium,
            textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp))
        else ScheduleCells(layout, showRooms, dark, line)
        Spacer(Modifier.height(12.dp))
        HorizontalDivider(color = line)
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
            HomeTool("이미지 저장", imagePath, dark, export.takeIf { week.isNotEmpty() })
            HomeTool("친구", peoplePath, dark, friends)
            HomeTool("색상", palettePath, dark) { expanded = true }
            HomeTool("직접 추가", plusPath, dark, addClass.takeIf { plan.editor != null })
        }
    }
    if (expanded) PaletteSheet(style, showRooms, { expanded = false }) {
        choice = it.name
        prefs.edit().putString("palette", it.name).apply()
        expanded = false
    }
}

@Composable
private fun ScheduleCells(layout: WeekLayout, rooms: Boolean, dark: Boolean, line: Color) {
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val axis = 30.dp * scale
    val header = 26.dp * scale
    val height = 49.dp * scale
    val empty = if (dark) Color(0xFF0B0F16) else Color(0xFFF5F6F8)
    val secondary = if (dark) Color(0xFFA7B3C2) else Color(0xFF475569)
    BoxWithConstraints(Modifier.fillMaxWidth().semantics { isTraversalGroup = true }) {
        val width = maxOf(47.dp * scale, (maxWidth - axis) / layout.days.size)
        Row {
            Column(Modifier.width(axis)) {
                Spacer(Modifier.height(header))
                for (hour in layout.first until layout.end) {
                    Text(hour.toString().padStart(2, '0'),
                        Modifier.fillMaxWidth().height(height).padding(end = 3.dp).clearAndSetSemantics {},
                        fontSize = 13.sp, lineHeight = 14.sp, fontWeight = FontWeight.ExtraBold, textAlign = TextAlign.End)
                }
            }
            Row(Modifier.weight(1f).horizontalScroll(rememberScrollState())) {
                for (day in layout.days) {
                    val label = weekdays[day]
                    Column(Modifier.width(width)) {
                        Box(Modifier.fillMaxWidth().height(header).semantics { heading() }, contentAlignment = Alignment.Center) {
                            Text(label, color = secondary, fontSize = 12.5.sp, lineHeight = 16.sp, fontWeight = FontWeight.Bold)
                        }
                        for (cell in layout.columns.getValue(day)) {
                            val slot = Modifier.fillMaxWidth().height(height * cell.span).padding(1.5.dp)
                            if (cell.blocks.isEmpty()) {
                                Spacer(slot.background(empty, cellShape).border(1.dp, line, cellShape))
                            } else {
                                val description = cell.blocks.joinToString(". ") { block ->
                                    label + "요일 " + hm(block.startMin) + "부터 " + hm(block.endMin) + "까지 " +
                                        block.subject + if (rooms) " " + block.room else ""
                                }
                                Column(slot.background(layout.color(cell), cellShape)
                                    .clearAndSetSemantics { contentDescription = description }.padding(horizontal = 2.dp),
                                    verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                                    Text(cell.title, color = layout.style.ink, fontSize = 12.sp,
                                        lineHeight = 14.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center,
                                        maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    if (rooms && cell.rooms.isNotEmpty()) Text(cell.rooms,
                                        color = layout.style.ink.copy(alpha = 0.78f), fontSize = 10.sp,
                                        fontWeight = FontWeight.SemiBold, lineHeight = 12.sp,
                                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun RowScope.HomeTool(label: String, path: String, dark: Boolean, action: (() -> Unit)?) {
    val color = if (action == null) MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f)
        else if (dark) Color(0xFF7AA7E6) else Color(0xFF1E4D8C)
    val outline = remember(path) { PathParser().parsePathString(path).toPath() }
    Column(Modifier.weight(1f).fillMaxHeight().heightIn(min = 60.dp)
        .clickable(enabled = action != null, role = Role.Button) { action?.invoke() }
        .padding(horizontal = 3.dp, vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Canvas(Modifier.size(20.dp)) {
            scale(size.width / 24f, pivot = Offset.Zero) {
                drawPath(outline, color, style = Stroke(1.8f, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
        }
        Text(label, color = color, fontSize = 11.5.sp, lineHeight = 14.sp,
            fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PaletteSheet(style: GridStyle, rooms: Boolean, close: () -> Unit, choose: (GridStyle) -> Unit) {
    ModalBottomSheet(onDismissRequest = close) {
        LazyColumn(Modifier.fillMaxWidth().navigationBarsPadding()) {
            item {
                Text("시간표 색상", Modifier.padding(horizontal = 20.dp).semantics { heading() },
                    style = MaterialTheme.typography.titleMedium)
                RoomToggle(rooms)
            }
            items(gridStyles.size) { index ->
                val item = gridStyles[index]
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .selectable(selected = style == item, role = Role.RadioButton) { choose(item) }
                    .padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(item.name, Modifier.weight(1f))
                    item.colors.forEach { color -> Spacer(Modifier.size(13.dp, 22.dp).background(color)) }
                    RadioButton(selected = style == item, onClick = null, modifier = Modifier.padding(start = 12.dp))
                }
            }
        }
    }
}

private class LocalPng : ActivityResultContracts.CreateDocument("image/png") {
    override fun createIntent(context: android.content.Context, input: String) =
        super.createIntent(context, input).putExtra(android.content.Intent.EXTRA_LOCAL_ONLY, true)
}

private class ExportChoice(val grid: WeekLayout, val title: String, val rooms: Boolean)

@Composable
private fun rememberExport(
    layout: WeekLayout, title: String, rooms: Boolean, start: () -> Unit, end: () -> Unit
): (() -> Unit)? {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var confirm by remember(layout, title) { mutableStateOf(false) }
    var pending by remember { mutableStateOf<ExportChoice?>(null) }
    var writing by remember { mutableStateOf(false) }
    val finish by rememberUpdatedState(end)
    fun notify(text: String) = android.widget.Toast.makeText(context, text, android.widget.Toast.LENGTH_SHORT).show()
    val picker = rememberLauncherForActivityResult(remember { LocalPng() }) { destination ->
        val choice = pending
        pending = null
        finish()
        if (destination != null && choice != null && choice.grid === layout && choice.rooms == rooms) {
            writing = true
            scope.launch {
                try {
                    withContext(Dispatchers.IO) {
                        require(destination.scheme == "content")
                        val bitmap = choice.render()
                        try {
                            ensureActive()
                            requireNotNull(context.contentResolver.openOutputStream(destination, "wt")).use {
                                check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
                            }
                        } finally { bitmap.recycle() }
                    }
                    notify("시간표 이미지를 저장했습니다.")
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { notify("저장하지 못했습니다. 저장 위치와 여유 공간을 확인해 주세요.") }
                finally { writing = false }
            }
        } else if (destination != null) notify("시간표가 변경되었습니다. 다시 저장해 주세요.")
    }
    DisposableEffect(Unit) { onDispose { if (pending != null) finish() } }
    if (confirm) AlertDialog(
        onDismissRequest = { confirm = false },
        title = { Text("이미지 저장") },
        text = {
            Text("시간표 이름과 전체 주간 수업 시간, 과목명" +
                (if (rooms) ", 강의실을 저장합니다. 강의실은 색상에서 숨길 수 있습니다." else "을 저장합니다. 강의실은 제외됩니다.") +
                " 저장한 PNG는 로그아웃 후에도 남습니다. 다른 사람이 볼 수 없는 위치를 선택하세요.",
                Modifier.verticalScroll(rememberScrollState()))
        },
        confirmButton = {
            TextButton(onClick = {
                if (pending == null && !writing) {
                    confirm = false
                    pending = ExportChoice(layout, title, rooms)
                    try {
                        start()
                        picker.launch("시간표.png")
                    } catch (_: Exception) {
                        pending = null
                        finish()
                        notify("저장 위치를 선택할 수 없습니다.")
                    }
                }
            }) { Text("저장 위치 선택") }
        },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text("취소") } }
    )
    return if (pending != null || writing) null else ({ confirm = true })
}

// Same logical sizes as timetableImage.js, capped at 2x even for a seven-day, 24-hour grid.
private fun ExportChoice.render(): Bitmap {
    val width = 82 + grid.days.size * 126
    val height = 116 + (grid.end - grid.first) * 80
    require(width in 1..964 && height in 1..2036)
    val bitmap = Bitmap.createBitmap(width * 2, height * 2, Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(bitmap)
    canvas.scale(2f, 2f)
    canvas.drawColor(android.graphics.Color.WHITE)
    val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
    val ink = 0xff1f2937.toInt()
    fun label(text: String, x: Float, y: Float, size: Float, max: Int, color: Int = ink, lines: Int = 1) {
        val font = TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            textSize = size
            this.color = color
            typeface = android.graphics.Typeface.DEFAULT_BOLD
        }
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, font, max)
            .setAlignment(Layout.Alignment.ALIGN_CENTER).setMaxLines(lines)
            .setEllipsize(TextUtils.TruncateAt.END).setIncludePad(false).build()
        canvas.save()
        canvas.translate(x - max / 2f, y - layout.height / 2f)
        layout.draw(canvas)
        canvas.restore()
    }
    label(title, width / 2f, 40f, 22f, width - 36)
    for (hour in grid.first until grid.end) {
        label(hour.toString().padStart(2, '0'), 41f, 130f + (hour - grid.first) * 80, 15f, 44)
    }
    grid.days.forEachIndexed { index, day ->
        val left = 64f + index * 126
        label(weekdays[day], left + 63, 82f, 16f, 120)
        for (cell in grid.columns.getValue(day)) {
            val top = 98f + (cell.hour - grid.first) * 80
            val bottom = top + cell.span * 80
            val empty = cell.blocks.isEmpty()
            paint.color = if (empty) 0xfff5f6f8.toInt() else grid.color(cell).toArgb()
            canvas.drawRoundRect(left + 1.5f, top + 1.5f, left + 124.5f, bottom - 1.5f, 9f, 9f, paint)
            if (empty) continue
            val center = (top + bottom) / 2
            val meta = rooms && cell.rooms.isNotBlank()
            val text = grid.style.ink.toArgb()
            label(cell.title, left + 63, center - (if (meta) 10f else 0f), 18f, 116, text, 2)
            if (meta) label(cell.rooms, left + 63, center + 23f, 15f, 116, text)
        }
    }
    return bitmap
}
