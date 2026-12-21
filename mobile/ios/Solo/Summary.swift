#if ANYTIME_SOLO && !DEBUG
import Foundation

enum RequestKind: String { case api, auth, push, file }

struct SoloSummary {
    static let end: TimeInterval = 1799020800
    private var metrics: [String: Int] = [:]
    private var launched = false
    private var total = 0
    private var count = 0

    mutating func ready(_ ms: Int) {
        guard !launched else { return }
        launched = true
        metrics["launch"] = 1
        metrics["readyMs"] = min(600000, max(0, ms))
    }

    private mutating func add(_ key: String) {
        metrics[key] = min(600000, (metrics[key] ?? 0) + 1)
    }

    mutating func record(_ kind: RequestKind, ok: Bool, ms: Int) {
        let suffix = ok ? "Ok" : "Fail"
        add("api" + suffix)
        if !ok { add("errors") }
        if ms >= 2000 { add("slow") }
        if kind != .api { add(kind.rawValue + suffix) }
        total += min(600000, max(0, ms))
        count += 1
    }

    mutating func take(now: TimeInterval, last: TimeInterval, build: Int) -> Data? {
        guard now < Self.end, last >= 0, now - last >= 60,
              (1...1000).contains(build), !metrics.isEmpty else { return nil }
        if count > 0 { metrics["apiMs"] = total / count }
        let body: [String: Any] = ["app": "anytime", "os": "ios", "build": build, "metrics": metrics]
        guard let data = try? JSONSerialization.data(withJSONObject: body), data.count <= 1024 else { return nil }
        metrics.removeAll()
        count = 0
        total = 0
        return data
    }
}
#endif
