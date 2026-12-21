import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteAccount, closeAccount } from '../src/auth.js';
import { issue, redeem, recentPassword, issueMobileRecovery, closeMobile, deleteMobileAccount } from '../src/mobileRecovery.js';

const now = Date.UTC(2026, 0, 1);
const denied = { code: 'permission-denied' };
function fixture() {
  const user = { uid: 'person', email: 'sample@anytime.app', tokensValidAfterTime: 'one' };
  const profile = { username: 'Sample', isAdmin: false };
  let saved;
  const calls = [];
  const secret = {};
  const ref = { collection: key => {
    assert.equal(key, '_private');
    return { doc: () => secret };
  } };
  let queue = Promise.resolve();
  const store = {
    collection: () => ({ doc: () => ref }),
    runTransaction: fn => {
      const result = queue.then(() => fn({
        get: target => target === secret ? { data: () => saved } :
          { exists: !!profile.username, get: key => profile[key] },
        set: (target, data) => { assert.equal(target, secret); saved = data; },
        delete: target => { assert.equal(target, secret); saved = undefined; },
      }));
      queue = result.catch(() => {});
      return result;
    },
  };
  const identity = {
    getUserByEmail: async email => email === user.email ? user : null,
    updateUser: async (uid, fields) => { assert.deepEqual(Object.keys(fields), ['password']); calls.push(uid); },
    revokeRefreshTokens: async uid => calls.push('revoke-' + uid),
  };
  return { user, profile, calls, identity, saved: () => saved, issue: () => issue(store, user, now),
    reset: (code, patch = {}, time = now) => redeem(store, identity,
      { username: 'Sample', password: 'synthetic-only', code, ...patch }, time) };
}

test('issuance requires a fresh password sign-in', async () => {
  await assert.rejects(issueMobileRecovery.run({}), { code: 'unauthenticated' });
  const claims = { auth_time: now / 1000, firebase: { sign_in_provider: 'password' } };
  recentPassword(claims, now);
  assert.throws(() => recentPassword(claims, now + 120001));
  assert.throws(() => recentPassword({ ...claims, firebase: {} }, now));
});

test('only the digest is stored, rotation invalidates old code and simultaneous use succeeds once', async () => {
  const f = fixture();
  const old = await f.issue();
  const { code } = await f.issue();
  assert.match(code, /^[A-F0-9]{32}$/);
  assert.ok(!JSON.stringify(f.saved()).includes(code));
  await assert.rejects(f.reset(old.code), denied);
  const result = await Promise.allSettled([f.reset(code.toLowerCase()), f.reset(code)]);
  assert.equal(result.filter(r => r.status === 'fulfilled').length, 1);
  assert.deepEqual(f.calls, ['person', 'revoke-person']);
  assert.equal(f.saved(), undefined);
});

test('unknown, deleted, disabled, privileged, MFA, revoked and expired accounts cannot reset', async () => {
  for (const change of [f => { delete f.profile.username; }, f => { f.user.disabled = true; },
    f => { f.profile.isAdmin = true; }, f => { f.user.customClaims = { admin: true }; },
    f => { f.user.multiFactor = { enrolledFactors: [{}] }; }, f => { f.user.tokensValidAfterTime = 'two'; }]) {
    const f = fixture();
    const { code } = await f.issue();
    change(f);
    await assert.rejects(f.reset(code), denied);
    assert.deepEqual(f.calls, []);
  }
  const f = fixture();
  const { code } = await f.issue();
  for (const patch of [{ username: 'nobody' }, { uid: 'person' }, { password: 'short' }]) {
    await assert.rejects(f.reset(code, patch), denied);
  }
  await assert.rejects(f.reset(code, {}, now + 90 * 86400000), denied);
  assert.deepEqual(f.calls, []);
});

test('an uncertain Auth write never makes a recovery code reusable', async () => {
  const f = fixture();
  const { code } = await f.issue();
  f.identity.updateUser = async () => { throw new Error('offline'); };
  await assert.rejects(f.reset(code), { code: 'unavailable' });
  await assert.rejects(f.reset(code), denied);
});

test('mobile deletion only removes the recently authenticated account', async () => {
  await assert.rejects(deleteMobileAccount.run({}), { code: 'unauthenticated' });
  const calls = [];
  const request = { rawRequest: { headers: { authorization: 'Bearer synthetic' } }, data: {} };
  const claims = { uid: 'self', auth_time: now / 1000, firebase: { sign_in_provider: 'password' } };
  const identity = { verifyIdToken: async (_, revoked) => { assert.equal(revoked, true); return claims; } };
  const remove = uid => calls.push(uid);
  await assert.rejects(closeMobile(request, 'other', identity, remove, now));
  await assert.rejects(closeMobile(request, 'self', identity, remove, now + 120001));
  await assert.rejects(closeMobile({ ...request, data: { uid: 'other' } }, 'self', identity, remove, now));
  assert.deepEqual(calls, []);
  await closeMobile(request, 'self', identity, remove, now);
  assert.deepEqual(calls, ['self']);
});

test('web and native deletion share the same revocation and fresh password gate', async () => {
  assert.equal(closeMobile, closeAccount);
  await assert.rejects(deleteAccount.run({}), { code: 'unauthenticated' });
  await assert.rejects(deleteAccount.run({ auth: { uid: 'sample' }, rawRequest: { headers: {} } }), { code: 'unauthenticated' });
});
