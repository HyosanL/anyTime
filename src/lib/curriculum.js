// 이수과정 계산(순수 함수 — firebase 를 부르지 않는다: node --test 대상).
//   curriculum: { cohort, published, total, areas:[{id,name,need}], majors:[{id,name,track}], electives:[],
//                 courses:[{id,name,credit,area,year,term,majors?,track?,options?,aka?,optional?,note?}] }
//   1학년(year 1)은 term 0 으로 묶고 계열(track)로, 2~4학년은 전공(majors)으로 대상을 정한다.

import { normName } from './exam.js';

export const DISCLAIMER = '교육안내서를 바탕으로 한 참고용 정보이며 공식 자료가 아닙니다. 교육과정은 변경될 수 있으니 반드시 교무 부서의 공지로 직접 확인하세요. 이 정보의 오류나 이용 결과에 대해 운영자는 책임지지 않습니다.';
export const TRACKS = { hum: '문과', sci: '이과' };

// 교양선택 칸의 후보는 기수의 electives 한 곳에서 관리한다.
export const electivesOf = (cur) => (cur.electiveAreas?.length ? cur.electiveAreas.flatMap((a) => a.courses) : cur.electives ?? []);
export const optionsOf = (cur, c) => (c.options?.length ? c.options : isElectiveSlot(c) ? electivesOf(cur) : []);

// 성적의 과목명이 후보 이름과 같은가. '제2외국어1(독)'은 '제2외국어Ⅰ'·'제2외국어'에, '인문학과삶(철학)'은 '인문학과 삶'에 든다.
export function isOption(courseName, option) {
  const name = normName(courseName);
  const bare = name.replace(/\([^()]*\)$/, '');
  return [name, bare, bare.replace(/[1-4]$/, '')].includes(normName(option));
}

export const isElectiveSlot = (c) => c.name.startsWith('교양선택');

// 교양선택 영역별 이수 현황(성적 기록 F 제외 + 직접 고른 과목). 교양선택은 과목당 3학점.
export function electiveStatus(cur, track, grades, picked = []) {
  const passed = [...new Set([...grades.filter((g) => g.grade && g.grade !== 'F').map((g) => g.courseName), ...picked])];
  const areas = (cur.electiveAreas ?? []).map((a) => ({ ...a, taken: passed.filter((n) => a.courses.some((o) => isOption(n, o))) }));
  return { areas, credits: areas.reduce((n, a) => n + a.taken.length * 3, 0), need: cur.electiveNeed?.[track] ?? 0 };
}

// 저장 형태: name = 교육안내서의 이름, aka[0] = 이름이 바뀐 경우의 현재 수업명. 화면은 현재 이름이 주다.
export const nameOf = (c) => c.aka?.[0] || c.name;
// 띄어쓰기·'·'만 다른 건 바뀐 이름으로 치지 않는다.
export const oldNameOf = (c) => (normName(nameOf(c)) === normName(c.name) ? '' : c.name);

export const gradeOf = (cohort, year) => year - (Number(cohort) + 1948) + 1;

export function coursesFor(cur, majorId, firstTrack) {
  const major = cur.majors.find((m) => m.id === majorId);
  const track = firstTrack || major?.track;
  const out = cur.courses.filter((c) =>
    (!c.majors?.length || c.majors.includes(majorId)) && (!c.track || c.track === track));
  // 문과→이과 계열변경: 상호인정 밖의 선형대수학을 3-2까지 추가 이수(교육안내서 계열 변경 규정).
  if (track === 'hum' && major?.track === 'sci') {
    out.push({ id: 'x-linear', name: '선형대수학', credit: 3, area: 'gen', year: 3, term: 2, note: '문→이 계열변경자는 3-2까지 필수 이수' });
  }
  return out;
}

// 학기 상태. now = { year, term }(현재 학기)
export function statusOf(cohort, course, now) {
  const grade = gradeOf(cohort, now.year);
  if (course.year < grade) return 'done';
  if (course.year > grade) return 'todo';
  if (course.year === 1) return 'now';
  if (course.term < now.term) return 'done';
  return course.term === now.term ? 'now' : 'todo';
}

// 이수 여부: 사용자가 고친 값이 우선, 없으면 지난 학기만 이수(선택 α 과목은 직접 체크해야 한다).
export const isDone = (course, status, overrides = {}) =>
  overrides[course.id] ?? (status === 'done' && !course.optional);

export function summarize(cur, courses, now, overrides) {
  const by = Object.fromEntries(cur.areas.map((a) => [a.id, 0]));
  let total = 0;
  for (const c of courses) {
    if (!isDone(c, statusOf(cur.cohort, c, now), overrides)) continue;
    by[c.area] = (by[c.area] ?? 0) + c.credit;
    total += c.credit;
  }
  return { total, by };
}

// [{ year, term, courses }] 학년·학기 순
export function groupBySemester(courses) {
  const map = new Map();
  for (const c of courses) {
    const key = c.year * 10 + (c.year === 1 ? 0 : c.term);
    if (!map.has(key)) map.set(key, { year: c.year, term: c.year === 1 ? 0 : c.term, courses: [] });
    map.get(key).courses.push(c);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
}

// 학점계산기의 성적 기록(gradeEntries)을 이수과정 과목에 맞춘다.
// 등급이 있는 행만 본다. 기록 하나는 과목 하나에만 쓴다(체육처럼 학기마다 같은 이름이 있다).
//   반환: { done: { 과목id: 이수여부(F 는 false) }, names: { 과목id: 성적의 과목명 }, unmatched: [과목명] }
export function matchGrades(cur, courses, grades) {
  const done = {};
  const names = {};
  const unmatched = [];
  const graded = grades.filter((g) => g.grade).sort((a, b) => (a.grade === 'F') - (b.grade === 'F'));
  for (const g of graded) {
    const name = normName(g.courseName);
    const year = gradeOf(cur.cohort, g.year);
    const free = courses.filter((c) => !(c.id in done));
    const named = free.filter((c) => [c.name, ...(c.aka ?? [])].some((n) => normName(n) === name));
    const pool = named.length ? named : free.filter((c) => optionsOf(cur, c).some((o) => isOption(g.courseName, o)));
    const hit = pool.find((c) => c.year === year && (year === 1 || c.term === g.term)) ?? pool[0];
    if (hit) { done[hit.id] = g.grade !== 'F'; names[hit.id] = g.courseName; }
    else if (g.grade !== 'F') unmatched.push(g.courseName);   // 재수강으로 이미 이수한 F 는 알릴 필요 없다
  }
  return { done, names, unmatched };
}

// ── 마법사 연동: 이번 학기에 들어야 할 이수과정 과목을 그 학기 개설 과목에 이어 준다 ──
// DB 의 체육은 교육안내서의 '체육(실기)'가 아니라 종목 이름(럭비…)으로 열린다.
const SPORTS = ['럭비', '배구', '축구', '테니스'];
// '창의공학 설계·실습Ⅰ' ↔ '창의공학설계실습(캔위성)'처럼 개설 이름에만 (부제)가 붙은 경우.
// 숫자가 다른 과목('공업수학Ⅱ' ↔ '공업수학1', '항공우주체력단련Ⅲ' ↔ '항공우주체력단련')은 같은 과목이 아니다.
function isVariant(openName, courseName) {
  if (!/\([^()]*\)$/.test(openName)) return false;
  const bare = normName(openName).replace(/\([^()]*\)$/, '');
  const want = normName(courseName);
  return bare === want || (!/[1-4]$/.test(bare) && bare === want.replace(/[1-4]$/, ''));
}

// 전공 과목으로 쓰이는 이름(어느 기수든). 교양선택 후보 목록에도 들어 있지만(정치학개론 등) 그 과 학생에게만 열리는 수업이라 교양선택 후보에서 뺀다.
export const majorOnlyNames = (list) =>
  new Set(list.flatMap((cur) => cur.courses.filter((c) => c.area === 'major').flatMap((c) => [c.name, ...(c.aka ?? [])].map(normName))));

// 학년·학기에 해당하고 아직 이수하지 않은 과목. done = { 과목id: 이수여부 }(성적·직접 체크)
export function semesterTodo(cur, courses, year, term, done = {}) {
  const grade = gradeOf(cur.cohort, year);
  return courses.filter((c) => c.year === grade && (grade === 1 || c.term === term) && done[c.id] !== true);
}

// open = [{ code, name }](그 학기에 분반이 열린 과목).
//   match: 정확히 하나로 이어짐 · choice: 후보 여럿(택1, 교양선택 포함) · elective: 후보가 열려 있지 않은 교양선택 칸(직접 검색) · none: 이번 학기 미개설/이름 불일치
export function matchOpen(c, open, electives = [], skip = new Set()) {
  if (isElectiveSlot(c)) {
    // 교양선택 칸: 이수과정의 후보(electives) 중 이 학기에 열렸고 skip(이미 들은 과목·전공 전용 과목)이 아닌 것 중 택1
    const codes = [...new Set(electives.flatMap((op) => open.filter((o) => !skip.has(o.code) && isOption(o.name, op)).map((o) => o.code)))];
    return codes.length ? { kind: 'choice', codes } : { kind: 'elective', codes: [] };
  }
  const names = [...new Set([nameOf(c), c.name, ...(c.aka ?? [])])];
  const code = (list) => [...new Set(list.map((o) => o.code))];
  if (c.options?.length) {
    const codes = code(open.filter((o) => c.options.some((op) => isOption(o.name, op))));
    return codes.length ? { kind: 'choice', codes } : { kind: 'none', codes: [] };
  }
  if (c.name.startsWith('체육') && c.name.includes('실기')) {   // 체육(이론)은 종목 수업이 아니다
    const codes = code(open.filter((o) => SPORTS.includes(o.name)));
    return codes.length ? { kind: 'choice', codes } : { kind: 'none', codes: [] };
  }
  for (const n of names) {
    const hit = open.filter((o) => normName(o.name) === normName(n));
    if (hit.length) return { kind: 'match', codes: code(hit).slice(0, 1) };
  }
  for (const n of names) {
    const codes = code(open.filter((o) => isVariant(o.name, n)));
    if (codes.length === 1) return { kind: 'match', codes };
    if (codes.length > 1) return { kind: 'choice', codes };
  }
  // 편람 이름이 안내서 이름 뒤에 '이론 및 실습'처럼 덧붙은 경우(시스템최적화 → 시스템최적화이론및실습). 하나일 때만 잇는다.
  for (const n of names) {
    const key = normName(n);
    const codes = key.length >= 4 ? code(open.filter((o) => normName(o.name).startsWith(key))) : [];
    if (codes.length === 1) return { kind: 'match', codes };
  }
  return { kind: 'none', codes: [] };
}
