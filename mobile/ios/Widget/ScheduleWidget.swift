import SwiftUI
import WidgetKit

struct ScheduleEntry: TimelineEntry {
    let date: Date
    let headline: String
    let detail: String

    init(_ date: Date, copy: DayCopy?) {
        self.date = date
        guard let plan = copy?.at(date) else {
            headline = "오늘 시간표"
            detail = "앱에서 위젯 시간 표시를 눌러 주세요."
            return
        }
        if let current = plan.current { headline = "수업 중 · " + hm(current.endMin) + " 종료" }
        else if plan.rows.isEmpty { headline = "수업 없음" }
        else { headline = plan.next == nil ? "수업 종료" : "빈 시간" }
        detail = plan.next.map { "다음 " + hm($0.startMin) } ?? "남은 수업 없음"
    }
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> ScheduleEntry { ScheduleEntry(Date(), copy: nil) }
    func getSnapshot(in context: Context, completion: @escaping (ScheduleEntry) -> Void) {
        completion(placeholder(in: context))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<ScheduleEntry>) -> Void) {
        let now = Date()
        let copy: DayCopy? = WidgetCopy.url.flatMap { url in
            guard let data = try? Data(contentsOf: url) else { return nil }
            return try? JSONDecoder().decode(DayCopy.self, from: data)
        }
        let dates = [now] + (copy?.changes(after: now) ?? [])
        completion(Timeline(entries: dates.map { ScheduleEntry($0, copy: copy) }, policy: .never))
    }
}

struct WidgetContent: View {
    let entry: ScheduleEntry
    private let navy = Color(red: 0.10, green: 0.20, blue: 0.32)
    private var content: some View {
        let parts = seoulCalendar.dateComponents([.month, .day, .hour, .minute], from: entry.date)
        let clock = hm((parts.hour ?? 0) * 60 + (parts.minute ?? 0))
        return VStack(alignment: .leading, spacing: 6) {
            Text("애타 · 서울 \(parts.month ?? 0)/\(parts.day ?? 0) \(clock) 기준").font(.caption).foregroundColor(.cyan)
            Text(entry.headline).font(.headline).privacySensitive()
            Text(entry.detail).font(.subheadline).privacySensitive()
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .foregroundColor(.white).accessibilityElement(children: .combine)
    }
    var body: some View {
        if #available(iOS 17, *) { content.containerBackground(for: .widget) { navy } }
        else { content.padding().background(navy) }
    }
}

@main
struct ScheduleWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetCopy.kind, provider: Provider()) { entry in
            WidgetContent(entry: entry)
        }
        .configurationDisplayName("애타 · 오늘 시간표")
        .description("과목명과 강의실 없이 현재·다음 수업 시각을 표시합니다.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
