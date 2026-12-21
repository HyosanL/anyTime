# anyTime 내부 테스트 업데이트

> Android와 iPhone 10번부터 [내장형 회원 앱 절차](../../../NATIVE.md)를 우선한다. 아래 Compose와 과거 도구 버전 설명은 이전 빌드용이다.

[Google Play 참여](https://play.google.com/apps/internaltest/4701251810540190109) · [App Store Connect](https://appstoreconnect.apple.com/apps/6850094477/distribution)

첫 Android 내부 테스트 빌드는 버전 코드 1, 앱 식별자는 `app.rokafa.anytime`이다. 1은 오프라인 예시이고 3은 소유자 1명에게 제공한 열람판이다. 다음 내부 업데이트와 회원용 전환 모두 콘솔 전체에서 사용한 가장 큰 버전 코드보다 큰 값으로 android/build.gradle의 versionCode를 올린다. 기존 설치를 유지하려면 식별자를 고정한다. 회원용 정식 버전에는 이 예시용 검사와 빌드를 사용하지 않는다.

## 회원용 네이티브 후보 5

회원용 경로는 mobile/android의 bundleRelease와 MemberActivity다. 아래 bundleInternal과 기본 sign-internal.ps1 실행은 예시 전용이다. connected와 예시를 회원용으로 대체 배포하지 않는다. 후보 번호 5는 예약된 번호가 아니다. 기존 트랙과 모든 사용 번호를 대조해 충돌하면 build.gradle과 검사기의 번호를 함께 올린다.

- 오프라인 검사에서는 `./mobile/gradlew.bat -p mobile/android -PinspectOnly=true testDebugUnitTest testReleaseUnitTest bundleRelease` 후 `./mobile/android/play/check-member.ps1 -Bundle $aab -Bundletool $bt -Inspection`을 실행한다. $aab는 mobile/android/build/outputs/bundle/release의 단일 무서명 AAB 경로다. 이 파일은 전송하거나 서명하지 않는다.
- 회원용 시험에는 Firebase CLI apps:list와 apps:sdkconfig ANDROID 결과에서 프로젝트·앱 ID·패키지를 대조한다. [인계 문서](../../HANDOFF.md)의 ANYTIME_MEMBER_PROJECT, ANYTIME_EXPECTED_PROJECT, ANYTIME_MEMBER_CLIENT와 ANYTIME_ANDROID_FIREBASE_APP_ID를 빌드 프로세스에만 공급한다. 값과 원본 JSON을 로그에 남기지 않는다.
- [후보 5](../../ROADMAP.md#웹앱-화면-복원-후보)는 빌드와 서명 검사 환경에 `ANYTIME_MEMBER_MODE=existing-v1`과 `ANYTIME_MEMBER_FILE_ORIGIN=https://anytime.rokafa.app`을 추가한다. 과도기 파일 전용 설정이며 공개판에 전달하지 않는다.
- `./mobile/gradlew.bat -p mobile/android -PexistingMember=true testDebugUnitTest testReleaseUnitTest bundleRelease`로 빌드한다. -PinspectOnly와 진단 인수는 사용하지 않는다. 기존 서비스의 회원 자격 검사와 Firestore 읽기 규칙에 의존한다. 네이티브 전용 신규 서버를 사용하는 일반 Release와 섞지 않는다.
- 승인된 서명 환경에서만 `./mobile/android/play/sign-internal.ps1 -ExistingMember -Bundle $aab -Bundletool $bt -CheckOnly`로 사전 검사한다. $aab는 위 빌드 결과 한 개의 절대 경로다. 기존 서명 키로 내부 시험판을 만들 때만 -CheckOnly를 뺀다. 결과는 같은 폴더의 app.rokafa.anytime-signed.aab다. 인증서와 서명·모든 항목·회원 설정·푸시 앱 ID를 대조한다. 자동 업로드하지 않는다.
- 소유자 한 명의 내부 시험 전용이다. 다른 테스터 추가와 공개 트랙 전환은 금지한다. 실제 시험 결과는 [작업표](../../ROADMAP.md)에 별도 기록한다.

## 새 PC에서 키 없이 재현

PowerShell 7, JDK 17(JAVA_HOME), Google Android SDK Platform 36 및 Build Tools 35.0.0(ANDROID_HOME)이 필요하다. 저장소 루트에서 실행한다. Gradle은 저장소의 Wrapper가 준비한다. Mac, USB, 휴대전화와 같은 네트워크가 필요하지 않다.

~~~powershell
$ErrorActionPreference = 'Stop'
$bt = Join-Path ([IO.Path]::GetTempPath()) 'bundletool-all-1.18.3.jar'
Invoke-WebRequest 'https://github.com/google/bundletool/releases/download/1.18.3/bundletool-all-1.18.3.jar' -OutFile $bt
./mobile/gradlew.bat -p mobile/android clean bundleInternal
if ($LASTEXITCODE) { throw 'Build failed' }
$aab = @(Get-ChildItem mobile/android/build/outputs/bundle/internal/*.aab)
if ($aab.Count -ne 1) { throw 'Expected one unsigned bundle' }
./mobile/android/play/sign-internal.ps1 -Bundle $aab[0].FullName -Bundletool $bt -CheckOnly
~~~

검사기는 bundletool의 SHA-256, 앱 ID, 시작 화면, 예시 자료 목록, 권한과 디버그 설정을 확인한다. GitHub Actions의 기존 무서명 검사와 다르다.

## 승인된 업데이트

- 원래 서명 PC에서 위 마지막 명령의 -CheckOnly를 빼면 사용자별 보호 저장소를 사용한다. 다른 PC에서 소유자가 별도로 보호해 둔 upload.p12가 있다면 -KeyFolder로 그 폴더를 지정하고 암호는 프롬프트에 입력한다. 키 별칭은 upload다. Windows DPAPI 파일은 이식용이 아니다.
- 공개 인증서 지문과 모든 파일의 서명을 검증한 뒤 출력된 -signed.aab만 내부 테스트 트랙에 올린다. 기존 한 명의 테스터를 확인한다. 설치를 지우지 않고 업데이트, 첫 화면, 오프라인 동작과 이전 상태를 점검한다.
- 키가 없으면 새 개발자는 무서명 빌드까지만 한다. 키를 분실한 소유자는 [업로드 키 재설정](https://support.google.com/googleplay/android-developer/answer/9842756?hl=ko)을 진행하고 승인 후 공개 지문을 검토해 갱신한다. Git에 개인키, 암호, 실제 사용자 데이터는 넣지 않는다.
- [Google Play Developer API](https://developers.google.com/android-publisher/edits)로 업데이트할 때는 해당 앱의 테스트 출시 권한만 부여한다. 현재 사용자 인증을 별도로 준비해야 한다. 내부 트랙만 검사하고 반영한다. 문제 시 이전 소스를 더 높은 코드로 빌드해 복구한다.
