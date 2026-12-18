import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readToday, mobileToday, verifySession, writeSharing, setMobileSharing } from '../src/mobileToday.js';

const monday = Date.UTC(2026, 0, 5, 0, 10);
function fixture() {
  const data = {
    'config/app': { geoValidDays: 30 },
    'users/self': { username: 'self' },
    'users/peer': { username: 'Peer', ttPublic: true },
    'users/self/follows/peer': {},
    'semesters/now': { isCurrent: true, year: 2026, term: 1 },
    'periods/1': { startTime: '09:00:00', endTime: '09:50' },
    'periods/2': { startTime: '10:00', endTime: '10:50' },
    'courses/sky': { name: '별빛 관찰' },
    'sections/a': { courseCode: 'sky', year: 2026, term: 1, sectionTimes: [
      { dayOfWeek: '1', startPeriod: '1', endPeriod: '1' },
      { dayOfWeek: 1, startPeriod: 2, endPeriod: 2, room: '달빛실' },
    ] },
  };
  for (const id of ['self', 'peer']) {
    const table = 'users/' + id + '/timetables/current';
    data[table] = { isPrimary: true, year: 2026, term: 1 };
    data[table + '/entries/a'] = {};
    data[table + '/customClasses/b'] = { title: id, day: 1, startMin: 660, endMin: 720, private: 'omit' };
  }
  function collection(path, filters = []) {
    return {
      path, filters,
      doc: id => doc(path + '/' + id),
      where: (key, op, value) => {
        assert.equal(op, '==');
        return collection(path, [...filters, entry => entry[key] === value]);
      },
      limit(n) { return { path, filters, n }; },
    };
  }
  function doc(path) {
    return { path, collection: key => collection(path + '/' + key) };
  }
  function snapshot(path) {
    return { id: path.split('/').pop(), ref: doc(path), exists: !!data[path],
      get: k => data[path]?.[k], data: () => data[path] };
  }
  const tx = { get: async ({ path, filters, n }) => {
    if (!filters) return snapshot(path);
    const docs = Object.keys(data).filter(p => p.slice(0, p.lastIndexOf('/')) === path &&
      filters.every(f => f(data[p]))).slice(0, n).map(snapshot);
    return { docs, size: docs.length };
  } };
  return { data, load: (friend, admin = false, now = monday, selectedDay) =>
    readToday(tx, { doc, collection }, 'self', friend, admin, now, selectedDay) };
}

test('anonymous and injected identities fail before database access', async () => {
  await assert.rejects(mobileToday.run({}), { code: 'unauthenticated' });
  for (const data of [{ day: 0 }, { day: 8 }, { day: '1' }, { day: 1.5 }, { day: null }, { uid: 'peer' }, { admin: true }, { friend: '../' }, { friend: ['Peer'] }]) {
    await assert.rejects(mobileToday.run({ auth: { uid: 'self' }, data }), { code: 'invalid-argument' });
  }
});

test('KST, current semester, primary, merged periods, no extra fields', async () => {
  const { data, load } = fixture();
  assert.deepEqual(await load(), { scope: 'owner', day: 1, sharing: false, minute: 550, blocks: [
    { day: 1, startMin: 540, endMin: 650, subject: '별빛 관찰', room: '달빛실' },
    { day: 1, startMin: 660, endMin: 720, subject: 'self', room: '' },
  ] });
  assert.deepEqual((await load(undefined, false, monday - 551 * 60000)).blocks, []);
  data['users/self/timetables/current'].year--;
  assert.deepEqual((await load()).blocks, []);
});

const expired = { toMillis: () => monday - 30 * 86400000 };
test('missing account and exact expiry deny, admin exemption requires both checks', async () => {
  const { data, load } = fixture();
  data['users/self'].geoVerifiedAt = expired;
  await assert.rejects(load(undefined, true), { code: 'failed-precondition' });
  data['users/self'].isAdmin = true;
  await assert.rejects(load(), { code: 'failed-precondition' });
  assert.equal((await load(undefined, true)).scope, 'owner');
  delete data['users/self'];
  await assert.rejects(load(undefined, true), { code: 'permission-denied' });
});

test('withdrawn sharing, follow, primary, eligibility or account cannot reuse a previous grant', async () => {
  for (const revoke of [
    d => { d['users/peer'].ttPublic = false; },
    d => { delete d['users/self/follows/peer']; },
    d => { d['users/peer/timetables/current'].isPrimary = false; },
    d => { d['users/peer'].geoVerifiedAt = expired; },
    d => { delete d['users/peer']; },
  ]) {
    const { data, load } = fixture();
    const plan = await load('Peer');
    assert.equal('sharing' in plan, false);
    assert.equal(plan.scope, 'sharedPrimary');
    assert.equal(plan.blocks[1].subject, 'peer');
    revoke(data);
    await assert.rejects(load('Peer'), { code: 'permission-denied' });
  }
});

test('mobile session requires an unrevoked token bound to the callable identity', async () => {
  const req = { rawRequest: { headers: { authorization: 'Bearer synthetic' } } };
  const valid = { verifyIdToken: async (value, checkRevoked) => {
    assert.equal(value, 'synthetic');
    assert.equal(checkRevoked, true);
    return { uid: 'self' };
  } };
  assert.equal((await verifySession(req, 'self', valid)).uid, 'self');
  const error = { code: 'unauthenticated' };
  await assert.rejects(verifySession(req, 'other', valid), error);
  await assert.rejects(verifySession({ rawRequest: { headers: {} } }, 'self', valid), error);
  for (const code of ['auth/id-token-revoked', 'auth/user-disabled', 'auth/user-not-found']) {
    const blocked = { verifyIdToken: async () => { throw new Error(code); } };
    await assert.rejects(verifySession(req, 'self', blocked), error);
  }
});

test('weekday picker never broadens access or returns a different day', async () => {
  const { load, data } = fixture();
  data['users/self/timetables/current/customClasses/c'] =
    { title: '화요일 실습', day: 2, startMin: 800, endMin: 860 };
  const tue = await load(undefined, false, monday, 2);
  assert.equal(tue.today, 1);
  assert.equal(tue.day, 2);
  assert.deepEqual(tue.blocks.map(r => r.subject), ['화요일 실습']);
  const shared = await load('Peer', false, monday, 2);
  assert.deepEqual(shared.blocks, []);
  data['users/peer'].ttPublic = false;
  await assert.rejects(load('Peer', false, monday, 2), { code: 'permission-denied' });
});

test('sharing accepts only a boolean for the authenticated owner', async () => {
  await assert.rejects(setMobileSharing.run({}), { code: 'unauthenticated' });
  for (const data of [{}, { enabled: 'true' }, { enabled: true, uid: 'other' }, { enabled: false, isAdmin: true }]) {
    await assert.rejects(setMobileSharing.run({ auth: { uid: 'self' }, data }), { code: 'invalid-argument' });
  }
});

test('only owner preference changes, and expired members can still stop sharing', async () => {
  const profile = { exists: true, get: k => k === 'geoVerifiedAt' ? expired : undefined };
  const store = {
    collection: key => ({ doc: id => key + '/' + id }),
    doc: key => key,
  };
  const writes = [];
  const tx = {
    get: async ref => ref === 'config/app' ? { get: () => 30 } : profile,
    update: (ref, patch) => writes.push([ref, patch]),
  };
  const change = enabled => writeSharing(tx, store, 'self', enabled, false, monday);
  await assert.rejects(change(true), { code: 'failed-precondition' });
  assert.deepEqual(await change(false), { sharing: false });
  profile.get = () => undefined;
  assert.deepEqual(await change(true), { sharing: true });
  profile.exists = false;
  await assert.rejects(change(false), { code: 'permission-denied' });
  assert.deepEqual(writes, [['users/self', { ttPublic: false }], ['users/self', { ttPublic: true }]]);
});
