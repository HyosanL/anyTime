import UIKit
import BackgroundTasks
import UserNotifications
import WidgetKit
import Capacitor
#if canImport(FirebaseMessagingPlugin)
import FirebaseMessagingPlugin
#endif

class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Discard only the old, session-specific cache and notification identifiers.
        let files = FileManager.default
        let cache = files.urls(for: .cachesDirectory, in: .userDomainMask).first
        let group = files.containerURL(forSecurityApplicationGroupIdentifier: "group.app.rokafa.anytime")
        for url in [cache?.appendingPathComponent("today-copy.json"),
                    group?.appendingPathComponent("Library/Caches/anytime-hours.json")].compactMap({ $0 }) {
            if files.fileExists(atPath: url.path) {
                try? files.removeItem(at: url)
                WidgetCenter.shared.reloadTimelines(ofKind: "AnyTimeSchedule")
            }
        }
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ["anytime.next.class"])
        center.removeDeliveredNotifications(withIdentifiers: ["anytime.next.class", "schedule-change"])
        // 수업 경계에 실시간 현황을 고치도록 iOS 에 부탁한다. 실행 시각은 보장되지 않는다.
        BGTaskScheduler.shared.register(forTaskWithIdentifier: "app.rokafa.anytime.live", using: .main) { task in
            guard #available(iOS 16.2, *) else { return task.setTaskCompleted(success: true) }
            Task { @MainActor in
                await LiveClass.sync()
                task.setTaskCompleted(success: true)
            }
        }
        return true
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        ApplicationDelegateProxy.shared.application(application, supportedInterfaceOrientationsFor: window)
    }
}

#if canImport(FirebaseMessagingPlugin)
extension AppDelegate {
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                     fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        FirebaseMessagingPlugin.handleRemoteNotificationReceived(userInfo, completionHandler: completionHandler)
    }
}
#endif
