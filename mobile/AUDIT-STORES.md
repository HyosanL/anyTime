# anyTime 스토어 출시 점검

2026-12-21 · store-readiness · 5cdbaca · 한국 무료 회원용 앱

공개 소스와 공식 원문만 대조했다. **운영 미반영.** 실기기·서명본·콘솔·실발송은 확인하지 않았다. 높음은 공개 전 해결, 중간은 제출 전 검증 대상이다. 경로는 저장소 루트 기준이다.

## 우선 수정 후보 2개

1. **높음 · 익명 게시판과 강의평** — 양쪽 앱에 작성 주의문과 게시글·강의평 신고가 있고 서버는 신고를 집계한다. 댓글 신고, 작성자 신고·차단, 작성 전 규칙 수락 기록과 유해물 사전 필터는 확인되지 않았다. 첫 작성 전 이용규칙 수락을 서버에서 확인하고 댓글까지 신고를 확대한다. 기존 글에는 작성자 식별자가 없어 개별 숨김을 작성자 차단으로 표시하면 안 된다. 신규 글은 신원을 공개하지 않는 서버 차단 방식과 보존 범위를 먼저 정한다. 문의처와 신고 대응 시간도 검증한다.
   - 근거 `mobile/android/src/release/java/{Library,Courses}.kt`, `src/pages/`, `firebase/functions/src/{board,reviews}.js`, `src/pages/About.jsx`, `mobile/ROADMAP.md`. [Apple 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content) · [Play UGC](https://support.google.com/googleplay/android-developer/answer/9876937?hl=en). Play는 학교 등 제한된 집단에도 사용자·콘텐츠 신고를 요구한다. 차단 요건은 공개 범위와 상호작용에 따라 구분한다.
2. **높음 · 탈퇴 후 남는 자료** — 두 앱은 비밀번호를 재확인한다. 모바일 서버는 최근 120초 이내 비밀번호 인증을 검사한다. 공통 삭제 함수에서 확인한 범위는 인증 계정과 사용자 문서 하위다. 웹은 익명 글·강의평·메모·족보 잔존을 고지한다. 탈퇴 화면에서 삭제 암호로 본인 자료를 정리할 경로를 제공한다. 계정과 연결 가능한 글·댓글·첨부·푸시 등록·신고 보관본은 함께 삭제하고 예외는 근거와 기한을 명시한다. 인증 삭제 후 문서 삭제 실패도 재처리한다. 기존 익명 자료의 연결 가능성은 미확인이다.
   - 근거 `mobile/android/src/release/java/Account.kt`, `src/lib/auth.js`, `firebase/functions/src/{mobileRecovery,auth}.js`, `src/StoreInfo.jsx`. [Apple 탈퇴와 공유 콘텐츠](https://developer.apple.com/support/offering-account-deletion-in-your-app/) · [Play 앱 안팎 삭제](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en). 웹에 /delete-account 요청 안내가 있다. 앱 없이 요청 가능한지와 Play 등록 URL 일치는 미확인이다.

## 추가 제출 조건

- **높음 · 가입과 위치** — Android Access·Reverify와 Capacitor 가입·재확인 화면은 가입·자격 재확인 때 1회 전송을 안내한다. iOS는 사용 중 권한, Android는 대략적·정확한 위치를 선언한다. `firebase/functions/src/auth.js`는 좌표로 구역을 판정한다. 정확한 위치가 필요한 이유와 거부 시 제한을 요청 전에 표시한다. 시간표 열람 무요청, 대략적 위치·거부·철회 후 동작, 교외 심사 접근 방법은 합성 환경에서 검증한다. [Apple 2.1·5.1.5](https://developer.apple.com/app-store/review/guidelines/) · [Play 위치 권한](https://support.google.com/googleplay/android-developer/answer/16558241?hl=en)
- **높음 · 개인정보 신고** — `src/StoreInfo.jsx`에 /privacy가 있으나 회원 앱 내 접근 경로는 확인되지 않았다. 가입 전과 설정에 연결한다. 계정 ID·시간표·게시물·첨부·푸시 토큰·위치·진단별 전송, 일시 처리, 보관, 계정 연결, SDK 제공처와 목적을 두 신고서와 대조한다. 실제 신고 내용과 서버 로그 보관은 미확인이다. Play 내부 테스트 전용 예외를 공개판에 적용하지 않는다. [Apple App Privacy](https://developer.apple.com/app-store/app-privacy-details/) · [Play 사용자 데이터](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en) · [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en)
- **높음 · SDK** — 루트 `ios/App/App`과 `ios/App/Widget`의 PrivacyInfo.xcprivacy 및 CapApp-SPM 의존성을 대조한다. 앱·위젯·Firebase의 최종 개인정보 보고서와 해당 바이너리 SDK 서명을 검사한다. `mobile/android/build.gradle`은 Firebase Messaging 24.1.2, `mobile/android/src/release/AndroidManifest.xml`은 자동 초기화·분석 비활성 설정이다. 병합 결과와 알림 동의 전 통신은 미확인이다. [Apple 매니페스트](https://developer.apple.com/documentation/bundleresources/adding-a-privacy-manifest-to-your-app-or-third-party-sdk) · [SDK 요건](https://developer.apple.com/support/third-party-SDK-requirements/)
- **중간 · 단독 진단** — `mobile/solo/android/Solo.kt`, `mobile/solo/testSupport/Summary.kt`에 요약 전송과 만료 기준(2027-01-04 00:00 UTC)이 있다. 인원 확대 전 Android anytimeSolo를 제외하고 공개 빌드에서 전송이 없는지 확인한다. 서버 7일 파기는 미확인이다.
- **중간 · 서명과 버전** — 공통 ID app.rokafa.anytime. Android compile/target 36, iOS 최소 16. Android 설정은 `mobile/release.mjs`, Capacitor 앱·위젯은 `ios/App/project.yml`을 확인한다. 제출 전 등록 번호와 비교해 앱·위젯 번호를 함께 올리고 APNs·공유 그룹과 프로파일, Play 업로드 서명과 앱 서명 연속성을 확인한다. 실제 서명·등록 상태는 미확인이다. [Apple 배포 프로파일](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile/) · [Play 서명](https://developer.android.com/studio/publish/app-signing) · [대상 API](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en)
