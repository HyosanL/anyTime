#if !DEBUG
import SwiftUI

struct LibraryScreen: View {
    let api: MemberAPI
    let token: String
    let tables: Bool
    let switched: () -> Void
    let close: () -> Void
    @State private var query = ""
    @State private var board: String?
    @State private var post: String?
    @State private var page: LibraryPage?
    @State private var message = ""
    @State private var error = ""
    @State private var content = ""
    @State private var password = ""
    @State private var target: LibraryItem?
    @State private var report = false
    @State private var attempt = 0
    @State private var write: Task<Void, Never>?

    private var action: String {
        if tables { return "tables" }
        if post != nil { return "thread" }
        return board == nil ? "boards" : "posts"
    }
    private var heading: String {
        switch action {
        case "tables": return "이번 학기 시간표"
        case "boards": return "익명 게시판"
        case "posts": return "최근 글 30개"
        default: return "게시글과 최근 댓글 30개"
        }
    }
    private func reload(_ note: String = "") {
        page = nil
        content = ""
        password = ""
        report = false
        target = nil
        error = ""
        message = note
        attempt += 1
    }

    @MainActor private func refresh() async {
        guard write == nil else { return }
        var budget = PageBudget()
        while !Task.isCancelled && budget.take() {
            do {
                let result = try await api.library(token, action: action, id: post ?? board)
                try Task.checkCancellation()
                page = result
                try await Task.sleep(nanoseconds: 60_000_000_000)
                try Task.checkCancellation()
                page = nil
            } catch {
                guard !Task.isCancelled else { return }
                page = nil
                target = nil
                password = ""
                content = ""
                query = ""
                self.error = (error as? MemberFailure)?.rawValue ?? MemberFailure.network.rawValue
                return
            }
        }
        if !Task.isCancelled {
            target = nil
            report = false
            password = ""
            error = "자동 조회를 쉬고 있습니다. 새로고침하면 다시 볼 수 있어요."
        }
    }

    private func save(_ route: String, _ data: [String: Any], _ note: String) {
        guard write == nil else { return }
        reload()
        write = Task { @MainActor in
            do {
                try await api.libraryWrite(token, route: route, input: data)
                try Task.checkCancellation()
                if tables { switched() }
                if route == "deletePost" || data["action"] as? String == "hide" { post = nil }
                write = nil
                reload(note)
            } catch {
                guard !Task.isCancelled else { return }
                write = nil
                reload("처리 결과를 확인할 수 없습니다. 다시 보내기 전에 목록을 확인해 주세요.")
            }
        }
    }

    @ViewBuilder private func row(_ item: LibraryItem, first: Bool) -> some View {
        if action == "thread" {
            Divider()
            Text(item.title).font(.headline)
            Text(item.detail ?? "")
            if first, let count = item.attachments, count > 0 {
                Attachment(api: api, token: token, post: item.id, count: count).id(item.id)
            }
            if !api.existing && first { Button("게시글 신고") { report = true; target = nil; password = "" } }
            if !api.existing { Button(first ? "게시글 삭제" : "댓글 삭제", role: .destructive) { password = ""; target = item; report = false } }
        } else if item.selected == true {
            Text("확정 · " + item.title)
        } else if tables && api.existing {
            Text(item.title)
        } else {
            Button((tables ? "확정하기 · " : "") + item.title + " " + (item.detail ?? "")) {
                if tables { target = item }
                else {
                    query = ""
                    if board == nil { board = item.id } else { post = item.id }
                    reload()
                }
            }
        }
    }

    @ViewBuilder private func commands(_ page: LibraryPage) -> some View {
        if let target {
            if tables, let semester = page.semester {
                Text(target.title + " 시간표로 전환할까요?")
                Button("전환 확인") {
                    save("mobileLibrary", ["action": "select", "semester": semester, "id": target.id], "확정 시간표를 변경했습니다.")
                }
            } else if let post {
                Text("선택한 항목을 영구 삭제할까요? " + String((target.detail ?? "").prefix(40)))
                SecureField("작성 시 설정한 삭제 암호", text: $password)
                Button("삭제 확인", role: .destructive) {
                    var data = ["postId": post, "postPassword": password]
                    if target.id == post { save("deletePost", data, "삭제했습니다.") }
                    else {
                        data["commentId"] = target.id
                        save("deleteComment", data, "삭제했습니다.")
                    }
                }.disabled(password.isEmpty)
            }
            Button("취소") { self.target = nil; password = "" }
        } else if report, let post {
            Text("이 게시글을 신고할까요?")
            Button("신고 확인") { save("boardReact", ["postId": post, "kind": "report"], "신고를 처리했습니다.") }
            Button("취소") { report = false }
        } else if tables, let semester = page.semester, page.items.count < 5 {
            TextField("시간표 이름", text: $content)
            Button("시간표 만들기") {
                save("mobileLibrary", ["action": "create", "semester": semester, "name": content], "등록했습니다.")
            }.disabled(content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || content.utf16.count > 20)
        } else if let board {
            Text("개인정보·비방·불법 게시물을 올리지 마세요. 계정과 다른 삭제 암호를 따로 보관하세요.")
            TextField(post == nil ? "새 글" : "새 댓글", text: $content, axis: .vertical)
            SecureField("삭제 암호 8~16자", text: $password)
            Button("익명으로 등록") {
                var data = ["content": content, "postPassword": password]
                if let post { data["postId"] = post } else { data["boardId"] = board }
                save(post == nil ? "createPost" : "createComment", data, "등록했습니다.")
            }.disabled(!validPublication(content, password))
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(heading).font(.title.bold()).accessibilityAddTraits(.isHeader)
            Button("내 시간표로 돌아가기", action: close).disabled(write != nil)
            if board != nil {
                Button(post == nil ? "게시판 목록" : "글 목록") {
                    query = ""
                    if post != nil { post = nil } else { board = nil }
                    reload()
                }.disabled(write != nil)
            }
            if !message.isEmpty { Text(message) }
            if !error.isEmpty { Text(error) }
            if write != nil || (page == nil && error.isEmpty) { ProgressView("확인 중…") }
            else { Button("새로고침") { if error.isEmpty { reload() } else { error = ""; attempt += 1 } } }
            if let page {
                if page.items.isEmpty { Text(tables && !api.existing ? "첫 시간표를 만들면 확정 시간표가 됩니다." : "아직 등록된 항목이 없습니다.") }
                if tables && !api.existing { Text("확정 시간표가 내 수업과 공유 화면에 표시됩니다. 공개 설정은 유지됩니다.") }
                if !api.existing && action == "boards" {
                    Button("숨긴 게시글 모두 다시 표시") { save("mobileLibrary", ["action": "unhide"], "숨긴 글을 다시 표시합니다.") }
                }
                if !api.existing, let post {
                    Button("내 목록에서 이 글 숨기기") {
                        save("mobileLibrary", ["action": "hide", "id": post], "게시글을 숨겼습니다.")
                    }
                }
                let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
                let rows = page.items.indices.filter { term.isEmpty || page.items[$0].title.localizedCaseInsensitiveContains(term) }
                if action == "boards" || action == "posts" {
                    HStack {
                        TextField(board == nil ? "게시판 이름 검색" : "최근 글 제목 검색", text: $query)
                            .autocorrectionDisabled().submitLabel(.search)
                        if !query.isEmpty {
                            Button { query = "" } label: { Image(systemName: "xmark.circle.fill") }
                                .accessibilityLabel("검색어 지우기")
                        }
                    }
                    if rows.isEmpty && !page.items.isEmpty { Text("검색 결과가 없습니다.") }
                }
                ForEach(rows, id: \.self) { i in row(page.items[i], first: i == 0) }
                if !api.existing { commands(page) }
                else if !tables { Text("내부 시험 · 열람 전용입니다. 글쓰기, 신고와 첨부는 기존 서비스에서 이용하세요.") }
            }
        }
        .controlSize(.large)
        .fixedSize(horizontal: false, vertical: true)
        .task(id: attempt) { await refresh() }
        .onDisappear { write?.cancel(); query = ""; password = ""; content = ""; page = nil }
    }
}
#endif
