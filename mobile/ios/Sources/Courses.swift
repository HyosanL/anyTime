#if !DEBUG
import SwiftUI

struct CourseScreen: View {
    let api: MemberAPI
    let token: String
    let changed: () -> Void
    let close: () -> Void
    @State private var query = ""
    @State private var prefix = ""
    @State private var subject: LibraryItem?
    @State private var reviews = false
    @State private var page: LibraryPage?
    @State private var selected: LibraryItem?
    @State private var action = ""
    @State private var stars = 0
    @State private var comment = ""
    @State private var password = ""
    @State private var note = ""
    @State private var attempt = 0
    @State private var write: Task<Void, Never>?

    private func clear() {
        selected = nil
        action = ""
        stars = 0
        comment = ""
        password = ""
    }

    private func reload(_ message: String = "") {
        clear()
        page = nil
        note = message
        attempt += 1
    }

    @MainActor private func load() async {
        guard write == nil, !prefix.isEmpty else { return }
        var previous: String?
        do {
            var budget = PageBudget()
            while !Task.isCancelled && budget.take() {
                let route = subject == nil ? "search" : (reviews ? "reviews" : "sections")
                let result = try await api.library(token, action: route, id: subject?.id ?? prefix)
                try Task.checkCancellation()
                if let previous, previous != result.table { clear() }
                previous = result.table
                page = result
                try await Task.sleep(nanoseconds: 60_000_000_000)
                try Task.checkCancellation()
                page = nil
            }
            if !Task.isCancelled {
                selected = nil
                action = ""
                password = ""
                note = "자동 조회를 쉬고 있습니다. 새로고침하면 다시 볼 수 있어요."
            }
        } catch {
            guard !Task.isCancelled else { return }
            clear()
            page = nil
            note = "조회할 수 없습니다. 로그인과 자격을 확인해 주세요."
        }
    }

    private func submit(_ item: LibraryItem, page: LibraryPage) {
        guard write == nil else { return }
        var data: [String: Any] = ["id": item.id]
        var route = action
        switch action {
        case "enroll", "drop":
            guard let table = page.table, !table.isEmpty else { return }
            data["action"] = action
            data["table"] = table
            route = "mobileLibrary"
        case "createReview":
            guard let course = item.course else { return }
            data = ["courseCode": course.courseCode, "year": course.year, "term": course.term,
                    "sectionNo": course.sectionNo, "overall": stars, "courseComment": comment, "postPassword": password]
        case "deleteReview": data["postPassword"] = password
        case "reportReview": break
        default: return
        }
        reload()
        write = Task { @MainActor in
            do {
                try await api.libraryWrite(token, route: route, input: data)
                try Task.checkCancellation()
                if route == "mobileLibrary" { changed() }
                write = nil
                reload("처리했습니다.")
            } catch {
                guard !Task.isCancelled else { return }
                write = nil
                reload("처리 결과와 시간 중복, 자격 또는 삭제 암호를 확인해 주세요.")
            }
        }
    }

    @ViewBuilder private func confirmation(_ item: LibraryItem, _ page: LibraryPage) -> some View {
        Text(item.title).font(.headline)
        switch action {
        case "enroll": Text("확정 시간표에 추가할까요? 기존 공유 범위가 유지됩니다.")
        case "drop": Text("분반을 뺄까요? 보유 기간이 초기화되고 공개 시간표에 반영됩니다.")
        case "reportReview": Text("이 강의평을 신고할까요?")
        case "deleteReview":
            Text("이 강의평을 영구 삭제할까요?")
            SecureField("작성 시 설정한 삭제 암호", text: $password)
        default:
            Text("확정 시간표 보유 기간을 서버에서 확인합니다. 개인정보나 비방을 담지 마세요.")
            Picker("종합 별점", selection: $stars) {
                Text("미선택").tag(0)
                ForEach(1...5, id: \.self) { score in Text("\(score)점").tag(score) }
            }
            TextField("수업 후기", text: $comment, axis: .vertical)
            SecureField("별도 삭제 암호 8~16자", text: $password)
        }
        Button("확인") { submit(item, page: page) }
            .disabled((action == "createReview" && (stars == 0 || !validPublication(comment, password))) ||
                      (action == "deleteReview" && password.isEmpty))
        Button("취소") { clear() }
    }

    @ViewBuilder private func row(_ item: LibraryItem, _ page: LibraryPage) -> some View {
        Divider()
        if subject == nil {
            Button(item.title + " · " + item.id) { subject = item; reload() }
        } else {
            Text(item.title).font(.headline)
            Text(item.detail ?? "")
            if reviews {
                Button("강의평 신고") { selected = item; action = "reportReview" }
                Button("강의평 삭제") { selected = item; action = "deleteReview" }
            } else if page.table?.isEmpty == false {
                if item.selected == true {
                    Button("분반 빼기") { selected = item; action = "drop" }
                    Button("강의평 작성") { selected = item; action = "createReview" }
                } else {
                    Button("분반 담기") { selected = item; action = "enroll" }
                }
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(subject?.title ?? "정규 수업과 강의평").font(.title.bold()).accessibilityAddTraits(.isHeader)
            Button("내 시간표로 돌아가기", action: close).disabled(write != nil)
            if subject == nil {
                TextField("과목명 앞부분", text: $query)
                Button("과목 검색 · 최대 25개") {
                    prefix = query.trimmingCharacters(in: .whitespacesAndNewlines)
                    reload()
                }.disabled(query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || query.utf16.count > 20)
            } else {
                Button("검색 결과") { subject = nil; reviews = false; reload() }.disabled(write != nil)
                Button(reviews ? "이번 학기 분반 보기" : "최근 강의평 보기") {
                    reviews.toggle()
                    reload()
                }.disabled(write != nil)
            }
            if !note.isEmpty { Text(note) }
            if let page {
                if page.items.isEmpty { Text("결과가 없습니다.") }
                if page.table == "" { Text("먼저 이번 학기 시간표를 만들고 확정하세요.") }
                if let selected { confirmation(selected, page) }
                else { ForEach(page.items, id: \.id) { item in row(item, page) } }
            } else if write != nil || (!prefix.isEmpty && note.isEmpty) { ProgressView("확인 중…") }
            else if !prefix.isEmpty { Button("새로고침") { note = ""; attempt += 1 } }
        }
        .task(id: attempt) { await load() }
        .onDisappear { write?.cancel(); clear(); page = nil }
    }
}
#endif
