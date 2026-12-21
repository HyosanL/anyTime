# anyTime 외부 리소스 점검

2026-12-21 · store-readiness · HEAD 5cdbaca 기준. 공개 소스와 공식 원문만 대조했다. **운영 미반영**. 실자료·계정·키·계약·배포본을 열람하지 않았고 API 호출, 빌드, 발송도 하지 않았다. 아래는 수정 제안이며 위반 확정 판정은 아니다.

## 우선 수정 후보 2개

1. **높음 · 학교 자료의 외부 AI 전달 안내 중단**
   `src/pages/Admin.jsx:837`, `src/components/SyllabusUpload.jsx:195–205`, `src/lib/syllabus.js:352`에서 최근 두 학기 강의·교수 목록 등을 묶어 수강편람과 함께 외부 AI에 직접 올리도록 안내한다. 실제 전송은 미확인이다. 자료별 허락 확인 전에는 이 묶음과 안내를 빼고 빈 CSV 양식과 로컬 검증만 제공한다. 합성 자료로 내려받은 양식에 기존 행이 없는지 검사한다.
2. **높음 · 가입 시 Turnstile 검증 실패 처리 수정**
   `src/components/Turnstile.jsx`, `firebase/functions/src/auth.js:92–98`, `firebase/functions/src/lib/turnstile.js:15–29`에서 설정·토큰 누락 또는 검증 예외 때 통과한다. [Cloudflare 서버 검증 지침](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)에 따라 보호 대상 가입은 유효한 검증 성공만 허용하고 장애 시 재시도를 안내한다. 네이티브 가입의 대체 검증을 먼저 마련해 정상 가입이 막히지 않도록 한다. 모의 검사에 누락·만료·재사용·통신 오류를 포함한다.

## 학교 시간표와 저작권

**높음** · `src/lib/syllabusPlan.js`의 분반 반영 계획과 `firebase/functions/src/syncProfessors.js:194–225`의 관리자용 학교 교수소개 수집·반영 경로를 확인했다. 관리자 권한과 학교의 재이용 허락은 별개다. 자료별 공표 여부, 권리자, 자동 수집 조건, 변환·회원 제공·이미지 공유·외부 AI 처리 허용 근거는 미확인이다.

- [저작권법 제24조의2](https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1029422777)의 공공저작물 요건과 국가안전보장·사생활 등 예외를 확인한다. 무료 앱이나 공개 페이지라는 이유만으로 허용을 추정하지 않는다.
- 과목명·교시 등 개별 사실과 편람 원문·표 구성·목록 전체를 구분한다. [제93조](https://www.law.go.kr/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1029423451)에 따라 상당 부분의 이용 및 반복·체계적 추출이 정상 이용과 충돌하거나 제작자 이익을 부당하게 해치는지도 검토한다. 학기별 출처·허용 범위·표시 문구·증빙을 기록할 때까지 신규 일괄 수집과 재배포는 보류한다.

## SDK·라이선스·폰트

- **중간 · 배포 고지** — `package-lock.json` 기준 React/React DOM 19.2.7, react-router-dom 7.18.0, jose 6.2.10은 MIT, idb 8.0.3은 ISC, Firebase 11.10.0과 korcen 1.0.1은 Apache 2.0 표기다. `firebase/functions/package-lock.json`의 서버용 firebase-admin 13.10.0, firebase-functions 6.6.0, bcryptjs 2.4.3은 앱 포함분과 구분한다. 별도 통합 고지 파일은 찾지 못했다. 실제 배포물의 간접 의존성·사전 데이터 권리·자동 생성 고지는 미확인이다. 웹과 양 앱의 포함분을 추출해 [MIT](https://github.com/react/react/blob/main/LICENSE)·[ISC](https://github.com/jakearchibald/idb/blob/main/LICENSE) 저작권·허락 문구, [Apache 2.0 제4조](https://www.apache.org/licenses/LICENSE-2.0)에 따른 라이선스 전문과 해당 NOTICE·변경 표시를 대조하고 누락분을 동봉한다.
- **중간 · 외부 서비스** — `mobile/android/src/main/java/MemberApi.kt`, `mobile/ios/Sources/Member.swift`에 Firebase 인증 REST 연동이 있다. `mobile/android/build.gradle`은 회원용 FCM 24.1.2와 Compose, `mobile/ios/project.yml`은 FirebaseCore·Messaging 11.15.0을 지정한다. [Firebase 서비스별 조건](https://firebase.google.com/terms)의 실제 적용·승인 상태는 미확인이다. `mobile/android/src/release/AndroidManifest.xml`과 `mobile/ios/Member.plist`에서 [Android](https://firebase.google.com/docs/cloud-messaging/android/get-started)·[iOS](https://firebase.google.com/docs/cloud-messaging/ios/get-started) 자동 초기화 차단 설정을 확인했다. 명시적 토큰 요청 시점은 양쪽 ChangePush 구현과 설치본에서 별도 검증한다. [Apple 지정 SDK 요건](https://developer.apple.com/support/third-party-SDK-requirements/)에 따라 최종 보관본의 개인정보 매니페스트와 바이너리 의존성 서명도 확인한다.
- **낮음 · 폰트** — `src/styles/base.css:14`는 Pretendard 등을 설치 글꼴 후보로 지정하고 `src/lib/timetableImage.js:13`은 시스템 글꼴로 이미지를 그린다. 추적 파일에서 별도 글꼴 파일이나 웹폰트 로더는 발견하지 못했다. 배포본 포함 여부는 미확인이다. 향후 동봉 시 해당 버전의 재배포·고지 조건부터 확인한다.
