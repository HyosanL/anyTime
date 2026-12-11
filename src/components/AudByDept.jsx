import { useMemo, useState } from 'react';
import { AUD_MAJORS, AUD_NAME, toggleAud } from '../lib/aud';
import { openTo } from '../lib/wizard';

// 기수·학과 입장에서 분반을 훑으며 "이 과가 들을 수 있는가"를 체크로 고친다.
// (분반 하나씩 고치는 건 분반 카드의 '들을 수 있는 학과' 칸.) 체크 한 번 = 바로 저장.
const FILTERS = [['all', '전체'], ['open', '들을 수 있음'], ['closed', '못 들음']];
const when = (s) => (s.sectionTimes ?? [])
  .map((t) => `${'월화수목금토일'[t.dayOfWeek - 1] ?? ''}${t.startPeriod}${t.endPeriod > t.startPeriod ? `-${t.endPeriod}` : ''}`).join(' ');

export default function AudByDept({ cat, run }) {
  const sems = useMemo(() => [...(cat?.semesters ?? [])].sort((a, b) => b.year - a.year || b.term - a.term), [cat]);
  const withSecs = sems.find((m) => (cat?.sections ?? []).some((s) => s.year === m.year && s.term === m.term)) ?? sems[0];
  const [sem, setSem] = useState(withSecs ? `${withSecs.year}-${withSecs.term}` : '');
  const [cohort, setCohort] = useState(76);
  const [major, setMajor] = useState('cs');
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState('');
  const [y, t] = sem.split('-').map(Number);

  const names = useMemo(() => new Map((cat?.courses ?? []).map((c) => [c.code, c.name])), [cat]);
  const profs = useMemo(() => new Map((cat?.professors ?? []).map((p) => [p.code, p.name])), [cat]);
  const rows = useMemo(() => (cat?.sections ?? [])
    .filter((s) => s.year === y && s.term === t)
    .map((s) => ({ s, on: openTo(s.aud, cohort, major) }))
    .filter((r) => filter === 'all' || (filter === 'open') === r.on)
    .sort((a, b) => (names.get(a.s.courseCode) ?? '').localeCompare(names.get(b.s.courseCode) ?? '', 'ko') || a.s.sectionNo - b.s.sectionNo),
  [cat, y, t, cohort, major, filter, names]);
  const groups = useMemo(() => {
    const m = new Map();
    for (const r of rows) (m.get(r.s.courseCode) ?? m.set(r.s.courseCode, []).get(r.s.courseCode)).push(r);
    return [...m.entries()];
  }, [rows]);
  const hasInfo = rows.some((r) => r.s.aud?.some((a) => a.startsWith(`${cohort}:`)));

  const flip = async (s, on) => {
    setBusy(s.id);
    try {
      await run('set_section', {
        courseCode: s.courseCode, year: s.year, term: s.term, sectionNo: s.sectionNo,
        professorCode: s.professorCode ?? null, aud: toggleAud(s.aud, cohort, major, on),
      }, `${names.get(s.courseCode) ?? ''} ${s.sectionNo}분반 ${on ? '열기' : '막기'}`);
    } finally { setBusy(''); }
  };

  return (
    <>
      <div className="adm-form-grid">
        <label className="field"><span className="field-label">학기</span>
          <select value={sem} onChange={(e) => setSem(e.target.value)}>
            {sems.map((m) => <option key={`${m.year}-${m.term}`} value={`${m.year}-${m.term}`}>{m.year}-{m.term}</option>)}
          </select></label>
        <label className="field"><span className="field-label">기수</span>
          <input type="number" value={cohort} onChange={(e) => setCohort(Number(e.target.value) || 76)} /></label>
        <label className="field"><span className="field-label">학과</span>
          <select value={major} onChange={(e) => setMajor(e.target.value)}>
            {AUD_MAJORS.map((m) => <option key={m} value={m}>{AUD_NAME[m]}</option>)}
          </select></label>
      </div>
      <div className="mod-tabs">
        {FILTERS.map(([k, label]) => (
          <button key={k} type="button" className={`mod-tab${filter === k ? ' is-active' : ''}`} onClick={() => setFilter(k)}>{label}</button>
        ))}
      </div>
      {!hasInfo && rows.length > 0 && <p className="note">이 기수에는 아직 학과별 대상 정보가 없어서 모든 분반이 열린 것으로 봅니다. 체크를 풀면 그 분반부터 막힙니다.</p>}
      <p className="note">{cohort}기 {AUD_NAME[major]} · {rows.length}개 분반. 체크 = 들을 수 있음(바로 저장).</p>
      <div className="adm-sec-list">
        {groups.map(([code, list]) => (
          <div key={code} className="adm-sec-card open">
            <div className="adm-sec-body">
              <div className="section-label">{names.get(code) ?? code}</div>
              {list.map(({ s, on }) => (
                <label key={s.id} className="check-row">
                  <input type="checkbox" checked={on} disabled={busy === s.id} onChange={(e) => flip(s, e.target.checked)} />
                  <span>{s.sectionNo}분반 · {profs.get(s.professorCode) ?? '교수미정'} · {when(s) || '시간미정'}</span>
                </label>
              ))}
            </div>
          </div>
        ))}
        {groups.length === 0 && <p className="note">해당하는 분반이 없습니다.</p>}
      </div>
    </>
  );
}
