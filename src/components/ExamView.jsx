import { lazy, Suspense, useRef, useCallback, useEffect, useMemo, useState } from 'react';
import TimetableGrid from './TimetableGrid';
import { detectConflicts } from '../lib/conflict';
import { lockScroll, unlockScroll } from '../lib/scrollLock';
import { addDays, cellDate, columnExams, linkKey, mondayOf, myExams, splitItems } from '../lib/exam';
import { applyExamEdits, koreaDate } from '../lib/examPlan';
import '../styles/study.css';

// 캔버스 렌더러는 저장 버튼을 누를 때만 받는다.
const TimetableImageSheet = lazy(() => import('./TimetableImageSheet'));

const DAY = ['', '월', '화', '수', '목', '금', '토', '일'];
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

// 홈 시간표 자리에 대신 뜬다. 고를 것 없이 내 시험을 수업 시간표와 같은 격자로 보여 주고,
// 다른 반·전공은 원할 때만 펼친다.
export default function ExamView({ doc, grade, mine, periods, links, onLink, edits = {}, onEdit, today = koreaDate() }) {
  const [pick, setPick] = useState(null);   // null=내 시험, ''=고르는 중, '학년:열'
  const [open, setOpen] = useState(null);   // 누른 시험 칸
  const [linking, setLinking] = useState('');   // 직접 연결 중인 과목명
  const [form, setForm] = useState(null);   // 고치거나 추가하는 시험
  const close = useCallback(() => setOpen(null), []);
  const closeForm = useCallback(() => setForm(null), []);
  const [image, setImage] = useState(null);   // 이미지로 저장할 주별 격자
  const closeImage = useCallback(() => setImage(null), []);
  const sheet = doc.sheets.find((s) => s.grade === grade) ?? doc.sheets[0];
  const found = useMemo(() => myExams(sheet, mine, {}, doc.weekOf, links), [sheet, mine, doc.weekOf, links]);
  const exams = useMemo(() => applyExamEdits(found, edits)
    .map((e) => ({ ...e, times: e.times.map((t, i) => ({ ...t, name: e.courseName, index: i })) })), [found, edits]);
  const missing = mine.filter((s) => !found.some((e) => e.id === s.id) && !edits[s.courseName]).map((s) => s.courseName);
  const listOf = (name) => (exams.find((e) => e.courseName === name)?.times ?? [])
    .map((t) => ({ date: t.date, from: t.startPeriod, to: t.endPeriod, room: t.room }));

  // 격자에 넣을 모양: [{ id, courseName, times:[{date,dayOfWeek,startPeriod,endPeriod,room}] }]
  let blocks = exams;
  if (pick) {
    const [g, col] = pick.split(':').map(Number);
    blocks = columnExams(doc.sheets.find((s) => s.grade === g), col).map((c, i) => {
      const items = splitItems(c.text);
      const time = { date: cellDate(c, doc.weekOf), dayOfWeek: c.day, startPeriod: c.from, endPeriod: c.to, room: items.length === 1 ? items[0].detail : '', items, mine: '' };
      return { id: `col${i}`, courseCode: `col${i}`, courseName: items.length === 1 ? items[0].name : `${items[0].name} 외 ${items.length - 1}`, times: [time] };
    });
  }

  // 주가 갈리면 주마다 격자를 따로 그린다.
  const weeks = [...new Set(blocks.flatMap((b) => b.times.map((t) => mondayOf(t.date))))].sort().map((week) => ({
    week,
    mine: blocks.map((b) => ({ ...b, times: b.times.filter((t) => mondayOf(t.date) === week) })).filter((b) => b.times.length),
  }));

  return (
    <div className="exam">
      {pick !== null && (
        <div className="exam-pick">
          <select aria-label="다른 반·전공" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="" disabled>반·전공 고르기</option>
            {doc.sheets.map((s) => (
              <optgroup key={s.grade} label={`${s.grade}학년`}>
                {s.columns.map((c, i) => <option key={i} value={`${s.grade}:${i}`}>{s.grade}학년 {c}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
      )}

      {weeks.map((w) => (
        <section key={w.week}>
          <TimetableGrid mine={w.mine} periods={periods} showProfessor={false} readOnly onSelect={setOpen} tableLabel={md(w.week) + ' 시작 주간 시험표'} dayHead={(d) => {
            const date = addDays(w.week, d - 1);
            const spoken = Number(date.slice(5, 7)) + '월 ' + Number(date.slice(8)) + '일 ' + DAY[d] + '요일';
            return <span className={date === today ? 'exam-today' : undefined}>
              <span aria-hidden="true">{DAY[d]}<small>{md(date)}</small></span>
              <span className="exam-speech">{date === today ? '오늘 ' : ''}{spoken}</span>
            </span>;
          }} />
          {/* 겹친 시험은 시간표의 목록과 별도로 경고한다. */}
          {detectConflicts({ mine: w.mine, periods }).pairs.map((p) => (
            <p key={p.a + p.b} className="study-warn" role="status">시험 시간이 겹칩니다: {p.a}, {p.b}</p>
          ))}
        </section>
      ))}
      {!pick && !weeks.length && <p className="muted center">{mine.length ? '자동으로 찾은 시험이 없어요. 아래에서 과목을 연결하거나 다른 반·전공을 확인하세요.' : '시간표에 과목을 담으면 내 시험을 찾아드려요.'}</p>}
      {!pick && missing.length > 0 && (
        <p className="exam-note">
          시험표에 없는 과목:
          {missing.map((name) => (
            <button key={name} type="button" className="link-btn" onClick={() => setLinking(linking === name ? '' : name)}>{name} 연결</button>
          ))}
        </p>
      )}
      {!pick && missing.includes(linking) && (
        <div className="exam-pick">
          <select aria-label={`${linking} 시험 고르기`} value="" onChange={(e) => { onLink(linking, e.target.value); setLinking(''); }}>
            <option value="" disabled>{linking}의 시험 고르기</option>
            {linkOptions(sheet).map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
        </div>
      )}
      {!pick && mine.filter((s) => links[s.courseName]).map((s) => (
        <p key={s.id} className="exam-note">
          직접 연결한 과목: {s.courseName}
          <button type="button" className="link-btn" onClick={() => onLink(s.courseName, '')}>해제</button>
        </p>
      ))}

      {pick === null && Object.keys(edits).map((name) => (
        <p key={name} className="exam-note">
          직접 고친 과목: {name}
          <button type="button" className="link-btn" onClick={() => onEdit(name, undefined)}>원래대로</button>
        </p>
      ))}
      {pick === null && (
        <button type="button" className="link-btn" onClick={() => setForm({ name: '', index: -1, date: doc.weekOf || today, from: periods[0]?.no, to: periods[0]?.no, room: '' })}>시험 추가</button>
      )}

      {weeks.length > 0 && (
        <button type="button" className="link-btn" onClick={() => setImage(weeks.map((w) => ({
          mine: w.mine.map((b) => ({ ...b, professorName: null, courseCode: b.courseName })),
          dayHead: (d) => `${DAY[d]} ${md(addDays(w.week, d - 1))}`,
        })))}>이미지 저장</button>
      )}

      <button type="button" className="link-btn" onClick={() => setPick(pick === null ? '' : null)}>
        {pick === null ? '다른 반·전공 보기' : '내 시험으로 돌아가기'}
      </button>
      <p className="exam-note">시험 일정과 강의실은 바뀔 수 있으니 공지를 확인하세요.</p>
      {image && (
        <Suspense fallback={null}>
          <TimetableImageSheet weeks={image} periods={periods}
            title={`${doc.year}-${doc.term} ${doc.kind === 'mid' ? '중간' : '기말'}시험`} onClose={closeImage} />
        </Suspense>
      )}
      {open && <ExamDetail time={open} onClose={close} own={!pick}
        onChange={() => { setForm({ name: open.name, index: open.index, date: open.date, from: open.startPeriod, to: open.endPeriod, room: open.room }); setOpen(null); }}
        onRemove={() => { onEdit(open.name, listOf(open.name).filter((_, i) => i !== open.index)); setOpen(null); }} />}
      {form && <ExamForm initial={form} periods={periods} names={mine.map((s) => s.courseName)} onClose={closeForm}
        onSave={({ name, index, ...exam }) => {
          const list = listOf(name);
          if (index < 0) list.push(exam); else list[index] = exam;
          onEdit(name, list);
          setForm(null);
        }} />}
    </div>
  );
}

// 직접 연결할 때 고르는 목록: 같은 요일·교시·과목은 한 줄로.
function linkOptions(sheet) {
  const map = new Map();
  for (const c of [...sheet.cells].sort((a, b) => a.day - b.day || a.from - b.from)) {
    for (const item of splitItems(c.text)) {
      const key = linkKey(c, item);
      const row = map.get(key) ?? { key, head: `${DAY[c.day]} ${c.from}~${c.to}교시 ${item.name}`, cols: new Set() };
      sheet.columns.slice(c.c0, c.c1 + 1).forEach((name) => row.cols.add(name));
      map.set(key, row);
    }
  }
  return [...map.values()].map((r) => ({
    key: r.key,
    label: r.cols.size === sheet.columns.length ? r.head : `${r.head} (${[...r.cols].join('·')})`,
  }));
}

// 대화상자 공통: 처음 초점, Tab 가두기, Esc, 배경 스크롤 잠금, 닫은 뒤 초점 되돌리기.
function useDialog(onClose, first) {
  const box = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    lockScroll();
    box.current.querySelector(first)?.focus({ preventScroll: true });
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab') return;
      const els = [...box.current.querySelectorAll('button, input:not(:disabled), select')];
      const next = els.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1);
      e.preventDefault();
      els[(next + els.length) % els.length].focus();
    };
    window.addEventListener('keydown', onKey);
    return () => { unlockScroll(); window.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [onClose, first]);
  return box;
}

// 한 시험 칸의 전체 교수-강의실. 내 교수의 줄은 굵게.
function ExamDetail({ time, onClose, own, onChange, onRemove }) {
  const box = useDialog(onClose, '.ios-guide-close');
  return (
    <div className="ios-guide-overlay" onClick={onClose}>
      <div ref={box} className="ios-guide exam-detail" role="dialog" aria-modal="true" aria-label="시험 강의실" onClick={(e) => e.stopPropagation()}>
        <p className="muted">{md(time.date)} {DAY[time.dayOfWeek]} {time.startPeriod}~{time.endPeriod}교시</p>
        {time.items.map((item) => (
          <section key={`${item.name}-${item.detail}`}>
            <h3>{item.name}</h3>
            <ul>
              {item.detail
                ? item.detail.split('/').map((g) => g.trim()).map((g) => <li key={g} className={g === time.mine ? 'is-mine' : undefined}>{g}</li>)
                : <li className="muted">강의실 표기 없음</li>}
            </ul>
          </section>
        ))}
        {own && (
          <div className="exam-actions">
            <button type="button" className="btn btn-ghost" onClick={onChange}>수정</button>
            <button type="button" className="btn btn-ghost exam-remove" onClick={onRemove}>삭제</button>
          </div>
        )}
        <button type="button" className="btn btn-primary ios-guide-close" onClick={onClose}>닫기</button>
      </div>
    </div>
  );
}

// 시험 하나를 직접 넣거나 고친다.
function ExamForm({ initial, periods, names, onClose, onSave }) {
  const [v, setV] = useState(initial);
  const set = (patch) => setV((old) => ({ ...old, ...patch }));
  const box = useDialog(onClose, initial.index < 0 ? 'input' : 'input[type=date]');
  const period = (key, label) => (
    <label className="field"><span className="field-label">{label}</span>
      <select value={v[key]} onChange={(e) => {
        const no = Number(e.target.value);
        set(key === 'from' ? { from: no, to: Math.max(no, v.to) } : { to: no, from: Math.min(no, v.from) });
      }}>
        {periods.map((p) => <option key={p.no} value={p.no}>{p.no}교시</option>)}
      </select>
    </label>
  );
  return (
    <div className="ios-guide-overlay" onClick={onClose}>
      <form ref={box} className="ios-guide exam-detail exam-form" role="dialog" aria-modal="true" aria-label={initial.index < 0 ? '시험 추가' : '시험 수정'}
        onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); onSave({ ...v, name: v.name.trim(), room: v.room.trim() }); }}>
        <label className="field"><span className="field-label">과목</span>
          <input list="exam-names" value={v.name} required pattern=".*\S.*" maxLength={40} disabled={initial.index >= 0}
            onChange={(e) => set({ name: e.target.value })} />
          <datalist id="exam-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
        </label>
        <label className="field"><span className="field-label">날짜</span>
          <input type="date" value={v.date} required onChange={(e) => set({ date: e.target.value })} />
        </label>
        <div className="exam-actions">{period('from', '시작')}{period('to', '끝')}</div>
        <label className="field"><span className="field-label">강의실</span>
          <input value={v.room} maxLength={40} onChange={(e) => set({ room: e.target.value })} />
        </label>
        <div className="exam-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>취소</button>
          <button type="submit" className="btn btn-primary">저장</button>
        </div>
      </form>
    </div>
  );
}
