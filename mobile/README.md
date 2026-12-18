# 애타 · AnyTime 네이티브 앱

한국에서 무료 공개를 준비한다. 설치로 회원 자격이나 관리자 권한을 부여하지 않는다. 식별자 후보는 app.rokafa.anytime이다. 기존 웹은 전환 검증 동안 유지한다. Android는 Kotlin과 Compose, iPhone은 Swift와 SwiftUI로 직접 실행한다. 가입·탈퇴 등 남은 범위는 [작업표](ROADMAP.md)에 기록한다.

## 빌드와 연결

- Debug는 별도 식별자 app.rokafa.anytime.preview로 실행한다. fixtures/today.json의 합성 시간표만 사용한다. 로그인, 서버 연결, 위치 요청은 없다.
- Release에서 기존 회원 로그인과 서버 조회를 사용한다. 외부 설정이 없으면 서비스 준비 중으로 표시한다. 앱에 운영용 비밀값, 서비스 계정, 가입 코드나 사용자 자료를 넣지 않는다.
- Android는 빌드 환경 변수, iOS는 Release 빌드 설정으로 ANYTIME_MEMBER_PROJECT와 ANYTIME_MEMBER_CLIENT를 받는다. 각각 승인된 Firebase 시험 프로젝트 ID와 같은 프로젝트의 공개 클라이언트 API 키를 의미한다. 패키지에서 추출 가능한 값이다. 제한 설정과 허용 API를 별도 시험 환경에서 확인한다. 앱에 관리자 키를 제공하지 않는다.
- 이번 변경에서는 서버 함수를 배포하지 않았다. 승인된 시험 환경에서 mobileToday가 제공되기 전까지 실시간 회원 시간표 조회를 완료할 수 없다. 앱에는 운영 로그인으로 우회하는 경로가 없다.

## 인증과 권한

아이디를 공백 제거·소문자 변환하고 기존 src/lib/auth.js와 같은 합성 이메일을 만들어 Firebase Authentication의 identitytoolkit.googleapis.com/v1/accounts:signInWithPassword에 직접 보낸다. 이메일 접미사는 계정 식별 규칙이다. 브라우저 쿠키, 도메인 소유 확인, 로그인 리디렉션을 사용하지 않는다. HTTP 리디렉션도 따라가지 않는다.

ID 토큰은 현재 앱 세션의 메모리에서만 사용한다. 비밀번호와 갱신 토큰을 저장하지 않는다. 로그아웃, 세션 종료 또는 토큰 만료 후 다시 로그인한다. 기기에는 강의실 표시 여부만 저장한다. 백그라운드 전환 시 시간표를 숨기고 복귀 및 60초 간격으로 서버를 다시 확인한다. 오류나 권한 거부 때 이전 자료를 표시하지 않는다. 다른 기기에서 변경한 권한은 화면의 다음 검증까지 반영이 지연될 수 있다.

- 함수 주소는 Firebase의 asia-northeast3 리전, 설정된 프로젝트 ID, cloudfunctions.net 호스트와 함수 이름으로 조합한다. 인증 헤더에는 현재 사용자의 ID 토큰만 보낸다.
- mobileToday는 기존 requireActive와 취소·정지 검사, 현재 회원 문서 및 자격 만료 판정을 사용한다. 관리자의 만료 예외는 토큰과 회원 문서가 모두 관리자일 때만 적용한다. 본인 조회에는 빈 객체를 보낸다. 친구 조회에는 대소문자가 일치하는 친구 아이디 friend만 보낸다. 공개 설정, 팔로우, 대상 회원 문서와 자격, 현재 학기 확정 시간표를 같은 읽기 트랜잭션에서 검사한다.
- 서버는 서울 시각과 오늘의 수업만 반환한다. 분반·교시와 직접 추가 수업을 day, startMin, endMin, subject, room으로 변환한다. 웹처럼 같은 과목 사이 20분 이내 간격은 연강으로 합친다. 종료 시각은 수업에 포함하지 않는다.
- 시간표 조회에는 좌표를 넣지 않는다. 자격 만료 화면에서 사용자가 재확인을 누른 경우에만 위치 권한을 요청한다. 허용 후 재확인을 다시 누르면 현재 위치를 한 번 받아 기존 geoVerify로 전송한다. 성공 시 시간표를 다시 조회한다. 위치를 기기에 저장하지 않는다.

## 현재 환경에서 가능한 검사

Mac 없음, USB 연결 불가, 내부 동일 네트워크 접근 불가 조건에서 저장소 루트의 다음 명령을 사용한다. JDK 17과 Gradle 8.13으로 Kotlin 모델, 회원 API 및 합성 응답 테스트를 실행한다. Android SDK·기기·실제 로그인은 필요 없다. 의존성은 최초에 공개 저장소에서 받고 캐시가 있으면 Gradle에 --offline을 추가할 수 있다.

```sh
node mobile/verify.mjs
gradle -p mobile/jvm check
```

## 별도 환경의 빌드와 기기 점검

저장소 루트에서 node mobile/verify.mjs로 웹 형식과 네이티브 소스 분리를 확인한다. firebase/functions에서 의존성을 설치하고 node --test로 합성 서버 테스트를 실행한다.

- Android는 Gradle 8.13, JDK 17, Android SDK 36, Bash와 unzip이 필요한 bash mobile/check.sh android로 검사한다. testDebugUnitTest, assembleDebug, bundleRelease 및 패키지 내 자료 분리를 검사한다.
- iPhone은 Mac의 Xcode 26 이상과 XcodeGen으로 bash mobile/check.sh ios를 실행한다. 모델 테스트와 두 구성의 무서명 빌드, 합성 파일 제외 여부를 검사한다.
- Debug에서 월요일 09시 10분 수업 중, 10시 공강 70분, 12시 40분 종료, 빈 일요일을 확인한다. 서울 현재 시각, 오류 후 재시도, 친구 공개 후 철회도 확인한다. 최대 글자 크기와 TalkBack·VoiceOver로 긴 과목명, 버튼과 읽기 순서를 확인한다.
- 시험용 Release에서 잘못된 로그인, 만료와 재확인, 위치 거부, 팔로우 해제와 비공개 전환, 계정 삭제·정지, 로그아웃 뒤 다른 계정, 오프라인·복귀를 검증한다. 웹을 차단한 기기에서도 실행·로그인·저장·시간표 조회가 독립적으로 되는지 확인한다. 실제 회원 계정은 사용하지 않는다.
