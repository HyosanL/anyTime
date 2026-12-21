#if !DEBUG
import SwiftUI
import Combine
import CryptoKit
import UIKit

// TabView can discard its selected child. Share only one authorized snapshot,
// indexed by a session fingerprint, with no credentials retained after loading.
@MainActor private final class CampusSession: ObservableObject {
    static let shared = CampusSession()
    @Published private(set) var catalog: CampusCatalog?
    @Published private(set) var message: String?
    private var owner: Data?
    private var until = Date.distantPast
    private var expiry: Task<Void, Never>?
    private var lifecycle: AnyCancellable?
    private var revision = 0

    private init() {
        lifecycle = NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)
            .sink { [weak self] _ in Task { @MainActor in self?.clear() } }
    }

    func clear() {
        revision += 1
        expiry?.cancel()
        expiry = nil
        owner = nil
        catalog = nil
        message = nil
    }

    private func fingerprint(_ token: String) -> Data { Data(SHA256.hash(data: Data(token.utf8))) }

    func visible(_ token: String) -> CampusCatalog? {
        guard Date() < until, owner == fingerprint(token) else { return nil }
        return catalog
    }

    // The claim only shortens retention. Server authorization is mandatory.
    private func deadline(_ token: String) throws -> Date {
        let parts = token.split(separator: ".")
        guard parts.count == 3 else { throw MemberFailure.session }
        var part = String(parts[1]).replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        part += String(repeating: "=", count: (4 - part.count % 4) % 4)
        struct Claims: Decodable { let exp: Int64 }
        guard let data = Data(base64Encoded: part), let claims = try? JSONDecoder().decode(Claims.self, from: data)
        else { throw MemberFailure.session }
        let limit = min(Date(timeIntervalSince1970: Double(claims.exp)), Date().addingTimeInterval(120))
        guard limit > Date() else { throw MemberFailure.session }
        return limit
    }

    func load(_ api: MemberAPI, _ token: String) async {
        guard !Task.isCancelled, api.existing, !token.isEmpty, visible(token) == nil else { return }
        clear()
        let generation = revision
        do {
            let limit = try deadline(token)
            let result = try await api.campusCatalog(token)
            try Task.checkCancellation()
            guard generation == revision, UIApplication.shared.applicationState == .active else { return }
            let seconds = min(120, limit.timeIntervalSinceNow)
            guard seconds > 0 else { throw MemberFailure.session }
            owner = fingerprint(token)
            until = limit
            catalog = result
            expiry = Task { [weak self] in
                do { try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)) } catch { return }
                guard let self, self.revision == generation else { return }
                self.clear()
                self.message = "조회 시간이 지났습니다. 다시 불러와 주세요."
            }
        } catch {
            guard generation == revision, !Task.isCancelled else { return }
            switch error {
            case let failure as MemberFailure: message = failure.rawValue
            case CatalogIssue.semester: message = "현재 학기 정보를 확인할 수 없습니다."
            default: message = "강의 자료를 모두 확인하지 못했습니다. 다시 시도해 주세요."
            }
        }
    }
}

struct CampusDirectory: View {
    let api: MemberAPI
    let token: String
    let tab: Int

    @MainActor static func clear() { CampusSession.shared.clear() }

    var body: some View {
        if api.existing && !token.isEmpty && [1, 4, 5].contains(tab) {
            DirectoryPage(api: api, token: token, tab: tab, session: CampusSession.shared)
                .id(Data(SHA256.hash(data: Data(token.utf8))))
        }
    }
}

private struct DirectoryPage: View {
    let api: MemberAPI
    let token: String
    let tab: Int
    @ObservedObject var session: CampusSession
    @Environment(\.scenePhase) private var phase
    @Environment(\.colorScheme) private var scheme
    @State private var retry = 0

    private func shade(_ light: Int, _ dark: Int) -> Color {
        let v = scheme == .dark ? dark : light
        return Color(red: Double(v >> 16) / 255, green: Double(v >> 8 & 255) / 255, blue: Double(v & 255) / 255)
    }

    var body: some View {
        ScrollView {
            if phase == .active {
                LazyVStack(alignment: .leading, spacing: 12) {
                    if let data = session.visible(token) {
                        Text(data.semester).font(.subheadline.bold()).foregroundStyle(.secondary)
                        if tab == 5 {
                            RoomPicker(data: data)
                        } else {
                            DirectorySearch(data: data, faculty: tab == 4).id(tab)
                        }
                    } else if let message = session.message {
                        Text(message)
                        Button("다시 불러오기") { retry += 1 }.buttonStyle(.bordered)
                    } else {
                        ProgressView("강의 정보를 불러오는 중").frame(maxWidth: .infinity)
                    }
                }.padding().privacySensitive()
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .background(shade(0xf5f6f8, 0x0b0f16))
        .foregroundStyle(shade(0x0f172a, 0xe7edf4))
        .tint(shade(0x1e4d8c, 0x7aa7e6))
        .navigationTitle(tab == 1 ? "강의 검색" : tab == 4 ? "교수 검색" : "빈 강의실")
        .task(id: phase == .active ? retry : -1) {
            if phase == .active { await session.load(api, token) }
            else if phase == .background { session.clear() }
        }
    }
}

private struct DirectoryCard<Content: View>: View {
    @Environment(\.colorScheme) private var scheme
    let content: Content
    init(@ViewBuilder content: () -> Content) { self.content = content() }
    var body: some View {
        content.padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .background(scheme == .dark ? Color(red: 22/255, green: 27/255, blue: 36/255) : .white,
                        in: RoundedRectangle(cornerRadius: 14))
    }
}

private struct DirectorySearch: View {
    let data: CampusCatalog
    let faculty: Bool
    @State private var input = ""
    private var query: String { input.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func lecture(_ row: CampusCatalog.Lecture) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(row.title).font(.headline)
            Text([row.code, row.section.isEmpty ? "" : row.section + "분반", row.department, row.teacher]
                .filter { !$0.isEmpty }.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
            Text(row.schedule).font(.subheadline)
        }.accessibilityElement(children: .combine)
    }

    var body: some View {
        DirectoryCard {
            HStack {
                Image(systemName: "magnifyingglass").accessibilityHidden(true)
                TextField(faculty ? "교수명 · 학과 검색" : "과목명 · 과목코드 · 교수명 검색", text: $input)
                    .autocorrectionDisabled().textInputAutocapitalization(.never).submitLabel(.search)
                if !input.isEmpty {
                    Button { input = "" } label: { Image(systemName: "xmark.circle.fill").frame(width: 44, height: 44) }
                        .accessibilityLabel("검색어 지우기")
                }
            }
        }
        if query.isEmpty {
            Text(faculty ? "교수명이나 학과를 입력해 주세요." : "검색어를 입력하면 이번 학기 분반을 볼 수 있어요.")
                .foregroundStyle(.secondary)
        } else if faculty {
            let results = data.professors.filter { $0.name.localizedCaseInsensitiveContains(query) ||
                $0.department.localizedCaseInsensitiveContains(query) }
            Text("교수 \(results.count)명").font(.headline)
            ForEach(results) { person in
                DirectoryCard {
                    DisclosureGroup {
                        let classes = data.lectures.filter { $0.teacherID == person.id }
                        if classes.isEmpty { Text("이번 학기 강의가 없습니다.") }
                        ForEach(classes) { row in
                            Divider()
                            lecture(row).frame(maxWidth: .infinity, alignment: .leading)
                        }
                    } label: {
                        VStack(alignment: .leading) {
                            Text(person.name).font(.headline)
                            if !person.department.isEmpty { Text(person.department).font(.subheadline) }
                        }.frame(minHeight: 44)
                    }
                }
            }
        } else {
            let results = data.lectures.filter { row in
                [row.title, row.code, row.teacher].contains { $0.localizedCaseInsensitiveContains(query) }
            }
            Text("강의 \(results.count)개").font(.headline)
            ForEach(results) { row in DirectoryCard { lecture(row) } }
        }
    }
}

private struct RoomPicker: View {
    typealias Slot = CampusCatalog.Slot
    let data: CampusCatalog
    @State private var selected = Set<Slot>()
    @State private var hint = ""
    @ScaledMetric private var width: CGFloat = 44

    private func toggle(_ cells: [Slot]) {
        hint = ""
        Haptics.signal(.select)
        if selected.isSuperset(of: cells) { selected.subtract(cells) }
        else { selected.formUnion(cells) }
    }

    private func now() {
        let clock = seoulCalendar, date = Date()
        let day = (clock.component(.weekday, from: date) + 5) % 7 + 1
        let minute = clock.component(.hour, from: date) * 60 + clock.component(.minute, from: date)
        guard data.days.contains(day), let period = data.periods.first(where: { $0.end > minute }) else {
            selected.removeAll()
            hint = "오늘 남은 교시가 없습니다. 직접 선택해 주세요."
            return
        }
        selected = [Slot(day: day, period: period.id)]
        hint = period.start > minute ? "다음 교시를 선택했어요." : "현재 교시를 선택했어요."
        Haptics.signal(.select)
    }

    private func cell(_ day: Int, _ period: Int) -> some View {
        let slot = Slot(day: day, period: period)
        let active = selected.contains(slot)
        let count = data.rooms.count - (data.occupied[slot]?.count ?? 0)
        return Button { toggle([slot]) } label: {
            VStack(spacing: 2) {
                if active { Image(systemName: "checkmark") }
                Text("\(count)").font(.body.monospacedDigit())
            }.frame(minWidth: width, minHeight: width)
                .background(Color.accentColor.opacity(active ? 0.22 : 0.06), in: RoundedRectangle(cornerRadius: 10))
        }.accessibilityLabel("\(slot.label), 빈 강의실 \(count)개")
            .accessibilityAddTraits(active ? .isSelected : [])
    }

    var body: some View {
        if data.rooms.isEmpty {
            Text("이번 학기 시간표에 등록된 강의실이 없습니다.")
        } else {
            DirectoryCard {
                VStack(alignment: .leading, spacing: 10) {
                    Text("요일·교시 선택").font(.headline)
                    HStack {
                        Button("지금", action: now)
                        Button("초기화") { selected.removeAll(); hint = "" }.disabled(selected.isEmpty && hint.isEmpty)
                    }.buttonStyle(.bordered)
                    Text("숫자는 빈 강의실 수입니다. 요일이나 교시를 눌러 한 줄씩 선택할 수 있어요.")
                        .font(.footnote).foregroundStyle(.secondary)
                    if !hint.isEmpty { Text(hint).font(.subheadline) }
                    ScrollView(.horizontal) {
                        Grid(horizontalSpacing: 4, verticalSpacing: 4) {
                            GridRow {
                                Text("교시")
                                ForEach(data.days, id: \.self) { day in
                                    Button {
                                        toggle(data.periods.map { Slot(day: day, period: $0.id) })
                                    } label: { Text(weekdaysKR[day - 1]).frame(minWidth: width, minHeight: 44) }
                                    .accessibilityLabel(weekdaysKR[day - 1] + "요일 전체 선택 또는 해제")
                                }
                            }
                            ForEach(data.periods) { period in
                                GridRow {
                                    Button {
                                        toggle(data.days.map { Slot(day: $0, period: period.id) })
                                    } label: {
                                        VStack {
                                            Text("\(period.id)")
                                            Text(period.time).font(.caption)
                                        }.frame(minWidth: 44, minHeight: 44)
                                    }.accessibilityLabel("\(period.id)교시 전체 선택 또는 해제")
                                    ForEach(data.days, id: \.self) { day in cell(day, period.id) }
                                }
                            }
                        }.buttonStyle(.borderless)
                    }
                }
            }
            if !selected.isEmpty {
                let free = data.available(selected)
                let ordered = selected.sorted { ($0.day, $0.period) < ($1.day, $1.period) }
                DirectoryCard {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(ordered.map(\.label).joined(separator: ", ")).font(.subheadline)
                        Text("모든 선택 시간에 비는 강의실 \(free.count)개").font(.headline)
                        if !free.isEmpty { Text(free.joined(separator: " · ")) }
                    }
                }
            }
            Text("이번 학기 시간표에 나온 강의실만 계산합니다. 실제 사용 여부와 다를 수 있어요.")
                .font(.footnote).foregroundStyle(.secondary)
        }
    }
}
#endif
