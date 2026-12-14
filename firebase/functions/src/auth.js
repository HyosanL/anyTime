// Port of: supabase/functions/signup, supabase/functions/delete-account,
// db/schema.sql's geo_verify/verify_gate/haversine_m/set_signup_code/
// purge_expired_accounts/is_admin (design doc §2, §3).
//
// get_boot_info() has NO Cloud Function equivalent here on purpose: its only
// job was bundling app_setting fields into one response to save a PostgREST
// round trip. The client now reads `/config/app` directly (Firestore rules
// already allow any signed-in user to read it) — that single document read
// already IS the one round trip, so a wrapper function would just add a hop.

import { createHash } from 'node:crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { auth, db, FieldValue, requireAuth, invalid } from './lib/context.js';
import { callable } from './lib/opts.js';
import { turnstileSecret, verifyTurnstile } from './lib/turnstile.js';
import { FEATURES, matchFeatureCode } from './lib/featureCodes.js';
import { assertUnderLimit } from './lib/rateLimit.js';

const REGION = 'asia-northeast3';

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

// Same formula as haversine_m() — kept local since signup and geoVerify are
// the only two callers and both live in this module.
function haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// 입력 코드가 어느 가입코드와 맞는지: 기능 키(FEATURES) | 'basic' | null. 대소문자·앞뒤 공백 무시.
// 기능 코드를 먼저 본다 — 기본 코드와 같게 설정돼도 기능 코드가 우선한다.
function matchSignupCode(secrets, rawCode) {
  const feature = matchFeatureCode(secrets, rawCode);
  if (feature) return feature;
  const norm = (v) => String(v ?? '').trim().toLowerCase();
  const code = norm(rawCode);
  const basic = norm(secrets.signupCode);
  if (code && basic && code === basic) return 'basic';
  return null;
}

// 위치 설정이 제대로 있는지. 좌표·반경이 비어 있으면 거리 계산이 NaN 이 되고 'NaN > 반경' 은 거짓이라
// 검사를 그대로 통과해 버린다 — 설정 누락이 '어디서든 가입 가능'으로 조용히 열리면 안 되므로 실패로 닫는다.
function assertGeoConfigured(secrets) {
  const ok = Number.isFinite(secrets.campusLat) && Number.isFinite(secrets.campusLng)
    && Number.isFinite(secrets.radiusM) && secrets.radiusM > 0;
  if (!ok) {
    console.error('[geo] campusLat/campusLng/radiusM 가 설정되지 않았습니다 — 가입·재인증을 막습니다.');
    throw new HttpsError('failed-precondition', '위치 설정이 아직 되어 있지 않아요. 관리자에게 문의해 주세요.');
  }
}

// auth.deleteUser + recursiveDelete of the /users/{uid} subtree (gradeEntries,
// rankEntries, follows, favoriteBoards, timetables/*/entries, */customClasses —
// Firestore has no FK cascade, unlike the old `cadet.id REFERENCES auth.users
// ON DELETE CASCADE`). Auth goes first: if the Firestore side later fails
// partway, the account is already unable to log back in, which is the
// security invariant that matters most; a stray Firestore doc can be cleaned
// up by an admin. Shared by deleteAccount and purgeExpiredAccounts.
async function deleteUserFully(uid) {
  await auth.deleteUser(uid).catch((e) => {
    if (e.code !== 'auth/user-not-found') throw e;
  });
  await db.recursiveDelete(db.collection('users').doc(uid));
}

// signup is the ONE deliberately-public function in this codebase — no
// requireAuth()/requireAdmin() call. It's the join-code+geofence gate itself,
// so by definition it must be callable while signed out. App Check is
// recommended at the Firebase project level (design doc §2) since this is
// the only unauthenticated entry point left after the migration.
export const signup = onCall(callable({ region: REGION, secrets: [turnstileSecret] }), async (request) => {
  const data = request.data ?? {};
  const username = String(data.username ?? '').trim();
  const password = String(data.password ?? '');
  const code = String(data.code ?? '').trim();
  const lat = typeof data.lat === 'number' ? data.lat : null;
  const lng = typeof data.lng === 'number' ? data.lng : null;

  if (!USERNAME_RE.test(username)) invalid('아이디는 영문/숫자/밑줄 3~20자여야 합니다.');
  if (!code) invalid('가입 코드를 입력하세요.');
  if (password.length < 8) invalid('비밀번호는 8자 이상이어야 합니다.');

  // 가입 코드가 사실상 유일한 관문이라 무차별 대입을 막는다. 로그인 전이라 uid 가 없어 IP 를 쓴다.
  const ip = request.rawRequest?.ip;
  if (ip) await assertUnderLimit(`ip_${createHash('sha256').update(ip).digest('hex').slice(0, 16)}`, 'signupAttempt');

  // Turnstile — soft until BOTH the secret and a client token are present
  // (verifyTurnstile handles that), then hard. rawRequest.ip is Cloud Functions'
  // best-effort client IP.
  const turnstileOk = await verifyTurnstile(
    turnstileSecret.value(), data.turnstileToken ?? null, request.rawRequest?.ip,
  );
  if (!turnstileOk) throw new HttpsError('permission-denied', '자동가입 방지 확인에 실패했습니다. 다시 시도해 주세요.');

  // verify_gate: code match is checked before geofencing, both against the
  // one admin-configured row — ported here as /config/secrets since neither
  // the signup code nor the campus coordinates/radius are meant to be
  // client-readable (unlike /config/app's fields, which mirror get_boot_info).
  const secretsSnap = await db.doc('config/secrets').get();
  const secrets = secretsSnap.data() ?? {};
  // 가입코드는 둘: 일반(커뮤니티 비활성) / 커뮤니티(커뮤니티 활성). 어느 쪽과 맞는지가 곧 모드다.
  const mode = matchSignupCode(secrets, code);
  if (!mode) {
    throw new HttpsError('permission-denied', '가입 코드가 올바르지 않습니다.');
  }
  if (lat === null || lng === null) {
    throw new HttpsError('permission-denied', '위치 정보가 필요합니다.');
  }
  assertGeoConfigured(secrets);
  const dist = haversineM(secrets.campusLat, secrets.campusLng, lat, lng);
  if (dist > (secrets.radiusM ?? 0)) {
    throw new HttpsError('permission-denied', '허용된 위치가 아닙니다.');
  }

  const usersCol = db.collection('users');

  // Courtesy pre-check (same two-phase shape as the old Edge Function): skip
  // creating an Auth user for the common case of an obviously-taken username,
  // before paying for the authoritative check inside the transaction below.
  const precheck = await usersCol.where('username', '==', username).limit(1).get();
  if (!precheck.empty) throw new HttpsError('already-exists', '이미 사용 중인 아이디입니다.');

  const email = `${username.toLowerCase()}@anytime.app`;
  let created;
  try {
    created = await auth.createUser({ email, password, emailVerified: true, displayName: username });
  } catch (e) {
    if (e.code === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', '이미 사용 중인 아이디입니다.');
    }
    if (e.code === 'auth/invalid-password') {
      throw new HttpsError('invalid-argument', '비밀번호가 너무 약합니다.');
    }
    throw new HttpsError('internal', '계정 생성에 실패했습니다.');
  }

  try {
    // Firestore has no UNIQUE constraint, so this is check-then-create inside
    // a transaction — same small TOCTOU race as most Firestore uniqueness
    // patterns (two concurrent signups could both pass the query read before
    // either commits). Accepted tradeoff at this app's scale; a stronger fix
    // (a `/usernames/{username}` reservation doc) is deliberately not built
    // here per the "don't over-engineer" instruction.
    await db.runTransaction(async (tx) => {
      const dupeSnap = await tx.get(usersCol.where('username', '==', username).limit(1));
      if (!dupeSnap.empty) throw new HttpsError('already-exists', '이미 사용 중인 아이디입니다.');
      tx.set(usersCol.doc(created.uid), {
        username,
        isAdmin: false,
        ttPublic: false,
        // 기능 잠금해제 플래그(communityEnabled 등) — 해당 기능 코드로 가입했거나 이후 redeemCode 로 푼 경우만 true.
        // 클라이언트는 직접 못 쓴다(Rules allowlist 밖).
        ...Object.fromEntries(Object.values(FEATURES).map((f) => [f.flag, f.key === mode])),
        postCount: 0,
        // Account age — gates report auto-deletion (accountAge.js). geoVerifiedAt
        // can't serve this: geoVerify() overwrites it on every re-check.
        createdAt: FieldValue.serverTimestamp(),
        geoVerifiedAt: FieldValue.serverTimestamp(),
      });
    });
  } catch (e) {
    await auth.deleteUser(created.uid).catch((rollbackErr) => {
      console.error('[signup] rollback deleteUser failed', created.uid, rollbackErr);
    });
    throw e;
  }

  return { status: 'OK', username };
});

// 로그인에 실패한 아이디가 장기 미인증으로 삭제된 것인지 알려준다. 로그인 전 호출이라 공개 함수.
// 같은 아이디로 다시 가입한 계정이 있으면 false(비밀번호를 틀린 것이다).
export const checkPurged = onCall(callable({ region: REGION }), async (request) => {
  const username = String(request.data?.username ?? '').trim().toLowerCase();
  if (!USERNAME_RE.test(username)) return { purged: false };
  const ip = request.rawRequest?.ip;
  if (ip) await assertUnderLimit(`ip_${createHash('sha256').update(ip).digest('hex').slice(0, 16)}`, 'checkPurged');
  // 비밀번호만 틀린 흔한 경우는 여기서 끝난다(Firestore 읽기 0회).
  const exists = await auth.getUserByEmail(`${username}@anytime.app`).then(() => true, (e) => {
    if (e.code === 'auth/user-not-found') return false;
    throw e;
  });
  if (exists) return { purged: false };
  const hit = await db.collection('accountPurgeLog').where('usernameLower', '==', username).limit(1).get();
  return { purged: !hit.empty };
});

// The old Edge Function re-verified the caller's password (via
// signInWithPassword against GoTrue) before deleting. There is no Admin SDK
// equivalent for verifying a password against Firebase's own hash — doing so
// would mean a second REST call to Identity Toolkit with a Web API key, which
// isn't part of this migration's secret set. request.auth already proves a
// live, unexpired ID token, so that check is dropped here; a client-side
// reauthenticateWithCredential() immediately before this call is the standard
// Firebase-native way to restore the "confirm password" UX if still wanted.
export const deleteAccount = onCall(callable({ region: REGION }), async (request) => {
  const uid = requireAuth(request);
  await deleteUserFully(uid);
  return { status: 'OK' };
});

// geo_verify: unlike signup, "missing location" and "outside radius" were
// distinct statuses (NO_LOCATION vs OUT_OF_AREA) — kept distinct here too
// since the client already branches on them.
export const geoVerify = onCall(callable({ region: REGION }), async (request) => {
  const uid = requireAuth(request);
  const data = request.data ?? {};
  const lat = typeof data.lat === 'number' ? data.lat : null;
  const lng = typeof data.lng === 'number' ? data.lng : null;
  if (lat === null || lng === null) invalid('위치 정보가 필요합니다.');

  const secretsSnap = await db.doc('config/secrets').get();
  const secrets = secretsSnap.data() ?? {};
  assertGeoConfigured(secrets);
  const dist = haversineM(secrets.campusLat, secrets.campusLng, lat, lng);
  if (dist > secrets.radiusM) {
    throw new HttpsError('permission-denied', '허용된 위치가 아닙니다.');
  }

  // The one write to geoVerifiedAt that isn't "server-only forever" in the
  // naive sense — it's fine because this runs under the Admin SDK, which
  // bypasses Firestore rules entirely; rules only ever govern direct client
  // writes, and there is no rule granting clients write access to this field.
  await db.doc(`users/${uid}`).update({ geoVerifiedAt: FieldValue.serverTimestamp() });
  return { status: 'OK' };
});

// 가입 후 프로필 화면에서 기능 코드를 입력해 해당 기능을 잠금해제한다(단방향).
// 코드는 여러 개가 될 수 있다 — lib/featureCodes.js 의 FEATURES 에 추가하면 된다.
// 위치 재검증은 하지 않는다 — 이미 지오펜스를 통과한 가입자이며, 정기 재인증은 geoVerify 가 맡는다.
// 응답: { status:'OK', feature, label, already } — 어떤 기능이 풀렸는지(이미 풀려 있었는지)를 알려준다.
async function redeem(request) {
  const uid = requireAuth(request);
  const code = String(request.data?.code ?? '').trim();
  if (!code) invalid('코드를 입력하세요.');
  await assertUnderLimit(uid, 'redeemCode');
  const secretsSnap = await db.doc('config/secrets').get();
  const key = matchFeatureCode(secretsSnap.data() ?? {}, code);
  if (!key) throw new HttpsError('permission-denied', '코드가 올바르지 않습니다.');
  const f = FEATURES[key];
  const userRef = db.doc(`users/${uid}`);
  const already = (await userRef.get()).get(f.flag) === true;
  if (!already) await userRef.update({ [f.flag]: true });
  return { status: 'OK', feature: key, label: f.label, already };
}
export const redeemCode = onCall(callable({ region: REGION }), redeem);
// 구버전 앱(캐시된 PWA)이 부르던 이름 — 같은 동작.
export const enableCommunity = onCall(callable({ region: REGION }), redeem);

// New mechanism (design doc §2): Firestore has cadet.is_admin as a plain
// field, but requireAdmin() and Firestore rules both key off the Auth custom
// claim, not the Firestore field — Postgres RLS could join against `cadet`
// live on every check, Firestore rules cannot cheaply do a cross-document
// read on every request. This trigger is what keeps the two in sync whenever
// an admin toggles isAdmin from the admin screen.
export const syncAdminClaim = onDocumentUpdated({ document: 'users/{uid}', region: REGION }, async (event) => {
  const before = event.data?.before?.data();
  const after = event.data?.after?.data();
  if (!before || !after) return;
  if (before.isAdmin === after.isAdmin) return;
  await auth.setCustomUserClaims(event.params.uid, { admin: after.isAdmin === true });
});

// purge_expired_accounts, run monthly. Old schedule was pg_cron
// '0 18 1 * *' with no explicit timezone set anywhere in schema.sql, which
// means it ran in pg_cron's default (UTC) — confirmed by the neighboring
// purge-board job's own comment ('0 15 * * *' UTC = KST midnight). Kept as
// the same cron string + Etc/UTC here to fire at the identical wall-clock
// moment rather than reinterpreting it as KST.
export const purgeExpiredAccounts = onSchedule(
  { schedule: '0 18 1 * *', timeZone: 'Etc/UTC', region: REGION },
  async () => {
    const [appSnap, secretsSnap] = await Promise.all([
      db.doc('config/app').get(),
      db.doc('config/secrets').get(),
    ]);
    const geoValidDays = appSnap.get('geoValidDays') ?? 90;
    const accountDeleteDays = secretsSnap.get('accountDeleteDays') ?? 90;
    const cutoff = new Date(Date.now() - (geoValidDays + accountDeleteDays) * 86400000);

    // A range filter on geoVerifiedAt naturally excludes docs where the field
    // is absent — the same effect as the old query's explicit
    // `geo_verified_at IS NOT NULL` guard (never-verified accounts are never
    // auto-purged).
    const expiredSnap = await db.collection('users').where('geoVerifiedAt', '<', cutoff).get();

    // 관리자는 삭제 대상에서 제외한다(마지막 관리자가 재인증을 놓쳐 지워지는 사고 방지).
    const targets = expiredSnap.docs.filter((d) => d.get('isAdmin') !== true);
    const skippedAdmins = expiredSnap.size - targets.length;

    // 설정 실수(geoValidDays·accountDeleteDays 가 너무 작게 바뀜)가 한 번에 전원 삭제로 이어지지 않게,
    // 대상이 전체의 절반을 넘으면 아무것도 지우지 않고 멈춘다. 삭제는 되돌릴 수 없다.
    const total = (await db.collection('users').count().get()).data().count;
    if (targets.length > Math.max(20, total / 2)) {
      console.error('[purgeExpiredAccounts] ABORT: too many targets', JSON.stringify({ targets: targets.length, total }));
      return;
    }

    const results = await Promise.allSettled(targets.map((doc) => deleteUserFully(doc.id)));
    let deleted = 0;
    let failed = 0;
    for (let i = 0; i < results.length; i++) {
      const doc = targets[i];
      if (results[i].status === 'rejected') {
        failed++;
        console.error('[purgeExpiredAccounts] failed uid=', doc.id, results[i].reason);
        continue;
      }
      deleted++;
      // 삭제 감사 기록 — 누가(아이디) 언제 마지막으로 인증했고 언제 지워졌는지만 남긴다.
      // 게시물·IP 등 활동 정보는 남기지 않는다(익명성). 관리자 전용(Rules: 클라이언트 접근 없음).
      const entry = {
        uid: doc.id,
        username: doc.get('username') ?? null,
        usernameLower: doc.get('username')?.toLowerCase() ?? null,
        lastGeoVerifiedAt: doc.get('geoVerifiedAt') ?? null,
        reason: 'geo-expired',
        deletedAt: FieldValue.serverTimestamp(),
      };
      console.log('[purgeExpiredAccounts] deleted', JSON.stringify({ uid: entry.uid, username: entry.username }));
      await db.collection('accountPurgeLog').add(entry).catch((e) => {
        console.error('[purgeExpiredAccounts] audit write failed uid=', doc.id, e);
      });
    }
    console.log('[purgeExpiredAccounts] summary', JSON.stringify({
      cutoff: cutoff.toISOString(), candidates: expiredSnap.size, deleted, failed, skippedAdmins,
    }));
  }
);
