#if !DEBUG
import SwiftUI
import UIKit

enum MemberFailure: String, Error {
    case restricted = "이용 권한이 없거나 삭제된 항목입니다."
    case signup = "가입 코드와 허용 구역, 아이디를 확인해 주세요."
    case exists = "이미 사용 중인 아이디입니다."
    case recovery = "아이디와 복구 코드를 확인해 주세요. 발급이 제한된 계정은 지원팀에 문의하세요."
    case login = "아이디와 비밀번호를 확인해 주세요."
    case session = "로그인이 만료되었습니다. 다시 로그인해 주세요."
    case eligibility = "회원 자격 재확인이 필요합니다."
    case denied = "시간표를 볼 권한이 없습니다."
    case conflict = "다른 수업과 시간이 겹칩니다."
    case stale = "시간표가 바뀌었습니다. 돌아가서 다시 선택해 주세요."
    case busy = "요청이 많습니다. 잠시 후 다시 시도해 주세요."
    case network = "연결을 확인하고 다시 시도해 주세요."
}

final class NoRedirect: NSObject, URLSessionTaskDelegate {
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
    let existing = Bundle.main.object(forInfoDictionaryKey: "MemberMode") as? String == "existing-v1"

    init?() {
        let info = Bundle.main.infoDictionary
        guard let project = info?["MemberProject"] as? String,
              let client = info?["MemberClient"] as? String,
              project.range(of: "^[a-z][a-z0-9-]{4,28}[a-z0-9]$", options: .regularExpression) != nil,
              client.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil else { return nil }
        self.project = project
        self.client = client
    }

    private static let transport: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.httpMaximumConnectionsPerHost = 3
        return URLSession(configuration: config)
    }()

    private func post(_ address: String, _ body: [String: Any], token: String? = nil) async throws -> Data {
        #if ANYTIME_SOLO
        let began = ProcessInfo.processInfo.systemUptime
        let kind: RequestKind
        if address.hasPrefix("https://identitytoolkit.googleapis.com/") { kind = .auth }
        else if address.hasSuffix("/setNativePush") { kind = .push }
        else if (body["data"] as? [String: Any])?["action"] as? String == "image" { kind = .file }
        else { kind = .api }
        var success = false
        defer {
            let elapsed = Int((ProcessInfo.processInfo.systemUptime - began) * 1000)
            Task { @MainActor [success] in Solo.record(kind, ok: success, ms: elapsed) }
        }
        #endif
        guard let url = URL(string: address) else { throw MemberFailure.network }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await Self.transport.data(for: request, delegate: NoRedirect())
        let status = (response as? HTTPURLResponse)?.statusCode
        guard status == 200 else {
            if status == 429 { throw MemberFailure.busy }
            if status == 401 { throw MemberFailure.session }
            if let status, status >= 500 { throw MemberFailure.network }
            if address.hasSuffix("/mobileLibrary") && (status == 403 || status == 404) { throw MemberFailure.restricted }
            if address.hasSuffix("/signup") { throw status == 409 ? MemberFailure.exists : MemberFailure.signup }
            if address.hasSuffix("/recoverMobileAccount") || address.hasSuffix("/issueMobileRecovery") {
                throw MemberFailure.recovery
            }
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
        #if ANYTIME_SOLO
        success = true
        #endif
        return data
    }

    private func access(_ action: String, _ input: [String: Any], token: String? = nil) async throws -> [String: Any] {
        let data = try await post("https://asia-northeast3-\(project).cloudfunctions.net/\(action)",
                                  ["data": input], token: token)
        guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              json["error"] == nil, let result = json["result"] as? [String: Any] else { throw MemberFailure.network }
        return result
    }

    func image(_ token: String, id: String, index: Int, previous: String?) async throws -> (String?, Data?) {
        guard (0..<10).contains(index) else { throw MemberFailure.restricted }
        var input: [String: Any] = ["action": "image", "id": id, "index": index]
        if let previous { input["etag"] = previous }
        let result = try await access("mobileLibrary", input, token: token)
        let tag = (result["etag"] as? String).flatMap { value in
            value.utf8.count == 32 && value.allSatisfy({ "0123456789abcdef".contains($0) }) ? value : nil
        }
        if result["unchanged"] as? Bool == true {
            guard let tag, tag == previous else { throw MemberFailure.network }
            return (tag, nil)
        }
        guard let encoded = result["image"] as? String, encoded.utf8.count <= 2796204,
              let bytes = Data(base64Encoded: encoded), (1...2097152).contains(bytes.count)
        else { throw MemberFailure.network }
        return (tag, bytes)
    }

    func library(_ token: String, action: String, id: String?) async throws -> LibraryPage {
        if existing { return try await ExistingReads(project, client, token, post).library(action, id) }
        var input = ["action": action]
        if let id { input[action == "search" ? "name" : "id"] = id }
        let data = try await post("https://asia-northeast3-\(project).cloudfunctions.net/mobileLibrary", ["data": input], token: token)
        struct Response: Decodable { let result: LibraryPage }
        let page = try JSONDecoder().decode(Response.self, from: data).result
        if action == "thread" && page.items.first?.id != id { throw MemberFailure.restricted }
        return page
    }

    func friendCall(_ token: String, _ route: String, _ data: [String: Any]) async throws -> Any {
        guard existing, !token.isEmpty, ["getSharedGallery", "searchSharedUsers"].contains(route)
        else { throw MemberFailure.restricted }
        let result = try await post("https://asia-northeast3-\(project).cloudfunctions.net/" + route, ["data": data], token: token)
        guard let body = try JSONSerialization.jsonObject(with: result) as? [String: Any],
              body["error"] == nil, let rows = body["result"] as? [[String: Any]] else { throw MemberFailure.network }
        return rows
    }

    func campusCatalog(_ token: String) async throws -> CampusCatalog {
        guard existing, !token.isEmpty else { throw MemberFailure.restricted }
        _ = try await ExistingReads(project, client, token, post).authorize()
        return try await CampusReader(project: project, token: token, post: post).load()
    }

    func existingImage(_ token: String, id: String, index: Int) async throws -> String {
        guard existing, (0..<10).contains(index) else { throw MemberFailure.restricted }
        return try await ExistingReads(project, client, token, post).imageKey(id, index)
    }

    func libraryWrite(_ token: String, route: String, input: [String: Any]) async throws {
        if let raw = input["imageKeys"] {
            guard route == "createPost", let keys = raw as? [String], keys.count <= 10,
                  Set(keys).count == keys.count,
                  keys.allSatisfy({ $0.range(of: "^board/[a-f0-9-]{36}[.a-z0-9]{0,40}$", options: .regularExpression) != nil })
            else { throw MemberFailure.restricted }
        }
        let result = try await access(route, input, token: token)
        let success: Bool
        switch route {
        case "mobileLibrary": success = result["ok"] as? Bool == true
        case "createPost", "createComment", "createReview": success = (result["id"] as? String)?.isEmpty == false
        case "deletePost", "deleteComment", "deleteReview": success = result["deleted"] as? Bool == true
        case "boardReact", "reportReview": success = ["OK", "DELETED", "ALREADY"].contains(result["status"] as? String ?? "")
        default: success = false
        }
        guard success else { throw MemberFailure.network }
    }

    func push(_ token: String, session: String, device: String?) async throws {
        var input = ["session": session]
        if let device { input["device"] = device }
        let reply = try await access("setNativePush", input, token: token)
        guard reply["ok"] as? Bool == true else { throw MemberFailure.network }
    }

    func signup(_ name: String, password: String, code: String, lat: Double, lng: Double) async throws {
        guard validInput(name, password, password, code, join: true),
              (-90...90).contains(lat), (-180...180).contains(lng) else { throw MemberFailure.signup }
        let result = try await access("signup", ["username": name.trimmingCharacters(in: .whitespacesAndNewlines),
            "password": password, "code": cleanCode(code), "lat": lat, "lng": lng])
        guard result["status"] as? String == "OK" else { throw MemberFailure.signup }
    }

    func issue(_ member: Member, password: String) async throws -> String {
        let fresh = try await login(member.name, password: password)
        guard fresh.uid == member.uid else { throw MemberFailure.session }
        try Task.checkCancellation()
        let result = try await access("issueMobileRecovery", [:], token: fresh.token)
        guard let code = result["code"] as? String,
              code.range(of: "^[A-F0-9]{32}$", options: .regularExpression) != nil else { throw MemberFailure.recovery }
        return code
    }

    func reset(_ name: String, password: String, code: String) async throws {
        guard validInput(name, password, password, code, join: false) else { throw MemberFailure.recovery }
        let result = try await access("recoverMobileAccount", [
            "username": name.trimmingCharacters(in: .whitespacesAndNewlines),
            "password": password, "code": cleanCode(code)])
        guard result["status"] as? String == "OK" else { throw MemberFailure.recovery }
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

    func changePassword(_ member: Member, current: String, next: String) async throws {
        guard !current.isEmpty, (8...128).contains(next.utf16.count), next != current,
              !next.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw MemberFailure.restricted }
        let fresh = try await login(member.name, password: current)
        guard fresh.uid == member.uid else { throw MemberFailure.session }
        try Task.checkCancellation()
        let data = try await post("https://identitytoolkit.googleapis.com/v1/accounts:update?key=" + client,
                                  ["idToken": fresh.token, "password": next, "returnSecureToken": false])
        let result = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard result?["localId"] as? String == member.uid else { throw MemberFailure.network }
    }

    func closeAccount(_ member: Member, password: String) async throws {
        struct Reply: Decodable {
            struct Status: Decodable { let status: String }
            let result: Status
        }
        let fresh = try await login(member.name, password: password)
        guard fresh.uid == member.uid else { throw MemberFailure.session }
        try Task.checkCancellation()
        let url = existing ? "https://asia-northeast3-\(project).cloudfunctions.net/deleteAccount"
            : "https://asia-northeast3-\(project).cloudfunctions.net/deleteMobileAccount"
        let data = try await post(url,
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
        if existing {
            guard change["operation"] as? String == "add", let table = change["table"] as? String,
                  !table.isEmpty, change["id"] == nil else { throw MemberFailure.restricted }
            var input = change
            input["operation"] = nil
            input["table"] = nil
            input["timetableId"] = table
            let response = try await access("addCustomClass", input, token: token)
            guard let id = response["id"] as? String, !id.isEmpty else { throw MemberFailure.network }
            return
        }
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
        if existing {
            guard friend.isEmpty else { throw MemberFailure.denied }
            return try await ExistingReads(project, client, token, post).day(selected)
        }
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

private extension Color {
    init(rgb: Int) {
        self.init(red: Double((rgb >> 16) & 255) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
    }
}

private struct PrivacySummary: View {
    @State var expanded = false
    var body: some View {
        DisclosureGroup("개인정보 처리 안내", isExpanded: $expanded) {
            VStack(alignment: .leading, spacing: 12) {
                Text("회원 인증과 개인 시간표를 위해 아이디·인증 정보·수업 및 설정을 처리합니다. 가입과 자격 갱신에만 위치 확인을 요청합니다. 시간표는 가입 시 비공개입니다.")
                Text("시간표 공유, 기기 보관과 알림은 선택입니다. 내 정보에서 공유와 알림을 끄거나 저장본을 지울 수 있습니다. 위젯에 표시한 시간은 기기를 보는 다른 사람도 볼 수 있습니다.")
                Text("게시글과 댓글은 게시판 회원에게 보입니다. 사진을 선택하면 업로드 전에 크기를 줄입니다. 첨부에 개인정보를 넣지 마세요.")
                Text("인증과 저장에는 Google Firebase를, 첨부 처리에는 Cloudflare를 이용합니다. 원격 알림을 켜면 Google FCM을 사용하며 iPhone에서는 Apple을 통해 전달합니다.")
                Text("내 정보에서 탈퇴하면 계정과 개인 시간표가 삭제됩니다. 게시물·강의평·첨부 등은 남을 수 있으니 먼저 삭제하세요. 열람·정정·삭제·처리정지와 동의 철회는 계정 지원 창구로 요청하세요. 비밀번호와 복구 코드는 보내지 마세요.")
            }
        }
    }
}

struct MemberScreen: View {
    let api: MemberAPI
    @Environment(\.scenePhase) private var phase
    @StateObject private var alerts = Reminders()
    @State private var name = ""
    @State private var password = ""
    @FocusState private var passwordFocused: Bool
    @State private var input = ""
    @State private var friend = ""
    @State private var member: Member?
    @State private var route: Route?
    @State private var courses = false
    @State private var tables: Bool?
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

    private func signIn() {
        guard task == nil else { return }
        guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !password.isEmpty else {
            notice = "아이디와 비밀번호를 입력하세요."
            failure = nil
            return
        }
        passwordFocused = false
        notice = ""
        deleted = false
        load("", secret: password)
    }

    @State private var days = OwnerDays()
    @State private var paused = false

    private func stop(keepDays: Bool = false) {
        paused = false
        if !keepDays { days = OwnerDays() }
        tables = nil
        friendsOpen = false
        calculator = nil
        courses = false
        editing = nil
        changing = false
        task?.cancel()
        task = nil
        plan = nil
        failure = nil
        password = ""
    }

    private func logout() {
        CampusDirectory.clear()
        ChangePush.shared.clear(api: api, member: member)
        tab = 0
        Quick.clear()
        alerts.clear()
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

    private func load(_ target: String, secret: String? = nil, browsing: Bool = false) {
        stop(keepDays: browsing && friend.isEmpty && target.isEmpty && secret == nil)
        friend = target
        task = Task { @MainActor in
            do {
                if let secret {
                    let session = try await api.login(name, password: secret)
                    try Task.checkCancellation()
                    Quick.clear()
                    alerts.clear()
                    member = session
                    Haptics.signal(.confirm)
                    name = ""
                }
                guard let token else { throw MemberFailure.session }
                var budget = PageBudget()
                while !Task.isCancelled {
                    let start = Int(ProcessInfo.processInfo.systemUptime * 1000)
                    let minute = Int(Date().timeIntervalSince1970 / 60)
                    let hit = target.isEmpty ? days.read(day, now: start, minute: minute) : nil
                    let result: Today
                    if let hit { result = hit }
                    else {
                        result = try await api.fetch(token, friend: target, selected: day)
                        try Task.checkCancellation()
                        if target.isEmpty { days.put(result, now: start, minute: minute) }
                    }
                    try Task.checkCancellation()
                    if target.isEmpty { alerts.reconcile(result) }
                    plan = result
                    let wait = hit == nil ? 60000 : days.remaining(Int(ProcessInfo.processInfo.systemUptime * 1000))
                    try await Task.sleep(nanoseconds: UInt64(wait) * 1_000_000)
                    try Task.checkCancellation()
                    days = OwnerDays()
                    plan = nil
                    if api.existing || ProcessInfo.processInfo.isLowPowerModeEnabled || tab != 0 || !result.isToday ||
                        !target.isEmpty || !budget.take() {
                        paused = true
                        task = nil
                        return
                    }
                }
            } catch {
                guard !Task.isCancelled else { return }
                days = OwnerDays()
                if secret != nil && member == nil { Haptics.signal(.reject) }
                let issue = error as? MemberFailure ?? .network
                if (target.isEmpty && issue == .denied) || issue == .eligibility {
                    CampusDirectory.clear()
                    ChangePush.shared.clear(api: api, member: member)
                    Quick.clear()
                    alerts.clear()
                }
                if issue == .session { logout() }
                failure = issue
                task = nil
            }
        }
    }

    @State private var tab = 0

    private var inFlow: Bool {
        token == nil || courses || tables != nil || route != nil || editing != nil || closing || changing
    }

    @ViewBuilder private func classes() -> some View {
        NavigationStack {
            List {
                Section("이번 학기") {
                    if paused { Button("시간표 다시 확인") { load("") } }
                    Button { stop(); tables = true } label: { Label(api.existing ? "이번 학기 시간표 목록" : "시간표 만들기 · 전환", systemImage: "calendar") }
                    if !api.existing { Button { stop(); courses = true } label: { Label("정규 분반 · 강의평", systemImage: "books.vertical") } }
                    if !api.existing, friend.isEmpty, let editor = plan?.editor {
                        Button { Quick.clear(); alerts.clear(); stop(); editing = editor } label: {
                            Label("직접 추가 수업 관리", systemImage: "plus.circle")
                        }
                    }
                }
                if !api.existing { Section("팔로우한 친구") {
                    TextField("친구 아이디", text: $input).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("공개 시간표 보기") {
                        tab = 0
                        load(input.trimmingCharacters(in: .whitespacesAndNewlines))
                    }.disabled(input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                } }
            }.navigationTitle("수업")
        }
    }

    private func profile(_ account: Member) -> some View {
        NavigationStack {
            Form {
                PrivacySummary()
                if paused { Button("시간표 다시 확인") { load("") } }
                ChangeControls(api: api, member: account)
                if friend.isEmpty, let plan {
                    if plan.isToday && plan.editor != nil {
                        Section("기기 저장") { QuickControls(plan: plan) }
                    }
                    if !api.existing, let enabled = plan.sharing {
                        Section("시간표 공유") { Sharing(enabled: enabled, submit: setSharing) }
                    }
                }
                Section("내 계정") {
                    if !api.existing { Button("복구 코드 발급") { stop(); route = .issue } }
                    Button("로그아웃", action: logout)
                    Button("비밀번호 변경") { stop(); route = .change }
                    Button("회원 탈퇴", role: .destructive) { stop(); closing = true }
                }
            }.navigationTitle("내 정보")
                .toolbar { if api.existing { ToolbarItem(placement: .navigationBarLeading) { Button("시간표") { tab = 0; load("") } } } }
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            if let token, friendsOpen {
                FriendDirectory(api: api, token: token) { load("") }
            } else if let token, let calculator {
                StudyTools(api: api, token: token, calculator: calculator) { load("") }
            } else if let account = member, api.existing && tab == 3 && !inFlow {
                profile(account)
            } else if let account = member, !inFlow {
                TabView(selection: $tab) {
                    NavigationStack {
                        content.navigationTitle("시간표")
                            .toolbar {
                                ToolbarItem(placement: .navigationBarTrailing) {
                                    Button { Haptics.signal(.select); tab = 3 } label: {
                                        Label(account.name, systemImage: "person.crop.circle").labelStyle(.titleAndIcon)
                                            .lineLimit(1).privacySensitive()
                                    }.accessibilityLabel("내 정보")
                                }
                            }
                    }.tabItem { Label("시간표", systemImage: "house") }.tag(0)
                    if api.existing {
                        directory(account, 1).tabItem { Label("강의", systemImage: "magnifyingglass") }.tag(1)
                        directory(account, 4).tabItem { Label("교수", systemImage: "person") }.tag(4)
                        directory(account, 5).tabItem { Label("빈 강의실", systemImage: "door.left.hand.open") }.tag(5)
                    } else {
                        classes().tabItem { Label("수업", systemImage: "books.vertical") }.tag(1)
                    }
                    NavigationStack {
                        ScrollView {
                            if tab == 2 && phase != .background {
                                LibraryScreen(api: api, token: account.token, tables: false, switched: {}) { tab = 0 }
                                    .opacity(phase == .active ? 1 : 0)
                                    .padding().textFieldStyle(.roundedBorder)
                            }
                        }.scrollDismissesKeyboard(.interactively).background(page).navigationTitle("익명게시판")
                    }.tabItem { Label("게시판", systemImage: "bubble.left") }.tag(2)
                    if !api.existing {
                        profile(account).tabItem { Label("내 정보", systemImage: "person.crop.circle") }.tag(3)
                    }
                }
                .onChange(of: tab) { next in
                    if member != nil { Haptics.signal(.select) }
                    if next == 2 || (api.existing && [1, 4, 5].contains(next)) { stop() }
                    else if task == nil || (!friend.isEmpty && next != 0) { load("") }
                }
            } else { content }
        }
        #if ANYTIME_SOLO
        .task(id: phase) { if phase == .active { await Solo.observe() } }
        #endif
        .tint(brand)
        .onAppear { Quick.prune() }
        .onChange(of: phase) { state in
            if state == .active { Quick.prune() }
            if state == .background { CampusDirectory.clear(); route = nil; closing = false; stop() }
            else if state == .active && !friendsOpen && calculator == nil && tab != 2 && (!api.existing || tab == 0 || tab == 3) && !courses && tables == nil && route == nil && !closing && editing == nil && token != nil && !changing && task == nil {
                load(friend)
            }
        }
        .onDisappear { logout() }
    }

    @Environment(\.colorScheme) private var scheme
    private var dark: Bool { scheme == .dark }
    private var page: Color { dark ? Color(rgb: 0x0b0f16) : Color(rgb: 0xf5f6f8) }
    private var card: Color { dark ? Color(rgb: 0x161b24) : .white }
    private var brand: Color { dark ? Color(rgb: 0x7aa7e6) : Color(rgb: 0x1e4d8c) }

    private func directory(_ account: Member, _ index: Int) -> some View {
        NavigationStack {
            if tab == index && phase != .background {
                CampusDirectory(api: api, token: account.token, tab: index)
                    .opacity(phase == .active ? 1 : 0)
            }
        }
    }

    private var dayStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 4) {
                ForEach(labels.indices, id: \.self) { index in
                    Button {
                        if day != index || failure != nil || paused {
                            Haptics.signal(.select)
                            day = index
                            load(friend, browsing: true)
                        }
                    } label: {
                        Text(index == 0 ? "오늘" : String(labels[index].prefix(1)))
                            .font(.subheadline.bold()).frame(minWidth: 44, minHeight: 44)
                            .foregroundStyle(day == index ? (dark ? Color.black : .white) : Color.primary)
                            .background(day == index ? brand : Color.clear, in: Capsule())
                    }.buttonStyle(.plain).accessibilityLabel(labels[index])
                        .accessibilityAddTraits(day == index ? .isSelected : [])
                }
            }
        }
    }

    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var privacyOpen = false
    @State private var supportOpen = false
    @State private var friendsOpen = false
    @State private var calculator: Bool?

    @ViewBuilder private var accountLinks: some View {
        Button("개인정보 처리방침") { privacyOpen = true }
            .sheet(isPresented: $privacyOpen) {
                NavigationStack {
                    Form { PrivacySummary(expanded: true) }
                        .navigationTitle("개인정보 처리 안내")
                        .toolbar { Button("닫기") { privacyOpen = false } }
                }
            }
        Button("지원 및 계정 삭제") { supportOpen = true }
            .alert("지원 및 계정 삭제", isPresented: $supportOpen) {
                Button("닫기", role: .cancel) {}
            } message: {
                Text("내 정보에서 비밀번호를 변경하거나 회원 탈퇴를 선택할 수 있어요. 탈퇴 전 남기지 않을 게시글과 첨부를 먼저 삭제하세요. 로그인에 문제가 있으면 스토어의 앱 지원 창구를 이용하세요.")
            }
    }

    private func fieldRow<Content: View>(_ title: String, @ViewBuilder field: () -> Content) -> some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) :
            AnyLayout(HStackLayout(spacing: 10))
        return VStack(spacing: 0) {
            layout {
                Text(title).font(.subheadline.weight(.semibold))
                    .frame(minWidth: 74, alignment: .leading).accessibilityHidden(true)
                field().frame(minHeight: 48).accessibilityLabel(Text(title))
            }.padding(.horizontal, 16).padding(.vertical, 3)
            Divider()
        }
    }

    private func studyLink(_ calc: Bool) -> some View {
        Button {
            stop()
            calculator = calc
        } label: {
            HStack(spacing: 14) {
                Image(systemName: calc ? "plus.forwardslash.minus" : "book")
                    .foregroundStyle(Color.white).frame(width: 36, height: 36)
                    .background(calc ? Color(rgb: 0x0d9488) : brand, in: RoundedRectangle(cornerRadius: 10))
                VStack(alignment: .leading, spacing: 3) {
                    Text(calc ? "학점·과락 계산" : "내 이수과정").font(.callout.bold())
                    Text(calc ? "평점, 기말에서 필요한 점수" : "다음 학기 과목, 남은 학점")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").foregroundStyle(.secondary)
            }.padding(14).contentShape(Rectangle())
        }.buttonStyle(.plain)
    }

    private var loginForm: some View {
        VStack(spacing: 20) {
            VStack(spacing: 9) {
                Text("애").font(.title.bold()).frame(minWidth: 62, minHeight: 62)
                    .foregroundStyle(dark ? Color.black : .white)
                    .background(brand, in: RoundedRectangle(cornerRadius: 18))
                    .accessibilityHidden(true)
                Text("애타").font(.title.bold()).accessibilityAddTraits(.isHeader)
                Text("다시 만나서 반가워요. 로그인하세요.").font(.subheadline).foregroundStyle(.secondary)
            }.multilineTextAlignment(.center)
            VStack(alignment: .leading, spacing: 0) {
                fieldRow("아이디") {
                    TextField("아이디", text: $name)
                        .textContentType(.username).submitLabel(.next).onSubmit { passwordFocused = true }
                }
                fieldRow("비밀번호") {
                    SecureField("비밀번호", text: $password)
                        .textContentType(.password).focused($passwordFocused).submitLabel(.go).onSubmit { signIn() }
                }
                VStack(alignment: .leading, spacing: 10) {
                if !notice.isEmpty { Text(notice) }
                if deleted { Text("회원 탈퇴가 완료되었습니다.") }
                if let failure { Text(failure.rawValue).foregroundStyle(.red) }
                Button(action: signIn) {
                    Text(task == nil ? "로그인" : "로그인 중…").font(.headline)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .foregroundStyle(dark ? Color.black : .white)
                        .background(brand, in: RoundedRectangle(cornerRadius: 12))
                }.buttonStyle(.plain).disabled(task != nil)
                }.padding(16)
            }.textFieldStyle(.plain).background(card, in: RoundedRectangle(cornerRadius: 18))
            ViewThatFits(in: .horizontal) {
                HStack { accountLinks }
                VStack { accountLinks }
            }.font(.subheadline)
            HStack {
                Text("계정이 없나요?").foregroundStyle(.secondary)
                Button("가입하기") { stop(); route = .join }.disabled(task != nil)
            }.font(.subheadline)
            if !api.existing { Button("계정 복구") { stop(); route = .reset }.disabled(task != nil) }
            DisclosureGroup("애타는 어떤 앱인가요?") {
                Text("한 주의 시간표와 공강을 살펴보고 강의와 빈 강의실을 찾을 수 있어요. 게시판은 이용 권한이 있는 회원에게 열립니다.")
                    .padding(.top, 8)
            }.padding().background(card, in: RoundedRectangle(cornerRadius: 14))
        }.buttonStyle(.borderless).controlSize(.large)
    }

    private var content: some View {
        GeometryReader { canvas in
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if courses, let token {
                    CourseScreen(api: api, token: token, changed: { Quick.clear(); alerts.clear() }) { load("") }
                } else if let tables, let token {
                    LibraryScreen(api: api, token: token, tables: tables, switched: { Quick.clear(); alerts.clear() }) { load("") }
                } else if let route {
                    AccessScreen(api: api, member: member, route: route) { message in
                        self.route = nil
                        if route == .change && !message.isEmpty { logout() }
                        deleted = false
                        notice = message
                        if member != nil { load("") }
                    }
                } else if let editing, let token {
                    ClassEditor(api: api, token: token, editor: editing, didSave: { Quick.clear(); alerts.clear() }) { load("") }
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
                    if token == nil {
                        loginForm
                    } else {
                        if !friend.isEmpty { Button("내 시간표 보기") { input = ""; load("") } }
                        if !notice.isEmpty { Text(notice) }
                        if api.existing, let plan, phase == .active {
                            VStack(alignment: .leading, spacing: 12) {
                                Button { stop(); tables = true } label: {
                                    HStack {
                                        Text(plan.tableLabel.isEmpty ? "이번 학기 시간표" : plan.tableLabel).font(.headline)
                                        Image(systemName: "chevron.down").font(.caption)
                                        Spacer()
                                    }.frame(minHeight: 44)
                                }.buttonStyle(.plain)
                                WeeklyGrid(plan: plan, friends: {
                                    stop()
                                    friendsOpen = true
                                }, addClass: {
                                    guard let editor = plan.editor else {
                                        notice = "수업을 추가할 확정 시간표가 없습니다."
                                        return
                                    }
                                    stop()
                                    editing = editor
                                })
                            }.padding(12).background(card, in: RoundedRectangle(cornerRadius: 18))
                        }
                        if api.existing {
                            VStack(spacing: 0) { studyLink(false); Divider(); studyLink(true) }
                                .background(card, in: RoundedRectangle(cornerRadius: 18))
                        }
                        dayStrip
                    }
                    if (token == nil && task == nil) || failure == .network {
                        OfflineAccess()
                        if alerts.pending != nil {
                            Button("예약한 수업 알림 취소") { alerts.clear() }
                        }
                    }
                    if paused { Button("시간표 다시 확인") { load(friend) } }
                    if let failure, token != nil {
                        Text(failure.rawValue)
                        if failure == .eligibility, let token {
                            Reverify(api: api, token: token) { load(friend) }
                            if !api.existing { Sharing(enabled: nil, submit: setSharing) }
                        }
                        if token != nil { Button("다시 시도") { load(friend) } }
                    } else if let plan, phase == .active {
                        if plan.isToday { Text("서울 · " + hm(plan.minute)).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary) }
                        TodayContent(plan: plan)
                        if friend.isEmpty && plan.isToday && plan.editor != nil {
                            DisclosureGroup("수업 알림") { ReminderControls(plan: plan, alerts: alerts) }
                        }
                    } else if task != nil && token != nil { ProgressView("확인 중…") }
                }
            }.padding(16).frame(maxWidth: 600, minHeight: canvas.size.height, alignment: token == nil && route == nil ? .center : .topLeading)
                .frame(maxWidth: .infinity).textFieldStyle(.roundedBorder).buttonStyle(.automatic)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
        }.scrollDismissesKeyboard(.interactively).background(page)
        }
    }
}
#endif
