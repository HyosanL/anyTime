import { useMemo, useState } from 'react';
import { getCatalog } from '../lib/cache';
import { checkPlan } from '../lib/syllabusCheck';
import { isNative, shareBlob } from '../lib/native';

const DAY = { 1: '월', 2: '화', 3: '수', 4: '목', 5: '금', 6: '토', 7: '일' };
const fmtTimes = (blocks) =>
  (blocks || []).map((b) => `${DAY[b.day]}${b.start}${b.end > b.start ? `-${b.end}` : ''}`).join(' ') || '시간 미정';
const line = (s) => [s.professorName || '교수 미정', fmtTimes(s.times), s.room].filter(Boolean).join(' · ');

function downloadCsv(name, text) {
  const blob = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' });
  if (isNative) return shareBlob(blob, name);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

// 관리자: 양식 받기 → 파일 고르기(바로 점검) → 바뀌는 것만 확인 → 적용.
// 빈 칸은 지금 값을 그대로 두고 '미정'은 지운다(lib/syllabus.js).
export default function SyllabusUpload({ defaultYear = 2026, defaultTerm = 1, onApplied }) {
  const [year, setYear] = useState(defaultYear);
  const [term, setTerm] = useState(defaultTerm);
  const [src, setSrc] = useState(null);       // { name, parsed, catalog }
  const [paste, setPaste] = useState('');
  const [choices, setChoices] = useState({}); // 과목명 → 연결할 과목코드 | null
  const [skipped, setSkipped] = useState(new Set());
  const [labels, setLabels] = useState({});   // 공통 공강 이름(null = 뺌)
  const [stale, setStale] = useState(new Set());
  const [lib, setLib] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [result, setResult] = useState('');

  const reset = () => { setChoices({}); setSkipped(new Set()); setLabels({}); setStale(new Set()); setErr(''); setResult(''); };

  async function load(name, read) {
    reset(); setSrc(null); setBusy('읽는 중…');
    try {
      const l = await import('../lib/syllabus');
      // 지금 자료를 못 읽은 채 대조하면 전부 '신규'가 되어 덮어쓰므로, 실패하면 멈춘다.
      const [table, catalog] = await Promise.all([read(l), getCatalog({ force: true })]);
      setLib(l);
      setSrc({ name, catalog, parsed: l.parseCsvRows(table) });
    } catch (e) {
      setErr('읽기 실패: ' + (e?.message || e));
    } finally { setBusy(''); }
  }

  const plan = useMemo(() => {
    if (!src || src.parsed.errors.length) return null;
    const { rows, periods, ignored } = src.parsed;
    const p = lib.reconcile(rows, periods, src.catalog, Number(year), Number(term), choices);
    if (ignored.length) p.notes.push(`읽지 않은 열: ${ignored.join(', ')}`);
    p.courses = p.courses.map((c) => ({ ...c, include: !skipped.has(c.name) }));
    p.commonBlocks = p.commonBlocks
      .map((b) => ({ ...b, key: `${b.day}-${b.start}`, label: labels[`${b.day}-${b.start}`] === undefined ? b.label : labels[`${b.day}-${b.start}`] }))
      .filter((b) => b.label !== null);
    return p;
  }, [src, lib, year, term, choices, skipped, labels]);

  const issues = useMemo(() => checkPlan(plan), [plan]);
  // 그대로인 분반은 감춘다 — 새로 생기거나 바뀌는 것, 과목 연결을 골라야 하는 것만 본다.
  const shown = useMemo(() => (plan?.courses ?? [])
    .map((c) => ({ ...c, sections: c.sections.filter((s) => s.status !== 'same') }))
    .filter((c) => c.sections.length || c.candidates.length), [plan]);
  const errors = src?.parsed.errors ?? [];

  async function apply() {
    setBusy('적용 중…'); setErr('');
    try {
      const deleteStale = plan.stale.filter((s) => stale.has(`${s.courseCode}|${s.sectionNo}`));
      const r = await lib.applyPlan(plan, { deleteStale, onProgress: (d, t) => setBusy(`적용 중… ${d}/${t}`) });
      const removed = r.removed?.sections ? ` · 삭제 ${r.removed.sections}${r.removed.entries ? `(생도 시간표 ${r.removed.entries}건)` : ''}` : '';
      const summary = `적용 완료 — 새 분반 ${plan.stats.newSections} · 변경 ${plan.stats.changedSections}${removed}`;
      setSrc(null); setPaste(''); reset(); setResult(summary);
      onApplied?.();
    } catch (e) {
      setErr('적용 실패: ' + (e?.message || e));
    } finally { setBusy(''); }
  }

  const template = () => import('../lib/syllabus').then((l) => downloadCsv('강의양식.csv', l.CSV_TEMPLATE));
  async function current() {
    setErr('');
    try {
      const l = await import('../lib/syllabus');
      const text = l.exportCatalogCsv(await getCatalog({ force: true }), Number(year), Number(term));
      if (text === l.CSV_HEADER) return setErr(`${year}-${term} 학기에 등록된 분반이 없습니다.`);
      await downloadCsv(`강의_${year}-${term}.csv`, text);
    } catch (e) { setErr('내려받기 실패: ' + (e?.message || e)); }
  }

  const toggle = (set, key) => { const next = new Set(set); if (!next.delete(key)) next.add(key); return next; };

  return (
    <div className="syl">
      <section className="syl-step">
        <p className="note">이용·배포 허락을 받은 자료만 기기에서 작성하세요. 내부 자료와 교직원 정보를 외부 서비스에 올리지 마세요.</p>
        <div className="adm-form-grid">
          <label className="field"><span className="field-label">연도</span>
            <input type="number" value={year} onChange={(e) => setYear(e.target.value)} /></label>
          <label className="field"><span className="field-label">학기</span>
            <select value={term} onChange={(e) => setTerm(e.target.value)}><option value={1}>1</option><option value={2}>2</option></select></label>
        </div>
        <div className="adm-btn-row syl-get">
          <button className="btn-ghost" type="button" onClick={current}>지금 자료 받기</button>
          <button className="btn-ghost" type="button" onClick={template}>빈 양식 받기</button>
        </div>
        <label className="btn-add btn-block syl-file">
          {busy || '작성한 파일 올리기'}
          <input type="file" accept=".csv,.xlsx,.cell,.tsv,.txt" disabled={!!busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';   // 고친 같은 파일을 다시 골라도 읽도록
              if (f) load(f.name, async (l) => l.readSheet(await f.arrayBuffer()));
            }} />
        </label>
        <details className="syl-fold">
          <summary>붙여넣기</summary>
          <label className="field syl-paste">
            <textarea rows={5} aria-label="표 붙여넣기" placeholder={'과목명,분반,담당교수,학과,강의시간,강의실,과목코드'}
              value={paste} onChange={(e) => setPaste(e.target.value)} />
          </label>
          <button className="btn-add btn-block" disabled={!!busy || !paste.trim()} onClick={() => load('붙여넣기', async () => paste)}>확인</button>
        </details>
      </section>

      {err && <p className="error-msg" role="alert">{err}</p>}
      {result && <p className="admin-msg is-ok" role="status">{result}</p>}

      {errors.length > 0 && (
        <section className="syl-step syl-issues" role="alert">
          <p className="syl-issues-head">{src.name} — 고칠 곳 {errors.length}개</p>
          <ul>{errors.map((m) => <li key={m} className="is-error">{m}</li>)}</ul>
        </section>
      )}

      {plan && (
        <section className="syl-step syl-plan">
          <p className="syl-sum">
            {src.name} · 새 분반 <b>{plan.stats.newSections}</b> · 변경 <b>{plan.stats.changedSections}</b>
            {' '}· 그대로 {plan.stats.reusedSections - plan.stats.changedSections}
          </p>

          {issues.length > 0 && (
            <div className="syl-issues">
              <p className="syl-issues-head">확인할 것 {issues.length}개</p>
              <ul>
                {issues.map((x) => (
                  <li key={x.title + x.detail} className={x.level === 'error' ? 'is-error' : ''}>
                    <b>{x.title}</b>
                    <span className="muted">{x.detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {shown.length > 0 && (
            <div className="syl-list">
              {shown.map((c) => (
                <div className={`syl-course${c.action === 'similar' || c.action === 'ambiguous' ? ' is-warn' : ''}`} key={c.name}>
                  <label className="syl-course-head">
                    <input type="checkbox" checked={c.include} onChange={() => setSkipped(toggle(skipped, c.name))} />
                    <b>{c.name}</b>
                    {c.action === 'create' && <span className="tag tag-primary">새 과목</span>}
                  </label>
                  {c.candidates.length > 0 && (
                    <select className="syl-course-pick" aria-label={`${c.name} 연결`} value={c.code ?? ''}
                      onChange={(e) => setChoices({ ...choices, [c.name]: e.target.value || null })}>
                      <option value="">새 과목 «{c.name}»</option>
                      {c.candidates.map((cd) => (
                        <option key={cd.code} value={cd.code}>기존 «{cd.name}» · {cd.sectionCount}분반</option>
                      ))}
                    </select>
                  )}
                  <div className="syl-sections">
                    {c.sections.map((s) => {
                      return (
                        <div className="syl-sec" key={s.sectionNo}>
                          <b>{s.sectionNo}분반</b> <span className={`tag ${s.status === 'new' ? 'tag-primary' : 'tag-warn'}`}>{s.status === 'new' ? '새' : '변경'}</span>
                          {s.prev && <div className="muted syl-sec-prev"><s>{line(s.prev)}</s></div>}
                          <div>{line(s)}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {plan.commonBlocks.length > 0 && (
            <details className="syl-collapse">
              <summary className="section-label adm-sub-label">공통 공강 시간 ({plan.commonBlocks.length})</summary>
              <div className="syl-list">
                {plan.commonBlocks.map((b) => (
                  <div className="syl-block" key={b.key}>
                    <span className="syl-block-when">{DAY[b.day]} {b.start}{b.end > b.start ? `~${b.end}` : ''}교시</span>
                    <input className="syl-block-label" list="syl-block-names" maxLength={20} placeholder="이름" aria-label="이름"
                      value={b.label} onChange={(e) => setLabels({ ...labels, [b.key]: e.target.value })} />
                    <button className="rev-del-btn" aria-label="빼기" onClick={() => setLabels({ ...labels, [b.key]: null })}>×</button>
                  </div>
                ))}
              </div>
              <datalist id="syl-block-names">
                {['생도대시간', '군사훈련', '자율선택형교과', '전 생도 연구시간', '체육'].map((v) => <option key={v} value={v} />)}
              </datalist>
            </details>
          )}

          {plan.stale.length > 0 && (
            <details className="syl-collapse">
              <summary className="section-label adm-sub-label">파일에 없는 분반 ({plan.stale.length}{stale.size ? ` · 삭제 ${stale.size}` : ''})</summary>
              <div className="adm-btn-row">
                <button type="button" className="btn-ghost btn-sm"
                  onClick={() => setStale(stale.size ? new Set() : new Set(plan.stale.map((s) => `${s.courseCode}|${s.sectionNo}`)))}>
                  {stale.size ? '선택 해제' : '전체 선택'}
                </button>
              </div>
              <div className="syl-list">
                {plan.stale.map((s) => {
                  const key = `${s.courseCode}|${s.sectionNo}`;
                  return (
                    <label className="syl-sec syl-sec-pick" key={key}>
                      <input type="checkbox" checked={stale.has(key)} onChange={() => setStale(toggle(stale, key))} />
                      <b>{s.courseName}</b> {s.sectionNo}분반 · {s.professorName || '교수 미정'} · {fmtTimes(s.times)}
                    </label>
                  );
                })}
              </div>
            </details>
          )}

          <div className="syl-apply">
            <button className={stale.size ? 'btn-danger btn-block' : 'btn-add btn-block'} disabled={!!busy} onClick={apply}>
              {busy || (stale.size ? `적용하고 ${stale.size}개 삭제` : '적용')}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
