import SwiftUI

struct TodayContent: View {
    let plan: Today
    @AppStorage("rooms") private var showRooms = true
    var body: some View {
        if plan.rows.isEmpty {
            Text(plan.isToday ? "오늘 수업이 없습니다." : "이 요일에는 수업이 없습니다.")
        } else {
            if plan.isToday {
                VStack(alignment: .leading, spacing: 8) {
                    Text("현재 · " + (plan.current?.subject ?? (plan.next == nil ? "수업 종료" : "빈 시간")))
                        .font(.title2.bold())
                    Text("다음 · " + (plan.next.map { hm($0.startMin) + " " + $0.subject } ?? "없음"))
                }.padding().frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.indigo.opacity(0.12), in: RoundedRectangle(cornerRadius: 16))
                    .accessibilityElement(children: .combine)
            }
            if plan.rows.contains(where: { !$0.room.isEmpty }) { Toggle("강의실 표시", isOn: $showRooms) }
            ForEach(plan.rows, id: \.startMin) { row in
                VStack(alignment: .leading) {
                    Text(hm(row.startMin) + " – " + hm(row.endMin))
                    Text(row.subject).font(.headline)
                    if showRooms && !row.room.isEmpty { Text(row.room) }
                }.accessibilityElement(children: .combine)
                if let gap = plan.gaps.first(where: { $0.lowerBound == row.endMin }) {
                    Text("공강 · \(hm(gap.lowerBound)) – \(hm(gap.upperBound)) · \(gap.count)분")
                }
            }
        }
    }
}
