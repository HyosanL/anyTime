# 애타 내장형 회원 앱

[사용자 변경 기록과 플랫폼별 배포 현황](CHANGELOG.md)

Google Play와 TestFlight에서 소유자 한 명이 시험한다. 회원 화면은 기존 `src/`를 빌드해 앱에 넣는다. 외부 시작 URL과 서비스워커 없이 실행하고 로그인·서버 확인·첨부에는 인터넷이 필요하다. 플랫폼 통합은 루트 `android/`, `ios/`, `src/lib/native.js`를 사용한다. 예전 SwiftUI 앱은 제거했다. `mobile/android`의 Compose 프로젝트는 이력용으로 유지하며 이번 배포에 쓰지 않는다.

## 새 환경

Node 24 이상과 npm으로 루트에서 실행한다. Android는 JDK 21과 Android SDK 37.0, Build Tools 37.0.0을 사용한다. iOS는 Mac, Xcode 27 이상과 XcodeGen을 사용한다. 두 플랫폼 식별자는 `app.rokafa.anytime`이며 버전은 1.0.0, 최근 내부 배포 기준은 양쪽 모두 13번이다. 다음 업데이트 전 실제 사용 번호를 확인한다.

```sh
npm ci --no-audit --no-fund
node mobile/verify.mjs
node --test tools/ui-review-2.mjs mobile/*.test.mjs src/lib/*.test.mjs firebase/functions/test/nativePush.test.js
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

## 위젯과 주간표 로컬 검사

Android의 수업 시작·종료, 겹침·공강, 한국 자정 전환, 만료, 시간 전용 요약, 지정일 시험과 다음 주 미반복을 JDK 21로 검사한다. 아래 명령은 앱을 설치하지 않는다.

```sh
javac -encoding UTF-8 -d mobile/.gradle/widget-check android/app/src/main/java/app/rokafa/anytime/WidgetSchedule.java tools/WidgetScheduleCheck.java
java -cp mobile/.gradle/widget-check app.rokafa.anytime.WidgetScheduleCheck
```

Chrome 실행 파일의 경로를 CHROME_PATH로 지정하고 Node가 puppeteer-core를 찾을 수 있는 환경에서 `node tools/week-grid-browser.cjs`로 주간표를 확인한다. 외부 요청은 차단한다.

기기에서는 두 플랫폼의 기존 홈 위젯을 설치한 채로 업데이트하고, 확정 시간표의 수업 변경과 로그아웃 후 표시를 확인한다. Android는 위젯 없이 요약만 켠 경우, 알림 권한 거부, 채널 차단, 절전, 재부팅 후 앱 재실행도 확인한다. iPhone은 잠금 화면 세 가지와 오늘 보기, 홈 화면 세 크기, 자정 전환을 확인한다. 알림 도착 시점과 위젯 갱신 시점은 운영체제가 조정할 수 있다.

## 13번 웹 화면 설정과 기기 확인

웹의 Vite 빌드는 surfacePlugin.js를 통해 공개 화면 설정만 app-surface-v1.json에 생성한다. 앱은 지정된 HTTPS 주소에 계정·쿠키 없이 접속한다. 명시한 선택자·속성만 적용하며 실행 코드, HTML, 외부 이미지, 플러그인은 받지 않는다. 캐시와 서버 응답에 같은 검사를 적용한다. 이번에 추가한 CORS 규칙은 이 파일 경로 하나에 적용된다. 호스팅에서 기존 공개 정적 페이지에 제공하는 헤더는 그대로다. 웹 빌드 때마다 이 플러그인과 해당 경로 헤더를 유지한다. 문제가 생기면 이전 검증본 JSON을 복구한다. 앱을 실행하거나 1분 뒤 복귀하면 다시 읽는다. 새로고침을 위한 백그라운드 예약은 두지 않는다.

설치 후 각각 확정 시간표를 열고 프로필에서 위젯 저장 시각 확인 → 홈에 위젯 추가 → 비행기 모드에서 앱 재실행과 위젯 비교 → 연결 복귀 후 갱신 → 로그아웃 후 이전 일정 제거를 확인한다. 원격 테스트는 이 기기의 구독으로만 보낸다. pushSubscribe와 sendSelfTestPush가 FCM을 처리하는지 먼저 확인하고 수업 예약과 구분한다. 테스트 결과에는 토큰·계정·수업 내용을 기록하지 않는다. 게시판·관리자 등 나머지 송신 함수의 배포와 푸시 제공자 연결을 별도로 확인한다.

## 14번 위젯과 원격 테스트

모드 선택은 로그인 중 같은 기기의 위젯 저장본 안에만 둔다. 기기에서 바꾼 직후 비행기 모드에서도 기존 저장본의 시각과 로그인 정리 동작을 유지하는지 확인한다. 큰 위젯 주간표는 월요일부터, 작은 위젯은 오늘 남은 일정부터 확인한다. 13번 화면과 14번 위젯은 같은 앱 그룹과 Android 저장소를 쓴다.

운영 서버에서 FCM을 사용하려면 pushSubscribe와 sendSelfTestPush의 호환성 확인이 먼저다. 해당 두 함수만 배포해도 게시판 알림까지 바뀌지는 않는다. onCommentCreatedPush와 onPostHotChangedPush 등 송신 함수도 각각 배포본을 확인한다. 운영 쪽에서 웹 푸시만 지원하면 기기 테스트에 실패한다. 알림 저장·발송 경로와 웹 UI 배포는 분리한다. 무료 범위 확인 전 Firebase 배포는 보류한다. 실제 데이터 없이 firebase/functions/test/deviceSelfTest.test.js에서 두 종류의 단말과 혼합 수신 대상을 검사할 수 있다.
