import { library, mobileLibrary, validateLibrary } from '../src/mobileLibrary.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readToday, mobileToday, verifySession, writeSharing, setMobileSharing, editMobileClass } from '../src/mobileToday.js';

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
      doc: (id = 'new') => doc(path + '/' + id),
      where: (key, op, value) => {
        assert.equal(op, '==');
        return collection(path, [...filters, entry => entry[key] === value]);
      },
      orderBy(field, direction) {
        if (field === 'name') return {
          startAt: prefix => ({ endAt: end => collection(path, [...filters, row => row.name >= prefix && row.name <= end]) }),
        };
        assert.equal(direction, 'desc');
        assert.ok(['lastActivityAt', 'createdAt'].includes(field));
        return this;
      },
      limit(n) { return { path, filters, n }; },
    };
  }
  function doc(path) {
    return { path, collection: key => collection(path + '/' + key) };
  }
  function snapshot(path) {
    return { id: path.split('/').pop(), ref: doc(path), updateTime: { seconds: 42, nanoseconds: 3 }, exists: !!data[path],
      get: k => data[path]?.[k], data: () => data[path] };
  }
  const reads = [];
  const tx = { get: async ({ path, filters, n }) => {
    reads.push(path);
    if (!filters) return snapshot(path);
    const docs = Object.keys(data).filter(p => p.slice(0, p.lastIndexOf('/')) === path &&
      filters.every(f => f(data[p]))).slice(0, n).map(snapshot);
    return { docs, size: docs.length };
  } };
  tx.set = (ref, row) => { data[ref.path] = row; };
  tx.update = (ref, row) => { Object.assign(data[ref.path], row); };
  tx.create = (ref, row) => { data[ref.path] = row; };
  tx.delete = ref => { delete data[ref.path]; };
  return { data, reads, browse: input => {
    validateLibrary(input);
    return library(tx, { doc, collection }, 'self', false, input, monday);
  }, edit: input => readToday(tx, { doc, collection }, 'self', null, false, monday, input.day, input),
    load: (friend, admin = false, now = monday, selectedDay) =>
    readToday(tx, { doc, collection }, 'self', friend, admin, now, selectedDay) };
}

test('selected day skips unrelated course documents, never skips access checks', async () => {
  const { data, reads, load } = fixture();
  data['users/self/timetables/current/entries/c'] = {};
  data['sections/c'] = { courseCode: 'light', year: 2026, term: 1,
    sectionTimes: [{ dayOfWeek: 2, startPeriod: 1, endPeriod: 2 }] };
  data['courses/light'] = { name: 'Light' };
  await load();
  assert.deepEqual(reads.filter(p => p.startsWith('courses/')), ['courses/sky']);
  reads.length = 0;
  assert.equal((await load(null, false, monday, 2)).blocks[0].subject, 'Light');
  assert.deepEqual(reads.filter(p => p.startsWith('courses/')), ['courses/light']);
  reads.length = 0;
  assert.deepEqual((await load(null, false, monday, 7)).blocks, []);
  assert.ok(!reads.some(p => p.startsWith('courses/') || p === 'periods'));
  assert.ok(reads.includes('users/self') && reads.includes('config/app'));
  data['users/peer'].ttPublic = false;
  await assert.rejects(load('Peer', false, monday, 7), { code: 'permission-denied' });
});

test('anonymous and injected identities fail before database access', async () => {
  await assert.rejects(mobileToday.run({}), { code: 'unauthenticated' });
  for (const data of [{ day: 0 }, { day: 8 }, { day: '1' }, { day: 1.5 }, { day: null }, { uid: 'peer' }, { admin: true }, { friend: '../' }, { friend: ['Peer'] }]) {
    await assert.rejects(mobileToday.run({ auth: { uid: 'self' }, data }), { code: 'invalid-argument' });
  }
});

test('KST, current semester, primary, merged periods, no extra fields', async () => {
  const { data, load } = fixture();
  assert.deepEqual(await load(), { scope: 'owner', day: 1, sharing: false,
    editor: { table: 'current', day: 1, items: [
      { id: 'b', version: '42.3', title: 'self', room: '', startMin: 660, endMin: 720 },
    ] }, minute: 550, blocks: [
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
    assert.equal('editor' in plan, false);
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

const draft = { operation: 'add', table: 'current', day: 1, title: ' 실습 ', room: '', startMin: 720, endMin: 780 };
test('new, updated and removed class is confined to the current owner', async () => {
  const { edit, load } = fixture();
  await edit(draft);
  assert.equal((await load()).blocks.at(-1).subject, '실습');
  const target = { table: 'current', day: 1, id: 'new', version: '42.3' };
  await edit({ ...draft, ...target, operation: 'update', title: '독서' });
  assert.equal((await load()).blocks.at(-1).subject, '독서');
  assert.equal((await load('Peer')).blocks.length, 2);
  await edit({ ...target, operation: 'delete' });
  assert.equal((await load()).blocks.length, 2);
  await assert.rejects(edit({ ...target, operation: 'delete' }), { code: 'aborted' });
});

test('overlap, stale editor, changed primary, wrong day and expired membership block writes', async () => {
  const { edit, data } = fixture();
  for (const startMin of [540, 659, 700]) {
    await assert.rejects(edit({ ...draft, startMin }), { code: 'already-exists' });
  }
  const remove = { operation: 'delete', table: 'current', id: 'b', day: 1, version: '42.3' };
  for (const patch of [{ table: 'other' }, { version: 'old' }, { day: 2 }]) {
    await assert.rejects(edit({ ...remove, ...patch }), { code: 'aborted' });
  }
  data['users/self'].geoVerifiedAt = expired;
  await assert.rejects(edit(draft), { code: 'failed-precondition' });
  assert.ok(data['users/self/timetables/current/customClasses/b']);
});

test('class mutations reject extra targets, forged ids and invalid intervals before database access', async () => {
  await assert.rejects(editMobileClass.run({}), { code: 'unauthenticated' });
  for (const patch of [{ friend: 'Peer' }, { uid: 'other' }, { id: 'x' }, { operation: 'delete' },
    { operation: 'update', id: '../x', version: '42.3' }, { startMin: -1 }, { endMin: 1441 },
    { endMin: 720 }, { title: ' ' }, { title: 'x'.repeat(61) }, { day: '1' }]) {
    await assert.rejects(editMobileClass.run({ auth: { uid: 'self' }, data: { ...draft, ...patch } }),
      { code: 'invalid-argument' });
  }
});

test('library rejects impersonation, invalid paths and extra fields', async () => {
  await assert.rejects(mobileLibrary.run({}), { code: 'unauthenticated' });
  for (const data of [null, {}, { action: 'tables', uid: 'peer' }, { action: 'thread', id: '../a' },
    { action: 'create', semester: '2026_1', name: ' ' }, { action: 'select', id: 'a', semester: 1 }]) {
    await assert.rejects(mobileLibrary.run({ auth: { uid: 'self' }, data }), { code: 'invalid-argument' });
  }
});

test('new member can create one primary then switch only among own current tables', async () => {
  const { data, browse } = fixture();
  const base = 'users/self/timetables/';
  data[base + 'current'].year--;
  const { semester, items } = await browse({ action: 'tables' });
  assert.deepEqual(items, []);
  const create = { action: 'create', semester, name: '월요일' };
  await browse(create);
  assert.equal(data[base + 'new'].isPrimary, true);
  await assert.rejects(browse(create), { code: 'already-exists' });
  const select = { action: 'select', semester, id: 'current' };
  await assert.rejects(browse(select), { code: 'aborted' });
  data[base + 'current'].year++;
  await browse(select);
  assert.equal(data[base + 'new'].isPrimary, false);
  assert.equal(data[base + 'current'].isPrimary, true);
  assert.equal(data['users/peer/timetables/current'].isPrimary, true);
  for (const id of ['a', 'b', 'c']) data[base + id] = { year: 2026, term: 1 };
  await assert.rejects(browse({ ...create, name: '초과' }), { code: 'already-exists' });
  data['semesters/now'].term++;
  await assert.rejects(browse(select), { code: 'aborted' });
});

test('community gate applies to every level and restricts output to public text', async () => {
  const { data, browse, reads } = fixture();
  const boards = { action: 'boards' };
  const posts = { action: 'posts', id: 'b' };
  const thread = { action: 'thread', id: 'p' };
  data['boards/b'] = { name: '실습' };
  data['boardPosts/p'] = { boardId: 'b', title: '공지', content: '합성 본문', images: [{ objectKey: 'omit' }] };
  data['boardPosts/p/comments/c'] = { content: '의견', internal: 'omit' };
  for (const query of [boards, posts, thread]) await assert.rejects(browse(query), { code: 'permission-denied' });
  data['users/self'].communityEnabled = true;
  reads.length = 0;
  assert.equal((await browse(boards)).items[0].title, '실습');
  assert.ok(!reads.some(path => path.endsWith('/hiddenPosts')));
  assert.equal((await browse(posts)).items[0].title, '공지');
  assert.deepEqual((await browse(thread)).items, [
    { id: 'p', title: '공지', detail: '합성 본문', attachments: 1 },
    { id: 'c', title: '댓글', detail: '의견' },
  ]);
  data['config/app'].boardOpen = false;
  for (const query of [boards, posts, thread]) await assert.rejects(browse(query), { code: 'permission-denied' });
  data['users/self'].geoVerifiedAt = expired;
  await assert.rejects(browse(boards), { code: 'failed-precondition' });
  await assert.rejects(browse({ action: 'tables' }), { code: 'failed-precondition' });
});

test('search and section registration enforce semester, ownership, collisions, holding date and removal', async () => {
  const { data, browse } = fixture();
  const id = 'sky_2026_1_1';
  const ref = 'users/self/timetables/current/entries/' + id;
  const section = data['sections/' + id] = { ...data['sections/a'], sectionNo: 1 };
  delete data['sections/a'];
  delete data['users/self/timetables/current/entries/a'];
  assert.equal((await browse({ action: 'search', name: '별빛' })).items[0].id, 'sky');
  assert.deepEqual((await browse({ action: 'search', name: '바다' })).items, []);
  const list = () => browse({ action: 'sections', id: 'sky' });
  assert.equal((await list()).items[0].selected, false);
  const input = { action: 'enroll', id, table: 'current' };
  await assert.rejects(browse({ ...input, table: 'other' }), { code: 'aborted' });
  await browse(input);
  assert.ok(data[ref].createdAt);
  assert.equal((await list()).items[0].selected, true);
  await assert.rejects(browse(input), { code: 'already-exists' });
  data['sections/sky_2026_1_2'] = { ...section, sectionNo: 2 };
  await assert.rejects(browse({ ...input, id: 'sky_2026_1_2' }), { code: 'already-exists' });
  await browse({ ...input, action: 'drop' });
  assert.equal(data[ref], undefined);
  data['users/self/timetables/current/customClasses/b'].startMin = 645;
  await assert.rejects(browse(input), { code: 'already-exists' });
  section.term++;
  await assert.rejects(browse(input), { code: 'aborted' });
});

test('reviews only expose public comments, mobile filter masks contact patterns', async () => {
  const { data, browse } = fixture();
  data['reviews/r'] = { courseCode: 'sky', overall: 4, courseComment: 'sample@example.invalid', reportCount: 4 };
  assert.deepEqual((await browse({ action: 'reviews', id: 'sky' })).items,
    [{ id: 'r', title: '종합 4 / 5', detail: '[연락처 숨김]' }]);
});

test('hidden posts stay out of list and detail until restored, no author tracking', async () => {
  const { data, browse } = fixture();
  data['users/self'].communityEnabled = true;
  data['boards/b'] = { name: '실습' };
  data['boardPosts/p'] = { boardId: 'b', content: '내용' };
  const list = () => browse({ action: 'posts', id: 'b' });
  await browse({ action: 'hide', id: 'p' });
  assert.equal((await list()).items.length, 0);
  await assert.rejects(browse({ action: 'thread', id: 'p' }), { code: 'permission-denied' });
  assert.equal(data['users/peer/_private/hiddenPosts'], undefined);
  await browse({ action: 'unhide' });
  assert.equal((await list()).items.length, 1);
});

test('attachment uses authorized post index only, never an arbitrary key or hidden post', async () => {
  const { data, browse } = fixture();
  const request = { action: 'image', id: 'p', index: 0 };
  data['boards/b'] = { name: '실습' };
  data['boardPosts/p'] = { boardId: 'b', images: [{ objectKey: 'synthetic' }] };
  await assert.rejects(browse(request), { code: 'permission-denied' });
  data['users/self'].communityEnabled = true;
  assert.throws(() => validateLibrary({ ...request, key: 'other' }), { code: 'invalid-argument' });
  assert.throws(() => validateLibrary({ ...request, index: -1 }), { code: 'invalid-argument' });
  assert.throws(() => validateLibrary({ ...request, etag: '*' }), { code: 'invalid-argument' });
  request.etag = 'a'.repeat(32);
  assert.equal((await browse(request)).objectKey, 'synthetic');
  await browse({ action: 'hide', id: 'p' });
  await assert.rejects(browse(request), { code: 'permission-denied' });
});

test('proxy rejects unconfigured hosts, redirects, invalid formats and oversized streams without network', async () => {
  const { readImage } = await import('../src/mobileImage.js');
  const key = 'board/' + 'a'.repeat(36) + '.png';
  let sent = 0;
  const run = (origin, type, bytes, status = 200) => readImage(key, 'Bearer synthetic', origin, async (url, options) => {
    sent++;
    assert.equal(url.pathname, '/api/board-image');
    assert.equal(url.searchParams.get('post'), 'p');
    assert.equal(options.redirect, 'error');
    return new Response(bytes, { status, headers: { 'content-type': type } });
  }, undefined, 'p');
  for (const url of [undefined, 'https://invalid.test', 'https://mock.pages.dev/other']) {
    await assert.rejects(run(url), { code: 'unavailable' });
  }
  assert.equal(sent, 0);
  const mock = 'https://synthetic-test.pages.dev';
  const header = Buffer.from('89504e470d0a1a0a', 'hex');
  await assert.rejects(run(mock, 'image/png', header, 302), { code: 'unavailable' });
  await assert.rejects(run(mock, 'image/svg+xml', header), { code: 'unavailable' });
  await assert.rejects(run(mock, 'image/png', 'not an image'), { code: 'unavailable' });
  await assert.rejects(run(mock, 'image/png', Buffer.concat([header, Buffer.alloc(2097152)])), { code: 'unavailable' });
  assert.deepEqual(await run(mock, 'image/png', header), { image: header.toString('base64') });
});
