import Foundation

// Compile only with Today.swift and ExistingReads.swift. No Firebase SDK or network.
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
                return try result("users/self/timetables/t", table)
            case "entries": return try json([["readTime": time]])
            case "customClasses":
                let fields = ["day": ["integerValue": "1"], "title": ["stringValue": "Lab"],
                              "startMin": ["integerValue": "540"], "endMin": ["integerValue": "590"]]
                return try result("users/self/timetables/t/customClasses/x", fields)
            default: throw MemberFailure.restricted
            }
        }
        let plan = try await ExistingReads("demo-local", "mock", token, transport).day(0)
        precondition(plan.current?.subject == "Lab" && plan.sharing == false && count == 7)
        let denied = ExistingReads("demo-local", "mock", token) { url, body, bearer in
            if url.hasSuffix("/searchSharedUsers") { throw MemberFailure.restricted }
            return try await transport(url, body, bearer)
        }
        do {
            _ = try await denied.library("boards", nil)
            preconditionFailure("An expired member must not reach Firestore")
        } catch MemberFailure.restricted { precondition(count == 8) }
    }
}
