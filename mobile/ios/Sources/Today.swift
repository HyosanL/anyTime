import Foundation

struct Block: Decodable, Equatable {
    let day, startMin, endMin: Int
    let subject, room: String
}

enum Access { case owner, sharedPrimary, denied }
enum ScheduleError: Error { case invalid }

struct Today {
    let rows: [Block]
    let minute: Int
    let isToday: Bool
    let sharing: Bool?
    var current: Block? { isToday ? rows.first { $0.startMin <= minute && minute < $0.endMin } : nil }
    var next: Block? { isToday ? rows.first { $0.startMin > minute } : nil }
    var gaps: [Range<Int>] {
        zip(rows, rows.dropFirst()).compactMap { a, b in
            a.endMin < b.startMin ? a.endMin..<b.startMin : nil
        }
    }

    init?(access: Access?, isToday: Bool = true, sharing: Bool? = nil, day: Int, minute: Int, read: () throws -> [Block]) throws {
        guard access == .owner || access == .sharedPrimary else { return nil }
        let sorted = try read().filter { $0.day == day }.sorted { $0.startMin < $1.startMin }
        guard (1...7).contains(day), (0..<1440).contains(minute),
              sorted.allSatisfy({ 0 <= $0.startMin && $0.startMin < $0.endMin && $0.endMin <= 1440 }),
              zip(sorted, sorted.dropFirst()).allSatisfy({ $0.0.endMin <= $0.1.startMin })
        else { throw ScheduleError.invalid }
        self.sharing = access == .owner ? sharing : nil
        self.isToday = isToday
        self.rows = sorted
        self.minute = minute
    }
}

func hm(_ m: Int) -> String { String(format: "%02d:%02d", m / 60, m % 60) }
