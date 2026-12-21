#if !DEBUG
import SwiftUI
import FirebaseCore
import FirebaseMessaging
import UserNotifications
import UIKit

@MainActor
final class ChangePush: NSObject, ObservableObject, MessagingDelegate {
    static let shared = ChangePush()
    @Published private(set) var busy = false
    @Published private(set) var enabled = false
    @Published private(set) var status = ""
    private var delivered: Double = 0
    private var session = ""
    private var register: ((Data) -> Void)?
    private let identifier = "schedule-change"

    private static let topic = "anytime_service_v1"
    private var expires: Int64 = 0
    private var lastNotice: Int64 = 0
    private var expiry: Task<Void, Never>?
    private var timeout: Task<Void, Never>?
    private var attempt = UUID()
    private var topicRequested = false
    private var deviceToken = ""
    private var apns: Data?
    private var noticeID: String { "service-notice-" + session }
    private var now: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    // The ID token can only shorten the local window. It grants no additional access.
    private func deadline(_ token: String) -> Int64 {
        let parts = token.split(separator: ".")
        guard parts.count == 3 else { return 0 }
        var payload = String(parts[1]).replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        payload += String(repeating: "=", count: (4 - payload.count % 4) % 4)
        struct Claims: Decodable { let exp: Int64 }
        guard let data = Data(base64Encoded: payload),
              let claims = try? JSONDecoder().decode(Claims.self, from: data),
              claims.exp > 0, claims.exp <= Int64.max / 1000 else { return 0 }
        return min(now + 3600000, claims.exp * 1000)
    }

    private func remove(_ id: String) {
        let center = UNUserNotificationCenter.current()
        center.removeDeliveredNotifications(withIdentifiers: [id])
        center.removePendingNotificationRequests(withIdentifiers: [id])
    }

    private func stop(_ message: String = "") {
        remove(expires > 0 ? noticeID : identifier)
        let cancel = topicRequested
        topicRequested = false
        expiry?.cancel()
        timeout?.cancel()
        timeout = nil
        attempt = UUID()
        expires = 0
        apns = nil
        deviceToken = ""
        delivered = 0
        session = ""
        enabled = false
        register = nil
        busy = false
        status = message
        if cancel { unsubscribe() }
    }

    func clear(api: MemberAPI, member: Member?) {
        let previous = session
        stop()
        guard !api.existing, !previous.isEmpty, let member else { return }
        Task { try? await api.push(member.token, session: previous, device: nil) }
    }

    private func active(_ nonce: String) -> Bool {
        guard !nonce.isEmpty, session == nonce, expires > 0 else { return false }
        guard now < expires else { stop("로그인이 만료되었습니다."); return false }
        return true
    }

    private func unsubscribe() {
        Task {
            do {
                try await Messaging.messaging().unsubscribe(fromTopic: Self.topic)
                // An older removal may finish after the next opt-in.
                if topicRequested && active(session) { subscribe(deviceToken) }
            } catch {
                if session.isEmpty { status = "기기 알림은 꺼졌지만 구독 해제를 확인하지 못했습니다." }
            }
        }
    }

    private func startTimeout() {
        timeout?.cancel()
        let nonce = session
        timeout = Task {
            do { try await Task.sleep(nanoseconds: 30_000_000_000) } catch { return }
            if session == nonce && busy { failed() }
        }
    }

    private func subscribe(_ token: String) {
        guard active(session), !token.isEmpty else { return }
        deviceToken = token
        topicRequested = true
        enabled = false
        busy = true
        let nonce = session
        let current = UUID()
        attempt = current
        startTimeout()
        Task {
            guard current == attempt, active(nonce) else { return }
            do {
                try await Messaging.messaging().subscribe(toTopic: Self.topic)
                guard current == attempt else {
                    if !topicRequested { unsubscribe() }
                    return
                }
                guard active(nonce) else { return }
                timeout?.cancel()
                enabled = true
                busy = false
                status = "현재 로그인 동안 전체 공지를 받습니다."
            } catch {
                if current == attempt { failed() }
            }
        }
    }

    nonisolated func messaging(_ messaging: Messaging, didReceiveRegistrationToken fcmToken: String?) {
        guard let token = fcmToken, !token.isEmpty else { return }
        Task { @MainActor in
            guard self.topicRequested, self.deviceToken != token,
                  Messaging.messaging().fcmToken == token else { return }
            self.subscribe(token)
        }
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
        if api.existing {
            expires = deadline(member.token)
            guard expires > now else { stop("다시 로그인해 주세요."); return }
            let duration = UInt64(max(1, expires - now)) * 1_000_000
            expiry = Task {
                do { try await Task.sleep(nanoseconds: duration) } catch { return }
                if session == nonce { stop("공지 수신 기간이 끝났습니다.") }
            }
        }
        busy = true
        status = "기기 등록 중…"
        Task {
            let granted = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
            guard session == nonce else { return }
            guard granted == true else {
                stop("기기 설정에서 알림을 허용해 주세요.")
                return
            }
            if api.existing && !active(nonce) { return }
            if FirebaseApp.app() == nil {
                let options = FirebaseOptions(googleAppID: appID, gcmSenderID: String(appID.split(separator: ":")[1]))
                options.apiKey = api.client
                options.projectID = api.project
                FirebaseApp.configure(options: options)
            }
            if api.existing { Messaging.messaging().delegate = self }
            else {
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
                            self.timeout?.cancel()
                            self.status = "현재 로그인 동안 이 기기로 알립니다."
                        } catch {
                            if self.session == nonce { self.failed() }
                        }
                    }
                }
            }
            startTimeout()
            UIApplication.shared.registerForRemoteNotifications()
        }
    }

    private func failed() {
        stop("기기 등록에 실패했습니다. 다시 시도해 주세요.")
    }

    func received(_ token: Data) {
        if expires > 0 {
            guard active(session), FirebaseApp.app() != nil, timeout != nil,
                  !token.isEmpty, token != apns else { return }
            apns = token
            enabled = false
            busy = true
            startTimeout()
            let nonce = session
            let current = UUID()
            attempt = current
            Messaging.messaging().apnsToken = token
            Task {
                do {
                    let device = try await Messaging.messaging().token()
                    guard current == attempt, active(nonce) else { return }
                    subscribe(device)
                } catch {
                    if current == attempt { failed() }
                }
            }
            return
        }
        let callback = register
        register = nil
        callback?(token)
    }

    func registrationFailed() { if busy && timeout != nil { failed() } }

    private func receiveNotice(_ info: [AnyHashable: Any], completion: @escaping (UIBackgroundFetchResult) -> Void) {
        let time = now
        guard active(session), enabled, topicRequested,
              let aps = info["aps"] as? [String: Any], aps.count == 1, aps["content-available"] as? Int == 1,
              info.keys.allSatisfy({ key in
                  guard let name = key as? String else { return false }
                  return ["aps", "kind", "until"].contains(name) || name.hasPrefix("google.") || name.hasPrefix("gcm.")
              }),
              info["kind"] as? String == "serviceNotice",
              let raw = info["until"] as? String, let end = Int64(raw), String(end) == raw,
              end > max(time, lastNotice), end <= time + 120000 else { completion(.noData); return }
        lastNotice = end
        let content = UNMutableNotificationContent()
        content.title = "애타 · 전체 공지"
        content.body = "새 서비스 공지가 있습니다."
        content.sound = .default
        let id = noticeID
        let nonce = session
        let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request) { error in
            DispatchQueue.main.async {
                guard self.active(nonce), self.enabled else {
                    self.remove(id)
                    completion(.noData)
                    return
                }
                completion(error == nil ? .newData : .failed)
            }
        }
    }

    func receive(_ info: [AnyHashable: Any], completion: @escaping (UIBackgroundFetchResult) -> Void) {
        if expires > 0 { receiveNotice(info, completion: completion); return }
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
        Section(api.existing ? "전체 공지 알림" : "시간표 변경 알림") {
            Text(api.existing ? "[선택] 전체 공지를 받기 위해 Google Firebase에서 기기 푸시 토큰으로 공개 공지 채널을 구독합니다. 개인 메시지는 받지 않습니다. 현재 로그인 중 최대 1시간 표시하며 끄거나 로그아웃하면 구독 해제를 요청합니다. 앱 강제 종료나 연결 실패 시 구독이 남을 수 있습니다. 거부해도 앱을 이용할 수 있습니다." : "[선택] 시간표 변경 알림을 위해 기기 푸시 토큰과 임시 식별자를 서버에 등록합니다. 로그인 중 최대 1시간 사용합니다. 끄거나 로그아웃하면 등록 해제를 요청합니다. 연결 실패 시 만료된 기록은 다음 변경·재등록·계정 삭제까지 남을 수 있습니다. 거부해도 시간표를 이용할 수 있습니다. 마지막 기기 한 대만 받습니다.").font(.footnote)
            let label = api.existing ? "전체 공지" : "변경"
            Button(settings.busy ? "등록 취소" : settings.enabled ? "\(label) 알림 끄기" : "동의하고 \(label) 알림 켜기") {
                if settings.enabled || settings.busy { settings.clear(api: api, member: member) }
                else { settings.enable(api: api, member: member) }
            }.disabled(!api.existing && settings.busy)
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
