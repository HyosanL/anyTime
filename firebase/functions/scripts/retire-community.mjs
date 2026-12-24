// 게시판·강의평·메모·족보·교수 정보·이수과정 제거(2026-12)를 운영 데이터에 반영하는 일회성 스크립트.
//   node scripts/retire-community.mjs migrate            건수만 확인
//   node scripts/retire-community.mjs migrate --apply    교수 이름을 분반에 옮기고 게시판을 끈다 (배포 전에)
//   node scripts/retire-community.mjs purge              지울 건수만 확인
//   node scripts/retire-community.mjs purge --apply      지운다. 되돌릴 수 없다 (배포 확인 뒤에)
// 인증은 Application Default Credentials.
import { pathToFileURL } from 'node:url';

export const PURGE = ['boards', 'boardPosts', 'reviews', 'classMemos', 'examArchive',
  'professors', 'professorRatings', 'courseProfessorRatings', 'curricula', 'deletedContent', 'bannedWords'];

// 교수 코드만 있고 이름이 아직 없는 분반
async function pending(db) {
  const [profs, sections] = await Promise.all([db.collection('professors').get(), db.collection('sections').get()]);
  const names = new Map(profs.docs.map((d) => [d.id, d.get('name')]));
  return sections.docs
    .filter((d) => d.get('professorCode') && !d.get('professorName') && names.get(d.get('professorCode')))
    .map((d) => ({ ref: d.ref, professorName: names.get(d.get('professorCode')) }));
}

export async function migrate(db, apply, increment) {
  const todo = await pending(db);
  if (apply) {
    for (let i = 0; i < todo.length; i += 400) {
      const batch = db.batch();
      for (const { ref, professorName } of todo.slice(i, i + 400)) batch.update(ref, { professorName });
      await batch.commit();
    }
    await db.doc('config/app').update({ boardOpen: false, catalogVersion: increment(1) });
  }
  return { sections: todo.length };
}

export async function purge(db, apply) {
  const left = (await pending(db)).length;
  if (left) throw Error(`교수 이름이 옮겨지지 않은 분반 ${left}개 — migrate --apply 를 먼저 실행하세요.`);
  const targets = [
    ...PURGE.map((name) => [name, db.collection(name)]),
    ['favoriteBoards', db.collectionGroup('favoriteBoards')],
    ['feedbackThreads(content_report)', db.collection('feedbackThreads').where('channel', '==', 'content_report')],
  ];
  const counts = {};
  for (const [name, query] of targets) {
    const snap = await query.get();
    counts[name] = snap.size;
    // recursiveDelete 는 하위 컬렉션(댓글·반응)까지 지운다.
    if (apply) for (const d of snap.docs) await db.recursiveDelete(d.ref);
  }
  return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [step, flag] = process.argv.slice(2);
  if (!['migrate', 'purge'].includes(step)) throw Error('migrate 또는 purge 를 지정하세요.');
  const { initializeApp } = await import('firebase-admin/app');
  const { getFirestore, FieldValue } = await import('firebase-admin/firestore');
  initializeApp({ projectId: 'anytime-rokafa' });
  const db = getFirestore();
  const apply = flag === '--apply';
  const result = step === 'migrate' ? await migrate(db, apply, (n) => FieldValue.increment(n)) : await purge(db, apply);
  console.log(apply ? '적용' : '확인만', result);
}
