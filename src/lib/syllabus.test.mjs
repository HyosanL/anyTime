import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsvRows, parseTimes, readSheet, reconcile, exportCatalogCsv, CSV_TEMPLATE } from './syllabus.js';
import { sheetRows } from './exam.js';

const catalog = {
  courses: [{ code: 'C1', name: '물리', department: null }],
  periods: [{ no: 1 }, { no: 2 }, { no: 3 }],
  sections: [{ courseCode: 'C1', year: 2026, term: 2, sectionNo: 1, professorName: '홍길동',
    sectionTimes: [{ dayOfWeek: 1, startPeriod: 1, endPeriod: 2, room: '403' }, { dayOfWeek: 3, startPeriod: 1, endPeriod: 1, room: '501' }] }],
};
const HEAD = '과목명,분반,담당교수,학과,강의시간,강의실,과목코드';
const plan = (line, cat = catalog) => {
  const r = parseCsvRows(`${HEAD}\n${line}`);
  assert.deepEqual(r.errors, []);
  return reconcile(r.rows, [], cat, 2026, 2).courses[0].sections[0];
};

test('시간은 사람이 적는 여러 모양을 읽고, 못 읽으면 남긴다', () => {
  const want = parseTimes('월1-2 수3').slots;
  for (const s of ['월1,2 수3', '월요일 1~2교시, 수 3교시', '월1·2/수3']) assert.deepEqual(parseTimes(s), { slots: want, bad: '' }, s);
  for (const s of ['월1 2', '월요', '월2-1', '월99', '1교시']) assert.ok(parseTimes(s).bad, s);
});

test('양식 검증: 열 이름·분반·시간을 행 번호와 함께 알려 준다', () => {
  assert.match(parseCsvRows('이름,교수\n물리,홍').errors[0], /과목명/);
  const r = parseCsvRows(`${HEAD}\n물리,A,,,월요,,\n,1,홍,,,,`);
  assert.deepEqual(r.errors.map((e) => e.slice(0, 3)), ['2행:', '2행:', '3행:']);
  assert.match(parseCsvRows(CSV_TEMPLATE).errors[0], /적은 과목이 없습니다/);
  assert.equal(parseCsvRows('과목명\t담당교수\n물리\t홍').rows[0].professor, '홍');
});

test('빈 칸은 그대로 두고 미정은 지운다', () => {
  const same = plan('물리,1,,,,,');
  assert.equal(same.status, 'same');
  assert.deepEqual([same.professorName, same.times.map((t) => t.room)], ['홍길동', ['403', '501']]);
  const room = plan('물리,1,,,,601,');
  assert.deepEqual([room.status, room.times.map((t) => t.room)], ['changed', ['601', '601']]);
  const clear = plan('물리,1,미정,,,-,');
  assert.deepEqual([clear.professorName, clear.times.map((t) => t.room)], [null, [null, null]]);
  assert.deepEqual(plan('물리,1,,,미정,,').times, []);
  assert.equal(plan('화학,1,,,월1,,').status, 'new');
});

test('내려받은 현재 자료를 그대로 올리면 아무것도 안 바뀐다', () => {
  const r = parseCsvRows(exportCatalogCsv(catalog, 2026, 2));
  assert.deepEqual(r.errors, []);
  assert.equal(reconcile(r.rows, [], catalog, 2026, 2).courses[0].sections[0].status, 'same');
});

test('과목 연결을 고르면 그 과목의 지금 값 위에 다시 겹친다', () => {
  const { rows } = parseCsvRows(`${HEAD}\n기초물리,1,,,,601,,`);
  const s = reconcile(rows, [], catalog, 2026, 2, { 기초물리: 'C1' }).courses[0].sections[0];
  assert.deepEqual([s.status, s.professorName, s.times.length], ['changed', '홍길동', 2]);
});

test('CP949 CSV 와 엑셀 파일도 읽는다', async () => {
  // '과목명\n물리' 를 CP949 로 적은 바이트
  const cp949 = Uint8Array.from([0xb0, 0xfa, 0xb8, 0xf1, 0xb8, 0xed, 0x0a, 0xb9, 0xb0, 0xb8, 0xae]);
  assert.deepEqual(await readSheet(cp949.buffer), [['과목명'], ['물리']]);
});

test('엑셀 시트는 행 번호를 지키며 표가 된다', () => {
  const rows = sheetRows({
    'xl/sharedStrings.xml': '<sst><si><t>과목명</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><c r="A1" t="s"><v>0</v></c><c r="B3"><v>2</v></c></worksheet>',
  });
  assert.deepEqual(rows, [['과목명'], [], ['', '2']]);
});
