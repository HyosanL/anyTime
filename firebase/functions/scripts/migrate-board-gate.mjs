// 1회성(멱등) 마이그레이션: 게시판 전역 스위치를 config/app.boardOpen 으로 옮긴다.
//
// 왜: 구버전 앱(캐시된 PWA)은 config/app.boardEnabled 가 false 가 아니면 게시판 카드를 보여 준다.
//     구버전은 사용자별 권한(communityEnabled)을 모르므로, 레거시 키 boardEnabled 를 false 로 못 박아
//     구버전에서는 카드가 숨겨지게 한다. 실제 개폐는 신버전이 읽는 boardOpen 이 맡는다.
// 동작: boardOpen 이 아직 없을 때만 — boardOpen = (기존 boardEnabled !== false), boardEnabled = false.
//     이미 있으면 아무것도 하지 않는다(재실행 안전).
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

initializeApp({ credential: applicationDefault(), projectId: 'anytime-rokafa' });
const ref = getFirestore().doc('config/app');

const result = await getFirestore().runTransaction(async (tx) => {
  const snap = await tx.get(ref);
  const data = snap.data() ?? {};
  if (data.boardOpen !== undefined) return { changed: false, boardOpen: data.boardOpen, boardEnabled: data.boardEnabled };
  const boardOpen = data.boardEnabled !== false;
  tx.set(ref, { boardOpen, boardEnabled: false }, { merge: true });
  return { changed: true, boardOpen, boardEnabled: false };
});
console.log('[migrate-board-gate]', JSON.stringify(result));
