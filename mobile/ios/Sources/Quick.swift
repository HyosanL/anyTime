#if !DEBUG
import SwiftUI
import LocalAuthentication
import WidgetKit
import UIKit

@MainActor
enum Quick {
    static var url: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("today-copy.json")
    }

    static func read(_ file: URL?) -> DayCopy? {
        guard let file, let data = try? Data(contentsOf: file) else { return nil }
        guard let copy = try? JSONDecoder().decode(DayCopy.self, from: data), copy.at(Date()) != nil else {
            try? FileManager.default.removeItem(at: file)
            return nil
        }
        return copy
    }

    static func prune() {
        for file in [url, WidgetCopy.url].compactMap({ $0 }) {
            guard let values = try? file.resourceValues(forKeys: [.contentModificationDateKey]),
                  let saved = values.contentModificationDate else { continue }
            if !seoulCalendar.isDate(saved, inSameDayAs: Date()) {
                try? FileManager.default.removeItem(at: file)
                if file == WidgetCopy.url { WidgetCenter.shared.reloadTimelines(ofKind: WidgetCopy.kind) }
            }
        }
    }

    static func clear() {
        try? FileManager.default.removeItem(at: url)
        if let file = WidgetCopy.url {
            try? FileManager.default.removeItem(at: file)
            WidgetCenter.shared.reloadTimelines(ofKind: WidgetCopy.kind)
        }
    }

    static func save(_ plan: Today, widget: Bool) throws {
        if !widget && !LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) {
            throw MemberFailure.restricted
        }
        guard let copy = DayCopy(plan, now: Date(), timesOnly: widget) else { throw MemberFailure.stale }
        let file: URL
        if widget {
            guard let shared = WidgetCopy.url else { throw MemberFailure.restricted }
            file = shared
        } else { file = url }
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(copy).write(to: file, options: [.atomic, .completeFileProtection])
        if widget { WidgetCenter.shared.reloadTimelines(ofKind: WidgetCopy.kind) }
        Haptics.signal(.confirm)
    }
}

struct QuickControls: View {
    let plan: Today
    @State private var status = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("오늘 시간표 보관").font(.headline)
            Text("서울 자정까지 보관합니다. 오프라인에는 과목과 시간만, 위젯에는 시간만 표시합니다. 변경 후 다시 저장하세요.")
            ForEach([false, true], id: \.self) { widget in
                Button(widget ? "위젯 시간 표시" : "오프라인 저장") {
                    do {
                        try Quick.save(plan, widget: widget)
                        status = widget ? "홈 화면에 애타 위젯을 추가하세요." : "기기 잠금 확인 후 오프라인에서 볼 수 있습니다."
                    } catch { Haptics.signal(.reject); status = "저장할 수 없습니다. 기기 잠금과 위젯 설정을 확인해 주세요." }
                }
            }
            Button("오프라인 자료와 위젯 지우기") {
                Quick.clear()
                status = "저장한 시간표와 위젯을 비웠습니다."
            }
            if !status.isEmpty { Text(status) }
        }
    }
}

struct OfflineAccess: View {
    @Environment(\.scenePhase) private var phase
    @State private var clockDate = Date()
    @State private var copy: DayCopy?
    @State private var message = ""
    @State private var auth: LAContext?

    private func lock() {
        auth?.invalidate()
        auth = nil
        copy = nil
    }

    private func open() {
        let challenge = LAContext()
        auth = challenge
        Task { @MainActor in
            let allowed = try? await challenge.evaluatePolicy(.deviceOwnerAuthentication,
                localizedReason: "저장한 오늘 시간표를 엽니다.")
            guard auth === challenge else { return }
            auth = nil
            guard allowed == true else { message = "기기 잠금을 확인해 주세요."; return }
            clockDate = Date()
            copy = Quick.read(Quick.url)
            message = copy == nil ? "오늘 저장한 시간표가 없거나 만료되었습니다." : ""
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let copy, phase == .active {
                VStack(alignment: .leading, spacing: 10) {
                    if let plan = copy.at(clockDate) {
                        let clock = seoulCalendar.dateComponents([.hour, .minute], from: copy.saved)
                        Text("오프라인 · 서울 " + hm((clock.hour ?? 0) * 60 + (clock.minute ?? 0)) + " 저장본").font(.headline)
                        Text("저장 이후 변경은 반영되지 않습니다.")
                        TodayContent(plan: plan)
                    } else { Text("저장한 시간표가 만료되었습니다.") }
                }.privacySensitive()
                .task(id: copy.saved) {
                    clockDate = Date()
                    while !Task.isCancelled, let next = copy.nextDisplay(after: clockDate) {
                        let seconds = max(0.01, next.timeIntervalSinceNow)
                        do { try await Task.sleep(nanoseconds: UInt64(min(86400, seconds) * 1_000_000_000)) }
                        catch { return }
                        clockDate = Date()
                    }
                    if !Task.isCancelled { lock(); message = "저장한 시간표가 만료되었습니다." }
                }
                Button("닫기") { lock() }
            } else if FileManager.default.fileExists(atPath: Quick.url.path) {
                Button("저장한 오늘 시간표 열기", action: open).disabled(auth != nil)
            }
            if FileManager.default.fileExists(atPath: Quick.url.path) ||
                WidgetCopy.url.map({ FileManager.default.fileExists(atPath: $0.path) }) == true {
                Button("오프라인 자료와 위젯 지우기") {
                    lock()
                    Quick.clear()
                    message = "저장한 시간표와 위젯을 비웠습니다."
                }
            }
            if !message.isEmpty { Text(message) }
        }
        .onDisappear { lock() }
        .onChange(of: phase) { if $0 == .background { lock() } }
    }
}
#endif
