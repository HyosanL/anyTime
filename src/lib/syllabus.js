// 강의 CSV → 구조화 → 기존 DB 대조 플랜 → 적용.
// 흐름: parseCsvRows(결정적 파싱) → reconcile(기존 catalog와 대조: 과목 병합/교수 매칭·동명이인)
//      → admin-action 으로 적용.
// 2026-09 PDF/HWP → Gemini(AI) 경로 폐지 — 같은 파일을 다시 돌려도 매번 살짝 다른 결과가
// 나오는 문제(LLM 샘플링)가 프롬프트를 아무리 좁혀도 완전히 없어지지 않아, 결정적인 CSV
// 경로만 남겼다(functions/api/parse-syllabus.js 삭제 — GEMINI_API_KEY 시크릿 폐기는
// wrangler.toml 상단 주석 참고).
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import { profKey, isSubName, isPlaceholderProf } from './profname';
import { isFillableSection } from './syllabusPlan';
import { parseAud, audToCsv, unionAud } from './aud';

export { isFillableSection };

const DAY_KO = { 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6, 일: 7 };

// ---------- 정규화 ----------
const cleanName = (s) => String(s || '').replace(/\s+/g, '').trim();
const cleanProf = (s) => {
  const first = String(s || '').split(/[,，]/)[0]; // 팀티칭이면 대표 1명
  const n = first.replace(/\s+/g, ' ').trim(); // 공백 축약(제거 아님) — 영문 이름 "Dan Kingyens" 유지
  // "신임교수"·"미정" 은 사람이 아니라 '아직 없다'는 표시다. 교수로 만들면 가짜 교수가
  // 교수 검색·강의평에 사람처럼 나온다 — 교수 미정(NULL)으로 둔다.
  if (!n || isPlaceholderProf(n)) return null;
  return n;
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
    room: r.room ? String(r.room).trim() : null,
    aud: Array.isArray(r.aud) && r.aud.length ? r.aud : null,
    professorCode: r.professorCode ? String(r.professorCode).trim() : null,
    courseCode: r.courseCode ? String(r.courseCode).trim() : null,
  };
}

// 연속 교시를 한 블록으로 묶음: [{day,period}] → [{day,start,end}]
function groupTimes(slots) {
  const byDay = {};
  for (const s of slots) (byDay[s.day] ??= new Set()).add(s.period);
  const blocks = [];
  for (const day of Object.keys(byDay)) {
    const ps = [...byDay[day]].sort((a, b) => a - b);
    let start = ps[0];
    let prev = ps[0];
    for (let i = 1; i < ps.length; i++) {
      if (ps[i] === prev + 1) prev = ps[i];
      else { blocks.push({ day: Number(day), start, end: prev }); start = ps[i]; prev = ps[i]; }
    }
    blocks.push({ day: Number(day), start, end: prev });
  }
  return blocks;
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
  dst.aud = unionAud(dst.aud, src.aud);   // 같은 분반이 학과별 쪽마다 나오면 대상을 합친다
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
// 강의시간은 "수1 수2 금1"(요일+교시), 연속은 "수1-2"/"수1~2" 허용. 팀티칭 교수는 첫 1명만 사용.
const CSV_ALIASES = {
  course: ['과목명', '과목', 'course', 'name'],
  sectionNo: ['분반', 'section', '섹션'],
  professor: ['담당교수', '교수', 'professor', 'prof'],
  department: ['학과', '소속', 'department', 'dept'],
  times: ['강의시간', '시간', 'times', 'time'],
  room: ['강의실', '장소', 'room'],
  aud: ['대상', 'audience'],
};
// 코드 열은 이름 열과 헤더가 겹친다('과목코드'⊃'과목', '교수코드'⊃'교수') — 코드 열을 먼저 가려낸다.
const CODE_ALIASES = { profCode: ['교수코드', 'professorcode', 'profcode'], courseCode: ['과목코드', 'coursecode'] };

// RFC4180 유사: 따옴표/이스케이프("") 처리해 [행][열] 문자열 표를 만든다.
function parseCsvTable(text) {
  const s = String(text || '').replace(/^﻿/, '');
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
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function mapCsvHeader(header) {
  const idx = { course: -1, sectionNo: -1, professor: -1, department: -1, times: -1, room: -1, aud: -1, profCode: -1, courseCode: -1 };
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

// "수1 수2 금1" / "수1-2" → [{day,period}]
export function parseTimeString(str) {
  const out = [];
  for (const tok of String(str || '').split(/[\s,]+/)) {
    const m = tok.match(/^([월화수목금토일])(\d+)(?:[-~](\d+))?$/);
    if (!m) continue;
    const day = DAY_KO[m[1]];
    const a = Number(m[2]);
    const b = m[3] ? Number(m[3]) : a;
    for (let p = Math.min(a, b); p <= Math.max(a, b); p++) out.push({ day, period: p });
  }
  return out;
}

export function parseCsvRows(text) {
  const table = parseCsvTable(text).filter((r) => r.some((c) => String(c).trim()));
  if (!table.length) return { rows: [], periods: [] };
  let hi = table.findIndex((r) => r.some((c) => /과목|course/i.test(c)));
  if (hi < 0) hi = 0;
  const idx = mapCsvHeader(table[hi]);
  const hasHeader = idx.course >= 0;
  if (!hasHeader) { idx.course = 0; idx.sectionNo = 1; idx.professor = 2; idx.department = 3; idx.times = 4; idx.room = 5; }
  const get = (r, k) => (idx[k] >= 0 ? String(r[idx[k]] ?? '').trim() : '');

  const prelim = [];
  for (const r of table.slice(hasHeader ? hi + 1 : 0)) {
    if (/^\s*#/.test(r[0] ?? '')) continue; // 주석행
    const course = cleanName(get(r, 'course'));
    if (!course) continue;
    prelim.push({
      course,
      sectionRaw: get(r, 'sectionNo'),
      professor: get(r, 'professor'),
      department: get(r, 'department') || null,
      times: parseTimeString(get(r, 'times')),
      room: get(r, 'room') || null,
      aud: parseAud(get(r, 'aud')),
      professorCode: get(r, 'profCode') || null,
      courseCode: get(r, 'courseCode') || null,
    });
  }

  // 분반 자동 부여: 명시된 번호를 먼저 예약한 뒤, 빈 칸에 과목별로 빈 최소 번호 채움.
  const used = new Map();
  const setOf = (c) => used.get(c) ?? used.set(c, new Set()).get(c);
  for (const p of prelim) { const n = Number(p.sectionRaw); if (p.sectionRaw && n > 0) setOf(p.course).add(n); }
  const nextFree = (c) => { const s = setOf(c); let n = 1; while (s.has(n)) n += 1; s.add(n); return n; };

  const rows = prelim
    .map((p) => normRow({
      course: p.course,
      sectionNo: (p.sectionRaw && Number(p.sectionRaw) > 0) ? Number(p.sectionRaw) : nextFree(p.course),
      professor: p.professor,
      department: p.department,
      times: p.times,
      room: p.room,
      aud: p.aud,
      professorCode: p.professorCode,
      courseCode: p.courseCode,
    }))
    .filter(Boolean);
  // CSV 도 같은 그물을 통과시킨다 — 사람이 분반 번호를 겹쳐 적어도 분반이 사라지지 않는다.
  return { rows: dedupeSections(rows), periods: [] };
}

// 열: 이름 열은 사람이 읽는 값, 코드 열(교수코드·과목코드)은 기존 DB 와 정확히 이어 주는 값 — 코드가 있으면 코드를 믿는다.
export const CSV_HEADER = '과목명,분반,담당교수,학과,강의시간,강의실,대상,교수코드,과목코드';
export const CSV_TEMPLATE = [
  CSV_HEADER,
  '# 분반을 비우면 과목별로 1,2,3… 자동 부여됩니다. 시간은 "요일+교시"(예: 수1 수2 금1), 연속교시는 수1-2 도 가능. 팀티칭은 대표교수 1명만. 대상은 들을 수 있는 기수·학과(예: 76기:컴퓨터사이버과학과;76기:전자통신공학과), 모든 학과가 들을 수 있으면 비웁니다. 교수코드·과목코드는 기존 DB의 것을 그대로 적으면 이름과 무관하게 그 교수·과목으로 이어지고(동명이인 구분), 새 교수·과목이면 비웁니다.',
  '기초물리학및실험,,김득수,,수1 수2 금1,403,76기:컴퓨터사이버과학과;76기:전자통신공학과,,',
  '기초물리학및실험,,김득수,,수5 수6 금3,403,,,',
  '대학수학,,이용균,,화6 목3 목4,401,,,',
  '대학수학,,이용균,,화5 목1 목2,402,,,',
].join('\n');

// 기존 DB 의 한 학기 분반 → 업로드 양식과 같은 CSV. 새 편람 CSV 를 이것과 나란히 비교해
// 과목명·교수명 표기를 맞춘 뒤 올리면(매칭 실패로 과목이 새로 생기는 일을 막는다) 된다.
const DAY_NAME = ['', '월', '화', '수', '목', '금', '토', '일'];
export function exportCatalogCsv(catalog, year, term) {
  const courseName = new Map((catalog?.courses ?? []).map((c) => [c.code, c]));
  const profName = new Map((catalog?.professors ?? []).map((p) => [p.code, p.name]));
  const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = (catalog?.sections ?? [])
    .filter((s) => Number(s.year) === year && Number(s.term) === term)
    .map((s) => {
      const c = courseName.get(s.courseCode);
      const ts = s.sectionTimes ?? [];
      const times = ts.map((t) => `${DAY_NAME[t.dayOfWeek] ?? ''}${t.startPeriod}${t.endPeriod > t.startPeriod ? `-${t.endPeriod}` : ''}`).join(' ');
      return [c?.name ?? s.courseCode, s.sectionNo, profName.get(s.professorCode) ?? '', c?.department ?? '', times, ts.find((t) => t.room)?.room ?? '', audToCsv(s.aud), s.professorCode ?? '', s.courseCode];
    })
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'ko') || a[1] - b[1]);
  return [CSV_HEADER, ...rows.map((r) => r.map((v) => q(String(v))).join(','))].join('\n');
}

// AI(Claude 등)에게 수강편람을 보여 주며 붙여넣는 요청문 — 양식 파일과 함께 올린다.
// 편람을 직접 옮겨 적으며 부딪힌 함정(학과별 삭선, 종목별 쪽, 표기 차이, 코드)을 규칙으로 못 박아 둔 것이다.
export const AI_PROMPT = [
  '첨부한 수강편람(PDF/이미지)을 보고, 첨부한 CSV 양식을 채워서 CSV 파일 하나로 돌려줘.',
  '',
  '[열]',
  `- ${CSV_HEADER} (첫 줄 헤더와 # 설명 줄은 그대로 둬도 돼)`,
  '- 분반마다 한 줄. 분반 번호를 모르면 비워 둬. 한 과목 안에서 분반 번호가 겹치면 안 돼.',
  '- 강의시간은 "요일+교시"를 공백으로 구분 (예: 수1 수2 금1). 연속이면 수1-2 도 가능. 강의실은 편람에 있을 때만.',
  '- 팀티칭이면 대표교수 1명만. 편람에 없는 값은 비워 두고, 절대 추측해서 채우지 마.',
  '- 쉼표가 들어간 값은 큰따옴표로 감싸. 교수가 "시간강사/전문경력인사/신임교수"처럼 이름이 아니면 교수 칸을 비워.',
  '',
  '[대상 — 붉은 삭선]',
  '- 편람은 학과별 쪽마다 분반을 적고, 붉은 삭선(취소선)은 폐강이 아니라 "그 학과는 그 분반을 못 듣는다"는 표시야.',
  '- 모든 학과 쪽에서 삭선인 분반만 빼고, 나머지는 한 분반을 한 줄로 적어. 같은 분반이 여러 학과 쪽에 나와도 한 줄만.',
  '- 대상 열: 삭선이 아닌(=들을 수 있는) 학과를 "76기:컴퓨터사이버과학과;76기:전자통신공학과"처럼 ;로 이어 적어(기수는 편람 표지의 기수).',
  '  모든 학과에 열려 있거나 학과별 구분이 없으면 비워 둬. 그 기수 전체면 "78기:전체". 여러 기수 편람이면 기수마다 적어.',
  '- 같은 과목·같은 교수·같은 시간이 기수만 달리 나오면(예: 체육Ⅲ과 체육Ⅳ의 같은 종목 반) 한 줄로 합치고 대상에 두 기수를 모두 적어.',
  '',
  '[표기]',
  '- 체육Ⅲ/Ⅳ(축구) 같은 종목 과목은 종목 이름만("축구","럭비","배구","테니스")으로 적어.',
  '- 무도Ⅲ(유도)·무도Ⅲ(태권도)·무도Ⅲ(검도)처럼 종목별 쪽이 따로 있으면 "무도Ⅲ" 한 과목으로 합치고, 분반 번호는 기존 강의의 무도 번호 방식을 따라 겹치지 않게 다시 매겨.',
  '- 타 학과 교차개설 표기(예: "AIⅡ(네트워크 모형 및 기계학습)")는 괄호 안의 실제 과목명으로 적어.',
  '- 로마숫자/아라비아 숫자, 띄어쓰기, 제2외국어 표기는 [기존 강의]에 있는 표기를 따라(예: 1학기는 숫자 표기).',
  '',
  '[마지막 점검 — 돌려주기 전에 스스로 확인]',
  '- 같은 과목에서 분반 번호가 겹치지 않는가 / 같은 교수가 같은 시간에 두 반을 가르치지 않는가 / 삭선 분반을 넣지 않았는가.',
  '- 의심스러운 줄은 CSV 맨 끝에 "# 확인 필요: ..." 주석 줄로 적어(주석 줄은 업로드할 때 무시돼). 그 외 설명은 붙이지 마.',
].join('\n');

// 전달 세트에만 붙는 규칙 — 같은 파일 안에 [기존 강의]·[교수 목록]이 있을 때만 말이 된다.
const MATCH_RULE = [
  '',
  '[기존 DB와 맞추기 — 이 파일의 [기존 강의]·[교수 목록]·[이수과정 과목명] 사용]',
  '- 과목명·담당교수 표기는 이 파일에 이미 있는 이름이면 반드시 그 표기(숫자·띄어쓰기·풀네임)로 맞춰. 없는 이름만 편람 표기 그대로 새로 적어.',
  '- 같은 과목·교수가 [기존 강의]에 있으면 그 줄의 과목코드·교수코드를 그대로 복사해서 적어. 동명이인(예: 이상현 — 학과가 다름)은 코드로 구분되니 학과·과목 이력으로 알맞은 쪽을 골라.',
  '- 새 과목·새 교수라서 목록에 없으면 코드 칸은 비워 둬(업로드할 때 새로 만들어져).',
  '- [이수과정 과목명]에 있는 과목이 편람에 없으면 그 학기에 안 열린 것이니 억지로 만들지 말고 "# 확인 필요" 주석으로만 알려줘.',
].join('\n');

// AI(Claude 등)에게 한 번에 넘길 세트: 요청문 + 양식 + 기존 강의(최근 2개 학기) + 교수 목록을 파일 하나로.
// shortcut: 파일 하나(.md)로 묶음(zip 라이브러리 없음), 필요하면 zip 으로 바꾼다.
export function buildAiBundle(catalog, curricula = []) {
  const sems = [...new Set((catalog?.sections ?? []).map((s) => `${s.year}-${s.term}`))]
    .map((k) => k.split('-').map(Number))
    .sort((a, b) => b[0] - a[0] || b[1] - a[1])
    .slice(0, 2);
  const profs = [...(catalog?.professors ?? [])]
    .sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.code.localeCompare(b.code))
    .map((p) => `${p.name},${p.department ?? ''},${p.code}`);
  // 기수별 이수과정 과목명 — 편람에 이 과목들이 빠짐없이 있는지, 표기가 맞는지 AI 가 대조할 수 있게.
  const cur = curricula.flatMap((c) => [
    `# ${c.cohort}기`,
    ...[...new Set((c.courses ?? []).flatMap((x) => [x.name, ...(x.aka ?? [])]))].sort((a, b) => a.localeCompare(b, 'ko')),
  ]);
  return [
    '# 강의 일괄등록 AI 전달 세트',
    '이 파일과 수강편람(PDF/이미지)을 함께 AI에게 주세요. AI가 돌려준 CSV를 Admin → CSV 강의 일괄등록에 그대로 올립니다.',
    '',
    '## [요청문]', AI_PROMPT, MATCH_RULE, '',
    '## [양식 CSV]', '```csv', CSV_TEMPLATE, '```', '',
    ...sems.flatMap(([y, t]) => [`## [기존 강의] ${y}-${t} (${CSV_HEADER})`, '```csv', exportCatalogCsv(catalog, y, t), '```', '']),
    '## [교수 목록] (이름,학과,교수코드)', '```', ...profs, '```', '',
    ...(cur.length ? ['## [이수과정 과목명] (기수별 — 편람에 이 과목들이 열렸는지 대조용)', '```', ...cur, '```', ''] : []),
  ].join('\n');
}

// ---------- 기존 분반 대조 ----------
// 분반의 신원은 (과목, 연도, 학기, 분반번호)인데, 분반번호는 소스마다 다르게 매겨진다 —
// CSV 는 분반칸이 비면 등장순으로 1,2,3… 을 자동 부여하고, 편람 PDF 는 실제 교반 번호(3,4…)를 쓴다.
// 같은 학기를 두 소스로 적재하면 번호만 달라 PK 가 갈리고, 화면엔 똑같은 분반이 두 벌 남는다.
// 그래서 번호를 믿지 않고 내용(강의시간 + 담당교수)으로 기존 분반을 먼저 찾아 그 번호를 물려받는다.
const timesKey = (blocks) => [...(blocks ?? [])].map((b) => `${b.day}:${b.start}-${b.end}`).sort().join(',');

// 이 학기 기존 분반: courseCode → [{ sectionNo, professorCode, key(시간), times, room }]
// room 은 '빈 칸만 채우기' 필터·표시에만 쓴다(sectionTimes 항목 중 하나라도 강의실이 있으면 있음으로 본다).
// sectionTimes 는 section 문서에 배열로 임베드돼 있다(설계 §3) — 옛 section_time 별도
// 컬렉션 조인이 필요 없다.
function existingSections(catalog, year, term) {
  const byCourse = new Map();
  for (const s of catalog?.sections ?? []) {
    if (Number(s.year) !== year || Number(s.term) !== term) continue;
    const rawTimes = s.sectionTimes ?? [];
    const times = rawTimes.map((t) => ({ day: t.dayOfWeek, start: t.startPeriod, end: t.endPeriod }));
    const room = rawTimes.find((t) => t.room)?.room ?? null;
    const list = byCourse.get(s.courseCode) ?? byCourse.set(s.courseCode, []).get(s.courseCode);
    list.push({
      sectionNo: s.sectionNo, professorCode: s.professorCode ?? null,
      key: timesKey(times), times, room,
    });
  }
  return byCourse;
}

// 매칭된 기존 분반(hit)과 이번 계획(s)을 비교해, 교수·강의실·시간이 달라졌으면 s.prev 에
// 적어 둔다 — 화면이 "기존: 김건희 · 화1 → 새로: 김정운 · 화1"처럼 실제 변경을 보여주는 근거.
// (reused=true 인데 prev 가 없으면 완전히 같은 내용이 그대로 다시 올라온 것.)
function noteChange(s, hit, profNameByCode) {
  const prevProf = hit.professorCode ? (profNameByCode.get(hit.professorCode) ?? hit.professorCode) : null;
  const profChanged = (prevProf ?? null) !== (s.professorName ?? null);
  const roomChanged = !!hit.room && hit.room !== s.room;
  const timesChanged = timesKey(hit.times) !== timesKey(s.times);
  if (profChanged || roomChanged || timesChanged) {
    s.prev = { professor: prevProf, room: hit.room ?? null, times: hit.times };
  }
}

// 계획 분반에 최종 분반번호를 부여한다. 반환: { sections, claimed(이번 적용이 차지하는 기존 번호) }
function assignSectionNos(planned, pool, codeOfProf, profNameByCode) {
  const taken = new Set();    // 이번 계획이 확정한 번호
  const claimed = new Set();  // 이번 적용이 차지(재사용/덮어쓰기)하는 기존 분반 번호
  const fixed = new Set();    // 1)에서 번호가 확정된 계획 분반(참조)
  const out = planned.map((s) => ({ ...s, planNo: s.sectionNo, reused: false }));

  // 1) 내용 매칭 — 시간이 같은 기존 분반의 번호를 물려받는다(교수까지 같으면 우선).
  //    번호가 이미 같으면 그대로 두는 것도 '매칭'이다 — 같은 파일을 두 번 적용해도 제자리에 덮어쓴다.
  for (const s of out) {
    const key = timesKey(s.times);
    if (!key) continue;
    const cands = pool.filter((e) => !claimed.has(e.sectionNo) && e.key === key);
    if (!cands.length) continue;
    const pc = s.professorName ? codeOfProf(s.professorName) : null;
    const hit = (pc && cands.find((e) => e.professorCode === pc)) || cands[0];
    s.sectionNo = hit.sectionNo;
    s.reused = true;
    // '빈 칸만 채우기' 필터·표시용 — 지금 DB 에 이미 값이 있는지(이 편람 내용과 무관하게).
    s.dbHasProfessor = !!hit.professorCode;
    s.dbHasRoom = !!hit.room;
    noteChange(s, hit, profNameByCode);
    fixed.add(s);
    taken.add(hit.sectionNo);
    claimed.add(hit.sectionNo);
  }

  // 2) 나머지는 계획 번호 그대로 — 같은 번호의 기존 분반은 편람 기준으로 덮어쓴다.
  //    단 1)이 이미 가져간 번호와 부딪힐 때만, 살아남을 기존 분반까지 피해 빈 번호로 민다.
  //    이 번호를 그대로 물려받는 기존 분반이 있으면(시간까지 바뀐 "이동") 마찬가지로 비교해 둔다 —
  //    1)은 시간이 같아야 찾아내므로, 시간 자체가 바뀐 분반은 번호가 같을 때만 여기서 잡힌다.
  const survivors = new Set(pool.filter((e) => !claimed.has(e.sectionNo)).map((e) => e.sectionNo));
  const poolByNo = new Map(pool.map((e) => [e.sectionNo, e]));
  for (const s of out) {
    if (fixed.has(s)) continue;
    let n = s.planNo;
    if (taken.has(n)) { n = 1; while (taken.has(n) || survivors.has(n)) n += 1; }
    s.sectionNo = n;
    const hit = poolByNo.get(n);
    if (hit) { s.reused = true; s.dbHasProfessor = !!hit.professorCode; s.dbHasRoom = !!hit.room; noteChange(s, hit, profNameByCode); }
    taken.add(n);
    claimed.add(n);
    survivors.delete(n);
  }
  return { sections: out, claimed };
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

export function reconcile(rows, periods, catalog, year, term) {
  const courses = catalog?.courses ?? [];
  const profs = catalog?.professors ?? [];
  const sections = catalog?.sections ?? [];

  // 코드가 적힌 행은 이름보다 코드를 믿는다(동명이인·표기 차이에도 정확히 그 과목/교수로 간다).
  // 없는 코드는 무시하고 이름으로 매칭한다. 같은 이름의 서로 다른 교수 코드가 한 파일에 둘 이상이면
  // 이름 뒤에 (코드)를 붙여 구분한다 — 이후 단계는 '교수 이름'을 키로 쓰기 때문이다.
  const profByCode = new Map(profs.map((p) => [p.code, p]));
  const courseByCode = new Map(courses.map((c) => [c.code, c]));
  const codesByName = new Map();
  for (const r of rows) {
    const p = r.professorCode && profByCode.get(r.professorCode);
    if (p) (codesByName.get(p.name) ?? codesByName.set(p.name, new Set()).get(p.name)).add(p.code);
  }
  const lockedProf = new Map();    // 키(이름 또는 이름(코드)) → 교수코드
  const notes = [];
  const badCodes = new Set();
  rows = rows.map((r) => {
    let x = r;
    if (r.courseCode) {
      const c = courseByCode.get(r.courseCode);
      if (c) x = { ...x, course: c.name }; else badCodes.add(`과목코드 ${r.courseCode}`);
    }
    if (r.professorCode) {
      const p = profByCode.get(r.professorCode);
      if (p) {
        const key = (codesByName.get(p.name)?.size ?? 0) > 1 ? `${p.name}(${p.code})` : p.name;
        lockedProf.set(key, p.code);
        x = { ...x, professor: key };
      } else badCodes.add(`교수코드 ${r.professorCode}`);
    }
    return x;
  });
  if (badCodes.size) notes.push(`DB에 없는 코드는 무시하고 이름으로 찾았어요: ${[...badCodes].join(', ')}`);

  const courseByName = new Map();
  for (const c of courses) if (!courseByName.has(c.name)) courseByName.set(c.name, c);
  // 교수는 이름 글자 그대로가 아니라 정규화 키(공백·대소문자 무시)로 찾는다 —
  // "유 훈"(편람) 과 "유훈"(DB) 은 같은 사람인데 문자열 비교로는 안 맞아 매번 새 교수가 생겼다.
  const profsByKey = new Map();
  for (const p of profs) {
    const k = profKey(p.name);
    (profsByKey.get(k) ?? profsByKey.set(k, []).get(k)).push(p);
  }

  // 파일에 적힌 이름 → 표준 이름(canonical). DB 에 있는 이름이 표준이다.
  //   1) 공백·대소문자만 다르면 DB 이름으로 통일          ("유 훈"     → "유훈")
  //   2) 기존 교수 이름의 '짧은 판'이고 후보가 하나뿐이면 그 DB 이름으로 ("Justin" → "Justin Bunting")
  //   3) DB 에 없고 파일 안에서만 길고 짧은 변형이 섞였으면 긴 쪽으로 통일(한 파일이 교수를 두 벌 만들지 않게)
  // 후보가 둘 이상이면 통일하지 않고 그대로 둔다 → 아래에서 'ambiguous' 로 사람이 고른다.
  const rawNames = [...new Set(rows.map((r) => r.professor).filter((n) => n && !lockedProf.has(n)))];
  const canonOf = new Map();
  const nearMatched = new Set();   // 짧은 이름으로 기존 교수를 찾아낸 표준 이름(관리자가 확인해야 함)
  for (const n of rawNames) {
    if (profsByKey.has(profKey(n))) { canonOf.set(n, profsByKey.get(profKey(n))[0].name); continue; }
    const near = profs.filter((p) => isSubName(n, p.name) || isSubName(p.name, n));
    if (near.length === 1) { canonOf.set(n, near[0].name); nearMatched.add(near[0].name); continue; }
    if (near.length > 1) { canonOf.set(n, n); continue; }
    const longer = rawNames.filter((m) => m !== n && isSubName(n, m)).sort((a, b) => b.length - a.length)[0];
    canonOf.set(n, longer ?? n);
  }
  const rws = rows.map((r) => (
    r.professor && canonOf.has(r.professor) && canonOf.get(r.professor) !== r.professor
      ? { ...r, professor: canonOf.get(r.professor) }
      : r
  ));
  // 표준 이름 → 파일에 적혀 있던 다른 표기들. 화면에 "파일 표기: 유 훈" 으로 보여 준다
  // (아래 professors[].name 은 파일 글자가 아니라 DB 이름이므로, 이걸 안 보여주면 왜 매칭됐는지 알 수 없다).
  const aliasOf = new Map();
  for (const [raw, canon] of canonOf) {
    if (raw !== canon) (aliasOf.get(canon) ?? aliasOf.set(canon, []).get(canon)).push(raw);
  }

  // 과목별 그룹
  const courseGroups = new Map();
  for (const r of rws) {
    const g = courseGroups.get(r.course) ?? courseGroups.set(r.course, { name: r.course, sections: new Map() }).get(r.course);
    const sec = g.sections.get(r.sectionNo) ?? g.sections.set(r.sectionNo, { sectionNo: r.sectionNo, professor: r.professor, slots: [], room: r.room, aud: null }).get(r.sectionNo);
    if (!sec.professor && r.professor) sec.professor = r.professor;
    if (!sec.room && r.room) sec.room = r.room;
    sec.aud = unionAud(sec.aud, r.aud);
    sec.slots.push(...r.times);
  }

  // 교수별 추정 학과 + 가르치는 과목코드 모으기
  const profDept = new Map(); // name -> dept(추정)
  const profCourseCodes = new Map(); // name -> Set(course_code) (기존에 있는 과목만)
  for (const r of rws) {
    if (!r.professor) continue;
    if (!profDept.has(r.professor) && r.department) profDept.set(r.professor, r.department);
    const existing = courseByName.get(r.course);
    if (existing) (profCourseCodes.get(r.professor) ?? profCourseCodes.set(r.professor, new Set()).get(r.professor)).add(existing.code);
  }

  // 교수 해석(매칭/신규/비슷한이름/동명이인)
  const profNames = [...new Set(rws.map((r) => r.professor).filter(Boolean))];
  const professors = profNames.map((name) => {
    if (lockedProf.has(name)) {
      const p = profByCode.get(lockedProf.get(name));
      return { name, aliases: [], code: p.code, action: 'match', locked: true, department: p.department ?? profDept.get(name) ?? null, candidates: [] };
    }
    const aliases = aliasOf.get(name) ?? [];
    const exact = profsByKey.get(profKey(name)) ?? [];
    // 정확히 같은 이름이 없을 때만 '비슷한 이름'을 후보로 올린다(성 누락·외자 띄어쓰기).
    const matches = exact.length ? exact : profs.filter((p) => isSubName(name, p.name) || isSubName(p.name, name));
    const candidates = matches.map((m) => ({ code: m.code, name: m.name, department: m.department }));
    if (matches.length === 0) {
      return { name, aliases, code: null, action: 'create', department: profDept.get(name) ?? null, candidates };
    }
    if (matches.length === 1) {
      return {
        name, aliases, code: matches[0].code,
        // 짧은 이름으로 찾아낸 것은 '확실'이 아니다 — 경고를 달아 사람이 보게 한다.
        action: nearMatched.has(name) ? 'similar' : 'match',
        department: matches[0].department ?? profDept.get(name) ?? null,
        candidates,
      };
    }
    // 동명이인(또는 비슷한 이름 여럿): 과목 이력으로 보정
    const myCodes = profCourseCodes.get(name) ?? new Set();
    const byHistory = matches.find((m) => sections.some((s) => s.professorCode === m.code && myCodes.has(s.courseCode)));
    const pick = byHistory ?? matches[0];
    return {
      name, aliases, code: pick.code, action: byHistory && exact.length ? 'match' : 'ambiguous',
      department: pick.department ?? null, candidates,
    };
  });

  // 과목 플랜 — 기존 분반과 내용 대조해 분반번호를 물려받는다(소스별 번호 차이로 인한 중복 방지).
  const codeOfProf = new Map(professors.map((p) => [p.name, p.code]));
  const profNameByCode = new Map(profs.map((p) => [p.code, p.name]));
  const existing = existingSections(catalog, year, term);
  const claimedByCourse = new Map(); // course_code → Set(이번 적용이 차지하는 기존 분반번호)

  // 파일 과목명 → 기존 과목 매칭. 이름이 정확히 같으면 'match', 정규화 구간이 통째로 맞으면 'similar'
  //  (후보 1개, 자동이지만 관리자가 확인) / 'ambiguous'(후보 여럿, 관리자가 고름) / 'create'(신규).
  const existingCourseKeys = courses.map((c) => ({ course: c, keys: courseNameKeys(c.name) }));
  function matchCourse(name) {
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
      .map((s) => ({ sectionNo: s.sectionNo, professorName: s.professor, times: groupTimes(s.slots), room: s.room, aud: s.aud }));
    const pool = m.code ? (existing.get(m.code) ?? []) : [];
    const { sections: assigned, claimed } = assignSectionNos(planned, pool, (n) => codeOfProf.get(n) ?? null, profNameByCode);
    if (m.code) claimedByCourse.set(m.code, claimed);
    return {
      name: g.name,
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
        professorName: e.professorCode ? (profNameByCode.get(e.professorCode) ?? e.professorCode) : null,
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
    professors: professors.sort((a, b) => a.name.localeCompare(b.name, 'ko')),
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
      professors: professors.length,
      newProfessors: professors.filter((p) => p.action === 'create').length,
      ambiguous: professors.filter((p) => p.action === 'ambiguous').length,
      similar: professors.filter((p) => p.action === 'similar').length,   // 짧은 이름으로 기존 교수와 이어붙임 — 확인 필요
      // 담당교수를 못 읽은 분반. AI 가 표에서 교수 칸을 통째로 놓쳐도 조용히 '교수 미정'으로
      // 들어가 버려 눈에 안 띄었다(2026-2 영어회화Ⅳ: 12분반 중 9개가 그렇게 비었다) — 세어서 경고한다.
      noProfessor: courseList.reduce((n, c) => n + c.sections.filter((s) => !s.professorName).length, 0),
      reusedSections,
      // 기존 분반 중 DB 엔 없던 값(교수/강의실)을 이번 편람이 채워 줄 수 있는 것 — '빈 칸만 채우기' 대상.
      fillableSections: courseList.reduce((n, c) => n + c.sections.filter(isFillableSection).length, 0),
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
  let data;
  try {
    ({ data } = await httpsCallable(functions, 'adminAction')({ action, payload }));
  } catch (e) {
    throw new Error(e.code || e.message || 'adminAction 실패');
  }
  if (data?.status && data.status !== 'OK') throw new Error(data.status);
  return data;
}

// partial=true(빈 칸만 채우기 모드): 이미 값이 있는 교수·분반·강의실·강의시간은 이 편람으로
// 덮어쓰지 않고, 비어 있는 칸만 채운다. 일부 분반만 미입력인 편람을 안심하고 통째로 올릴 수 있다.
// deleteStale: plan.stale 중 관리자가 직접 골라 삭제하기로 한 것만(전부/일부/없음 — 화면 체크박스가
// 항목별로 고른다. "이 학기를 통째로 대체" 같은 전체삭제 스위치는 없다 — 개설 시간이 바뀌어 번호만
// 새로 잡힌 분반과 진짜 폐강된 분반을 구분하는 건 사람만 할 수 있다).
export async function applyPlan(plan, { onProgress, partial = false, deleteStale = [] } = {}) {
  // 1) 교수 + 교시
  const meta = await callAdmin('apply_syllabus_meta', {
    year: plan.year,
    term: plan.term,
    partial,
    periods: plan.includePeriods ? plan.periods : [],
    professors: plan.professors.map((p) => ({
      name: p.name, code: p.code, department: p.department || null,
      create: p.code == null, update: !!p.update && p.code != null,
    })),
  });
  const profCodes = meta.profCodes || {};

  // 2) 과목 배치 적용
  const courses = plan.courses.filter((c) => c.include !== false);
  let totalC = 0;
  let totalS = 0;
  let done = 0;
  const BATCH = 12;
  for (let i = 0; i < courses.length; i += BATCH) {
    const batch = courses.slice(i, i + BATCH).map((c) => ({
      name: c.name, code: c.code, create: c.code == null,
      sections: c.sections.map((s) => ({
        sectionNo: s.sectionNo,
        professorCode: s.professorName ? (profCodes[s.professorName] ?? null) : null,
        times: s.times,
        room: s.room,
        aud: s.aud ?? null,
      })),
    }));
    // eslint-disable-next-line no-await-in-loop
    const r = await callAdmin('apply_syllabus_courses', { year: plan.year, term: plan.term, partial, courses: batch });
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
