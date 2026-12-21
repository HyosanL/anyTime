#if !DEBUG
import SwiftUI
import CoreLocation

enum Route: String {
    case change = "비밀번호 변경"
    case join = "회원가입"
    case issue = "복구 코드 발급"
    case reset = "계정 복구"
}

struct AccessScreen: View {
    let api: MemberAPI
    let member: Member?
    let route: Route
    let finish: (String) -> Void
    @StateObject private var location = Reverification()
    @State private var name = ""
    @State private var secret = ""
    @State private var again = ""
    @State private var code = ""
    @State private var issued = ""
    @State private var message = ""
    @State private var operation: Task<Void, Never>?

    @State private var accepted = false
    private var busy: Bool { operation != nil || location.busy }

    private func submit() {
        guard !busy, route != .join || accepted else { return }
        message = ""
        if route == .change && (code.isEmpty || secret == code || secret != again || !(8...128).contains(secret.utf16.count) ||
            secret.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
            message = "현재와 다른 새 비밀번호 8~128자를 두 번 동일하게 입력해 주세요."
            return
        }
        guard route == .change || route == .issue || validInput(name, secret, again, code, join: route == .join) else {
            message = "아이디와 코드 형식, 비밀번호 길이와 일치 여부를 확인해 주세요."
            return
        }
        let password = secret
        let proof = code
        if route == .join {
            location.begin { point in
                accepted = false
                secret = ""
                code = ""
                again = ""
                do {
                    try await api.signup(name, password: password, code: proof, lat: point.latitude, lng: point.longitude)
                    try Task.checkCancellation()
                    finish("가입이 완료되었습니다. 로그인해 주세요.")
                } catch {
                    if !Task.isCancelled { message = (error as? MemberFailure)?.rawValue ?? MemberFailure.network.rawValue }
                }
            }
            return
        }
        secret = ""
        again = ""
        code = ""
        operation = Task { @MainActor in
            defer { operation = nil }
            do {
                if route == .change {
                    guard let member else { throw MemberFailure.session }
                    try await api.changePassword(member, current: proof, next: password)
                    try Task.checkCancellation()
                    finish("변경했습니다. 새 비밀번호로 다시 로그인해 주세요.")
                } else if route == .issue {
                    guard let member else { throw MemberFailure.session }
                    let result = try await api.issue(member, password: password)
                    try Task.checkCancellation()
                    issued = result
                } else {
                    try await api.reset(name, password: password, code: proof)
                    try Task.checkCancellation()
                    finish("새 비밀번호로 로그인하고 복구 코드를 다시 발급해 주세요.")
                }
            } catch {
                if !Task.isCancelled { message = (error as? MemberFailure)?.rawValue ?? MemberFailure.network.rawValue }
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(route.rawValue).font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
            if !issued.isEmpty {
                Text("한 번만 표시됩니다. 안전한 곳에 따로 보관하세요. 다른 사람이나 운영자에게 보내지 마세요.")
                Text(issued).font(.title2.monospaced()).privacySensitive()
                Button("보관 완료") { issued = ""; finish("") }
            } else {
                switch route {
                case .change:
                    Text("현재 비밀번호로 본인을 확인한 후 변경합니다. 저장되면 이 기기에서 로그아웃됩니다.")
                case .join:
                    Text("계정 생성·인증에 아이디와 비밀번호를 사용하고 가입 코드는 자격 확인에 사용합니다. 아이디와 인증 정보는 탈퇴 또는 장기 미인증 정리까지 유지합니다. 입력하지 않으면 가입할 수 없습니다.")
                    LocationChoice(accepted: $accepted)
                case .reset:
                    Text("미리 발급받은 일회용 코드를 사용합니다. 이전 세션은 종료됩니다. 코드가 없으면 지원팀에 문의하세요. 비밀번호와 코드는 보내지 마세요.")
                case .issue:
                    Text("현재 비밀번호로 확인합니다. 새 코드는 90일간 한 번만 사용할 수 있고 이전 코드는 즉시 만료됩니다.")
                }
                if route != .join && route != .change { Text("계정 지원 · rokafaapp@gmail.com") }
                Button("돌아가기") { finish("") }
                if route == .change {
                    SecureField("현재 비밀번호", text: $code).textContentType(.password)
                } else if route != .issue {
                    TextField("아이디 · 영문, 숫자, 밑줄 3~20자", text: $name)
                    SecureField(route == .join ? "가입 코드" : "복구 코드", text: $code)
                }
                SecureField(route == .issue ? "현재 비밀번호" : "새 비밀번호 · 8~128자", text: $secret)
                if route != .issue { SecureField("비밀번호 확인", text: $again) }
                if !message.isEmpty { Text(message) }
                if !location.message.isEmpty { Text(location.message) }
                Button(route == .change ? "비밀번호 변경 후 로그아웃" : route == .join ? "현재 위치 확인 후 가입" :
                    (route == .issue ? "기존 코드 폐기 후 발급" : "비밀번호 재설정"), action: submit)
                    .disabled(secret.isEmpty || (route == .join && !accepted))
                if busy { ProgressView("처리 중…") }
            }
        }.disabled(busy)
            .onDisappear {
                operation?.cancel()
                location.cancel()
                secret = ""
                again = ""
                code = ""
                issued = ""
            }
    }
}
#endif
