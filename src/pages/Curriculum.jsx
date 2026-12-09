import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import BackButton from '../components/BackButton';
import { useAuthContext } from '../contexts/AuthContext';
import { getCatalog, currentSemester } from '../lib/cache';
import { DISCLAIMER, TRACKS, coursesFor, electiveStatus, gradeOf, groupBySemester, isDone, matchGrades, nameOf, oldNameOf, optionsOf, statusOf, summarize } from '../lib/curriculum';
import { listGrades } from '../lib/grades';
import { listCurricula, loadState, saveState } from '../lib/studyStore';
import '../styles/study.css';

export default function Curriculum() {
  const { session, cadet } = useAuthContext();
  const uid = session?.uid ?? cadet?.id;
  const [list, setList] = useState(null);
  const [state, setState] = useState(undefined);   // undefined=불러오는 중, null=아직 설정 전
  const [now, setNow] = useState(null);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState({});
  const [fixing, setFixing] = useState(false);
  const [grades, setGrades] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!uid) return;
    listCurricula(!!cadet?.isAdmin).then(setList).catch(() => setError('불러오지 못했습니다. 연결을 확인하세요.'));
    loadState(uid).then(setState).catch(() => setError('내 설정을 불러오지 못했습니다. 연결한 뒤 다시 열어 주세요.'));
    listGrades().then(setGrades).catch(() => setError('성적 기록을 못 불러와 지난 학기 기준으로만 계산했습니다.'));
    getCatalog().then((c) => setNow(currentSemester(c))).catch(() => setError('학기 정보를 불러오지 못했습니다.'));
  }, [uid, cadet?.isAdmin]);

  const cur = list?.find((c) => c.cohort === state?.cohort);
  const major = cur?.majors.find((m) => m.id === state?.majorId);
  const courses = useMemo(
    () => (cur && major ? coursesFor(cur, major.id, state.firstTrack) : []),
    [cur, major, state?.firstTrack]
  );

  function update(next) {
    setState(next);
    saveState(uid, next).catch(() => setError('저장하지 못했습니다. 이 기기에만 남아 있습니다.'));
  }

  const ready = list && state !== undefined && now;
  // 우선순위: 직접 체크 > 학점계산기 성적 > 지난 학기는 이수
  const recorded = cur ? matchGrades(cur, courses, grades) : null;
  const marks = { ...recorded?.done, ...state?.overrides };
  const elective = cur && major ? electiveStatus(cur, state.firstTrack || major.track, grades) : null;
  const sum = ready && cur && major ? summarize(cur, courses, now, marks) : null;
  const grade = cur && now ? gradeOf(cur.cohort, now.year) : 0;
  const curKey = now ? (grade === 1 ? 10 : grade * 10 + now.term) : 0;
  const groups = groupBySemester(courses);
  const nextKey = groups.map((g) => g.year * 10 + g.term).find((k) => k > curKey);

  return (
    <div className="page study">
      <header className="page-header">
        <BackButton />
        <h2>내 이수과정</h2>
      </header>

      <p className="study-warn" role="note">{DISCLAIMER}</p>
      {error && <p className="study-warn" role="alert">{error}</p>}

      {!ready ? (
        <p className="muted center">불러오는 중…</p>
      ) : !list.length ? (
        <p className="muted center">아직 게시된 이수과정이 없습니다.</p>
      ) : !cur || !major || editing ? (
        <Setup list={list} state={state} onSave={(s) => { update(s); setEditing(false); }} />
      ) : (
        <>
          <section className="card card-pad">
            <div className="study-head">
              <strong>{cur.cohort}기 {major.name}</strong>
              <button type="button" className="link-btn" onClick={() => setEditing(true)}>바꾸기</button>
            </div>
            <p className="study-total">{sum.total} <span className="muted">/ {cur.total}+α 학점</span></p>
            <ul className="study-areas">
              {cur.areas.map((a) => <li key={a.id}>{a.name} <b>{sum.by[a.id] ?? 0}</b>/{a.need}</li>)}
            </ul>
          </section>

          {elective.areas.length > 0 && (
            <section className="card card-pad">
              <div className="study-head">
                <strong>교양선택</strong>
                <span className="muted">{elective.credits} / {elective.need}학점</span>
              </div>
              <ul className="study-list is-flush">
                {elective.areas.map((a) => (
                  <li key={a.name}>
                    <div className="study-area">
                      <b className={a.taken.length ? 'is-done' : undefined}>{a.taken.length ? '✓' : '○'} {a.name}</b>
                      <span className="muted">{a.taken.join(', ') || '아직 없음'}</span>
                    </div>
                    {!a.taken.length && <details><summary>과목 보기</summary><small>{a.courses.join(', ')}</small></details>}
                  </li>
                ))}
              </ul>
              <p className="note">영역마다 1과목 이상. <Link to="/calc">학점 계산</Link>에 성적을 입력한 과목으로 판단합니다.</p>
            </section>
          )}

          {/* 다음 학기를 맨 위에, 나머지는 접어 둔다. */}
          {[...groups].sort((a, b) => (b.year * 10 + b.term === nextKey) - (a.year * 10 + a.term === nextKey)).map((g) => {
            const key = g.year * 10 + g.term;
            const label = g.year === 1 ? '1학년' : `${g.year}-${g.term}`;
            const tag = key === curKey ? '이번 학기' : key === nextKey ? '다음 학기' : '';
            const shown = open[key] ?? key === nextKey;
            return (
              <section key={key} className="card study-sem">
                <button type="button" className="study-sem-head" aria-expanded={shown} onClick={() => setOpen({ ...open, [key]: !shown })}>
                  <strong>{label}</strong>
                  {tag && <span className="study-tag">{tag}</span>}
                  <span className="muted">{g.courses.reduce((n, c) => n + (c.optional ? 0 : c.credit), 0)}학점 {shown ? '▴' : '▾'}</span>
                </button>
                {shown && (
                  <ul className="study-list">
                    {g.courses.map((c) => {
                      const status = statusOf(cur.cohort, c, now);
                      const done = isDone(c, status, marks);
                      const options = optionsOf(cur, c);
                      return (
                        <li key={c.id}>
                          <label>
                            {fixing && (
                              <input type="checkbox" checked={done}
                                onChange={(e) => update({ ...state, overrides: { ...state.overrides, [c.id]: e.target.checked } })} />
                            )}
                            <span>
                              {nameOf(c)}
                              {oldNameOf(c) && <small>기존: {oldNameOf(c)}</small>}
                              {c.note && <small>{c.note}</small>}
                            </span>
                            {!fixing && done && recorded.done[c.id] && <em>✓ 성적</em>}
                            {!fixing && (status === 'done' || recorded.done[c.id] === false) && !done && !c.optional && <em className="is-missed">미이수</em>}
                            <em>{c.credit}</em>
                          </label>
                          {options.length > 0 && (
                            <details><summary>이 중에서 선택</summary><small>{options.join(', ')}</small></details>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}

          <div className="study-fix">
            <p className="note">
              <Link to="/calc">학점 계산</Link>에 등급을 입력한 과목은 이수로 칩니다(F 제외).
              {recorded.unmatched.length > 0 && ` 이수과정에서 못 찾은 과목: ${recorded.unmatched.join(', ')}`}
            </p>
            <button type="button" className="link-btn" onClick={() => setFixing(!fixing)}>
              {fixing ? '고치기 끝' : '이수 내역이 다른가요?'}
            </button>
            {fixing && <p className="note">학기를 펼쳐 실제로 이수한 과목만 체크하세요. 지난 학기는 이수한 것으로 칩니다.</p>}
          </div>
        </>
      )}
    </div>
  );
}

// 누르면 바로 넘어간다: 기수 → 전공. 저장 버튼도 선택창도 없다.
function Setup({ list, state, onSave }) {
  const [cohort, setCohort] = useState(state?.cohort ?? null);
  const [crossed, setCrossed] = useState(false);
  const cur = list.find((c) => c.cohort === cohort);

  function choose(m) {
    const same = state?.cohort === cohort && state?.majorId === m.id;
    const firstTrack = crossed ? Object.keys(TRACKS).find((t) => t !== m.track) : m.track;
    onSave({ cohort, majorId: m.id, firstTrack, overrides: same ? state.overrides ?? {} : {} });
  }

  return (
    <section className="card card-pad study-setup">
      <h3>몇 기인가요?</h3>
      <div className="study-chips">
        {list.map((c) => (
          <button key={c.cohort} type="button" aria-pressed={c.cohort === cohort} onClick={() => setCohort(c.cohort)}>
            {c.cohort}기{c.published ? '' : ' (게시 전)'}
          </button>
        ))}
      </div>
      {cur && (
        <>
          <h3>전공을 누르세요</h3>
          <div className="study-chips is-majors">
            {cur.majors.map((m) => (
              <button key={m.id} type="button" aria-pressed={state?.cohort === cohort && state?.majorId === m.id} onClick={() => choose(m)}>{m.name}</button>
            ))}
          </div>
          <label className="study-cross">
            <input type="checkbox" checked={crossed} onChange={(e) => setCrossed(e.target.checked)} />
            1학년 때 계열(문과·이과)이 전공과 달랐어요
          </label>
        </>
      )}
    </section>
  );
}
