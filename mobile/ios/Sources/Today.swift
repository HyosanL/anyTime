import Foundation

struct CourseKey: Decodable {
    let courseCode: String
    let year, term, sectionNo: Int
}

struct LibraryItem: Decodable {
    let id, title: String
    let detail: String?
    let selected: Bool?
    let attachments: Int?
    let course: CourseKey?
}

struct PageBudget {
    private var remaining = 3
    mutating func take() -> Bool {
        guard remaining > 0 else { return false }
        remaining -= 1
        return true
    }
}

struct LibraryPage: Decodable {
    let semester: String?
    let table: String?
    let items: [LibraryItem]
}

func validPublication(_ content: String, _ password: String) -> Bool {
    !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && content.utf16.count <= 3000 &&
        !password.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (8...16).contains(password.utf16.count)
}

struct Block: Decodable, Equatable {
    let day, startMin, endMin: Int
    let subject, room: String
}

struct DayCopy: Codable {
    struct Row: Codable {
        let start, end: Int
        let subject: String?
    }

    let saved: Date
    let rows: [Row]

    init?(_ plan: Today, now: Date, timesOnly: Bool) {
        let day = (seoulCalendar.component(.weekday, from: now) + 5) % 7 + 1
        guard plan.isToday, plan.editor?.day == day, plan.rows.allSatisfy({ $0.day == day }) else { return nil }
        saved = now
        rows = plan.rows.map { Row(start: $0.startMin, end: $0.endMin, subject: timesOnly ? nil : $0.subject) }
    }

    func at(_ now: Date) -> Today? {
        let clock = seoulCalendar
        guard saved <= now, clock.isDate(saved, inSameDayAs: now) else { return nil }
        let day = (clock.component(.weekday, from: now) + 5) % 7 + 1
        let minute = clock.component(.hour, from: now) * 60 + clock.component(.minute, from: now)
        return try? Today(access: .owner, day: day, minute: minute) {
            rows.map { Block(day: day, startMin: $0.start, endMin: $0.end, subject: $0.subject ?? "", room: "") }
        }
    }

    func nextDisplay(after now: Date) -> Date? {
        guard let plan = at(now) else { return nil }
        if plan.current != nil || plan.next != nil {
            return Date(timeIntervalSince1970: (floor(now.timeIntervalSince1970 / 60) + 1) * 60)
        }
        return seoulCalendar.startOfDay(for: saved).addingTimeInterval(86400)
    }

    func changes(after now: Date) -> [Date] {
        guard at(now) != nil else { return [] }
        let start = seoulCalendar.startOfDay(for: saved)
        return Set(rows.flatMap { [$0.start, $0.end] } + [1440]).sorted()
            .map { start.addingTimeInterval(Double($0 * 60)) }.filter { $0 > now }
    }
}

enum WidgetCopy {
    static let kind = "AnyTimeSchedule"
    static var url: URL? {
        #if os(iOS) && !DEBUG
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.app.rokafa.anytime")?
            .appendingPathComponent("Library/Caches/anytime-hours.json")
        #else
        return nil
        #endif
    }
}

enum Access { case owner, sharedPrimary, denied }
enum ScheduleError: Error { case invalid }

struct CustomClass: Decodable, Identifiable, Equatable {
    let id, version, title, room: String
    let startMin, endMin: Int
}

struct ClassDraft {
    let title, room, start, end: String

    func minutes(_ value: String) throws -> Int {
        guard value.range(of: "^(([01]?[0-9]|2[0-3]):[0-5][0-9]|24:00)$", options: .regularExpression) != nil else {
            throw ScheduleError.invalid
        }
        let parts = value.split(separator: ":")
        guard let hour = Int(parts[0]), let minute = Int(parts[1]) else { throw ScheduleError.invalid }
        return hour * 60 + minute
    }
}

struct EditableDay: Decodable {
    let table: String
    let day: Int
    let items: [CustomClass]

    func change(_ target: CustomClass?, draft: ClassDraft?) throws -> [String: Any] {
        guard draft != nil || target != nil else { throw ScheduleError.invalid }
        var result: [String: Any] = ["table": table, "day": day]
        if let target {
            guard items.contains(target) else { throw ScheduleError.invalid }
            result["id"] = target.id
            result["version"] = target.version
        }
        if let draft {
            let start = try draft.minutes(draft.start)
            let end = try draft.minutes(draft.end)
            let title = draft.title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard start < end, !title.isEmpty, draft.title.utf16.count <= 60, draft.room.utf16.count <= 60
            else { throw ScheduleError.invalid }
            result["operation"] = target == nil ? "add" : "update"
            result["title"] = title
            result["room"] = draft.room.trimmingCharacters(in: .whitespacesAndNewlines)
            result["startMin"] = start
            result["endMin"] = end
        } else { result["operation"] = "delete" }
        return result
    }
}

// Value scoped to one foreground member screen. Shared responses have no editor.
struct OwnerDays {
    private var days: [Int: Today] = [:]
    private var started = 0
    private var wallMinute = 0

    func remaining(_ now: Int) -> Int { max(0, min(60000, 60000 - (now - started))) }

    mutating func read(_ day: Int, now: Int, minute: Int) -> Today? {
        if now < started || remaining(now) == 0 || minute != wallMinute { days.removeAll() }
        if let hit = days[day] { return hit }
        guard let snapshot = days.values.first, let week = snapshot.week,
              let current = snapshot.weekDay, let source = snapshot.editor else { return nil }
        let selected = day == 0 ? current : day
        guard (1...7).contains(selected) else { return nil }
        let editor = EditableDay(table: source.table, day: selected, items: [])
        guard let result = try? Today(access: .owner, isToday: selected == current, sharing: snapshot.sharing,
                                      editor: editor, day: selected, minute: snapshot.minute, weekDay: current,
                                      tableLabel: snapshot.tableLabel, periodNumbers: snapshot.periodNumbers,
                                      read: { week }) else { return nil }
        days[selected] = result
        if result.isToday { days[0] = result }
        return result
    }

    mutating func put(_ plan: Today, now: Int, minute: Int) {
        guard let editor = plan.editor, plan.sharing != nil, (1...7).contains(editor.day) else {
            days.removeAll()
            return
        }
        _ = read(0, now: now, minute: minute)
        if let prior = days.values.first,
           prior.week != plan.week || prior.tableLabel != plan.tableLabel ||
           prior.editor?.table != editor.table || prior.sharing != plan.sharing || prior.minute != plan.minute {
            days.removeAll()
        }
        if days.isEmpty { started = now; wallMinute = minute }
        days[editor.day] = plan
        if plan.isToday { days[0] = plan }
    }
}

struct Today {
    let week: [Block]?
    let tableLabel: String
    let periodNumbers: [Int: Int]
    fileprivate let weekDay: Int?
    let rows: [Block]
    let minute: Int
    let isToday: Bool
    let sharing: Bool?
    let editor: EditableDay?
    var current: Block? { isToday ? rows.first { $0.startMin <= minute && minute < $0.endMin } : nil }
    var next: Block? { isToday ? rows.first { $0.startMin > minute } : nil }
    var gaps: [Range<Int>] {
        zip(rows, rows.dropFirst()).compactMap { a, b in
            a.endMin < b.startMin ? a.endMin..<b.startMin : nil
        }
    }

    init?(access: Access?, isToday: Bool = true, sharing: Bool? = nil, editor: EditableDay? = nil,
          day: Int, minute: Int, weekDay: Int? = nil, tableLabel: String = "내 시간표",
          periodNumbers: [Int: Int] = [:], read: () throws -> [Block]) throws {
        guard access == .owner || access == .sharedPrimary else { return nil }
        let entries = try read()
        let sorted = entries.filter { $0.day == day }.sorted { $0.startMin < $1.startMin }
        guard (1...7).contains(day), (0..<1440).contains(minute),
              sorted.allSatisfy({ 0 <= $0.startMin && $0.startMin < $0.endMin && $0.endMin <= 1440 }),
              zip(sorted, sorted.dropFirst()).allSatisfy({ $0.0.endMin <= $0.1.startMin })
        else { throw ScheduleError.invalid }
        self.editor = access == .owner && editor?.day == day ? editor : nil
        let ownerWeek = access == .owner && weekDay != nil && (1...7).contains(weekDay ?? 0)
        self.week = ownerWeek ? entries : nil
        self.weekDay = ownerWeek ? weekDay : nil
        self.tableLabel = access == .owner ? tableLabel : "공유 시간표"
        self.periodNumbers = ownerWeek ? periodNumbers : [:]
        self.sharing = access == .owner ? sharing : nil
        self.isToday = isToday
        self.rows = sorted
        self.minute = minute
    }
}

func hm(_ m: Int) -> String { String(format: "%02d:%02d", m / 60, m % 60) }

func cleanCode(_ code: String) -> String {
    code.replacingOccurrences(of: "-", with: "").replacingOccurrences(of: " ", with: "").uppercased()
}

func validInput(_ name: String, _ password: String, _ confirm: String, _ code: String, join: Bool) -> Bool {
    let username = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return username.range(of: "^[A-Za-z0-9_]{3,20}$", options: .regularExpression) != nil &&
        (8...128).contains(password.utf16.count) && password == confirm &&
        cleanCode(code).range(of: join ? "^[A-Z0-9]+$" : "^[A-F0-9]{32}$", options: .regularExpression) != nil
}

struct ClassReminder {
    let fire, start: Date
}

var seoulCalendar: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
    return calendar
}

extension Today {
    func containsStart(_ start: Date, now: Date) -> Bool {
        let calendar = seoulCalendar
        let day = (calendar.component(.weekday, from: now) + 5) % 7 + 1
        let midnight = calendar.startOfDay(for: now)
        return isToday && editor?.day == day &&
            rows.contains { midnight.addingTimeInterval(Double($0.startMin * 60)) == start }
    }

    func reminder(lead: Int, now: Date) -> ClassReminder? {
        guard [5, 10, 15].contains(lead), let next, next.startMin - lead > minute else { return nil }
        let start = seoulCalendar.startOfDay(for: now).addingTimeInterval(Double(next.startMin * 60))
        let fire = start.addingTimeInterval(Double(-lead * 60))
        guard fire > now, containsStart(start, now: now) else { return nil }
        return ClassReminder(fire: fire, start: start)
    }
}
