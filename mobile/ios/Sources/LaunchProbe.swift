#if targetEnvironment(simulator) && !DEBUG
import SwiftUI

struct LaunchProbe: ViewModifier {
    @Environment(\.scenePhase) private var phase
    func body(content: Content) -> some View {
        content.task(id: phase) {
            guard phase == .active,
                  ProcessInfo.processInfo.arguments.contains("--verify-anytime-scene") else { return }
            let marker = FileManager.default.temporaryDirectory.appendingPathComponent("anytime-scene-ready")
            let pid = String(ProcessInfo.processInfo.processIdentifier)
            try? pid.write(to: marker, atomically: true, encoding: .utf8)
        }
    }
}
#endif
