import { db, FieldValue, invalid } from '../lib/context.js';

// 이수과정(curricula/{기수})·시험시간표(examSchedules/{연_학기_종류}) 저장.
// 권한은 adminAction 이 이미 확인했다. 문서를 통째로 바꾸므로 알려진 필드만 골라 담는다.
const str = (v, max, what) => {
  const s = String(v ?? '').trim();
  if (!s || s.length > max) invalid(`${what}을(를) 확인하세요.`);
  return s;
};
const num = (v, min, max, what) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) invalid(`${what} 값이 범위를 벗어났습니다.`);
  return n;
};
const list = (v, max, what) => {
  if (!Array.isArray(v) || v.length > max) invalid(`${what} 목록을 확인하세요.`);
  return v;
};
const words = (v, max) => list(v ?? [], max, '이름').map((x) => String(x).trim().slice(0, 80)).filter(Boolean);

function cleanCurriculum(c = {}) {
  const areas = list(c.areas, 8, '영역').map((a) => ({ id: str(a.id, 20, '영역 코드'), name: str(a.name, 20, '영역 이름'), need: num(a.need, 0, 200, '기준 학점') }));
  const majors = list(c.majors, 30, '전공').map((m) => ({ id: str(m.id, 20, '전공 코드'), name: str(m.name, 40, '전공 이름'), track: m.track === 'hum' ? 'hum' : 'sci' }));
  const courses = list(c.courses, 800, '과목').map((x) => {
    const out = {
      id: str(x.id, 120, '과목 코드'), name: str(x.name, 80, '과목 이름'), credit: num(x.credit, 0, 12, '학점'),
      area: str(x.area, 20, '영역'), year: num(x.year, 1, 4, '학년'), term: num(x.term, 0, 2, '학기'),
    };
    for (const k of ['majors', 'options', 'aka']) { const w = words(x[k], 60); if (w.length) out[k] = w; }
    if (x.track === 'hum' || x.track === 'sci') out.track = x.track;
    if (x.optional) out.optional = true;
    if (x.note) out.note = String(x.note).slice(0, 200);
    return out;
  });
  if (new Set(courses.map((x) => x.id)).size !== courses.length) invalid('과목 코드가 중복됩니다.');
  const extra = {};
  if (c.electiveAreas?.length) {
    extra.electiveAreas = list(c.electiveAreas, 8, '교양 영역').map((a) => ({ name: str(a.name, 30, '교양 영역 이름'), courses: words(a.courses, 100) }));
    extra.electiveNeed = { hum: num(c.electiveNeed?.hum, 0, 60, '문과 교양선택 학점'), sci: num(c.electiveNeed?.sci, 0, 60, '이과 교양선택 학점') };
  }
  return {
    ...extra,
    cohort: num(c.cohort, 50, 150, '기수'), published: !!c.published, total: num(c.total, 1, 300, '총 학점'),
    areas, majors, courses, electives: words(c.electives, 100),
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const date = (v) => (v && DATE.test(v) ? v : '');

function cleanExam(e = {}) {
  const published = !!e.published;
  const sheets = list(e.sheets, 6, '학년').map((s) => {
    const columns = list(s.columns, 30, '반/전공').map((x) => str(x, 40, '반/전공 이름'));
    const cells = list(s.cells, 600, '시험 칸').map((c) => {
      const cell = {
        day: num(c.day, 1, 7, '요일'), from: num(c.from, 1, 12, '시작 교시'), to: num(c.to, 1, 12, '끝 교시'),
        c0: num(c.c0, 0, columns.length - 1, '시작 열'), c1: num(c.c1, 0, columns.length - 1, '끝 열'),
        text: str(c.text, 2000, '시험 내용'),
      };
      if (cell.from > cell.to || cell.c0 > cell.c1) invalid('교시·열 범위를 확인하세요.');
      if (date(c.date)) cell.date = c.date;
      return cell;
    });
    return { grade: num(s.grade, 1, 4, '학년'), columns, cells };
  });
  const weekOf = date(e.weekOf);
  if (published && !weekOf) invalid('시험 첫 주 날짜를 넣어야 게시할 수 있습니다.');
  return { weekOf, year: num(e.year, 2000, 2100, '연도'), term: num(e.term, 1, 2, '학기'), kind: e.kind === 'mid' ? 'mid' : 'final', published, sheets };
}

export const studyActions = {
  async set_curriculum(_uid, { curriculum }) {
    const doc = cleanCurriculum(curriculum);
    await db.collection('curricula').doc(String(doc.cohort)).set({ ...doc, updatedAt: FieldValue.serverTimestamp() });
    return { status: 'OK' };
  },
  async delete_curriculum(_uid, { cohort }) {
    await db.collection('curricula').doc(String(num(cohort, 50, 150, '기수'))).delete();
    return { status: 'OK' };
  },
  async set_exam(_uid, { exam }) {
    const doc = cleanExam(exam);
    const id = `${doc.year}_${doc.term}_${doc.kind}`;
    await db.collection('examSchedules').doc(id).set({ ...doc, updatedAt: FieldValue.serverTimestamp() });
    return { status: 'OK', id };
  },
  async delete_exam(_uid, { year, term, kind }) {
    await db.collection('examSchedules').doc(`${num(year, 2000, 2100, '연도')}_${num(term, 1, 2, '학기')}_${kind === 'mid' ? 'mid' : 'final'}`).delete();
    return { status: 'OK' };
  },
};
