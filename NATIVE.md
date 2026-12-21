# 애타 내장형 회원 앱 10

기존 Play 4와 TestFlight 5에 이어 소유자 한 명이 시험할 후보이다. 회원 화면은 기존 `src/`를 빌드해 앱에 넣는다. 외부 시작 URL과 서비스워커 없이 실행하고 로그인·서버 확인·첨부에는 인터넷이 필요하다. 플랫폼 통합은 루트 `android/`, `ios/`, `src/lib/native.js`를 사용한다. 예전 SwiftUI 앱은 제거했다. `mobile/android`의 Compose 프로젝트는 이력용으로 유지하며 이번 배포에 쓰지 않는다.

## 새 환경

Node 24 이상과 npm으로 루트에서 실행한다. Android는 JDK 21과 Android SDK 37.0, Build Tools 37.0.0을 사용한다. iOS는 Mac, Xcode 27 이상과 XcodeGen을 사용한다. 두 플랫폼 식별자는 `app.rokafa.anytime`이며 버전은 1.0.0, 빌드 번호는 10이다. 다음 업데이트 전 실제 사용 번호를 확인한다.

```sh
npm ci --no-audit --no-fund
node mobile/verify.mjs
node --test mobile/*.test.mjs src/lib/*.test.mjs firebase/functions/test/nativePush.test.js
python3 ios/check.py
```

기존 Firebase 프로젝트의 등록된 앱에서 공개 클라이언트 설정만 각각 `android/app/google-services.json`, `ios/App/App/GoogleService-Info.plist`에 공급한다. 식별자와 기존 프로젝트를 대조하고 저장소에는 추가하지 않는다. 설정이 없는 무서명 소스 검사는 메시징을 제외한다. 배포 후보는 동기화 결과에서 Firebase Messaging을 포함한 플러그인 7개를 확인한다. 관리자 키를 앱에 넣지 않는다.

## Android

```sh
npm run build:android
bash android/gradlew -p android -Pandroid.builder.sdkDownload=false --max-workers=2 --no-daemon :app:bundleRelease
```

Windows에서는 android/gradlew.bat를 사용한다. 루트 android/app/build/outputs/bundle/release/app-release.aab를 기존 서명 담당자가 별도 비공개 폴더에서 검사한다.

```powershell
./mobile/android/play/sign-internal.ps1 -CapacitorMember -CheckOnly -Bundle $bundle -Bundletool $bundletool
```

기존 업로드 인증서와 대조한 담당자만 같은 명령에서 -CheckOnly를 빼고 서명한다. MainActivity, TimeWidget, 권한 목록, 내장 HTML과 JS·CSS, 메시징 서비스와 서명 지문을 확인한다. 서명 결과와 키는 공유 저장소·공개 CI에 올리지 않는다.

## iPhone

```sh
npm run build:ios
(cd ios/App && xcodegen generate)
python3 ios/check.py --generated
```

생성 후 App 스킴의 Release에서 앱과 위젯을 검사한다. 기존 프로파일 설정 이름은 ANYTIME_APP_PROFILE 및 ANYTIME_WIDGET_PROFILE이다. 위젯 식별자는 app.rokafa.anytime.schedule, 그룹은 group.app.rokafa.anytime, 종류는 AnyTimeSchedule이다. ios/TestFlightInternal.plist는 수동 내부 시험용 내보내기 설정이다. 유효한 기존 Apple 자격과 무료 실행 가능 여부 확인 전에는 업로드를 중단한다. 앱 실행·키보드·안전 영역·로그인·글쓰기·사진·파일 확인은 각각 실제 기기에서 수행한다.

## 전환과 미확인 항목

- 재로그인을 기준으로 시험한다. 이전 시간표 캐시와 수업 알림을 정리한다. 계정 전환·탈퇴 직전의 느린 응답이 다음 회원에게 표시되지 않는지 확인한다. Android 위젯 제공자와 iOS 위젯 종류를 유지한다.
- 웹 요청과 달리 앱의 첨부는 기존 파일 서비스에서 회원 토큰을 확인하는 네 경로만 기기 통신으로 요청한다. 리디렉션은 차단한다. 임시 호스트 anytime.rokafa.app 종료 전에 대체 주소와 파일 전송을 검증한다.
- 원격 푸시는 기존 서버의 FCM 분기 반영과 APNs 연결 및 수신 검증이 필요하다. 플러그인 탑재만으로 송신이 활성화되지 않는다. 설정 누락, 구독 취소, 방해금지, 학기 종료와 장기 미접속 시 예약 만료를 확인한다.
- 앱 내 웹용 Turnstile과 App Check는 비활성이다. 공개 전 네이티브 보호 대책과 서버 호환성, 위치 인증 요청 시점, 개인정보 표시를 확인한다. 실서비스의 인증 설정은 바꾸지 않는다.
- 기존 회원 계정과 권한을 유지한다. 웹·Firebase 운영 변경, 추가 과금, 외부 공개는 별도 단계다. GitHub Actions는 수동 검사 전용으로 배포 파일을 남기지 않는다.
