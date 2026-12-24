import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { auth } from '../firebase';
import { sessionGuard } from '../lib/push';
import { lastCheck, recordCheck, formatCheck } from '../lib/scheduleCheck';
import { clearScheduleSnapshots } from '../lib/cache';
import { useAuthContext } from '../contexts/AuthContext';
import Icon from '../components/Icon';
import NoticePopup from '../components/NoticePopup';
import FeedbackPopup from '../components/FeedbackPopup';
import PullToRefresh from '../components/PullToRefresh';
import TimetableGrid from '../components/TimetableGrid';
import TimetableSummary from '../components/TimetableSummary';
import TimetableSwitcher from '../components/TimetableSwitcher';
import { PaletteSheet } from '../components/PalettePicker';
import { removeSection } from '../lib/timetable';
import { getCatalog, getCatalogCached, subscribeCatalog, buildMyTimetable, currentSemester, semesterList } from '../lib/cache';
import { buildCommonBlocks, blockKey, readHidden, hideBlock, unhideAll } from '../lib/commonBlock';
import {
  listTimetables, readTimetablesCache, listEntries, readEntriesCache,
  createTimetable, renameTimetable, setPrimaryTimetable, deleteTimetable,
  readSelectedId, writeSelectedId, selectTimetable, readSelectedAt, pickTimetable, isOverlapError,
} from '../lib/timetable';
import { listCustomClasses, addCustomClass, removeCustomClass, readCustomCache, hmToMin } from '../lib/customClass';
import { detectConflicts } from '../lib/conflict';
import { buildSeed, seedDraft, readDraft, clearDraft } from '../lib/wizardDraft';
import { fetchFeedback, unreadCount } from '../lib/feedback';
import ExamView from '../components/ExamView';
import { examPeriod, examPlans, koreaDate, linkStore, readExamLinks, widgetExams } from '../lib/examPlan';
import { computeBlocks } from '../lib/nextClass';
import { setWidgetPick } from '../lib/native';
import { memberStudy, readStudyCache } from '../lib/studyStore';

// 캔버스 렌더러(lib/timetableImage)는 버튼을 누른 사람만 쓴다 → 첫 화면 번들에서 빼고 그때 받는다.
const TimetableImageSheet = lazy(() => import('../components/TimetableImageSheet'));

const EMPTY = [];
const DAYS = [[1, '월'], [2, '화'], [3, '수'], [4, '목'], [5, '금'], [6, '토'], [7, '일']];

// DB에 없는 강의를 시간표에 직접 추가하는 폼
function CustomClassForm({ onAdd }) {
  const [title, setTitle] = useState('');
  const [day, setDay] = useState(1);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('10:00');
  const [room, setRoom] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setErr('');
    if (!title.trim()) return setErr('강의명을 입력하세요.');
    const sm = hmToMin(start);
    const em = hmToMin(end);
    if (sm == null || em == null) return setErr('시작·끝 시각을 입력하세요.');
    if (em <= sm) return setErr('끝 시각이 시작보다 늦어야 합니다.');
    setBusy(true);
    const res = await onAdd({ title: title.trim(), day: Number(day), startMin: sm, endMin: em, room: room.trim() });
    setBusy(false);
    if (res && res.error) return setErr(res.error);
    setTitle('');
    setRoom('');
  }

  return (
    <form className="tt-add-form" onSubmit={submit}>
      <input className="tt-add-title" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="강의명 (예: 자율학습)" />
      <div className="tt-add-row">
        <select value={day} onChange={(e) => setDay(e.target.value)}>
          {DAYS.map(([v, l]) => <option key={v} value={v}>{l}요일</option>)}
        </select>
        <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
        <span className="tt-add-tilde">~</span>
        <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
      </div>
      <input maxLength={60} value={room} onChange={(e) => setRoom(e.target.value)} placeholder="강의실 (선택)" />
      {err && <p className="error-msg">{err}</p>}
      <button className="btn-add btn-block btn-sm" type="submit" disabled={busy}>{busy ? '추가 중…' : '시간표에 추가'}</button>
    </form>
  );
}

// 홈(화면3): 본인 뱃지 + 시간표(전환 가능, 캐시 우선 즉시 표시) + 직접 추가 + 네비.
// 시간표는 학기마다 여러 개 가질 수 있고(지난 학기·다음 학기 초안), 학기별 1개가 '확정'이다.
export default function Home() {
  const { session } = useAuthContext();
  return <MemberHome key={JSON.stringify([session?.uid, session?.metadata?.lastSignInTime])} />;
}

function MemberHome() {
  const { cadet, session } = useAuthContext();
  const navigate = useNavigate();
  const uid = session?.uid;
  // 관리자 여부는 이미 cadet 프로필에 실려 온다(useAuth) — 별도 is_admin RPC 왕복 불필요.
  const isAdmin = !!cadet?.isAdmin;

  const [catalog, setCatalog] = useState(null);
  const [timetables, setTimetables] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [contents, setContents] = useState(null);
  const [revision, setRevision] = useState(0);
  const [serverList, setServerList] = useState(false);
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  const failRead = useCallback(error => {
    setServerList(false);
    if (['permission-denied', 'unauthenticated'].includes(error.code)) {
      setContents(null);
      setTimetables([]);
      setSelectedId(null);
      void clearScheduleSnapshots();
      setOffline(false);
    } else setOffline(true);
  }, []);
  const [loading, setLoading] = useState(true);

  const [adding, setAdding] = useState(false);
  const [palOpen, setPalOpen] = useState(false);   // 시간표 색상 테마 시트(⚙️)
  const [imgSheetOpen, setImgSheetOpen] = useState(false);   // 시간표 이미지 저장 시트(🖼️)
  const [fbUnread, setFbUnread] = useState(0);   // 🚩 배지 — 안 읽은 피드백 수
  // 수강신청용 요약표(어느 시간표든 목록에서 바로) — { tt, entries, customs, loading }
  const [summary, setSummary] = useState(null);

  const selected = useMemo(
    () => timetables.find((t) => t.id === selectedId) ?? null,
    [timetables, selectedId]
  );
  const scope = selected && JSON.stringify([uid, selected.year, selected.term, selected.id]);
  const visible = scope && contents?.scope === scope ? contents : null;
  const entries = visible?.entries ?? EMPTY;
  const customClasses = visible?.customs ?? EMPTY;
  const semesters = useMemo(() => (catalog ? semesterList(catalog) : []), [catalog]);

  const current = useMemo(() => (catalog ? currentSemester(catalog) : null), [catalog]);
  const curKey = current ? current.year * 10 + current.term : 0;
  // 선택한 시간표가 현재보다 지난 학기인가 → 앞으로 유도 배너
  const isStale = !!(selected && curKey && (selected.year * 10 + selected.term) < curKey);
  // 현재 학기 확정본이 이미 있나(있으면 배너는 '전환'만, 없으면 '만들기')
  const currentPrimary = useMemo(
    () => (current ? timetables.find((t) => t.year === current.year && t.term === current.term && t.isPrimary) : null),
    [timetables, current]
  );
  // 수강계획(공개된 미래) 학기 중 내 시간표가 하나도 없는 것 — 약한 넛지
  const planningSem = useMemo(() => {
    if (!catalog || !curKey) return null;
    return semesterList(catalog)
      .filter((s) => s.year * 10 + s.term > curKey)
      .find((s) => !timetables.some((t) => t.year === s.year && t.term === s.term)) ?? null;
  }, [catalog, curKey, timetables]);

  // 시험시간표는 시간표 자리를 대신한다(전환 가능).
  const fromCache = ({ exams }) => ({ exams: exams.filter((e) => e.published) });
  // 첫 그림부터 로컬 캐시로 정한다 — 네트워크가 느리거나 없어도 시험표/수업표가 바로 맞게 뜬다.
  const [study, setStudy] = useState(() => fromCache(uid ? readStudyCache(uid) : { exams: [] }));
  const [, setPicked] = useState(null);   // 직접 고른 뒤 다시 그리기
  // 시험표에서 못 찾는 과목을 직접 이은 것. shortcut: 이 기기에만 저장, 기기 간 동기화가 필요해지면 users/{uid} 로.
  const [allLinks, setAllLinks] = useState(() => readExamLinks(session));
  const [today, setToday] = useState(() => koreaDate());
  useEffect(() => {
    if (!uid) return undefined;
    let on = true;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      setToday(koreaDate());
      memberStudy(session).then(data => { if (on) setStudy(data); }).catch(error => {
        if (on && ['permission-denied','unauthenticated'].includes(error.code)) {
          setStudy({ exams:[] });
        }
      });
    };
    let midnight;
    const onDay = () => {
      clearTimeout(midnight);
      if (document.visibilityState === 'hidden') return;
      refresh();
      const dayMs = 86400000;
      midnight = setTimeout(onDay, dayMs - (Date.now() + 9 * 3600000) % dayMs + 50);
    };
    onDay();
    document.addEventListener('visibilitychange', onDay);
    window.addEventListener('online', refresh);
    return () => {
      on = false;
      clearTimeout(midnight);
      document.removeEventListener('visibilitychange', onDay);
      window.removeEventListener('online', refresh);
    };
  }, [uid, session]);

  // 선택한 시간표의 학기 기준으로 격자를 조립한다(지난·다음 학기도 그대로 그려진다).
  const { mine, periods } = useMemo(() => {
    if (!catalog) return { mine: [], periods: [] };
    return buildMyTimetable(catalog, entries, selected);
  }, [catalog, entries, selected]);

  const exam = useMemo(() => examPlans(study, selected, mine, allLinks, today)[0],
    [study, selected, mine, allLinks, today]);
  // 1차는 날짜(시험 전 마지막 수업이 끝나면 시험표), 2차는 직접 고른 값 — 다음 자동 전환까지만 유효하다.
  const examBlocks = useMemo(() => (exam && visible
    ? computeBlocks(catalog, entries, customClasses, selected)
      .concat(widgetExams(study, selected, { mine, periods }, allLinks, today))
    : []), [exam, visible, catalog, entries, customClasses, selected, study, mine, periods, allLinks, today]);
  const autoExam = () => (examBlocks.some((b) => b.date) ? examPeriod(examBlocks) : !!exam?.during);
  const auto = autoExam();
  const [, setClock] = useState(auto);
  useEffect(() => {
    const check = () => setClock(autoExam());
    const timer = setInterval(check, 30000);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [examBlocks]);
  const pickKey = exam && linkStore(session) + exam.key;
  let pick = null;
  try { pick = JSON.parse(localStorage.getItem(pickKey)); } catch { /* 예전 형식 */ }
  const examView = !!exam && (pick?.auto === auto ? pick.exams : auto);
  // 자동 전환이 지나가면 골라 둔 값은 버린다(다시 살아나지 않게).
  useEffect(() => {
    if (pickKey && visible && pick && pick.auto !== auto) localStorage.removeItem(pickKey);
  });
  // 과목 연결과 직접 고친 시험은 같은 저장소의 다른 칸이다. value 가 undefined 면 지운다.
  const saveExam = (slot, name, value) => {
    const entry = { ...allLinks[slot], [name]: value };
    if (value === undefined) delete entry[name];
    const next = { ...allLinks, [slot]: entry };
    localStorage.setItem(linkStore(session), JSON.stringify(next));
    document.dispatchEvent(new Event('anytime:exam-changed'));
    setAllLinks(next);
  };
  const linkExam = (name, value) => saveExam(exam.linkId, name, value || undefined);
  const editExam = (name, list) => saveExam(exam.linkId + '|edits', name, list);
  const toggleExam = () => {
    const exams = !examView;
    const next = exams === auto ? null : { exams, auto, until: exam.range.end };
    if (next) localStorage.setItem(pickKey, JSON.stringify(next));
    else localStorage.removeItem(pickKey);
    setPicked(next);
    setWidgetPick(next, sessionGuard()).catch(() => {});
  };

  // 저장한 뒤 관리자가 분반 시간을 고치면 담아 둔 시간표가 겹치게 된다 — 격자는 겹친 칸을
  // 말없이 덮어써 경고가 없으니, 여기서 직접 찾아 배너로 알리고 겹친 칸을 강조한다.
  const conflicts = useMemo(
    () => detectConflicts({ mine, customClasses, periods }),
    [mine, customClasses, periods]
  );

  // 겹치게 된 시간표를 마법사로 넘겨 고친다 — 그 과목들로 초안을 심어 4단계(후보)로 보낸다.
  const openWizardFix = useCallback(() => {
    if (!selected) return;
    const seed = buildSeed(mine, `${selected.year}-${selected.term}`);
    if (!seed.picked.length) return;
    if (readDraft(uid) && !confirm('마법사에 짜던 초안이 있습니다.\n이 시간표의 과목으로 덮어쓰고 다시 짤까요?')) return;
    seedDraft(uid, seed);
    navigate('/wizard');
  }, [selected, mine, uid, navigate]);

  // 지난 학기에 있을 때 새 학기 시간표를 마법사로 짜러 간다.
  // 마법사는 초안이 없으면 currentSemester(날짜 인식)로 열리므로 시드 불필요 — 스테일 초안만 정리.
  const startNewSemesterWizard = useCallback(() => {
    if (readDraft(uid) && !confirm('마법사에 짜던 초안이 있습니다.\n새 학기로 새로 시작할까요?')) return;
    clearDraft();
    navigate('/wizard');
  }, [uid, navigate]);

  // 전 생도 공통 비수업 시간(생도대·군사훈련·공통연구) — 격자에 함께 깐다.
  // 생도마다 DB에 담지 않는다: 모두에게 똑같은 시간이라 저장할 이유가 없고(계정당 쓰기 0),
  // 학기가 바뀌면 카탈로그를 따라 저절로 바뀐다. 이름은 편람 격자에서 자동으로 온다.
  // 탭하면 숨길 수 있고, 숨김은 기기(localStorage)에만 남는다 — 서버 쓰기 0.
  const [hiddenBlocks, setHiddenBlocks] = useState(() => new Set());
  useEffect(() => { setHiddenBlocks(readHidden(selected)); }, [selected]);

  // 한 번만 조립하고, 숨김은 그 위에서 걸러 센다(같은 계산을 두 번 돌리지 않는다).
  const allBlocks = useMemo(
    () => (catalog && selected ? buildCommonBlocks(catalog, selected) : []),
    [catalog, selected]
  );
  const commonBlocks = useMemo(
    () => allBlocks.filter((b) => !hiddenBlocks.has(blockKey(b))),
    [allBlocks, hiddenBlocks]
  );
  const hiddenCount = allBlocks.length - commonBlocks.length;

  const handleHideBlock = useCallback((b) => {
    if (!selected) return;
    if (!confirm(`'${b.label}' 은(는) 전 생도 공통 공강 시간입니다.\n이 시간표에서 숨길까요? (이 기기에서만 숨겨집니다)`)) return;
    setHiddenBlocks(new Set(hideBlock(selected, b)));
  }, [selected]);

  const handleUnhideBlocks = useCallback(() => {
    if (!selected) return;
    setHiddenBlocks(unhideAll(selected));
  }, [selected]);

  // 시간표 목록 새로 받아 반영(생성·이름변경·확정·삭제 후 공통).
  const refreshList = useCallback(async (preferId = null) => {
    const list = await listTimetables();
    if (auth.currentUser !== session) return [];
    setServerList(true);
    setTimetables(list);
    const cur = catalog ? currentSemester(catalog) : null;
    const pick = pickTimetable(list, cur, preferId ?? readSelectedId(), readSelectedAt());
    setSelectedId(pick?.id ?? null);
    return list;
  }, [catalog, session]);

  // ── 목록: 현재 로그인에 속한 캐시 우선 → 백그라운드 갱신 ───────────────
  useEffect(() => {
    if (!uid) return;
    let active = true;
    const valid = sessionGuard();
    (async () => {
      // 1) 기기 캐시만으로 즉시 그린다 — 네트워크를 기다리지 않는다(느린 망·오프라인에서도 시간표가 뜬다).
      //    예전엔 여기서 getCatalog() 를 기다렸는데, 캐시가 비어 있으면 서버 동기화(6개 컬렉션)가
      //    끝날 때까지 캐시된 시간표 목록까지 같이 막혔다.
      const [cat0, cachedList] = await Promise.all([
        getCatalogCached(),
        readTimetablesCache(),
      ]);
      if (!active) return;
      if (cat0) setCatalog(cat0);
      const cur0 = cat0 ? currentSemester(cat0) : null;
      let cat = cat0;
      let cur = cur0;

      const cachedPick = pickTimetable(cachedList, cur0, readSelectedId(), readSelectedAt());
      if (cachedPick) {
        setTimetables(cachedList);
        setSelectedId(cachedPick.id);
      }
      if (active) setLoading(false);

      // 2) 카탈로그: 캐시가 있으면 이 호출은 즉시 반환(+낡았으면 뒤에서 갱신), 없을 때만 서버에서 받는다.
      //    실패해도 위 캐시 화면은 그대로다.
      if (!cat) {
        cat = await getCatalog().catch(() => null);
        if (!active) return;
        if (cat) { setCatalog(cat); cur = currentSemester(cat); }
      } else {
        getCatalog().catch(() => {});   // 캐시 반환 + 시한 지났으면 백그라운드 갱신
      }

      try {
        let list = await listTimetables();
        if (!active || !valid()) return;
        // 시간표가 하나도 없는 계정(신규 가입) → 이번 학기 시간표를 하나 만들어 준다.
        if (list.length === 0 && cur) {
          await createTimetable({ uid, year: cur.year, term: cur.term, name: '내 시간표' });
          if (!active || !valid()) return;
          list = await listTimetables();
          if (!active || !valid()) return;
        }
        setServerList(true);
        setOffline(false);
        setTimetables(list);
        setSelectedId(pickTimetable(list, cur, readSelectedId(), readSelectedAt())?.id ?? null);
      } catch (error) {
        if (active && auth.currentUser === session) failRead(error);
      }
    })();
    return () => { active = false; };
  }, [uid, session, failRead]);

  // 관리자가 강의 정보를 고치면(카탈로그 버전 변경) 재동기화가 걸리고, 그 결과가 여기로 온다.
  // 홈을 켜 둔 채로도 격자가 새 강의 정보로 다시 그려진다 — 사용자가 새로고침할 필요가 없다.
  useEffect(() => subscribeCatalog(setCatalog), []);

  // 🚩 배지: 안 읽은 관리자 메시지·결과 수. FeedbackPopup 도 같은 CF 를 부르지만 호출은 가볍다.
  useEffect(() => {
    let on = true;
    fetchFeedback().then((f) => { if (on) setFbUnread(unreadCount(f)); }).catch(() => {});
    return () => { on = false; };
  }, []);

  // 캐시는 즉시 표시한다. 목록과 두 종류의 수업을 서버에서 확인한 경우에만
  // 시각을 갱신한다. 선택이 바뀌면 이전 응답은 화면이나 확인 시각을 바꾸지 않는다.
  useEffect(() => {
    if (!selected || !uid) return;
    let active = true;
    const signedIn = sessionGuard();
    const current = () => active && auth.currentUser === session && signedIn();
    writeSelectedId(selected.id);
    (async () => {
      const saved = await readEntriesCache(selected.id);
      if (!current()) return;
      setContents({ scope, entries: saved, customs: readCustomCache(selected.id), checked: lastCheck(session, selected) });
      if (!serverList) return;
      try {
        const [fresh, customs] = await Promise.all([
          listEntries(selected.id),
          listCustomClasses(uid, selected.id, { serverOnly: true }),
        ]);
        if (!current()) return;
        const checked = recordCheck(session, selected);
        setContents({ scope, entries: fresh, customs, checked });
        setOffline(false);
      } catch (error) {
        if (current()) failRead(error);
      }
    })();
    return () => { active = false; };
  }, [scope, selected, serverList, uid, session, revision, failRead]);

  const handleRefresh = useCallback(async (force = true) => {
    if (!uid || auth.currentUser !== session) return;
    try {
      const cat = await getCatalog({ force });
      if (auth.currentUser !== session) return;
      setCatalog(cat);
      const list = await listTimetables();
      if (auth.currentUser !== session) return;
      setServerList(true);
      setTimetables(list);
      setSelectedId(pickTimetable(list, currentSemester(cat), readSelectedId(), readSelectedAt())?.id ?? null);
      setOffline(false);
    } catch (error) {
      if (auth.currentUser === session) failRead(error);
    }
  }, [uid, session, failRead]);

  useEffect(() => {
    const offlineNow = () => setOffline(true);
    // 재연결은 캐시와 버전 확인을 사용하고 수동 갱신만 카탈로그 전체를 받는다.
    const reconnect = () => handleRefresh(false);
    window.addEventListener('offline', offlineNow);
    window.addEventListener('online', reconnect);
    return () => {
      window.removeEventListener('offline', offlineNow);
      window.removeEventListener('online', reconnect);
    };
  }, [handleRefresh]);

  const reloadCustom = useCallback(() => { setServerList(true); setRevision(v => v + 1); }, []);

  const handleAddCustom = useCallback(async (entry) => {
    if (!selectedId) return { error: '시간표를 먼저 만들어 주세요.' };
    try {
      await addCustomClass(selectedId, entry);
      await reloadCustom();
      return { ok: true };
    } catch (e) {
      return {
        error: isOverlapError(e)
          ? '그 시간에 이미 다른 강의가 있습니다 (겹침).'
          : '추가에 실패했습니다. 잠시 후 다시 시도하세요.',
      };
    }
  }, [selectedId, reloadCustom]);

  // ── 시간표 관리(드롭다운에서 호출) ───────────────────────────────────
  const handleSelect = useCallback((id) => {
    selectTimetable(id);
    setSelectedId(id);
    setAdding(false);
    setImgSheetOpen(false);
    setSummary(null);
  }, []);

  const handleCreate = useCallback(async ({ year, term, name }) => {
    const made = await createTimetable({ uid, year, term, name });
    selectTimetable(made.id);
    await refreshList(made.id);
  }, [uid, refreshList]);

  const handleRename = useCallback(async (id, name) => {
    await renameTimetable(id, name);
    await refreshList(id);
  }, [refreshList]);

  const handleSetPrimary = useCallback(async (id) => {
    await setPrimaryTimetable(id);
    await refreshList(id);
  }, [refreshList]);

  const handleDelete = useCallback(async (id) => {
    await deleteTimetable(id);
    await refreshList(id === selectedId ? null : selectedId);
  }, [refreshList, selectedId]);

  // 요약표: 지금 보고 있는 시간표면 이미 손에 있는 것을 그대로 쓴다(요청 0회).
  // 다른 시간표는 캐시 스냅샷을 먼저 띄우고(즉시) 서버 값이 오면 갈아끼운다 — 화면의 다른 경로와 같다.
  // 네트워크를 기다렸다 그리면, 전파가 약할 때 손에 있는 답을 두고도 몇 초씩 빈 화면을 본다.
  const handleSummary = useCallback(async (t) => {
    if (t.id === selectedId) {
      setSummary({ tt: t, entries, customs: customClasses, loading: false });
      return;
    }
    const mine = (s) => s?.tt.id === t.id;   // 그 사이에 닫았거나 다른 시간표를 열었으면 덮어쓰지 않는다
    setSummary({ tt: t, entries: [], customs: readCustomCache(t.id), loading: true });
    // 캐시를 읽은 순간 그것이 답이다 — 여기서 로딩을 끝낸다.
    // (네트워크 실패는 몇 초씩 걸릴 수 있다. 그때까지 '불러오는 중'을 붙들면 담긴 강의가 없는
    //  시간표는 오프라인에서 영영 로딩처럼 보인다.) 서버 응답이 오면 조용히 갈아끼운다.
    const cached = await readEntriesCache(t.id);
    setSummary((s) => (mine(s) ? { ...s, entries: cached, loading: false, syncing: true } : s));
    try {
      const [fresh, customs] = await Promise.all([listEntries(t.id), listCustomClasses(uid, t.id)]);
      setSummary((s) => (mine(s) ? { tt: t, entries: fresh, customs, loading: false } : s));
    } catch {
      setSummary((s) => (mine(s) ? { ...s, syncing: false } : s));   // 오프라인 → 캐시 스냅샷 그대로
    }
  }, [selectedId, entries, customClasses, uid]);

  // '새 시간표 만들기'를 열 때만 학기 목록을 서버에서 갱신한다
  // (관리자가 방금 연 다음 학기를, 다음 버전 확인을 기다리지 않고 그 자리에서 보여 준다).
  const refreshSemesters = useCallback(async () => {
    const cat = await getCatalog({ force: true });
    setCatalog(cat);
  }, []);

  const handleDeleteCustom = useCallback(async (id, title) => {
    if (!confirm(`'${title}' 직접 추가한 강의를 삭제할까요?`)) return;
    try {
      await removeCustomClass(selectedId, id);
      await reloadCustom();
    } catch {
      alert('삭제에 실패했습니다. 잠시 후 다시 시도하세요.');
    }
  }, [selectedId, reloadCustom]);

  const handleDeleteSection = useCallback(async (section, title) => {
    if (!confirm(`'${title}' 강의를 시간표에서 삭제할까요?`)) return;
    try {
      await removeSection(selectedId, section);
      await reloadCustom();   // 분반과 직접 추가를 함께 다시 읽는다
    } catch {
      alert('삭제에 실패했습니다. 잠시 후 다시 시도하세요.');
    }
  }, [selectedId, reloadCustom]);

  return (
    <PullToRefresh className="page home" onRefresh={handleRefresh}>
      <NoticePopup />
      <FeedbackPopup />
      <header className="page-header is-large">
        <h1>시간표</h1>
        <div className="home-header-actions">
          <Link to="/feedback" className="link-btn home-flag-wrap" title="내 피드백" aria-label="내 피드백">
            <Icon name="flag" size={20} />{fbUnread > 0 && <span className="home-flag-badge">{fbUnread > 9 ? '9+' : fbUnread}</span>}
          </Link>
          {isAdmin && <Link to="/admin/moderation" className="link-btn home-mod-link" title="검열" aria-label="검열"><Icon name="shieldcheck" size={20} /></Link>}
          <Link to="/profile" className="home-ident" aria-label="설정">
            <strong className="home-ident-name">{cadet?.username}</strong>
          </Link>
        </div>
      </header>

      <div className="home-body">
        <section className="card home-tt">
          <div className="home-tt-head">
            <TimetableSwitcher
              timetables={timetables}
              selected={selected}
              semesters={semesters}
              onSelect={handleSelect}
              onCreate={handleCreate}
              onRename={handleRename}
              onSetPrimary={handleSetPrimary}
              onDelete={handleDelete}
              onSummary={handleSummary}
              onOpenCreate={refreshSemesters}
            />
          </div>
          {offline && (
            <p className="home-offline muted" role="status" style={{ margin: '0 1rem .65rem', fontSize: '.82rem', overflowWrap: 'anywhere' }}>
              <span className="cache-tag">오프라인</span>{' '}
              {formatCheck(visible?.checked)}
            </p>
          )}
          {isStale && (
            <div className="tt-sem-banner" role="status">
              <p className="tt-sem-banner-t">
                지금은 <strong>{current.year}-{current.term}학기</strong>입니다.
                {selected.name ? ` ‘${selected.name}’은(는) ` : ' 지금 보는 건 '}지난 학기 시간표예요.
              </p>
              <div className="tt-sem-banner-actions">
                {currentPrimary ? (
                  <button className="btn-add btn-sm" onClick={() => handleSelect(currentPrimary.id)}>
                    {current.year}-{current.term} 시간표로
                  </button>
                ) : (
                  <>
                    <button className="btn-add btn-sm" onClick={startNewSemesterWizard}>마법사로 짜기</button>
                    <button className="btn-ghost btn-sm"
                      onClick={() => handleCreate({ year: current.year, term: current.term, name: '내 시간표' })}>
                      빈 시간표
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
          {conflicts.pairs.length > 0 && (
            <div className="tt-conflict-warn" role="alert">
              <p className="tt-conflict-t">시간이 겹치는 강의가 있습니다. 저장한 뒤 수업 정보가 바뀐 것 같아요.</p>
              <ul className="tt-conflict-list">
                {conflicts.pairs.map((p) => (
                  <li key={`${p.a} ${p.b}`}>‘{p.a}’ 와 ‘{p.b}’ 가 겹칩니다.</li>
                ))}
              </ul>
              <button className="btn-add btn-sm" onClick={openWizardFix}>마법사로 고치기</button>
            </div>
          )}
          {exam && (
            <div className="exam-switch" role="group" aria-label="보기 전환">
              <button type="button" aria-pressed={!examView} onClick={() => examView && toggleExam()}>수업</button>
              <button type="button" aria-pressed={examView} onClick={() => !examView && toggleExam()}>
                {exam.doc.kind === 'mid' ? '중간' : '기말'}시험
              </button>
            </div>
          )}
          <div className="home-tt-body">
            {loading ? (
              <p className="muted center">불러오는 중…</p>
            ) : examView ? (
              <ExamView today={today} doc={exam.doc} key={exam.key} grade={exam.grade} mine={mine} periods={periods} links={exam.links} onLink={linkExam} edits={exam.edits} onEdit={editExam} />
            ) : (
              <TimetableGrid
                key={scope}
                mine={mine}
                periods={periods}
                customClasses={customClasses}
                commonBlocks={commonBlocks}
                conflictCells={conflicts.cells}
                onDeleteCustom={handleDeleteCustom}
                onDeleteSection={handleDeleteSection}
                onHideBlock={handleHideBlock}
              />
            )}
          </div>
          <div className="home-tools">
            <button type="button" disabled={!mine.length && !customClasses.length} onClick={() => setImgSheetOpen(true)}>
              <Icon name="image" size={20} />이미지 저장
            </button>
            <button type="button" onClick={() => navigate('/friends')}><Icon name="people" size={20} />친구</button>
            <button type="button" onClick={() => setPalOpen(true)}><Icon name="palette" size={20} />색상</button>
            <button type="button" disabled={!selected} onClick={() => navigate('/search')}>
              <Icon name="search" size={20} />강의 검색
            </button>
            <button type="button" disabled={!selected} aria-pressed={adding} onClick={() => setAdding((v) => !v)}>
              <Icon name={adding ? 'close' : 'plus'} size={20} />직접 추가
            </button>
          </div>
          {adding && selected && <CustomClassForm onAdd={handleAddCustom} />}
          {/* 숨긴 공통 비수업 시간은 되돌릴 길이 있어야 한다 — 안 그러면 실수로 지우고 영영 못 찾는다 */}
          {hiddenCount > 0 && (
            <p className="tt-draft-note">
              공통 공강 시간 {hiddenCount}개를 숨겼습니다(이 기기에서만).
              {' '}
              <button type="button" className="link-btn" onClick={handleUnhideBlocks}>되돌리기</button>
            </p>
          )}
          {planningSem && !isStale && (
            <div className="tt-draft-note is-action">
              <span>{planningSem.year}-{planningSem.term}학기 수강 계획을 미리 시작할 수 있어요.</span>
              <button type="button" className="link-btn"
                onClick={() => handleCreate({ year: planningSem.year, term: planningSem.term, name: '수강 계획' })}>
                {planningSem.year}-{planningSem.term} 시간표 만들기
              </button>
            </div>
          )}
        </section>

        <nav className="home-links" aria-label="바로가기">
          <Link to="/calc" className="home-link">
            <Icon name="calc" />
            <span><strong>학점·과락 계산</strong></span>
          </Link>
          {isAdmin && (
            <Link to="/admin" className="home-link">
              <Icon name="shield" />
              <span><strong>관리자</strong></span>
            </Link>
          )}
        </nav>
      </div>

      {summary && (
        <TimetableSummary
          catalog={catalog}
          timetable={summary.tt}
          entries={summary.entries}
          customClasses={summary.customs}
          loading={summary.loading}
          syncing={summary.syncing}
          onClose={() => setSummary(null)}
        />
      )}

      {palOpen && <PaletteSheet onClose={() => setPalOpen(false)} />}
      {imgSheetOpen && (
        <Suspense fallback={null}>
          <TimetableImageSheet
            mine={mine}
            periods={periods}
            customClasses={customClasses}
            commonBlocks={commonBlocks}
            title={selected ? `${selected.year}-${selected.term} ${selected.name}` : '시간표'}
            onClose={() => setImgSheetOpen(false)}
          />
        </Suspense>
      )}
    </PullToRefresh>
  );
}
