# anyTime 웹 자동 배포

기존 Cloudflare Pages 프로젝트 `anytime`은 `HyosanL/anyTime`의 `main`에서 운영 배포한다. 저장소 루트에서 `npm run build`를 실행하고 `dist`를 게시한다.

저장소를 이전할 때는 새 소유자의 GitHub 앱 연결을 먼저 확인한다. 기존 Pages 프로젝트의 Git 저장소를 새 소유자로 다시 연결하고 운영 브랜치와 자동 배포 설정을 확인한다. 도메인과 환경 변수는 유지한다.

검증할 때는 GitHub의 커밋과 Pages의 운영 배포 커밋이 같은지 확인하고 운영 주소에서 첫 화면과 정적 파일 응답을 점검한다. Firebase 배포는 별도 워크플로에서 처리한다.
