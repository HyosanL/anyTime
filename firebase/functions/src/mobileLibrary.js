import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { auth, db, FieldValue, requireAuth, invalid } from './lib/context.js';
import { requireActive, isGeoExpired } from './lib/geoGate.js';
import { callable } from './lib/opts.js';
import { assertUnderLimit } from './lib/rateLimit.js';
import { verifySession } from './mobileToday.js';

const fields = new Map([
  ['tables', []], ['create', ['name', 'semester']], ['select', ['id', 'semester']],
  ['boards', []], ['posts', ['id']], ['thread', ['id']],
]);
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

export function validateLibrary(data) {
  const keys = fields.get(data?.action);
  if (!keys || Object.keys(data).length !== keys.length + 1 ||
      keys.some(k => k === 'name' ? typeof data.name !== 'string' || !data.name.trim() || data.name.length > 20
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
  if (profile.get('communityEnabled') !== true ||
      (config.get('boardOpen') ?? config.get('boardEnabled')) === false) deny();
  const boards = store.collection('boards');
  if (action === 'boards') {
    const rows = await tx.get(boards.orderBy('lastActivityAt', 'desc').limit(40));
    return { items: rows.docs.map(d => ({ id: d.id, title: d.get('name') })) };
  }
  const posts = store.collection('boardPosts');
  if (action === 'posts') {
    if (!(await tx.get(boards.doc(id))).exists) deny();
    const rows = await tx.get(posts.where('boardId', '==', id).orderBy('createdAt', 'desc').limit(30));
    return { items: rows.docs.map(d => ({ id: d.id, title: String(d.get('title') || d.get('content') || '게시글').slice(0, 100),
      detail: '댓글 ' + (d.get('commentCount') || 0) })) };
  }
  if (action !== 'thread') deny();
  const post = await tx.get(posts.doc(id));
  if (!post.exists || !validId(post.get('boardId')) || !(await tx.get(boards.doc(post.get('boardId')))).exists) deny();
  const comments = await tx.get(post.ref.collection('comments').orderBy('createdAt', 'desc').limit(30));
  return { items: [{ id, title: post.get('title') || '게시글', detail: post.get('content') || '',
    attachments: (post.get('images') || []).length },
    ...comments.docs.reverse().map(d => ({ id: d.id, title: d.get('parentId') ? '답글' : '댓글',
      detail: d.get('content') || '' }))] };
}

export const mobileLibrary = onCall(callable(), async request => {
  const uid = requireAuth(request);
  validateLibrary(request.data);
  const claims = await verifySession(request, uid, auth);
  await requireActive(request);
  await assertUnderLimit(uid, 'mobileLibrary');
  return db.runTransaction(tx => library(tx, db, uid, claims.admin === true, request.data, Date.now()));
});
