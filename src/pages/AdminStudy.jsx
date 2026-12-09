// 관리자: 이수과정(/admin/curriculum)·시험시간표(/admin/exam) 편집.
// 문서를 통째로 불러와 이 화면에서 고친 뒤 '저장'으로 한 번에 보낸다. 권한·형식은 서버가 다시 검사한다.
import { useEffect, useState } from 'react';
import BackButton from '../components/BackButton';
import { useAuthContext } from '../contexts/AuthContext';
import { callAdmin } from '../lib/admin';
import { getCatalog } from '../lib/cache';
import { TRACKS } from '../lib/curriculum';
import { seedCurricula } from '../lib/curriculumSeed';
import { addDays, cellDate, editColumn, normName, parseWorkbook, todayStr, unzip } from '../lib/exam';
import { listCurricula, listExams } from '../lib/studyStore';
import '../styles/study.css';
import '../styles/admin.css';

const csv = (v) => (v ?? []).join(', ');
const uncsv = (s) => s.split(',').map((x) => x.trimStart());   // 끝 공백·빈 항목은 서버가 정리(여기서 지우면 띄어쓰기를 못 친다)
const put = (list, i, patch) => list.map((x, j) => (j === i ? { ...x, ...patch } : x));
const drop = (list, i) => list.filter((_, j) => j !== i);

// 두 편집 화면이 같이 쓰는 틀: 관리자 확인, 목록, 저장/삭제 결과 안내.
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
    if (await ed.send(action, { [field]: next }, published ? '게시했습니다.' : '저장했습니다(사용자에게는 안 보임).')) ed.setDraft(next);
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

// 사진·ebook 은 AI 대화창에 파일과 함께 아래 안내문을 주고, 받은 JSON 을 여기서 불러온다.
function JsonImport({ prompt: text, onData, ed }) {
  async function read(file) {
    if (!file) return;
    try { onData(JSON.parse(await file.text())); } catch { ed.setMsg('JSON 파일을 읽지 못했습니다.'); }
  }
  return (
    <details>
      <summary>사진·ebook에서 가져오기</summary>
      <p className="note">1. 안내문을 복사해 AI 대화창에 사진/파일과 함께 보냅니다. 2. 받은 JSON 파일을 올립니다. 3. 원본과 대조한 뒤 저장합니다.</p>
      <div className="edit-row">
        <button type="button" className="btn-ghost btn-sm" onClick={() => navigator.clipboard.writeText(text).then(() => ed.setMsg('안내문을 복사했습니다.'))}>안내문 복사</button>
        <input type="file" accept=".json,application/json" aria-label="JSON 파일" onChange={(e) => { read(e.target.files[0]); e.target.value = ''; }} />
      </div>
    </details>
  );
}

const CURRICULUM_PROMPT = `첨부한 공군사관학교 교육안내서(교과과정표, 권장이수체계, 전공별 권장 이수체계)를 아래 JSON 하나로 옮겨 줘. 원문에 없는 내용은 만들지 말고, 서로 안 맞는 곳은 JSON 밖에 따로 적어 줘.
{"cohort":79,"total":140,"areas":[{"id":"gen","name":"교양","need":0},{"id":"mil","name":"군사학","need":0},{"id":"major","name":"전공","need":0}],
"majors":[{"id":"cs","name":"컴퓨터·사이버과학","track":"sci"}],"electiveAreas":[{"name":"인간과 사회","courses":["과목명"]}],"electiveNeed":{"hum":0,"sci":0},
"courses":[{"id":"고유값","name":"과목명","credit":3,"area":"gen","year":2,"term":1,"majors":["cs"],"options":["택1 후보"],"note":""}]}
규칙: 전공 id 는 ir, biz, pol, cs, ai, aero, space, mech, ee, sys. track 은 문과 hum, 이과 sci. 1학년은 term 0 이고 majors 대신 "track" 으로 대상 표시. majors 가 없으면 전 전공.`;

const EXAM_PROMPT = `첨부한 시험시간표를 아래 JSON 하나로 옮겨 줘. 글자는 원문 그대로, 안 읽히는 칸은 JSON 밖에 따로 알려 줘.
{"year":2027,"term":1,"kind":"mid","weekOf":"2027-04-19","sheets":[{"grade":1,"columns":["1반","2반"],"cells":[{"day":1,"from":1,"to":2,"c0":0,"c1":1,"text":"과목(교수-강의실)"}]}]}
규칙: day 는 월=1. from/to 는 교시. c0/c1 은 칸이 걸친 첫/끝 열 번호(0부터). 첫 주가 아닌 날에 보는 칸은 "date":"YYYY-MM-DD" 를 추가. 중간 kind=mid, 기말 final.`;

// ─────────────────────────── 이수과정 ───────────────────────────
export function AdminCurriculum() {
  const ed = useEditor(listCurricula);
  const { list, draft } = ed;
  const [major, setMajor] = useState('');
  const [sem, setSem] = useState('21');
  const [names, setNames] = useState([]);

  useEffect(() => { getCatalog().then((c) => setNames([...new Set((c.courses ?? []).map((x) => x.name))])).catch(() => {}); }, []);
  const known = new Set(names.map(normName));

  async function importSeed() {
    const have = new Set(list.map((c) => c.cohort));
    const add = seedCurricula().filter((c) => !have.has(c.cohort));
    if (!add.length) { ed.setMsg('76~78기가 이미 있습니다.'); return; }
    for (const curriculum of add) if (!(await ed.send('set_curriculum', { curriculum }, `${curriculum.cohort}기를 게시 전 상태로 넣었습니다.`))) return;
  }

  // 이미 게시한 기수에 교양 영역만 덧붙인다(다른 수정 내용은 그대로).
  const noAreas = list.filter((c) => !c.electiveAreas && seedCurricula().some((s) => s.cohort === c.cohort));
  async function addAreas() {
    for (const c of noAreas) {
      const { electiveAreas, electiveNeed } = seedCurricula().find((s) => s.cohort === c.cohort);
      if (!(await ed.send('set_curriculum', { curriculum: { ...c, electiveAreas, electiveNeed } }, `${c.cohort}기에 교양 영역을 넣었습니다.`))) return;
    }
    ed.setDraft(null);
  }

  function copyFrom(src) {
    const cohort = Number(prompt('새 기수 번호', String(Math.max(...list.map((c) => c.cohort)) + 1)));
    if (!cohort) return;
    if (list.some((c) => c.cohort === cohort)) { ed.setMsg(`${cohort}기가 이미 있습니다.`); return; }
    ed.open({ ...structuredClone(src), cohort, published: false }, true);
  }

  const courses = draft?.courses ?? [];
  const shown = courses.map((c, i) => [c, i]).filter(([c]) =>
    c.year * 10 + c.term === Number(sem) && (!major || !c.majors?.length || c.majors.includes(major)));
  const editCourse = (i, patch) => ed.edit({ courses: put(courses, i, patch) });

  return (
    <Shell title="이수과정" ed={ed}>
      <div className="study-cols">
      <aside>
      <section className="card card-pad">
        <div className="edit-row">
          {list.map((c) => (
            <button key={c.cohort} type="button" className="btn-ghost btn-sm" onClick={() => ed.open(c)}>
              {c.cohort}기{c.published ? '' : ' (게시 전)'}
            </button>
          ))}
          {[76, 77, 78].some((n) => !list.some((c) => c.cohort === n)) && (
            <button type="button" className="btn-ghost btn-sm" onClick={importSeed}>76~78기 초기 데이터 넣기</button>
          )}
        </div>
        {noAreas.length > 0 && (
          <button type="button" className="btn btn-primary btn-sm" disabled={ed.dirty} onClick={addAreas}>
            {noAreas.map((c) => `${c.cohort}기`).join('·')}에 교양 영역 넣기
          </button>
        )}
        <details>
        <summary>새 기수 추가</summary>
        {draft && <button type="button" className="link-btn" onClick={() => copyFrom(draft)}>{draft.cohort}기를 복사해 만들기</button>}
        <JsonImport ed={ed} prompt={CURRICULUM_PROMPT} onData={(d) => {
          if (!d.cohort || !Array.isArray(d.courses) || !Array.isArray(d.areas) || !Array.isArray(d.majors)) { ed.setMsg('이수과정 형식이 아닙니다.'); return; }
          ed.open({ total: 140, electives: [], ...d, published: false }, true);
        }} />
        </details>
      </section>

      {draft && (
        <>
          <section className="card card-pad">
            <strong>{draft.cohort}기 {ed.dirty && <span className="muted">· 저장 안 됨</span>}</strong>
            <details>
              <summary>학점 기준 · 전공 목록 · 교양선택 후보</summary>
            {draft.areas.map((a, i) => (
              <div className="edit-row" key={a.id}>
                <input type="text" className="grow" aria-label="영역 이름" value={a.name} onChange={(e) => ed.edit({ areas: put(draft.areas, i, { name: e.target.value }) })} />
                <input type="number" className="narrow" aria-label="기준 학점" value={a.need} onChange={(e) => ed.edit({ areas: put(draft.areas, i, { need: e.target.value }) })} />
              </div>
            ))}
              {draft.majors.map((m, i) => (
                <div className="edit-row" key={i}>
                  <input type="text" className="narrow" aria-label="전공 코드(바꾸지 않음)" value={m.id} onChange={(e) => ed.edit({ majors: put(draft.majors, i, { id: e.target.value }) })} />
                  <input type="text" className="grow" aria-label="전공 이름" value={m.name} onChange={(e) => ed.edit({ majors: put(draft.majors, i, { name: e.target.value }) })} />
                  <select aria-label="계열" value={m.track} onChange={(e) => ed.edit({ majors: put(draft.majors, i, { track: e.target.value }) })}>
                    {Object.entries(TRACKS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  <button type="button" className="link-btn" onClick={() => confirm(`'${m.name}' 전공을 지울까요?`) && ed.edit({ majors: drop(draft.majors, i) })}>삭제</button>
                </div>
              ))}
              <button type="button" className="link-btn" onClick={() => ed.edit({ majors: [...draft.majors, { id: `m${Date.now()}`, name: '새 전공', track: 'sci' }] })}>전공 추가</button>
              {draft.electiveAreas ? (
                <>
                  {draft.electiveAreas.map((a, i) => (
                    <div className="edit-row" key={i}>
                      <input type="text" className="grow" aria-label="교양 영역 이름" value={a.name} onChange={(e) => ed.edit({ electiveAreas: put(draft.electiveAreas, i, { name: e.target.value }) })} />
                      <textarea className="grow" aria-label={`${a.name} 과목(쉼표로 구분)`} value={csv(a.courses)} onChange={(e) => ed.edit({ electiveAreas: put(draft.electiveAreas, i, { courses: uncsv(e.target.value) }) })} />
                    </div>
                  ))}
                  <div className="edit-row">
                    {Object.entries(TRACKS).map(([k, v]) => (
                      <label key={k}>{v} 교양선택 학점
                        <input type="number" className="narrow" value={draft.electiveNeed?.[k] ?? 0} onChange={(e) => ed.edit({ electiveNeed: { ...draft.electiveNeed, [k]: Number(e.target.value) } })} />
                      </label>
                    ))}
                  </div>
                </>
              ) : (
                <div className="edit-row">
                  <textarea className="grow" aria-label="교양선택 후보(쉼표로 구분)" value={csv(draft.electives)} onChange={(e) => ed.edit({ electives: uncsv(e.target.value) })} />
                </div>
              )}
            </details>
          </section>
          <SaveBar ed={ed} action="set_curriculum" field="curriculum" onDelete={async () => {
            if (!confirm(`${draft.cohort}기 이수과정을 삭제할까요?`)) return;
            if (await ed.send('delete_curriculum', { cohort: draft.cohort }, '삭제했습니다.')) ed.setDraft(null);
          }} />
        </>
      )}
      </aside>
      <div>
      {draft && (
          <section className="card card-pad">
            <div className="edit-row">
              <select aria-label="전공" value={major} onChange={(e) => setMajor(e.target.value)}>
                <option value="">모든 전공</option>
                {draft.majors.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
              <select aria-label="학기" value={sem} onChange={(e) => setSem(e.target.value)}>
                <option value="10">1학년</option>
                {[21, 22, 31, 32, 41, 42].map((k) => <option key={k} value={k}>{Math.floor(k / 10)}-{k % 10}</option>)}
              </select>
            </div>
            <p className="note">이름이 바뀐 과목은 앞 칸에 현재 이름, '기존 수업명'에 교육안내서의 예전 이름을 적으세요. 시험시간표 자동 연결에도 쓰입니다. 빨간 테두리는 수업 DB에 없는 이름입니다.</p>
            <datalist id="db-courses">{names.map((n) => <option key={n} value={n} />)}</datalist>
            {shown.map(([c, i]) => {
              const found = [c.name, ...(c.aka ?? [])].some((n) => known.has(normName(n)));
              return (
                <div className="edit-row course-row" key={c.id}>
                  <input type="text" list="db-courses" aria-label="현재 수업명" className={`grow${names.length && !found ? ' is-unknown' : ''}`}
                    value={c.aka?.length ? c.aka[0] : c.name}
                    onChange={(e) => editCourse(i, c.aka?.length ? { aka: [e.target.value, ...c.aka.slice(1)] } : { name: e.target.value })} />
                  <input type="number" step="0.5" className="narrow" aria-label="학점" value={c.credit} onChange={(e) => editCourse(i, { credit: Number(e.target.value) })} />
                  <div className="course-extra">
                  <select aria-label="영역" value={c.area} onChange={(e) => editCourse(i, { area: e.target.value })}>
                    {draft.areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                  <input type="text" className="grow" aria-label="기존 수업명" placeholder="기존 수업명(바뀐 경우)"
                    value={c.aka?.length ? c.name : ''} onChange={(e) => {
                      const old = e.target.value;
                      if (old) editCourse(i, c.aka?.length ? { name: old } : { name: old, aka: [c.name] });
                      else if (c.aka?.length) editCourse(i, { name: c.aka[0], aka: c.aka.slice(1) });
                    }} />
                  </div>
                  <details className="grow">
                    <summary>더 고치기</summary>
                    <div className="edit-row">
                      {draft.majors.map((m) => (
                        <label key={m.id}>
                          <input type="checkbox" checked={c.majors?.includes(m.id) ?? false}
                            onChange={(e) => editCourse(i, { majors: e.target.checked ? [...(c.majors ?? []), m.id] : c.majors.filter((x) => x !== m.id) })} />
                          {m.name}
                        </label>
                      ))}
                    </div>
                    <p className="note">전공을 하나도 고르지 않으면 모든 전공 대상입니다.{c.track ? ` (${TRACKS[c.track]} 계열만)` : ''}</p>
                    <div className="edit-row">
                      <textarea className="grow" aria-label="선택 후보(쉼표로 구분)" placeholder="택1 후보(쉼표로 구분)" value={csv(c.options)} onChange={(e) => editCourse(i, { options: e.target.value ? uncsv(e.target.value) : [] })} />
                      <input type="text" className="grow" aria-label="주석" placeholder="주석" value={c.note ?? ''} onChange={(e) => editCourse(i, { note: e.target.value })} />
                    </div>
                  </details>
                  <button type="button" className="link-btn" onClick={() => confirm(`'${c.aka?.[0] || c.name}'을(를) 지울까요?`) && ed.edit({ courses: drop(courses, i) })}>삭제</button>
                </div>
              );
            })}
            <button type="button" className="btn-ghost btn-sm" onClick={() => ed.edit({
              courses: [...courses, {
                id: `c${Date.now()}`, name: '새 과목', credit: 3, area: draft.areas[0].id,
                year: Math.floor(sem / 10), term: sem % 10, ...(major && { majors: [major] }),
              }],
            })}>과목 추가</button>
          </section>
      )}
      </div>
      </div>
    </Shell>
  );
}

// ─────────────────────────── 시험시간표 ───────────────────────────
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
            <button key={examTitle(e)} type="button" className="btn-ghost btn-sm" onClick={() => { setTab(0); ed.open(e); }}>
              {examTitle(e)}{e.published ? '' : ' (게시 전)'}
            </button>
          ))}
        </div>
        <label className="edit-row">셀 파일 올리기
          <input type="file" accept=".cell,.xlsx" onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} />
        </label>
        <JsonImport ed={ed} prompt={EXAM_PROMPT} onData={(d) => {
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
