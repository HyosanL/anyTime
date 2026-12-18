#if !DEBUG
import CoreLocation
import SwiftUI

@MainActor
final class Reverification: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published var message = ""
    @Published var busy = false
    private var manager: CLLocationManager?
    private var submit: ((CLLocationCoordinate2D) async throws -> Void)?
    private var task: Task<Void, Never>?

    func begin(_ send: @escaping (CLLocationCoordinate2D) async throws -> Void) {
        let manager = CLLocationManager()
        self.manager = manager
        manager.delegate = self
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
            message = "위치 권한을 허용한 뒤 다시 눌러 주세요."
        case .authorizedAlways, .authorizedWhenInUse:
            guard manager.accuracyAuthorization == .fullAccuracy else { fail(); return }
            busy = true
            message = "위치 확인 중…"
            submit = send
            manager.desiredAccuracy = kCLLocationAccuracyBest
            manager.requestLocation()
        default: fail()
        }
    }

    func cancel() {
        task?.cancel()
        task = nil
        manager?.delegate = nil
        manager = nil
        submit = nil
        busy = false
        message = ""
    }

    private func fail() {
        cancel()
        message = "위치 권한과 허용 구역을 확인해 주세요."
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) { fail() }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard self.manager === manager, let submit, let point = locations.last,
              point.horizontalAccuracy >= 0, abs(point.timestamp.timeIntervalSinceNow) < 30
        else { fail(); return }
        self.submit = nil
        task = Task {
            do {
                try await submit(point.coordinate)
                cancel()
            } catch {
                if !Task.isCancelled { fail() }
            }
        }
    }
}

struct Reverify: View {
    let api: MemberAPI
    let token: String
    let success: () -> Void
    @StateObject private var check = Reverification()

    var body: some View {
        VStack(alignment: .leading) {
            Text("자격 재확인에만 현재 위치를 한 번 전송합니다.")
            Button("현재 위치로 자격 재확인") {
                check.begin { point in
                    try await api.reverify(token, lat: point.latitude, lng: point.longitude)
                    try Task.checkCancellation()
                    success()
                }
            }.disabled(check.busy)
            Text(check.message)
        }.onDisappear { check.cancel() }
    }
}
#endif
