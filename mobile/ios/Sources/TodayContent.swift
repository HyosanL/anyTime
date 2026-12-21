import SwiftUI

struct TodayContent: View {
    let plan: Today
    @AppStorage("rooms") private var showRooms = true
    var body: some View {
        if plan.week == nil && plan.rows.contains(where: { !$0.room.isEmpty }) {
            Toggle("강의실 표시", isOn: $showRooms)
        }
        if plan.rows.isEmpty {
            Text(plan.isToday ? "오늘 수업이 없습니다." : "이 요일에는 수업이 없습니다.")
        } else {
            if plan.isToday {
                VStack(alignment: .leading, spacing: 8) {
                    if let current = plan.current {
                        Label("종료까지 \(current.endMin - plan.minute)분", systemImage: "clock")
                            .font(.subheadline.bold()).foregroundStyle(.secondary)
                        ProgressView(value: Double(plan.minute - current.startMin), total: Double(current.endMin - current.startMin))
                            .tint(.indigo)
                    } else if let next = plan.next {
                        Label("시작까지 \(next.startMin - plan.minute)분", systemImage: "clock")
                    }
                    Text("현재 · " + (plan.current?.subject ?? (plan.next == nil ? "수업 종료" : "빈 시간")))
                        .font(.title2.bold())
                    Text("다음 · " + (plan.next.map { hm($0.startMin) + " " + $0.subject } ?? "없음"))
                }.padding().frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.indigo.opacity(0.12), in: RoundedRectangle(cornerRadius: 16))
                    .accessibilityElement(children: .combine)
            }
            ForEach(plan.rows, id: \.startMin) { row in
                VStack(alignment: .leading) {
                    Label(hm(row.startMin) + " – " + hm(row.endMin),
                          systemImage: plan.current == row ? "clock.fill" : "clock")
                        .font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                    Text(row.subject).font(.headline)
                    if showRooms && !row.room.isEmpty { Label(row.room, systemImage: "mappin").font(.subheadline) }
                }.accessibilityElement(children: .combine)
                Divider()
                if let gap = plan.gaps.first(where: { $0.lowerBound == row.endMin }) {
                    Text("공강 · \(hm(gap.lowerBound)) – \(hm(gap.upperBound)) · \(gap.count)분")
                }
            }
        }
    }
}
