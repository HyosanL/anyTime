// 시간표 격자 계산 — 화면(TimetableGrid, DOM)과 이미지 저장(timetableImage, canvas)이
// '똑같은 그림'을 그리도록 블록·격자 계산을 한 곳으로 뺀다.
// 예전엔 둘이 서로 다른 로직으로 블록을 만들어 저장본이 화면과 어긋났다.

// "09:00" / "09:00:00" -> 분
export function parseHM(t) {
  if (!t) return null;
  const [h, m] = String(t).split(':').map(Number);
  if (Number.isNaN(h)) return null;
  return h * 60 + (m || 0);
}
export const pad2 = (n) => String(n).padStart(2, '0');

// 모든 강의(DB 분반 mine + 직접추가 customClasses)를 통합 블록으로.
// 색은 키 순서대로 colors[i % n]. 글자색 fg 는 그 테마 한 벌의 통일 색(모든 칸 공통).
export function buildClassBlocks({ mine = [], periods = [], customClasses = [], colors, fg, showProfessor = true }) {
  const periodByNo = Object.fromEntries((periods || []).map((p) => [p.no, p]));
  const colorByKey = {};
  let ci = 0;
  const colorFor = (k) => (colorByKey[k] ??= colors[ci++ % colors.length]);

  const blocks = [];
  (mine || []).forEach((s) =>
    (s.times || []).forEach((t) => {
      const startMin = parseHM(periodByNo[t.startPeriod]?.startTime);
      const endMin = parseHM(periodByNo[t.endPeriod]?.endTime);
      if (startMin == null || endMin == null || endMin <= startMin) return;
      blocks.push({
        day: t.dayOfWeek,
        startMin,
        endMin,
        title: s.courseName,
        time: t,
        meta: [t.room, showProfessor ? s.professorName : null].filter(Boolean).join(' · '),
        color: colorFor('c:' + s.courseCode),
        fg,
        memoTo: `/memo/${s.courseCode}/${s.year}/${s.term}/${s.sectionNo}`,
      });
    })
  );
  (customClasses || []).forEach((c) => {
    if (c.startMin == null || c.endMin == null || c.endMin <= c.startMin) return;
    blocks.push({
      day: c.day,
      startMin: c.startMin,
      endMin: c.endMin,
      title: c.title,
      meta: c.room || '',
      color: colorFor('x:' + c.id),
      fg,
      custom: true,
      id: c.id,
    });
  });
  return blocks;
}

// 통합 블록 + 공통 비수업 시간(commonBlocks)으로 격자를 조립한다.
// 반환: { empty } | { days, hours, minH, maxH, periodNoByHour, cells }
//   cells['요일-시'] = 시작 칸이 rowSpan(span>0), 이어지는 칸은 skip.
//   entries는 화면에 표시할 순서의 단일 칸 목록, hasOverlap은 실제 분 구간의 교차 여부다.
//     - 수업 칸: { ...block, span, skip, entries, hasOverlap }
//     - 공통 공강 칸: { block:true, title, src, span, skip }  (수업 없는 칸에만 깔린다)
export function layoutTimetable({ classBlocks = [], periods = [], commonBlocks = [] }) {
  if (classBlocks.length === 0) return { empty: true };

  // 표시 요일(월~금 + 실제 쓰이는 토/일). 요일은 수업 블록에서만 넓힌다(공통 공강은 시 범위만).
  const usedDays = new Set([1, 2, 3, 4, 5]);
  classBlocks.forEach((b) => usedDays.add(b.day));
  const days = [...usedDays].sort((a, b) => a - b);

  // 시(hour) 범위 — 공통 비수업 시간도 포함해야 그 칸이 격자에 나온다.
  let minH = Infinity;
  let maxH = -Infinity;
  [...classBlocks, ...commonBlocks].forEach((b) => {
    minH = Math.min(minH, Math.floor(b.startMin / 60));
    maxH = Math.max(maxH, Math.ceil(b.endMin / 60));
  });
  const hours = [];
  for (let h = minH; h < maxH; h++) hours.push(h);

  // 좌축 부 눈금: 교시 번호를 '시작 시(hour)'에 매핑.
  const periodNoByHour = {};
  (periods || []).forEach((p) => {
    const sm = parseHM(p.startTime);
    if (sm != null) periodNoByHour[Math.floor(sm / 60)] = p.no;
  });

  // 한 칸을 차지하는 수업을 먼저 모은다. 서로 다른 분 구간이라도 같은 시에
  // 표시할 수 있다. 공통 공강은 수업이 없을 때만 첫 번째 항목을 쓴다.
  const buckets = new Map();
  function place(b, entry) {
    for (let h = Math.floor(b.startMin / 60); h < Math.ceil(b.endMin / 60); h++) {
      const key = `${b.day}-${h}`;
      if (!buckets.has(key)) buckets.set(key, [entry]);
      else if (!entry.block) buckets.get(key).push(entry);
    }
  }
  for (const b of classBlocks) place(b, b);
  for (const b of commonBlocks) place(b, { block: true, title: b.label, src: b });

  // 같은 수업 조합이 연속된 구간만 합친다. 중간에 짧은 수업이 끼면 그 앞뒤를
  // 별도 시작 칸으로 되돌려 rowSpan 때문에 다른 수업이 가려지지 않게 한다.
  const cells = {};
  for (const day of days) {
    for (let h = minH; h < maxH;) {
      const group = buckets.get(`${day}-${h}`);
      if (!group) { h++; continue; }
      let end = h + 1;
      while (end < maxH) {
        const next = buckets.get(`${day}-${end}`);
        if (next?.length !== group.length || !group.every((item, i) => item === next[i])) break;
        end++;
      }
      const ordered = [...group].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
      const hasOverlap = ordered.some((item, i) => i > 0 && item.startMin < ordered[i - 1].endMin);
      for (let hour = h; hour < end; hour++) {
        const skip = hour !== h;
        const span = skip ? 0 : end - h;
        const entries = ordered.map(item => ({ ...item, span, skip }));
        cells[`${day}-${hour}`] = { ...entries[0], entries, hasOverlap };
      }
      h = end;
    }
  }

  return { empty: false, days, hours, minH, maxH, periodNoByHour, cells };
}
