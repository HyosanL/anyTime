// getDocs 대체 — 서버에 닿지 못해 '캐시에서 답한' 결과는 예외로 바꾼다.
//
// 왜: Firestore 웹 SDK 는 오프라인일 때 getDoc(문서 하나)은 "client is offline" 예외를 던지지만,
//     getDocs(컬렉션/쿼리)는 예외 없이 '빈 스냅샷(metadata.fromCache === true)'을 돌려준다.
//     그래서 호출부는 "서버가 빈 목록을 줬다"고 믿고
//       - 화면을 비우고(시간표·게시판이 텅 빔),
//       - 기기 캐시(IndexedDB)를 빈 값으로 덮어써 버렸다.
//     (비행기 모드에서 '오프라인' 표시는 뜨는데 시간표가 빈 증상의 원인.)
// 이 래퍼는 fromCache 결과를 던져, 호출부의 기존 catch('오프라인 → 캐시 유지')가 제대로 동작하게 한다.
// 서버에 닿은 정상 응답(진짜로 빈 컬렉션 포함)은 fromCache 가 false 라 그대로 통과한다.
//
// 느린 망: 연결은 됐는데 응답이 안 오면 SDK 는 끝없이 기다린다 → 화면이 '불러오는 중…'에 갇힌다.
// deadline(ms) 안에 못 받으면 오프라인과 똑같이 던져 캐시·오프라인 화면으로 넘어가게 한다.
// 카탈로그 첫 동기화처럼 오래 걸려도 기다려야 하는 호출은 deadline 에 0 을 넘긴다.
import { getDocs as fsGetDocs } from 'firebase/firestore';

export const SLOW_NET_MS = 8000;

const offlineError = (msg) => Object.assign(new Error(msg), { code: 'unavailable' });

export function withDeadline(promise, ms = SLOW_NET_MS) {
  if (!ms) return promise;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(offlineError('offline: slow network')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function getDocs(q, deadline = SLOW_NET_MS) {
  const snap = await withDeadline(fsGetDocs(q), deadline);
  if (snap.metadata?.fromCache) throw offlineError('offline: served from cache');
  return snap;
}
