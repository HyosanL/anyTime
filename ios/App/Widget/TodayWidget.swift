import SwiftUI
import WidgetKit

// src/lib/native.js saveWidget 이 저장한 주간 블록에서 오늘 것만 그린다.
struct Block: Decodable { let day: Int; let startMin: Int; let subject: String; let room: String? }
struct Saved: Decodable { let updated: Double; let blocks: [Block] }

struct Today: TimelineEntry {
    let date: Date
    let lines: [String]
    let message: String?

    static func make(_ date: Date) -> Today {
        guard let text = UserDefaults(suiteName: "group.app.rokafa.anytime")?.string(forKey: "widget"),
              let saved = try? JSONDecoder().decode(Saved.self, from: Data(text.utf8))
        else { return Today(date: date, lines: [], message: "로그인하면 오늘 수업이 보여요") }
        if date.timeIntervalSince1970 - saved.updated / 1000 > 14 * 86_400 {
            return Today(date: date, lines: [], message: "앱을 열어 갱신하세요")
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        let day = (calendar.component(.weekday, from: date) + 5) % 7 + 1   // 1=월
        let lines = saved.blocks.filter { $0.day == day }.map { b in
            String(format: "%02d:%02d  ", b.startMin / 60, b.startMin % 60)
                + [b.subject, b.room ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
        }
        return Today(date: date, lines: lines, message: lines.isEmpty ? "오늘 수업이 없어요" : nil)
    }
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Today { Today(date: .now, lines: ["09:00  수업"], message: nil) }
    func getSnapshot(in context: Context, completion: @escaping (Today) -> Void) { completion(.make(.now)) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Today>) -> Void) {
        let now = Date()
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        let midnight = calendar.startOfDay(for: now).addingTimeInterval(86_400)
        completion(Timeline(entries: [.make(now)], policy: .after(midnight)))
    }
}

struct TodayView: View {
    let entry: Today
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("오늘 수업").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
            if let message = entry.message { Text(message).font(.subheadline) }
            ForEach(entry.lines.prefix(5), id: \.self) { Text($0).font(.subheadline.monospacedDigit()).lineLimit(1) }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .privacySensitive()
    }
}

@main
struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "AnyTimeSchedule", provider: Provider()) { entry in
            if #available(iOS 17.0, *) {
                TodayView(entry: entry).containerBackground(.fill.tertiary, for: .widget)
            } else {
                TodayView(entry: entry).padding()
            }
        }
        .configurationDisplayName("오늘 수업")
        .description("오늘 수업 시간과 강의실")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
