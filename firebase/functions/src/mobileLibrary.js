import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { auth, db, FieldValue, requireAuth, invalid } from './lib/context.js';
import { requireActive, isGeoExpired } from './lib/geoGate.js';
import { callable } from './lib/opts.js';
import { assertUnderLimit } from './lib/rateLimit.js';
import { verifySession } from './mobileToday.js';

import { readImage, validTag } from './mobileImage.js';
import { courses, publicText } from './mobileCourses.js';

const fields = new Map([
  ['tables', []], ['create', ['name', 'semester']], ['select', ['id', 'semester']],
  ['search', ['name']], ['sections', ['id']], ['reviews', ['id']],
  ['enroll', ['id', 'table']], ['drop', ['id', 'table']], ['hide', ['id']], ['unhide', []],
  ['image', ['id', 'index']], ['boards', []], ['posts', ['id']], ['thread', ['id']],
]);
const validId = value => typeof value === 'string' && /^[\p{L}\p{N}_.()-]{1,128}$/u.test(value) && value !== '.' && value !== '..';

export function validateLibrary(data) {
  const keys = data?.action === 'image' && validTag(data.etag) ? ['id', 'index', 'etag'] : fields.get(data?.action);
  if (!keys || Object.keys(data).length !== keys.length + 1 ||
      keys.some(k => k === 'index' ? !Number.isInteger(data.index) || data.index < 0 || data.index >= 10
        : k === 'name' ? typeof data.name !== 'string' || !data.name.trim() || data.name.length > 20
        : !validId(data[k]))) invalid('요청을 확인해 주세요.');
}

function deny() { throw new HttpsError('permission-denied', '접근할 수 없습니다.'); }
function stale() { throw new HttpsError('aborted', '학기나 시간표가 변경되었습니다.'); }

export async function library(tx, store, uid, admin, data, now) {
  const user = store.collection('users').doc(uid);
  const [profile, config] = await Promise.all([tx.get(user), tx.get(store.doc('config/app'))]);
  if (!profile.exists) deny();
  if (!(admin && profile.get('isAdmin') === true) &&
      isGeoExpired(profile.get('geoVerifiedAt')?.toMillis(), Number(config.get('geoValidDays')) || 90, now)) {
    throw new HttpsError('failed-precondition', '자격 재확인이 필요합니다.');
  }
  const { action, id } = data;
  if (['tables', 'create', 'select'].includes(action)) {
    const current = await tx.get(store.collection('semesters').where('isCurrent', '==', true).limit(2));
    if (current.size !== 1) stale();
    const { year, term } = current.docs[0].data();
    if (![year, term].every(Number.isInteger)) stale();
    const semester = year + '_' + term;
    const tables = user.collection('timetables');
    const rows = await tx.get(tables.where('year', '==', year).where('term', '==', term).limit(6));
    if (action === 'tables') {
      return { semester, items: rows.docs.map(d => ({ id: d.id, title: d.get('name') || '시간표',
        selected: d.get('isPrimary') === true })) };
    }
    if (data.semester !== semester) stale();
    if (action === 'create') {
      const name = data.name.trim();
      if (rows.size >= 5 || rows.docs.some(d => d.get('name') === name)) {
        throw new HttpsError('already-exists', '이름 또는 시간표 개수를 확인해 주세요.');
      }
      tx.create(tables.doc(), { name, year, term, isPrimary: rows.size === 0, createdAt: FieldValue.serverTimestamp() });
    } else {
      if (rows.size > 5 || !rows.docs.some(d => d.id === id)) stale();
      for (const d of rows.docs) {
        if (d.get('isPrimary') !== (d.id === id)) tx.update(d.ref, { isPrimary: d.id === id });
      }
    }
    return { ok: true };
  }
  if (['search', 'sections', 'reviews', 'enroll', 'drop'].includes(action)) return courses(tx, store, user, data);
  if (profile.get('communityEnabled') !== true ||
      (config.get('boardOpen') ?? config.get('boardEnabled')) === false) deny();
  const boards = store.collection('boards');
  if (action === 'boards') {
    const rows = await tx.get(boards.orderBy('lastActivityAt', 'desc').limit(40));
    return { items: rows.docs.map(d => ({ id: d.id, title: publicText(d.get('name')) })) };
  }
  const preferences = user.collection('_private').doc('hiddenPosts');
  if (action === 'unhide') {
    tx.delete(preferences);
    return { ok: true };
  }
  const hidden = new Set((await tx.get(preferences)).get('ids') || []);
  if (action === 'hide') {
    if (!(await tx.get(store.collection('boardPosts').doc(id))).exists) deny();
    hidden.add(id);
    tx.set(preferences, { ids: [...hidden].slice(-500) });
    return { ok: true };
  }
  const posts = store.collection('boardPosts');
  if (action === 'posts') {
    if (!(await tx.get(boards.doc(id))).exists) deny();
    const rows = await tx.get(posts.where('boardId', '==', id).orderBy('createdAt', 'desc').limit(30));
    return { items: rows.docs.filter(d => !hidden.has(d.id)).map(d => ({ id: d.id, title: publicText(d.get('title') || d.get('content') || '게시글').slice(0, 100),
      detail: '댓글 ' + (d.get('commentCount') || 0) })) };
  }
  if (!['thread', 'image'].includes(action) || hidden.has(id)) deny();
  const post = await tx.get(posts.doc(id));
  if (!post.exists || !validId(post.get('boardId')) || !(await tx.get(boards.doc(post.get('boardId')))).exists) deny();
  if (action === 'image') {
    const image = post.get('images')?.[data.index];
    if (typeof image?.objectKey !== 'string') deny();
    return { objectKey: image.objectKey };
  }
  const comments = await tx.get(post.ref.collection('comments').orderBy('createdAt', 'desc').limit(30));
  return { items: [{ id, title: publicText(post.get('title') || '게시글'), detail: publicText(post.get('content')),
    attachments: (post.get('images') || []).length },
    ...comments.docs.reverse().map(d => ({ id: d.id, title: d.get('parentId') ? '답글' : '댓글',
      detail: publicText(d.get('content')) }))] };
}

export const mobileLibrary = onCall(callable(), async request => {
  const uid = requireAuth(request);
  validateLibrary(request.data);
  const claims = await verifySession(request, uid, auth);
  await requireActive(request);
  await assertUnderLimit(uid, 'mobileLibrary');
  const result = await db.runTransaction(tx => library(tx, db, uid, claims.admin === true, request.data, Date.now()));
  if (request.data.action === 'image') {
    return readImage(result.objectKey, request.rawRequest.headers.authorization, process.env.ANYTIME_FILE_ORIGIN, fetch, request.data.etag, request.data.id);
  }
  return result;
});
