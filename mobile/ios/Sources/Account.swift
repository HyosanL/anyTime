#if !DEBUG
import SwiftUI

struct CloseAccount: View {
    let api: MemberAPI
    let member: Member
    let cancel: () -> Void
    let done: () -> Void
    @State private var password = ""
    @State private var confirm = false
    @State private var operation: Task<Void, Never>?
    @State private var errorText = ""

    private func submit() {
        let secret = password
        password = ""
        errorText = ""
        operation = Task { @MainActor in
            do {
                try await api.closeAccount(member, password: secret)
                try Task.checkCancellation()
                done()
            } catch {
                guard !Task.isCancelled else { return }
                errorText = (error as? MemberFailure)?.rawValue ?? "처리 결과를 확인할 수 없습니다. 다시 로그인해 확인해 주세요."
                operation = nil
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("회원 탈퇴").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
            Text(member.name + " 계정과 개인 시간표가 삭제됩니다. 탈퇴 후에는 복구할 수 없습니다. 익명 글과 강의평은 남을 수 있습니다.")
            SecureField("현재 비밀번호", text: $password)
            Button("취소하고 돌아가기", action: cancel)
            Button("탈퇴 확인", role: .destructive) { confirm = true }
                .disabled(password.isEmpty)
            if operation != nil { ProgressView("처리 중…") }
            if !errorText.isEmpty { Text(errorText) }
        }.disabled(operation != nil)
            .alert("계정을 영구 삭제할까요?", isPresented: $confirm) {
                Button("취소", role: .cancel) {}
                Button("영구 삭제", role: .destructive, action: submit)
            } message: { Text("삭제 후 되돌릴 수 없습니다.") }
            .onDisappear {
                operation?.cancel()
                password = ""
            }
    }
}
#endif
