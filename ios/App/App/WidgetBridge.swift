import Foundation
import Capacitor
import WidgetKit

// 화면이 저장한 시간표를 위젯과 공유하는 App Group 에 옮긴다.
class BridgeController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(WidgetBridgePlugin())
    }
}

@objc(WidgetBridgePlugin)
class WidgetBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "WidgetBridgePlugin"
    let jsName = "WidgetBridge"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise)]

    @objc func save(_ call: CAPPluginCall) {
        let group = "group.app.rokafa.anytime"
        guard let value = call.getString("value"),
              FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) != nil,
              let store = UserDefaults(suiteName: group) else {
            call.reject("시간표 위젯 공유 공간을 사용할 수 없습니다.")
            return
        }
        if value.isEmpty { store.removeObject(forKey: "widget") }
        else { store.set(value, forKey: "widget") }
        WidgetCenter.shared.reloadTimelines(ofKind: "AnyTimeSchedule")
        call.resolve()
    }
}
