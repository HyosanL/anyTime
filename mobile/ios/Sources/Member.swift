#if !DEBUG
import SwiftUI

enum MemberFailure: String, Error {
    case login = "아이디와 비밀번호를 확인해 주세요."
    case session = "로그인이 만료되었습니다. 다시 로그인해 주세요."
    case eligibility = "회원 자격 재확인이 필요합니다."
    case denied = "시간표를 볼 권한이 없습니다."
    case busy = "요청이 많습니다. 잠시 후 다시 시도해 주세요."
    case network = "연결을 확인하고 다시 시도해 주세요."
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct MemberAPI {
    let project, client: String

    init?() {
        let info = Bundle.main.infoDictionary
        guard let project = info?["MemberProject"] as? String,
              let client = info?["MemberClient"] as? String,
              project.range(of: "^[a-z][a-z0-9-]{4,28}[a-z0-9]$", options: .regularExpression) != nil,
              client.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil else { return nil }
        self.project = project
        self.client = client
    }

    private func post(_ address: String, _ body: [String: Any], token: String? = nil) async throws -> Data {
        guard let url = URL(string: address) else { throw MemberFailure.network }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let (data, response) = try await session.data(for: request, delegate: NoRedirect())
        let status = (response as? HTTPURLResponse)?.statusCode
        guard status == 200 else {
            if status == 429 { throw MemberFailure.busy }
            if token == nil && status == 400 { throw MemberFailure.login }
            let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            let error = json?["error"] as? [String: Any]
            switch error?["status"] as? String {
            case "UNAUTHENTICATED": throw MemberFailure.session
            case "FAILED_PRECONDITION": throw MemberFailure.eligibility
            case "PERMISSION_DENIED", "INVALID_ARGUMENT": throw MemberFailure.denied
            default: throw MemberFailure.network
            }
        }
        return data
    }

    func login(_ name: String, password: String) async throws -> String {
        struct Session: Decodable { let idToken: String }
        let id = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard id.range(of: "^[a-zA-Z0-9_]{3,20}$", options: .regularExpression) != nil else {
            throw MemberFailure.login
        }
        let data = try await post("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + client,
                                  ["email": id.lowercased() + "@anytime.app", "password": password, "returnSecureToken": true])
        let token = try JSONDecoder().decode(Session.self, from: data).idToken
        guard !token.isEmpty else { throw MemberFailure.login }
        return token
    }

    func reverify(_ token: String, lat: Double, lng: Double) async throws {
        struct Result: Decodable { let status: String }
        struct Response: Decodable { let result: Result }
        let data = try await post("https://asia-northeast3-\(project).cloudfunctions.net/geoVerify",
                                  ["data": ["lat": lat, "lng": lng]], token: token)
        guard try JSONDecoder().decode(Response.self, from: data).result.status == "OK"
        else { throw MemberFailure.eligibility }
    }

    func fetch(_ token: String, friend: String) async throws -> Today {
        struct Schedule: Decodable {
            let scope: String
            let day, minute: Int
            let blocks: [Block]
        }
        struct Payload: Decodable { let result: Schedule }
        let input: [String: String] = friend.isEmpty ? [:] : ["friend": friend]
        let data = try await post("https://asia-northeast3-\(project).cloudfunctions.net/mobileToday",
                                  ["data": input], token: token)
        let result = try JSONDecoder().decode(Payload.self, from: data).result
        guard result.scope == (friend.isEmpty ? "owner" : "sharedPrimary"),
              result.blocks.allSatisfy({ $0.day == result.day }),
              let today = try Today(access: friend.isEmpty ? .owner : .sharedPrimary,
                                    day: result.day, minute: result.minute, read: { result.blocks })
        else { throw MemberFailure.denied }
        return today
    }
}

struct MemberScreen: View {
    let api: MemberAPI
    @Environment(\.scenePhase) private var phase
    @State private var name = ""
    @State private var password = ""
    @State private var input = ""
    @State private var friend = ""
    @State private var token: String?
    @State private var plan: Today?
    @State private var failure: MemberFailure?
    @State private var task: Task<Void, Never>?

    private func stop() {
        task?.cancel()
        task = nil
        plan = nil
        failure = nil
        password = ""
    }

    private func logout() {
        stop()
        token = nil
        input = ""
        friend = ""
        name = ""
    }

    private func load(_ target: String, secret: String? = nil) {
        stop()
        friend = target
        task = Task { @MainActor in
            do {
                if let secret {
                    let session = try await api.login(name, password: secret)
                    try Task.checkCancellation()
                    token = session
                    name = ""
                }
                guard let token else { throw MemberFailure.session }
                while !Task.isCancelled {
                    let result = try await api.fetch(token, friend: target)
                    try Task.checkCancellation()
                    plan = result
                    try await Task.sleep(nanoseconds: 60_000_000_000)
                    plan = nil
                }
            } catch {
                guard !Task.isCancelled else { return }
                let issue = error as? MemberFailure ?? .network
                if issue == .session { logout() }
                failure = issue
                task = nil
            }
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("오늘 시간표").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                if token == nil {
                    TextField("회원 아이디", text: $name)
                    SecureField("비밀번호", text: $password)
                    Button("기존 회원 로그인") { load("", secret: password) }
                        .disabled(task != nil || password.isEmpty)
                } else {
                    Button("로그아웃", action: logout)
                    TextField("팔로우한 친구 아이디", text: $input)
                    Button("공개 시간표 보기") { load(input.trimmingCharacters(in: .whitespacesAndNewlines)) }
                        .disabled(input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    Button("내 시간표 보기") { input = ""; load("") }
                    Text(friend.isEmpty ? "내 시간표" : "친구 시간표 · " + friend)
                }
                if let failure {
                    Text(failure.rawValue)
                    if failure == .eligibility, let token {
                        Reverify(api: api, token: token) { load(friend) }
                    }
                    if token != nil { Button("다시 시도") { load(friend) } }
                } else if let plan, phase == .active {
                    Text("서울 · " + hm(plan.minute))
                    TodayContent(plan: plan)
                } else if task != nil { ProgressView("확인 중…") }
            }.padding(20).textFieldStyle(.roundedBorder).buttonStyle(.bordered)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
        }
        .onChange(of: phase) { state in
            if state != .active { stop() }
            else if token != nil { load(friend) }
        }
        .onDisappear { logout() }
    }
}
#endif
