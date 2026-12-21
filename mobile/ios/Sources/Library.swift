#if !DEBUG
import SwiftUI
import PhotosUI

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

    @State private var selection: PhotosPickerItem?
    @State private var photo: BoardPhoto?
    @State private var preview: UIImage?
    @State private var composing = false
    @State private var photoError = ""
    @State private var uploading = false

    private func clearPhoto() {
        selection = nil
        photo = nil
        preview = nil
        photoError = ""
    }

    @MainActor private func prepareSelection() async {
        guard let selection else { return }
        do {
            guard let result = try await selection.loadTransferable(type: BoardPhoto.self)
            else { throw MemberFailure.network }
            try Task.checkCancellation()
            guard self.selection == selection else { return }
            guard let thumbnail = UIImage(data: result.thumb) else { throw MemberFailure.network }
            preview = thumbnail
            photo = result
            photoError = ""
        } catch {
            guard !Task.isCancelled, self.selection == selection else { return }
            photoError = "사진을 준비하지 못했습니다. 40MB·5천만 화소 이하의 JPEG, HEIC, PNG 또는 WebP를 다시 선택하세요."
        }
        self.selection = nil
    }

    @ViewBuilder private var photoControls: some View {
        if photo != nil {
            if let preview {
                Image(uiImage: preview).resizable().scaledToFit().frame(maxHeight: 180)
                    .accessibilityLabel("첨부할 사진 미리보기").privacySensitive()
            }
            Button("사진 빼기", role: .destructive) { clearPhoto() }
        } else if selection != nil {
            ProgressView("사진을 준비하는 중…")
            Button("사진 준비 취소") { clearPhoto() }
        } else {
            PhotosPicker(selection: $selection, matching: .images, preferredItemEncoding: .current) {
                Label("사진 한 장 선택", systemImage: "photo")
            }
        }
        if !photoError.isEmpty { Text(photoError) }
        Text("등록할 때만 위치 등 원본 정보를 뺀 JPEG와 미리보기를 전송합니다. 사진에 얼굴이나 개인정보가 보이지 않는지 확인하세요.")
            .font(.footnote).foregroundStyle(.secondary)
    }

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
        clearPhoto()
        composing = false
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
                guard write == nil else { return }
                if let target, !result.items.contains(where: { $0.id == target.id }) {
                    self.target = nil
                    password = ""
                }
                page = result
                try await Task.sleep(nanoseconds: 60_000_000_000)
                try Task.checkCancellation()
                page = nil
            } catch {
                guard !Task.isCancelled else { return }
                page = nil
                target = nil
                if (error as? MemberFailure) != .network && !(error is URLError) {
                    clearPhoto()
                    content = ""
                }
                password = ""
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
        guard selection == nil else { return }
        uploading = route == "createPost" && photo != nil
        password = ""
        message = ""
        page = nil
        attempt += 1
        write = Task { @MainActor in
            do {
                try Task.checkCancellation()
                var input = data
                if route == "createPost", let photo, let board {
                    // The upload worker checks the token only. Recheck active membership,
                    // the community switch and board visibility before sending any pixels.
                    let visible = try await api.library(token, action: "boards", id: nil)
                    try Task.checkCancellation()
                    guard visible.items.contains(where: { $0.id == board }) else { throw MemberFailure.restricted }
                    let key = try await BoardFiles.upload(photo, token: token)
                    try Task.checkCancellation()
                    input["imageKeys"] = [key]
                }
                uploading = false
                try Task.checkCancellation()
                try await api.libraryWrite(token, route: route, input: input)
                try Task.checkCancellation()
                Haptics.signal(.confirm)
                if route == "createPost" { query = "" }
                if tables { switched() }
                if route == "deletePost" || data["action"] as? String == "hide" { post = nil }
                write = nil
                reload(note)
            } catch {
                guard !Task.isCancelled else { return }
                write = nil
                Haptics.signal(.reject)
                let denied = (error as? MemberFailure).map { [MemberFailure.restricted, .session, .eligibility, .denied].contains($0) } ?? false
                if denied {
                    uploading = false
                    reload("권한을 확인할 수 없습니다. 회원 자격과 로그인을 확인해 주세요.")
                } else if uploading {
                    uploading = false
                    message = "사진 전송을 확인할 수 없어 글을 등록하지 않았습니다. 삭제 암호를 다시 입력해 재시도하거나 사진을 빼세요."
                    attempt += 1
                } else if route == "createPost" || route == "createComment" {
                    message = "등록 여부를 확인할 수 없습니다. 중복 등록을 피하려면 목록을 확인한 후 삭제 암호를 다시 입력해 주세요."
                    attempt += 1
                } else {
                    reload("처리 결과를 확인할 수 없습니다. 다시 보내기 전에 목록을 확인해 주세요.")
                }
            }
        }
    }

    @ViewBuilder private func row(_ item: LibraryItem, first: Bool, page: LibraryPage) -> some View {
        if action == "thread" {
            Divider()
            Text(item.title).font(.headline)
            Text(item.detail ?? "")
            if first, let count = item.attachments, count > 0, !api.existing || BoardFiles.origin != nil {
                Attachment(api: api, token: token, post: item.id, count: count).id(item.id)
            }
            if (first && report) || target?.id == item.id {
                commands(page)
            } else {
                if first { Button("게시글 신고") { report = true; target = nil; password = "" } }
                Button(first ? "게시글 삭제" : "댓글 삭제", role: .destructive) { password = ""; target = item; report = false }
            }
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
                .lineLimit(2...8).privacySensitive()
            if post == nil, BoardFiles.origin != nil { photoControls }
            SecureField("삭제 암호 8~16자", text: $password)
            Button("익명으로 등록") {
                var data = ["content": content, "postPassword": password]
                if let post { data["postId"] = post } else { data["boardId"] = board }
                save(post == nil ? "createPost" : "createComment", data, "등록했습니다.")
            }.buttonStyle(.borderedProminent).disabled(selection != nil || !validPublication(content, password))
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
            if uploading {
                ProgressView("권한 확인 및 사진 전송 중…")
                Button("전송 취소") {
                    write?.cancel()
                    write = nil
                    uploading = false
                    message = "글 등록을 취소했습니다. 이미 전송된 사진은 서버에 남을 수 있습니다."
                    attempt += 1
                }
            } else if write != nil || (page == nil && error.isEmpty) { ProgressView("확인 중…") }
            else { Button("새로고침") { error = ""; page = nil; attempt += 1 } }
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
                if action == "posts" {
                    if composing {
                        commands(page)
                        Button("작성 취소", role: .cancel) { clearPhoto(); content = ""; password = ""; composing = false }
                    } else {
                        Button { composing = true } label: { Label("새 글 쓰기", systemImage: "square.and.pencil") }
                    }
                }
                let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
                let rows = page.items.indices.filter { term.isEmpty || page.items[$0].title.localizedCaseInsensitiveContains(term) }
                if action == "boards" || action == "posts" {
                    HStack {
                        TextField(board == nil ? "게시판 이름 검색" : "최근 글 제목 검색", text: $query)
                            .autocorrectionDisabled().submitLabel(.search)
                        if !query.isEmpty {
                            Button { query = "" } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .frame(minWidth: 44, minHeight: 44)
                                    .contentShape(Rectangle())
                            }.buttonStyle(.borderless).accessibilityLabel("검색어 지우기")
                        }
                    }
                    if rows.isEmpty && !page.items.isEmpty { Text("검색 결과가 없습니다.") }
                }
                ForEach(rows, id: \.self) { i in row(page.items[i], first: i == 0, page: page) }
                if (tables && !api.existing) || (post != nil && target == nil && !report) { commands(page) }
            }
        }
        .controlSize(.large)
        .fixedSize(horizontal: false, vertical: true)
        .task(id: attempt) { await refresh() }
        .task(id: selection) { await prepareSelection() }
        .onDisappear {
            write?.cancel()
            write = nil
            uploading = false
            clearPhoto()
            composing = false
            query = ""; password = ""; content = ""; page = nil; target = nil
        }
    }
}
#endif
