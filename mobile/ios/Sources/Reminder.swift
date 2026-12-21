#if !DEBUG
import SwiftUI
import UserNotifications
import UIKit

@MainActor
final class Reminders: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    private let center = UNUserNotificationCenter.current()
    private let identifier = "anytime.next.class"
    private var generation = 0
    @Published private(set) var pending: ClassReminder?
    @Published private(set) var message = ""
    @Published private(set) var busy = false

    override init() {
        super.init()
        center.delegate = self
        Task { [weak self] in
            guard let self else { return }
            let requests = await center.pendingNotificationRequests()
            guard generation == 0, !busy, pending == nil,
                  let request = requests.first(where: { $0.identifier == identifier }),
                  let seconds = request.content.userInfo["start"] as? Double,
                  let trigger = request.trigger as? UNCalendarNotificationTrigger,
                  let fire = trigger.nextTriggerDate() else { return }
            let start = Date(timeIntervalSince1970: seconds)
            if start > fire { pending = ClassReminder(fire: fire, start: start) }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }

    func clear() {
        generation += 1
        center.removePendingNotificationRequests(withIdentifiers: [identifier])
        center.removeDeliveredNotifications(withIdentifiers: [identifier])
        pending = nil
        message = ""
    }

    func reconcile(_ plan: Today) {
        guard let pending, plan.isToday else { return }
        if pending.start <= Date() || !plan.containsStart(pending.start, now: Date()) { clear() }
        else if pending.fire <= Date() { message = "" }
    }

    func schedule(_ plan: Today, lead: Int) {
        guard !busy else { return }
        if let pending, let request = plan.reminder(lead: lead, now: Date()), request.fire == pending.fire && request.start == pending.start {
            message = "이미 같은 알림이 예약되어 있습니다."
            return
        }
        let version = generation
        busy = true
        Task {
            defer { busy = false }
            do {
                let allowed = try await center.requestAuthorization(options: [.alert, .sound])
                guard generation == version else { return }
                guard allowed else { message = "기기 설정에서 알림을 허용해 주세요."; return }
                guard let alarm = plan.reminder(lead: lead, now: Date()) else {
                    Haptics.signal(.reject)
                    message = "다음 수업과 알림 시각을 확인해 주세요."
                    return
                }
                let content = UNMutableNotificationContent()
                content.title = "애타 · 수업 알림"
                content.body = "다음 수업이 곧 시작됩니다."
                content.sound = .default
                content.userInfo = ["start": alarm.start.timeIntervalSince1970]
                let parts = seoulCalendar.dateComponents([.timeZone, .year, .month, .day, .hour, .minute, .second], from: alarm.fire)
                let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
                try await center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: trigger))
                guard generation == version else { clear(); return }
                pending = alarm
                Haptics.signal(.confirm)
                message = "다음 수업 알림을 예약했습니다."
            } catch {
                if generation == version { Haptics.signal(.reject); message = "알림 설정을 확인해 주세요." }
            }
        }
    }
}

struct ReminderControls: View {
    let plan: Today
    @ObservedObject var alerts: Reminders

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("다음 수업 한 번만 알림").font(.headline)
            Text("수업 내용은 표시하지 않습니다. 기기 설정에 따라 전달이 늦어질 수 있습니다.")
            if let next = plan.next {
                ForEach([5, 10, 15], id: \.self) { minutes in
                    Button("\(minutes)분 전 예약") { alerts.schedule(plan, lead: minutes) }
                        .disabled(alerts.busy || next.startMin - minutes <= plan.minute)
                }
            }
            if let pending = alerts.pending, pending.fire > Date() {
                let clock = seoulCalendar.dateComponents([.hour, .minute], from: pending.fire)
                Button("서울 " + hm((clock.hour ?? 0) * 60 + (clock.minute ?? 0)) + " 알림 취소") { alerts.clear() }
            }
            if !alerts.message.isEmpty { Text(alerts.message) }
        }
    }
}
#endif
