import Foundation
import SwiftUI
import WidgetKit

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Today {
        Today(date: .now, remaining: [], ongoing: 0, status: "오늘 수업")
    }
    func getSnapshot(in context: Context, completion: @escaping (Today) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : .make(.now, Saved.load()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Today>) -> Void) {
        let now = Date()
        let saved = Saved.load()
        let first = Today.make(now, saved)
        guard let saved, saved.updated > 0, saved.updated <= now.timeIntervalSince1970 * 1000,
              now < saved.expires else {
            completion(Timeline(entries: [first], policy: .never))
            return
        }
        let start = Today.seoul.startOfDay(for: now)
        let boundary = min(start.addingTimeInterval(86400), saved.expires)
        var dates: Set<Date> = [boundary]
        for block in first.remaining {
            for minute in [block.startMin, block.endMin] {
                let change = start.addingTimeInterval(Double(minute * 60))
                if now < change && change < boundary { dates.insert(change) }
            }
        }
        let entries = [first] + dates.sorted().map { Today.make($0, saved) }
        completion(Timeline(entries: entries, policy: .after(boundary)))
    }
}

// 같은 요일·겹치는 시간의 일정은 칸을 나누어 나란히 놓는다.
private func lanes(_ blocks: [Block]) -> [(block: Block, lane: Int, count: Int)] {
    var result: [(block: Block, lane: Int, count: Int)] = []
    var cluster: [(block: Block, lane: Int)] = []
    var laneEnds: [Int] = []
    var clusterEnd = 0
    func flush() {
        result += cluster.map { ($0.block, $0.lane, max(1, laneEnds.count)) }
        cluster = []
        laneEnds = []
    }
    for block in blocks.sorted(by: { ($0.startMin, $0.endMin) < ($1.startMin, $1.endMin) }) {
        if !cluster.isEmpty && block.startMin >= clusterEnd { flush() }
        let lane = laneEnds.firstIndex { $0 <= block.startMin } ?? laneEnds.count
        if lane == laneEnds.count { laneEnds.append(block.endMin) } else { laneEnds[lane] = block.endMin }
        clusterEnd = cluster.isEmpty ? block.endMin : max(clusterEnd, block.endMin)
        cluster.append((block, lane))
    }
    flush()
    return result
}


// 월~금(주말 일정이 있으면 토·일까지) 열과 시각축을 가진 일주일 전체 격자.
struct WeekGrid: View {
    let entry: Today
    // 색조·투명 홈 화면에서는 색이 빠지고 불투명도만 남는다 — 칸을 옅게 칠해야 글자가 보인다.
    @Environment(\.widgetRenderingMode) private var rendering

    var body: some View {
        GeometryReader { proxy in
            let axis: CGFloat = 24
            let head: CGFloat = 31
            let days = Array(1...entry.lastDay)
            let colW = max(1, (proxy.size.width - axis) / CGFloat(days.count))
            let hours = max(1, entry.gridEnd - entry.gridStart)
            let hourH = max(1, (proxy.size.height - head) / CGFloat(hours))
            let step = hourH >= 14 ? 1 : 2
            ZStack(alignment: .topLeading) {
                if let today = entry.todayColumn, let index = days.firstIndex(of: today) {
                    RoundedRectangle(cornerRadius: 4).fill(Color.accentColor.opacity(0.12))
                        .frame(width: colW, height: proxy.size.height)
                        .offset(x: axis + CGFloat(index) * colW)
                        .accessibilityHidden(true)
                }
                ForEach(0...hours, id: \.self) { row in
                    let y = head + CGFloat(row) * hourH
                    Rectangle().fill(Color.secondary.opacity(0.25))
                        .frame(width: proxy.size.width - axis, height: 0.5)
                        .offset(x: axis, y: y).accessibilityHidden(true)
                    if row < hours && row % step == 0 {
                        Text("\(entry.gridStart + row)").font(.system(size: 11).monospacedDigit())
                            .foregroundStyle(.secondary)
                            .frame(width: axis - 4, alignment: .trailing)
                            .offset(y: y - 6).accessibilityHidden(true)
                    }
                }
                ForEach(Array(days.enumerated()), id: \.offset) { index, day in
                    let isToday = entry.todayColumn == day
                    VStack(spacing: 0) {
                        Text(dayNames[day - 1]).font(.caption2.weight(isToday ? .bold : .semibold))
                        if let start = entry.weekStart,
                           let date = Today.seoul.date(byAdding: .day, value: day - 1, to: start) {
                            Text("\(Today.seoul.component(.day, from: date))")
                                .font(.system(size: 11).monospacedDigit()).foregroundStyle(.secondary)
                        }
                    }
                    .frame(width: colW, height: head)
                    .offset(x: axis + CGFloat(index) * colW)
                    .accessibilityHidden(true)
                }
                ForEach(Array(days.enumerated()), id: \.offset) { index, day in
                    let items = lanes(entry.weekBlocks.filter { $0.weekday == day })
                    ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                        let laneW = colW / CGFloat(item.count)
                        let height = max(6, CGFloat(item.block.endMin - item.block.startMin) / 60 * hourH - 1)
                        let top = head + (CGFloat(item.block.startMin) - CGFloat(entry.gridStart * 60)) / 60 * hourH + 0.5
                        // 강의실을 먼저 확보한다(길면 두 줄). 남는 줄이 과목명.
                        let rows = max(1, Int((height - 2) / 13))
                        let room = item.block.room ?? ""
                        let roomRows = room.isEmpty ? 0 : min(2, rows - 1)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(item.block.subject).font(.system(size: 11, weight: .bold))
                                .lineLimit(max(1, min(3, rows - roomRows)))
                            if roomRows > 0 {
                                Text(room).font(.system(size: 11)).lineLimit(roomRows)
                            }
                        }
                        .minimumScaleFactor(0.7)
                        .foregroundStyle(rendering == .fullColor ? item.block.ink : Color.primary)
                        .padding(1.5)
                        .frame(width: max(1, laneW - 1.5), height: height, alignment: .topLeading)
                        .background(rendering == .fullColor ? item.block.fill : Color.primary.opacity(0.18),
                                    in: RoundedRectangle(cornerRadius: 3))
                        .clipped()
                        .offset(x: axis + CGFloat(index) * colW + laneW * CGFloat(item.lane) + 0.75, y: top)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("\(dayNames[day - 1])요일 \(item.block.start)부터 \(item.block.end)까지 \(item.block.badge)\(item.block.detail)")
                    }
                }
                if entry.weekBlocks.isEmpty {
                    Text(entry.exams ? "표시할 시험이 없어요" : "표시할 수업이 없어요")
                        .font(.caption).foregroundStyle(.secondary)
                        .frame(width: proxy.size.width - axis, height: proxy.size.height - head)
                        .offset(x: axis, y: head)
                }
            }
        }
    }
}

struct TodayView: View {
    let entry: Today
    @Environment(\.widgetFamily) private var family
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.widgetRenderingMode) private var rendering

    // 잠금 화면에는 시간만 표시한다. 강의명·강의실은 뷰 트리에도 넣지 않는다.
    @ViewBuilder private var accessory: some View {
        if let first = entry.remaining.first {
            let time = entry.ongoing > 0 ? first.end : first.start
            let action = entry.ongoing > 0 ? "종료" : "시작"
            if family == .accessoryInline {
                Text("\(entry.status) · \(time) \(action)")
            } else if family == .accessoryCircular {
                VStack(spacing: 0) {
                    Text(first.date == nil ? action : "시험 " + action).font(.caption)
                    Text(time).font(.caption.weight(.bold).monospacedDigit()).minimumScaleFactor(0.75)
                }.lineLimit(1)
            } else {
                VStack(alignment: .leading) {
                    Text(entry.status).font(.caption)
                    Text("\(first.start)–\(first.end)").font(.headline.monospacedDigit())
                }.lineLimit(1).minimumScaleFactor(0.8)
            }
        } else if let exam = entry.nextExam {
            if family == .accessoryCircular {
                VStack(spacing: 0) {
                    Text("시험")
                    Text(exam.monthDay).monospacedDigit()
                }.font(.caption).lineLimit(1)
            } else {
                Text("다음 시험 \(exam.monthDay) · \(exam.start)").font(.caption.monospacedDigit())
            }
        } else if family == .accessoryCircular {
            Image(systemName: "calendar").accessibilityLabel(entry.status)
        } else {
            Text([entry.status, entry.ahead.first?.start].compactMap { $0 }.joined(separator: " "))
                .font(.caption).lineLimit(1)
        }
    }

    // 작은 위젯: 오늘 남은 일정, 끝났으면 다음 수업일.
    private var home: some View {
        let list = entry.remaining.isEmpty ? entry.ahead : entry.remaining
        let limit = typeSize.isAccessibilitySize ? 1 : 2
        return VStack(alignment: .leading, spacing: 5) {
            Text(entry.status).font(.caption.weight(.semibold)).lineLimit(1)
            ForEach(Array(list.prefix(limit).enumerated()), id: \.offset) { index, block in
                VStack(alignment: .leading, spacing: 1) {
                    Text(block.badge + block.subject).font(.subheadline.weight(.bold)).lineLimit(1)
                    Text([index == 0 && entry.ongoing > 0 ? block.end + "까지" : block.start, block.room ?? ""]
                            .filter { !$0.isEmpty }.joined(separator: " "))
                        .font(.caption.monospacedDigit()).lineLimit(1).minimumScaleFactor(0.8)
                }
                .padding(.horizontal, 7).padding(.vertical, 4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .foregroundStyle(rendering == .fullColor ? block.ink : Color.primary)
                .background(rendering == .fullColor ? block.fill : Color.primary.opacity(0.18),
                            in: RoundedRectangle(cornerRadius: 8))
            }
            if list.isEmpty {
                Label(entry.exams ? "시험" : "수업", systemImage: "calendar").font(.caption).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    // 큰 위젯: 오늘·남은 수업 목록이 아니라 지난 일정까지 담은 주간 전체.
    private var week: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(entry.weekTitle).font(.caption.weight(.semibold))
                Spacer(minLength: 4)
                Text(entry.status).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            }
            WeekGrid(entry: entry)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    @ViewBuilder private var content: some View {
        if family == .systemLarge && entry.weekStart != nil { week } else { home }
    }

    var body: some View {
        Group {
            switch family {
            case .accessoryInline, .accessoryCircular, .accessoryRectangular: accessory
            default:
                if #available(iOS 17.0, *) { content.privacySensitive() }
                else { content.padding().privacySensitive() }
            }
        }
    }
}

@main
struct AnyTimeWidgets: WidgetBundle {
    var body: some Widget {
        TodayWidget()
        if #available(iOS 16.2, *) { ClassActivityWidget() }
    }
}

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AnyTimeSchedule", provider: Provider()) { entry in
            if #available(iOS 17.0, *) {
                TodayView(entry: entry).containerBackground(.fill.tertiary, for: .widget)
            } else {
                TodayView(entry: entry)
            }
        }
        .configurationDisplayName("애타 시간표")
        .description("작게는 오늘 수업(끝나면 다음 수업일), 크게는 이번 주 시간표. 잠금 화면에는 시각만 표시해요.")
        .supportedFamilies([.systemSmall, .systemLarge,
                            .accessoryInline, .accessoryCircular, .accessoryRectangular])
    }
}
