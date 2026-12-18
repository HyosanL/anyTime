#if !DEBUG
import SwiftUI

enum MemberFailure: String, Error {
    case login = "아이디와 비밀번호를 확인해 주세요."
    case session = "로그인이 만료되었습니다. 다시 로그인해 주세요."
    case eligibility = "회원 자격 재확인이 필요합니다."
    case denied = "시간표를 볼 권한이 없습니다."
    case conflict = "다른 수업과 시간이 겹칩니다."
    case stale = "시간표가 바뀌었습니다. 돌아가서 다시 선택해 주세요."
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

struct Member {
    let token, uid, name: String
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
            case "ALREADY_EXISTS": throw MemberFailure.conflict
            case "ABORTED": throw MemberFailure.stale
            case "UNAUTHENTICATED": throw MemberFailure.session
            case "FAILED_PRECONDITION": throw MemberFailure.eligibility
            case "PERMISSION_DENIED", "INVALID_ARGUMENT": throw MemberFailure.denied
            default: throw MemberFailure.network
            }
        }
        return data
    }

    func login(_ name: String, password: String) async throws -> Member {
        struct Session: Decodable { let idToken, localId: String }
        let id = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard id.range(of: "^[a-zA-Z0-9_]{3,20}$", options: .regularExpression) != nil else {
            throw MemberFailure.login
        }
        let data = try await post("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + client,
                                  ["email": id.lowercased() + "@anytime.app", "password": password, "returnSecureToken": true])
        let session = try JSONDecoder().decode(Session.self, from: data)
        guard !session.idToken.isEmpty, !session.localId.isEmpty else { throw MemberFailure.login }
        return Member(token: session.idToken, uid: session.localId, name: id)
    }

    func closeAccount(_ member: Member, password: String) async throws {
        struct Reply: Decodable {
            struct Status: Decodable { let status: String }
            let result: Status
        }
        let fresh = try await login(member.name, password: password)
        guard fresh.uid == member.uid else { throw MemberFailure.session }
        try Task.checkCancellation()
        let data = try await post("https://asia-northeast3-\(project).cloudfunctions.net/deleteAccount",
                                  ["data": [String: String]()], token: fresh.token)
        guard try JSONDecoder().decode(Reply.self, from: data).result.status == "OK"
        else { throw MemberFailure.network }
    }

    func reverify(_ token: String, lat: Double, lng: Double) async throws {
        struct Result: Decodable { let status: String }
        struct Response: Decodable { let result: Result }
        let data = try await post("https://asia-northeast3-\(project).cloudfunctions.net/geoVerify",
                                  ["data": ["lat": lat, "lng": lng]], token: token)
        guard try JSONDecoder().decode(Response.self, from: data).result.status == "OK"
        else { throw MemberFailure.eligibility }
    }

    func edit(_ token: String, change: [String: Any]) async throws {
        struct Reply: Decodable {
            struct Status: Decodable { let ok: Bool }
            let result: Status
        }
        let data = try await post("https://asia-northeast3-\(project).cloudfunctions.net/editMobileClass",
                                  ["data": change], token: token)
        guard try JSONDecoder().decode(Reply.self, from: data).result.ok else { throw MemberFailure.network }
    }

    func setSharing(_ token: String, enabled: Bool) async throws {
        struct Reply: Decodable {
            struct Result: Decodable { let sharing: Bool }
            let result: Result
        }
        let data = try await post("https://asia-northeast3-\(project).cloudfunctions.net/setMobileSharing",
                                  ["data": ["enabled": enabled]], token: token)
        guard try JSONDecoder().decode(Reply.self, from: data).result.sharing == enabled
        else { throw MemberFailure.network }
    }

    func fetch(_ token: String, friend: String, selected: Int) async throws -> Today {
        struct Schedule: Decodable {
            let scope: String
            let day, minute: Int
            let today: Int?
            let sharing: Bool?
            let editor: EditableDay?
            let blocks: [Block]
        }
        struct Payload: Decodable { let result: Schedule }
        guard (0...7).contains(selected) else { throw MemberFailure.denied }
        var input: [String: Any] = [:]
        if !friend.isEmpty { input["friend"] = friend }
        if selected != 0 { input["day"] = selected }
        let data = try await post("https://asia-northeast3-\(project).cloudfunctions.net/mobileToday",
                                  ["data": input], token: token)
        let result = try JSONDecoder().decode(Payload.self, from: data).result
        let current = selected == 0 ? result.day : (result.today ?? 0)
        guard (1...7).contains(current), selected == 0 || selected == result.day,
              result.scope == (friend.isEmpty ? "owner" : "sharedPrimary"),
              result.blocks.allSatisfy({ $0.day == result.day }),
              let today = try Today(access: friend.isEmpty ? .owner : .sharedPrimary, isToday: result.day == current,
                                    sharing: result.sharing, editor: result.editor, day: result.day, minute: result.minute, read: { result.blocks })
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
    @State private var member: Member?
    @State private var editing: EditableDay?
    @State private var changing = false
    @State private var notice = ""
    @State private var closing = false
    @State private var deleted = false
    @State private var day = 0
    private let labels = ["오늘", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일"]
    private var token: String? { member?.token }
    @State private var plan: Today?
    @State private var failure: MemberFailure?
    @State private var task: Task<Void, Never>?

    private func stop() {
        editing = nil
        changing = false
        task?.cancel()
        task = nil
        plan = nil
        failure = nil
        password = ""
    }

    private func logout() {
        stop()
        notice = ""
        member = nil
        closing = false
        day = 0
        input = ""
        friend = ""
        name = ""
    }

    private func setSharing(_ enabled: Bool) {
        guard let token, !changing else { return }
        stop()
        changing = true
        notice = ""
        task = Task { @MainActor in
            do {
                try await api.setSharing(token, enabled: enabled)
                try Task.checkCancellation()
                notice = enabled ? "공개했습니다." : "비공개로 전환했습니다."
            } catch {
                guard !Task.isCancelled else { return }
                notice = "공개 설정 결과를 확인할 수 없습니다. 다시 확인해 주세요."
            }
            load("")
        }
    }

    private func load(_ target: String, secret: String? = nil) {
        stop()
        friend = target
        task = Task { @MainActor in
            do {
                if let secret {
                    let session = try await api.login(name, password: secret)
                    try Task.checkCancellation()
                    member = session
                    name = ""
                }
                guard let token else { throw MemberFailure.session }
                while !Task.isCancelled {
                    let result = try await api.fetch(token, friend: target, selected: day)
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
                if let editing, let token {
                    ClassEditor(api: api, token: token, editor: editing) { load("") }
                } else if changing {
                    ProgressView("공개 설정 변경 중…")
                } else if closing, let member {
                    CloseAccount(api: api, member: member, cancel: {
                        closing = false
                        load(friend)
                    }, done: {
                        logout()
                        deleted = true
                    })
                } else {
                    Text(day == 0 ? "오늘 시간표" : "요일별 시간표").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                    if token == nil {
                        if deleted { Text("회원 탈퇴가 완료되었습니다.") }
                        TextField("회원 아이디", text: $name)
                        SecureField("비밀번호", text: $password)
                        Button("기존 회원 로그인") { deleted = false; load("", secret: password) }
                            .disabled(task != nil || password.isEmpty)
                    } else {
                        Button("로그아웃", action: logout)
                        TextField("팔로우한 친구 아이디", text: $input)
                        Button("공개 시간표 보기") { load(input.trimmingCharacters(in: .whitespacesAndNewlines)) }
                            .disabled(input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        Button("내 시간표 보기") { input = ""; load("") }
                        if !notice.isEmpty { Text(notice) }
                        Menu("요일 선택 · " + labels[day]) {
                            ForEach(labels.indices, id: \.self) { index in
                                Button(labels[index]) { day = index; load(friend) }
                            }
                        }
                        Text(friend.isEmpty ? "내 시간표" : "친구 시간표 · " + friend)
                    }
                    if let failure {
                        Text(failure.rawValue)
                        if failure == .eligibility, let token {
                            Reverify(api: api, token: token) { load(friend) }
                            Sharing(enabled: nil, submit: setSharing)
                        }
                        if token != nil { Button("다시 시도") { load(friend) } }
                    } else if let plan, phase == .active {
                        if plan.isToday { Text("서울 · " + hm(plan.minute)) }
                        TodayContent(plan: plan)
                        if friend.isEmpty, let editor = plan.editor {
                            Button("직접 추가 수업 관리") { stop(); editing = editor }
                        }
                        if friend.isEmpty, let enabled = plan.sharing {
                            Sharing(enabled: enabled, submit: setSharing)
                        }
                    } else if task != nil { ProgressView("확인 중…") }
                    if member != nil {
                        Button("회원 탈퇴", role: .destructive) { stop(); closing = true }
                    }
                }
            }.padding(20).textFieldStyle(.roundedBorder).buttonStyle(.bordered)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
        }
        .onChange(of: phase) { state in
            if state != .active { closing = false; stop() }
            else if token != nil { load(friend) }
        }
        .onDisappear { logout() }
    }
}
#endif
