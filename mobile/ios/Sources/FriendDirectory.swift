#if !DEBUG
import SwiftUI
import CoreFoundation

// Retain only the visible projection, never section keys, locations or user IDs.
private struct DirectoryRow {
    let name: String
    let alias: String?
    let status: String
    let following: Bool

    static func read(_ raw: Any, search: Bool) throws -> [Self] {
        guard let array = raw as? [Any] else { throw MemberFailure.restricted }
        return try array.prefix(search ? 20 : 30).map { value in
            guard let row = value as? [String: Any],
                  let name = row["username"] as? String,
                  name.range(of: "^[A-Za-z0-9_]{3,20}$", options: .regularExpression) != nil,
                  let flag = row["public"] as? NSNumber,
                  CFGetTypeID(flag) == CFBooleanGetTypeID() else { throw MemberFailure.restricted }
            if search {
                return Self(name: name, alias: nil, status: flag.boolValue ? "" : "비공개",
                            following: row["following"] as? Bool == true)
            }
            let nick = (row["nickname"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let status: String
            if !flag.boolValue {
                status = "아직 확정시간표를 공개하지 않았어요.\n공개하면 여기 자동으로 떠요."
            } else if row["timetable"] is [String: Any] {
                guard let entries = row["entries"] as? [Any], let customs = row["customs"] as? [Any]
                else { throw MemberFailure.restricted }
                status = entries.isEmpty && customs.isEmpty ? "담긴 강의가 없어요." :
                    "이번 학기 확정 시간표 · 정규 \(entries.count)개 · 직접 추가 \(customs.count)개"
            } else {
                status = "이번 학기 확정 시간표가 없어요."
            }
            return Self(name: name, alias: nick.isEmpty ? nil : String(nick.prefix(40)),
                        status: status, following: true)
        }
    }
}

struct FriendDirectory: View {
    let api: MemberAPI
    let token: String
    let close: () -> Void
    @Environment(\.scenePhase) private var phase

    var body: some View {
        if phase == .active {
            FriendDirectoryPage(api: api, token: token, close: close).id(token)
        } else {
            Color.clear
        }
    }
}

private struct FriendDirectoryPage: View {
    let api: MemberAPI
    let token: String
    let close: () -> Void
    @Environment(\.colorScheme) private var scheme
    @State private var query = ""
    @State private var submitted: String?
    @State private var attempt = 0
    @State private var gallery: [DirectoryRow]?
    @State private var results: [DirectoryRow]?
    @State private var limited = false
    @State private var failed = false
    @State private var invalid = false

    private func color(_ light: Int, _ dark: Int) -> Color {
        let rgb = scheme == .dark ? dark : light
        return Color(red: Double(rgb >> 16) / 255, green: Double(rgb >> 8 & 255) / 255,
                     blue: Double(rgb & 255) / 255)
    }

    private var line: Color { color(0xe4e8ee, 0x242c38) }
    private var muted: Color { color(0x5f6b7c, 0x8b98a8) }

    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10, content: content)
            .frame(maxWidth: .infinity, alignment: .leading).padding(14)
            .background(color(0xffffff, 0x161b24), in: RoundedRectangle(cornerRadius: 20))
            .overlay(RoundedRectangle(cornerRadius: 20).stroke(line))
    }

    private func label(_ title: String) -> some View {
        Text(title).font(.footnote.bold()).foregroundColor(color(0x475569, 0xa7b3c2))
            .accessibilityAddTraits(.isHeader)
    }

    private func note(_ text: String) -> some View {
        Text(text).font(.subheadline).foregroundColor(muted).multilineTextAlignment(.center)
            .frame(maxWidth: .infinity).padding(.vertical, 12)
    }

    private func search() {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        invalid = !term.isEmpty && term.range(of: "^[A-Za-z0-9_]{2,20}$", options: .regularExpression) == nil
        guard !term.isEmpty, !invalid else { return }
        submitted = term
        results = nil
        attempt += 1
    }

    private var finder: some View {
        card {
            label("친구 찾기")
            HStack {
                Image(systemName: "magnifyingglass").foregroundColor(muted).accessibilityHidden(true)
                TextField("아이디 검색", text: $query)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .submitLabel(.search).onSubmit(search)
                    .onChange(of: query) { _ in
                        submitted = nil
                        results = nil
                        invalid = false
                    }
                if !query.isEmpty {
                    Button { query = "" } label: {
                        Image(systemName: "xmark.circle.fill").frame(width: 44, height: 44)
                    }.foregroundColor(muted).accessibilityLabel("검색어 지우기")
                }
            }.padding(.leading, 14).padding(.trailing, 4).frame(minHeight: 46)
                .overlay(Capsule().stroke(line))
            if invalid { note("영문, 숫자, 밑줄로 2~20자를 입력해 주세요.") }
            if let results {
                if results.isEmpty { note("일치하는 아이디가 없어요.") }
                ForEach(results.indices, id: \.self) { index in
                    let row = results[index]
                    if index > 0 { Divider() }
                    HStack {
                        Text(row.name).font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, alignment: .leading)
                        if !row.status.isEmpty {
                            Text(row.status).font(.caption.bold()).foregroundColor(muted).padding(5)
                                .overlay(RoundedRectangle(cornerRadius: 10).stroke(line))
                        }
                        if row.following { Text("추가됨").font(.footnote).foregroundColor(muted) }
                    }.accessibilityElement(children: .combine)
                }
            } else if submitted != nil && !failed { note("검색 중…") }
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button(action: close) {
                    Image(systemName: "chevron.left").frame(width: 44, height: 44)
                }.accessibilityLabel("뒤로 가기")
                Text("시간표 공유").font(.headline).frame(maxWidth: .infinity).accessibilityAddTraits(.isHeader)
                Color.clear.frame(width: 44, height: 1)
            }.padding(8).background(.ultraThinMaterial)
            Divider()
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    finder
                    label("친구 시간표").padding(.leading, 16)
                    if failed {
                        note("친구 정보를 확인하지 못했어요.")
                        Button("다시 시도") { attempt += 1 }.frame(maxWidth: .infinity, minHeight: 44)
                    } else if let gallery {
                        if gallery.isEmpty { note("아직 담은 친구가 없어요.") }
                        ForEach(gallery.indices, id: \.self) { index in
                            let row = gallery[index]
                            card {
                                HStack {
                                    Text(row.alias ?? row.name).font(.subheadline.bold())
                                    if row.alias != nil { Text(row.name).font(.caption).foregroundColor(muted) }
                                }
                                note(row.status)
                            }.accessibilityElement(children: .combine)
                        }
                        if limited { note("앞의 30명만 표시해요.") }
                    } else { note("불러오는 중…") }
                }.padding(.horizontal, 18).padding(.vertical, 14)
            }.scrollDismissesKeyboard(.interactively)
        }.foregroundColor(color(0x0f172a, 0xe7edf4))
            .background(color(0xf5f6f8, 0x0b0f16).ignoresSafeArea())
            .task(id: attempt) { await refresh() }
    }

    @MainActor private func refresh() async {
        let version = attempt
        while !Task.isCancelled && version == attempt {
            failed = false
            gallery = nil
            results = nil
            do {
                guard api.existing, !token.isEmpty else { throw MemberFailure.restricted }
                let raw = try await api.friendCall(token, "getSharedGallery", [:])
                guard !Task.isCancelled, version == attempt else { return }
                gallery = try DirectoryRow.read(raw, search: false)
                limited = ((raw as? [Any])?.count ?? 0) > 30
                if let term = submitted {
                    let found = try await api.friendCall(token, "searchSharedUsers", ["q": term])
                    guard !Task.isCancelled, version == attempt else { return }
                    if term == submitted { results = try DirectoryRow.read(found, search: true) }
                }
            } catch {
                guard !Task.isCancelled, version == attempt else { return }
                gallery = nil
                results = nil
                failed = true
                return
            }
            try? await Task.sleep(nanoseconds: 60_000_000_000)
            guard !Task.isCancelled, version == attempt else { return }
            // Expire the search instead of transmitting the ID again on a timer.
            submitted = nil
        }
    }
}
#endif
