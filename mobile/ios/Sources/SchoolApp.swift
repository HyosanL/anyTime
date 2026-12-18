import SwiftUI

@main
struct SchoolApp: App {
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
