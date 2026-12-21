import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { auth, db, FieldValue, requireAuth, invalid } from './lib/context.js';
import { requireActive, isGeoExpired } from './lib/geoGate.js';
import { callable } from './lib/opts.js';
import { assertUnderLimit } from './lib/rateLimit.js';

function deny() {
  throw new HttpsError('permission-denied', '시간표를 열 수 없습니다.');
}

function minutes(value) {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value);
  if (!match || +match[2] >= 60) return NaN;
  return +match[1] * 60 + +match[2];
}

export function dailyBlocks(day, sections, periods, courses, customs, merge = true) {
  const rows = [];
  function add(d, startMin, endMin, subject, room) {
    if (Number(d) !== day) return;
    if (!Number.isInteger(startMin) || !Number.isInteger(endMin) ||
        startMin < 0 || endMin > 1440 || startMin >= endMin ||
        typeof subject !== 'string' || !subject.trim()) {
      throw new HttpsError('data-loss', '시간표 형식을 확인해 주세요.');
    }
    rows.push({ day, startMin, endMin, subject, room: typeof room === 'string' ? room : '' });
  }
  for (const section of sections) {
    for (const slot of section.sectionTimes ?? []) {
      add(slot.dayOfWeek, minutes(periods.get(+slot.startPeriod)?.startTime),
        minutes(periods.get(+slot.endPeriod)?.endTime),
        courses.get(section.courseCode) ?? section.courseCode, slot.room);
    }
  }
  for (const row of customs) add(row.day, row.startMin, row.endMin, row.title, row.room);
  if (!merge) return rows;
  const blocks = [];
  for (const row of rows.sort((a, b) => a.startMin - b.startMin)) {
    const last = blocks.at(-1);
    // Keep the same inter-period break as src/lib/nextClass.js.
    if (last && last.subject === row.subject && row.startMin - last.endMin <= 20) {
      last.endMin = Math.max(last.endMin, row.endMin);
      last.room ||= row.room;
    } else blocks.push(row);
  }
  return blocks;
}

export async function readToday(tx, store, uid, friend, admin, now, selectedDay, edit = null) {
  if (friend && edit) deny();
  const viewer = store.collection('users').doc(uid);
  const profile = await tx.get(viewer);
  if (!profile.exists) deny();
  const days = Number((await tx.get(store.doc('config/app'))).get('geoValidDays')) || 90;
  const expired = doc => isGeoExpired(doc.get('geoVerifiedAt')?.toMillis(), days, now);
  if (!(admin && profile.get('isAdmin') === true) && expired(profile)) {
    throw new HttpsError('failed-precondition', '자격 재확인이 필요합니다.');
  }
  let owner = viewer;
  if (friend) {
    const matches = await tx.get(store.collection('users').where('username', '==', friend).limit(2));
    const target = matches.docs[0];
    if (matches.size !== 1 || target.id === uid || target.get('ttPublic') !== true ||
        (target.get('isAdmin') !== true && expired(target)) ||
        !(await tx.get(viewer.collection('follows').doc(target.id))).exists) deny();
    owner = target.ref;
  }
  const kst = new Date(now + 9 * 3600000);
  const today = kst.getUTCDay() || 7;
  const day = selectedDay ?? today;
  const response = { scope: friend ? 'sharedPrimary' : 'owner', day,
    ...(!friend ? { sharing: profile.get('ttPublic') === true } : {}),
    ...(selectedDay != null ? { today } : {}),
    minute: kst.getUTCHours() * 60 + kst.getUTCMinutes(), blocks: [] };
  const current = await tx.get(store.collection('semesters').where('isCurrent', '==', true).limit(2));
  if (current.size !== 1) throw new HttpsError('unavailable', '현재 학기를 확인할 수 없습니다.');
  const { year, term } = current.docs[0].data();
  const tables = await tx.get(owner.collection('timetables').where('year', '==', year)
    .where('term', '==', term).where('isPrimary', '==', true).limit(2));
  if (edit && (tables.size !== 1 || tables.docs[0].id !== edit.table)) {
    throw new HttpsError('aborted', '확정 시간표가 바뀌었습니다.');
  }
  if (!tables.size && !friend) return response;
  if (tables.size !== 1) deny();
  const table = tables.docs[0].ref;
  const [entries, customs] = await Promise.all([
    tx.get(table.collection('entries')), tx.get(table.collection('customClasses')),
  ]);
  if (!friend) {
    const items = customs.docs.filter(c => Number(c.get('day')) === day).map(c => ({
      id: c.id, version: String(c.updateTime.seconds) + '.' + c.updateTime.nanoseconds,
      title: c.get('title'), room: c.get('room') || '', startMin: c.get('startMin'), endMin: c.get('endMin'),
    }));
    response.editor = { table: tables.docs[0].id, day, items };
    if (edit && edit.operation !== 'add' && !items.some(c => c.id === edit.id && c.version === edit.version)) {
      throw new HttpsError('aborted', '수업 정보가 변경되었습니다.');
    }
  }
  const sections = await Promise.all(entries.docs.map(d => tx.get(store.collection('sections').doc(d.id))));
  const active = sections.filter(s => s.exists && s.get('year') === year && s.get('term') === term).map(s => s.data());
  // The selected weekday is already present in the authorized section documents.
  // Resolve names and periods only for actual slots, in the same transaction.
  const scheduled = active.filter(s => (s.sectionTimes ?? []).some(slot => Number(slot.dayOfWeek) === day));
  const codes = [...new Set(scheduled.map(s => s.courseCode))];
  const [periods, courses] = await Promise.all([
    scheduled.length ? tx.get(store.collection('periods')) : { docs: [] },
    Promise.all(codes.map(code => tx.get(store.collection('courses').doc(code)))),
  ]);
  response.blocks = dailyBlocks(day, scheduled, new Map(periods.docs.map(p => [+p.id, p.data()])),
    new Map(courses.map(c => [c.id, c.get('name')])), customs.docs.filter(c => c.id !== edit?.id).map(c => c.data()), !edit);
  if (edit) {
    const collection = table.collection('customClasses');
    if (edit.operation === 'delete') tx.delete(collection.doc(edit.id));
    else {
      const { title, room, startMin, endMin } = edit;
      if (response.blocks.some(row => startMin < row.endMin && row.startMin < endMin)) {
        throw new HttpsError('already-exists', '다른 수업과 시간이 겹칩니다.');
      }
      const row = { title: title.trim(), room: room.trim() || null, day, startMin, endMin };
      if (edit.operation === 'add') tx.create(collection.doc(), { ...row, createdAt: FieldValue.serverTimestamp() });
      else tx.update(collection.doc(edit.id), row);
    }
    return { ok: true };
  }
  return response;
}

export async function verifySession(request, uid, identity) {
  const token = request.rawRequest.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  // Callable verifies the signature. Also check revocation and account disablement.
  const verified = token && await identity.verifyIdToken(token, true).catch(() => null);
  if (!verified || verified.uid !== uid) throw new HttpsError('unauthenticated', '다시 로그인해 주세요.');
  return verified;
}

export const mobileToday = onCall(callable(), async request => {
  const uid = requireAuth(request);
  const data = request.data ?? {};
  if (typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(k => !['friend', 'day'].includes(k)) ||
      ('day' in data && (!Number.isInteger(data.day) || data.day < 1 || data.day > 7)) ||
      ('friend' in data && !/^[a-zA-Z0-9_]{3,20}$/.test(typeof data.friend === 'string' ? data.friend : ''))) {
    invalid('조회 대상이 올바르지 않습니다.');
  }
  await requireActive(request);
  const verified = await verifySession(request, uid, auth);
  await assertUnderLimit(uid, 'mobileToday');
  return db.runTransaction(tx => readToday(tx, db, uid, data.friend, verified.admin === true, Date.now(), data.day),
    { readOnly: true });
});

export async function writeSharing(tx, store, uid, enabled, admin, now) {
  const ref = store.collection('users').doc(uid);
  const profile = await tx.get(ref);
  if (!profile.exists) deny();
  // Turning sharing off remains possible even when membership needs renewal.
  if (enabled && !(admin && profile.get('isAdmin') === true)) {
    const days = Number((await tx.get(store.doc('config/app'))).get('geoValidDays')) || 90;
    if (isGeoExpired(profile.get('geoVerifiedAt')?.toMillis(), days, now)) {
      throw new HttpsError('failed-precondition', '회원 자격을 재확인해 주세요.');
    }
  }
  tx.update(ref, { ttPublic: enabled });
  return { sharing: enabled };
}

export const setMobileSharing = onCall(callable(), async request => {
  const uid = requireAuth(request);
  const input = request.data;
  if (typeof input?.enabled !== 'boolean' || Object.keys(input).length !== 1) {
    invalid('공개 설정을 확인해 주세요.');
  }
  const verified = await verifySession(request, uid, auth);
  if (input.enabled) {
    await requireActive(request);
    await assertUnderLimit(uid, 'setMobileSharing');
  }
  return db.runTransaction(tx => writeSharing(tx, db, uid, input.enabled, verified.admin === true, Date.now()));
});

function validateEdit(input) {
  const { operation, table, day, id, version, title, room, startMin, endMin } = input;
  const allowed = ['table', 'day', 'operation'];
  if (!['add', 'update', 'delete'].includes(operation) || typeof table !== 'string' ||
      !table || !Number.isInteger(day) || day < 1 || day > 7) invalid('시간표와 요일을 확인해 주세요.');
  if (operation !== 'add') {
    allowed.push('id', 'version');
    if (typeof id !== 'string' || !id || id.includes('/') || typeof version !== 'string' || !version) {
      invalid('수업을 다시 선택해 주세요.');
    }
  }
  if (operation !== 'delete') {
    allowed.push('title', 'room', 'startMin', 'endMin');
    if (typeof title !== 'string' || !title.trim() || title.length > 60 ||
        typeof room !== 'string' || room.length > 60 || !Number.isInteger(startMin) ||
        !Number.isInteger(endMin) || startMin < 0 || endMin > 1440 || startMin >= endMin) {
      invalid('수업 이름과 시간을 확인해 주세요.');
    }
  }
  if (Object.keys(input).some(key => !allowed.includes(key))) invalid('잘못된 수정 요청입니다.');
}

export const editMobileClass = onCall(callable(), async request => {
  const uid = requireAuth(request);
  const input = request.data ?? {};
  validateEdit(input);
  await requireActive(request);
  const verified = await verifySession(request, uid, auth);
  await assertUnderLimit(uid, 'editMobileClass');
  // Read the current primary and its source rows in the same transaction as the write.
  return db.runTransaction(tx => readToday(tx, db, uid, null, verified.admin === true, Date.now(), input.day, input));
});
