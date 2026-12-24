import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import { clearCatalog, getCatalog, subscribeCatalog, kvGet, kvSet } from '../lib/cache';
import { syncAdminPush } from '../lib/push';
import { useAuthContext } from '../contexts/AuthContext';
import PullToRefresh from '../components/PullToRefresh';
import BackButton from '../components/BackButton';
import '../styles/admin.css';
import '../styles/correction.css';
import '../styles/course.css';

const FIELD_LABEL = { time: '요일·교시', room: '강의실', professor: '담당교수', name: '과목명', department: '학과', section: '분반 추가' };
const ROOM_QUESTION = '강의실이 변동되었나요? 바뀌었다면 새 강의실 번호를 알려 주세요.';

// 스레드 메시지 목록(관리자 시야 — 관리자는 username, 제출자는 익명 라벨). thread.messages: [{seq,from,name,text,at}]
function ThreadMsgs({ thread }) {
  if (!thread || !(thread.messages || []).length) return null;
  return (
    <ul className="mod-thread">
      {thread.messages.map((m) => (
        <li key={m.seq} className={`mod-thread-msg mod-thread-${m.from}`}>
          <b>{m.from === 'admin' ? (m.name || '관리자') : (m.name || '제출자')}</b> {m.text}
        </li>
      ))}
    </ul>
  );
}
// 폴링 주기. 수정제안·앱 문제는 초 단위로 다투는 일이 아니고, 화면이 열려 있는 내내 도는 유일한
// 상시 요청이라 그대로 비용이 된다(15초 → 60초, 게다가 이제 호출은 한 번으로 묶인다).
// 급할 땐 당겨서 새로고침이 있다.
const POLL_MS = 60000;
// 파급이 큰 항목(과목명)은 자동반영 대상이 아니며, 3건↑ 쌓이면 수동 검토 강조.
const HIGH_RISK = new Set(['course:name']);
// 대상 키는 정규화된 단순 속성(courseCode/year/term/sectionNo)으로 묶는다.
const groupKey = (c) =>
  `${c.target}|${c.courseCode ?? ''}|${c.year ?? ''}|${c.term ?? ''}|${c.sectionNo ?? ''}|${c.field}|${c.suggested ?? ''}`;

async function call(action, payload = {}) {
  try {
    const { data } = await httpsCallable(functions, 'adminAction')({ action, payload });
    return { ok: data?.status === 'OK', status: data?.status, data };
  } catch (e) {
    return { ok: false, status: e.code || 'ERROR', data: null };
  }
}

// 목록 여러 개를 Cloud Function 호출 '한 번'으로 받는다(adminAction 의 'batch' 메타 액션).
// 예전엔 대시보드가 열려 있는 동안 15초마다 5번씩 불러 시간당 1,200회를 썼다.
// 반환은 요청한 순서대로 [{ok, data}, …].
async function callBatch(actions) {
  try {
    const { data } = await httpsCallable(functions, 'adminAction')({ action: 'batch', payload: { actions } });
    const results = data?.results ?? [];
    return actions.map((_, i) => ({
      ok: results[i]?.ok === true,
      data: results[i]?.data ?? {},
    }));
  } catch {
    return actions.map(() => ({ ok: false, data: {} }));
  }
}

// Cloud Function 응답의 Firestore Timestamp 는 {_seconds,_nanoseconds}(또는 {seconds,nanoseconds})로
// 오고, 순수 Date/ISO 문자열로 오는 필드도 섞여 있다 — 정렬·표시 직전에 여기서 한 번에 흡수한다.
function tsMillis(ts) {
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts === 'string' || typeof ts === 'number') return new Date(ts).getTime() || 0;
  const secs = ts._seconds ?? ts.seconds;
  return typeof secs === 'number' ? secs * 1000 : 0;
}
function fmtDateTime(ts) {
  const ms = tsMillis(ts);
  return ms ? new Date(ms).toLocaleString('ko-KR') : '';
}

const DAY_KO = { 1: '월', 2: '화', 3: '수', 4: '목', 5: '금', 6: '토', 7: '일' };
// section.sectionTimes 임베드 배열 → "수3-4 금1"
function fmtSecTimes(times) {
  return (times || [])
    .slice()
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startPeriod - b.startPeriod)
    .map((t) => (t.startPeriod === t.endPeriod
      ? `${DAY_KO[t.dayOfWeek]}${t.startPeriod}`
      : `${DAY_KO[t.dayOfWeek]}${t.startPeriod}-${t.endPeriod}`))
    .join(' ');
}
// 대기중 제안의 '수정 전' = 지금 카탈로그의 현재값. (자동반영된 건은 이미 바뀌었으므로 correction.prevValue 를 쓴다.)
function currentValue(catalog, g) {
  if (!catalog) return null;
  if (g.target === 'section_add') return '없음 (새 분반)';
  if (g.target === 'course' && g.field === 'name') {
    return (catalog.courses || []).find((c) => c.code === g.courseCode)?.name ?? null;
  }
  if (g.target === 'section' && g.field === 'professor') {
    const s = (catalog.sections || []).find((x) => x.courseCode === g.courseCode && x.year === g.year && x.term === g.term && x.sectionNo === g.sectionNo);
    if (!s) return null;
    return s.professorName || '교수 미정';
  }
  if (g.target === 'section_time') {
    // section_time 은 더 이상 별도 컬렉션이 아니다 — 분반 문서의 sectionTimes 배열에 임베드된다(설계 §3).
    const s = (catalog.sections || []).find((x) => x.courseCode === g.courseCode && x.year === g.year && x.term === g.term && x.sectionNo === g.sectionNo);
    const times = s?.sectionTimes ?? [];
    if (g.field === 'room') return times[0]?.room ?? null;
    if (g.field === 'time') return fmtSecTimes(times) || null;
  }
  return null;
}
// 제안값(수정 후) 표시용 — 예전 제안의 교수 "이름 (코드)"는 이름만, 분반추가는 요약.
function fmtCorrAfter(g) {
  if (g.target === 'section_add') return fmtCorrSuggested(g);
  if (!g.suggested) return g.suggested;
  if (g.target === 'section' && g.field === 'professor') return g.suggested.replace(/\s*\([^()]*\)\s*$/, '');
  return g.suggested;
}

// 수정제안 제안값을 사람이 읽게 — 분반추가(section_add)는 JSON 이라 요약 문자열로 편다.
function fmtCorrSuggested(g) {
  if (g.target === 'section_add' && g.suggested) {
    try {
      const j = JSON.parse(g.suggested);
      const parts = [`${j.no}분반`];
      if (j.prof) parts.push(j.prof);
      if (j.times) parts.push(j.times);
      if (j.room) parts.push(`강의실 ${j.room}`);
      return parts.join(' · ');
    } catch { return g.suggested; }
  }
  return g.suggested;
}
// 편집 페이지 딥링크(수정 페이지로 바로 이동). 과목 단위 대상만 만든다.
//   section_add → NewSectionCard 를 펼치고, 그 외 → 해당 분반(sec)을 펼친다. corr 로 제안 배너를 띄운다.
function editPath(g) {
  if (!g.courseCode) return null;
  const params = new URLSearchParams();
  if (g.target === 'section_add') params.set('add', '1');
  else if (g.year && g.term && g.sectionNo != null) params.set('sec', `${g.year}-${g.term}-${g.sectionNo}`);
  params.set('corr', String(g.id));
  return `/admin/courses/${encodeURIComponent(g.courseCode)}?${params.toString()}`;
}

// 동일(target/key/field/suggested) 제안을 한 카드로 묶고 ids·count 보관.
function groupCorrections(list) {
  const m = new Map();
  for (const c of list) {
    const k = groupKey(c);
    if (!m.has(k)) m.set(k, { ...c, ids: [c.id], count: 1 });
    else {
      const g = m.get(k); g.ids.push(c.id); g.count++;
      if (c.thread && !g.thread) g.thread = c.thread; // 스레드는 묶음 어느 문서에나 같은 threadId
    }
  }
  return [...m.values()];
}

// 화면9-2: 검토 대시보드 — 수정 제안 / 앱 문제.
export default function Moderation() {
  const navigate = useNavigate();
  // 관리자 여부는 cadet 프로필에 이미 실려 온다(useAuth) — isAdmin 을 별도로 조회하지 않는다.
  // 프로필이 아직 없으면(null) '확인 중'. 어차피 모든 관리자 액션은 서버(adminAction)가 다시 검증한다.
  const { cadet } = useAuthContext();
  const isAdmin = cadet ? !!cadet.isAdmin : null;
  const [tab, setTab] = useState('corr'); // 'corr' | 'appreports'
  const [corrs, setCorrs] = useState([]);        // 수정 제안(pending)
  const [processedCorrs, setProcessedCorrs] = useState([]); // 처리함(반려·적용·정리, 최신순)
  const [autos, setAutos] = useState([]);        // 자동반영됨(미확인)
  const [appReports, setAppReports] = useState([]); // 앱 문제 리포트(pending)
  const [repliedReports, setRepliedReports] = useState([]); // 답변한 리포트
  const [cat, setCat] = useState(null);          // 카탈로그(대기중 제안의 '수정 전' 현재값 계산용)
  const [updatedAt, setUpdatedAt] = useState(null);
  const timer = useRef(null);
  const freshRef = useRef(false); // 서버 응답 도착 후 늦게 온 캐시가 덮어쓰지 않도록

  const load = useCallback(async () => {
    const [rc, ra, rap, rrep, rpc] = await callBatch([
      { action: 'list_corrections', payload: { status: 'pending' } },
      { action: 'list_auto_notices' },
      { action: 'list_app_reports' },
      { action: 'list_replied_app_reports' },
      { action: 'list_processed_corrections' },
    ]);
    freshRef.current = true;
    if (rc.ok) setCorrs(rc.data.items ?? []);
    if (ra.ok) setAutos(ra.data.items ?? []);
    if (rap.ok) setAppReports(rap.data.items ?? []);
    if (rrep.ok) setRepliedReports(rrep.data.items ?? []);
    if (rpc.ok) setProcessedCorrs(rpc.data.items ?? []);
    // 다음 진입 때 즉시 표시할 스냅샷(SWR). 전부 성공했을 때만 저장.
    if (rc.ok && ra.ok && rap.ok && rrep.ok && rpc.ok) {
      kvSet('mod:snapshot', {
        corrs: rc.data.items ?? [], autos: ra.data.items ?? [], appReports: rap.data.items ?? [],
        repliedReports: rrep.data.items ?? [], processedCorrs: rpc.data.items ?? [],
      });
    }
    setUpdatedAt(new Date());
  }, []);

  // 카탈로그(대기중 제안의 현재값 표시용) — 캐시 우선, 관리자가 값을 바꾸면 재동기화로 갱신.
  useEffect(() => {
    if (!isAdmin) return undefined;
    getCatalog().then(setCat).catch(() => {});
    // 관리자 기기를 관리자 푸시 대상으로 등록(푸시 켜져 있을 때만; 서버가 is_admin 재확인).
    syncAdminPush().catch(() => {});
    return subscribeCatalog(setCat);
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return undefined;
    // 캐시된 마지막 스냅샷 즉시 표시 → edge function 응답으로 교체
    kvGet('mod:snapshot').then((c) => {
      if (freshRef.current || !c) return;
      setCorrs(c.corrs ?? []); setAutos(c.autos ?? []); setAppReports(c.appReports ?? []);
      setRepliedReports(c.repliedReports ?? []); setProcessedCorrs(c.processedCorrs ?? []);
    });

    // 화면이 보일 때만 폴링.
    const startPoll = () => { if (!timer.current) timer.current = setInterval(load, POLL_MS); };
    const stopPoll = () => { clearInterval(timer.current); timer.current = null; };
    const onVis = () => {
      if (document.hidden) stopPoll();
      else { load(); startPoll(); } // 다시 보이면 즉시 1회 갱신 후 폴링 재개
    };

    load();
    if (!document.hidden) startPoll();
    document.addEventListener('visibilitychange', onVis);
    return () => { stopPoll(); document.removeEventListener('visibilitychange', onVis); };
  }, [isAdmin, load]);

  // ── 앱 문제 리포트: 확인 처리(즉시 삭제, 익명이라 이력 보관 가치 없음) ──
  async function ackAppReport(it) {
    const r = await call('ack_app_report', { id: it.id });
    if (r.ok) setAppReports((prev) => prev.filter((x) => x.id !== it.id));
  }

  async function replyToAppReport(it, reply, replyStatus) {
    const r = await call('reply_app_report', { id: it.id, reply, replyStatus });
    if (r.ok) {
      setAppReports((prev) => prev.filter((x) => x.id !== it.id));
      setRepliedReports((prev) => [
        { ...it, reply, replyStatus, repliedAt: { toMillis: () => Date.now() } },
        ...prev.filter((x) => x.id !== it.id),
      ]);
    }
    return r;
  }

  // ── 수정 제안/신고: 제출자에게 질문(스레드 시작 또는 후속 메시지). 묶음 전체에 팬아웃 ──
  async function askGroup(g, text) {
    const t = (text || '').trim();
    if (!t) return;
    const r = await call('ask_feedback_question', { channel: 'correction', ids: g.ids, text: t });
    if (!r.ok) { alert('질문 전송 실패: ' + (r.status ?? '오류')); return; }
    load();
  }
  // ── 수정 제안: 그룹 단위 적용/반려 (note = 제출자에게 표시될 관리자 메모, 선택) ──
  async function applyGroup(g, note) {
    for (const id of g.ids) {
      const r = await call('apply_correction', { id, reason: note });
      // ALREADY_DONE(예: 분반추가인데 그 사이 이미 생성됨)은 정리된 것으로 보고 넘어간다.
      if (!r.ok && r.status !== 'ALREADY_DONE') { alert('적용 실패: ' + (r.status ?? '오류') + (r.status === 'BAD_TIME' ? ' (시간 형식 오류)' : '')); return; }
    }
    setCorrs((prev) => prev.filter((c) => !g.ids.includes(c.id)));
    // 반영값이 카탈로그(과목·시간)에 바로 보이도록 로컬 캐시 무효화(관리자 화면 즉시 확인용).
    clearCatalog().catch(() => {});
  }
  // 편집 페이지로 이동(제안 내용을 라우터 state 로 함께 넘겨 배너에 그린다).
  function openEdit(g) {
    const path = editPath(g);
    if (path) navigate(path, { state: { corr: { ...g } } });
  }
  async function rejectGroup(g, note) {
    if (!confirm('이 제안을 반려할까요?')) return;
    for (const id of g.ids) await call('reject_correction', { id, reason: note });
    setCorrs((prev) => prev.filter((c) => !g.ids.includes(c.id)));
  }
  // 처리함: 이미 처리된 제안 스레드에 관리자 후속 메시지를 붙인다(제출자에게 다시 뜬다).
  async function annotateCorr(id, note) {
    const r = await call('annotate_correction', { id, reason: note });
    if (r.status === 'GONE') { alert('30일이 지나 정리된 제안입니다.'); return false; }
    if (!r.ok) { alert('메시지 전송 실패: ' + (r.status ?? '오류')); return false; }
    load();
    return true;
  }
  // 자동반영 알림 확인 처리
  async function ackGroup(g) {
    for (const id of g.ids) await call('ack_correction', { id });
    setAutos((prev) => prev.filter((c) => !g.ids.includes(c.id)));
  }

  const corrGroups = useMemo(() => groupCorrections(corrs), [corrs]);
  const autoGroups = useMemo(() => groupCorrections(autos), [autos]);

  if (isAdmin === null) return <div className="page-center">확인 중…</div>;
  if (!isAdmin) {
    return (
      <div className="page">
        <header className="page-header">
          <BackButton />
          <h2>검토</h2>
        </header>
        <div className="empty">
          <p>관리자 권한이 없습니다.</p>
        </div>
      </div>
    );
  }

  const corrCount = corrGroups.length + autoGroups.length;

  return (
    <PullToRefresh className="page admin" onRefresh={load}>
      <header className="page-header">
        <BackButton />
        <h2>검토</h2>
      </header>

      {updatedAt && <p className="mod-status">{updatedAt.toLocaleTimeString('ko-KR')} 갱신</p>}

      <div className="mod-tabs" role="tablist">
        <button className={`mod-tab ${tab === 'corr' ? 'is-active' : ''}`} onClick={() => setTab('corr')}>
          수정 제안
          {corrCount > 0 && <span className="mod-tab-badge">{corrCount}</span>}
        </button>
        <button className={`mod-tab ${tab === 'appreports' ? 'is-active' : ''}`} onClick={() => setTab('appreports')}>
          앱 문제
          {appReports.length > 0 && <span className="mod-tab-badge warn">{appReports.length}</span>}
        </button>
      </div>

      {/* ③ 수정 제안 */}
      {tab === 'corr' && (
        <>
          {autoGroups.length > 0 && (
            <>
              <h3 className="mod-corr-head">🤖 자동 반영됨 · 확인 필요 {autoGroups.length}건</h3>
              <ul className="mod-list">
                {autoGroups.map((g) => (
                  <li key={`auto-${g.id}`} className="card mod-card mod-auto flagged">
                    <div className="mod-card-top">
                      <span className="tag tag-primary mod-type">{g.target === 'section_add' ? '분반추가·자동' : '자동반영'}</span>
                      <span className="mod-course">{g.label || g.target} · <span className="mod-corr-field">{FIELD_LABEL[g.field] || g.field}</span></span>
                      {g.count > 1 && <span className="tag mod-badge">동일 {g.count}건</span>}
                      <span className="mod-time">{fmtDateTime(g.createdAt)}</span>
                    </div>
                    <p className="mod-corr-diff">
                      <span className="mod-diff-label">수정 전</span>
                      <span className="mod-diff-before">{g.prevValue ?? '—'}</span>
                      <span className="mod-diff-arrow">→</span>
                      <span className="mod-diff-label">수정 후</span>
                      <b className="mod-diff-after">{fmtCorrAfter(g)}</b>
                    </p>
                    <div className="mod-actions">
                      <button className="btn-add btn-sm" onClick={() => ackGroup(g)}>확인</button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}

          <h3 className="mod-corr-head">🚩 검토 대기 {corrGroups.length}건</h3>
          <ul className="mod-list">
            {corrGroups.length === 0 && (
              <li className="empty"><p>대기 중인 수정 제안이 없습니다.</p></li>
            )}
            {corrGroups.map((g) => (
              <CorrectionCard key={`corr-${g.id}`} g={g} cat={cat} fmtDateTime={fmtDateTime}
                onApply={applyGroup} onReject={rejectGroup} onEdit={openEdit} onAsk={askGroup} />
            ))}
          </ul>

          {processedCorrs.length > 0 && (
            <>
              <h3 className="mod-subhead">처리함 <span className="mod-count">(처리 후 30일 보관 · 메모를 남기면 제출자에게 다시 표시됩니다)</span></h3>
              <ul className="mod-list">
                {processedCorrs.map((c) => (
                  <ProcessedCorrectionCard key={`pc-${c.id}`} c={c} fmtDateTime={fmtDateTime} onAnnotate={annotateCorr} />
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {/* ⑤ 앱 문제 리포트 */}
      {tab === 'appreports' && (
        <>
          <p className="mod-status muted">
            사용자가 접수한 앱 문제 리포트입니다. 답변하면 그 사용자에게 앱 접속 시 공지처럼 뜨고(익명 유지),
            푸시 구독 중이면 알림도 갑니다. ‘확인’은 답변 없이 삭제(스팸용).
          </p>
          <ul className="mod-list">
            {appReports.length === 0 && (
              <li className="empty"><p>접수된 앱 문제가 없습니다.</p></li>
            )}
            {appReports.map((it) => (
              <AppReportCard key={`ar-${it.id}`} it={it} onReply={replyToAppReport} onAck={ackAppReport} fmtDateTime={fmtDateTime} />
            ))}
          </ul>

          {repliedReports.length > 0 && (
            <>
              <h3 className="mod-subhead">답변함</h3>
              <ul className="mod-list">
                {repliedReports.map((it) => (
                  <li key={`arr-${it.id}`} className="card mod-card">
                    <div className="mod-card-top">
                      <span className="tag mod-type">답변함</span>
                      <span className="mod-course">{it.path || '경로 없음'}</span>
                      {it.thread?.status === 'answered' && <span className="tag tag-warn mod-badge">● 새 답변</span>}
                    </div>
                    <p className="mod-text">{it.text}</p>
                    {it.thread
                      ? <ThreadMsgs thread={it.thread} />
                      : <p className="mod-corr-note">↳ {REPLY_STATUS_LABEL[it.replyStatus] || '답변'} · {it.reply}</p>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </PullToRefresh>
  );
}

const REPLY_STATUS_LABEL = { reviewing: '검토중', resolved: '해결됨', planned: '반영예정' };

// 제출자에게 그대로 전달되는 선택 메모. 적용/반려/삭제 어느 버튼을 눌러도 이 값이 실린다.
function ModMemo({ value, onChange }) {
  const [open, setOpen] = useState(!!value);
  if (!open) {
    return <button type="button" className="link-btn mod-memo-toggle" onClick={() => setOpen(true)}>↳ 제출자에게 메모</button>;
  }
  return (
    <textarea className="ar-reply-ta" rows={2} value={value} maxLength={300}
      placeholder="제출자에게 표시될 메모 (선택 — 예: '요일만 수정, 강의실은 그대로 두었어요')"
      onChange={(e) => onChange(e.target.value)} />
  );
}

// 스레드 마지막 메시지 한 줄(접힌 카드용).
function threadPeek(thread) {
  const m = thread?.messages?.[thread.messages.length - 1];
  if (!m) return null;
  return `${m.from === 'admin' ? (m.name || '관리자') : '제출자'}: ${m.text}`;
}

function CorrectionCard({ g, cat, fmtDateTime, onApply, onReject, onEdit, onAsk }) {
  const [note, setNote] = useState('');
  const [q, setQ] = useState('');
  const highRisk = HIGH_RISK.has(`${g.target}:${g.field}`) && g.count >= 3;
  const [open, setOpen] = useState(g.thread?.status === 'answered' || highRisk);
  const memo = note.trim() || undefined;
  const thread = g.thread;
  const isRoom = g.target === 'section_time' && g.field === 'room';
  const peek = threadPeek(thread);
  return (
    <li className={`card mod-card ${highRisk ? 'flagged' : ''} ${open ? 'is-open' : ''}`}>
      <button type="button" className="mod-card-top" onClick={() => setOpen((v) => !v)}>
        <span className="tag tag-primary mod-type">{g.target === 'section_add' ? '분반추가' : '수정제안'}</span>
        <span className="mod-course">{g.label || g.target} · <span className="mod-corr-field">{FIELD_LABEL[g.field] || g.field}</span></span>
        {g.count > 1 && <span className="tag mod-badge">동일 {g.count}건</span>}
        {highRisk && <span className="tag tag-warn mod-badge">⚠ 검토 필요</span>}
        {thread?.status === 'open' && <span className="tag mod-badge">⏳ 답변 대기</span>}
        {thread?.status === 'answered' && <span className="tag tag-warn mod-badge">● 새 답변</span>}
        <span className="mod-toggle" aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>

      <div className="mod-text">
        <p className="mod-corr-diff">
          <span className="mod-diff-label">현재</span>
          <span className="mod-diff-before">{currentValue(cat, g) ?? '—'}</span>
          <span className="mod-diff-arrow">→</span>
          <span className="mod-diff-label">제안</span>
          <b className="mod-diff-after">{g.suggested ? fmtCorrAfter(g) : '(제안값 없음)'}</b>
        </p>
        {!open && peek && <p className="mod-corr-note mod-peek">↳ {peek}</p>}
        {open && g.note ? <p className="mod-corr-note">설명: {g.note}</p> : null}
        <span className="mod-time">{fmtDateTime(g.createdAt)}</span>
      </div>

      {open && (
        <>
          <ThreadMsgs thread={thread} />

          <div className="mod-ask">
            {isRoom && !thread && (
              <button type="button" className="link-btn" onClick={() => onAsk(g, ROOM_QUESTION)}>💬 강의실 변동 확인</button>
            )}
            <textarea className="ar-reply-ta" rows={2} value={q} maxLength={1000}
              placeholder={thread ? '제출자에게 메시지…' : '제출자에게 질문 (보내면 답을 기다립니다)'}
              onChange={(e) => setQ(e.target.value)} />
            <button type="button" className="btn-ghost btn-sm" disabled={!q.trim()} onClick={() => { onAsk(g, q); setQ(''); }}>
              {thread ? '메시지 보내기' : '질문 보내기'}
            </button>
          </div>

          <ModMemo value={note} onChange={setNote} />
          <div className="mod-actions">
            <button className="btn-add btn-sm" onClick={() => onApply(g, memo)}>{g.target === 'section_add' ? '분반 생성' : '적용'}</button>
            {editPath(g) && <button className="link-btn" onClick={() => onEdit(g)}>✏️ 편집에서 열기</button>}
            <button className="rev-del-btn" onClick={() => onReject(g, memo)}>반려</button>
          </div>
        </>
      )}
    </li>
  );
}

const CORR_STATUS_LABEL = { applied: '반영됨', rejected: '반려', resolved: '직접 수정' };

// 처리함 카드: 이미 처리된 제안. 요약 행 → 탭하면 전체 대화 + 후속 메시지.
function ProcessedCorrectionCard({ c, fmtDateTime, onAnnotate }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const statusLabel = c.autoApplied ? '자동 반영' : (CORR_STATUS_LABEL[c.status] || c.status);
  const thread = c.thread;
  const last = thread?.messages?.[thread.messages.length - 1];

  async function save() {
    if (!note.trim()) return;
    setBusy(true);
    await onAnnotate(c.id, note.trim());
    setBusy(false); setNote('');
  }

  return (
    <li className="card mod-card">
      <div className="mod-card-top" onClick={() => setOpen((v) => !v)} style={{ cursor: 'pointer' }}>
        <span className={`tag mod-type ${c.status === 'rejected' ? 'tag-warn' : 'tag-primary'}`}>{statusLabel}</span>
        <span className="mod-course">{c.label || c.target} · <span className="mod-corr-field">{FIELD_LABEL[c.field] || c.field}</span></span>
        <span className="mod-time">{fmtDateTime(c.repliedAt)}</span>
      </div>
      {!open && last && <p className="mod-corr-note">↳ {last.from === 'admin' ? (last.name || '관리자') : '제출자'}: {last.text}</p>}
      {open && (
        <>
          {(c.prevValue || c.suggested) && (
            <p className="mod-corr-diff">
              <span className="mod-diff-label">이전</span>
              <span className="mod-diff-before">{c.prevValue ?? '—'}</span>
              <span className="mod-diff-arrow">→</span>
              <span className="mod-diff-label">제안</span>
              <b className="mod-diff-after">{c.suggested ? fmtCorrAfter(c) : '—'}</b>
            </p>
          )}
          {c.note ? <p className="mod-corr-note">설명: {c.note}</p> : null}
          <ThreadMsgs thread={thread} />
          <textarea className="ar-reply-ta" rows={2} value={note} maxLength={1000}
            placeholder="후속 메시지 (보내면 제출자에게 다시 표시됩니다)"
            onChange={(e) => setNote(e.target.value)} />
          <div className="mod-actions">
            <button className="btn-add btn-sm" disabled={busy || !note.trim()} onClick={save}>메시지 보내기</button>
          </div>
        </>
      )}
    </li>
  );
}

function AppReportCard({ it, onReply, onAck, fmtDateTime }) {
  const [reply, setReply] = useState('');
  const [status, setStatus] = useState('resolved');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(it.thread?.status === 'answered');
  const peek = threadPeek(it.thread);

  async function send() {
    const t = reply.trim();
    if (t.length < 1) { setErr('답변을 입력하세요.'); return; }
    setBusy(true); setErr('');
    const r = await onReply(it, t, status);
    setBusy(false);
    if (!r.ok) setErr(r.status || '전송 실패');
  }

  return (
    <li className={`card mod-card flagged ${open ? 'is-open' : ''}`}>
      <button type="button" className="mod-card-top" onClick={() => setOpen((v) => !v)}>
        <span className="tag tag-primary mod-type">앱 문제</span>
        <span className="mod-course">{it.path || '경로 없음'}</span>
        {it.thread?.status === 'answered' && <span className="tag tag-warn mod-badge">● 새 답변</span>}
        <span className="mod-toggle" aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>
      <p className={`mod-text ${open ? '' : 'mod-text-clip'}`}>{it.text}</p>
      {!open && peek && <p className="mod-corr-note mod-peek">↳ {peek}</p>}
      {!open && <p className="mod-time">{fmtDateTime(it.createdAt)}</p>}

      {open && <>
      <p className="mod-corr-note">
        {it.standalone ? '설치된 앱' : '브라우저'} · {it.ua || 'UA 없음'}
        {it.subId ? ' · 푸시 가능' : ' · 푸시 없음'}
        {it.sw ? ` · SW[${it.sw}]` : ''}
      </p>
      <ThreadMsgs thread={it.thread} />
      <textarea className="ar-reply-ta" rows={2} value={reply} placeholder="답변 / 추가 질문 (사용자에게 그대로 전달됩니다)"
        onChange={(e) => setReply(e.target.value)} maxLength={1000} />
      {err && <p className="error-msg">{err}</p>}
      <div className="mod-actions">
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="reviewing">검토중</option>
          <option value="resolved">해결됨</option>
          <option value="planned">반영예정</option>
        </select>
        <button className="btn-add btn-sm" disabled={busy} onClick={send}>답변 보내기</button>
        <button className="btn-ghost btn-sm" disabled={busy} onClick={() => onAck(it)}>확인(삭제)</button>
      </div>
      </>}
    </li>
  );
}
