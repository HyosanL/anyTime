import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registration, claimChange, eligible, setNativePush } from '../src/nativePush.js';

const now = Date.UTC(2026, 1, 1);
const session = 'a'.repeat(32);
const device = 'synthetic'.repeat(6);
const claims = { auth_time: now / 1000, exp: now / 1000 + 90 };
const user = { tokensValidAfterTime: new Date(now - 1000).toUTCString() };
const row = registration({ device, session }, claims, now);

test('push registration is scoped to authenticated member and current session', async () => {
  await assert.rejects(setNativePush.run({ data: {} }), { code: 'unauthenticated' });
  assert.equal(row.expires, now + 90000);
  assert.equal(registration({ session }, claims, now), null);
  for (const data of [{ session, uid: 'other' }, { device }, { session, device: 'bad' }]) {
    assert.throws(() => registration(data, claims, now), { code: 'invalid-argument' });
  }
});

test('stale, disabled, revoked, pre-registration and burst events cannot notify', () => {
  assert.ok(eligible(row, user, now, now));
  assert.ok(!eligible(row, null, now, now));
  assert.ok(!eligible(row, { ...user, disabled: true }, now, now));
  assert.ok(!eligible(row, { tokensValidAfterTime: new Date(now + 1000).toUTCString() }, now, now));
  assert.ok(!eligible(row, user, now + 90000, now));
  assert.ok(!eligible(row, user, now, now - 1));
  assert.ok(!eligible({ ...row, lastSent: now }, user, now + 29000, now));
});

test('only current primary changes claim a generic data-only notification once', async () => {
  const rows = { push: { ...row }, 'users/self': {}, 'config/app': {},
    'users/self/timetables/id': { isPrimary: false, year: 2026, term: 1 } };
  const snap = data => ({ exists: !!data, data: () => data, get: key => data?.[key] });
  const tx = {
    get: ref => ref === 'terms' ? { size: 1, docs: [snap({ year: 2026, term: 1 })] } : snap(rows[ref]),
    update: (ref, patch) => Object.assign(rows[ref], patch),
  };
  const store = { doc: path => path, collection: () => ({ where: () => ({ limit: () => 'terms' }) }) };
  const send = () => claimChange(tx, store, 'push', 'self', 'id', user, now, now);
  assert.equal(await send(), null);
  rows['users/self/timetables/id'].isPrimary = true;
  rows['users/self'].geoVerifiedAt = { toMillis: () => now - 100 * 86400000 };
  assert.equal(await send(), null);
  rows['users/self'] = {};
  const message = await send();
  assert.equal(message.android.ttl, 90000);
  assert.equal(message.apns.payload.aps.contentAvailable, true);
  assert.deepEqual(Object.keys(message.data).sort(), ['kind', 'session', 'until']);
  assert.equal(message.notification, undefined);
  assert.equal(await send(), null);
});

test('fcm: endpoints go through FCM, dead tokens are dropped, post text is not sent', async () => {
  const { pushFanout } = await import('../src/lib/pushFanout.js');
  const { isPushEndpoint } = await import('../src/lib/pushEndpoint.js');
  const endpoint = 'fcm:' + 'a'.repeat(40);
  assert.ok(isPushEndpoint(endpoint));
  assert.ok(!isPushEndpoint('fcm:http://evil'));
  const sent = [];
  const dropped = [];
  const messaging = () => ({ sendEach: async list => {
    sent.push(...list);
    return { responses: [{ success: false, error: { code: 'messaging/registration-token-not-registered' } }] };
  } });
  const results = await pushFanout('', '', { kind: 'comment', post_id: 'p1', body: 'secret' },
    [{ endpoint, auth: '-', p256dh: '-' }],
    { sync: true, messaging, drop: async e => dropped.push(e), send: async () => assert.fail('web sender') });
  assert.equal(sent[0].data.path, '/board/post/p1');
  assert.ok(!JSON.stringify(sent[0]).includes('secret'));
  assert.deepEqual(dropped, [endpoint]);
  assert.equal(results[0].status, 410);
});
