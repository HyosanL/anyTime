#if !DEBUG
import SwiftUI

struct StudySnapshot {
    struct Major: Decodable, Identifiable { let id, name, track: String }
    struct Area: Decodable, Identifiable { let id, name: String; let need: Double }
    struct Elective: Decodable { let name: String; let courses: [String] }
    struct Course: Decodable, Identifiable {
        let id, name, area: String
        let credit: Double
        let year, term: Int
        let majors, options, aka: [String]?
        let track, note: String?
        let optional: Bool?
        var key: Int { year == 1 ? 10 : year * 10 + term }
        var title: String { aka?.first ?? name }
    }
    struct Program: Decodable {
        let cohort: Int
        let total: Double
        let majors: [Major]
        let areas: [Area]
        let courses: [Course]
        let electives: [String]?
        let electiveAreas: [Elective]?
        let electiveNeed: [String: Int]?
        let published: Bool
        func options(_ c: Course) -> [String] {
            if let items = c.options, !items.isEmpty { return items }
            guard c.name.hasPrefix("교양선택") else { return [] }
            if let areas = electiveAreas, !areas.isEmpty { return areas.flatMap(\.courses) }
            return electives ?? []
        }
    }
    struct Selection: Decodable {
        var cohort: Int?
        var majorId, firstTrack: String?
        var overrides: [String: Bool]?
        var picks: [String: String]?
    }
    struct Grade: Decodable {
        let year, term: Int
        let courseName: String
        let grade: String?
        let sortOrder: Int?
    }
    struct Term: Decodable { let year, term: Int }
    let current: Term
    let programs: [Program]
    let selection: Selection
    let grades: [Grade]

    private typealias JSON = [String: Any]
    private static func decode(_ field: JSON) throws -> Any {
        if let s = field["stringValue"] as? String { return s }
        if let s = field["integerValue"] as? String, let n = Int(s) { return n }
        if let n = field["doubleValue"] as? Double { return n }
        if let b = field["booleanValue"] as? Bool { return b }
        if let map = field["mapValue"] as? JSON { return try (map["fields"] as? [String: JSON] ?? [:]).mapValues(decode) }
        if let list = field["arrayValue"] as? JSON { return try (list["values"] as? [JSON] ?? []).map(decode) }
        if field["nullValue"] != nil { return NSNull() }
        throw MemberFailure.network
    }

    static func load(project: String, token: String, uid: String, post: ExistingReads.Send) async throws -> StudySnapshot {
        guard !token.isEmpty, uid.range(of: #"^[a-zA-Z0-9_-]{1,128}$"#, options: .regularExpression) != nil
        else { throw MemberFailure.restricted }
        let root = "projects/\(project)/databases/(default)/documents"
        let url = "https://firestore.googleapis.com/v1/" + root
        let user = "/users/" + uid
        var stamp: String?
        func model<T: Decodable>(_ doc: JSON, _ type: T.Type) throws -> T {
            guard let fields = doc["fields"] as? [String: JSON] else { throw MemberFailure.network }
            return try JSONDecoder().decode(type, from: JSONSerialization.data(withJSONObject: fields.mapValues(decode)))
        }
        func query<T: Decodable>(_ type: T.Type, _ collection: String, _ mask: String, _ cap: Int,
                                 filter: String? = nil, parent: String = "") async throws -> [T] {
            try Task.checkCancellation()
            let projection = mask.components(separatedBy: ",").map { ["fieldPath": $0] }
            var q: JSON = ["from": [["collectionId": collection]], "select": ["fields": projection], "limit": cap + 1]
            if let filter {
                let condition: JSON = ["field": ["fieldPath": filter], "op": "EQUAL", "value": ["booleanValue": true]]
                q["where"] = ["fieldFilter": condition]
            }
            var body: JSON = ["structuredQuery": q]
            if let stamp { body["readTime"] = stamp }
            let data = try await post(url + parent + ":runQuery", body, token)
            guard let rows = try JSONSerialization.jsonObject(with: data) as? [JSON],
                  let time = rows.last?["readTime"] as? String, !time.isEmpty, rows.count <= cap
            else { throw MemberFailure.network }
            if stamp == nil { stamp = time }
            var items: [T] = []
            for row in rows {
                guard row["error"] == nil, (row["skippedResults"] as? Int ?? 0) == 0 else { throw MemberFailure.network }
                if rows.count == 1 && row["document"] == nil { return [] }
                guard let doc = row["document"] as? JSON, let path = doc["name"] as? String,
                      path.hasPrefix(root + parent + "/" + collection + "/") else { throw MemberFailure.network }
                items.append(try model(doc, type))
            }
            return items
        }
        let terms = try await query(Term.self, "semesters", "year,term", 1, filter: "isCurrent")
        guard let current = terms.first, let readTime = stamp else { throw MemberFailure.network }
        let list = try await query(Program.self, "curricula",
            "published,cohort,total,areas,majors,courses,electives,electiveAreas,electiveNeed", 24, filter: "published")
        guard list.allSatisfy({ $0.published && Set($0.courses.map(\.id)).count == $0.courses.count }),
              Set(list.map(\.cohort)).count == list.count else { throw MemberFailure.network }
        if list.isEmpty { return StudySnapshot(current: current, programs: [], selection: Selection(), grades: []) }
        try Task.checkCancellation()
        let path = root + user + "/curriculum/state"
        let mask = ["cohort", "majorId", "firstTrack", "overrides", "picks"]
        let data = try await post(url + ":batchGet", ["documents": [path], "mask": ["fieldPaths": mask], "readTime": readTime], token)
        guard let rows = try JSONSerialization.jsonObject(with: data) as? [JSON], rows.count == 1 else { throw MemberFailure.network }
        let selection: Selection
        if let doc = rows[0]["found"] as? JSON, doc["name"] as? String == path { selection = try model(doc, Selection.self) }
        else if rows[0]["missing"] as? String == path { selection = Selection() }
        else { throw MemberFailure.network }
        let grades = try await query(Grade.self, "gradeEntries", "year,term,courseName,grade,sortOrder", 500, parent: user)
        return StudySnapshot(current: current, programs: list.sorted { $0.cohort < $1.cohort }, selection: selection,
            grades: grades.sorted {
                if ($0.grade == "F") != ($1.grade == "F") { return $1.grade == "F" }
                if $0.year != $1.year { return $0.year > $1.year }
                if $0.term != $1.term { return $0.term > $1.term }
                return ($0.sortOrder ?? 0) < ($1.sortOrder ?? 0)
            })
    }
}

private func studyName(_ text: String) -> String {
    text.replacingOccurrences(of: "Ⅰ", with: "1").replacingOccurrences(of: "Ⅱ", with: "2")
        .replacingOccurrences(of: "Ⅲ", with: "3").replacingOccurrences(of: "Ⅳ", with: "4")
        .replacingOccurrences(of: #"[\s·ㆍ_&:\-]|및"#, with: "", options: .regularExpression).lowercased()
}

private func studyOption(_ text: String, _ option: String) -> Bool {
    let name = studyName(text)
    let bare = name.replacingOccurrences(of: #"\([^()]*\)$"#, with: "", options: .regularExpression)
    return [name, bare, bare.replacingOccurrences(of: #"[1-4]$"#, with: "", options: .regularExpression)].contains(studyName(option))
}

private struct StudyProgress {
    let courses: [StudySnapshot.Course]
    let current: Int
    let records: [String: String]
    let done: Set<String>
    let next: Int?
    let groups: [Int]

    init(_ data: StudySnapshot, _ cur: StudySnapshot.Program, _ major: StudySnapshot.Major, _ state: StudySnapshot.Selection) {
        let track = state.firstTrack ?? major.track
        var rows = cur.courses.filter { ($0.majors?.isEmpty != false || $0.majors?.contains(major.id) == true)
            && ($0.track == nil || $0.track == "" || $0.track == track) }
        if track == "hum" && major.track == "sci" {
            rows.append(.init(id: "x-linear", name: "선형대수학", area: "gen", credit: 3, year: 3, term: 2,
                majors: nil, options: nil, aka: nil, track: nil, note: "문→이 계열변경자는 3-2까지 필수 이수", optional: nil))
        }
        let grade = data.current.year - cur.cohort - 1947
        let key = grade == 1 ? 10 : grade * 10 + data.current.term
        var marks: [String: Bool] = [:], names: [String: String] = [:]
        for g in data.grades where !(g.grade ?? "").isEmpty {
            let free = rows.filter { marks[$0.id] == nil }
            let name = studyName(g.courseName)
            let direct = free.filter { ([$0.name] + ($0.aka ?? [])).contains { studyName($0) == name } }
            let pool = direct.isEmpty ? free.filter { cur.options($0).contains { studyOption(g.courseName, $0) } } : direct
            let year = g.year - cur.cohort - 1947
            if let c = pool.first(where: { $0.year == year && (year == 1 || $0.term == g.term) }) ?? pool.first {
                marks[c.id] = g.grade != "F"
                if g.grade != "F" { names[c.id] = g.courseName }
            }
        }
        courses = rows
        current = key
        records = names
        done = Set(rows.filter { state.overrides?[$0.id] ?? marks[$0.id] ?? ($0.key < key && $0.optional != true) }.map(\.id))
        let keys = Set(rows.map(\.key)).sorted()
        let upcoming = keys.first { $0 > key }
        next = upcoming
        groups = [upcoming].compactMap { $0 } + keys.filter { $0 != upcoming }
    }
}

// The ordinary MemberAPI transport is file-private. Restrict this reader to
// authorization and the two read-only Firestore operations for this project.
private extension MemberAPI {
    func readStudyTools(_ token: String) async throws -> StudySnapshot {
        guard existing, !token.isEmpty else { throw MemberFailure.restricted }
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.httpShouldSetCookies = false
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let root = "https://firestore.googleapis.com/v1/projects/\(project)/databases/(default)/documents"
        let send: ExistingReads.Send = { address, body, bearer in
            try Task.checkCancellation()
            let lookup = "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + client
            let gate = "https://asia-northeast3-\(project).cloudfunctions.net/searchSharedUsers"
            let read = address == root + ":runQuery" || address == root + ":batchGet" ||
                (address.hasPrefix(root + "/users/") && address.hasSuffix(":runQuery"))
            guard (address == lookup && bearer == nil) || (bearer == token && (address == gate || read)),
                  let url = URL(string: address) else { throw MemberFailure.restricted }
            var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if let bearer { request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization") }
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
            let (data, response) = try await session.data(for: request, delegate: NoRedirect())
            switch (response as? HTTPURLResponse)?.statusCode {
            case 200: return data
            case 401: throw MemberFailure.session
            case 403: throw MemberFailure.restricted
            default: throw MemberFailure.network
            }
        }
        let uid = try await ExistingReads(project, client, token, send).authorize()
        return try await StudySnapshot.load(project: project, token: token, uid: uid, post: send)
    }
}

struct StudyCurriculum: View {
    let api: MemberAPI
    let token: String
    @State private var data: StudySnapshot?
    @State private var state = StudySnapshot.Selection()
    @State private var editing = false
    @State private var crossed = false
    @State private var fixing = false
    @State private var open: [Int: Bool] = [:]
    @State private var error = ""
    @State private var retry = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("교육안내서를 바탕으로 한 참고용 정보이며 공식 자료가 아닙니다. 교육과정은 변경될 수 있으니 반드시 교무 부서의 공지로 직접 확인하세요. 이 정보의 오류나 이용 결과에 대해 운영자는 책임지지 않습니다.")
                .font(.caption).foregroundColor(.secondary)
            if let data {
                Text("변경한 내용은 이 화면에서만 적용됩니다.").font(.caption).foregroundColor(.secondary)
                if data.programs.isEmpty { Text("아직 게시된 이수과정이 없습니다.") }
                else if let cur = data.programs.first(where: { $0.cohort == state.cohort }),
                        let major = cur.majors.first(where: { $0.id == state.majorId }), !editing {
                    overview(data, cur, major)
                } else { setup(data) }
            } else if !error.isEmpty {
                Text(error).foregroundColor(.red)
                Button("다시 불러오기") { retry += 1 }
            } else { ProgressView("불러오는 중…").frame(maxWidth: .infinity) }
        }.task(id: retry) {
            error = ""
            do {
                let value = try await api.readStudyTools(token)
                try Task.checkCancellation()
                state = value.selection
                data = value
            } catch let failure as MemberFailure {
                if !Task.isCancelled { error = failure.rawValue }
            } catch {
                if !Task.isCancelled { self.error = "이수과정과 성적 자료를 모두 확인하지 못했습니다." }
            }
        }
    }

    private func setup(_ data: StudySnapshot) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("몇 기인가요?").font(.headline)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 78))]) {
                ForEach(data.programs, id: \.cohort) { cur in
                    Button("\(cur.cohort)기") {
                        if state.cohort != cur.cohort { state = .init(cohort: cur.cohort); crossed = false }
                    }.buttonStyle(.bordered).tint(state.cohort == cur.cohort ? StudyStyle.brand : .secondary)
                }
            }
            if let cur = data.programs.first(where: { $0.cohort == state.cohort }) {
                Text("전공을 누르세요").font(.headline)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 135))]) {
                    ForEach(cur.majors) { m in
                        Button {
                            if state.majorId != m.id { state.overrides = [:] }
                            state.majorId = m.id
                            state.firstTrack = crossed ? (m.track == "hum" ? "sci" : "hum") : m.track
                            open = [:]
                            editing = false
                            fixing = false
                            Haptics.signal(.select)
                        } label: { Text(m.name).frame(maxWidth: .infinity, minHeight: 36) }.buttonStyle(.bordered)
                    }
                }
                Toggle("1학년 때 계열(문과·이과)이 전공과 달랐어요", isOn: $crossed).font(.footnote)
            }
        }.studyCard()
    }

    @ViewBuilder private func overview(_ data: StudySnapshot, _ cur: StudySnapshot.Program, _ major: StudySnapshot.Major) -> some View {
        let progress = StudyProgress(data, cur, major, state)
        let passed = progress.courses.filter { progress.done.contains($0.id) }
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("\(cur.cohort)기 \(major.name)").bold()
                Spacer()
                Button("바꾸기") {
                    crossed = (state.firstTrack ?? major.track) != major.track
                    editing = true
                }
            }
            HStack(alignment: .firstTextBaseline) {
                Text(passed.reduce(0.0) { $0 + $1.credit }, format: .number).font(.title.bold())
                Text("/ \(cur.total.formatted())+α 학점").foregroundColor(.secondary)
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), alignment: .leading)]) {
                ForEach(cur.areas) { area in
                    let sum = passed.filter { $0.area == area.id }.reduce(0.0) { $0 + $1.credit }
                    Text("\(area.name) \(sum.formatted())/\(area.need.formatted())").font(.subheadline)
                }
            }
        }.studyCard()
        if let areas = cur.electiveAreas, !areas.isEmpty {
            let names = data.grades.filter { !($0.grade ?? "").isEmpty && $0.grade != "F" }.map(\.courseName)
            let taken = Set(names + passed.compactMap { state.picks?[$0.id] })
            electives(areas, taken, cur.electiveNeed?[state.firstTrack ?? major.track] ?? 0)
        }
        ForEach(progress.groups, id: \.self) { key in
            group(key, progress, cur)
        }
        Text("직접 체크한 내역을 우선하고, 저장된 성적(F 제외)과 지난 학기 필수 과목을 이수로 계산합니다.")
            .font(.caption).foregroundColor(.secondary)
        Button(fixing ? "고치기 끝" : "이수 내역이 다른가요?") { fixing.toggle() }
    }

    private func electives(_ areas: [StudySnapshot.Elective], _ taken: Set<String>, _ need: Int) -> some View {
        let counts = areas.map { area in taken.filter { name in area.courses.contains { studyOption(name, $0) } }.count }
        return VStack(alignment: .leading, spacing: 10) {
            HStack { Text("교양선택 현황").bold(); Spacer(); Text("\(counts.reduce(0, +) * 3)/\(need)학점") }
            ForEach(areas.indices, id: \.self) { i in
                DisclosureGroup("\(areas[i].name) · \(counts[i] * 3)학점 (\(counts[i])과목)",
                    isExpanded: Binding(get: { open[-i - 1] ?? true }, set: { open[-i - 1] = $0 })) {
                    ForEach(areas[i].courses, id: \.self) { name in
                        Text((taken.contains { studyOption($0, name) } ? "✓ " : "") + name)
                            .frame(maxWidth: .infinity, alignment: .leading).font(.footnote)
                    }
                }
            }
        }.studyCard()
    }

    private func group(_ key: Int, _ progress: StudyProgress, _ cur: StudySnapshot.Program) -> some View {
        let rows = progress.courses.filter { $0.key == key }
        let credits = rows.reduce(0.0) { $0 + ($1.optional == true ? 0 : $1.credit) }
        let expanded = Binding(get: { open[key] ?? (key == progress.next) }, set: { open[key] = $0 })
        return DisclosureGroup(isExpanded: expanded) {
            ForEach(rows) { course in
                Divider()
                courseRow(course, progress, cur)
            }
        } label: {
            HStack {
                Text(key == 10 ? "1학년" : "\(key / 10)-\(key % 10)").bold()
                if key == progress.current || key == progress.next {
                    Text(key == progress.current ? "이번 학기" : "다음 학기").font(.caption.bold())
                        .padding(5).background(StudyStyle.weak, in: Capsule())
                }
                Spacer()
                Text("\(credits.formatted())학점").font(.footnote).foregroundColor(.secondary)
            }.frame(minHeight: 32)
        }.studyCard()
    }

    private func courseRow(_ c: StudySnapshot.Course, _ p: StudyProgress, _ cur: StudySnapshot.Program) -> some View {
        let done = p.done.contains(c.id)
        let choices = cur.options(c)
        return VStack(alignment: .leading, spacing: 5) {
            HStack {
                if fixing {
                    Button {
                        var changes = state.overrides ?? [:]
                        changes[c.id] = !done
                        state.overrides = changes
                    } label: { Image(systemName: done ? "checkmark.square.fill" : "square").frame(width: 44, height: 44) }
                        .accessibilityLabel(c.title + (done ? " 이수 취소" : " 이수 선택"))
                }
                VStack(alignment: .leading) {
                    Text(c.title)
                    if studyName(c.title) != studyName(c.name) { Text("기존: " + c.name).font(.caption) }
                    if let note = c.note { Text(note).font(.caption) }
                    if c.name.hasPrefix("교양선택"), done, let name = p.records[c.id] { Text(name).font(.caption) }
                }
                Spacer()
                if done && p.records[c.id] != nil { Text("✓ 성적").font(.caption) }
                if !done && c.key < p.current && c.optional != true { Text("미이수").font(.caption).foregroundColor(.red) }
                Text(c.credit.formatted()).font(.footnote)
            }
            if !choices.isEmpty {
                if c.name.hasPrefix("교양선택"), c.key <= p.current, p.records[c.id] == nil {
                    Picker("들은 과목 고르기", selection: Binding(get: { state.picks?[c.id] ?? "" }, set: { name in
                        var picks = state.picks ?? [:]
                        picks[c.id] = name.isEmpty ? nil : name
                        state.picks = picks
                    })) {
                        Text("들은 과목 고르기").tag("")
                        ForEach(choices, id: \.self) { Text($0).tag($0) }
                    }.labelsHidden()
                } else {
                    DisclosureGroup("이 중에서 선택") { Text(choices.joined(separator: ", ")).font(.caption) }
                }
            }
        }.font(.subheadline).padding(.vertical, 4)
    }
}
#endif
