import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthContext } from '../contexts/AuthContext';
import { changePassword, deleteAccount } from '../lib/auth';
import { sessionGuard, pushSupported, pushEnabled, enablePush, disablePush, getDnd, setDnd, sendServerTestPush } from '../lib/push';
import { NEXT_CLASS_LEADS, getLead, setLeadPref, syncNextClassAlerts } from '../lib/nextClass';
import { briefOn, setBriefOn, getBriefTime, setBriefTime, syncDailyBrief } from '../lib/dailyBrief';
import { isNative, lastWidgetNotice, hasSchedulePanel, schedulePanelEnabled, setSchedulePanel, readWidgetMode, setWidgetMode, syncWidgetPause } from '../lib/native';
import { dayOf, getPause, setPause } from '../lib/nativeSchedule';
import ThemeToggle from '../components/ThemeToggle';
import BackButton from '../components/BackButton';

// 설정 화면의 한 묶음과 켜고 끄는 한 줄.
const Group = ({ title, foot, children, className = '' }) => (
  <section className={`set ${className}`}>
    {title && <h3 className="set-title">{title}</h3>}
    <div className="set-group">{children}</div>
    {foot && <p className="set-foot">{foot}</p>}
  </section>
);
const Switch = ({ label, sub, ...input }) => (
  <label className="set-row">
    <span className="set-label">{label}{sub && <small>{sub}</small>}</span>
    <input type="checkbox" role="switch" className="switch" {...input} />
  </label>
);
const More = ({ label, value, children, className = '' }) => (
  <details className={`set-more ${className}`}>
    <summary className="set-row"><span className="set-label">{label}</span>{value && <span className="set-value">{value}</span>}</summary>
    <div className="set-body">{children}</div>
  </details>
);

function WidgetSettings() {
  const [storage, setStorage] = useState(lastWidgetNotice);
  useEffect(() => {
    const read = () => setStorage(lastWidgetNotice());
    document.addEventListener('anytime:widget-status', read);
    read();
    return () => document.removeEventListener('anytime:widget-status', read);
  }, []);
  const [enabled, setEnabled] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!hasSchedulePanel) return;
    let active = true;
    schedulePanelEnabled().then(value => { if (active) setEnabled(value); })
      .catch(() => { if (active) setNote('설정을 읽지 못했어요. 다시 시도해 주세요.'); });
    return () => { active = false; };
  }, [attempt]);

  // 위젯 표시 종류(수업/시험) — 이 기기의 모든 홈 위젯에 공통이다. 알림·알림창 설정과는 별개.
  const [mode, setMode] = useState(null);
  const [modeAttempt, setModeAttempt] = useState(0);
  const [modeBusy, setModeBusy] = useState(false);
  const [modeNote, setModeNote] = useState('');
  useEffect(() => {
    let active = true;
    readWidgetMode().then(value => { if (active) setMode(value); })
      .catch(() => { if (active) setModeNote('위젯 표시 설정을 읽지 못했어요.'); });
    return () => { active = false; };
  }, [modeAttempt]);

  async function pickMode(next) {
    if (mode === null) { setModeNote(''); setModeAttempt(n => n + 1); return; }
    if (next === mode || modeBusy) return;
    const valid = sessionGuard();
    setModeBusy(true);
    setModeNote('');
    try {
      const saved = await setWidgetMode(next, valid);
      if (!valid()) return;
      if (saved) {
        setMode(next);
      } else setModeNote('위젯 표시를 바꾸지 못했어요. 다시 시도해 주세요.');
    } catch {
      setModeNote('위젯 표시를 바꾸지 못했어요. 다시 시도해 주세요.');
    } finally { setModeBusy(false); }
  }

  async function toggle() {
    if (enabled === null) { setNote(''); setAttempt(n => n + 1); return; }
    const valid = sessionGuard();
    setBusy(true);
    setNote('');
    try {
      const saved = await setSchedulePanel(!enabled, valid);
      if (!valid()) return;
      if (saved) {
        setEnabled(!enabled);
      } else setNote('기기 설정에서 애타의 알림과 실시간 현황을 허용해 주세요.');
    } catch {
      setNote('설정을 바꾸지 못했어요. 다시 시도해 주세요.');
    } finally { setBusy(false); }
  }

  return (
    <Group title="홈 화면 위젯">
      <div className="set-block">
        <div className="exam-switch" role="group" aria-label="위젯에 표시할 일정 종류">
          {[['auto', '자동'], ['classes', '수업'], ['exams', '시험']].map(([key, label]) => (
            <button key={key} type="button" aria-pressed={mode === key}
              disabled={modeBusy || (mode === null && !modeNote)} onClick={() => pickMode(key)}>
              {label}
            </button>
          ))}
        </div>
        <p role="status" className="set-note">{modeNote}</p>
        <p className="set-note" role="status">{storage.includes('못했') ? storage : ''}</p>
      </div>
      {hasSchedulePanel && (
        <>
          <Switch label="실시간 수업 알림"
            checked={!!enabled} disabled={busy || (enabled === null && !note)} onChange={toggle} />
          {note && <p role="status" className="set-note set-pad">{note}</p>}
        </>
      )}
    </Group>
  );
}

// 푸시 알림 설정(기기별). 익명 유지: 서버엔 이 기기의 구독 endpoint 만 등록되고
// 계정과 연결되지 않는다. 지원 안 되는 환경(사파리 탭 등)엔 설치 안내를 보여준다.
function PushSettings() {
  const supported = pushSupported();
  const [on, setOn] = useState(() => pushEnabled());
  const [dnd, setDndState] = useState(() => getDnd());
  const [lead, setLeadState] = useState(() => getLead());
  const [brief, setBrief] = useState(() => briefOn());
  const [pause, setPauseState] = useState(() => getPause());
  const [briefTime, setBriefTimeState] = useState(() => getBriefTime());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [testMsg, setTestMsg] = useState('');
  const [testBusy, setTestBusy] = useState(false);
  const [received, setReceived] = useState('');
  useEffect(() => {
    if (!isNative || !on) return;
    const valid = sessionGuard(true);
    const receipt = () => {
      if (valid()) setReceived(new Date().toLocaleTimeString('ko-KR') + ' · 이 기기에서 원격 테스트 알림을 받았어요.');
    };
    document.addEventListener('anytime:remote-test', receipt);
    return () => document.removeEventListener('anytime:remote-test', receipt);
  }, [on]);

  // 다음 수업 알림 리드타임 변경 — 로컬 저장 후 스케줄을 재계산해 서버(발동 시각만)·
  // 기기 Cache(내용)에 반영한다. 실패는 다음 앱 실행 때 App.jsx PushSync 가 재시도.
  function changeLead(v) {
    setLeadState(v);
    setLeadPref(v);
    syncNextClassAlerts({ force: true }).catch(() => {});
  }

  // "오늘 수업 요약" 켜기/끄기·시각 변경 — 다음 수업 알림과 독립적으로 동작한다.
  function toggleBrief(e) {
    const v = e.target.checked;
    setBrief(v);
    setBriefOn(v);
    syncDailyBrief({ force: true }).catch(() => {});
  }
  function changeBriefTime(v) {
    setBriefTimeState(v);
    setBriefTime(v);
    if (brief) syncDailyBrief({ force: true }).catch(() => {});
  }

  // 방해금지 설정 변경 — 로컬 저장 + SW(Cache) 미러(설정 반영은 다음 알림부터).
  function updateDnd(patch) {
    const next = { ...dnd, ...patch };
    setDndState(next);
    setDnd(next).catch(() => {});
  }

  // 방해금지 기간 — 저장한 뒤 예약 알림·실시간 현황·SW 설정을 다시 맞춘다.
  function updatePause(next) {
    if (next && next.to < next.from) next = { ...next, to: next.from };
    setPauseState(next);
    setPause(next);
    syncNextClassAlerts({ force: true }).catch(() => {});
    syncDailyBrief({ force: true }).catch(() => {});
    syncWidgetPause(sessionGuard()).catch(() => {});
    if (!isNative) setDnd({}).catch(() => {});
  }

  // 실기기 푸시 테스트 4종 — 모두 실제 푸시와 같은 경로(서버 발송 → 푸시서비스 → SW)를 탄다.
  // 성공이면 예전처럼 담백한 문구, 실패면 구독 만료/거부/네트워크를 그대로 안내한다.
  const TEST_LABEL = {
    plain: '테스트 알림을 보냈어요.',
    quiet: '무음 테스트를 보냈어요. 소리·진동 없이 오면 정상이에요.',
    next_class: '“⏰ 다음 수업” 형식으로 알림이 오면 정상이에요. (실제 알림은 수업 시작 전에 옵니다.)',
    today_summary: '“🌅 오늘 수업” 형식으로 알림이 오면 정상이에요. (실제 알림은 설정한 시각에 그날 수업으로 옵니다.)',
  };

  function testResultMessage(kind, r) {
    if (r.status === 'REGISTRATION') return '원격 알림을 서버에 등록하지 못했어요. 기기 수업 알림은 따로 작동해요.';
    if (r.status === 'OK' && isNative && ['plain', 'quiet'].includes(kind)) return '푸시 서비스가 요청을 접수했어요. 기기 수신은 별도로 확인해 주세요.';
    if (r.status === 'OK') return TEST_LABEL[kind];
    if (r.status === 'NO_SUB') return '이 기기의 푸시 구독을 찾을 수 없어요. 푸시를 껐다 켜 주세요.';
    if (r.status === 'GONE') return '푸시 구독이 만료됐어요. 푸시를 껐다 켠 뒤 다시 시도해 주세요.';
    if (r.status === 'REJECTED') return `푸시 서비스가 요청을 거부했어요 (코드 ${r.code}).`;
    if (r.status === 'NETWORK') return '푸시 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.';
    if (r.status === 'FAIL' && r.message) return r.message;
    const code = r.code ? ` (코드 ${r.code}${r.detail ? `: ${r.detail}` : ''})` : '';
    return `테스트 알림을 보내지 못했어요${code}.`;
  }

  async function runTest(kind) {
    const valid = sessionGuard(true);
    setReceived('');
    setTestMsg('');
    setTestBusy(true);
    try {
      const r = await sendServerTestPush(kind);
      if (valid()) setTestMsg(testResultMessage(kind, r));
    } catch {
      if (valid()) setTestMsg('알림을 확인하지 못했어요. 기기 알림 설정과 연결을 확인해 주세요.');
    } finally {
      setTestBusy(false);
    }
  }

  async function toggle() {
    setBusy(true); setMsg('');
    if (on) {
      await disablePush();
      setOn(false);
    } else {
      const r = await enablePush();
      if (r === 'ON') setOn(true);
      else if (r === 'DENIED') setMsg('알림 권한이 꺼져 있어요. 기기 설정에서 애타의 알림을 허용해주세요.');
      else setMsg('알림 설정에 실패했습니다. 잠시 후 다시 시도해주세요.');
    }
    setBusy(false);
  }

  if (!supported) {
    return (
      <Group title="알림">
        <p className="set-note set-pad">홈 화면에 설치하면 알림을 받을 수 있어요. (아이폰: Safari 공유 → 홈 화면에 추가)</p>
      </Group>
    );
  }

  return (
    <>
      <Group title="알림">
        <Switch label="알림 받기" checked={on} onChange={toggle} disabled={busy} />
        {msg && <p role="status" className="account-msg set-pad">{msg}</p>}
      </Group>

      {(on || isNative) && (
        <Group title="방해금지">
          {!isNative && (
            <>
              <Switch label="방해금지 시간" checked={dnd.on} onChange={(e) => updateDnd({ on: e.target.checked })} />
              {dnd.on && (
                <>
                  <label className="set-row"><span className="set-label">시작</span>
                    <input type="time" value={dnd.start} onChange={(e) => updateDnd({ start: e.target.value })} /></label>
                  <label className="set-row"><span className="set-label">종료</span>
                    <input type="time" value={dnd.end} onChange={(e) => updateDnd({ end: e.target.value })} /></label>
                </>
              )}
            </>
          )}
          <Switch label="방해금지 기간" checked={!!pause}
            onChange={(e) => updatePause(e.target.checked ? { from: dayOf(new Date()), to: dayOf(new Date()) } : null)} />
          {pause && (
            <>
              <label className="set-row"><span className="set-label">시작일</span>
                <input type="date" value={pause.from} onChange={(e) => e.target.value && updatePause({ ...pause, from: e.target.value })} /></label>
              <label className="set-row"><span className="set-label">종료일</span>
                <input type="date" value={pause.to} min={pause.from > dayOf(new Date()) ? pause.from : dayOf(new Date())}
                  onChange={(e) => e.target.value >= dayOf(new Date()) && updatePause({ ...pause, to: e.target.value })} /></label>
            </>
          )}
        </Group>
      )}

      {on && (
        <>
          <Group title="수업">
            <div className="set-block">
              <span className="set-label">다음 수업 알림</span>
              <div className="exam-switch" role="group" aria-label="다음 수업 알림 시점">
                {NEXT_CLASS_LEADS.map((n) => (
                  <button key={n} type="button" aria-pressed={n === lead} onClick={() => changeLead(n)}>
                    {n === 0 ? '끄기' : `${n}분 전`}
                  </button>
                ))}
              </div>
            </div>
            <Switch label="오늘 수업 요약" checked={brief} onChange={toggleBrief} />
            {brief && (
              <label className="set-row">
                <span className="set-label">요약 받는 시각</span>
                <input type="time" step="300" value={briefTime} onChange={(e) => changeBriefTime(e.target.value)} />
              </label>
            )}
          </Group>

          <Group>
            <More label="알림 테스트" className="account-test">
              <div className="set-actions">
                <button className="btn-ghost btn-sm" disabled={testBusy} onClick={() => runTest('plain')}>서버 알림</button>
                {!isNative && <button className="btn-ghost btn-sm" disabled={testBusy} onClick={() => runTest('quiet')}>무음</button>}
                <button className="btn-ghost btn-sm" disabled={testBusy} onClick={() => runTest('next_class')}>다음 수업</button>
                <button className="btn-ghost btn-sm" disabled={testBusy} onClick={() => runTest('today_summary')}>오늘 수업</button>
              </div>
              <p role="status" className="set-note">{testMsg}</p>
              {isNative && <p role="status" className="set-note">{received}</p>}
            </More>
          </Group>
        </>
      )}
    </>
  );
}

// 설정 화면.
export default function Profile() {
  const { cadet, logout } = useAuthContext();
  const navigate = useNavigate();

  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [delPw, setDelPw] = useState('');
  const [delMsg, setDelMsg] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onChangePw(e) {
    e.preventDefault();
    setPwMsg('');
    if (pw.length < 8) return setPwMsg('비밀번호는 8자 이상이어야 합니다.');
    if (pw !== pw2) return setPwMsg('두 비밀번호가 일치하지 않습니다.');
    setBusy(true);
    try {
      await changePassword(pw);
      setPw(''); setPw2('');
      setPwMsg('비밀번호가 변경되었습니다.');
    } catch (err) {
      // 민감한 작업이라 Firebase 가 최근 재로그인을 요구할 수 있다(Supabase 엔 없던 제약).
      setPwMsg(err.code === 'auth/requires-recent-login'
        ? '보안을 위해 다시 로그인한 뒤 시도해주세요.'
        : err.message || '변경에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }

  async function onDelete() {
    setDelMsg('');
    if (!delPw) return setDelMsg('비밀번호를 입력하세요.');
    setBusy(true);
    const status = await deleteAccount(delPw);
    setBusy(false);
    if (status === 'OK') {
      await logout();
      navigate('/login', { replace: true });
      return;
    }
    setDelMsg(status === 'BAD_PASSWORD' ? '비밀번호가 일치하지 않습니다.' : '탈퇴 처리에 실패했습니다.');
  }

  return (
    <div className="page">
      <header className="page-header">
        <BackButton />
        <h2>설정</h2>
      </header>

      <div className="home-body settings">
        <PushSettings />
        {isNative && <WidgetSettings />}

        <Group title="화면">
          <div className="set-block account-theme"><ThemeToggle /></div>
        </Group>

        <Group title={cadet?.username ?? '계정'}>
          <More label="비밀번호 변경">
            <form className="account-form" onSubmit={onChangePw}>
              <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="새 비밀번호(8자 이상)" autoComplete="new-password" />
              <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="새 비밀번호 확인" autoComplete="new-password" />
              <button type="submit" className="btn-add btn-block" disabled={busy}>비밀번호 변경</button>
            </form>
            {pwMsg && <p role="status" className="account-msg">{pwMsg}</p>}
          </More>
          <button type="button" className="set-row set-action" onClick={logout}>로그아웃</button>
        </Group>

        <Group title="정보">
          <a className="set-row set-link" href="/privacy">개인정보 처리방침</a>
          <a className="set-row set-link" href="/support">앱 지원</a>
        </Group>

        <Group className="danger">
          {!confirming ? (
            <button type="button" className="set-row set-action set-danger" onClick={() => { setConfirming(true); setDelMsg(''); }}>회원 탈퇴</button>
          ) : (
            <div className="set-block account-form">
              <p className="set-note">프로필과 시간표가 삭제돼요.</p>
              <input type="password" value={delPw} onChange={(e) => setDelPw(e.target.value)} placeholder="비밀번호 확인" autoComplete="current-password" />
              <button className="btn-danger btn-block" onClick={onDelete} disabled={busy}>탈퇴 확정</button>
              <button className="rev-del-btn" onClick={() => { setConfirming(false); setDelPw(''); setDelMsg(''); }}>취소</button>
            </div>
          )}
          {delMsg && <p role="status" className="account-msg set-pad">{delMsg}</p>}
        </Group>
      </div>
    </div>
  );
}
