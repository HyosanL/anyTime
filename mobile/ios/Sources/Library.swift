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
    @State private var boardTitle = ""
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

    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var size
    @FocusState private var searchingField: Bool
    @State private var searching = false
    @State private var favorites: Set<String>?
    private var hot: Bool { api.existing && board == "" }
    private var directory: BoardDirectory { BoardDirectory(project: api.project, token: token) }
    private var border: Color { scheme == .dark ? Color(red: 0.141, green: 0.173, blue: 0.22) : Color(red: 0.894, green: 0.91, blue: 0.933) }
    private var card: Color { scheme == .dark ? Color(red: 0.086, green: 0.106, blue: 0.141) : .white }
    private var panel: some View {
        RoundedRectangle(cornerRadius: 20).fill(card).overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(border))
    }
    private func toggle(_ item: LibraryItem, remove: Bool) {
        guard api.existing, action == "boards", write == nil else { return }
        page = nil
        attempt += 1
        write = Task { @MainActor in
            do {
                try await directory.toggle(item.id, remove: remove)
                try Task.checkCancellation()
                write = nil
                reload()
            } catch {
                guard !Task.isCancelled else { return }
                write = nil
                reload("즐겨찾기 변경 여부를 확인하지 못했습니다.")
            }
        }
    }
    private var search: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary).accessibilityHidden(true)
            TextField(board == nil ? "최근 게시판 40개 검색" : "최근 글 제목 검색", text: $query)
                .textFieldStyle(.plain).autocorrectionDisabled().submitLabel(.search)
                .focused($searchingField).onSubmit { searchingField = false }.frame(minHeight: 44)
            if !query.isEmpty { clearSearch }
        }
        .padding(.leading, 14).padding(.trailing, 4)
        .background(card, in: Capsule()).overlay(Capsule().strokeBorder(searchingField ? Color.accentColor : border).allowsHitTesting(false))
        .contentShape(Capsule()).onTapGesture { searchingField = true }
    }
    private var hotLink: some View {
        Button {
            query = ""; boardTitle = "HOT 게시판"; board = ""; reload()
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("HOT 게시판").font(.callout.bold()).foregroundStyle(scheme == .dark ? Color.orange : Color(red: 0.64, green: 0.32, blue: 0.016))
                    Text("지금 가장 화제인 글 모아보기").font(.footnote).foregroundStyle(.secondary)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(.secondary)
            }
            .padding(.horizontal, 16).padding(.vertical, 14)
            .background(scheme == .dark ? Color.orange.opacity(0.12) : Color(red: 0.992, green: 0.953, blue: 0.89))
            .contentShape(Rectangle())
        }.buttonStyle(.plain)
    }
    @ViewBuilder private func directoryRows(_ page: LibraryPage) -> some View {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = page.items.filter { term.isEmpty || $0.title.localizedCaseInsensitiveContains(term) }
        let stars = favorites ?? []
        let rows = board == nil ? matches.filter { stars.contains($0.id) } + matches.filter { !stars.contains($0.id) } : matches
        if board == nil {
            Text("게시판 목록").font(.headline.bold()).padding(.leading, 4).padding(.top, 10).accessibilityAddTraits(.isHeader)
        }
        VStack(spacing: 0) {
            if board == nil && api.existing { hotLink; Divider() }
            if rows.isEmpty {
                Text(!term.isEmpty ? "검색 결과가 없습니다." : board == nil ? "아직 게시판이 없습니다." : hot ? "아직 글이 없습니다." : "아직 글이 없습니다. 첫 글을 남겨보세요.")
                    .foregroundStyle(.secondary).padding(.vertical, 28).frame(maxWidth: .infinity)
            }
            ForEach(rows, id: \.id) { item in
                if item.id != rows.first?.id { Divider() }
                HStack(spacing: 0) {
                    Button {
                        query = ""
                        if board == nil { boardTitle = item.title; board = item.id } else { post = item.id }
                        reload()
                    } label: {
                        HStack(spacing: 11) {
                            if board == nil {
                                Text(String(item.title.trimmingCharacters(in: .whitespacesAndNewlines).first ?? "#"))
                                    .font(.subheadline.bold()).foregroundStyle(Color.accentColor)
                                    .frame(minWidth: 30, minHeight: 30)
                                    .background(Color.accentColor.opacity(0.1), in: RoundedRectangle(cornerRadius: 14))
                                    .accessibilityHidden(true)
                            }
                            VStack(alignment: .leading, spacing: 4) {
                                Text(item.title.isEmpty ? "(제목 없음)" : item.title)
                                    .font(.subheadline.weight(.semibold)).lineLimit(size.isAccessibilitySize ? nil : 1)
                                if let detail = item.detail, !detail.isEmpty {
                                    Text(detail).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 13).frame(minHeight: 56).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                    if board == nil {
                        if favorites != nil, item.id.range(of: #"\A[\p{L}\p{N}_()-][\p{L}\p{N}_.()-]{0,127}\z"#, options: .regularExpression) != nil {
                            let on = stars.contains(item.id)
                            Button { toggle(item, remove: on) } label: {
                                Image(systemName: on ? "star.fill" : "star").foregroundStyle(on ? Color.orange : Color.secondary)
                                    .frame(width: 44, height: 44).contentShape(Rectangle())
                            }.buttonStyle(.plain).accessibilityLabel(item.title + (on ? " 즐겨찾기 해제" : " 즐겨찾기 추가"))
                        }
                        Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(.secondary).accessibilityHidden(true)
                    }
                }.padding(.horizontal, 16)
            }
        }.background(panel).clipShape(RoundedRectangle(cornerRadius: 20))
        if board != nil {
            Button(searching ? "검색 닫기" : "최근 글 제목 검색") {
                query = ""; searching.toggle()
            }.frame(minHeight: 44)
        }
    }

    private var action: String {
        if tables { return "tables" }
        if post != nil { return "thread" }
        return board == nil ? "boards" : "posts"
    }
    private func reload(_ note: String = "") {
        searchingField = false
        searching = false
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
                let result: LibraryPage
                var stars: Set<String>?
                if hot && action == "posts" {
                    _ = try await api.library(token, action: "boards", id: nil)
                    try Task.checkCancellation()
                    result = try await directory.hot()
                } else {
                    result = try await api.library(token, action: action, id: post ?? board)
                    try Task.checkCancellation()
                    if api.existing && action == "boards" {
                        do { stars = try await directory.favorites() }
                        catch MemberFailure.network { stars = nil }
                        catch is URLError { stars = nil }
                    }
                }
                try Task.checkCancellation()
                guard write == nil else { return }
                if let target, !result.items.contains(where: { $0.id == target.id }) {
                    self.target = nil
                    password = ""
                }
                favorites = stars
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

    private func cancelDraft() {
        clearPhoto()
        content = ""
        password = ""
        composing = false
    }

    @ViewBuilder private func editor(_ page: LibraryPage) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            commands(page)
            Button("작성 취소", role: .cancel) { cancelDraft() }
                .frame(minHeight: 44)
        }
        .padding(16).background(panel)
    }

    private func more(_ item: LibraryItem, first: Bool) -> some View {
        Menu {
            if first {
                if !api.existing, let post {
                    Button("내 목록에서 이 글 숨기기") {
                        save("mobileLibrary", ["action": "hide", "id": post], "게시글을 숨겼습니다.")
                    }
                }
                Button("게시글 신고") { password = ""; report = true; target = nil }
            }
            Button(first ? "게시글 삭제" : "댓글 삭제", role: .destructive) {
                password = ""; target = item; report = false
            }
        } label: {
            Image(systemName: "ellipsis").frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .accessibilityLabel(first ? "게시글 더보기" : "댓글 더보기")
    }

    @ViewBuilder private func row(_ item: LibraryItem, first: Bool, page: LibraryPage) -> some View {
        if action == "thread" {
            let reply = !first && item.title == "답글"
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    if reply { Image(systemName: "arrow.turn.down.right").foregroundStyle(.secondary).accessibilityHidden(true) }
                    if first {
                        Text(item.title.isEmpty ? "게시글" : item.title).font(.title3.bold()).accessibilityAddTraits(.isHeader)
                    } else {
                        Text(item.title).font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 4)
                    more(item, first: first)
                }
                Text(item.detail ?? "").font(first ? .body : .callout).lineSpacing(4)
                if first, let count = item.attachments, count > 0, !api.existing || BoardFiles.origin != nil {
                    Attachment(api: api, token: token, post: item.id, count: count).id(item.id)
                }
                if (first && report) || target?.id == item.id {
                    VStack(alignment: .leading, spacing: 10) { commands(page) }.buttonStyle(.bordered)
                }
            }
            .padding(.leading, reply ? 16 : 0).padding(.horizontal, 16).padding(.bottom, 12)
            .padding(.top, first ? 8 : 0).frame(maxWidth: .infinity, alignment: .leading)
            .background { if first { panel } }
            if first {
                HStack {
                    Text("댓글 " + String(page.items.count - 1)).font(.headline.bold()).accessibilityAddTraits(.isHeader)
                    Spacer()
                    if !composing && target == nil && !report {
                        Button("댓글 쓰기") { composing = true }.frame(minHeight: 44)
                    }
                }.frame(minHeight: 44)
                if composing && target == nil && !report { editor(page) }
            }
        } else if tables {
            if item.selected == true { Text("확정 · " + item.title) }
            else if api.existing { Text(item.title) }
            else { Button("확정하기 · " + item.title) { target = item } }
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
            Text("개인정보·비방·불법 게시물을 올리지 마세요. 계정과 다른 삭제 암호를 따로 보관하세요.").font(.footnote).foregroundStyle(.secondary)
            TextField(post == nil ? "무슨 생각을 하고 있나요?" : "댓글을 입력하세요", text: $content, axis: .vertical)
                .lineLimit(2...8).privacySensitive()
            if post == nil, BoardFiles.origin != nil { photoControls }
            SecureField("삭제 암호 8~16자", text: $password)
            Button(post == nil ? "글 등록" : "등록") {
                var data = ["content": content, "postPassword": password]
                if let post { data["postId"] = post } else { data["boardId"] = board }
                save(post == nil ? "createPost" : "createComment", data, "등록했습니다.")
            }.buttonStyle(.borderedProminent).disabled(selection != nil || !validPublication(content, password))
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if tables {
                Text("이번 학기 시간표").font(.title.bold()).accessibilityAddTraits(.isHeader)
                Button("내 시간표로 돌아가기", action: close).disabled(write != nil)
            }
            HStack(spacing: 8) {
                if board != nil {
                    Button {
                        query = ""
                        if post != nil { post = nil } else { board = nil; boardTitle = "" }
                        reload()
                    } label: {
                        Image(systemName: "chevron.backward").frame(width: 44, height: 44).contentShape(Rectangle())
                    }.disabled(write != nil).accessibilityLabel(post == nil ? "게시판 목록" : "글 목록")
                    Text(post == nil ? boardTitle : "게시글").font(.headline).lineLimit(1)
                        .frame(maxWidth: .infinity).accessibilityAddTraits(.isHeader)
                } else if !tables { search }
                if write == nil && ((page != nil && !composing) || !error.isEmpty) {
                    Button { error = ""; page = nil; attempt += 1 } label: {
                        Image(systemName: "arrow.clockwise").frame(width: 44, height: 44)
                    }.accessibilityLabel("새로고침")
                }
                if action == "posts", !hot, page != nil {
                    Button(composing ? "닫기" : "글쓰기") {
                        if composing { cancelDraft() } else { composing = true }
                    }.frame(minHeight: 44)
                }
            }.buttonStyle(.borderless)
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
            if let page {
                if tables && !api.existing { Text("확정 시간표가 내 수업과 공유 화면에 표시됩니다. 공개 설정은 유지됩니다.") }
                if action == "boards" || action == "posts" {
                    if action == "posts" && !hot && composing { editor(page) }
                    if searching { search }
                    directoryRows(page)
                } else if tables {
                    if page.items.isEmpty { Text(api.existing ? "아직 등록된 항목이 없습니다." : "첫 시간표를 만들면 확정 시간표가 됩니다.") }
                    ForEach(page.items, id: \.id) { item in row(item, first: false, page: page) }
                } else if let first = page.items.first {
                    row(first, first: true, page: page)
                    VStack(alignment: .leading, spacing: 0) {
                        if page.items.count == 1 {
                            Text("첫 댓글을 남겨보세요.").frame(maxWidth: .infinity).padding(.vertical, 28).foregroundStyle(.secondary)
                        }
                        ForEach(page.items.dropFirst(), id: \.id) { item in
                            if item.id != page.items[1].id { Divider() }
                            row(item, first: false, page: page)
                        }
                    }.background(panel)
                }
                if !api.existing && action == "boards" {
                    Button("숨긴 게시글 모두 다시 표시") { save("mobileLibrary", ["action": "unhide"], "숨긴 글을 다시 표시합니다.") }
                        .buttonStyle(.borderless).frame(minHeight: 44)
                }
                if tables && !api.existing { commands(page) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .privacySensitive()
        .controlSize(.large)
        .fixedSize(horizontal: false, vertical: true)
        .task(id: attempt) { await refresh() }
        .task(id: selection) { await prepareSelection() }
        .onDisappear {
            write?.cancel()
            write = nil
            uploading = false
            clearPhoto()
            favorites = nil
            report = false
            composing = false
            query = ""; password = ""; content = ""; page = nil; target = nil
        }
    }
    private var clearSearch: some View {
        Button { query = "" } label: {
            Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary).frame(width: 44, height: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel("검색어 지우기")
    }
}
#endif
