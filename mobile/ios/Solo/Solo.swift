#if ANYTIME_SOLO && !DEBUG
import Foundation

@MainActor
enum Solo {
    static var start = ProcessInfo.processInfo.systemUptime
    private static var summary = SoloSummary()
    private static let key = "solo-v1.lastAttempt"

    static func record(_ kind: RequestKind, ok: Bool, ms: Int) {
        guard Date().timeIntervalSince1970 < SoloSummary.end else { return }
        summary.record(kind, ok: ok, ms: ms)
    }

    static func observe() async {
        guard Date().timeIntervalSince1970 < SoloSummary.end else { return }
        summary.ready(Int((ProcessInfo.processInfo.systemUptime - start) * 1000))
        try? await Task.sleep(nanoseconds: 10_000_000_000)
        while !Task.isCancelled && Date().timeIntervalSince1970 < SoloSummary.end {
            await flush()
            try? await Task.sleep(nanoseconds: 60_000_000_000)
        }
    }

    private static func flush() async {
        let now = Date().timeIntervalSince1970
        let prefs = UserDefaults.standard
        guard let raw = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String,
              let build = Int(raw),
              let url = URL(string: "https://aceteam.rokafa.app/api/solo-diagnostics"),
              let data = summary.take(now: now, last: prefs.double(forKey: key), build: build) else { return }
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 5
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("solo-v1", forHTTPHeaderField: "X-Ace-Consent")
        request.httpBody = data
        guard !Task.isCancelled, Date().timeIntervalSince1970 < SoloSummary.end else { return }
        prefs.set(now, forKey: key)
        _ = try? await session.data(for: request, delegate: NoRedirect())
    }
}
#endif
