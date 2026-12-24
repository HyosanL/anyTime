// 관리자: 시험시간표(/admin/exam) 편집.
// 문서를 통째로 불러와 이 화면에서 고친 뒤 '저장'으로 한 번에 보낸다. 권한·형식은 서버가 다시 검사한다.
import { useEffect, useState } from 'react';
import BackButton from '../components/BackButton';
import { useAuthContext } from '../contexts/AuthContext';
import { callAdmin } from '../lib/admin';
import { addDays, cellDate, editColumn, parseWorkbook, todayStr, unzip } from '../lib/exam';
import { listExams } from '../lib/studyStore';
import '../styles/study.css';
import '../styles/admin.css';

const put = (list, i, patch) => list.map((x, j) => (j === i ? { ...x, ...patch } : x));
const drop = (list, i) => list.filter((_, j) => j !== i);

// 편집 화면의 틀: 관리자 확인, 목록, 저장/삭제 결과 안내.
function useEditor(load) {
  const { cadet } = useAuthContext();
  const [list, setList] = useState([]);
  const [draft, setDraft] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');

  const reload = () => load(true).then(setList).catch(() => setMsg('목록을 불러오지 못했습니다.'));
  useEffect(() => { if (cadet?.isAdmin) reload(); }, [cadet?.isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (next, isNew = false) => {
    if (dirty && !confirm('저장하지 않은 변경을 버릴까요?')) return;
    setDraft(next); setDirty(isNew); setMsg('');
  };
  const edit = (patch) => { setDraft((d) => ({ ...d, ...patch })); setDirty(true); };
  async function send(action, payload, done) {
    setMsg('처리 중…');
    const r = await callAdmin(action, payload);
    if (!r.ok) { setMsg(`실패했습니다 (${r.status}). 입력값을 확인하세요.`); return false; }
    setMsg(done); setDirty(false); await reload();
    return true;
  }
  return { isAdmin: !!cadet?.isAdmin, list, draft, setDraft, dirty, msg, setMsg, open, edit, send };
}

function Shell({ title, ed, children }) {
  return (
    <div className="page admin study">
      {/* 뒤로 가기로 저장 안 한 편집이 사라지지 않게. shortcut: 화면 쓸어넘기기는 못 막는다. */}
      <header className="page-header" onClickCapture={(e) => {
        if (ed.dirty && e.target.closest('button') && !confirm('저장하지 않은 변경을 버릴까요?')) e.stopPropagation();
      }}>
        <BackButton fallback="/admin" />
        <h2>{title}</h2>
      </header>
      {ed.msg && <p className="admin-msg is-ok" role="status">{ed.msg}</p>}
      {ed.isAdmin ? children : <p className="muted center">관리자만 볼 수 있습니다.</p>}
    </div>
  );
}

// 저장 버튼은 둘뿐: 게시 / 게시하지 않고 저장. 삭제는 작게.
function SaveBar({ ed, action, field, onDelete }) {
  const { draft } = ed;
  const save = async (published) => {
    const next = { ...draft, published };
    if (!await ed.send(action, { [field]: next }, published ? '게시했습니다.' : '저장했습니다(사용자에게는 안 보임).')) return;
    // 시험시간표의 학기·종류를 바꿔 저장하면 새 문서가 된다 — 옛 문서는 지운다.
    const { from } = draft;
    if (from && (from.year !== next.year || from.term !== next.term || from.kind !== next.kind)) {
      await ed.send('delete_exam', from, '옮겨 저장했습니다.');
    }
    ed.setDraft(from ? { ...next, from: { year: next.year, term: next.term, kind: next.kind } } : next);
  };
  return (
    <section className="card card-pad"><div className="edit-row">
      <button type="button" className="btn btn-primary grow" onClick={() => save(true)}>
        {draft.published ? '저장 (게시 중)' : '게시하기'}
      </button>
      <button type="button" className="link-btn" onClick={() => save(false)}>{draft.published ? '게시 내리기' : '임시 저장'}</button>
      <button type="button" className="link-btn" onClick={onDelete}>삭제</button>
    </div></section>
  );
}

function JsonImport({ onData, ed }) {
  async function read(file) {
    if (!file) return;
    try { onData(JSON.parse(await file.text())); } catch { ed.setMsg('JSON 파일을 읽지 못했습니다.'); }
  }
  return (
    <details>
      <summary>기기에서 JSON 가져오기</summary>
      <p className="note">사용 허락을 받은 자료만 기기에서 작성하고 원본과 대조한 뒤 저장하세요. 내부 자료를 외부 서비스에 올리지 마세요.</p>
      <div className="edit-row">
        <input type="file" accept=".json,application/json" aria-label="JSON 파일" onChange={(e) => { read(e.target.files[0]); e.target.value = ''; }} />
      </div>
    </details>
  );
}

const examTitle = (e) => `${e.year}-${e.term} ${e.kind === 'mid' ? '중간' : '기말'}`;
const DAYS = ['월', '화', '수', '목', '금', '토', '일'];

export function AdminExam() {
  const ed = useEditor(listExams);
  const { list, draft } = ed;
  const [tab, setTab] = useState(0);
  const sheet = draft?.sheets[tab] ?? draft?.sheets[0];
  const index = draft?.sheets.indexOf(sheet);
  const editSheet = (patch) => ed.edit({ sheets: put(draft.sheets, index, patch) });
  const [column, setColumn] = useState(0);
  const [together, setTogether] = useState(false);   // 켜면 같은 칸을 쓰는 다른 과도 함께 바뀐다
  const visible = (c) => c.c0 <= column && column <= c.c1;
  const editCell = (i, patch) => editSheet({ cells: together ? put(sheet.cells, i, patch) : editColumn(sheet.cells, i, column, patch) });
  const removeCell = (i) => editSheet({ cells: together ? drop(sheet.cells, i) : editColumn(sheet.cells, i, column, null) });
  // 반·전공마다 주가 다를 수 있어, 고른 과의 시험을 통째로 옮긴다.
  const shift = (days) => {
    let cells = sheet.cells;
    sheet.cells.forEach((c, i) => {
      if (!visible(c)) return;
      const patch = { date: addDays(cellDate(c, draft.weekOf), days) };
      cells = together ? put(cells, i, patch) : editColumn(cells, i, column, patch);
    });
    editSheet({ cells });
  };

  async function upload(file) {
    if (!file) return;
    try {
      const sheets = parseWorkbook(await unzip(await file.arrayBuffer()));
      const now = new Date();
      const month = now.getMonth() + 1;
      setTab(0);
      ed.open({ year: now.getFullYear(), term: month >= 8 ? 2 : 1, kind: [4, 10].includes(month) ? 'mid' : 'final', published: false, weekOf: '', sheets }, true);
      ed.setMsg('읽었습니다. 시험 첫 주 날짜를 넣고 내용을 확인한 뒤 저장하세요.');
    } catch (e) {
      ed.setMsg(e.message);
    }
  }

  return (
    <Shell title="시험시간표" ed={ed}>
      <div className="study-cols">
      <aside>
      <section className="card card-pad">
        <div className="edit-row">
          {list.map((e) => (
            <button key={examTitle(e)} type="button" className="btn-ghost btn-sm" onClick={() => { setTab(0); ed.open({ ...e, from: { year: e.year, term: e.term, kind: e.kind } }); }}>
              {examTitle(e)}{e.published ? '' : ' (게시 전)'}
            </button>
          ))}
        </div>
        <label className="edit-row">셀 파일 올리기
          <input type="file" accept=".cell,.xlsx" onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} />
        </label>
        <JsonImport ed={ed} onData={(d) => {
          if (!Array.isArray(d.sheets) || !d.sheets.every((s) => Array.isArray(s.columns) && Array.isArray(s.cells))) { ed.setMsg('시험시간표 형식이 아닙니다.'); return; }
          setTab(0); ed.open({ weekOf: todayStr(), kind: 'final', ...d, published: false }, true);
        }} />
      </section>

      {draft && (
        <>
          <section className="card card-pad">
            <div className="edit-row">
              <input type="number" className="narrow" aria-label="연도" value={draft.year} onChange={(e) => ed.edit({ year: Number(e.target.value) })} />
              <select aria-label="학기" value={draft.term} onChange={(e) => ed.edit({ term: Number(e.target.value) })}>
                <option value={1}>1학기</option><option value={2}>2학기</option>
              </select>
              <select aria-label="종류" value={draft.kind} onChange={(e) => ed.edit({ kind: e.target.value })}>
                <option value="mid">중간</option><option value="final">기말</option>
              </select>
            </div>
            <label className="edit-row">시험 첫 주
              <input type="date" value={draft.weekOf ?? ''} onChange={(e) => ed.edit({ weekOf: e.target.value })} />
            </label>
            <p className="note">그 주의 아무 날짜나 넣으면 됩니다.</p>
          </section>

          <SaveBar ed={ed} action="set_exam" field="exam" onDelete={async () => {
            if (!confirm(`${examTitle(draft)} 시험시간표를 삭제할까요?`)) return;
            if (await ed.send('delete_exam', draft, '삭제했습니다.')) ed.setDraft(null);
          }} />

        </>
      )}
      </aside>
      <div>
      {draft && (
          <details className="card card-pad" open={window.matchMedia('(min-width: 900px)').matches}>
            <summary>칸 내용·날짜 직접 고치기</summary>
            <div className="edit-row">
              {draft.sheets.map((s, i) => (
                <button key={s.grade} type="button" className={`btn-sm ${s === sheet ? 'btn btn-primary' : 'btn-ghost'}`} onClick={() => { setTab(i); setColumn(0); }}>{s.grade}학년</button>
              ))}
            </div>
            <div className="edit-row">
              {sheet.columns.map((name, j) => (
                <button key={j} type="button" className={`btn-sm ${j === column ? 'btn btn-primary' : 'btn-ghost'}`} onClick={() => setColumn(j)}>{name}</button>
              ))}
            </div>
            <div className="edit-row">
              <input type="text" className="grow" aria-label="반/전공 이름" value={sheet.columns[column] ?? ''}
                onChange={(e) => editSheet({ columns: sheet.columns.map((x, j) => (j === column ? e.target.value : x)) })} />
              <label><input type="checkbox" checked={together} onChange={(e) => setTogether(e.target.checked)} /> 같이 보는 과도 함께 바꾸기</label>
            </div>
            <div className="edit-row">
              <button type="button" className="btn-ghost btn-sm" disabled={!draft.weekOf} onClick={() => shift(7)}>이 과 시험 1주 뒤로</button>
              <button type="button" className="btn-ghost btn-sm" disabled={!draft.weekOf} onClick={() => shift(-7)}>1주 앞으로</button>
            </div>
            {sheet.cells.map((c, i) => visible(c) && (
              <div className="edit-row cell-row" key={i}>
                <input type="date" aria-label="날짜" value={cellDate(c, draft.weekOf)}
                  onChange={(e) => editCell(i, { date: e.target.value, day: new Date(`${e.target.value}T00:00:00`).getDay() || c.day })} />
                <select aria-label="요일" value={c.day} onChange={(e) => editCell(i, { day: Number(e.target.value) })}>
                  {DAYS.map((d, j) => <option key={d} value={j + 1}>{d}</option>)}
                </select>
                <input type="number" className="narrow" aria-label="시작 교시" value={c.from} onChange={(e) => editCell(i, { from: Number(e.target.value) })} />
                <input type="number" className="narrow" aria-label="끝 교시" value={c.to} onChange={(e) => editCell(i, { to: Number(e.target.value) })} />
                <button type="button" className="link-btn" onClick={() => removeCell(i)}>삭제</button>
                <textarea className="grow" aria-label="과목(교수-강의실)" value={c.text} onChange={(e) => editCell(i, { text: e.target.value })} />
                {c.c1 > c.c0 && <small className="shared">{sheet.columns.slice(c.c0, c.c1 + 1).join(', ')} 공통</small>}
              </div>
            ))}
            <button type="button" className="btn-ghost btn-sm" onClick={() => editSheet({ cells: [...sheet.cells, { day: 1, from: 1, to: 2, c0: column, c1: column, text: '새 시험' }] })}>칸 추가</button>
          </details>
      )}
      </div>
      </div>
    </Shell>
  );
}
