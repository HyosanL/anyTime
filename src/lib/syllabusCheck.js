// CSV 업로드 미리보기의 '문제 점검' — 적용하기 전에 잡아야 할 것들을 한 목록으로 만든다.
// 편람 자체가 어긋난 경우(예: 76기 컴과의 사이버전·북한학이 둘 다 월56 하나뿐)도 여기서 드러난다.
// plan = reconcile() 결과, curricula = 이수과정 목록. 반환: [{ level:'error'|'warn', title, detail, who }]
import { coursesFor, electivesOf, gradeOf, matchOpen, semesterTodo } from './curriculum.js';
import { openTo } from './wizard.js';

const DAY = ' 월화수목금토일';
const slots = (s) => new Set((s.times ?? []).flatMap((t) => Array.from({ length: t.end - t.start + 1 }, (_, i) => `${t.day}-${t.start + i}`)));
const hit = (a, b) => [...a].some((x) => b.has(x));
const when = (s) => (s.times ?? []).map((t) => `${DAY[t.day]}${t.start}${t.end > t.start ? `-${t.end}` : ''}`).join(' ') || '시간미정';
const label = (name, s) => `${name} ${s.sectionNo}분반(${when(s)})`;

// 기수·학과별로 '이번 학기에 들어야 할 필수 과목'이 열려 있는지, 서로 겹치지 않고 들을 수 있는지 본다.
// 같은 문제는 학과를 모아 한 줄로 낸다.
function curriculumIssues(plan, curricula) {
  const courses = plan.courses.filter((c) => c.include !== false);
  const open = courses.map((c) => ({ code: c.name, name: c.name }));
  const found = new Map();
  const add = (key, level, title, detail, cohort, major, total) => {
    const e = found.get(key) ?? { level, title, detail, byCohort: new Map() };
    const m = e.byCohort.get(cohort) ?? { names: [], total };
    m.names.push(major);
    e.byCohort.set(cohort, m);
    found.set(key, e);
  };

  for (const cur of curricula) {
    const grade = gradeOf(cur.cohort, plan.year);
    if (grade < 1 || grade > 4) continue;
    for (const m of cur.majors) {
      const rows = semesterTodo(cur, coursesFor(cur, m.id), plan.year, plan.term, {})
        .map((c) => ({ c, ...matchOpen(c, open, electivesOf(cur), new Set()) }));
      const need = [];   // 정확히 한 과목으로 이어지는 필수 과목 + 그 과목을 이 학과가 들을 수 있는 분반
      for (const r of rows) {
        if (r.kind === 'none') {
          if (grade > 1) add(`none|${r.c.name}`, 'warn', `이수과정 과목이 파일에 없음: ${r.c.name}`, '이 학기 편람에 없는 과목이면 그대로 두세요. 있는데 안 보이면 과목명 표기를 확인하세요.', cur.cohort, m.name, cur.majors.length);
          continue;
        }
        if (r.kind !== 'match') continue;
        const course = courses.find((c) => c.name === r.codes[0]);
        const secs = (course?.sections ?? []).filter((s) => openTo(s.aud, Number(cur.cohort), m.id));
        if (!secs.length) add(`closed|${course.name}`, 'error', `들을 수 있는 분반이 없음: ${course.name}`, '이 과를 위한 분반이 하나도 없습니다 — 대상(삭선) 표기를 확인하세요.', cur.cohort, m.name, cur.majors.length);
        else need.push({ name: course.name, secs: secs.map((s) => ({ s, m: slots(s) })) });
      }
      let paired = false;
      for (let i = 0; i < need.length; i++) {
        for (let j = i + 1; j < need.length; j++) {
          const [A, B] = [need[i], need[j]];
          if (A.secs.every((a) => B.secs.every((b) => hit(a.m, b.m)))) {
            paired = true;
            const list = (X) => X.secs.map((x) => label(X.name, x.s)).join(' / ');
            add(`pair|${A.name}|${B.name}|${list(A)}|${list(B)}`, 'error', `필수 과목이 항상 겹침: ${A.name} × ${B.name}`, `${list(A)}  ·  ${list(B)} — 둘을 같이 들을 방법이 없습니다. 편람이 원래 그런지, 옮겨 적다 빠졌는지 확인하세요.`, cur.cohort, m.name, cur.majors.length);
          }
        }
      }
      if (!paired && need.length > 2) {
        // 전부 넣을 수 없으면, 빼면 풀리는 과목을 하나씩 걷어 내 '문제를 만드는 최소 묶음'만 남긴다.
        const feasible = (list) => {
          const order = [...list].sort((a, b) => a.secs.length - b.secs.length);
          const used = [];
          const go = (i) => {
            if (i === order.length) return true;
            for (const x of order[i].secs) {
              if (used.every((u) => !hit(u, x.m))) { used.push(x.m); if (go(i + 1)) return true; used.pop(); }
            }
            return false;
          };
          return go(0);
        };
        if (!feasible(need)) {
          let core = need;
          for (const x of need) { const rest = core.filter((y) => y !== x); if (!feasible(rest)) core = rest; }
          const names = core.map((x) => x.name).join(', ');
          const times = [...new Set(core.flatMap((x) => x.secs.map((y) => when(y.s))))].join(' / ');
          add(`all|${names}`, 'error', `필수 과목을 겹치지 않게 넣을 수 없음: ${names}`, `${core.length}과목인데 열린 시간대가 ${times} 뿐이라 서로 겹칠 수밖에 없습니다.`, cur.cohort, m.name, cur.majors.length);
        }
      }
    }
  }
  return [...found.values()].map((e) => ({
    level: e.level, title: e.title, detail: e.detail,
    who: [...e.byCohort].map(([cohort, v]) => `${cohort}기 ${v.names.length === v.total ? '전 학과' : v.names.join('·')}`).join(', '),
  }));
}

export function checkPlan(plan, curricula = []) {
  if (!plan) return [];
  const items = [];
  const kept = plan.courses.filter((c) => c.include !== false);

  if (plan.semesterLooksOff) {
    items.push({ level: 'error', title: `${plan.year}년 ${plan.term}학기 분반 ${plan.stats.staleSections}개가 파일에 없음`, detail: '연도·학기를 잘못 입력했거나 파일이 일부만 들어 있을 수 있습니다. 적용 전에 확인하세요.' });
  }
  for (const n of plan.notes ?? []) items.push({ level: 'warn', title: '코드 확인', detail: n });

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
  for (const e of dup.values()) items.push({ level: 'warn', title: `${e.c.professorName} 교수가 같은 시간에 두 분반 (${e.at.join('·')})`, detail: `${e.secs.join(', ')} — 합반이 아니면 교수 이름이 잘못 적힌 것입니다.` });

  const noProf = kept.flatMap((c) => c.sections.filter((s) => !s.professorName).map((s) => `${c.name} ${s.sectionNo}분반`));
  if (noProf.length) items.push({ level: 'warn', title: `교수 미정 ${noProf.length}개`, detail: `${noProf.slice(0, 8).join(', ')}${noProf.length > 8 ? ` 외 ${noProf.length - 8}개` : ''} — 원본에 교수가 비어 있으면 그대로 두세요. 적혀 있는데 뜬다면 열이 밀린 것입니다.` });

  items.push(...curriculumIssues(plan, curricula));
  return items.sort((a, b) => (b.level === 'error') - (a.level === 'error'));
}
