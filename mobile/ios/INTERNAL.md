# anyTime 내부 테스트

## 회원용 TestFlight 후보 6

프로젝트는 project.yml, scheme은 AnyTime, 구성은 Release다. app.rokafa.anytime 앱과 app.rokafa.anytime.schedule 위젯의 빌드 번호를 함께 6으로 맞췄다. [웹앱 화면 복원 후보](../ROADMAP.md#웹앱-화면-복원-후보)의 화면 비교와 키보드 확인이 필요하다. 기존 TestFlight 5 이후의 번호 사용 여부와 소유자 한 명만 있는 그룹을 업로드 전에 다시 확인한다. 웹 연결 대상과 internal.yml은 회원용이 아니다.

- 기존 회원 시험은 Xcode Release 빌드 설정에 `ANYTIME_MEMBER_MODE=existing-v1`을 명시한다. 앱 등록은 완료했다. Firebase CLI apps:sdkconfig IOS 결과에서 프로젝트·번들 ID·앱 ID를 대조한 뒤 ANYTIME_MEMBER_PROJECT, 별도 대조한 ANYTIME_EXPECTED_PROJECT, ANYTIME_MEMBER_CLIENT와 ANYTIME_IOS_FIREBASE_APP_ID를 공급한다. 원본 설정과 인증 정보는 저장소에 넣지 않는다. 내보내기 전 앱의 MemberMode와 MemberProject, 위젯 및 App Group을 대조한다. [4번의 서버 설정](../ROADMAP.md#개인-내부-테스트-4-후보)을 유지한다. 파일 전용 `ANYTIME_MEMBER_FILE_ORIGIN=https://anytime.rokafa.app`도 xcodebuild 인자로 넘긴다. xcconfig에 URL을 직접 쓰면 이중 슬래시부터 주석으로 해석될 수 있다. 내보낸 MemberFileOrigin 전체 값과 APNs 권한을 확인한다.
- 무료 로컬 검사에는 compile.sh를 쓴다. Apple 서명과 실제 연결은 검사하지 않는다. 현재 Windows에서는 plist와 소스 구문만 확인했다.
- 시험 프로젝트의 iOS 앱 등록과 서버 함수, App Group, 푸시, 기존 앱·위젯 프로파일과 서명 신원을 대조한다. 프로젝트와 클라이언트, iOS 앱 설정을 공급하고 검사 모드와 단독 진단을 끈 뒤 Xcode 27 이상에서 Archive와 Validate를 진행한다. 프로비저닝 자동 변경과 새 키 발급을 하지 않는다.
- TestFlightInternal.plist는 로컬 내보내기 전용이다. 실제 Xcode의 export 옵션 지원을 확인하고 기존 서명 환경에서만 사용한다. 내부 전용 옵션과 번호 유지를 확인하고 Organizer에서 기존 그룹 외에 자동 배포되지 않는지 점검한다. 외부 심사·공개 출시와 자동 업로드는 진행하지 않는다. Apple 자격과 무료 실행 가능 여부는 공통 담당자가 확인한다.

## 합성 예시

이 대상은 예시 전용이다. 실제 계정, 자동 로그인, 서버, 푸시, 위젯, 실제 사용 자료를 넣지 않는다. 일반 배포에 올리지 않는다. 회원용 타깃과 분리한다.

1. 새 clone에서 이 폴더로 이동한다. 호스팅 macOS의 Xcode 27 이상, iOS SDK 27 이상과 XcodeGen으로 아래 명령을 사용한다. 기기 연결은 필요 없다.
2. 다음 업데이트 전 internal.yml의 CURRENT_PROJECT_VERSION을 올리고 스토어 식별자 app.rokafa.anytime가 동일한지 확인한다.
3. 서명은 승인된 비공개 환경에서만 진행한다. TestFlight 내부 전용 옵션과 대상 그룹을 확인한다. 공개 저장소나 소스에 Apple 키를 넣지 않는다. 실제 서버를 연결하는 버전은 규정과 암호화 여부를 다시 검토한다.

~~~sh
bash check-toolchain.sh
xcodegen generate --spec internal.yml
xcodebuild -project InternalPreview.xcodeproj -scheme InternalPreview -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
~~~
