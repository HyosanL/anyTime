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

struct LocationChoice: View {
    @Binding var accepted: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("가입·자격 재확인 때 정확한 위치(위도·경도)를 한 번 서버로 보내 허용 구역인지 확인합니다. 좌표는 판정에만 쓰고 회원 기록에는 저장하지 않습니다. 마지막 확인 시각은 다음 확인 또는 계정 삭제까지 보관합니다. 거부하면 가입이나 자격 갱신이 제한됩니다. 기기 설정에서 권한을 끄고 지원 창구에 철회·삭제를 요청할 수 있습니다.")
            Toggle("[필수] 이번 자격 확인을 위한 개인위치정보 수집·이용에 동의합니다.", isOn: $accepted)
        }
    }
}

struct Reverify: View {
    let api: MemberAPI
    let token: String
    let success: () -> Void
    @StateObject private var check = Reverification()
    @State private var accepted = false

    var body: some View {
        VStack(alignment: .leading) {
            LocationChoice(accepted: $accepted).disabled(check.busy)
            Button("현재 위치로 자격 재확인") {
                guard accepted else { return }
                check.begin { point in
                    accepted = false
                    try await api.reverify(token, lat: point.latitude, lng: point.longitude)
                    try Task.checkCancellation()
                    success()
                }
            }.disabled(check.busy || !accepted)
            Text(check.message)
        }.onDisappear { check.cancel() }
    }
}
#endif
