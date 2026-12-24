# 게시판·강의평·교수 정보·이수과정 제거 — 배포 순서

코드 제거는 끝났고 운영에는 아직 아무것도 반영하지 않았다. 순서를 바꾸면 강의 목록의 교수 이름이 사라진다.

## 1. 데이터 이전 (웹·함수 배포 전)

`firebase/functions` 에서:

```
node scripts/retire-community.mjs migrate           # 옮길 분반 수 확인
node scripts/retire-community.mjs migrate --apply   # sections.professorName 채움, 게시판 끔
```

`boardOpen: false` 는 설치돼 있는 이전 빌드(Android 20, iOS 21)에서도 게시판을 숨긴다.

## 2. 배포

1. 웹: Pages 운영 커밋 위에 이 변경만 옮겨 담는다(개발 트리를 통째로 복사하지 않는다). `functions/`, `wrangler.toml` 도 함께 바뀐다.
2. Firebase: functions, firestore rules, indexes. 배포 때 없어진 함수와 인덱스를 지울지 물으면 아래 목록과 같은지 확인한다. Functions를 웹보다 먼저 올린다(옛 함수는 분반 카드의 강의시간 저장을 조용히 무시한다).
3. 앱: Android·iOS 새 빌드(내부 테스트).

삭제되는 함수: `enableCommunity redeemCode acceptRules syncProfessors createReview deleteReview likeReview reportReview onReviewWritten createExam deleteExam createMemo getMemos deleteMemo reportMemo createBoard createPost getPost boardReact createComment deletePost deleteComment boardReferencedKeys onCommentCreatedPush onPostHotChangedPush pushSetHot pushWatch pushUnwatch mobileLibrary`

`firestore.rules` 의 `professors`, `curricula` 읽기 규칙은 남겼다. 이전 빌드가 함께 읽는다. 이전 빌드를 모두 새 빌드로 바꾼 뒤 지운다.

## 3. 저장 데이터 삭제 (배포를 확인한 뒤, 되돌릴 수 없음)

```
node scripts/retire-community.mjs purge             # 컬렉션별 건수 확인
node scripts/retire-community.mjs purge --apply
```

지우는 것: 게시판·글·댓글, 강의평과 평점 집계, 수업 메모, 족보 목록, 교수, 이수과정, 삭제 보관본, 금지어, 즐겨찾는 게시판, 게시물 신고 대화.

## 4. Cloudflare

- R2 `anytime-exams`: 2026-12-24 파일 11개와 버킷 삭제 완료.
- Pages: `SWEEP_SECRET`, `EXAM_FILES` 없음 확인.
- WAF 예외가 `/api/push-fanout` 만인지 대시보드에서 확인한다(CLI 토큰에 권한 없음).

## 배포 전 확인

- `/privacy`, `/delete-account` 문구는 3번까지 끝난 상태를 기준으로 썼다. 1~3번은 같은 날 끝낸다.
- 스토어 등록 정보의 데이터 안전·개인정보 답변에서 사용자 생성 콘텐츠(게시글·사진·파일)를 뺀다.
