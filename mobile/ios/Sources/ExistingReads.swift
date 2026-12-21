#if !DEBUG
import Foundation

// One operation, one authenticated owner and one Firestore snapshot.
// Selected only by the internal build setting, never as a retry after denial.
final class ExistingReads {
    typealias Object = [String: Any]
    typealias Send = (String, Object, String?) async throws -> Data
    private let post: Send
    private let project, key, token, root: String
    private var stamp: String?
    private let invalid = MemberFailure.network

    init(_ project: String, _ key: String, _ token: String, _ post: @escaping Send) {
        self.project = project
        self.key = key
        self.token = token
        self.post = post
        root = "projects/\(project)/databases/(default)/documents"
    }

    private func id(_ raw: Any?) throws -> String {
        guard let value = raw as? String, !value.isEmpty, value.count <= 256,
              !value.contains("/"), value != ".", value != ".." else { throw invalid }
        return value
    }

    private func call(_ name: String, _ input: Object) async throws -> Object {
        let data = try await post("https://asia-northeast3-\(project).cloudfunctions.net/" + name, ["data": input], token)
        guard let response = try JSONSerialization.jsonObject(with: data) as? Object, response["error"] == nil
        else { throw MemberFailure.restricted }
        return response
    }

    func authorize() async throws -> String {
        let data = try await post("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + key,
                                  ["idToken": token], nil)
        let result = try JSONSerialization.jsonObject(with: data) as? Object
        guard let users = result?["users"] as? [Object], users.count == 1, users[0]["disabled"] as? Bool != true
        else { throw MemberFailure.session }
        let gate = try await call("searchSharedUsers", ["q": ""])
        guard (gate["result"] as? [Any])?.isEmpty == true else { throw MemberFailure.restricted }
        return try id(users[0]["localId"])
    }

    private func decode(_ value: Object) -> Any {
        if let s = value["stringValue"] as? String { return s }
        if let n = value["integerValue"] as? String, let number = Int(n) { return number }
        if let b = value["booleanValue"] as? Bool { return b }
        if let d = value["mapValue"] as? Object { return (d["fields"] as? [String: Object] ?? [:]).mapValues(decode) }
        if let a = value["arrayValue"] as? Object { return (a["values"] as? [Object] ?? []).map(decode) }
        return NSNull()
    }

    private func read(_ suffix: String, _ input: Object) async throws -> [Object] {
        try Task.checkCancellation()
        var body = input
        if let stamp { body["readTime"] = stamp }
        let data = try await post("https://firestore.googleapis.com/v1/" + root + suffix, body, token)
        guard let rows = try JSONSerialization.jsonObject(with: data) as? [Object] else { throw invalid }
        var output: [Object] = []
        for row in rows {
            if stamp == nil { stamp = row["readTime"] as? String }
            guard stamp != nil else { throw invalid }
            guard let doc = (row["found"] ?? row["document"]) as? Object else { continue }
            guard let name = doc["name"] as? String, name.hasPrefix(root + "/") else { throw invalid }
            var fields = (doc["fields"] as? [String: Object] ?? [:]).mapValues(decode)
            fields["_id"] = try id(name.components(separatedBy: "/").last)
            output.append(fields)
        }
        return output
    }

    private func docs(_ paths: [String], _ mask: String) async throws -> [Object] {
        let names = Set(paths)
        if names.isEmpty { return [] }
        guard names.count <= 100 else { throw invalid }
        return try await read(":batchGet", ["documents": names.map { root + "/" + $0 },
            "mask": ["fieldPaths": mask.components(separatedBy: ",")]])
    }

    private func query(_ path: String, _ count: Int, _ mask: String, filter: String? = nil,
                       value: String? = nil, order: String? = nil) async throws -> [Object] {
        var parts = path.components(separatedBy: "/")
        var q: Object = ["from": [["collectionId": parts.removeLast()]], "limit": count,
            "select": ["fields": mask.components(separatedBy: ",").map { ["fieldPath": $0] }]]
        if let filter {
            var encoded: Object = ["booleanValue": true]
            if let value { encoded = ["stringValue": value] }
            let condition: Object = ["field": ["fieldPath": filter], "op": "EQUAL", "value": encoded]
            q["where"] = ["fieldFilter": condition]
        }
        if let order {
            let sort: Object = ["field": ["fieldPath": order], "direction": "DESCENDING"]
            q["orderBy"] = [sort]
        }
        let parent = parts.isEmpty ? "" : "/" + parts.joined(separator: "/")
        return try await read(parent + ":runQuery", ["structuredQuery": q])
    }

    private func activeTables(_ uid: String) async throws -> (Int, Int, [Object]) {
        let terms = try await query("semesters", 2, "year,term", filter: "isCurrent")
        guard terms.count == 1, let year = terms[0]["year"] as? Int, let term = terms[0]["term"] as? Int else { throw invalid }
        let rows = try await query("users/\(uid)/timetables", 101, "year,term,name,isPrimary")
        guard rows.count <= 100 else { throw invalid }
        return (year, term, rows.filter { $0["year"] as? Int == year && $0["term"] as? Int == term })
    }

    private func number(_ input: Any?) throws -> Int {
        if let n = input as? Int { return n }
        guard let text = input as? String, let n = Int(text) else { throw invalid }
        return n
    }

    private func minutes(_ input: Any?) throws -> Int {
        guard let raw = input as? String else { throw invalid }
        let fields = raw.components(separatedBy: ":")
        guard fields.count >= 2, let h = Int(fields[0]), let m = Int(fields[1]),
              (0...24).contains(h), (0..<60).contains(m) else { throw invalid }
        return h * 60 + m
    }

    func day(_ selected: Int) async throws -> Today {
        let uid = try await authorize()
        let profile = try await docs(["users/" + uid], "ttPublic")
        let (year, term, tables) = try await activeTables(uid)
        let format = ISO8601DateFormatter()
        format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard profile.count == 1, let stamp, let now = format.date(from: stamp) ?? ISO8601DateFormatter().date(from: stamp)
        else { throw invalid }
        let clock = seoulCalendar
        let current = (clock.component(.weekday, from: now) + 5) % 7 + 1
        let day = selected == 0 ? current : selected
        let minute = clock.component(.hour, from: now) * 60 + clock.component(.minute, from: now)
        let primary = tables.filter { $0["isPrimary"] as? Bool == true }
        guard primary.count <= 1 else { throw invalid }
        var editor: EditableDay?
        var rows: [Block] = []
        var label = "내 시간표"
        var periodNumbers: [Int: Int] = [:]
        if let table = primary.first {
            if let title = (table["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty {
                label = title
            }
            let name = try id(table["_id"])
            editor = EditableDay(table: name, day: day, items: [])
            let base = "users/\(uid)/timetables/\(name)"
            let entries = try await query(base + "/entries", 101, "sectionId")
            let custom = try await query(base + "/customClasses", 201, "day,title,room,startMin,endMin")
            guard entries.count <= 100, custom.count <= 200 else { throw invalid }
            let paths = try entries.map { "sections/" + (try id($0["_id"])) }
            let sections = try await docs(paths, "year,term,courseCode,sectionTimes")
            guard sections.count == entries.count else { throw invalid }
            var slots: [(String, Int, Int, String, Int)] = []
            for section in sections where section["year"] as? Int == year && section["term"] as? Int == term {
                for time in section["sectionTimes"] as? [Object] ?? [] {
                    let weekday = try number(time["dayOfWeek"])
                    guard (1...7).contains(weekday) else { continue }
                    slots.append((try id(section["courseCode"]), try number(time["startPeriod"]),
                                  try number(time["endPeriod"]), time["room"] as? String ?? "", weekday))
                }
            }
            let courses = try await docs(slots.map { "courses/" + $0.0 }, "name")
            let periodNames = slots.flatMap { ["periods/" + String($0.1), "periods/" + String($0.2)] }
            let periods = try await docs(periodNames, "startTime,endTime")
            var times: [Int: Object] = [:]
            for period in periods { times[try number(period["_id"])] = period }
            for (period, fields) in times {
                if let start = try? minutes(fields["startTime"]) { periodNumbers[start / 60] = period }
            }
            for (code, start, end, room, weekday) in slots {
                let title = courses.first { $0["_id"] as? String == code }?["name"] as? String ?? code
                rows.append(Block(day: weekday, startMin: try minutes(times[start]?["startTime"]),
                                  endMin: try minutes(times[end]?["endTime"]), subject: title, room: room))
            }
            for row in custom {
                let weekday = try number(row["day"])
                guard (1...7).contains(weekday) else { continue }
                guard let title = row["title"] as? String else { throw invalid }
                rows.append(Block(day: weekday, startMin: try number(row["startMin"]), endMin: try number(row["endMin"]),
                                  subject: title, room: row["room"] as? String ?? ""))
            }
        }
        var merged: [Block] = []
        for row in rows.sorted(by: { ($0.day, $0.startMin) < ($1.day, $1.startMin) }) {
            guard row.startMin >= 0, row.startMin < row.endMin, row.endMin <= 1440 else { throw invalid }
            if let prior = merged.last, prior.day == row.day, prior.subject == row.subject, row.startMin - prior.endMin <= 20 {
                merged[merged.count - 1] = Block(day: row.day, startMin: prior.startMin, endMin: max(prior.endMin, row.endMin),
                    subject: row.subject, room: prior.room.isEmpty ? row.room : prior.room)
            } else { merged.append(row) }
        }
        guard let plan = try Today(access: .owner, isToday: day == current, sharing: profile[0]["ttPublic"] as? Bool ?? false,
                                   editor: editor, day: day, minute: minute, weekDay: current, tableLabel: label,
                                   periodNumbers: periodNumbers, read: { merged }) else { throw invalid }
        return plan
    }

    private func community(_ uid: String) async throws {
        let profile = try await docs(["users/" + uid], "communityEnabled")
        guard profile.first?["communityEnabled"] as? Bool == true else { throw MemberFailure.restricted }
        let config = try await docs(["config/app"], "boardOpen,boardEnabled")
        guard let app = config.first, (app["boardOpen"] as? Bool ?? app["boardEnabled"] as? Bool ?? true)
        else { throw MemberFailure.restricted }
    }

    private func thread(_ postID: String) async throws -> Object {
        let response = try await call("getPost", ["postId": postID, "view": false])
        guard let main = response["result"] as? Object, main["id"] as? String == postID
        else { throw MemberFailure.restricted }
        return main
    }

    // The worker generates a random UUID followed by the sanitized extension.
    static func validImageKey(_ key: String) -> Bool {
        key.range(of: #"\Aboard/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[a-z0-9]{1,39})?\z"#,
                  options: .regularExpression) != nil
    }

    func imageKey(_ value: String, _ index: Int) async throws -> String {
        guard (0..<10).contains(index) else { throw MemberFailure.restricted }
        let postID = try id(value)
        let uid = try await authorize()
        try await community(uid)
        let main = try await thread(postID)
        guard let images = main["images"] as? [Object], images.indices.contains(index),
              let key = images[index]["objectKey"] as? String, Self.validImageKey(key)
        else { throw MemberFailure.restricted }
        return key
    }

    func library(_ action: String, _ value: String?) async throws -> LibraryPage {
        let uid = try await authorize()
        func clean(_ input: String) -> String {
            input.precomposedStringWithCompatibilityMapping
                .replacingOccurrences(of: "[\\u200b-\\u200f\\u202a-\\u202e\\ufeff]", with: "", options: .regularExpression)
                .replacingOccurrences(of: "(?i)(?:\\+82[ .-]?1[016789]|01[016789])[ .-]?\\d{3,4}[ .-]?\\d{4}|[\\w.+-]+@[\\w.-]+\\.[a-z]{2,}", with: "[연락처 숨김]", options: .regularExpression)
        }
        func item(_ row: Object, _ title: String, _ detail: String = "", attachments: Int? = nil) throws -> LibraryItem {
            LibraryItem(id: try id(row["_id"] ?? row["id"]), title: clean(title), detail: clean(detail),
                        selected: row["isPrimary"] as? Bool, attachments: attachments, course: nil)
        }
        if action == "tables" {
            let (year, term, tables) = try await activeTables(uid)
            let items = try tables.map { try item($0, $0["name"] as? String ?? "시간표") }
            return LibraryPage(semester: "\(year)_\(term)", table: nil, items: items)
        }
        try await community(uid)
        var items: [LibraryItem] = []
        switch action {
        case "boards":
            let rows = try await query("boards", 40, "name", order: "lastActivityAt")
            items = try rows.map { try item($0, $0["name"] as? String ?? "게시판") }
        case "posts":
            let rows = try await query("boardPosts", 30, "title,content,commentCount", filter: "boardId", value: id(value), order: "createdAt")
            for row in rows {
                let title = row["title"] as? String ?? row["content"] as? String ?? "게시글"
                items.append(try item(row, String(title.prefix(100)), "댓글 " + String(row["commentCount"] as? Int ?? 0)))
            }
        case "thread":
            let postID = try id(value)
            let main = try await thread(postID)
            let comments = try await query("boardPosts/" + postID + "/comments", 30, "content,parentId", order: "createdAt")
            items.append(try item(main, main["title"] as? String ?? "게시글", main["content"] as? String ?? "",
                                  attachments: min(10, (main["images"] as? [Object])?.count ?? 0)))
            for row in comments.reversed() {
                items.append(try item(row, row["parentId"] is String ? "답글" : "댓글", row["content"] as? String ?? ""))
            }
        default: throw MemberFailure.restricted
        }
        return LibraryPage(semester: nil, table: nil, items: items)
    }
}
#endif
