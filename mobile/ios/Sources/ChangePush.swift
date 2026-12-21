#if !DEBUG
import SwiftUI
import FirebaseCore
import FirebaseMessaging
import UserNotifications
import UIKit

@MainActor
final class ChangePush: NSObject, ObservableObject {
    static let shared = ChangePush()
    @Published private(set) var busy = false
    @Published private(set) var enabled = false
    @Published private(set) var status = ""
    private var delivered: Double = 0
    private var session = ""
    private var register: ((Data) -> Void)?
    private let identifier = "schedule-change"

    func clear(api: MemberAPI, member: Member?) {
        let previous = session
        delivered = 0
        session = ""
        enabled = false
        register = nil
        busy = false
        status = ""
        let center = UNUserNotificationCenter.current()
        center.removeDeliveredNotifications(withIdentifiers: [identifier])
        center.removePendingNotificationRequests(withIdentifiers: [identifier])
        guard !previous.isEmpty, let member else { return }
        Task { try? await api.push(member.token, session: previous, device: nil) }
    }

    func enable(api: MemberAPI, member: Member) {
        guard !enabled, !busy else { return }
        guard let appID = Bundle.main.object(forInfoDictionaryKey: "PushApp") as? String,
              appID.range(of: "^1:[0-9]+:ios:[a-fA-F0-9]+$", options: .regularExpression) != nil else {
            status = "이 빌드에는 원격 알림 설정이 없습니다."
            return
        }
        let nonce = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        delivered = 0
        session = nonce
        busy = true
        status = "기기 등록 중…"
        Task {
            let granted = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
            guard session == nonce else { return }
            guard granted == true else {
                busy = false
                status = "기기 설정에서 알림을 허용해 주세요."
                return
            }
            if FirebaseApp.app() == nil {
                let options = FirebaseOptions(googleAppID: appID, gcmSenderID: String(appID.split(separator: ":")[1]))
                options.apiKey = api.client
                options.projectID = api.project
                FirebaseApp.configure(options: options)
            }
            register = { [weak self] bytes in
                guard let self, self.session == nonce else { return }
                Messaging.messaging().apnsToken = bytes
                Task { @MainActor in
                    do {
                        let token = try await Messaging.messaging().token()
                        guard self.session == nonce else { return }
                        try await api.push(member.token, session: nonce, device: token)
                        guard self.session == nonce else {
                            try? await api.push(member.token, session: nonce, device: nil)
                            return
                        }
                        self.enabled = true
                        self.busy = false
                        self.status = "현재 로그인 동안 이 기기로 알립니다."
                    } catch {
                        if self.session == nonce { self.failed() }
                    }
                }
            }
            UIApplication.shared.registerForRemoteNotifications()
            try? await Task.sleep(nanoseconds: 30_000_000_000)
            if session == nonce && busy { failed() }
        }
    }

    private func failed() {
        busy = false
        register = nil
        delivered = 0
        session = ""
        status = "기기 등록에 실패했습니다. 다시 시도해 주세요."
    }

    func received(_ token: Data) {
        let callback = register
        register = nil
        callback?(token)
    }

    func registrationFailed() { if busy { failed() } }

    func receive(_ info: [AnyHashable: Any], completion: @escaping (UIBackgroundFetchResult) -> Void) {
        guard enabled, !session.isEmpty, info["session"] as? String == session,
              info["kind"] as? String == "scheduleChanged",
              let raw = info["until"] as? String, let end = Double(raw), end > delivered,
              end > Date().timeIntervalSince1970 * 1000,
              end <= Date().timeIntervalSince1970 * 1000 + 120000 else { completion(.noData); return }
        delivered = end
        let content = UNMutableNotificationContent()
        content.title = "애타 · 시간표 변경"
        content.body = "앱에서 최신 시간표를 확인하세요."
        content.sound = .default
        let request = UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
        let nonce = session
        UNUserNotificationCenter.current().add(request) { error in
            DispatchQueue.main.async {
                if error != nil, self.session == nonce, self.delivered == end { self.delivered = 0 }
                completion(error == nil ? .newData : .failed)
            }
        }
    }
}

final class PushDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        ChangePush.shared.received(deviceToken)
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        ChangePush.shared.registrationFailed()
    }
    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                     fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        ChangePush.shared.receive(userInfo, completion: completionHandler)
    }
}

struct ChangeControls: View {
    let api: MemberAPI
    let member: Member
    @ObservedObject private var settings = ChangePush.shared
    @Environment(\.openURL) private var openURL
    @State private var unavailable = false
    var body: some View {
        Section("시간표 변경 알림") {
            Text("[선택] 시간표 변경 알림을 위해 기기 푸시 토큰과 임시 식별자를 서버에 등록합니다. 로그인 중 최대 1시간 사용합니다. 끄거나 로그아웃하면 등록 해제를 요청합니다. 연결 실패 시 만료된 기록은 다음 변경·재등록·계정 삭제까지 남을 수 있습니다. 거부해도 시간표를 이용할 수 있습니다. 마지막 기기 한 대만 받습니다.").font(.footnote)
            Button(settings.enabled ? "변경 알림 끄기" : "동의하고 변경 알림 켜기") {
                if settings.enabled { settings.clear(api: api, member: member) }
                else { settings.enable(api: api, member: member) }
            }.disabled(settings.busy)
            if !settings.status.isEmpty { Text(settings.status) }
            Button("기기 알림 설정 열기") {
                if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
                    openURL(url) { accepted in unavailable = !accepted }
                } else { unavailable = true }
            }
            if unavailable { Text("기기 설정에서 애타의 알림 항목을 열어 주세요.") }
        }
    }
}
#endif
