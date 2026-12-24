import ActivityKit
import Foundation

// 잠금 화면·Dynamic Island 의 실시간 수업 현황. 서버 없이 앱이 열릴 때 갱신한다.
@available(iOS 16.2, *)
struct ClassAttributes: ActivityAttributes {
    struct Item: Codable, Hashable {
        let subject: String
        let room: String
        let start: Date
        let end: Date
    }
    struct ContentState: Codable, Hashable {
        let ongoing: Bool     // 갱신한 시점에 first 가 진행 중이었는지
        let first: Item
        let second: Item?
    }
}
