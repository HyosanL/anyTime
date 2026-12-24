import Foundation
import SwiftUI
import WidgetKit

// 확정 시간표를 기기 안에서만 계산한다. 월요일은 1, 종료 시각은 포함하지 않는다.
// 날짜 구분은 항상 한국 시간(Asia/Seoul) 기준이다.
struct Block: Decodable {
    let date: String?
    let day: Int
    let startMin: Int
    let endMin: Int
    let subject: String
    let room: String?
    let color: String?
    let fg: String?

    // 앱 시간표 테마색. 저장본에 없으면 과목명으로 정한다.
    var fill: Color {
        if let picked = Color(hex: color) { return picked }
        let hue = subject.unicodeScalars.reduce(0) { ($0 * 31 + Int($1.value)) % 360 }
        return Color(hue: Double(hue) / 360, saturation: 0.32, brightness: 0.97)
    }
    var ink: Color { Color(hex: fg) ?? Color.black.opacity(0.85) }

    static func clock(_ minutes: Int) -> String {
        String(format: "%02d:%02d", minutes / 60, minutes % 60)
    }
    var start: String { Self.clock(startMin) }
    var end: String { Self.clock(endMin) }
    var badge: String { date == nil ? "" : "시험 " }
    var monthDay: String { String((date ?? "").suffix(5)).replacingOccurrences(of: "-", with: "/") }
    var detail: String { [subject, room ?? ""].filter { !$0.isEmpty }.joined(separator: " · ") }
    // 주간 격자의 열(월=1…일=7). 시험은 날짜에서, 정규 수업은 요일에서 얻는다.
    var weekday: Int { date.flatMap(Today.parse).map(Today.weekday) ?? day }
}

extension Color {
    init?(hex: String?) {
        guard let hex, hex.count == 7, hex.hasPrefix("#"), let value = Int(hex.dropFirst(), radix: 16) else { return nil }
        self.init(red: Double(value >> 16) / 255, green: Double((value >> 8) & 255) / 255, blue: Double(value & 255) / 255)
    }
}

// 배열 안의 잘못된 항목 하나가 전체 저장본을 버리게 하지 않는다.
struct Lossy<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: Decoder) throws { value = try? T(from: decoder) }
}

struct Saved: Decodable {
    let updated: Double
    let blocks: [Block]
    let mode: String?   // 'classes' | 'exams' | 그 밖(자동)
    let v: Int?
    let pick: Pick?
    // 방해금지 기간: 실시간 현황을 띄우지 않는다.
    struct Pause: Decodable { let from: String; let to: String }
    let pause: Pause?
    func isPaused(on date: Date) -> Bool {
        let day = Today.key(date)
        return pause.map { $0.from <= day && day <= $0.to } ?? false
    }
    // 홈에서 고른 값은 고를 때의 자동 판정이 그대로인 동안, until 날짜까지만 따른다.
    struct Pick: Decodable { let exams: Bool; let auto: Bool; let until: String }
    // 자동 보기: 첫 시험 전의 마지막 수업이 끝나면 시험표. v 없는 예전 저장본의 'classes' 는 기본값이었다.
    func isExams(on date: Date) -> Bool {
        if mode == "exams" { return true }
        if mode == "classes" && v == 2 { return false }
        let auto = autoExams(on: date)
        guard let pick, pick.auto == auto, Today.key(date) <= pick.until else { return auto }
        return pick.exams
    }
    private func autoExams(on date: Date) -> Bool {
        let calendar = Today.seoul
        let today = Today.key(date)
        let minute = calendar.component(.hour, from: date) * 60 + calendar.component(.minute, from: date)
        let shifted = { (days: Int) in calendar.date(byAdding: .day, value: days, to: date)! }
        let valid = blocks.filter { $0.startMin >= 0 && $0.startMin < $0.endMin && $0.endMin <= 1440 }
        let examList = valid.filter { $0.date.flatMap(Today.parse) != nil }
        let over = { (b: Block) in b.date! < today || (b.date! == today && b.endMin <= minute) }
        guard let first = examList.filter({ !over($0) }).min(by: { ($0.date!, $0.startMin) < ($1.date!, $1.startMin) }),
              first.date! <= Today.key(shifted(7)) else { return false }
        // 시험 기간에는 시험 사이에도 유지한다.
        if examList.contains(where: { over($0) && $0.date! >= Today.key(shifted(-4)) }) { return true }
        for offset in 0...7 {
            let then = shifted(offset)
            let thenKey = Today.key(then)
            if thenKey > first.date! { break }
            let left = valid.contains { block in
                block.date == nil && block.day == Today.weekday(then)
                    && !(offset == 0 && block.endMin <= minute)
                    && !(thenKey == first.date! && block.endMin > first.startMin)
            }
            if left { return false }
        }
        return true
    }
    var expires: Date { Date(timeIntervalSince1970: updated / 1000 + 14 * 86400) }

    enum CodingKeys: String, CodingKey { case updated, blocks, mode, v, pick, pause }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        updated = try c.decode(Double.self, forKey: .updated)
        blocks = try c.decode([Lossy<Block>].self, forKey: .blocks).compactMap(\.value)
        mode = try? c.decodeIfPresent(String.self, forKey: .mode)
        v = try? c.decodeIfPresent(Int.self, forKey: .v)
        pick = try? c.decodeIfPresent(Pick.self, forKey: .pick)
        pause = try? c.decodeIfPresent(Pause.self, forKey: .pause)
    }
    static func load() -> Saved? {
        guard let text = UserDefaults(suiteName: "group.app.rokafa.anytime")?.string(forKey: "widget")
        else { return nil }
        return try? JSONDecoder().decode(Saved.self, from: Data(text.utf8))
    }
}

struct Today: TimelineEntry {
    let date: Date
    let remaining: [Block]
    let ongoing: Int
    let status: String
    var nextExam: Block? = nil
    // 오늘 남은 일정이 없을 때 작은 위젯이 대신 보여 주는 다음 수업일(시험일).
    var ahead: [Block] = []
    // 주간 격자(systemLarge). weekStart 가 nil 이면 저장본이 없거나 만료된 상태다.
    var exams = false
    var weekStart: Date? = nil
    var weekBlocks: [Block] = []
    var todayColumn: Int? = nil
    var lastDay = 5
    var gridStart = 9
    var gridEnd = 15

    static var seoul: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        calendar.firstWeekday = 2
        return calendar
    }
    static func key(_ date: Date) -> String {
        let calendar = seoul
        return String(format: "%04d-%02d-%02d", calendar.component(.year, from: date),
                      calendar.component(.month, from: date), calendar.component(.day, from: date))
    }
    // 'yyyy-MM-dd' 형태이고 실제로 있는 날짜만 받는다(2026-02-30 같은 값은 버린다).
    static func parse(_ text: String) -> Date? {
        let parts = text.split(separator: "-", omittingEmptySubsequences: false).compactMap { Int($0) }
        guard parts.count == 3, text.count == 10, (2000...2100).contains(parts[0]) else { return nil }
        let calendar = seoul
        guard let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])),
              key(date) == text else { return nil }
        return date
    }
    static func weekday(_ date: Date) -> Int { (seoul.component(.weekday, from: date) + 5) % 7 + 1 }
    static func monday(of date: Date) -> Date {
        let calendar = seoul
        return calendar.date(byAdding: .day, value: -(weekday(date) - 1), to: calendar.startOfDay(for: date))!
    }
    static func monthDay(_ date: Date) -> String {
        let calendar = seoul
        return "\(calendar.component(.month, from: date))/\(calendar.component(.day, from: date))"
    }

    static func make(_ date: Date, _ saved: Saved?) -> Today {
        guard let saved else {
            return Today(date: date, remaining: [], ongoing: 0, status: "앱에서 시간표를 확인하세요")
        }
        guard saved.updated > 0, saved.updated <= date.timeIntervalSince1970 * 1000, date < saved.expires else {
            return Today(date: date, remaining: [], ongoing: 0, status: "앱을 열어 갱신하세요")
        }
        let calendar = seoul
        let exams = saved.isExams(on: date)
        let day = weekday(date)
        let minute = calendar.component(.hour, from: date) * 60 + calendar.component(.minute, from: date)
        let todayKey = key(date)
        let valid = saved.blocks.filter { $0.startMin >= 0 && $0.startMin < $0.endMin && $0.endMin <= 1440 }
        // 일반 모드는 날짜 없는 주간 정규 수업만, 시험 모드는 실제 날짜가 있는 시험만 쓴다.
        let source = exams
            ? valid.filter { block in block.date.flatMap(parse) != nil }
            : valid.filter { $0.date == nil && (1...7).contains($0.day) }
        let today = source.filter { exams ? $0.date == todayKey : $0.day == day }
        let upcoming = today.filter { $0.endMin > minute }.sorted { lhs, rhs in
            if (lhs.startMin <= minute) != (rhs.startMin <= minute) { return lhs.startMin <= minute }
            return lhs.startMin < rhs.startMin
        }
        let next = exams ? source.filter { ($0.date ?? "") > todayKey }.min { lhs, rhs in
            lhs.date == rhs.date ? lhs.startMin < rhs.startMin : (lhs.date ?? "") < (rhs.date ?? "")
        } : nil
        let count = upcoming.prefix { $0.startMin <= minute }.count
        let noun = exams ? "시험" : "수업"
        let label: String
        if count > 1 { label = "\(noun) \(count)개 진행 중" }
        else if count == 1 { label = "\(noun) 중" }
        else if !upcoming.isEmpty { label = exams ? "오늘 시험" : "다음 수업" }
        else { label = today.isEmpty ? "오늘 \(noun)이 없어요" : "오늘 \(noun)을 마쳤어요" }

        // 보여 줄 주: 일반 모드는 이번 주. 시험 모드는 이번 주에 오늘 이후 시험이 없으면 다음 시험이 속한 주.
        var start = monday(of: date)
        if exams {
            let endKey = key(calendar.date(byAdding: .day, value: 6, to: start)!)
            let later = source.filter { ($0.date ?? "") >= todayKey }
            if !later.contains(where: { ($0.date ?? "") <= endKey }),
               let first = later.min(by: { ($0.date ?? "") < ($1.date ?? "") }),
               let when = first.date.flatMap(parse) {
                start = monday(of: when)
            }
        }
        let startKey = key(start)
        let endKey = key(calendar.date(byAdding: .day, value: 6, to: start)!)
        let week = exams ? source.filter { ($0.date ?? "") >= startKey && ($0.date ?? "") <= endKey } : source
        let inWeek = todayKey >= startKey && todayKey <= endKey

        var ahead: [Block] = []
        var aheadLabel: String?
        if upcoming.isEmpty {
            for offset in 1...(exams ? 14 : 7) where ahead.isEmpty {
                let then = calendar.date(byAdding: .day, value: offset, to: date)!
                let thenKey = key(then), thenDay = weekday(then)
                ahead = source.filter { exams ? $0.date == thenKey : $0.day == thenDay }
                    .sorted { $0.startMin < $1.startMin }
                if !ahead.isEmpty {
                    let when = offset == 1 ? "내일" : exams ? monthDay(then) : dayNames[thenDay - 1] + "요일"
                    aheadLabel = "\(when) \(noun)"
                }
            }
        }

        var entry = Today(date: date, remaining: upcoming, ongoing: count, status: aheadLabel ?? label, nextExam: next)
        entry.ahead = ahead
        entry.exams = exams
        entry.weekStart = start
        entry.weekBlocks = week
        entry.todayColumn = inWeek ? day : nil
        entry.lastDay = max(5, week.map(\.weekday).filter { (1...7).contains($0) }.max() ?? 5)
        if let low = week.map(\.startMin).min(), let high = week.map(\.endMin).max() {
            var from = low / 60
            var to = min(24, (high + 59) / 60)
            if to - from < 6 { to = min(24, from + 6); from = max(0, to - 6) }
            entry.gridStart = from
            entry.gridEnd = to
        }
        return entry
    }

    var weekTitle: String {
        guard let weekStart else { return exams ? "시험" : "이번 주 수업" }
        guard exams else { return "이번 주 수업" }
        let end = Self.seoul.date(byAdding: .day, value: Int(lastDay) - 1, to: weekStart)!
        return "시험 \(Self.monthDay(weekStart))–\(Self.monthDay(end))"
    }
}

let dayNames = ["월", "화", "수", "목", "금", "토", "일"]
