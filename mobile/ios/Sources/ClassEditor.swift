#if !DEBUG
import SwiftUI

struct ClassEditor: View {
    let api: MemberAPI
    let token: String
    let editor: EditableDay
    let didSave: () -> Void
    let finish: () -> Void
    @State private var weekday: Int?
    @State private var selected: CustomClass?
    @State private var title = ""
    @State private var room = ""
    @State private var start = ""
    @State private var end = ""
    @State private var confirm = false
    @State private var errorText = ""
    @State private var task: Task<Void, Never>?

    private func choose(_ row: CustomClass?) {
        selected = row
        title = row?.title ?? ""
        room = row?.room ?? ""
        start = row.map { hm($0.startMin) } ?? ""
        end = row.map { hm($0.endMin) } ?? ""
        errorText = ""
    }

    private func submit(remove: Bool) {
        guard task == nil else { return }
        let draft = remove ? nil : ClassDraft(title: title, room: room, start: start, end: end)
        errorText = ""
        task = Task { @MainActor in
            do {
                var data = try editor.change(selected, draft: draft)
                if api.existing { data["day"] = weekday ?? editor.day }
                try await api.edit(token, change: data)
                try Task.checkCancellation()
                if api.existing { didSave() }
                finish()
            } catch {
                guard !Task.isCancelled else { return }
                if error is ScheduleError {
                    errorText = "수업 이름과 시작·종료 시각을 확인해 주세요."
                } else {
                    errorText = (error as? MemberFailure)?.rawValue ?? "시간표로 돌아가 저장 결과를 확인해 주세요."
                }
                task = nil
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(api.existing ? "직접 추가" : ["월", "화", "수", "목", "금", "토", "일"][editor.day - 1] + "요일 · 직접 추가 수업")
                .font(.title.bold()).accessibilityAddTraits(.isHeader)
            Text("이번 학기 확정 시간표에 반영됩니다. 공개 중이면 나를 팔로우하는 회원도 볼 수 있습니다.")
            Button("저장하지 않고 돌아가기", action: finish)
            ForEach(editor.items.sorted { $0.startMin < $1.startMin }) { row in
                Button(hm(row.startMin) + " · " + row.title + " 수정") { choose(row) }
            }
            if selected != nil { Button("새 수업 입력") { choose(nil) } }
            Text(selected == nil ? "새 수업" : "수업 수정").font(.headline)
            if api.existing {
                Picker("요일", selection: Binding(get: { weekday ?? editor.day }, set: { weekday = $0 })) {
                    ForEach(1...7, id: \.self) { value in Text(weekdaysKR[value - 1] + "요일").tag(value) }
                }
            }
            TextField("수업 이름", text: $title)
            TextField("강의실 · 선택", text: $room)
            TextField("시작 · 예시 09:00", text: $start)
            TextField("종료 · 예시 09:50", text: $end)
            if !errorText.isEmpty { Text(errorText) }
            Button("저장") { submit(remove: false) }
            if selected != nil { Button("수업 삭제", role: .destructive) { confirm = true } }
            if task != nil { ProgressView("처리 중…") }
        }.disabled(task != nil)
            .alert("선택한 수업을 삭제할까요?", isPresented: $confirm) {
                Button("취소", role: .cancel) {}
                Button("삭제", role: .destructive) { submit(remove: true) }
            } message: { Text(selected?.title ?? "") }
            .onDisappear { task?.cancel() }
    }
}
#endif
