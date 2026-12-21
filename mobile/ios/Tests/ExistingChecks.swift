import Foundation

// Compile with Today.swift, ExistingReads.swift and CampusCatalog.swift. No Firebase SDK or network.
enum MemberFailure: Error { case network, session, restricted }

@main
struct ExistingChecks {
    static func main() async throws {
        let time = "2026-01-05T00:00:00Z"
        let token = "synthetic"
        var count = 0
        let transport: ExistingReads.Send = { url, body, bearer in
            count += 1
            func json(_ raw: Any) throws -> Data { try JSONSerialization.data(withJSONObject: raw) }
            if url.contains("accounts:lookup") {
                precondition(bearer == nil && body["idToken"] as? String == token)
                return try json(["users": [["localId": "self"]]])
            }
            precondition(bearer == token)
            if url.hasSuffix("/searchSharedUsers") {
                precondition((body["data"] as? [String: String])?["q"] == "")
                return try json(["result": [String]()])
            }
            let root = "projects/demo-local/databases/(default)/documents"
            precondition(url.hasPrefix("https://firestore.googleapis.com/v1/" + root))
            func result(_ name: String, _ fields: [String: Any], found: Bool = false) throws -> Data {
                let doc: [String: Any] = ["name": root + "/" + name, "fields": fields]
                let row: [String: Any] = ["readTime": time, (found ? "found" : "document"): doc]
                return try json([row])
            }
            if url.hasSuffix(":batchGet") {
                precondition(body["documents"] as? [String] == [root + "/users/self"])
                return try result("users/self", ["ttPublic": ["booleanValue": false]], found: true)
            }
            precondition(body["readTime"] as? String == time)
            let query = body["structuredQuery"] as? [String: Any]
            let from = (query?["from"] as? [[String: String]])?.first?["collectionId"]
            let term = ["year": ["integerValue": "2026"], "term": ["integerValue": "1"]]
            switch from {
            case "semesters": return try result("semesters/s", term)
            case "timetables":
                precondition(url.hasSuffix("/users/self:runQuery"))
                var table: [String: Any] = term
                table["isPrimary"] = ["booleanValue": true]
                table["name"] = ["stringValue": "Spring"]
                return try result("users/self/timetables/t", table)
            case "entries": return try json([["readTime": time]])
            case "customClasses":
                let fields = ["day": ["integerValue": "1"], "title": ["stringValue": "Lab"],
                              "startMin": ["integerValue": "540"], "endMin": ["integerValue": "590"]]
                var weekend = fields
                weekend["day"] = ["integerValue": "7"]
                weekend["room"] = ["stringValue": "Sunday room"]
                let first: [String: Any] = ["name": root + "/users/self/timetables/t/customClasses/x", "fields": fields]
                let last: [String: Any] = ["name": root + "/users/self/timetables/t/customClasses/y", "fields": weekend]
                return try json([["readTime": time, "document": first], ["readTime": time, "document": last]])
            default: throw MemberFailure.restricted
            }
        }
        let plan = try await ExistingReads("demo-local", "mock", token, transport).day(0)
        precondition(plan.current?.subject == "Lab" && plan.sharing == false && count == 7)
        precondition(plan.tableLabel == "Spring" && plan.week?.map(\.day) == [1, 7])
        precondition(plan.rows.count == 1 && plan.rows.first?.room == "")
        var days = OwnerDays()
        days.put(plan, now: 100, minute: 10)
        let sunday = days.read(7, now: 101, minute: 10)
        precondition(sunday?.rows.first?.room == "Sunday room" && sunday?.isToday == false)
        precondition(sunday?.tableLabel == "Spring" && sunday?.editor?.day == 7)
        precondition(days.read(3, now: 102, minute: 10)?.rows.isEmpty == true)
        precondition(days.read(0, now: 103, minute: 10)?.current?.subject == "Lab" && count == 7)
        precondition(days.read(7, now: 60100, minute: 10) == nil)
        let shared = try Today(access: .sharedPrimary, day: 1, minute: 540, weekDay: 1, tableLabel: "Private") {
            plan.week ?? []
        }
        precondition(shared?.week == nil && shared?.tableLabel != "Private")
        let roomA = CampusCatalog.Slot(day: 1, period: 1)
        let roomB = CampusCatalog.Slot(day: 1, period: 2)
        let catalog = CampusCatalog(semester: "demo", lectures: [], professors: [], periods: [], days: [1],
                                    rooms: ["A", "B", "C"], occupied: [roomA: ["A"], roomB: ["B"]])
        precondition(catalog.available([]).isEmpty)
        precondition(catalog.available([roomA]) == ["B", "C"])
        precondition(catalog.available([roomA, roomB]) == ["C"])
        let partial = CampusReader(project: "demo-local", token: token) { _, _, _ in
            Data(#"[{"skippedResults":1,"readTime":"2026-01-05T00:00:00Z"}]"#.utf8)
        }
        do {
            _ = try await partial.load()
            preconditionFailure("Do not infer availability from a partial query")
        } catch CatalogIssue.incomplete {}
        let denied = ExistingReads("demo-local", "mock", token) { url, body, bearer in
            if url.hasSuffix("/searchSharedUsers") { throw MemberFailure.restricted }
            return try await transport(url, body, bearer)
        }
        do {
            _ = try await denied.library("boards", nil)
            preconditionFailure("An expired member must not reach Firestore")
        } catch MemberFailure.restricted { precondition(count == 8) }

        let image = "board/01234567-89ab-cdef-0123-456789abcdef.jpg"
        precondition(ExistingReads.validImageKey(image))
        for key in [image + ".thumb", image + "\n", "../" + image, image + "?path=other"] {
            precondition(!ExistingReads.validImageKey(key))
        }
        var community = true
        var postCalls = 0
        let pictures: ExistingReads.Send = { url, body, bearer in
            if url.hasSuffix("/getPost") {
                postCalls += 1
                let input = body["data"] as? [String: Any]
                precondition(bearer == token && input?["postId"] as? String == "p" && input?["view"] as? Bool == false)
                let post: [String: Any] = ["id": "p", "images": [["objectKey": image]]]
                return try JSONSerialization.data(withJSONObject: ["result": post])
            }
            if url.hasSuffix(":batchGet"), let path = (body["documents"] as? [String])?.first {
                let field = path.hasSuffix("/users/self") ? "communityEnabled" : "boardOpen"
                let doc: [String: Any] = ["name": path, "fields": [field: ["booleanValue": community]]]
                let row: [String: Any] = ["readTime": time, "found": doc]
                return try JSONSerialization.data(withJSONObject: [row])
            }
            return try await transport(url, body, bearer)
        }
        let key = try await ExistingReads("demo-local", "mock", token, pictures).imageKey("p", 0)
        precondition(key == image && postCalls == 1)
        community = false
        do {
            _ = try await ExistingReads("demo-local", "mock", token, pictures).imageKey("p", 0)
            preconditionFailure("Revoked permission must prevent a post lookup")
        } catch MemberFailure.restricted { precondition(postCalls == 1) }
    }
}
