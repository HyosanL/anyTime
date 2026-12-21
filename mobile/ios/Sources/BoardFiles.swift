#if !DEBUG
import Foundation
import CryptoKit

enum BoardFiles {
    // Pin the exact UTF-8 origin, with no path, port, credentials or trailing slash.
    static let origin: URL? = {
        guard let raw = Bundle.main.object(forInfoDictionaryKey: "MemberFileOrigin") as? String,
              raw.hasPrefix("https://"),
              SHA256.hash(data: Data(raw.utf8)).map({ String(format: "%02x", $0) }).joined()
                == "dda0dff5a691b26a3025e30cee34c1899c35518b2eaa0a117aec051cda01b318"
        else { return nil }
        return URL(string: raw)
    }()

    private static let transport: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 40
        config.httpMaximumConnectionsPerHost = 2
        return URLSession(configuration: config)
    }()

    private static func send(_ request: URLRequest, token: String, upload: Bool) async throws -> Data {
        try Task.checkCancellation()
        guard !token.isEmpty, !token.contains(where: { $0.isWhitespace }) else { throw MemberFailure.session }
        var request = request
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.httpShouldHandleCookies = false
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        let (stream, response) = try await transport.bytes(for: request, delegate: NoRedirect())
        defer { stream.task.cancel() }
        guard let http = response as? HTTPURLResponse, http.url == request.url else { throw MemberFailure.network }
        switch http.statusCode {
        case 200: break
        case 401: throw MemberFailure.session
        case 403, 404: throw MemberFailure.restricted
        case 429: throw MemberFailure.busy
        default: throw MemberFailure.network
        }
        let limit = upload ? 4096 : 2_097_152
        let types = upload ? ["application/json"] : ["image/jpeg", "image/png", "image/webp"]
        guard let mime = http.mimeType, types.contains(mime), http.expectedContentLength <= Int64(limit)
        else { throw MemberFailure.network }
        var data = Data()
        if http.expectedContentLength > 0 { data.reserveCapacity(Int(http.expectedContentLength)) }
        for try await byte in stream {
            guard data.count < limit else { throw MemberFailure.network }
            if data.count % 8192 == 0 { try Task.checkCancellation() }
            data.append(byte)
        }
        try Task.checkCancellation()
        switch mime {
        case "application/json": return data
        case "image/jpeg" where data.starts(with: [0xff, 0xd8, 0xff]): return data
        case "image/png" where data.starts(with: [137,80,78,71,13,10,26,10]): return data
        case "image/webp" where data.starts(with: "RIFF".utf8) && data.dropFirst(8).starts(with: "WEBP".utf8): return data
        default: throw MemberFailure.network
        }
    }

    static func image(_ api: MemberAPI, token: String, post: String, index: Int) async throws -> Data {
        guard api.existing, let origin,
              post.range(of: #"\A[\p{L}\p{N}_()-][\p{L}\p{N}_.()-]{0,127}\z"#, options: .regularExpression) != nil
        else { throw MemberFailure.restricted }
        let key = try await api.existingImage(token, id: post, index: index)
        guard ExistingReads.validImageKey(key) else { throw MemberFailure.restricted }
        let url = origin.appendingPathComponent("api/board-image").appending(queryItems: [
            URLQueryItem(name: "post", value: post), URLQueryItem(name: "key", value: key)
        ])
        return try await send(URLRequest(url: url), token: token, upload: false)
    }

    static func upload(_ photo: BoardPhoto, token: String) async throws -> String {
        guard let origin, (1...2_097_152).contains(photo.file.count), (1...196_608).contains(photo.thumb.count)
        else { throw MemberFailure.restricted }
        var request = URLRequest(url: origin.appendingPathComponent("api/board-upload"))
        request.httpMethod = "POST"
        let boundary = "AnyTime-" + UUID().uuidString
        request.setValue("multipart/form-data; boundary=" + boundary, forHTTPHeaderField: "Content-Type")
        var body = Data()
        for (name, bytes) in [("file", photo.file), ("thumb", photo.thumb)] {
            body.append(contentsOf: "--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"; filename=\"\(name).jpg\"\r\n".utf8)
            body.append(contentsOf: "Content-Type: image/jpeg\r\n\r\n".utf8)
            body.append(bytes)
            body.append(contentsOf: "\r\n".utf8)
        }
        body.append(contentsOf: "--\(boundary)--\r\n".utf8)
        request.httpBody = body
        let data = try await send(request, token: token, upload: true)
        guard let result = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              result["status"] as? String == "OK", let key = result["key"] as? String,
              key.hasSuffix(".jpg"), ExistingReads.validImageKey(key)
        else { throw MemberFailure.network }
        return key
    }
}
#endif
