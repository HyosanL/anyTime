// CSV 업로드 미리보기의 '문제 점검' — 적용하기 전에 잡아야 할 것들을 한 목록으로 만든다.
// plan = reconcile() 결과. 반환: [{ level:'error'|'warn', title, detail, who }]

const DAY = ' 월화수목금토일';

export function checkPlan(plan) {
  if (!plan) return [];
  const items = [];
  const kept = plan.courses.filter((c) => c.include !== false);

  if (plan.semesterLooksOff) {
    items.push({ level: 'error', title: `${plan.year}년 ${plan.term}학기 분반 ${plan.stats.staleSections}개가 파일에 없음`, detail: '연도·학기를 확인하세요.' });
  }
  for (const n of plan.notes ?? []) items.push({ level: 'warn', title: '확인', detail: n });
  const roomLost = kept.flatMap((c) => c.sections.filter((s) => s.roomLost).map((s) => `${c.name} ${s.sectionNo}분반`));
  if (roomLost.length) items.push({ level: 'warn', title: `강의시간이 없어 강의실을 저장하지 않음 ${roomLost.length}개`, detail: roomLost.slice(0, 8).join(', ') });

  // 같은 교수가 같은 교시에 두 분반 — 제외한 과목은 빼고, 남은 분반이 하나면 충돌이 아니다.
  const out = new Set(plan.courses.filter((c) => c.include === false).map((c) => c.name));
  const dup = new Map();   // 같은 두 분반이 여러 교시에 걸쳐 겹치면 한 줄로
  for (const c of plan.conflicts ?? []) {
    const secs = c.sections.filter((s) => !out.has(s.courseName)).map((s) => `${s.courseName} ${s.sectionNo}분반`);
    if (secs.length < 2) continue;
    const key = `${c.professorName}|${secs.join(',')}`;
    const e = dup.get(key) ?? { c, secs, at: [] };
    e.at.push(`${DAY[c.day]}${c.period}`);
    dup.set(key, e);
  }
  for (const e of dup.values()) items.push({ level: 'warn', title: `${e.c.professorName} 교수가 같은 시간에 두 분반 (${e.at.join('·')})`, detail: e.secs.join(', ') });

  const noProf = kept.flatMap((c) => c.sections.filter((s) => !s.professorName).map((s) => `${c.name} ${s.sectionNo}분반`));
  if (noProf.length) items.push({ level: 'warn', title: `교수 미정 ${noProf.length}개`, detail: `${noProf.slice(0, 8).join(', ')}${noProf.length > 8 ? ` 외 ${noProf.length - 8}개` : ''}` });
  return items.sort((a, b) => (b.level === 'error') - (a.level === 'error'));
}
