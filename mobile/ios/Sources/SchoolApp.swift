import SwiftUI
import UIKit

#if DEBUG
final class PushDelegate: NSObject, UIApplicationDelegate {}
#endif

@main
struct SchoolApp: App {
    @UIApplicationDelegateAdaptor(PushDelegate.self) var pushDelegate
    private let launchStart = ProcessInfo.processInfo.systemUptime
    var body: some Scene {
        WindowGroup {
            #if DEBUG
            PreviewScreen()
            #else
            if let api = MemberAPI() {
                MemberScreen(api: api)
                    #if ANYTIME_SOLO
                    .onAppear { Solo.start = launchStart }
                    #endif
            } else {
                Text("회원 서비스 연결 준비 중입니다.").padding()
                    #if targetEnvironment(simulator)
                    .modifier(LaunchProbe())
                    #endif
            }
            #endif
        }
    }
}
