# 애타 네이티브 앱 후임자 인계

이 문서의 시작점은 GitHub의 공개 소스다. 전임자의 PC, 개인 계정, 빌드 캐시, 실제 회원 자료 없이 검사할 수 있다. 검토 중인 변경은 [PR #12](https://github.com/HyosanL/anyTime/pull/12)에 있다. 한국에서 무료로 설치하며 기존 회원 자격은 서버가 확인한다. 두 스토어 모두 개인 명의로 준비한다. Google Play 개인 계정 등록은 운영자가 확인했고 게시 자격은 미확인이다. Apple 개인 멤버십과 앱 레코드는 확인됐다. 기존 임시 관리자 키는 폐기됐고 현재 서명·업로드 자격을 별도로 확인해야 한다. [Android 회원용 후보](android/play/README.md)와 [TestFlight 회원용 후보](ios/INTERNAL.md)를 먼저 확인한다. [앱별 출시 전 확인](ROADMAP.md#출시-전-확인)에서 제출 자격을 점검한다.

## 1. 새로 받은 소스 확인

Git, Node.js 22와 npm, JDK 17을 준비한다. 첫 실행은 GitHub와 공개 패키지 저장소에 인터넷으로 연결한다. Mac 없음, USB 연결 불가, 내부 동일 네트워크 접근 불가 조건에서도 다음 검사는 가능하다. 시크릿, Firebase 로그인, Android SDK, 휴대폰은 필요 없다.

```sh
git clone --single-branch --branch store-readiness https://github.com/HyosanL/anyTime.git
cd anyTime
git rev-parse HEAD
git status --short
node --version
java -version
node mobile/verify.mjs
node --test mobile/release.test.mjs mobile/privacy.test.mjs mobile/local.test.mjs mobile/service-notice.test.mjs mobile/interface.test.mjs
npm ci --prefix firebase/functions --ignore-scripts --no-audit --no-fund
npm test --prefix firebase/functions
```

Windows PowerShell에서 다음 명령을 실행한다.

```powershell
.\mobile\gradlew.bat -p mobile/jvm check --no-daemon
```

Linux·macOS에서는 다음 명령을 실행한다.

```sh
./mobile/gradlew -p mobile/jvm check --no-daemon
```

현재 기준은 서버 62개, 개인정보 검사 5개, 로컬 처리 검사 9개, Kotlin 공통 30개(Release 진단 집계·햅틱 포함 32개), 출시 설정 5개 통과다. 테스트 수가 달라지면 변경 이력과 실패·건너뜀을 확인한다. Git 작업 상태는 비어 있어야 한다. 브랜치 정리 후에는 인계 기록의 승인된 커밋이나 태그를 사용한다. 큰 변경을 시작하기 전에 해당 커밋과 도구 버전을 기록한다.

Gradle Wrapper 8.13이 배포 ZIP의 SHA-256을 확인한다. [Gradle 공식 체크섬](https://gradle.org/release-checksums/)과 mobile/gradle/wrapper/gradle-wrapper.properties를 대조한다. 이번 wrapper JAR의 SHA-256은 `81a82aaea5abcc8ff68b3dfcb58b3c3c429378efd98e7433460610fecd7ae45f`다. 해시가 다르면 실행을 중단하고 저장소 이력과 공식 배포본을 확인한다. 캐시가 준비된 뒤에는 Gradle에 --offline을 추가해 다시 검사할 수 있다.

### 첫 다운로드에 실패할 때

Gradle 배포 서버 리디렉션에서 시간 초과가 나면 외부 연결을 확인한다. Windows의 새 복제본에서는 다음처럼 현재 검사 동안만 IPv4를 우선해 다시 실행하니 통과했다.

```powershell
$previous = $env:JAVA_OPTS
try {
    $env:JAVA_OPTS = "$previous -Djava.net.preferIPv4Stack=true"
    .\mobile\gradlew.bat -p mobile/jvm check --no-daemon --max-workers 2
    if ($LASTEXITCODE -ne 0) { throw 'JVM tests failed' }
} finally {
    $env:JAVA_OPTS = $previous
}
```

Windows에서는 아래처럼 공식 배포 ZIP을 직접 받아 고정된 해시를 검증할 수도 있다. 빈 도구 디렉터리를 만들어 사용하므로 기존 캐시나 전임자의 설치 경로에 의존하지 않는다. Maven Central 연결은 여전히 필요하다.

```powershell
$tools = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
$zip = Join-Path $tools.FullName 'gradle.zip'
curl.exe -fL --retry 2 https://downloads.gradle.org/distributions/gradle-8.13-bin.zip -o $zip
if ($LASTEXITCODE -ne 0) { throw 'Download failed' }
if ((Get-FileHash $zip).Hash -ne '20f1b1176237254a6fc204d8434196fa11a4cfb387567519c61556e8710aed78') { throw 'Checksum mismatch' }
tar.exe -xf $zip -C $tools.FullName
if ($LASTEXITCODE -ne 0) { throw 'Extraction failed' }
& (Join-Path $tools.FullName 'gradle-8.13/bin/gradle.bat') -p mobile/jvm check --no-daemon
```

## 2. 앱 식별자와 서버 연결

| 구분 | Android | iPhone |
|---|---|---|
| 회원용 Release | app.rokafa.anytime | app.rokafa.anytime |
| 합성 자료 Debug | app.rokafa.anytime.preview | app.rokafa.anytime.preview |
| 설정 원본 | android/build.gradle | ios/project.yml 및 ios/Member.plist |
| 최초 버전 설정 | versionCode 1, versionName 1.0.0 | CURRENT_PROJECT_VERSION 1, MARKETING_VERSION 1.0.0 |

콘솔에 기존 앱이 있으면 등록된 식별자, 팀과 서명 이력을 먼저 대조한다. 값이 다르면 신규 앱을 만들거나 식별자를 바꾸지 말고 소유자와 기존 앱 업데이트 경로부터 확인한다. 테스트 빌드도 이전 업로드보다 높은 빌드 번호를 두 플랫폼 원본에 반영한다.

- Debug는 합성 자료만 표시한다. 일반 Release는 회원 설정이 비면 중단된다. 별도의 무서명 검사본은 준비 중 화면만 표시한다. 이 상태의 산출물은 회원 테스트에 배포하지 않는다.
- 별도 시험 프로젝트의 프로젝트 ID와 공개 클라이언트 키를 각각 ANYTIME_MEMBER_PROJECT와 ANYTIME_MEMBER_CLIENT로 전달한다. Android는 프로세스 환경 변수, iOS는 Release 빌드 설정을 쓴다. iOS에서 비공개 xcconfig를 지정할 경우 빌드 시 -xcconfig로 주입하고 Git에 추가하지 않는다. 공개 클라이언트 설정은 앱에서 추출할 수 있으므로 API 제한 및 서버 검증을 유지한다.
- 일반 Release는 ANYTIME_EXPECTED_PROJECT에 별도로 확인한 대상 프로젝트 ID를 지정한다. 현재 입력값을 그대로 복사하지 않는다. Android에서는 세 설정을 같은 빌드 프로세스에 전달한다. iOS에서는 Release 전용 빌드 설정으로 전달하고 Xcode에서 Node.js 실행 파일을 찾지 못하면 NODE_BINARY에 해당 머신의 실행 경로를 지정한다. 설정 검사만으로 키의 실제 프로젝트·앱 제한·서버 응답은 확인되지 않는다.
- 아래 검사 명령과 check.sh, ios/compile.sh는 세 값을 모두 비우고 실행한다. Android의 -PinspectOnly=true와 Xcode의 ANYTIME_INSPECT_ONLY=YES는 무서명 검사 전용이다. 실제 회원 시험이나 스토어 빌드에서는 검사 옵션을 제거한다. Xcode Archive 단계에는 검사 옵션을 사용할 수 없다.
- 시험 환경의 Auth, Firestore 규칙·인덱스, 현재 학기·교시·분반과 합성 회원, 함수 리전 asia-northeast3를 대조한다. mobileToday, mobileLibrary, editMobileClass, setMobileSharing, geoVerify, signup, issueMobileRecovery, recoverMobileAccount, deleteMobileAccount, createPost, createComment, deletePost, deleteComment, boardReact, createReview, reportReview, deleteReview가 같은 시험 프로젝트를 가리켜야 한다. 신규 함수는 이 작업에서 배포하지 않았다. 실제 계정, 가입 코드, 위치 기록과 실사진을 쓰지 않는다.
- 소유자 1명용 기존 서버 모드에만 [화면 복원 후보 설정](ROADMAP.md#웹앱-화면-복원-후보)을 적용한다. 과도기 파일 주소와 공지 채널을 일반 Release에 넣지 않는다.
- 일반 Release의 첨부 이미지는 서버 설정 ANYTIME_FILE_ORIGIN에 호스팅 소유권과 배포 코드를 확인한 앱 전용 HTTPS pages.dev 원본만 지정한다. 이 서버는 회원의 인증 헤더를 전달받으므로 외부 프로젝트·임시 미리보기·임의 도메인을 지정하지 않는다. 운영값은 미확인이다. 미설정 시 요청이 차단된다. 앱에서 URL이나 파일 키를 받지 않는다. 같은 Firebase 프로젝트의 기존 미들웨어와 /api/board-image 권한, 인증 누락·만료·다른 게시글·숨김·리디렉션·크기 초과를 합성 자료로 확인한다.
- 서버 관리자 키, 서명 파일, OAuth 토큰, 복구 코드와 비밀번호를 저장소·채팅·빌드 로그에 넣지 않는다. 필요한 권한은 각 콘솔에서 개인별로 부여한다. 인계 기록에는 프로젝트 전용 보안 저장소의 항목명과 담당 역할만 적는다.

### 위젯과 기기 저장 인계

- Android는 Android Keystore의 AES-GCM 키와 앱 전용 저장소를 사용한다. 위젯은 별도 시간 자료를 사용하고 수업 경계에 기기를 깨우지 않는 예약을 설정한다. [Android 위젯 갱신 안내](https://developer.android.com/develop/ui/views/appwidgets/advanced)에 따라 정기 갱신 주기는 30분으로 설정했다. 실제 전달 지연은 기기에서 확인한다.
- 시간표 변경 알림은 회원용 빌드에서만 제공한다. 같은 회원 프로젝트의 등록 앱과 패키지·번들 ID, API 제한을 대조한 뒤 Android 환경 변수 ANYTIME_ANDROID_FIREBASE_APP_ID와 iOS 빌드 설정 ANYTIME_IOS_FIREBASE_APP_ID에 각각 공개 앱 ID를 공급한다. 미설정 시 등록을 중단한다. 발송용 키를 앱이나 저장소에 넣지 않는다.
- 출시 전 별도 환경에서 FCM, iOS Push Notifications 권한과 production APNs 프로파일, Firebase의 APNs 연결을 확인한다. setNativePush, nativeEntryChanged, nativeCustomChanged 배포와 실발송 검증은 미완료다. 두 기기에서 알림 거절·재등록·로그아웃·계정 교체·자격 만료 및 지연 도착을 검사한다. 알림을 끄면 즉시 기기 세션을 지우며 서버 해제는 연결 실패 시 반영되지 않을 수 있다. 만료 후 발송은 차단하지만 서버의 기기 토큰은 다음 시간표 변경·재등록·삭제까지 남을 수 있다. 출시 전 보관 및 삭제 정책을 검증한다.
- iPhone은 파일 보호를 적용한 앱 캐시에 오프라인 과목을 보관한다. WidgetKit에는 시간만 공유한다. 확장 식별자 후보는 app.rokafa.anytime.schedule, 공유 그룹 후보는 group.app.rokafa.anytime이다. 기존 등록 여부는 미확인이다. [App Groups 설정](https://developer.apple.com/documentation/xcode/configuring-app-groups)을 참고해 Release 앱과 확장의 프로파일, Member.entitlements, 확장의 Shared.entitlements와 Today.swift의 그룹이 같은지 확인한다. Debug 확장은 그룹에 접근하지 않는다.
- 위젯 전환 시각과 오프라인 만료는 서울 시각 기준이다. 원격 권한 철회 직후에도 오프라인 사본은 다음 서버 확인 또는 당일 만료까지 남을 수 있다. 실제 기기의 로그아웃·재로그인·시간표 변경 시 위젯 잔상과 알림 취소를 확인한다.

## 3. 재현 빌드

### 수동 GitHub Actions

Android는 로컬에서 먼저 검사한다. Node.js 22와 플랫폼 도구를 준비한 뒤 Android는 `bash mobile/check.sh android`, Mac에서는 `bash mobile/check.sh ios`를 사용한다. 아래 두 검사에는 회원 연결 설정이 필요 없다.

[Native unsigned verification](../.github/workflows/native-check.yml)은 workflow_dispatch 전용이다. push와 PR에서 자동 실행하지 않는다. 실제 실행 권한과 비용 승인을 받은 뒤에만 사용한다. 현재 anyTime 클라우드 실행은 보류 상태다. [GitHub 수동 실행 조건](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)에 따라 워크플로 파일이 기본 브랜치에 포함된 뒤에 실행할 수 있다.

1. Actions에서 Native unsigned verification → Run workflow를 열고 검토한 브랜치와 커밋을 대조한다. platform은 android 또는 ios 하나만 고른다. 같은 브랜치·플랫폼에서 재실행하면 앞선 검사를 취소한다.
2. Android는 Ubuntu 24.04, JDK 17, 사전 설치된 SDK 36을 사용한다. SDK가 없으면 중단한다. iOS 수동 검증 기준은 `runs-on: xcode-27`(표준 Apple Silicon), Xcode 27 이상, 기기용 iOS SDK 27 이상과 XcodeGen이다. 각 작업의 제한은 15분이다.
3. 실행 로그에서 커밋, 도구 버전, 테스트와 빌드 결과를 기록한다. 권한은 contents 읽기만 허용하며 checkout 자격 증명을 보관하지 않는다. 시크릿·서명·산출물 업로드·배포는 포함하지 않는다. 실패 시 로컬에서 같은 스크립트로 재현한다. 별도의 기존 Firebase 배포 워크플로는 실행하지 않는다.


### Android

승인된 Android SDK 36 환경에서 JDK 17과 저장소의 Wrapper를 사용한다. SDK 경로는 환경의 ANDROID_HOME 또는 추적하지 않는 local.properties로 지정한다. PowerShell에서는 루트에서 아래 명령을 실행한다.

```powershell
.\mobile\gradlew.bat -p mobile/android '-Pandroid.builder.sdkDownload=false' -PinspectOnly=true testDebugUnitTest assembleDebug bundleRelease --no-daemon
```

Bash와 unzip이 있으면 `bash mobile/check.sh android`로 테스트·빌드와 합성 자료 분리를 함께 검사한다. 산출물은 mobile/android/build/outputs/apk/debug 및 mobile/android/build/outputs/bundle/release에 생긴다. Debug에만 assets/today.json이 있어야 한다. 새로 만든 Release 번들은 서명 전 상태다. [로컬 검사 기록](ROADMAP.md)에 있는 수동 조립 APK·AAB는 스토어에 올리지 않는다.

### iPhone

현재 환경에서는 Xcode 빌드를 검증할 수 없다. 승인된 macOS 환경에서 Xcode 27 이상, 기기용 iOS SDK 27 이상과 XcodeGen 버전을 기록하고 루트에서 아래 명령을 실행한다.

```sh
xcodebuild -version
xcrun --sdk iphoneos --show-sdk-version
xcodegen version
bash mobile/check.sh ios
```

앱의 최소 지원 버전은 iOS 16.0으로 유지한다. SDK 버전은 빌드 도구의 기준이다. 선택된 도구가 기준 미만이면 빌드를 중단한다. 이 스크립트는 Swift 모델 테스트, Xcode 프로젝트 생성, Debug·Release 무서명 빌드와 합성 자료 분리를 검사한다. Release만 확인하려면 bash mobile/ios/compile.sh를 사용한다. 생성된 xcodeproj는 커밋하지 않는다. 설정 변경은 project.yml에 남긴다. 앱 식별자와 권한 설명, Release의 today.json 부재 및 시험용 프로젝트 연결을 미리 확인한다.

### 개인 단독 시험 전용 진단

일반 회원용과 공개 배포, 합성 예시 앱, 웹, 위젯은 전송하지 않는다. 개인 한 명만 사용하는 회원용 시험 빌드에서만 일회성으로 Android Gradle 인수 `-PanytimeSolo=solo-v1` 또는 iOS Release의 Swift 컴파일 조건 `ANYTIME_SOLO`를 준다. 전역 설정, 프로젝트 기본값이나 공용 워크플로에 저장하지 않는다. 진단용 빌드를 공개 트랙으로 승격하지 않는다. 시험자가 늘기 전에 두 설정을 모두 제거하고 새로 빌드하여 진단 경로가 없음을 검사한다. 시험 기기에서도 이전 버전을 제거하거나 교체한다.

- 2027-01-04 00:00 UTC(한국 09:00)부터 새 전송을 중단한다. 서버에서도 기한과 7일 보관 후 삭제를 확인한다. 앱은 기기 시계를 사용한다. 초기화나 시계 변경에 대비해 서버에서도 횟수와 만료를 제한한다.
- 앱이 화면에 있을 때 첫 화면이 나타난 뒤 약 10초 후부터 기기별로 최소 60초 간격을 둔다. 이벤트가 없으면 건너뛴다. 마지막 시도 시각은 기기에서만 사용한다. 실패한 본문을 저장하거나 재전송하지 않는다.
- 첫 회원 화면 준비 시간, API 평균 응답 시간과 2초 이상 걸린 호출 수, API·인증·알림 설정·첨부 조회 HTTP 성공 및 실패 횟수를 집계한다. 실제 푸시 도착이나 사진 표시 성공을 뜻하지 않는다. 앱·OS·빌드 번호와 정수 집계 외에 계정, 주소, 경로, 토큰, 시각, 원문, 위치를 본문에 넣지 않는다. 서버 접근 로그와 보관 정책은 별도 검증한다.
- Android는 `testReleaseUnitTest`에서 합성 요약을 검사한다. iOS는 `bash mobile/check.sh ios`에서 네트워크 코드 없이 요약 모델만 따로 실행한다. 일반 앱 빌드는 단독 시험 설정 없이 검사한다. 실발송과 운영 서버 연결 검사는 포함하지 않는다.
- iOS 27 SDK 시작 점검에서 회원용 SchoolApp과 예시용 InternalPreviewApp의 SwiftUI WindowGroup을 유지한다. Store 폴더의 이전 UIKit 진입점을 포함하지 않는다. 검사 스크립트는 설치된 iOS 27 iPhone 시뮬레이터와 같은 형식의 임시 기기를 생성한다. 회원 설정이 빈 Release의 연결 준비 화면이 활성화되면 프로세스 번호를 대조하고 5초 뒤 생존을 검사한 후 임시 기기를 삭제한다. 로그인 이후 화면은 검사하지 않는다. 빌드 결과의 UIApplicationSceneManifest와 실제 기기에서 새 설치·강제 종료 후 재실행·백그라운드 복귀를 각각 확인한다.

## 4. 승인 후 수동 시험 배포

아래는 향후 담당자가 별도로 승인받은 경우의 절차다. 빌드 검사 명령은 업로드하지 않는다. 심사 제출·공개 출시·가격 설정·계약 동의·결제는 인계 검증에서 제외한다.

1. 소스 커밋, 앱 식별자, 버전, 서명 인증서 지문, 대상 시험 서버, 제한된 테스터 목록, 중단 담당자와 직전 정상 빌드를 비공개 기록에 남긴다. 변경 내역과 [시험 절차](README.md)를 대조한다. 관리 권한이나 시험 서버가 확인되지 않으면 여기서 중지한다.
2. Android Studio에서 mobile/android를 열고 Generate Signed Bundle / APK → Android App Bundle에서 올바른 모듈과 Release를 선택한다. 승인된 업로드 키를 프로젝트 전용 보안 저장소에서 연결한다. [Play 앱 서명](https://developer.android.com/studio/publish/app-signing) 인증서와 업로드 인증서를 구분한다. 업로드용 AAB를 jarsigner -verify로 검증하고 인증서 지문과 파일 SHA-256을 기록한다.
3. [Play Console 내부 테스트](https://support.google.com/googleplay/android-developer/answer/9845334)에서 기존 앱과 내부 트랙, 테스터 그룹을 확인한다. 새 버전의 서명된 AAB와 변경 내역을 넣고 경고를 검토한 뒤 승인된 내부 테스트에만 배포한다. 참여 링크는 승인된 테스터에게만 전달한다.
4. iOS는 개인 멤버십 보유자가 서명을 담당한다. 생성된 AnyTime 프로젝트에서 팀과 서명, Release 구성, 실제 앱 식별자와 빌드 번호를 확인한다. Xcode에서 일반 iOS 기기를 대상으로 Product → Archive 후 Organizer에서 검증한다. 승인된 빌드만 App Store Connect에 업로드한다. 처리 완료 후 [TestFlight 내부 테스터](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/) 그룹과 대상 빌드를 선택하고 자동 배포 범위를 확인한다. 외부 테스트나 공개 심사로 넘어가지 않는다.
5. 두 플랫폼에서 새 설치·기존 버전 업데이트·복귀·로그아웃·공유 철회·오프라인을 합성 회원으로 확인한다. 탈퇴 검사는 폐기 가능한 합성 회원에 한정한다. 가입 위치 거부·재시도, 복구 코드 재발급·동시 사용과 만료, 비밀번호 변경 후 기존 토큰 거부, 탈퇴 취소·성공·응답 유실을 점검한다. 삭제 요청은 자동 재전송하지 않는다. 알림 권한 거부, 예약 교체, 로그아웃·계정 전환, 잠금 화면과 배터리 절약 상태를 확인한다. 기기 결과를 받기 전에는 설치 검증을 완료 표시하지 않는다.

## 5. 역할과 권한 인계

| 범위 | 기존 책임자와 후임자가 함께 할 일 | 후임자가 독립적으로 확인할 증거 |
|---|---|---|
| GitHub | 조직 소유자와 복구 담당자를 확인하고 필요한 저장소 역할만 초대한다. 보호 브랜치, 리뷰, Actions 환경과 배포 승인자를 대조한다. | 새 clone의 커밋, 테스트 결과와 비공개 설정을 제외한 검토 PR |
| Google Play | 계정 소유자 또는 관리자가 [사용자와 권한](https://support.google.com/googleplay/android-developer/answer/9844686)에서 해당 앱의 테스트 트랙 출시·테스터 관리 범위만 지정한다. 소유권·결제·프로덕션 권한은 분리한다. | 기존 앱과 내부 트랙 열람, Play 앱·업로드 인증서 지문 대조 |
| Apple | 개인 멤버십 보유자가 후임자의 Apple 계정을 [App Store Connect에 초대](https://developer.apple.com/help/app-store-connect/manage-your-team/add-and-edit-users/)한다. anyTime에 한해 Developer로 시작하고 필요할 때만 App Manager를 검토한다. 개인 멤버십 초대에는 개발자 팀 가입과 서명 리소스 권한이 포함되지 않는다. | 후임자의 앱·TestFlight 접근 확인과 소유자의 Team ID·Bundle ID·서명 확인 |
| Firebase·Google Cloud | Auth·Firestore·Functions·로그·Secret Manager·배포 계정·과금 권한을 분리한다. 시험 프로젝트 읽기와 배포 역할을 구분하고 서비스 계정 및 App Check 의존성을 목록화한다. | 합성 계정의 허용·거부 결과와 프로젝트·리전, 규칙·인덱스·함수 버전 기록 |
| 운영 지원 | DNS·웹 호스팅·파일 저장소·문의·삭제 접수함·알림 발송과 비상 복구 담당자를 확인한다. | 도메인 이전 전 점검표, 접수 채널과 복원 훈련 기록 |

개발자 개인 계정과 복구 권한은 소유자가 유지한다. 로그인·메일함·복구 연락처·복구 코드·2단계 인증 기기를 후임자에게 넘기지 않는다. 후임자마다 자기 계정으로 앱 권한을 부여하고 종료일을 기록한다. 초대만으로 소유권이 바뀌지 않는다.

### 운영 주체가 바뀌는 경우

1. 현 소유자가 계속 서명과 계정 관리를 맡을 수 있는지 졸업 전에 결정한다. 독립 운영이 필요하면 후임자의 별도 개발자 계정 자격을 먼저 확인한다. 이전 조건이 갖춰질 때까지 현 소유자가 유지하고, 담당자가 없으면 신규 배포를 중지한다.
2. [Google Play 앱 이전](https://support.google.com/googleplay/android-developer/answer/6230247?hl=ko)은 양쪽 계정 등록·활성 상태와 앱 정책 준수를 확인하고 anyTime만 지정한다. 패키지명·앱 서명 인증서와 업로드 키 관리, 테스트 그룹, Firebase 연동을 각각 대조한다.
3. [Apple 앱 이전 요건](https://developer.apple.com/help/app-store-connect/transfer-an-app/app-transfer-criteria/)에는 App Store에 출시된 버전이 하나 이상 있어야 한다는 조건이 있다. 출시 전에는 TestFlight만으로 이전을 계획하지 않는다. 출시 후에도 양측 계정과 앱 상태, 기능별 제한을 확인하고 양측 Account Holder가 공식 이전·수락 절차를 진행한다. 수신 측에서 서명 프로파일과 연동 기능을 재검증한다.
4. 앱 이전과 GitHub·Firebase·지원 채널 권한은 별도로 관리한다. 기존 설치본 업데이트, 동일 회원 로그인과 서버 권한, 알림·삭제 경로를 검증한 뒤 위임 권한을 정리한다. 실패하면 추가 배포를 멈추고 기존 서비스와 지원 창구를 유지하며 스토어 지원 경로에서 복구 가능 범위를 확인한다.

**배포 주의** 이 저장소는 main에서 firebase/** 또는 Firebase 배포 워크플로 파일을 변경하면 [배포 워크플로](../.github/workflows/deploy-firebase.yml)가 작동할 수 있다. 인계 확인을 위해 main에 병합하거나 수동 실행하지 않는다. PR 검토와 운영 배포 승인을 분리한다.

## 6. 복구와 전임자 권한 회수

1. 졸업 전에 후임자가 본인 계정과 독립적인 복구 수단으로 접근한다. 기존 소유자 한 명만 남은 상태에서 그 계정을 먼저 제거하지 않는다. 비공개 기록에 역할·권한 만료일·대체 담당자·검증 날짜를 남긴다.
2. 업로드 키 분실 시 Play 앱 서명 사용 여부를 확인한다. 해당되는 경우 권한 있는 담당자가 공식 업로드 키 재설정 절차를 진행한다. 자체 보관 앱 서명 키 분실은 별도 사고로 취급하고 임의로 새 키를 생성해 업데이트하지 않는다. Apple 서명 문제는 팀에서 인증서·프로파일 의존성 및 이전 빌드 영향부터 확인한다.
3. 시험 배포 장애는 추가 배포를 멈추고 테스터 접근을 제한한다. 이미 설치된 앱은 즉시 회수되지 않는다. 직전 정상 커밋을 더 높은 빌드 번호로 재빌드해 같은 시험 트랙에서 확인한다. 서버는 호환되는 함수·규칙·인덱스 버전을 함께 검토하고, 실제 복원은 별도 승인 후 진행한다.
4. 후임자 검증이 끝나면 전임자에게 위임했던 GitHub 팀·배포 환경·클라우드 IAM·스토어·호스팅·금고·지원함 권한을 회수한다. 운영을 계속 맡는 개인 소유자의 계정과 복구 권한은 회수 대상에서 제외한다. 개인 토큰·세션을 철회하고 노출 가능성이 있는 자격 증명은 새 값 적용과 검증 후 이전 값을 폐기한다. 공용 서명 키·서비스 계정을 일괄 삭제하지 않는다.
5. 권한 회수 후 후임자가 다시 검사하고 감사 로그와 비상 접근을 확인한다. 인계 완료 기록에는 커밋, 도구 버전, 테스트 수, 앱 식별자, 승인자 역할, 복구 점검일과 미해결 항목을 남긴다. 개인 정보나 비밀값은 기록하지 않는다.

[새 PC에서 내부 테스트 빌드와 업데이트](android/play/README.md)
