#if !DEBUG
import SwiftUI
import Charts

enum StudyStyle {
    static func color(_ day: Int, _ night: Int) -> Color {
        Color(uiColor: UIColor { traits in
            let rgb = traits.userInterfaceStyle == .dark ? night : day
            return UIColor(red: CGFloat(rgb >> 16)/255, green: CGFloat(rgb >> 8 & 255)/255,
                           blue: CGFloat(rgb & 255)/255, alpha: 1)
        })
    }
    static let page = color(0xf5f6f8, 0x0b0f16), card = color(0xffffff, 0x161b24)
    static let ink = color(0x0f172a, 0xe7edf4), brand = color(0x1e4d8c, 0x7aa7e6)
    static let strong = color(0x163a6b, 0x9bbcee), weak = color(0xe9eff7, 0x172338)
    static let border = color(0xe4e8ee, 0x242c38), outline = color(0xc5d3e6, 0x28406a)
}

extension View {
    func studyCard(warning: Bool = false) -> some View {
        padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .background(warning ? StudyStyle.color(0xfdecec, 0x321a20) : StudyStyle.card, in: RoundedRectangle(cornerRadius: 20))
            .overlay(RoundedRectangle(cornerRadius: 20).stroke(warning ? .red : StudyStyle.border))
    }
}

struct StudyTools: View {
    let api: MemberAPI
    let token: String
    let calculator: Bool
    let close: () -> Void
    @Environment(\.scenePhase) private var phase
    @State private var fail = false
    @State private var expired = false

    private var expiry: Date {
        let pieces = token.split(separator: ".")
        guard pieces.count == 3 else { return .distantPast }
        var part = String(pieces[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        part += String(repeating: "=", count: (4 - part.count % 4) % 4)
        struct Claims: Decodable { let exp: Int64 }
        guard let data = Data(base64Encoded: part), let value = try? JSONDecoder().decode(Claims.self, from: data)
        else { return .distantPast }
        return Date(timeIntervalSince1970: Double(value.exp))
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button(action: close) { Image(systemName: "chevron.left").frame(width: 44, height: 44) }
                    .accessibilityLabel("홈으로 돌아가기")
                Text(calculator ? "학점·과락 계산" : "내 이수과정").font(.headline).accessibilityAddTraits(.isHeader)
                Spacer()
            }.padding(.horizontal, 6).background(StudyStyle.card)
            if !api.existing || expired || expiry <= Date() {
                Text(MemberFailure.session.rawValue).padding()
                Spacer()
            } else if phase != .background {
                ScrollView {
                    VStack(alignment: .leading, spacing: calculator ? 16 : 10) {
                        if calculator {
                            HStack(spacing: 6) {
                                tab("학점계산기", false)
                                tab("과락점수계산기", true)
                            }
                            StudyCalculator(api: api, token: token, fail: fail)
                        } else {
                            StudyCurriculum(api: api, token: token)
                        }
                    }.padding(.horizontal, 16).padding(.vertical, 10)
                }.scrollDismissesKeyboard(.interactively).privacySensitive()
                    .opacity(phase == .active ? 1 : 0).id(token)
            }
        }
        .background(StudyStyle.page.ignoresSafeArea()).tint(StudyStyle.brand)
        .navigationBarBackButtonHidden().toolbar(.hidden, for: .navigationBar)
        .onChange(of: phase) { if $0 == .background { close() } }
        .task(id: token) {
            expired = false
            let until = expiry
            while until > Date() {
                do { try await Task.sleep(nanoseconds: UInt64(max(0, min(60, until.timeIntervalSinceNow)) * 1e9)) }
                catch { return }
            }
            if !Task.isCancelled { expired = true }
        }
    }

    private func tab(_ name: String, _ value: Bool) -> some View {
        Button {
            if fail != value { Haptics.signal(.select); fail = value }
        } label: {
            Text(name).font(.subheadline.bold()).frame(maxWidth: .infinity, minHeight: 44)
                .foregroundColor(fail == value ? StudyStyle.strong : .secondary)
                .background(fail == value ? StudyStyle.weak : StudyStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(fail == value ? StudyStyle.outline : StudyStyle.border))
        }.accessibilityAddTraits(fail == value ? .isSelected : [])
    }
}

private func roundedStudy(_ x: Double) -> Double { (x * 10).rounded() / 10 }
private func displayStudy(_ x: Double) -> String { String(format: "%.1f", roundedStudy(x)).replacingOccurrences(of: ".0", with: "") }
private func decimalStudy(_ raw: String, max limit: Double = 100) -> Double? {
    guard let n = Double(raw.replacingOccurrences(of: ",", with: ".")), n.isFinite, (0...limit).contains(n) else { return nil }
    return roundedStudy(n)
}

private struct GradeLine: Identifiable {
    static let labels = ["A+", "A0", "A-", "B+", "B0", "B-", "C+", "C0", "C-", "D+", "D0", "D-", "F"]
    static let points = [4.3, 4, 3.7, 3.3, 3, 2.7, 2.3, 2, 1.7, 1.3, 1, 0.7, 0]
    let id = UUID()
    let semester: Int
    var name = "", credit = "", grade = ""
    static func stat(_ rows: [GradeLine]) -> (Double?, Double) {
        var sum = 0.0, credits = 0.0
        for row in rows {
            guard let i = labels.firstIndex(of: row.grade), let c = decimalStudy(row.credit, max: 30), c > 0 else { continue }
            sum += points[i] * c
            credits += c
        }
        return (credits > 0 ? (sum / credits * 100).rounded() / 100 : nil, roundedStudy(credits))
    }
}

private struct TestLine: Identifiable {
    let id = UUID()
    var name = "", threshold = "60"
    var weights = ["30", "30", "40"], scores = ["", "", ""]
    var result: (earned: Double, needed: Double, left: Double, total: Double, valid: Bool, impossible: Bool) {
        var earned = 0.0, left = 0.0, total = 0.0
        var valid = decimalStudy(threshold) != nil
        for i in weights.indices {
            guard let weight = decimalStudy(weights[i])?.rounded() else { valid = false; continue }
            total += weight
            if scores[i].isEmpty { left += weight }
            else if let score = decimalStudy(scores[i]) { earned += score * weight / 100 }
            else { valid = false }
        }
        let raw = left > 0 ? max(0, (decimalStudy(threshold) ?? 0) - earned) * 100 / left : 0
        return (roundedStudy(earned), roundedStudy(raw), left, total, valid, raw > 100)
    }
}

private func studyTerm() -> Int {
    let now = Date(), clock = seoulCalendar
    let m = clock.component(.month, from: now)
    return (clock.component(.year, from: now) - (m < 3 ? 1 : 0)) * 10 + ((3...7).contains(m) ? 1 : 2)
}

private struct StudyCalculator: View {
    let api: MemberAPI
    let token: String
    let fail: Bool
    @Environment(\.dynamicTypeSize) private var size
    @State private var semester = studyTerm()
    @State private var grades: [GradeLine] = []
    @State private var tests: [TestLine] = []
    @FocusState private var typing: Bool
    @State private var warning = 80.0
    @State private var ranks: [Int: String] = [:]
    @State private var request: UUID?
    @State private var notice = ""
    private var layout: AnyLayout { size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(spacing: 6)) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if fail { failures } else { gpa }
            if !notice.isEmpty { Text(notice).font(.footnote).foregroundColor(.secondary) }
            Text("이 화면에서만 계산합니다. 홈으로 돌아가거나 앱을 백그라운드로 보내면 입력이 사라집니다.")
                .font(.footnote).foregroundColor(.secondary)
        }.textFieldStyle(.roundedBorder).font(.subheadline)
        .focused($typing)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("완료") { typing = false }
            }
        }
        .onChange(of: typing) { active in
            guard !active, fail else { return }
            tests.sort { a, b in
                let first = a.scores.contains { !$0.isEmpty }
                let second = b.scores.contains { !$0.isEmpty }
                if first != second { return first }
                if a.result.needed != b.result.needed { return a.result.needed > b.result.needed }
                return a.name.localizedStandardCompare(b.name) == .orderedAscending
            }
        }
        .onChange(of: fail) { _ in request = nil; notice = "" }
        .onChange(of: semester) { _ in request = nil; notice = "" }
        .task(id: request) {
            guard let key = request else { return }
            do {
                let plan = try await api.fetch(token, friend: "", selected: 0)
                guard !Task.isCancelled, key == request else { return }
                var names = Set(fail ? tests.map(\.name) : grades.filter { $0.semester == semester }.map(\.name))
                var count = 0
                for block in plan.week ?? [] {
                    let name = block.subject.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !name.isEmpty, names.insert(name).inserted else { continue }
                    add(name)
                    count += 1
                }
                notice = count == 0 ? "새로 가져올 과목이 없어요." : "현재 확정 시간표에서 \(count)개를 추가했어요."
            } catch {
                guard !Task.isCancelled, key == request else { return }
                notice = "시간표를 불러오지 못했어요."
            }
            request = nil
        }
    }

    private func add(_ name: String) {
        if fail { tests.append(TestLine(name: name)) }
        else { grades.append(GradeLine(semester: semester, name: name)) }
    }

    private var actions: some View {
        layout {
            Button("＋ 과목 추가") { add(""); Haptics.signal(.select) }.buttonStyle(.borderedProminent)
            Button(fail ? "시간표에서 다시 불러오기" : "시간표에서 불러오기") { request = UUID() }
                .buttonStyle(.bordered).disabled(request != nil || (!fail && semester != studyTerm()))
        }
    }

    private var gpa: some View {
        let rows = grades.filter { $0.semester == semester }
        return VStack(alignment: .leading, spacing: 14) {
            layout {
                Text("학기").bold()
                Picker("학기", selection: $semester) {
                    ForEach(terms, id: \.self) { k in Text("\(String(k / 10))년 \(k % 10)학기").tag(k) }
                }.labelsHidden()
                Spacer()
                Menu("＋ 다른 학기") {
                    ForEach((2000...2100).reversed(), id: \.self) { year in
                        Menu(String(year)) {
                            ForEach(1...2, id: \.self) { term in Button("\(term)학기") { semester = year * 10 + term } }
                        }
                    }
                }.font(.footnote)
            }
            if !size.isAccessibilitySize {
                HStack(spacing: 6) {
                    Text("과목").frame(maxWidth: .infinity, alignment: .leading)
                    Text("학점").frame(width: 64)
                    Text("성적").frame(width: 72)
                    Spacer().frame(width: 44)
                }.font(.caption.bold()).foregroundColor(.secondary)
            }
            if rows.isEmpty { Text("아래 버튼으로 과목을 추가하거나 시간표에서 불러오세요.").foregroundColor(.secondary) }
            ForEach($grades) { $row in
                if row.semester == semester {
                    layout {
                        TextField("과목", text: $row.name)
                        TextField("학점", text: $row.credit).keyboardType(.decimalPad).frame(width: 64)
                        Picker("성적", selection: $row.grade) {
                            Text("—").tag("")
                            ForEach(GradeLine.labels, id: \.self) { Text($0).tag($0) }
                        }.labelsHidden().frame(minWidth: 72)
                        Button(role: .destructive) { grades.removeAll { $0.id == row.id } } label: {
                            Image(systemName: "xmark").frame(width: 44, height: 44)
                        }.accessibilityLabel("과목 삭제")
                    }
                }
            }
            if rows.contains(where: { !$0.credit.isEmpty && decimalStudy($0.credit, max: 30) == nil }) {
                Text("0~30 범위 밖의 학점은 계산에서 제외됩니다.").foregroundColor(.red)
            }
            actions
            layout {
                stat("이 학기 평점", rows)
                stat("누적 평점", grades)
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("이 학기 등수").font(.headline)
                rank("학위교육", 0)
                rank("생활/훈련", 2)
            }.studyCard()
            trends
        }
    }

    private var terms: [Int] {
        let now = studyTerm()
        var values = Set(grades.map(\.semester) + ranks.keys.map { $0 / 10 } + [semester])
        for y in (now / 10 - 4)...(now / 10) {
            for t in 1...2 where y * 10 + t <= now { values.insert(y * 10 + t) }
        }
        return values.sorted(by: >)
    }

    private func stat(_ title: String, _ rows: [GradeLine]) -> some View {
        let (value, credits) = GradeLine.stat(rows)
        return VStack(alignment: .leading) {
            Text(title).font(.caption.bold())
            Text(value.map { String(format: "%.2f", $0) } ?? "—").font(.title.bold()).foregroundColor(StudyStyle.strong)
            Text("\(displayStudy(credits))학점").font(.caption)
        }.studyCard()
    }

    private func percentile(_ key: Int) -> Double? {
        guard let r = Int(ranks[key] ?? ""), let n = Int(ranks[key + 1] ?? ""), r > 0, n >= r else { return nil }
        return roundedStudy(Double(n - r + 1) / Double(n) * 100)
    }

    private func rankText(_ key: Int) -> Binding<String> {
        Binding(get: { ranks[key] ?? "" }, set: { ranks[key] = $0 })
    }

    private func rank(_ title: String, _ index: Int) -> some View {
        let key = semester * 10 + index
        return layout {
            Text(title).bold()
            HStack {
                TextField("등수", text: rankText(key)).accessibilityLabel(title + " 등수")
                Text("/")
                TextField("총원", text: rankText(key + 1)).accessibilityLabel(title + " 총원")
            }.keyboardType(.numberPad)
            if let p = percentile(key) { Text(String(format: "상위 %.1f%%", 100 - p)).font(.caption) }
        }
    }

    @ViewBuilder private var trends: some View {
        let keys = terms.reversed()
        let points = keys.filter { k in GradeLine.stat(grades.filter { $0.semester == k }).0 != nil }
        if !points.isEmpty {
            VStack(alignment: .leading) {
                Text("학기별 평점 추이").bold()
                Chart(points, id: \.self) { k in
                    let value = GradeLine.stat(grades.filter { $0.semester == k }).0 ?? 0
                    let label = "\(k / 10)-\(k % 10)"
                    LineMark(x: .value("학기", label), y: .value("평점", value))
                    PointMark(x: .value("학기", label), y: .value("평점", value))
                }.chartYScale(domain: 0...4.3).frame(height: 140)
            }.studyCard()
        }
        if keys.contains(where: { percentile($0 * 10) != nil || percentile($0 * 10 + 2) != nil }) {
            VStack(alignment: .leading) {
                Text("등수 추이 (백분위 · 높을수록 상위권)").bold()
                Chart {
                    ForEach([0, 2], id: \.self) { index in
                        ForEach(Array(keys), id: \.self) { k in
                            if let p = percentile(k * 10 + index) {
                                let label = "\(k / 10)-\(k % 10)"
                                LineMark(x: .value("학기", label), y: .value("백분위", p))
                                    .foregroundStyle(by: .value("구분", index == 0 ? "학위교육" : "생활/훈련"))
                                    .symbol(.circle)
                            }
                        }
                    }
                }.chartYScale(domain: 0...100).frame(height: 150)
            }.studyCard()
        }
    }

    private var failures: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading) {
                HStack { Text("경고 기준 원점수").bold(); Spacer(); Text("\(Int(warning))").bold() }
                Slider(value: $warning, in: 0...100, step: 1).accessibilityLabel("경고 기준 원점수")
                Text("남은 평가에 필요한 원점수가 이 값을 넘는 과목을 빨갛게 표시해요.").font(.caption)
            }.studyCard()
            if tests.isEmpty { Text("과목을 추가하거나 시간표에서 불러오세요.").foregroundColor(.secondary) }
            ForEach($tests) { $test in
                FailureCard(test: $test, warning: warning) { tests.removeAll { $0.id == test.id } }
            }
            actions
        }
    }
}

private struct FailureCard: View {
    @Binding var test: TestLine
    let warning: Double
    let remove: () -> Void
    @Environment(\.dynamicTypeSize) private var size
    var body: some View {
        let result = test.result
        let warn = result.valid && result.left > 0 && result.needed > warning
        let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout()) : AnyLayout(HStackLayout(spacing: 6))
        VStack(alignment: .leading, spacing: 10) {
            layout {
                TextField("과목명", text: $test.name)
                HStack {
                    Text("과락")
                    TextField("기준", text: $test.threshold).keyboardType(.decimalPad).frame(width: 58)
                    Button("삭제", role: .destructive, action: remove)
                }
            }
            if !result.valid { Text("점수와 비율은 0~100으로 입력하세요.").foregroundColor(.red) }
            else if result.total != 100 { Text("반영비율 합이 \(displayStudy(result.total))%예요 (100% 권장).").foregroundColor(.orange) }
            layout {
                ForEach(0..<3, id: \.self) { i in
                    let label = ["수시", "중간", "기말"][i]
                    VStack {
                        HStack(spacing: 2) {
                            Text(label).bold()
                            TextField("비율", text: $test.weights[i]).keyboardType(.numberPad).accessibilityLabel(label + " 비율")
                            Text("%")
                        }
                        TextField("점수", text: $test.scores[i]).keyboardType(.decimalPad).accessibilityLabel(label + " 점수")
                        if let raw = decimalStudy(test.scores[i]), let w = decimalStudy(test.weights[i]) {
                            Text("확보 \(displayStudy(raw * w.rounded() / 100))점").font(.caption)
                        } else if result.valid && test.scores[i].isEmpty {
                            Button {
                                test.scores[i] = displayStudy(result.needed)
                            } label: {
                                VStack {
                                    Text(result.impossible ? "불가" : displayStudy(result.needed)).font(.headline)
                                    Text(result.impossible ? "100점↑ 필요" : "필요한 점수").font(.caption2)
                                }.frame(maxWidth: .infinity, minHeight: 48)
                            }.disabled(result.impossible || result.left == 0)
                        }
                    }.multilineTextAlignment(.center).frame(maxWidth: .infinity)
                }
            }
            if result.valid {
                Text("현재 원점수합 \(displayStudy(result.earned)) / 과락 \(test.threshold)")
                if result.impossible { Text("현 점수로 통과 불가").foregroundColor(.red) }
                else if result.left == 0 {
                    Text(result.earned >= (decimalStudy(test.threshold) ?? 60) ? "통과 ✓" : "과락").bold()
                } else if warn { Text("경고 기준 초과").foregroundColor(.red) }
            }
        }.studyCard(warning: warn)
    }
}
#endif
