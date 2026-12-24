import Foundation
import Capacitor
import ActivityKit
import BackgroundTasks
import UIKit
import WidgetKit

// 화면이 저장한 시간표를 위젯과 공유하는 App Group 에 옮긴다.
class BridgeController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        webView?.allowsBackForwardNavigationGestures = true   // 화면 가장자리를 밀어 뒤로
        bridge?.registerPluginInstance(WidgetBridgePlugin())
        NotificationCenter.default.addObserver(self, selector: #selector(syncLive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
        syncLive()
    }

    @objc private func syncLive() {
        if #available(iOS 16.2, *) { Task { await LiveClass.sync() } }
    }
}

// 저장된 시간표와 켜짐 여부에 맞춰 실시간 현황을 만들고, 고치고, 지운다.
@available(iOS 16.2, *)
@MainActor
enum LiveClass {
    static func sync() async {
        let on = UserDefaults(suiteName: "group.app.rokafa.anytime")?.bool(forKey: "live") == true
        let now = Date()
        let saved = Saved.load()
        let today = Today.make(now, saved)
        let midnight = Today.seoul.startOfDay(for: now)
        let items = on && saved?.isPaused(on: now) != true ? today.remaining.prefix(2).map { block in
            ClassAttributes.Item(subject: block.badge + block.subject, room: block.room ?? "",
                                 start: midnight.addingTimeInterval(Double(block.startMin * 60)),
                                 end: midnight.addingTimeInterval(Double(block.endMin * 60)))
        } : []
        // 수업 시작 1시간 전부터 수업이 끝날 때까지 보인다.
        let lead: TimeInterval = 60 * 60
        let ongoing = today.ongoing > 0
        let begin = items.first.map { $0.start.addingTimeInterval(-lead) }
        let soon = ongoing || (begin.map { $0 <= now } ?? false)

        var content: ActivityContent<ClassAttributes.ContentState>?
        var later: Date?
        if let first = items.first {
            // 다음 일정도 1시간 안으로 이어질 때만 함께 싣는다.
            let second = items.count > 1 && items[1].start.timeIntervalSince(first.end) <= lead ? items[1] : nil
            content = ActivityContent(
                state: ClassAttributes.ContentState(ongoing: ongoing, first: first, second: second),
                staleDate: ongoing ? first.end : first.start)
            if !soon { later = begin }
        }

        // 다시 살펴볼 시각. 시스템 사정에 따라 늦어질 수 있다.
        if let when = later ?? content?.staleDate {
            let refresh = BGAppRefreshTaskRequest(identifier: "app.rokafa.anytime.live")
            refresh.earliestBeginDate = when
            try? BGTaskScheduler.shared.submit(refresh)
        }

        let all = Activity<ClassAttributes>.activities
        let running = all.filter { $0.activityState == .active || $0.activityState == .stale }
        if let content, later == nil {
            for activity in all where activity.id != running.first?.id {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
            if let activity = running.first {
                await activity.update(content)
            } else if ActivityAuthorizationInfo().areActivitiesEnabled {
                _ = try? Activity.request(attributes: ClassAttributes(), content: content, pushType: nil)
            }
            return
        }
        for activity in all { await activity.end(nil, dismissalPolicy: .immediate) }
        // 아직 이르면 iOS 26 부터는 시작 시각을 예약한다. 시작할 때 알림이 한 번 온다.
        if #available(iOS 26.0, *), let content, let later, ActivityAuthorizationInfo().areActivitiesEnabled {
            let alert = AlertConfiguration(title: "곧 시작", body: "\(today.remaining[0].start) 시작", sound: .default)
            _ = try? Activity.request(attributes: ClassAttributes(), content: content, pushType: nil,
                                      style: .standard, alertConfiguration: alert, start: later)
        }
    }
}

@objc(WidgetBridgePlugin)
class WidgetBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "WidgetBridgePlugin"
    let jsName = "WidgetBridge"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setLive", returnType: CAPPluginReturnPromise)
    ]

    @objc func setLive(_ call: CAPPluginCall) {
        guard #available(iOS 16.2, *),
              let store = UserDefaults(suiteName: "group.app.rokafa.anytime") else {
            call.resolve(["on": false])
            return
        }
        let on = call.getBool("on") == true && ActivityAuthorizationInfo().areActivitiesEnabled
        store.set(on, forKey: "live")
        Task {
            await LiveClass.sync()
            call.resolve(["on": on])
        }
    }

    @objc func save(_ call: CAPPluginCall) {
        let group = "group.app.rokafa.anytime"
        guard let value = call.getString("value"),
              FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) != nil,
              let store = UserDefaults(suiteName: group) else {
            call.reject("시간표 위젯 공유 공간을 사용할 수 없습니다.")
            return
        }
        if value.isEmpty {
            store.removeObject(forKey: "widget")
            store.removeObject(forKey: "live")
        }
        else { store.set(value, forKey: "widget") }
        guard store.string(forKey: "widget") == (value.isEmpty ? nil : value) else {
            call.reject("시간표 위젯 저장을 확인할 수 없습니다.")
            return
        }
        WidgetCenter.shared.reloadTimelines(ofKind: "AnyTimeSchedule")
        if #available(iOS 16.2, *) { Task { await LiveClass.sync() } }
        call.resolve()
    }
}
