import { HttpsError } from 'firebase-functions/v2/https';
import { db, requireAuth } from './context.js';

// 위치 재인증 만료 계정 차단(서버측). 앱 화면의 만료 처리(GeoBlockScreen)는 구버전 앱·직접 호출로
// 우회할 수 있으므로, 로그인이 필요한 모든 onCall 이 requireActive() 로 같은 기준을 서버에서 강제한다.
// (signup·geoVerify·deleteAccount 만 예외 — 재인증과 탈퇴는 만료 계정도 할 수 있어야 한다.)
//
// 기준은 앱(useAuth)과 동일: now >= geoVerifiedAt + geoValidDays. geoVerifiedAt 이 없으면(옛 계정)
// 만료로 보지 않는다. 관리자는 면제(purge 와 같은 정책).

const DAY_MS = 86400000;

// 순수 판정 — Firestore 없이 테스트한다.
export function isGeoExpired(geoVerifiedAtMs, validDays, nowMs = Date.now()) {
  if (!geoVerifiedAtMs) return false;
  return nowMs >= geoVerifiedAtMs + validDays * DAY_MS;
}

// config/app.geoValidDays 는 거의 안 바뀌므로 인스턴스 메모리에 잠깐 캐시한다(호출마다 읽기 1회 절약).
const TTL_MS = 60_000;
let cached = { at: 0, days: 90 };

async function geoValidDays() {
  const now = Date.now();
  if (now - cached.at < TTL_MS) return cached.days;
  const snap = await db.doc('config/app').get();
  const days = Number(snap.get('geoValidDays')) || 90;
  cached = { at: now, days };
  return days;
}

export async function requireActive(request) {
  const uid = requireAuth(request);
  if (request.auth.token.admin === true) return uid;
  const [userSnap, days] = await Promise.all([db.doc(`users/${uid}`).get(), geoValidDays()]);
  const gv = userSnap.get('geoVerifiedAt')?.toMillis?.();
  if (isGeoExpired(gv, days)) {
    throw new HttpsError('failed-precondition', '위치 재인증이 필요합니다. 앱에서 교내 위치 확인을 해 주세요.');
  }
  return uid;
}
