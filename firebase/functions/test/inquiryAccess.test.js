// 문의 읽기·답변 권한 합성 시험. 처리기 원문에서 import 만 가짜 의존성으로 바꿔 실행한다(네트워크·실데이터 없음).
// ACCESS_ROOT 로 수정 전 복사본에도 같은 시험을 돌릴 수 있다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.ACCESS_ROOT ? resolve(process.env.ACCESS_ROOT) : fileURLToPath(new URL('../../..', import.meta.url));
const source = (file) => {
  const path = resolve(root, 'firebase/functions/src', file);
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
};
function load(file, deps, names) {
  const body = source(file).replace(/^import[\s\S]*?from\s+'[^']+';?\s*$/gm, '').replace(/^export\s+/gm, '');
  return new Function(...Object.keys(deps), `${body}\nreturn { ${names.join(', ')} };`)(...Object.values(deps));
}

class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const { actorHash } = load('lib/hash.js', { createHmac }, ['actorHash']);
const ownership = source('lib/ownership.js')
  ? load('lib/ownership.js', { createHash, actorHash }, ['correctionId', 'ownsCorrection', 'appReportKey', 'ownsAppReport'])
  : {};

function world() {
  const docs = new Map();
  const snap = (path) => ({
    exists: docs.has(path), id: path.split('/').pop(), data: () => docs.get(path),
    get: (key) => docs.get(path)?.[key],
  });
  const ref = (path) => ({
    path, id: path.split('/').pop(),
    get: async () => snap(path),
    set: async (value) => docs.set(path, value),
    update: async (value) => docs.set(path, { ...docs.get(path), ...value }),
    collection: (name) => collection(`${path}/${name}`),
  });
  let auto = 0;
  const collection = (name) => ({
    doc: (id = 'auto' + ++auto) => ref(`${name}/${id}`),
    add: async (value) => { const made = ref(`${name}/auto${++auto}`); await made.set(value); return made; },
  });
  const db = {
    collection, doc: ref, getAll: async (...refs) => refs.map((r) => snap(r.path)),
    runTransaction: async (fn) => fn({
      get: async (r) => snap(r.path), set: (r, v) => docs.set(r.path, v),
      update: (r, v) => docs.set(r.path, { ...docs.get(r.path), ...v }),
    }),
  };
  const passthrough = (options, handler) => handler ?? options;
  const FieldValue = { serverTimestamp: () => 0, arrayUnion: (...v) => v };
  const account = { getUser: async () => ({ disabled: false }) };
  const geo = load('lib/geoGate.js', { db, HttpsError, requireAuth: (r) => r.auth.uid, auth: { getUser: (uid) => account.getUser(uid) } },
    ['isGeoExpired', 'requireActive', ...(source('lib/geoGate.js').includes('requireLive') ? ['requireLive'] : [])]);
  const thread = load('lib/feedbackThread.js', { createHash, FieldValue }, ['appendMessage', 'toClientMessages', 'threadIdFor']);
  const common = {
    db, FieldValue, HttpsError, createHash, createHmac, onCall: passthrough, onSchedule: passthrough,
    invalid: (m) => { throw new HttpsError('invalid-argument', m); }, requireActive: geo.requireActive, requireLive: geo.requireLive,
    callable: () => ({}), actorHashSalt: { value: () => 'salt' }, pushFanoutUrl: { value: () => '' }, pushFanoutSecret: { value: () => '' },
    pushFanout: async () => {}, adminPush: async () => {}, assertUnderLimit: async () => {},
    isPushEndpoint: () => false, subscriptionId: (v) => v, archiveAvailable: () => true, MSG_MAX_LEN: 1000, ...thread, ...ownership,
  };
  const reply = load('feedbackThreads.js', common, ['replyFeedbackThread']).replyFeedbackThread;
  const mine = load('feedback.js', common, ['getMyFeedback']).getMyFeedback;
  const reports = load('appReport.js', common, ['submitAppReport', 'getMyAppReports']);
  const { checkAccount } = source('accountCheck.js') ? load('accountCheck.js', common, ['checkAccount']) : {};
  return { docs, account, reply, mine, checkAccount, ...reports };
}

const call = (uid, data) => ({ auth: { uid, token: { auth_time: 1000 } }, data });
const SECRET = 'a'.repeat(64);
const WRONG = 'b'.repeat(64);
const fields = { target: 'section_time', professorCode: null, courseCode: 'DEMO101', year: 2026, term: 2, sectionNo: 1, field: 'room', suggested: 'R1' };
const outcome = async (promise) => { try { return (await promise).status; } catch (e) { return e.code; } };
// submitCorrection 이 만드는 것과 같은 ID (수정 전 코드와 같은 식).
const correctionDocId = (uid) => actorHash('salt', uid, 'correction', createHash('sha256').update(JSON.stringify(Object.values(fields))).digest('hex'));

async function seeded() {
  const w = world();
  for (const uid of ['owner', 'stranger']) w.docs.set('users/' + uid, {});
  const cid = correctionDocId('owner');
  w.docs.set('corrections/' + cid, { ...fields, label: 'demo', threadId: 't1' });
  const { id } = await w.submitAppReport(call('owner', { text: 'synthetic report', secret: SECRET }));
  w.docs.set('appReports/' + id, { ...w.docs.get('appReports/' + id), threadId: 't2' });
  for (const t of ['t1', 't2']) w.docs.set('feedbackThreads/' + t, { messages: [{ seq: 1, from: 'admin', text: 'private question' }] });
  return { w, cid, id };
}

test('본인은 수정 제안과 앱 문제를 읽고 답한다', async () => {
  const { w, cid, id } = await seeded();
  assert.equal(w.docs.get('appReports/' + id).ownerKey, createHash('sha256').update(SECRET).digest('hex')); // 회원 ID 가 들어가지 않는다
  const seen = await w.mine(call('owner', { correctionIds: [cid], appReportIds: [id], appSecrets: { [id]: SECRET } }));
  assert.equal(seen.corrections[0].thread.messages[0].text, 'private question');
  assert.equal(seen.appReports[0].thread.messages[0].text, 'private question');
  assert.equal(await outcome(w.reply(call('owner', { channel: 'correction', correctionId: cid, text: 'a' }))), 'OK');
  assert.equal(await outcome(w.reply(call('owner', { channel: 'app_report', appReportId: id, secret: SECRET, text: 'a' }))), 'OK');
});

test('ID 를 아는 제3자는 읽지도 답하지도 못한다', async () => {
  const { w, cid, id } = await seeded();
  const seen = await w.mine(call('stranger', { correctionIds: [cid], appReportIds: [id] }));
  assert.equal(seen.corrections[0].thread ?? null, null);
  assert.equal(seen.appReports[0].thread ?? null, null);
  assert.equal(seen.appReports[0].text, '');
  assert.equal(JSON.stringify(seen).includes('private question'), false);
  for (const secrets of [undefined, { [id]: WRONG }]) {
    assert.equal((await w.getMyAppReports(call('stranger', { ids: [id], secrets }))).items[0].text, '');
  }
  assert.equal(await outcome(w.reply(call('stranger', { channel: 'app_report', appReportId: id, secret: WRONG, text: 'x' }))), 'permission-denied');
  assert.equal(await outcome(w.reply(call('stranger', { channel: 'correction', correctionId: cid, text: 'x' }))), 'permission-denied');
  assert.equal(await outcome(w.reply(call('stranger', { channel: 'app_report', appReportId: id, text: 'x' }))), 'permission-denied');
  assert.equal(w.docs.get('feedbackThreads/t1').messages.length, 1);
  assert.equal(w.docs.get('feedbackThreads/t2').messages.length, 1);
});

test('탈퇴·무프로필·위치 만료 계정은 읽기와 답변이 거부된다', async () => {
  const { w, cid, id } = await seeded();
  w.docs.delete('users/owner');
  w.docs.set('users/stranger', { geoVerifiedAt: { toMillis: () => 1 } });
  for (const uid of ['owner', 'nobody', 'stranger']) {
    assert.notEqual(await outcome(w.mine(call(uid, { correctionIds: [cid], appReportIds: [id] }))), 'OK', uid);
    assert.notEqual(await outcome(w.reply(call(uid, { channel: 'app_report', appReportId: id, text: 'x' }))), 'OK', uid);
  }
});

test('소유 증거가 없는 기존 문의는 원래 제출자여도 읽기·답변을 거부하고 자료는 그대로 둔다', async () => {
  const { w } = await seeded();
  w.docs.set('appReports/legacyReport', { threadId: 't2', text: 'private old text', reply: 'private old reply' });
  w.docs.set('corrections/legacyCorrection', { ...fields, label: 'private label', threadId: 't1', reply: 'private old reply' });
  const before = JSON.stringify([...w.docs]);
  for (const uid of ['owner', 'stranger']) {
    const seen = await w.mine(call(uid, { correctionIds: ['legacyCorrection'], appReportIds: ['legacyReport'] }));
    assert.equal(JSON.stringify(seen).includes('private'), false, uid);
    assert.deepEqual([seen.appReports[0].locked, seen.corrections[0].locked], [true, true]);
    assert.equal(JSON.stringify(await w.getMyAppReports(call(uid, { ids: ['legacyReport'] }))).includes('private'), false, uid);
    assert.equal(await outcome(w.reply(call(uid, { channel: 'app_report', appReportId: 'legacyReport', text: 'a' }))), 'permission-denied');
    assert.equal(await outcome(w.reply(call(uid, { channel: 'correction', correctionId: 'legacyCorrection', text: 'a' }))), 'permission-denied');
  }
  assert.equal(JSON.stringify([...w.docs]), before);
});

test('정지·토큰 철회·계정 조회 실패는 유효한 문서가 있어도 읽기·답변 0건', async () => {
  const { w, cid, id } = await seeded();
  const states = {
    disabled: async () => ({ disabled: true }),
    revoked: async () => ({ disabled: false, tokensValidAfterTime: new Date(2000 * 1000).toUTCString() }),
    lookupFailed: async () => { throw new Error('unavailable'); },
  };
  for (const [name, getUser] of Object.entries(states)) {
    w.account.getUser = getUser;
    const before = JSON.stringify([...w.docs]);
    for (const token of [{}, { admin: true }]) {
      const as = (data) => ({ auth: { uid: 'owner', token: { auth_time: 1000, ...token } }, data });
      for (const run of [w.mine(as({ correctionIds: [cid], appReportIds: [id], appSecrets: { [id]: SECRET } })), w.getMyAppReports(as({ ids: [id], secrets: { [id]: SECRET } })),
        w.reply(as({ channel: 'app_report', appReportId: id, secret: SECRET, text: 'x' }))]) {
        assert.equal(await outcome(run), 'permission-denied', name);
      }
    }
    assert.equal(JSON.stringify([...w.docs]), before, name);
  }
});

test('checkAccount 는 살아 있는 계정에만 OK', async () => {
  const w = world();
  w.docs.set('users/owner', {});
  assert.equal(await outcome(w.checkAccount(call('owner', {}))), 'OK');
  w.account.getUser = async () => ({ disabled: true });
  assert.equal(await outcome(w.checkAccount(call('owner', {}))), 'permission-denied');
});
