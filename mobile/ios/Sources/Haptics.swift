import Foundation

enum Cue { case select, confirm, reject }

struct CueGate {
    private var last: Int?
    private var previous: Cue?

    mutating func accept(_ cue: Cue, now: Int) -> Bool {
        let interval = cue == .select ? 120 : 400
        if let last, now - last < (previous == cue ? interval : 80) { return false }
        last = now
        previous = cue
        return true
    }
}

#if canImport(UIKit)
import UIKit

@MainActor
enum Haptics {
    private static var gate = CueGate()

    static func signal(_ cue: Cue) {
        guard UIApplication.shared.applicationState == .active,
              gate.accept(cue, now: Int(ProcessInfo.processInfo.systemUptime * 1000)) else { return }
        switch cue {
        case .select: UISelectionFeedbackGenerator().selectionChanged()
        case .confirm: UINotificationFeedbackGenerator().notificationOccurred(.success)
        case .reject: UINotificationFeedbackGenerator().notificationOccurred(.error)
        }
    }
}
#endif
