import SwiftUI
import UIKit

#if DEBUG
final class PushDelegate: NSObject, UIApplicationDelegate {}
#endif

@main
struct SchoolApp: App {
    @UIApplicationDelegateAdaptor(PushDelegate.self) var pushDelegate
    var body: some Scene {
        WindowGroup {
            #if DEBUG
            PreviewScreen()
            #else
            if let api = MemberAPI() {
                MemberScreen(api: api)
            } else {
                Text("회원 서비스 연결 준비 중입니다.").padding()
            }
            #endif
        }
    }
}
