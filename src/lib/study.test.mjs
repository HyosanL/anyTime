// node --test src/lib/study.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { coursesFor, gradeOf, statusOf, summarize, matchGrades, nameOf, oldNameOf, electiveStatus } from './curriculum.js';
import { seedCurricula } from './curriculumSeed.js';
import { unzip, parseWorkbook, splitItems, myExams, cellDate, rangeOf, normName, editColumn, linkKey, searchNames } from './exam.js';

const [c76, c77, c78] = seedCurricula();
const sum = (list) => list.reduce((n, c) => n + c.credit, 0);

// 안내서 '학점계'(α 제외)와 대조. 순서: 1학년, 2-1 … 4-2
const credits = (cur, major) => {
  const list = coursesFor(cur, major).filter((c) => !c.optional);
  return [10, 21, 22, 31, 32, 41, 42].map((k) => sum(list.filter((c) => c.year * 10 + c.term === k)));
};

test('78기 학기 학점이 안내서 학점계와 같다', () => {
  for (const m of ['ir', 'biz', 'pol']) assert.deepEqual(credits(c78, m), [32, 16.5, 20.5, 22, 16.5, 18, 14.5], m);
  // 컴퓨터·AI 는 전공 표가 3-2에 3과목, 4-2에 1과목(전체 표와 다름) — 전공 표를 따른다.
  for (const m of ['cs', 'ai']) assert.deepEqual(credits(c78, m), [32, 16.5, 20.5, 22, 19.5, 18, 11.5], m);
  // 항공은 비행역학(군사학선택 필수)이 4-1, 나머지 공학은 4-2.
  assert.deepEqual(credits(c78, 'aero'), [32, 17.5, 19.5, 21, 17.5, 22, 10.5]);
  for (const m of ['space', 'mech', 'ee', 'sys']) assert.deepEqual(credits(c78, m), [32, 17.5, 19.5, 21, 17.5, 19, 13.5], m);
});

test('76·77기 학년 학점이 안내서와 같다', () => {
  for (const cur of [c76, c77]) {
    for (const { id } of cur.majors) {
      const [y1, a, b, c, d] = credits(cur, id);
      assert.equal(y1, 31, `${cur.cohort} ${id} 1학년`);
      assert.equal(a + b, ['cs', 'ee', 'aero', 'space', 'mech'].includes(id) ? 39 : 36, `${cur.cohort} ${id} 2학년`);
      assert.ok(c >= 18 && d >= 18, `${cur.cohort} ${id} 3학년`);
    }
  }
});

test('전공 42학점, 과목 id 중복 없음', () => {
  for (const cur of [c76, c77, c78]) {
    for (const { id } of cur.majors) {
      const list = coursesFor(cur, id);
      assert.equal(sum(list.filter((c) => c.area === 'major')), 42, `${cur.cohort} ${id}`);
      assert.equal(new Set(list.map((c) => c.id)).size, list.length, `${cur.cohort} ${id} id`);
    }
  }
});

test('학기 상태·계열변경', () => {
  assert.equal(gradeOf(77, 2027), 3);
  const now = { year: 2026, term: 2 };
  assert.equal(statusOf(77, { year: 2, term: 1 }, now), 'done');
  assert.equal(statusOf(77, { year: 2, term: 2 }, now), 'now');
  assert.equal(statusOf(77, { year: 3, term: 1 }, now), 'todo');
  assert.ok(coursesFor(c77, 'cs', 'hum').some((c) => c.id === 'x-linear'));
  assert.ok(!coursesFor(c77, 'cs', 'sci').some((c) => c.id === 'x-linear'));
  assert.equal(summarize(c77, coursesFor(c77, 'cs'), { year: 2026, term: 1 }, {}).total, 31);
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

test('교양선택 영역: 76~78기 목록 분할, 성적 기록으로 영역별 판정', () => {
  const by = Object.fromEntries(seedCurricula().map((c) => [c.cohort, c]));
  for (const c of Object.values(by)) assert.deepEqual(c.electiveAreas.flatMap((a) => a.courses), c.electives);
  assert.deepEqual(by[76].electiveAreas.map((a) => [a.courses[0], a.courses.at(-1)]),
    [['커뮤니케이션', '미디어영어'], ['공업수학Ⅱ', '비행역학'], ['언론과 미디어의 이해', '데이터 기반 수리적 모델링']]);
  assert.deepEqual(by[78].electiveAreas.map((a) => [a.courses[0], a.courses.at(-1)]),
    [['문학개론', 'Cross Cultural Communication'], ['공업수학Ⅱ', '우주천문학'], ['창의적 문제해결과 의사결정', '한국어 고급']]);
  const row = (courseName, grade = 'A0') => ({ courseName, grade });
  const got = electiveStatus(by[77], 'sci', [row('인문학과삶(철학)'), row('제2외국어1(독)'), row('항공기상', 'F'), row('알고리즘')]);
  assert.deepEqual(got.areas.map((a) => a.taken.length), [2, 0, 0]);
  assert.deepEqual([got.credits, got.need], [6, 12]);
});
