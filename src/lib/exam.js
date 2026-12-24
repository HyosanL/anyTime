// 시험시간표: 셀(.cell = xlsx 형식) 읽기, 기간 판정, 내 과목 맞추기. firebase 를 부르지 않는다(node --test 대상).

const DAY = { 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6, 일: 7 };

// ── xlsx 읽기 ───────────────────────────────────────────
// zip 을 직접 푼다(DecompressionStream 은 브라우저·Node 내장) — 라이브러리를 들이지 않는다.
// shortcut: ZIP64·암호화 미지원, 시간표 크기 파일에는 필요 없다.
export async function unzip(buf) {
  const bytes = new Uint8Array(buf);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('엑셀(.cell/.xlsx) 파일이 아닙니다.');
  const out = {};
  let p = v.getUint32(end + 16, true);
  for (let i = 0; i < v.getUint16(end + 10, true); i++) {
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = bytes.subarray(from, from + size);
    if (name.endsWith('.xml') || name.endsWith('.rels')) {
      out[name] = method === 0
        ? new TextDecoder().decode(data)
        : await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}

const decode = (s) => s.replace(/&(lt|gt|quot|apos|#x?[0-9a-fA-F]+|amp);/g, (_, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e];
});
const textOf = (xml) => decode([...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
const colNo = (letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

// 시트 하나 = 한 학년. A열 요일, B열 교시, C열부터 반/전공. 병합 범위가 시험 칸의 크기다.
function parseSheet(xml, strings) {
  const cells = new Map();
  for (const m of xml.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, col, row, attrs, body = ''] = m;
    const raw = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
    const text = /t="s"/.test(attrs) ? strings[Number(raw)] : /t="inlineStr"/.test(attrs) ? textOf(body) : raw && decode(raw);
    if (text?.trim()) cells.set(`${colNo(col)}:${row}`, text.trim());
  }
  const merges = new Map();
  for (const m of xml.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) {
    merges.set(`${colNo(m[1])}:${m[2]}`, [colNo(m[3]), Number(m[4])]);
  }
  const columns = [];
  for (let c = 3; cells.has(`${c}:1`); c++) columns.push(cells.get(`${c}:1`));
  const rows = new Map();   // 행 → { day, period }
  let day = 0;
  for (let r = 2; r <= 200; r++) {
    day = DAY[cells.get(`1:${r}`)?.[0]] ?? day;
    const period = Number(cells.get(`2:${r}`));
    if (day && period) rows.set(r, { day, period });
  }
  const out = [];
  for (const [key, text] of cells) {
    const [c, r] = key.split(':').map(Number);
    if (c < 3 || !rows.has(r)) continue;
    const [c1, r1] = merges.get(key) ?? [c, r];
    out.push({ day: rows.get(r).day, from: rows.get(r).period, to: (rows.get(r1) ?? rows.get(r)).period, c0: c - 3, c1: Math.min(c1 - 3, columns.length - 1), text });
  }
  out.sort((a, b) => a.day - b.day || a.from - b.from || a.c0 - b.c0);
  return { columns, cells: out };
}

// 첫 시트를 [행][열] 문자열 표로(빈 행도 자리를 지켜 행 번호가 엑셀과 같다). 강의 양식 올리기가 쓴다.
export function sheetRows(raw) {
  const files = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.replace(/<(\/?)x:/g, '<$1')]));
  const strings = [...(files['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const name = Object.keys(files).filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k)).sort()[0];
  if (!name) throw new Error('엑셀에서 시트를 찾지 못했습니다.');
  const rows = [];
  for (const m of files[name].matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, col, row, attrs, body = ''] = m;
    const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
    const text = /t="s"/.test(attrs) ? strings[Number(v)] : /t="inlineStr"/.test(attrs) ? textOf(body) : v && decode(v);
    (rows[row - 1] ??= [])[colNo(col) - 1] = text ?? '';
  }
  return Array.from(rows, (r) => Array.from(r ?? [], (c) => c ?? ''));
}

export function parseWorkbook(raw) {
  // 한셀은 모든 태그에 'x:' 접두어를 붙인다 — 떼고 읽는다.
  const files = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.replace(/<(\/?)x:/g, '<$1')]));
  const strings = [...(files['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const target = Object.fromEntries([...files['xl/_rels/workbook.xml.rels'].matchAll(/<Relationship\s[^>]*>/g)]
    .map((m) => [m[0].match(/\bId="([^"]+)"/)[1], m[0].match(/\bTarget="([^"]+)"/)[1]]));
  const sheets = [];
  for (const m of files['xl/workbook.xml'].matchAll(/<sheet\s[^>]*>/g)) {
    const name = decode(m[0].match(/\bname="([^"]*)"/)[1]);
    const path = target[m[0].match(/r:id="([^"]+)"/)[1]].replace(/^\/?(xl\/)?/, 'xl/');
    const grade = Number(name.match(/([1-4])\s*학년/)?.[1] ?? sheets.length + 1);
    const parsed = parseSheet(files[path], strings);
    if (parsed.columns.length && parsed.cells.length) sheets.push({ grade, ...parsed });
  }
  if (!sheets.length) throw new Error('시간표 형식을 찾지 못했습니다(1행 반/전공, A열 요일, B열 교시).');
  return sheets;
}

// ── 날짜·기간 ───────────────────────────────────────────
export const todayStr = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + n);
  return todayStr(d);
}
export const mondayOf = (date) => addDays(date, -((new Date(`${date}T00:00:00`).getDay() + 6) % 7));

// 칸의 날짜: 따로 지정한 값이 있으면 그것, 없으면 시험 첫 주(weekOf)의 해당 요일.
export const cellDate = (cell, weekOf) => cell.date || (weekOf ? addDays(mondayOf(weekOf), cell.day - 1) : '');

// 첫 시험~마지막 시험. 시험기간은 사람마다 다르다(반·전공·계열마다 주가 다를 수 있다).
export function rangeOf(dates) {
  const d = dates.filter(Boolean).sort();
  return d.length ? { start: d[0], end: d[d.length - 1] } : null;
}

// ── 칸 글자 → 과목 ──────────────────────────────────────
// 괄호 밖의 '/'·줄바꿈만 과목 구분자다(괄호 안 '/'는 교수 구분).
export function splitItems(text) {
  const parts = [''];
  let depth = 0;
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (depth <= 0 && (ch === '/' || ch === '\n')) parts.push('');
    else parts[parts.length - 1] += ch;
  }
  // 줄바꿈으로 괄호만 다음 줄에 온 경우는 앞 과목에 붙인다.
  const joined = [];
  for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
    if (p.startsWith('(') && joined.length) joined[joined.length - 1] += p;
    else joined.push(p);
  }
  return joined.map((p) => {
    const m = p.match(/^([\s\S]*)\(([^()]*-[^()]*)\)$/);
    return m ? { name: m[1].trim(), detail: m[2].trim() } : { name: p, detail: '' };
  });
}

export const normName = (s) => String(s ?? '')
  .replace(/Ⅰ/g, '1').replace(/Ⅱ/g, '2').replace(/Ⅲ/g, '3').replace(/Ⅳ/g, '4')
  .replace(/[\s·ㆍ_&:\-]|및/g, '').toLowerCase();

// 과목명 검색(띄어쓰기·'·'·로마 숫자 무시). 앞에서부터 맞는 이름을 먼저.
export function searchNames(names, q, limit = 8) {
  const key = normName(q);
  if (!key) return [];
  const rank = (n) => (normName(n).startsWith(key) ? 0 : 1);
  return [...new Set(names)].filter((n) => normName(n).includes(key))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'ko')).slice(0, limit);
}

// 같은 과목인가. '체육'·'영어회화'처럼 교수 없는 칸은 '영어회화Ⅱ' 같은 번호 붙은 과목도 받는다.
function sameCourse(item, name) {
  const a = normName(item.name);
  const b = normName(name);
  if (a === b) return true;
  // 반 구분이 강의실 괄호에 들어간 표기: '…실습(mUA-216)' = '…실습(mUA)'
  if (item.detail && normName(`${item.name}(${item.detail.split('-')[0]})`) === b) return true;
  // '(캔위성)'과 '(mUA)'처럼 구분이 서로 다르면 다른 수업이다.
  const variant = (x) => x.match(/\(([^()]*)\)/)?.[1];
  if (variant(a) && variant(b) && variant(a) !== variant(b)) return false;
  const bare = (x) => x.replace(/(\([^()]*\)|[1-4]|수탁)+$/, '');
  return !item.detail && bare(a) === bare(b);
}

// 내 분반(mine: [{id, courseName, professorName}]) → 시험 목록(TimetableGrid 에 그대로 넣는 모양)
//   aliases: { 정규화이름: [다른 이름] } — 과목명이 바뀐 경우(관리 페이지에서 지정)
// 사용자가 직접 이은 시험을 가리키는 키(요일·교시·과목). 칸 위치가 아니라 내용이라 시험표를 고쳐도 대체로 유지된다.
export const linkKey = (cell, item) => `${cell.day}:${cell.from}:${normName(item.name)}`;

//   links: { 내 과목명: linkKey } — 이름으로 못 맞추는 과목을 사용자가 직접 연결한 것
export function myExams(sheet, mine, aliases = {}, weekOf = '', links = {}) {
  const found = [];
  for (const s of mine) {
    const names = [s.courseName, ...(aliases[normName(s.courseName)] ?? [])];
    const hits = [];
    for (const cell of sheet.cells) {
      for (const item of splitItems(cell.text)) {
        const linked = links[s.courseName];
        if (linked ? linkKey(cell, item) !== linked : !names.some((n) => sameCourse(item, n))) continue;
        const groups = item.detail.split('/').map((x) => x.trim());
        const own = s.professorName && groups.find((g) => g.includes(s.professorName));
        const room = own || groups.length === 1 ? (own || item.detail).slice((own || item.detail).lastIndexOf('-') + 1) : item.detail;
        // items·mine 은 칸을 눌렀을 때 전체 강의실을 보여 주는 데 쓴다.
        hits.push({ own: !!own, c0: cell.c0, c1: cell.c1, time: { date: cellDate(cell, weekOf), dayOfWeek: cell.day, startPeriod: cell.from, endPeriod: cell.to, room, items: [item], mine: own || '' } });
      }
    }
    // 같은 과목이 여러 칸이면 내 교수 이름이 있는 칸만 남긴다.
    if (hits.length) found.push({ s, hits: hits.some((h) => h.own) ? hits.filter((h) => h.own) : hits });
  }
  // 내 반/전공 = 내 과목이 가장 많이 걸리는 열. 교수 없는 칸('영어회화')은 그 열의 것만 내 시험이다.
  const covers = (h, col) => h.c0 <= col && col <= h.c1;
  const score = (sheet.columns ?? []).map((_, col) => found.filter((f) => f.hits.some((h) => covers(h, col))).length);
  const top = Math.max(0, ...score);
  const myCols = score.flatMap((n, col) => (n === top ? [col] : []));
  return found.map(({ s, hits }) => {
    const near = hits.filter((h) => myCols.some((col) => covers(h, col)));
    const times = (near.length ? near : hits).map((h) => [`${h.time.date}-${h.time.dayOfWeek}-${h.time.startPeriod}`, h.time]);
    return { ...s, times: [...new Map(times).values()] };
  });
}

// 한 과(열)의 칸만 고친다. 여러 과가 같이 쓰는 칸은 쪼개서 이 과 몫만 바꾸거나(patch) 뺀다(patch=null).
// 이 과 몫은 원래 자리에 남긴다(입력 중 포커스 유지), 나머지 조각은 뒤에 붙인다.
export function editColumn(cells, i, col, patch) {
  const cell = cells[i];
  const rest = [];
  if (cell.c0 < col) rest.push({ ...cell, c1: col - 1 });
  if (cell.c1 > col) rest.push({ ...cell, c0: col + 1 });
  const own = patch ? [{ ...cell, ...patch, c0: col, c1: col }] : [];
  return [...cells.slice(0, i), ...own, ...cells.slice(i + 1), ...rest];
}

// 반/전공 한 열의 시험 칸
export const columnExams = (sheet, col) => sheet.cells.filter((c) => c.c0 <= col && col <= c.c1);
