#if !DEBUG
import SwiftUI

struct Sharing: View {
    let enabled: Bool?
    let submit: (Bool) -> Void
    @State private var confirm = false

    var body: some View {
        if let enabled { Text(enabled ? "내 시간표 · 공개 중" : "내 시간표 · 비공개") }
        Button(enabled == false ? "내 시간표 공개하기" : "내 시간표 비공개로 전환") {
            if enabled == false { confirm = true }
            else { submit(false) }
        }.alert("내 시간표를 공개할까요?", isPresented: $confirm) {
            Button("취소", role: .cancel) {}
            Button("공개하기") { submit(true) }
        } message: {
            Text("나를 팔로우하는 회원이 이번 학기 확정 시간표와 직접 추가한 수업, 강의실을 볼 수 있습니다. 기기에서 강의실을 숨겨도 공유됩니다.")
        }
    }
}
#endif
