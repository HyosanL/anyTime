// 강의 CSV → 구조화 → 기존 DB 대조 플랜 → 적용.
// 흐름: parseCsvRows(결정적 파싱) → reconcile(기존 catalog와 대조: 과목 병합·분반 번호 잇기)
//      → admin-action 으로 적용.
// 2026-09 PDF/HWP → Gemini(AI) 경로 폐지 — 같은 파일을 다시 돌려도 매번 살짝 다른 결과가
// 나오는 문제(LLM 샘플링)가 프롬프트를 아무리 좁혀도 완전히 없어지지 않아, 결정적인 CSV
// 경로만 남겼다(functions/api/parse-syllabus.js 삭제 — GEMINI_API_KEY 시크릿 폐기는
// wrangler.toml 상단 주석 참고).
import { httpsCallable } from 'firebase/functions';
import { profKey, isPlaceholderProf } from './profname.js';
import { groupTimes } from './syllabusPlan.js';
import { unzip, sheetRows } from './exam.js';

const DAY_KO = { 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6, 일: 7 };

// 칸 규칙: 빈 칸(null)은 지금 값을 그대로 두고, '미정'·'-' 라고 쓰면('' · []) 지운다.
const CLEAR = /^(-|미정|없음)$/;

// ---------- 정규화 ----------
const cleanName = (s) => String(s || '').replace(/\s+/g, '').trim();
const cleanProf = (s) => {
  const first = String(s || '').split(/[,，]/)[0]; // 팀티칭이면 대표 1명
  const n = first.replace(/\s+/g, ' ').trim(); // 공백 축약(제거 아님) — 영문 이름 "Dan Kingyens" 유지
  // "신임교수"·"미정" 은 사람이 아니라 '아직 없다'는 표시다. 교수로 만들면 가짜 교수가
  // 교수 검색·강의평에 사람처럼 나온다 — 교수 미정(NULL)으로 둔다.
  if (!n) return null;
  return CLEAR.test(n) || isPlaceholderProf(n) ? '' : n;
};

function normRow(r) {
  const course = cleanName(r.course);
  const sectionNo = Number(r.sectionNo) || 1;
  if (!course) return null;
  const times = Array.isArray(r.times)
    ? r.times
        .map((t) => ({ day: Number(t.day) || DAY_KO[String(t.day)] || 0, period: Number(t.period) || 0 }))
        .filter((t) => t.day >= 1 && t.day <= 7 && t.period >= 1)
    : [];
  return {
    course,
    sectionNo,
    professor: cleanProf(r.professor),
    department: r.department ? String(r.department).trim() : null,
    times,
    room: r.room == null ? null : String(r.room).trim(),
    clearTimes: !!r.clearTimes,
    courseCode: r.courseCode ? String(r.courseCode).trim() : null,
  };
}

// ---------- 같은 과목 안에서 분반 정리 ----------
// 지금까지는 `과목|분반번호`로 묶었다. 그런데 편람은 교반 번호를 중복 인쇄한다 —
// 알고리즘·데이터마이닝·분사추진기관은 서로 다른 두 분반이 둘 다 '교반 1'로 찍혀 있었고,
// 번호로만 묶는 바람에 뒤에 온 분반이 통째로 사라졌다(2026-2 적재에서 5개 분반 유실).
//
// 그래서 신원을 '번호'가 아니라 '내용(시간)'으로 본다:
//   · 번호도 같고 시간도 같다  → 같은 분반이 여러 페이지에 반복 게재된 것 → 합친다.
//   · 번호는 같은데 시간이 다르다 → 서로 다른 분반이다 → 둘 다 살리고 번호를 새로 준다.
//   · 시간이 비어 있는 행은, 그 번호에 시간 있는 행이 딱 하나면 거기에 흡수시킨다(정보 보강).
const slotsKey = (r) => (r.times ?? []).map((t) => `${t.day}:${t.period}`).sort().join(',');

// 과목명·교수·시간이 완전히 같은 행은 번호가 달라도 같은 분반이다. 학년별로 표를
// 나눠 적는 편람은 여러 학년이 함께 듣는 교양선택 같은 과목을 그 표마다 그대로 되풀이해
// 싣는데(실측: 2026-2 학위교육운영계획서에서 "수학과미래산업" 한 과목이 8개 표에 토씨 하나
// 안 틀리고 반복 인쇄돼 있었다), 편람을 옮겨 적을 때 그 반복을 서로 다른 분반으로 세어
// 번호를 새로 매기기 쉽다. 번호만 보고 묶는 아래 1)단계는 이 경우를 못 잡는다(번호 자체가
// 다르므로) — 그래서 번호 이전에 내용으로 먼저 합친다. 시간이 비어 있는 행은 병합 근거가
// 없어 그대로 둔다.
//
// 신원 키에 강의실은 넣지 않는다 — 옮겨 적는 사람이 같은 반복 중 한 곳에서만 강의실을
// 놓쳐도(또는 다르게 적어도) 그 한 줄이 키를 깨 병합을 놓친다. 같은 교수가 같은 요일·교시
// 조합으로 같은 과목을 두 번 열 수는 없으니 과목+교수+시간만으로 이미 신원이 정해진다 —
// 버려지는 중복 행도 room/department 처럼 대표 행엔 없는 정보를 들고 있을 수 있어 버리기
// 전에 옮겨 담는다(dedupeSections() 의 fill() 과 같은 모양이라 여기로 뽑아 함께 쓴다).
function fillMissing(dst, src) {
  if (!dst.professor && src.professor) dst.professor = src.professor;
  if (!dst.department && src.department) dst.department = src.department;
  if (!dst.room && src.room) dst.room = src.room;
}

function mergeContentDuplicates(rows) {
  const byKey = new Map();
  const out = [];
  for (const r of rows) {
    const tk = slotsKey(r);
    if (!tk) { out.push(r); continue; }
    const key = `${r.course}|${r.professor ?? ''}|${tk}`;
    const prev = byKey.get(key);
    if (prev) { fillMissing(prev, r); continue; } // 완전히 같은 내용 — 먼저 나온 분반 번호로 대표 행 하나만 남긴다
    const copy = { ...r };
    byKey.set(key, copy);
    out.push(copy);
  }
  return out;
}

export function dedupeSections(rows) {
  rows = mergeContentDuplicates(rows);
  const fill = fillMissing;

  // 1) 과목|번호 로 모으고, 그 안에서 시간별로 나눈다.
  const groups = new Map();
  for (const r of rows) {
    const k = `${r.course}|${r.sectionNo}`;
    (groups.get(k) ?? groups.set(k, []).get(k)).push(r);
  }

  const out = [];
  for (const list of groups.values()) {
    const byTimes = new Map();
    for (const r of list) {
      const tk = slotsKey(r);
      const prev = byTimes.get(tk);
      if (!prev) byTimes.set(tk, { ...r });
      else fill(prev, r);
    }
    const timed = [...byTimes.keys()].filter((k) => k !== '');
    if (byTimes.has('') && timed.length === 1) {   // 시간 없는 행 → 유일한 시간 있는 행에 흡수
      fill(byTimes.get(timed[0]), byTimes.get(''));
      byTimes.delete('');
    }
    out.push(...byTimes.values());
  }

  // 2) 한 과목 안에서 번호가 겹치면 뒤엣것에 빈 번호를 준다(앞엣것은 편람 번호를 지킨다).
  //    새 번호를 고를 때 '다른 분반이 뒤에서 쓸 번호'는 피한다 — 1,1,2,3 에서 두 번째 1 에
  //    2 를 주면 진짜 2분반과 부딪힌다.
  const present = new Map();   // course → Set(편람에 등장한 모든 번호)
  for (const r of out) {
    (present.get(r.course) ?? present.set(r.course, new Set()).get(r.course)).add(r.sectionNo);
  }
  const used = new Map();      // course → Set(이번에 확정한 번호)
  for (const r of out) {
    const p = present.get(r.course);
    const u = used.get(r.course) ?? used.set(r.course, new Set()).get(r.course);
    if (!u.has(r.sectionNo)) { u.add(r.sectionNo); continue; }
    let n = 1;
    while (u.has(n) || p.has(n)) n++;
    r.sectionNo = n;
    u.add(n);
    p.add(n);
  }
  return out;
}

// ---------- CSV 소스: 표 CSV → rows ----------
// 헤더 인식(유연): 과목명/분반/담당교수/학과/강의시간/강의실. 그 외 열(학점·대상·비고 등)은 무시.
// 분반을 비우면 과목별 파일 등장 순서대로 1,2,3… 자동 부여(명시된 번호와 겹치지 않게).
// 강의시간은 "수1 수2 금1"(요일+교시), "수1-2"·"수1,2"·"수요일 1~2교시" 도 읽는다. 팀티칭 교수는 첫 1명만 사용.
const CSV_ALIASES = {
  course: ['과목명', '과목', 'course', 'name'],
  sectionNo: ['분반', 'section', '섹션'],
  professor: ['담당교수', '교수', 'professor', 'prof'],
  department: ['학과', '소속', 'department', 'dept'],
  times: ['강의시간', '시간', 'times', 'time'],
  room: ['강의실', '장소', 'room'],
};
// 코드 열은 이름 열과 헤더가 겹친다('과목코드'⊃'과목', '교수코드'⊃'교수') — 코드 열을 먼저 가려낸다.
const CODE_ALIASES = { profCode: ['교수코드', 'professorcode', 'profcode'], courseCode: ['과목코드', 'coursecode'] };

// RFC4180 유사: 따옴표/이스케이프("") 처리해 [행][열] 문자열 표를 만든다.
function parseCsvTable(text) {
  const s = String(text || '').replace(/^﻿/, '');
  const sep = s.split('\n', 1)[0].includes('\t') ? '\t' : ',';   // 엑셀에서 복사해 붙이면 탭
  const rows = [];
  let row = [];
  let field = '';
  let inQ = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function mapCsvHeader(header) {
  const idx = { course: -1, sectionNo: -1, professor: -1, department: -1, times: -1, room: -1, profCode: -1, courseCode: -1 };
  header.forEach((h, i) => {
    const key = String(h || '').replace(/\s+/g, '').toLowerCase();
    if (!key) return;
    for (const [field, aliases] of Object.entries(CODE_ALIASES)) {
      if (aliases.includes(key)) { if (idx[field] === -1) idx[field] = i; return; }
    }
    for (const [field, aliases] of Object.entries(CSV_ALIASES)) {
      if (idx[field] === -1 && aliases.some((a) => key.includes(a))) idx[field] = i;
    }
  });
  return idx;
}

// "수1-2 금1" → { slots: [{day,period}], bad: 못 읽고 남은 글자 }
export function parseTimes(str) {
  const slots = [];
  const bad = String(str || '').replace(/[～〜–—]/g, '-').replace(/요일|교시/g, '')
    .replace(/([월화수목금토일])\s*(\d+(?:\s*-\s*\d+|\s*~\s*\d+)?(?:\s*[,·.]\s*\d+(?:\s*[-~]\s*\d+)?)*)/g, (m, d, list) => {
      for (const part of list.split(/[,·.]/)) {
        const [a, b = a] = part.split(/[-~]/).map(Number);
        if (a < 1 || b < a || b > 15) return m;
        for (let p = a; p <= b; p++) slots.push({ day: DAY_KO[d], period: p });
      }
      return ' ';
    })
    .replace(/[\s,·/;]+/g, '');
  return { slots, bad };
}

// 파일 → 표. 엑셀(.xlsx/.cell)도 그대로 받고, CSV 는 UTF-8 이 아니면 한글 엑셀의 CP949 로 읽는다.
export async function readSheet(buf) {
  const bytes = new Uint8Array(buf);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return sheetRows(await unzip(buf));
  try { return parseCsvTable(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { return parseCsvTable(new TextDecoder('euc-kr').decode(bytes)); }
}

// 표(또는 붙여넣은 글) → { rows, periods, errors: ['3행: …'], ignored: [읽지 않은 열] }
// errors 가 하나라도 있으면 올리지 않는다 — 못 읽은 칸을 조용히 버리지 않기 위해서다.
export function parseCsvRows(input) {
  const table = Array.isArray(input) ? input : parseCsvTable(input);
  const out = { rows: [], periods: [], errors: [], ignored: [] };
  const comment = (r) => /^\s*#/.test(r[0] ?? '');
  const hi = table.findIndex((r) => !comment(r) && r.some((c) => /과목|course/i.test(c)));
  const idx = hi < 0 ? null : mapCsvHeader(table[hi]);
  if (!idx || idx.course < 0) {
    out.errors.push('\'과목명\' 열이 없습니다. 양식을 내려받아 그 첫 줄 아래에 적어 주세요.');
    return out;
  }
  const mapped = new Set(Object.values(idx));
  out.ignored = table[hi].filter((h, i) => String(h).trim() && !mapped.has(i)).map((h) => String(h).trim());
  const get = (r, k) => (idx[k] >= 0 ? String(r[idx[k]] ?? '').trim() : '');

  const prelim = [];
  table.forEach((r, i) => {
    if (i <= hi || comment(r) || !r.some((c) => String(c).trim())) return;
    const fail = (m) => out.errors.push(`${i + 1}행: ${m}`);
    const course = cleanName(get(r, 'course'));
    if (!course) { fail('과목명이 비어 있습니다.'); return; }
    const sectionRaw = get(r, 'sectionNo').replace(/\s*분반$/, '');
    if (sectionRaw && !/^[1-9]\d?$/.test(sectionRaw)) fail(`분반 '${sectionRaw}' — 1~99 숫자로 적거나 비워 두세요.`);
    const timeText = get(r, 'times');
    const clearTimes = CLEAR.test(timeText);
    const { slots, bad } = clearTimes ? { slots: [], bad: '' } : parseTimes(timeText);
    if (bad) fail(`강의시간 '${timeText}' — '수1-2 금1' 처럼 적어 주세요.`);
    const room = get(r, 'room');
    prelim.push({
      course,
      sectionRaw,
      professor: get(r, 'professor'),
      department: get(r, 'department') || null,
      times: slots,
      clearTimes,
      room: !room ? null : CLEAR.test(room) ? '' : room,
      courseCode: get(r, 'courseCode') || null,
    });
  });
  if (!prelim.length && !out.errors.length) out.errors.push('적은 과목이 없습니다.');

  // 분반 자동 부여: 명시된 번호를 먼저 예약한 뒤, 빈 칸에 과목별로 빈 최소 번호 채움.
  const used = new Map();
  const setOf = (c) => used.get(c) ?? used.set(c, new Set()).get(c);
  for (const p of prelim) { const n = Number(p.sectionRaw); if (p.sectionRaw && n > 0) setOf(p.course).add(n); }
  const nextFree = (c) => { const s = setOf(c); let n = 1; while (s.has(n)) n += 1; s.add(n); return n; };

  const rows = prelim.map((p) => normRow({
    ...p,
    sectionNo: Number(p.sectionRaw) > 0 ? Number(p.sectionRaw) : nextFree(p.course),
  })).filter(Boolean);
  // 사람이 분반 번호를 겹쳐 적어도 분반이 사라지지 않게 같은 그물을 통과시킨다.
  out.rows = dedupeSections(rows);
  return out;
}

// 열: 이름 열은 사람이 읽는 값, 코드 열(과목코드)은 기존 DB 와 정확히 이어 주는 값 — 코드가 있으면 코드를 믿는다.
export const CSV_HEADER = '과목명,분반,담당교수,학과,강의시간,강의실,과목코드';
export const CSV_TEMPLATE = [
  CSV_HEADER,
  '# 과목명만 필수. 빈 칸은 지금 값을 그대로 두고 / 미정 이라고 쓰면 지웁니다. # 으로 시작하는 줄은 읽지 않습니다.',
  '# 시간 예: 수1-2 금1 / 과목코드는 고치지 마세요.',
  '# 예) 기초물리학및실험,1,홍길동,,수1-2 금1,403,',
].join('\n');

// 기존 DB 의 한 학기 분반 → 업로드 양식과 같은 CSV. 새 편람 CSV 를 이것과 나란히 비교해
// 과목명·교수명 표기를 맞춘 뒤 올리면(매칭 실패로 과목이 새로 생기는 일을 막는다) 된다.
const DAY_NAME = ['', '월', '화', '수', '목', '금', '토', '일'];
export function exportCatalogCsv(catalog, year, term) {
  const courseName = new Map((catalog?.courses ?? []).map((c) => [c.code, c]));
  const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = (catalog?.sections ?? [])
    .filter((s) => Number(s.year) === year && Number(s.term) === term)
    .map((s) => {
      const c = courseName.get(s.courseCode);
      const ts = s.sectionTimes ?? [];
      const times = ts.map((t) => `${DAY_NAME[t.dayOfWeek] ?? ''}${t.startPeriod}${t.endPeriod > t.startPeriod ? `-${t.endPeriod}` : ''}`).join(' ');
      const rooms = new Set(ts.map((t) => t.room).filter(Boolean));   // 시간마다 다르면 비워 둔다(=그대로)
      return [c?.name ?? s.courseCode, s.sectionNo, s.professorName ?? '', c?.department ?? '', times, rooms.size === 1 ? [...rooms][0] : '', s.courseCode];
    })
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'ko') || a[1] - b[1]);
  return [CSV_HEADER, ...rows.map((r) => r.map((v) => q(String(v))).join(','))].join('\n');
}

// ---------- 기존 분반 대조 ----------
// 분반의 신원은 (과목, 연도, 학기, 분반번호)인데, 분반번호는 소스마다 다르게 매겨진다 —
// CSV 는 분반칸이 비면 등장순으로 1,2,3… 을 자동 부여하고, 편람 PDF 는 실제 교반 번호(3,4…)를 쓴다.
// 같은 학기를 두 소스로 적재하면 번호만 달라 PK 가 갈리고, 화면엔 똑같은 분반이 두 벌 남는다.
// 그래서 번호를 믿지 않고 내용(강의시간 + 담당교수)으로 기존 분반을 먼저 찾아 그 번호를 물려받는다.
const timesKey = (blocks) => [...(blocks ?? [])].map((b) => `${b.day}:${b.start}-${b.end}`).sort().join(',');

// 이 학기 기존 분반: courseCode → [{ sectionNo, professorName, aud, key(시간), times[{day,start,end,room}] }]
function existingSections(catalog, year, term) {
  const byCourse = new Map();
  for (const s of catalog?.sections ?? []) {
    if (Number(s.year) !== year || Number(s.term) !== term) continue;
    const times = (s.sectionTimes ?? []).map((t) => ({ day: t.dayOfWeek, start: t.startPeriod, end: t.endPeriod, room: t.room ?? null }));
    const list = byCourse.get(s.courseCode) ?? byCourse.set(s.courseCode, []).get(s.courseCode);
    list.push({ sectionNo: s.sectionNo, professorName: s.professorName ?? null, key: timesKey(times), times });
  }
  return byCourse;
}

const commonRoom = (times) => {
  const rooms = new Set(times.map((t) => t.room).filter(Boolean));
  return rooms.size === 1 ? [...rooms][0] : null;
};
const sameTimes = (a, b) => timesKey(a) === timesKey(b)
  && a.every((t) => b.some((u) => u.day === t.day && u.start === t.start && u.room === t.room));

// 파일의 한 분반을 지금 값 위에 겹친다(빈 칸은 그대로). 결과가 곧 저장되는 값이고,
// status('new'|'changed'|'same')와 prev 는 검토 화면이 무엇이 바뀌는지 보여주는 근거다.
function mergeSection(s, old) {
  const before = old?.times ?? [];
  const roomAt = (t) => before.find((o) => o.day === t.day && o.start <= t.end && o.end >= t.start)?.room ?? commonRoom(before);
  const base = s.clearTimes ? [] : s.times.length ? s.times : before;
  const times = base.map((t) => ({ day: t.day, start: t.start, end: t.end, room: (s.room ?? roomAt(t)) || null }));
  const professorName = (s.professorName ?? old?.professorName) || null;
  const changed = !!old && (professorName !== old.professorName || !sameTimes(times, before));
  return {
    sectionNo: s.sectionNo, planNo: s.planNo, reused: !!old, professorName, times,
    room: commonRoom(times), roomLost: !!s.room && !times.length,
    status: !old ? 'new' : changed ? 'changed' : 'same',
    prev: changed ? { professorName: old.professorName, times: before, room: commonRoom(before) } : null,
  };
}

// 계획 분반에 최종 분반번호를 부여한다. 반환: { sections, claimed(이번 적용이 차지하는 기존 번호) }
function assignSectionNos(planned, pool) {
  const taken = new Set();    // 이번 계획이 확정한 번호
  const claimed = new Set();  // 이번 적용이 차지(재사용/덮어쓰기)하는 기존 분반 번호
  const hits = new Map();     // 계획 분반 → 이어받는 기존 분반
  const out = planned.map((s) => ({ ...s, planNo: s.sectionNo }));

  // 1) 내용 매칭 — 시간이 같은 기존 분반의 번호를 물려받는다(교수까지 같으면 우선).
  //    번호가 이미 같으면 그대로 두는 것도 '매칭'이다 — 같은 파일을 두 번 적용해도 제자리에 덮어쓴다.
  for (const s of out) {
    const key = timesKey(s.times);
    if (!key) continue;
    const cands = pool.filter((e) => !claimed.has(e.sectionNo) && e.key === key);
    if (!cands.length) continue;
    const hit = (s.professorName && cands.find((e) => e.professorName === s.professorName))
      || cands.find((e) => e.sectionNo === s.planNo) || cands[0];
    s.sectionNo = hit.sectionNo;
    hits.set(s, hit);
    taken.add(hit.sectionNo);
    claimed.add(hit.sectionNo);
  }

  // 2) 나머지는 계획 번호 그대로 — 같은 번호의 기존 분반을 고친다.
  //    단 1)이 이미 가져간 번호와 부딪힐 때만, 살아남을 기존 분반까지 피해 빈 번호로 민다.
  const survivors = new Set(pool.filter((e) => !claimed.has(e.sectionNo)).map((e) => e.sectionNo));
  const poolByNo = new Map(pool.map((e) => [e.sectionNo, e]));
  for (const s of out) {
    if (hits.has(s)) continue;
    let n = s.planNo;
    if (taken.has(n)) { n = 1; while (taken.has(n) || survivors.has(n)) n += 1; }
    s.sectionNo = n;
    const hit = poolByNo.get(n);
    if (hit && !claimed.has(n)) hits.set(s, hit);
    taken.add(n);
    claimed.add(n);
    survivors.delete(n);
  }
  return { sections: out.map((s) => mergeSection(s, hits.get(s))), claimed };
}

// ---------- 대조(reconcile): 기존 catalog와 비교 ----------
// catalog: { course[], professor[], section[], section_time[] }
// 과목 이름 근접매칭 — 정규화된 '구간' 완전일치만 후보로 올린다. 편집거리(오타 유사도)는 쓰지 않는다:
//   체육(럭비) ↔ 럭비            → 매칭(괄호 안/앞이 기존 과목명과 통째로 일치)
//   항공체력관리론 ↔ 항공우주체력관리론 → 매칭 안 함(공유 구간 없음; 실제로 3학년/1학년 다른 과목)
// 안전을 위해 '한쪽의 구간(base/paren)이 다른쪽 전체(full)와 정확히 같을 때'만 후보로 본다.
// (base끼리 비교하면 체육(럭비)·체육(축구)가 서로 묶여 버린다 — 그래서 항상 상대의 full 과만 맞춘다.)
function courseNameKeys(name) {
  const norm = (s) => (s || '')
    .normalize('NFC')
    .replace(/[［【〔]/g, '(').replace(/[］】〕]/g, ')')   // 대괄호류 → 소괄호
    .replace(/\s+/g, '')
    .toLowerCase();
  const str = String(name ?? '');
  const parenRaw = (str.match(/\(([^()]+)\)/) || [])[1] || '';  // 첫 괄호 내용
  const baseRaw = str.split('(')[0];                            // 첫 괄호 앞
  return { full: norm(str), base: norm(baseRaw), paren: norm(parenRaw) };
}
function courseNamesRelated(a, b) {
  if (!a.full || !b.full) return false;
  if (a.full === b.full) return true;
  if (a.paren && a.paren === b.full) return true;
  if (a.base && a.base === b.full) return true;
  if (b.paren && b.paren === a.full) return true;
  if (b.base && b.base === a.full) return true;
  return false;
}

// choices: 관리자가 고른 과목 연결 { 파일 과목명: 과목코드 | null(새 과목) }
export function reconcile(rows, periods, catalog, year, term, choices = {}) {
  const courses = catalog?.courses ?? [];
  const sections = catalog?.sections ?? [];

  const notes = [];
  const badCodes = new Set();
  const courseByCode = new Map(courses.map((c) => [c.code, c]));
  rows = rows.map((r) => {
    if (!r.courseCode) return r;
    const c = courseByCode.get(r.courseCode);
    if (c) return { ...r, course: c.name };
    badCodes.add(`과목코드 ${r.courseCode}`);
    return r;
  });
  if (badCodes.size) notes.push(`DB에 없는 코드는 무시하고 이름으로 찾았어요: ${[...badCodes].join(', ')}`);

  const courseByName = new Map();
  for (const c of courses) if (!courseByName.has(c.name)) courseByName.set(c.name, c);
  // 띄어쓰기·대소문자만 다른 교수 이름은 이미 등록된 표기로 맞춘다("유 훈" → "유훈").
  const known = new Map(sections.filter((s) => s.professorName).map((s) => [profKey(s.professorName), s.professorName]));
  const rws = rows.map((r) => (r.professor ? { ...r, professor: known.get(profKey(r.professor)) ?? r.professor } : r));

  // 과목별 그룹
  const courseGroups = new Map();
  for (const r of rws) {
    const g = courseGroups.get(r.course) ?? courseGroups.set(r.course, { name: r.course, sections: new Map() }).get(r.course);
    const sec = g.sections.get(r.sectionNo) ?? g.sections.set(r.sectionNo, { sectionNo: r.sectionNo, professor: r.professor, slots: [], room: r.room, clearTimes: r.clearTimes }).get(r.sectionNo);
    if (!sec.professor && r.professor) sec.professor = r.professor;
    if (!sec.room && r.room) sec.room = r.room;
    g.department ??= r.department;
    sec.slots.push(...r.times);
  }

  // 과목 플랜 — 기존 분반과 내용 대조해 분반번호를 물려받는다(소스별 번호 차이로 인한 중복 방지).
  const existing = existingSections(catalog, year, term);
  const claimedByCourse = new Map(); // course_code → Set(이번 적용이 차지하는 기존 분반번호)

  // 파일 과목명 → 기존 과목 매칭. 이름이 정확히 같으면 'match', 정규화 구간이 통째로 맞으면 'similar'
  //  (후보 1개, 자동이지만 관리자가 확인) / 'ambiguous'(후보 여럿, 관리자가 고름) / 'create'(신규).
  const existingCourseKeys = courses.map((c) => ({ course: c, keys: courseNameKeys(c.name) }));
  function matchCourse(name) {
    if (name in choices) {
      return { code: choices[name], action: choices[name] ? 'linked' : 'create', candidates: matchByName(name).candidates };
    }
    return matchByName(name);
  }
  function matchByName(name) {
    const exact = courseByName.get(name);
    if (exact) return { code: exact.code, action: 'match', candidates: [] };
    const k = courseNameKeys(name);
    const near = existingCourseKeys.filter((e) => courseNamesRelated(k, e.keys));
    const candidates = near.map((e) => ({
      code: e.course.code, name: e.course.name, department: e.course.department ?? null,
      sectionCount: existing.get(e.course.code)?.length ?? 0,
    }));
    if (candidates.length === 1) return { code: candidates[0].code, action: 'similar', candidates };
    if (candidates.length > 1) return { code: null, action: 'ambiguous', candidates };
    return { code: null, action: 'create', candidates: [] };
  }

  const courseList = [...courseGroups.values()].map((g) => {
    const m = matchCourse(g.name);
    const planned = [...g.sections.values()]
      .sort((a, b) => a.sectionNo - b.sectionNo)
      .map((s) => ({ sectionNo: s.sectionNo, professorName: s.professor, times: groupTimes(s.slots), room: s.room, clearTimes: s.clearTimes }));
    const pool = m.code ? (existing.get(m.code) ?? []) : [];
    const { sections: assigned, claimed } = assignSectionNos(planned, pool);
    if (m.code) claimedByCourse.set(m.code, claimed);
    return {
      name: g.name,
      department: g.department ?? null,
      code: m.code,
      action: m.action,            // 'match' | 'similar' | 'ambiguous' | 'create'
      candidates: m.candidates,    // [{ code, name, department, sectionCount }]
      include: true,
      sections: assigned,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'ko'));

  // 편람에 없는 기존 분반(= 이번 적용이 건드리지 않는 이 학기 분반). 지난 적재의 찌꺼기·중복이 여기 잡힌다.
  const courseNameByCode = new Map(courses.map((c) => [c.code, c.name]));
  const stale = [];
  for (const [code, list] of existing) {
    const claimed = claimedByCourse.get(code) ?? new Set();
    for (const e of list) {
      if (claimed.has(e.sectionNo)) continue;
      stale.push({
        courseCode: code,
        courseName: courseNameByCode.get(code) ?? code,
        sectionNo: e.sectionNo,
        professorName: e.professorName,
        times: e.times,
      });
    }
  }
  stale.sort((a, b) => a.courseName.localeCompare(b.courseName, 'ko') || a.sectionNo - b.sectionNo);

  const conflicts = findProfConflicts({ courses: courseList });

  // 전 생도 공통 비수업 시간 — 이 파일에서 '어떤 분반도 열리지 않는' 요일×교시.
  // 이름(생도대·군사훈련·공통연구…)은 이미 저장된 값(catalog.commonBlocks)에서 이어받는다
  // (예전엔 편람 PDF 의 주간 격자에서 자동으로 읽어 왔지만, 그 경로가 CSV 전용으로 바뀌며
  // 격자 좌표 자체가 없다 — 관리자가 화면에서 이름을 채운다).
  const periodNos = (periods.length ? periods.map((p) => p.no) : (catalog.periods ?? []).map((p) => p.no))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  const commonBlocks = deriveCommonBlocks(courseList, periodNos, catalog, year, term);

  const reusedSections = courseList.reduce((n, c) => n + c.sections.filter((s) => s.reused).length, 0);
  // 이번 파일 이전에 그 학기에 이미 있던 분반 수의 근사치(재사용됨 + 이 파일에 없음).
  // 번호만 같아 편람 기준으로 덮어쓴 분반은 양쪽에 잡히지 않아 정확한 합은 아니지만,
  // '연도·학기를 잘못 입력했거나 파일 일부만 분석됐다'는 경고를 띄우기엔 충분하다.
  const existingApprox = reusedSections + stale.length;
  // 이미 등록된 분반 대부분이 이 파일에서 안 잡혔다 — 연도/학기 오타이거나 파싱이 일부만 됐다는 신호.
  const semesterLooksOff = existingApprox >= 10 && stale.length / existingApprox > 0.5;

  return {
    year, term,
    periods, includePeriods: periods.length > 0,
    courses: courseList,
    notes,                       // 코드 무시 등 올릴 때 알려 줄 일반 안내(문자열 목록)
    conflicts,                   // 같은 교수·같은 교시 — 파싱 오류 신호. 적용은 막지 않고 보여만 준다.
    stale,   // 삭제는 화면에서 항목별로 골라야만(체크박스) 일어난다 (생도 시간표에 담긴 분반이 CASCADE 로 함께 사라짐)
    semesterLooksOff,             // 연도·학기 오입력 의심 — UI 가 눈에 띄는 경고를 띄운다.
    commonBlocks,                // [{ day, start, end, label }] — 이미 저장된 이름을 이어받고, 없으면 빈 채로
    periodNos,
    stats: {
      courses: courseList.length,
      newCourses: courseList.filter((c) => c.action === 'create').length,
      similarCourses: courseList.filter((c) => c.action === 'similar').length,     // 비슷한 이름으로 기존 과목에 이어붙임 — 확인 필요
      ambiguousCourses: courseList.filter((c) => c.action === 'ambiguous').length, // 후보 여럿 — 관리자가 골라야 함
      reusedSections,
      newSections: courseList.reduce((n, c) => n + c.sections.filter((s) => s.status === 'new').length, 0),
      changedSections: courseList.reduce((n, c) => n + c.sections.filter((s) => s.status === 'changed').length, 0),
      staleSections: stale.length,
      conflicts: conflicts.length,
      commonBlocks: commonBlocks.length,
    },
  };
}

// ---------- 전 생도 공통 비수업 시간 ----------
// 편람에서 '어떤 분반도 열리지 않는' 요일×교시 = 생도대시간·군사훈련·자율선택형교과 …
// (2026-2 편람 기준: 화3·4, 화7·8, 목7·8, 금5~8 이 통째로 비어 있다)
// 시간표 마법사가 이 시간을 '빈 시간(공강교시)'으로 세지 않는 근거가 된다 — 원래 수업이
// 없는 시간이므로. 시각은 이렇게 자동으로 나오고, 이름만 관리자가 붙인다.
// 이미 붙여 둔 이름(catalog.commonBlocks)이 있으면 그대로 이어받는다(재적용해도 안 지워짐).
export function deriveCommonBlocks(courseList, periodNos, catalog, year, term) {
  if (!periodNos.length) return [];
  const used = new Set();
  for (const c of courseList) {
    if (c.include === false) continue;
    for (const s of c.sections ?? []) {
      for (const b of s.times ?? []) {
        for (let p = b.start; p <= b.end; p++) used.add(`${b.day}-${p}`);
      }
    }
  }
  if (!used.size) return [];   // 파싱 결과가 비면 유도하지 않는다(전 시간이 '비수업'이 되어 버린다)

  // 이름은 이미 저장된 common_block(관리자가 손으로 붙인 이름)에서 이어받는다 — 교시 단위로
  // 펼쳐 두고 새 블록에 이어 붙인다.
  const prev = {};
  for (const b of catalog.commonBlocks ?? []) {
    if (b.year !== year || b.term !== term) continue;
    for (let p = b.startPeriod; p <= b.endPeriod; p++) prev[`${b.dayOfWeek}-${p}`] = b.label;
  }

  const out = [];
  const covered = new Set();
  for (let d = 1; d <= 5; d++) {          // 평일만 — 주말은 원래 수업이 없다
    let run = null;
    periodNos.forEach((p, i) => {
      if (used.has(`${d}-${p}`)) { run = null; return; }
      covered.add(`${d}-${p}`);
      const label = prev[`${d}-${p}`] ?? '';
      // 이어진 칸이라도 이름이 다르면 다른 블록으로 끊는다(생도대시간 ↔ 군사훈련).
      if (run && run.lastIdx === i - 1 && run.label === label) { run.end = p; run.lastIdx = i; return; }
      run = { day: d, start: p, end: p, label, lastIdx: i };
      out.push(run);
    });
  }

  // 관리자가 손으로 등록해 둔 블록은 그대로 이어받는다.
  // 자동 유도는 '개설 분반 0개'만 잡으므로, 월7·8·수7·8 처럼 자율선택형교과(체육)가 열려 있는
  // 시간은 절대 못 찾는다 — 관리자가 직접 넣은 것을 편람을 다시 올렸다고 날려서는 안 된다.
  for (const b of catalog.commonBlocks ?? []) {
    if (b.year !== year || b.term !== term) continue;
    if (covered.has(`${b.dayOfWeek}-${b.startPeriod}`)) continue;   // 자동 유도가 이미 덮음
    out.push({ day: b.dayOfWeek, start: b.startPeriod, end: b.endPeriod, label: b.label, manual: true });
  }

  return out
    .map(({ day, start, end, label, manual }) => ({ day, start, end, label, manual: !!manual }))
    .sort((a, b) => a.day - b.day || a.start - b.start);
}

// ---------- 검토: 같은 교수, 같은 시간 ----------
// 한 교수가 같은 요일·교시에 두 분반을 동시에 가르칠 수는 없다. 편람 표에서 같은 시간대에
// 나란히 열린 분반(영어회화 4·5·6분반이 모두 목1교시, 교수만 다름)을 CSV로 옮겨 적을 때
// 교수 이름을 한 사람에게 몰아 적기 쉽다 — 여기서 결정적으로 잡아 관리자에게 보여준다.
// 적용을 막지는 않는다 — 두 분반이 실제로 합반 수업일 여지가 있어 판단은 사람이 한다.
export function findProfConflicts(plan) {
  const slots = new Map(); // "교수|요일|교시" → { professorName, day, period, sections[] }
  for (const c of plan?.courses ?? []) {
    if (c.include === false) continue;
    for (const s of c.sections ?? []) {
      if (!s.professorName) continue;
      for (const b of s.times ?? []) {
        for (let p = b.start; p <= b.end; p++) {
          const k = `${s.professorName}|${b.day}|${p}`;
          const slot = slots.get(k)
            ?? slots.set(k, { professorName: s.professorName, day: b.day, period: p, sections: [] }).get(k);
          slot.sections.push({ courseName: c.name, sectionNo: s.sectionNo });
        }
      }
    }
  }
  return [...slots.values()]
    .filter((s) => s.sections.length > 1)
    .sort((a, b) =>
      a.professorName.localeCompare(b.professorName, 'ko') || a.day - b.day || a.period - b.period);
}

// ---------- 적용 ----------
async function callAdmin(action, payload) {
  const { functions } = await import('../firebase');   // 파서를 node --test 에서 부를 수 있게 늦게 부른다
  let data;
  try {
    ({ data } = await httpsCallable(functions, 'adminAction')({ action, payload }));
  } catch (e) {
    throw new Error(e.code || e.message || 'adminAction 실패');
  }
  if (data?.status && data.status !== 'OK') throw new Error(data.status);
  return data;
}

// deleteStale: plan.stale 중 관리자가 직접 골라 삭제하기로 한 것만(전부/일부/없음 — 화면 체크박스가
// 항목별로 고른다. "이 학기를 통째로 대체" 같은 전체삭제 스위치는 없다 — 개설 시간이 바뀌어 번호만
// 새로 잡힌 분반과 진짜 폐강된 분반을 구분하는 건 사람만 할 수 있다).
export async function applyPlan(plan, { onProgress, deleteStale = [] } = {}) {
  // 1) 교시
  await callAdmin('apply_syllabus_meta', {
    year: plan.year,
    term: plan.term,
    periods: plan.includePeriods ? plan.periods : [],
  });

  // 2) 과목 배치 적용
  const courses = plan.courses.filter((c) => c.include !== false);
  let totalC = 0;
  let totalS = 0;
  let done = 0;
  const BATCH = 12;
  for (let i = 0; i < courses.length; i += BATCH) {
    const batch = courses.slice(i, i + BATCH).map((c) => ({
      name: c.name, code: c.code, create: c.code == null, department: c.department,
      sections: c.sections.map((s) => ({
        sectionNo: s.sectionNo,
        professorName: s.professorName ?? null,
        times: s.times,
      })),
    }));
    // eslint-disable-next-line no-await-in-loop
    const r = await callAdmin('apply_syllabus_courses', { year: plan.year, term: plan.term, courses: batch });
    totalC += r.courses || 0;
    totalS += r.sections || 0;
    done += batch.length;
    onProgress?.(done, courses.length);
  }

  // 3) (선택) 관리자가 항목별로 고른 기존 분반만 삭제 — 지난 적재의 중복·찌꺼기 청소.
  //    제외(체크 해제)한 과목의 분반은 이번에 다시 쓰이지도 않았으므로 건드리지 않는다.
  let removed = null;
  if (deleteStale.length) {
    const excluded = new Set(plan.courses.filter((c) => c.include === false && c.code).map((c) => c.code));
    const list = deleteStale
      .filter((s) => !excluded.has(s.courseCode))
      .map((s) => ({ courseCode: s.courseCode, sectionNo: s.sectionNo }));
    if (list.length) {
      const r = await callAdmin('delete_sections', { year: plan.year, term: plan.term, sections: list });
      removed = { sections: r.removed || 0, entries: r.entries || 0 };
    }
  }

  // 4) 전 생도 공통 비수업 시간의 이름(생도대시간·군사훈련…). 이름을 붙인 것만 저장한다.
  //    그 학기 것을 통째로 교체하므로 재적용해도 중복되지 않는다.
  const blocks = (plan.commonBlocks ?? []).filter((b) => String(b.label ?? '').trim());
  const named = await callAdmin('apply_common_blocks', {
    year: plan.year, term: plan.term, blocks,
  });

  return { courses: totalC, sections: totalS, removed, blocks: named?.blocks ?? 0 };
}
