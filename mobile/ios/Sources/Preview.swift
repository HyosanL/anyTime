#if DEBUG
import SwiftUI

private enum Sample: String, CaseIterable {
    case lesson = "수업 중", gap = "공강", done = "종료", empty = "빈 날"
    case live = "서울 현재 시각", friend = "친구 공개", hidden = "공유 철회", failure = "오류"

    var access: Access {
        switch self {
        case .friend: return .sharedPrimary
        case .hidden: return .denied
        default: return .owner
        }
    }

    func clock(_ date: Date) -> (Int, Int, String) {
        switch self {
        case .live:
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
            return ((calendar.component(.weekday, from: date) + 5) % 7 + 1,
                    calendar.component(.hour, from: date) * 60 + calendar.component(.minute, from: date), "서울")
        case .empty: return (7, 550, "일요일")
        case .done: return (1, 760, "월요일")
        case .gap: return (1, 600, "월요일")
        default: return (1, 550, "월요일")
        }
    }
}

struct PreviewScreen: View {
    @State private var sample = Sample.lesson
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("오늘 시간표").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                Text("개발용 합성 자료 · 위치 사용 안 함")
                Menu {
                    ForEach(Sample.allCases, id: \.self) { option in
                        Button(option.rawValue) { sample = option }
                    }
                } label: {
                    Text("상황 선택 · " + sample.rawValue).frame(minHeight: 44)
                }.buttonStyle(.borderedProminent)
                Schedule(sample: sample).id(sample)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(20)
        }.environment(\.locale, Locale(identifier: "ko_KR"))
    }
}

private struct Schedule: View {
    let sample: Sample
    @State private var attempt = 0
    @State private var result: Result<Today?, Error>?
    @State private var blocks: [Block]?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            switch result {
            case nil: ProgressView("시간표 불러오는 중…")
            case .some(.failure):
                Text("시간표를 불러오지 못했습니다.")
                Button("다시 시도") { result = nil; attempt += 1 }
                    .buttonStyle(.bordered).controlSize(.large)
            case .some(.success(nil)): Text("공유 권한이 없습니다.")
            case .some(.success(.some(let plan))):
                Text(sample.clock(Date()).2 + " · " + hm(plan.minute))
                if plan.rows.isEmpty {
                    Text("오늘 수업이 없습니다.")
                } else {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("현재 · " + (plan.current?.subject ?? (plan.next == nil ? "수업 종료" : "빈 시간")))
                            .font(.title2.bold())
                        Text("다음 · " + (plan.next.map { hm($0.startMin) + " " + $0.subject } ?? "없음"))
                    }.padding().frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.indigo.opacity(0.12), in: RoundedRectangle(cornerRadius: 16))
                        .accessibilityElement(children: .combine)
                    ForEach(plan.rows, id: \.startMin) { row in
                        VStack(alignment: .leading) {
                            Text(hm(row.startMin) + " – " + hm(row.endMin))
                            Text(row.subject).font(.headline)
                            if !row.room.isEmpty { Text(row.room) }
                        }.accessibilityElement(children: .combine)
                        if let gap = plan.gaps.first(where: { $0.lowerBound == row.endMin }) {
                            Text("공강 · \(hm(gap.lowerBound)) – \(hm(gap.upperBound)) · \(gap.count)분")
                        }
                    }
                }
            }
        }.fixedSize(horizontal: false, vertical: true)
        .task(id: attempt) {
            do {
                try await Task.sleep(nanoseconds: 450_000_000)
                repeat {
                    let (day, minute, _) = sample.clock(Date())
                    if sample == .failure && attempt == 0 { throw ScheduleError.invalid }
                    result = .success(try Today(access: sample.access, day: day, minute: minute) {
                        if let blocks { return blocks }
                        guard let url = Bundle.main.url(forResource: "today", withExtension: "json")
                        else { throw ScheduleError.invalid }
                        let rows = try JSONDecoder().decode([Block].self, from: Data(contentsOf: url))
                        blocks = rows
                        return rows
                    })
                    if sample != .live { break }
                    try await Task.sleep(nanoseconds: 1_000_000_000)
                } while !Task.isCancelled
            } catch {
                if !Task.isCancelled { result = .failure(error) }
            }
        }
    }
}
#endif
