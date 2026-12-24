import ActivityKit
import SwiftUI
import WidgetKit

// 앱이 꺼져 있어도 첫 경계(staleDate)에서 한 번은 다음 상태로 넘어간다.
@available(iOS 16.2, *)
struct LiveState {
    let label: String
    let main: ClassAttributes.Item?
    let target: Date?
    let next: ClassAttributes.Item?

    init(_ state: ClassAttributes.ContentState, stale: Bool) {
        if !stale {
            label = state.ongoing ? "지금" : "다음"
            main = state.first
            target = state.ongoing ? state.first.end : state.first.start
            next = state.ongoing ? state.second : nil
        } else if !state.ongoing {
            label = "지금"
            main = state.first
            target = state.first.end
            next = state.second
        } else {
            label = state.second == nil ? "수업 종료" : "다음"
            main = state.second
            target = state.second?.start
            next = nil
        }
    }
}

@available(iOS 16.2, *)
struct Countdown: View {
    let target: Date?
    var body: some View {
        if let target {
            Text(timerInterval: min(Date(), target)...target, countsDown: true)
                .monospacedDigit().multilineTextAlignment(.trailing)
        }
    }
}

@available(iOS 16.2, *)
struct LiveRows: View {
    let live: LiveState
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(live.label).font(.caption).foregroundStyle(.primary.opacity(0.8))
                    if let main = live.main {
                        Text(main.subject).font(.headline).lineLimit(1).privacySensitive()
                        if !main.room.isEmpty { Text(main.room).font(.subheadline).privacySensitive() }
                    }
                }
                Spacer(minLength: 12)
                Countdown(target: live.target).font(.title2.weight(.semibold)).frame(maxWidth: 110, alignment: .trailing)
            }
            if let next = live.next {
                Divider()
                HStack {
                    Text("다음 " + [next.subject, next.room].filter { !$0.isEmpty }.joined(separator: " · "))
                        .lineLimit(1).privacySensitive()
                    Spacer(minLength: 8)
                    Text(next.start, style: .time)
                }
                .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }
}

// 배경 화면이 비치는 카드. 흰 글자가 밝은 사진에서도 읽히도록 옅은 어둠을 남긴다.
@available(iOS 16.2, *)
struct LockCard: View {
    let live: LiveState
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    var body: some View {
        LiveRows(live: live)
            .padding(16)
            .shadow(color: .black.opacity(0.45), radius: 3, y: 1)
            .environment(\.colorScheme, .dark)
            .activityBackgroundTint(.black.opacity(reduceTransparency ? 1 : 0.25))
            .activitySystemActionForegroundColor(.white)
    }
}

@available(iOS 16.2, *)
struct ClassActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ClassAttributes.self) { context in
            LockCard(live: LiveState(context.state, stale: context.isStale))
        } dynamicIsland: { context in
            let live = LiveState(context.state, stale: context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.bottom) { LiveRows(live: live) }
            } compactLeading: {
                Text(live.main.map { $0.room.isEmpty ? $0.subject : $0.room } ?? "종료").lineLimit(1).privacySensitive()
            } compactTrailing: {
                Countdown(target: live.target).frame(maxWidth: 56)
            } minimal: {
                Image(systemName: "book")
            }
        }
    }
}
