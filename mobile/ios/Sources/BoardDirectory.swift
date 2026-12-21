#if !DEBUG
import Foundation

// Existing member mode only, after the ordinary boards gate. Firestore verifies
// the bearer token against isOwner / inCommunity on every request.
struct BoardDirectory {
    typealias Object = [String: Any]
    let project: String
    let token: String
    private var root: String { "projects/\(project)/databases/(default)/documents" }
    private func owner() throws -> String {
        let parts = token.split(separator: ".")
        guard parts.count == 3 else { throw MemberFailure.session }
        var raw = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        raw += String(repeating: "=", count: (4 - raw.count % 4) % 4)
        guard let data = Data(base64Encoded: raw), let claims = try JSONSerialization.jsonObject(with: data) as? Object,
              let uid = claims["sub"] as? String, uid.range(of: #"\A[A-Za-z0-9_-]{1,128}\z"#, options: .regularExpression) != nil
        else { throw MemberFailure.session }
        return "/users/" + uid
    }
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        return URLSession(configuration: config)
    }()
    private func send(_ path: String, _ input: Object) async throws -> Any {
        try Task.checkCancellation()
        guard let url = URL(string: "https://firestore.googleapis.com/v1/" + root + path) else { throw MemberFailure.network }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONSerialization.data(withJSONObject: input)
        let (data, response) = try await Self.session.data(for: request, delegate: NoRedirect())
        try Task.checkCancellation()
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200: break
        case 401: throw MemberFailure.session
        case 403: throw MemberFailure.restricted
        default: throw MemberFailure.network
        }
        guard data.count < 600000 else { throw MemberFailure.network }
        return try JSONSerialization.jsonObject(with: data)
    }

    private func query(_ parent: String, _ name: String, _ limit: Int, _ fields: [String]) async throws -> [(String, Object)] {
        var q: Object = ["from": [["collectionId": name]], "limit": limit,
                         "select": ["fields": fields.map { ["fieldPath": $0] }]]
        if name == "boardPosts" {
            let filter: Object = ["field": ["fieldPath": "hot"], "op": "EQUAL", "value": ["booleanValue": true]]
            q["where"] = ["fieldFilter": filter]
            let order: Object = ["field": ["fieldPath": "createdAt"], "direction": "DESCENDING"]
            q["orderBy"] = [order]
        }
        guard let rows = try await send(parent + ":runQuery", ["structuredQuery": q]) as? [Object],
              !rows.isEmpty, rows.count <= limit else { throw MemberFailure.network }
        return try rows.compactMap { row in
            guard row["error"] == nil else { throw MemberFailure.restricted }
            guard let doc = row["document"] as? Object else { return nil }
            guard let path = doc["name"] as? String, let id = path.split(separator: "/").last.map(String.init),
                  path == root + parent + "/" + name + "/" + id else { throw MemberFailure.network }
            return (id, doc["fields"] as? Object ?? [:])
        }
    }
    func favorites() async throws -> Set<String> {
        let rows = try await query(owner(), "favoriteBoards", 501, ["__name__"])
        guard rows.count <= 500 else { throw MemberFailure.network }
        return Set(rows.map { $0.0 })
    }
    func toggle(_ id: String, remove: Bool) async throws {
        guard id.range(of: #"\A[\p{L}\p{N}_()-][\p{L}\p{N}_.()-]{0,127}\z"#, options: .regularExpression) != nil
        else { throw MemberFailure.restricted }
        let path = root + (try owner()) + "/favoriteBoards/" + id
        let update: Object = ["name": path, "fields": Object()]
        let transform = ["fieldPath": "createdAt", "setToServerValue": "REQUEST_TIME"]
        let write: Object = remove ? ["delete": path] : ["update": update, "updateTransforms": [transform]]
        guard let result = try await send(":commit", ["writes": [write]]) as? Object,
              (result["writeResults"] as? [Object])?.count == 1 else { throw MemberFailure.network }
    }
    func hot() async throws -> LibraryPage {
        let rows = try await query("", "boardPosts", 15, ["title", "content", "commentCount", "hot"])
        let items = try rows.map { id, fields -> LibraryItem in
            guard (fields["hot"] as? Object)?["booleanValue"] as? Bool == true,
                  id.range(of: #"\A[\p{L}\p{N}_()-][\p{L}\p{N}_.()-]{0,127}\z"#, options: .regularExpression) != nil
            else { throw MemberFailure.restricted }
            let title = (fields["title"] as? Object)?["stringValue"] as? String ?? ""
            let text = title.isEmpty ? ((fields["content"] as? Object)?["stringValue"] as? String ?? "") : title
            let clean = text.precomposedStringWithCompatibilityMapping
                .replacingOccurrences(of: "[\\u200b-\\u200f\\u202a-\\u202e\\ufeff]", with: "", options: .regularExpression)
                .replacingOccurrences(of: "(?i)(?:\\+82[ .-]?1[016789]|01[016789])[ .-]?\\d{3,4}[ .-]?\\d{4}|[\\w.+-]+@[\\w.-]+\\.[a-z]{2,}", with: "[연락처 숨김]", options: .regularExpression)
            let count = Int((fields["commentCount"] as? Object)?["integerValue"] as? String ?? "") ?? 0
            return LibraryItem(id: id, title: String(clean.prefix(100)), detail: "댓글 \(count)", selected: nil, attachments: nil, course: nil)
        }
        return LibraryPage(semester: nil, table: nil, items: items)
    }
}
#endif
