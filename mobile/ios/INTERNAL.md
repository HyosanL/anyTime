# anyTime 내부 테스트

이 대상은 예시 전용이다. 실제 계정, 자동 로그인, 서버, 푸시, 위젯, 실제 사용 자료를 넣지 않는다. 일반 배포에 올리지 않는다. 회원용 타깃과 분리한다.

1. 새 clone에서 이 폴더로 이동한다. 호스팅 macOS의 Xcode 27 이상, iOS SDK 27 이상과 XcodeGen으로 아래 명령을 사용한다. 기기 연결은 필요 없다.
2. 다음 업데이트 전 internal.yml의 CURRENT_PROJECT_VERSION을 올리고 스토어 식별자 app.rokafa.anytime가 동일한지 확인한다.
3. 서명은 승인된 비공개 환경에서만 진행한다. TestFlight 내부 전용 옵션과 대상 그룹을 확인한다. 공개 저장소나 소스에 Apple 키를 넣지 않는다. 실제 서버를 연결하는 버전은 규정과 암호화 여부를 다시 검토한다.

~~~sh
bash check-toolchain.sh
xcodegen generate --spec internal.yml
xcodebuild -project InternalPreview.xcodeproj -scheme InternalPreview -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
~~~
