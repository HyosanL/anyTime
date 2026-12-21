#if !DEBUG
import Foundation

let weekdaysKR = ["월", "화", "수", "목", "금", "토", "일"]

struct CampusCatalog {
    struct Slot: Hashable {
        let day, period: Int
        var label: String { "\(weekdaysKR[day - 1]) \(period)교시" }
    }
    struct Period: Identifiable {
        let id, start, end: Int
        var time: String { String(format: "%02d:%02d", start / 60, start % 60) }
    }
    struct Lecture: Identifiable {
        let id, code, title, section, department, teacherID, teacher, schedule: String
    }
    struct Professor: Identifiable {
        let id, name, department: String
    }
    let semester: String
    let lectures: [Lecture]
    let professors: [Professor]
    let periods: [Period]
    let days: [Int]
    let rooms: [String]
    let occupied: [Slot: Set<String>]

    func available(_ selected: Set<Slot>) -> [String] {
        guard !selected.isEmpty else { return [] }
        var busy = Set<String>()
        for slot in selected { busy.formUnion(occupied[slot] ?? []) }
        return rooms.filter { !busy.contains($0) }
    }
}

enum CatalogIssue: Error { case incomplete, semester }

// One snapshot per authorized load. Never draw room availability from a partial page.
struct CampusReader {
    let project, token: String
    let post: ExistingReads.Send
    private var root: String { "projects/\(project)/databases/(default)/documents" }
    private typealias JSON = [String: Any]
    private typealias Fields = [String: Value]
    private struct Value: Decodable {
        let stringValue, integerValue: String?
        let mapValue: Map?
        let arrayValue: Items?
        struct Map: Decodable { let fields: Fields }
        struct Items: Decodable { let values: [Value]? }
        var text: String { (stringValue ?? integerValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        var number: Int? { Int(text) }
    }
    private struct Document: Decodable {
        let name: String
        let fields: Fields
        var id: String { String(name.split(separator: "/").last ?? "") }
    }
    private struct Row: Decodable {
        let readTime, missing: String?
        let document, found: Document?
        let skippedResults: Int?
    }

    private func request(_ operation: String, _ body: JSON) async throws -> [Row] {
        try Task.checkCancellation()
        let data = try await post("https://firestore.googleapis.com/v1/" + root + operation, body, token)
        try Task.checkCancellation()
        let rows = try JSONDecoder().decode([Row].self, from: data)
        guard !rows.isEmpty, rows.allSatisfy({ ($0.skippedResults ?? 0) == 0 }) else { throw CatalogIssue.incomplete }
        return rows
    }

    private func query(_ collection: String, _ mask: [String], _ cap: Int,
                       filter: JSON? = nil, at stamp: String? = nil) async throws -> ([Document], String) {
        var q: JSON = ["from": [["collectionId": collection]], "limit": cap + 1,
                       "select": ["fields": mask.map { ["fieldPath": $0] }]]
        if let filter { q["where"] = filter }
        var body: JSON = ["structuredQuery": q]
        if let stamp { body["readTime"] = stamp }
        let rows = try await request(":runQuery", body)
        let docs = rows.compactMap(\.document)
        guard let time = rows.last?.readTime, !time.isEmpty,
              docs.count <= cap, docs.count == rows.count || (docs.isEmpty && rows.count == 1),
              Set(docs.map(\.id)).count == docs.count,
              docs.allSatisfy({ !$0.id.isEmpty && $0.name == root + "/" + collection + "/" + $0.id })
        else { throw CatalogIssue.incomplete }
        return (docs, time)
    }

    private func courseNames(_ codes: Set<String>, at stamp: String) async throws -> [String: Fields] {
        let paths = codes.map { root + "/courses/" + $0 }
        var courses: [String: Fields] = [:]
        for start in stride(from: 0, to: paths.count, by: 100) {
            let batch = Array(paths[start..<min(paths.count, start + 100)])
            let rows = try await request(":batchGet", ["documents": batch, "readTime": stamp,
                                                        "mask": ["fieldPaths": ["name", "department"]]])
            var pending = Set(batch)
            for row in rows {
                guard let path = row.found?.name ?? row.missing, pending.remove(path) != nil else {
                    throw CatalogIssue.incomplete
                }
                if let doc = row.found { courses[doc.id] = doc.fields }
            }
            guard pending.isEmpty else { throw CatalogIssue.incomplete }
        }
        return courses
    }

    private func minute(_ raw: String?) throws -> Int {
        let parts = (raw ?? "").components(separatedBy: ":")
        guard parts.count >= 2, let h = Int(parts[0]), let m = Int(parts[1]),
              (0...23).contains(h), (0...59).contains(m) else { throw CatalogIssue.incomplete }
        return h * 60 + m
    }

    func load() async throws -> CampusCatalog {
        func equal(_ key: String, _ value: JSON) -> JSON {
            ["fieldFilter": ["field": ["fieldPath": key], "op": "EQUAL", "value": value] as JSON]
        }
        let (terms, stamp) = try await query("semesters", ["year", "term"], 2,
                                             filter: equal("isCurrent", ["booleanValue": true]))
        guard terms.count == 1, let year = terms[0].fields["year"]?.integerValue,
              let term = terms[0].fields["term"]?.integerValue else { throw CatalogIssue.semester }
        let filters = [equal("year", ["integerValue": year]), equal("term", ["integerValue": term])]
        let (sections, _) = try await query("sections", ["courseCode", "sectionNo", "professorCode", "sectionTimes"],
            1500, filter: ["compositeFilter": ["op": "AND", "filters": filters] as JSON], at: stamp)
        let (clock, _) = try await query("periods", ["startTime", "endTime"], 40, at: stamp)
        let periods = try clock.map { doc -> CampusCatalog.Period in
            let start = try minute(doc.fields["startTime"]?.text)
            let end = try minute(doc.fields["endTime"]?.text)
            guard let n = Int(doc.id), n >= 0, start < end else { throw CatalogIssue.incomplete }
            return .init(id: n, start: start, end: end)
        }.sorted { $0.id < $1.id }
        let numbers = Set(periods.map(\.id))
        guard !numbers.isEmpty, numbers.count == periods.count else { throw CatalogIssue.incomplete }
        let (staff, _) = try await query("professors", ["name", "department"], 1000, at: stamp)
        var names: [String: String] = [:]
        let professors = staff.map { doc -> CampusCatalog.Professor in
            let name = doc.fields["name"]?.text ?? doc.id
            names[doc.id] = name
            return .init(id: doc.id, name: name, department: doc.fields["department"]?.text ?? "")
        }.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        let codes = try sections.map { doc -> String in
            guard let code = doc.fields["courseCode"]?.text, !code.isEmpty, !code.contains("/"),
                  code != ".", code != ".." else { throw CatalogIssue.incomplete }
            return code
        }
        let courses = try await courseNames(Set(codes), at: stamp)
        var occupied: [CampusCatalog.Slot: Set<String>] = [:]
        var rooms = Set<String>(), days = Set(1...5)
        var lectures: [CampusCatalog.Lecture] = []
        for (doc, code) in zip(sections, codes) {
            let fields = doc.fields
            let teacher = fields["professorCode"]?.text ?? ""
            let times = fields["sectionTimes"]?.arrayValue
            if fields["sectionTimes"] != nil && times == nil { throw CatalogIssue.incomplete }
            var lines: [(Int, Int, String)] = []
            for item in times?.values ?? [] {
                guard let t = item.mapValue?.fields, let day = t["dayOfWeek"]?.number, (1...7).contains(day),
                      let first = t["startPeriod"]?.number, let last = t["endPeriod"]?.number,
                      numbers.contains(first), numbers.contains(last), first <= last, last - first < 40
                else { throw CatalogIssue.incomplete }
                days.insert(day)
                if let value = t["room"], value.mapValue != nil || value.arrayValue != nil {
                    throw CatalogIssue.incomplete
                }
                let room = t["room"]?.text ?? ""
                let range = first == last ? "\(first)" : "\(first)–\(last)"
                lines.append((day, first, "\(weekdaysKR[day - 1]) \(range)교시" + (room.isEmpty ? "" : " · " + room)))
                if !room.isEmpty {
                    rooms.insert(room)
                    for n in first...last {
                        occupied[.init(day: day, period: n), default: []].insert(room)
                    }
                }
            }
            lines.sort { ($0.0, $0.1) < ($1.0, $1.1) }
            lectures.append(.init(id: doc.id, code: code, title: courses[code]?["name"]?.text ?? code,
                section: fields["sectionNo"]?.text ?? "", department: courses[code]?["department"]?.text ?? "",
                teacherID: teacher, teacher: names[teacher] ?? teacher,
                schedule: lines.isEmpty ? "시간 미정" : lines.map { $0.2 }.joined(separator: "\n")))
        }
        lectures.sort { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        return CampusCatalog(semester: "\(year)년 \(term)학기", lectures: lectures, professors: professors,
            periods: periods, days: days.sorted(), rooms: rooms.sorted { $0.localizedStandardCompare($1) == .orderedAscending },
            occupied: occupied)
    }
}
#endif
