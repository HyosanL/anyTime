import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { auth, db, requireAuth } from './lib/context.js';
import { callable } from './lib/opts.js';
import { requireActive } from './lib/geoGate.js';
import { assertUnderLimit } from './lib/rateLimit.js';
import { deleteUserFully } from './auth.js';
import { verifySession } from './mobileToday.js';

const digest = text => createHash('sha256').update(text).digest();
const lifetime = 90 * 86400000;
function reject() {
  throw new HttpsError('permission-denied', '아이디와 복구 코드를 확인해 주세요.');
}

export function recentPassword(claims, now) {
  const age = now - claims.auth_time * 1000;
  if (claims.firebase?.sign_in_provider !== 'password' || !Number.isFinite(age) || age < -30000 || age > 120000) {
    throw new HttpsError('unauthenticated', '비밀번호를 다시 확인해 주세요.');
  }
}

function eligible(user, profile) {
  return user && !user.disabled && user.customClaims?.admin !== true &&
    !user.multiFactor?.enrolledFactors?.length && profile.exists && profile.get('isAdmin') !== true &&
    user.tokensValidAfterTime && user.email === String(profile.get('username')).toLowerCase() + '@anytime.app';
}

export async function issue(store, user, now) {
  const profile = store.collection('users').doc(user.uid);
  const code = randomBytes(16).toString('hex').toUpperCase();
  await store.runTransaction(async tx => {
    if (!eligible(user, await tx.get(profile))) reject();
    tx.set(profile.collection('_private').doc('recovery'), {
      hash: digest(code).toString('hex'), expires: now + lifetime, validAfter: user.tokensValidAfterTime,
    });
  });
  return { code };
}

export const issueMobileRecovery = onCall(callable(), async request => {
  const uid = requireAuth(request);
  const claims = await verifySession(request, uid, auth);
  recentPassword(claims, Date.now());
  await requireActive(request);
  await assertUnderLimit(uid, 'issueMobileRecovery');
  return issue(db, await auth.getUser(uid), Date.now());
});

export async function redeem(store, identity, input, now) {
  const name = typeof input?.username === 'string' ? input.username.trim().toLowerCase() : '';
  const code = typeof input?.code === 'string' ? input.code.replace(/[ -]/g, '').toUpperCase() : '';
  const password = input?.password;
  if (!/^[a-z0-9_]{3,20}$/.test(name) || !/^[A-F0-9]{32}$/.test(code) ||
      typeof password !== 'string' || password.length < 8 || password.length > 128 ||
      Object.keys(input).length !== 3) reject();
  const user = await identity.getUserByEmail(name + '@anytime.app').catch(() => null);
  // Keep the same document read pattern for unknown and registered usernames.
  const ref = store.collection('users').doc(user?.uid ?? 'missing_' + digest(name).toString('hex'));
  const secret = ref.collection('_private').doc('recovery');
  await store.runTransaction(async tx => {
    const [profile, record] = await Promise.all([tx.get(ref), tx.get(secret)]);
    const saved = record.data();
    const expected = Buffer.from(saved?.hash ?? '', 'hex');
    const actual = digest(code);
    if (!eligible(user, profile) || !Number.isFinite(saved?.expires) || saved.expires <= now ||
        user.tokensValidAfterTime !== saved.validAfter || expected.length !== actual.length ||
        !timingSafeEqual(expected, actual)) reject();
    // Burn the code before the Auth write. A failed write must never make a used code valid again.
    tx.delete(secret);
  });
  try {
    await identity.updateUser(user.uid, { password });
    await identity.revokeRefreshTokens(user.uid);
  } catch {
    throw new HttpsError('unavailable', '변경 결과를 확인할 수 없습니다. 다시 로그인하거나 지원을 요청해 주세요.');
  }
  return { status: 'OK' };
}

// Signed-out recovery requires the pre-issued secret. It grants no session or membership.
export const recoverMobileAccount = onCall(callable(), async request => {
  const ip = request.rawRequest?.ip || 'unknown';
  await assertUnderLimit('ip_' + digest(ip).toString('hex'), 'recoverMobileAccount');
  return redeem(db, auth, request.data, Date.now());
});

export async function closeMobile(request, uid, identity, remove, now) {
  if (request.data && Object.keys(request.data).length) reject();
  const claims = await verifySession(request, uid, identity);
  recentPassword(claims, now);
  await remove(uid);
  return { status: 'OK' };
}

export const deleteMobileAccount = onCall(callable(), async request => {
  const uid = requireAuth(request);
  // Expired membership must not prevent a member from leaving.
  return closeMobile(request, uid, auth, deleteUserFully, Date.now());
});
