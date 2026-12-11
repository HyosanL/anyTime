// node --test src/lib/study.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { coursesFor, gradeOf, statusOf, summarize, matchGrades, nameOf, oldNameOf, electiveStatus, matchOpen, semesterTodo, majorOnlyNames } from './curriculum.js';
import { generateCombos, mergePools, openTo } from './wizard.js';
import { toggleAud, parseAud, audToCsv } from './aud.js';
import { unzip, parseWorkbook, splitItems, myExams, cellDate, rangeOf, normName, editColumn, linkKey, searchNames } from './exam.js';

// 작은 예시 데이터. 실제 교육과정은 DB(curricula)에 있고 관리 화면에서 고친다.
const cur = {
  cohort: 77,
  areas: [{ id: 'gen' }],
  majors: [{ id: 'cs', track: 'sci' }],
  courses: [{ id: 'a', credit: 31, area: 'gen', year: 1, term: 0 }, { id: 'b', credit: 3, area: 'gen', year: 3, term: 1 }],
};

test('학기 상태·계열변경', () => {
  assert.equal(gradeOf(77, 2027), 3);
  const now = { year: 2026, term: 2 };
  assert.equal(statusOf(77, { year: 2, term: 1 }, now), 'done');
  assert.equal(statusOf(77, { year: 2, term: 2 }, now), 'now');
  assert.equal(statusOf(77, { year: 3, term: 1 }, now), 'todo');
  assert.ok(coursesFor(cur, 'cs', 'hum').some((c) => c.id === 'x-linear'));
  assert.ok(!coursesFor(cur, 'cs', 'sci').some((c) => c.id === 'x-linear'));
  assert.equal(summarize(cur, coursesFor(cur, 'cs'), { year: 2026, term: 1 }, {}).total, 31);
});

test('시험 칸 나누기·내 시험 맞추기', () => {
  const items = splitItems('인문학과삶(철학)(박미라-202) / 선형대수학(장영석-218 / 강순부,김경탁-216)\n디지털영상처리\n(임정운-307)');
  assert.deepEqual(items.map((i) => i.name), ['인문학과삶(철학)', '선형대수학', '디지털영상처리']);
  const sheet = { cells: [
    { day: 1, from: 1, to: 2, text: '선형대수학(장영석-218 / 이문식-217)' },
    { day: 2, from: 3, to: 4, text: '영어회화' },
    { day: 3, from: 5, to: 6, text: '헌법과민주시민(최은석-415)' },
  ] };
  const got = myExams(sheet, [
    { courseName: '선형대수학', professorName: '이문식' }, { courseName: '영어회화Ⅱ' }, { courseName: '항공우주법' },
  ], { [normName('항공우주법')]: ['헌법과민주시민'] });
  assert.deepEqual(got.map((g) => g.times[0].room), ['217', '', '415']);
});

test('날짜: 첫 주 기준, 칸별 지정 우선, 기간은 첫~끝 시험', () => {
  assert.equal(cellDate({ day: 1 }, '2026-12-16'), '2026-12-14');
  assert.equal(cellDate({ day: 4, date: '2026-12-24' }, '2026-12-16'), '2026-12-24');
  assert.deepEqual(rangeOf(['2026-12-24', '2026-12-14', '']), { start: '2026-12-14', end: '2026-12-24' });
  assert.equal(rangeOf([]), null);
});

// 실제 파일이 있는 PC 에서만(ref/ 는 커밋하지 않는다)
const ref = new URL('../../ref/', import.meta.url);
const cell = existsSync(ref) && readdirSync(ref).find((f) => f.endsWith('.cell'));
test('실제 .cell 읽기', { skip: !cell }, async () => {
  const sheets = parseWorkbook(await unzip(readFileSync(new URL(encodeURIComponent(cell), ref))));
  assert.deepEqual(sheets.map((s) => [s.grade, s.columns.length]), [[1, 12], [2, 10], [3, 10], [4, 9]]);
  const first = sheets[0].cells[0];
  assert.deepEqual([first.day, first.from, first.to, first.c0, first.c1], [1, 1, 2, 0, 5]);
});

test('창의공학: 표기 차이(및·강의실 괄호)는 맞추고 다른 반(캔위성)은 거른다', () => {
  const cell = (day, text) => ({ day, from: 5, to: 6, c0: 0, c1: 0, text });
  const sheet = { grade: 2, columns: ['컴퓨터과학'], cells: [
    cell(3, '창의공학설계및실습\n(mUA-216,217)'),
    cell(4, '창의공학설계및실습(캔위성)-\n창의공간'),
  ] };
  const [hit] = myExams(sheet, [{ id: 'a', courseName: '창의공학설계실습(mUA)' }]);
  assert.deepEqual(hit.times.map((t) => t.dayOfWeek), [3]);
});

test('성적 연동: 등급 있으면 이수, F 는 미이수, 같은 이름은 학기별로, 교양선택·바뀐 이름', () => {
  const cur = { cohort: 77, electives: ['경제학개론'] };
  const courses = [
    { id: 'p1', name: '체육(실기)', year: 2, term: 1 }, { id: 'p2', name: '체육(실기)', year: 2, term: 2 },
    { id: 'law', name: '항공우주법', aka: ['헌법과민주시민'], year: 3, term: 1 },
    { id: 'el', name: '교양선택', year: 2, term: 2 }, { id: 'f', name: '알고리즘', year: 2, term: 2 },
  ];
  const row = (courseName, grade, term = 2, year = 2026) => ({ courseName, grade, term, year });
  const got = matchGrades(cur, courses, [
    row('체육(실기)', 'A0'), row('헌법과민주시민', 'B+', 1, 2027), row('경제학개론', 'A+'),
    row('알고리즘', 'F'), row('없는과목', 'A0'), row('컴퓨터구조', null),
  ]);
  assert.deepEqual(got.done, { p2: true, law: true, el: true, f: false });
  assert.deepEqual(got.unmatched, ['없는과목']);
});

test('교수 없는 칸은 내 과(열)의 것만', () => {
  const cell = (day, c0, c1, text) => ({ day, from: 5, to: 6, c0, c1, text });
  const sheet = { columns: ['국제관계', '컴퓨터과학'], cells: [cell(1, 1, 1, '영어회화'), cell(3, 0, 0, '영어회화'), cell(2, 1, 1, '운영체제(백인규-305)')] };
  const got = myExams(sheet, [{ courseName: '영어회화Ⅳ' }, { courseName: '운영체제' }]);
  assert.deepEqual(got[0].times.map((t) => t.dayOfWeek), [1]);
});

test('과별 편집: 공통 칸은 쪼개서 그 과만 바꾼다', () => {
  const cells = [{ c0: 0, c1: 3, text: 'a' }, { c0: 0, c1: 0, text: 'z' }];
  const span = (list) => list.map((c) => `${c.c0}-${c.c1}${c.text}`);
  assert.deepEqual(span(editColumn(cells, 0, 2, { text: 'b' })), ['2-2b', '0-0z', '0-1a', '3-3a']);
  assert.deepEqual(span(editColumn(cells, 0, 0, null)), ['0-0z', '1-3a']);
});

test('화면 이름: 현재 수업명이 주, 띄어쓰기만 다르면 기존 이름을 안 보인다', () => {
  const law = { name: '항공우주법', aka: ['헌법과민주시민'] };
  assert.deepEqual([nameOf(law), oldNameOf(law)], ['헌법과민주시민', '항공우주법']);
  assert.equal(oldNameOf({ name: '창의공학 설계·실습(mUA)', aka: ['창의공학설계실습(mUA)'] }), '');
  assert.deepEqual([nameOf({ name: '알고리즘' }), oldNameOf({ name: '알고리즘' })], ['알고리즘', '']);
});

test('직접 연결: 이름이 달라도 고른 시험이 내 시험이 된다', () => {
  const sheet = { columns: ['a'], cells: [{ day: 2, from: 5, to: 6, c0: 0, c1: 0, text: '체력검정(홍길동-101)' }] };
  const mine = [{ courseName: '새종목' }];
  assert.equal(myExams(sheet, mine).length, 0);
  const got = myExams(sheet, mine, {}, '', { 새종목: linkKey(sheet.cells[0], { name: '체력검정' }) });
  assert.deepEqual([got[0].times[0].dayOfWeek, got[0].times[0].room], [2, '101']);
});

test('과목 검색: 띄어쓰기·로마 숫자 무시, 앞부분 일치 먼저, 중복 제거', () => {
  const names = ['항공공학개론', '영어회화Ⅱ', '공업수학', '공업수학', '데이터 분석 방법론'];
  assert.deepEqual(searchNames(names, '공'), ['공업수학', '항공공학개론']);
  assert.deepEqual(searchNames(names, '회화2'), ['영어회화Ⅱ']);
  assert.deepEqual(searchNames(names, '데이터분석'), ['데이터 분석 방법론']);
  assert.deepEqual(searchNames(names, '  '), []);
});

test('교양선택 영역: 성적 기록으로 영역별 판정(F 제외, 괄호·번호 표기 허용)', () => {
  const withAreas = {
    electiveAreas: [{ name: '인간과 사회', courses: ['인문학과 삶', '제2외국어Ⅰ'] }, { name: '과학과 기술', courses: ['항공기상'] }],
    electiveNeed: { hum: 18, sci: 12 },
  };
  const row = (courseName, grade = 'A0') => ({ courseName, grade });
  const got = electiveStatus(withAreas, 'sci', [row('인문학과삶(철학)'), row('제2외국어1(독)'), row('항공기상', 'F'), row('알고리즘')]);
  assert.deepEqual(got.areas.map((a) => a.taken.length), [2, 0]);
  assert.deepEqual([got.credits, got.need], [6, 12]);
});

test('직접 고른 교양선택도 영역에 들고, 성적의 과목명은 칸에 남는다', () => {
  const c = { cohort: 77, electiveNeed: { sci: 12 }, electiveAreas: [{ name: '인간과 사회', courses: ['경제학개론'] }, { name: '과학과 기술', courses: ['로켓공학'] }] };
  const got = electiveStatus(c, 'sci', [{ courseName: '경제학개론', grade: 'A0' }], ['로켓공학', '경제학개론']);
  assert.equal(got.credits, 6);
  const m = matchGrades(c, [{ id: 'e', name: '교양선택', year: 2, term: 1 }], [{ courseName: '경제학개론', grade: 'A0', year: 2026, term: 1 }]);
  assert.equal(m.names.e, '경제학개론');
});

test('마법사 연동: 이수과정 과목을 그 학기 개설 과목에 잇는다', () => {
  const open = ['영어회화1', '항공우주법', '헌법과민주시민', '군실무영어', '창의공학설계실습(캔위성)', '창의공학설계실습(mUA)', '럭비', '축구', '공업수학1']
    .map((name, i) => ({ code: `C${i}`, name }));
  const code = (n) => open.find((o) => o.name === n).code;
  assert.deepEqual(matchOpen({ name: '영어회화Ⅰ' }, open), { kind: 'match', codes: [code('영어회화1')] });
  assert.deepEqual(matchOpen({ name: '공업수학Ⅰ' }, open), { kind: 'match', codes: [code('공업수학1')] });
  // 바뀐 이름(aka)이 열려 있으면 그쪽으로, 없으면 안내서 이름으로
  assert.equal(matchOpen({ name: '항공우주법', aka: ['헌법과민주시민'] }, open).codes[0], code('헌법과민주시민'));
  assert.equal(matchOpen({ name: '군실무영어', aka: ['군사실무영어'] }, open).codes[0], code('군실무영어'));
  assert.equal(matchOpen({ name: '창의공학 설계·실습Ⅰ' }, open).kind, 'choice');
  assert.deepEqual(matchOpen({ name: '체육(실기)' }, open).codes.sort(), [code('럭비'), code('축구')].sort());
  assert.equal(matchOpen({ name: '교양선택' }, open).kind, 'elective');
  // 이름 뒤에 덧붙은 편람 이름은 하나일 때만 잇고, 체육(이론)엔 종목을 붙이지 않는다
  assert.equal(matchOpen({ name: '시스템최적화' }, [{ code: 'S', name: '시스템최적화이론및실습' }]).codes[0], 'S');
  assert.equal(matchOpen({ name: '시스템최적화' }, [{ code: 'S', name: '시스템최적화이론및실습' }, { code: 'T', name: '시스템최적화응용' }]).kind, 'none');
  assert.equal(matchOpen({ name: '체육(이론)' }, open).kind, 'none');
  // 교양선택 칸: 후보 목록 중 열린 것만, 이미 들은 건 제외
  const open2 = [...open, { code: 'E1', name: '문학개론' }, { code: 'E2', name: '제2외국어1(독)' }, { code: 'E3', name: '딴과목' }];
  const slot = matchOpen({ name: '교양선택' }, open2, ['문학개론', '제2외국어Ⅰ'], new Set(['E2']));
  assert.deepEqual(slot, { kind: 'choice', codes: ['E1'] });
  assert.equal(matchOpen({ name: '없는과목' }, open).kind, 'none');
  // 숫자가 다르면 같은 과목이 아니다(공업수학Ⅱ ↔ 공업수학1, 체력단련Ⅲ ↔ 체력단련)
  const open3 = [{ code: 'A', name: '공업수학1' }, { code: 'B', name: '항공우주체력단련' }];
  assert.equal(matchOpen({ name: '공업수학Ⅱ' }, open3).kind, 'none');
  assert.equal(matchOpen({ name: '항공우주체력단련Ⅲ' }, open3).kind, 'none');
  // 전공 전용 과목 이름은 모은다
  assert.ok(majorOnlyNames([{ courses: [{ name: '정치학 개론', area: 'major' }, { name: '영어회화Ⅰ', area: 'gen' }] }]).has(normName('정치학개론')));
  // 이미 이수한 과목은 빠진다
  const cur = { cohort: 78 };
  const todo = semesterTodo(cur, [{ id: 'a', year: 2, term: 1 }, { id: 'b', year: 2, term: 1 }, { id: 'c', year: 2, term: 2 }], 2027, 1, { a: true });
  assert.deepEqual(todo.map((c) => c.id), ['b']);
});

test('택1 묶음: 여러 개를 담아도 후보마다 그중 하나만 들어간다', () => {
  const sec = (courseCode, day, start) => ({ id: `${courseCode}${day}${start}`, courseCode, courseName: courseCode, times: [{ dayOfWeek: day, startPeriod: start, endPeriod: start }] });
  const grp = (s) => ({ key: `${s.times[0].dayOfWeek}:${s.times[0].startPeriod}`, times: s.times, sections: [s] });
  const item = (code, day, start, pool) => ({ course: { code, name: code }, options: [grp(sec(code, day, start))], pool });
  // 필수 R(월1) + 택1 {E1(화1), E2(수1)}
  const merged = mergePools([item('R', 1, 1), item('E1', 2, 1, 'p'), item('E2', 3, 1, 'p')]);
  assert.equal(merged.length, 2);
  const { combos } = generateCombos({ courses: merged, blocked: new Set(), periodNos: [1, 2, 3, 4] });
  assert.equal(combos.length, 2);
  for (const c of combos) assert.equal(c.groups.filter((g) => g.sections[0].courseCode.startsWith('E')).length, 1);
  // 묶음이 아니면 둘 다 들어간다(기존 동작)
  const plain = generateCombos({ courses: mergePools([item('R', 1, 1), item('E1', 2, 1), item('E2', 3, 1)]), blocked: new Set(), periodNos: [1, 2, 3, 4] });
  assert.equal(plain.combos.length, 1);
  // 묶음 안 한 과목이 시간이 겹쳐 못 들어가도 다른 과목으로 후보가 나온다
  const clash = generateCombos({ courses: mergePools([item('R', 1, 1), item('E1', 1, 1, 'p'), item('E2', 3, 1, 'p')]), blocked: new Set(), periodNos: [1, 2, 3, 4] });
  assert.equal(clash.combos.length, 1);
});

test('openTo: 학과별 폐강 분반 거르기', () => {
  assert.equal(openTo(undefined, 76, 'cs'), true);                 // 정보 없음 = 보임
  assert.equal(openTo(['76:cs'], 76, 'cs'), true);
  assert.equal(openTo(['76:ee'], 76, 'cs'), false);                // 다른 과에만 열림
  assert.equal(openTo(['76:ee', '78:*'], 78, 'cs'), true);          // 기수 전체 열림
  assert.equal(openTo(['76:ee'], 77, 'cs'), true);                 // 그 기수 자료 없음 = 거르지 않음
  assert.equal(openTo(['76:ee'], 76, undefined), true);            // 과 미등록 = 거르지 않음
});

test('toggleAud: 기수·학과 입장에서 분반 열기/막기', () => {
  const closed = toggleAud(null, 76, 'cs', false);
  assert.equal(closed.length, 9);                                   // 정보 없던 분반 → 컴과만 뺀 9개 학과
  assert.equal(toggleAud(closed, 76, 'cs', true), null);            // 다시 열면 원래대로
  assert.deepEqual(toggleAud(['76:cs'], 76, 'cs', false), ['76:-']); // 아무 과도 못 듣는 분반
  assert.deepEqual(toggleAud(['78:ee', '76:cs'], 76, 'ai', true), ['76:ai', '76:cs', '78:ee']);
  assert.equal(audToCsv(['76:-']), '76기:없음');
  assert.deepEqual(parseAud('76기:없음'), ['76:-']);
});

test('checkPlan: 열린 분반이 하나씩뿐인 필수 과목이 같은 시간이면 오류로 잡는다', async () => {
  const { checkPlan } = await import('./syllabusCheck.js');
  const mk = (name, no, day, start) => ({ name, sections: [{ sectionNo: no, times: [{ day, start, end: start + 1 }], professorName: '교수' }] });
  const cur = { cohort: 76, majors: [{ id: 'cs', name: '컴과' }], courses: ['A', 'B'].map((n) => ({ id: `31-${n}`, name: n, year: 3, term: 1, credit: 2, area: 'mil', majors: ['cs'] })) };
  const plan = { year: 2026, term: 1, courses: [mk('A', 1, 1, 5), mk('B', 4, 1, 5)], conflicts: [], notes: [], stats: {} };
  assert.ok(checkPlan(plan, [cur]).some((x) => x.level === 'error' && /A × B/.test(x.title)));
  plan.courses[1] = mk('B', 4, 2, 5);   // 시간을 옮기면 문제 없음
  assert.equal(checkPlan(plan, [cur]).filter((x) => x.level === 'error').length, 0);
});
