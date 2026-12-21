import { HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from './lib/context.js';
import { dailyBlocks } from './mobileToday.js';

function stale() { throw new HttpsError('aborted', '학기와 확정 시간표를 다시 확인하세요.'); }
function conflict() { throw new HttpsError('already-exists', '이미 추가했거나 다른 수업과 시간이 겹칩니다.'); }

// No author identifier is collected or returned. Restrict text before sending to a device.
export function publicText(input) {
  return String(input || '').normalize('NFKC')
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/gu, '')
    .replace(/(?:\+82[ .-]?1[016789]|01[016789])[ .-]?\d{3,4}[ .-]?\d{4}|[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[연락처 숨김]');
}

export async function courses(tx, db, user, data) {
  const { action, id } = data;
  const catalog = db.collection('courses');
  if (action === 'search') {
    const prefix = data.name.trim().normalize('NFC');
    const matches = await tx.get(catalog.orderBy('name').startAt(prefix).endAt(prefix + '\uf8ff').limit(25));
    return { items: matches.docs.map(d => ({ id: d.id, title: d.get('name'), detail: d.id })) };
  }
  if (action === 'reviews') {
    const result = await tx.get(db.collection('reviews').where('courseCode', '==', id).orderBy('createdAt', 'desc').limit(25));
    return { items: result.docs.map(d => ({ id: d.id, title: '종합 ' + d.get('overall') + ' / 5',
      detail: publicText([d.get('courseComment'), d.get('profComment')].filter(Boolean).join('\n')) })) };
  }
  const semester = await tx.get(db.collection('semesters').where('isCurrent', '==', true).limit(2));
  if (semester.size !== 1) stale();
  const { year, term } = semester.docs[0].data();
  const primary = await tx.get(user.collection('timetables').where('year', '==', year)
    .where('term', '==', term).where('isPrimary', '==', true).limit(2));
  const table = primary.size === 1 ? primary.docs[0] : null;
  const sections = db.collection('sections');
  const entries = table ? await tx.get(table.ref.collection('entries')) : null;
  if (action === 'sections') {
    const result = await tx.get(sections.where('courseCode', '==', id).where('year', '==', year)
      .where('term', '==', term).limit(60));
    const enrolled = new Set(entries?.docs.map(d => d.id));
    return { table: table?.id || '', items: result.docs.map(d => {
      const times = (d.get('sectionTimes') || []).map(t =>
        '월화수목금토일'[Number(t.dayOfWeek) - 1] + ' ' + t.startPeriod + '–' + t.endPeriod + '교시');
      const sectionNo = d.get('sectionNo');
      return { id: d.id, title: sectionNo + '분반', detail: times.join(' · ') || '시간 미정',
        selected: enrolled.has(d.id), course: { courseCode: id, year, term, sectionNo } };
    }) };
  }
  if (!table || table.id !== data.table) stale();
  const ref = table.ref.collection('entries').doc(id);
  const present = entries.docs.some(d => d.id === id);
  if (action === 'drop') {
    if (!present) stale();
    tx.delete(ref);
    return { ok: true };
  }
  if (action !== 'enroll' || present) conflict();
  const added = await tx.get(sections.doc(id));
  if (!added.exists || added.get('year') !== year || added.get('term') !== term) stale();
  const { courseCode, sectionNo, sectionTimes } = added.data();
  if (!Number.isInteger(sectionNo) || id !== [courseCode, year, term, sectionNo].join('_') ||
      !Array.isArray(sectionTimes) || !sectionTimes.length ||
      sectionTimes.some(t => ![1,2,3,4,5,6,7].includes(Number(t.dayOfWeek)))) stale();
  const existing = await Promise.all(entries.docs.map(d => tx.get(sections.doc(d.id))));
  if (existing.some(d => !d.exists)) stale();
  const customs = await tx.get(table.ref.collection('customClasses'));
  const periods = await tx.get(db.collection('periods'));
  const clock = new Map(periods.docs.map(p => [+p.id, p.data()]));
  for (const day of new Set(sectionTimes.map(t => +t.dayOfWeek))) {
    const fresh = dailyBlocks(day, [added.data()], clock, new Map(), [], false);
    const busy = dailyBlocks(day, existing.map(d => d.data()), clock, new Map(), customs.docs.map(d => d.data()), false);
    for (const slot of fresh) {
      if (busy.some(b => b.startMin < slot.endMin && slot.startMin < b.endMin)) conflict();
      busy.push(slot);
    }
  }
  tx.create(ref, { courseCode, year, term, sectionNo, createdAt: FieldValue.serverTimestamp() });
  return { ok: true };
}
