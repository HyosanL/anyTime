import { Fragment, useState, useEffect, lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuthContext } from './contexts/AuthContext';
import { verifyGeo } from './lib/geo';
import { syncPush, consumePendingNav, bindPushSession, sessionGuard } from './lib/push';
import { syncNextClassAlerts, alertBlocks } from './lib/nextClass';
import { isNative, saveWidget, initNativeShell } from './lib/native';
import { syncDailyBrief } from './lib/dailyBrief';
import Home from './pages/Home';
import Login from './pages/Login';
import ErrorBoundary from './components/ErrorBoundary';
import InstallGate from './components/InstallGate';
import PushPrompt from './components/PushPrompt';
import UpdatePrompt from './components/UpdatePrompt';
import LocationChoice from './components/LocationChoice';
import LocationHelp from './components/LocationHelp';
import TabBar from './components/TabBar';

// 홈/로그인만 초기 번들에 두고, 나머지는 지연 로드한다.
// (관리자는 pdfjs 를 끌고 오므로 초기 번들에서 반드시 분리)
const Onboarding = lazy(() => import('./pages/Onboarding'));
const CourseSearch = lazy(() => import('./pages/CourseSearch'));
const Wizard = lazy(() => import('./pages/Wizard'));
const EmptyRooms = lazy(() => import('./pages/EmptyRooms'));
const Profile = lazy(() => import('./pages/Profile'));
const Friends = lazy(() => import('./pages/Friends'));
const Calc = lazy(() => import('./pages/Calc'));
const Feedback = lazy(() => import('./pages/Feedback'));
const Admin = lazy(() => import('./pages/Admin'));
const AdminCourse = lazy(() => import('./pages/AdminCourse'));
const Moderation = lazy(() => import('./pages/Moderation'));
const AdminExam = lazy(() => import('./pages/AdminStudy').then((m) => ({ default: m.AdminExam })));

// 로그인(세션)한 사용자만. 미로그인 시 로그인 화면으로.
function GeoVerifyButton({ onDone, label }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [geoFailed, setGeoFailed] = useState(false); // 위치 실패 → 권한 안내 링크 노출
  const [showGeoHelp, setShowGeoHelp] = useState(false);
  const [review, setReview] = useState(false);
  const [accepted, setAccepted] = useState(false);
  async function go() {
    if (!review || !accepted || busy) return;
    setAccepted(false);
    setBusy(true); setMsg('위치 확인 중…');
    const r = await verifyGeo().catch(() => 'ERROR');
    if (r === 'OK') setReview(false);
    setBusy(false);
    setGeoFailed(r === 'NO_LOCATION');
    if (r === 'OK') { setMsg('인증됨'); onDone?.(); }
    else setMsg(r === 'OUT_OF_AREA' ? '캠퍼스 범위 밖입니다.' : r === 'NO_LOCATION' ? '위치 권한이 필요합니다.' : '인증 실패');
  }
  return (
    <span>
      {review ? <>
        <LocationChoice checked={accepted} disabled={busy} onChange={setAccepted} />
        <button className="btn-add" disabled={busy || !accepted} onClick={go}>이번 위치 확인</button>
        <button className="link-btn" disabled={busy} onClick={() => { setAccepted(false); setReview(false); }}>취소</button>
      </> : <button className="btn-add" onClick={() => setReview(true)}>{label || '위치 확인'}</button>}
      {msg && <span className="muted" style={{ marginLeft: 8, fontSize: '0.8rem' }}>{msg}</span>}
      {geoFailed && (
        <button type="button" className="link-btn" onClick={() => setShowGeoHelp(true)}>
          켜는 방법
        </button>
      )}
      {showGeoHelp && <LocationHelp onClose={() => setShowGeoHelp(false)} />}
    </span>
  );
}

function GeoBlockScreen() {
  const { refreshCadet, logout } = useAuthContext();
  return (
    <div className="page-center" style={{ flexDirection: 'column', gap: '1rem', padding: '2rem', textAlign: 'center' }}>
      <h2>위치 재인증이 필요합니다</h2>
      <p className="muted">정기 위치 인증이 만료되었습니다.<br />교내에서 위치 확인을 한 번 하면 다시 이용할 수 있습니다.</p>
      <GeoVerifyButton onDone={refreshCadet} label="위치 확인하고 계속" />
      <button className="link-btn" onClick={logout}>로그아웃</button>
    </div>
  );
}

function GeoBanner() {
  const { geo, refreshCadet } = useAuthContext();
  if (!geo || geo.expired || geo.daysLeft == null || geo.daysLeft > 20) return null;
  return (
    <div className="banner-warn">
      <span>위치 인증 만료 {geo.daysLeft}일 전 — 교내에서 갱신하세요.</span>
      <GeoVerifyButton onDone={refreshCadet} label="위치 확인" />
    </div>
  );
}

function ProtectedRoute({ children }) {
  const { session, loading, geo, cadet } = useAuthContext();
  // 로그인 확인(수 ms~) 중에도 지난번 프로필이 기기에 있으면 로딩 문구 없이 바로 화면을 그린다.
  // 확인 결과 세션이 없으면 아래에서 로그인으로 보낸다(로그아웃 땐 프로필 캐시도 지워져 있다).
  if (loading) return cadet ? children : <div className="page-center">불러오는 중…</div>;
  if (!session) return <Navigate to="/login" replace />;
  if (geo?.expired) return <GeoBlockScreen />;
  return <Fragment key={JSON.stringify([session.uid, session.metadata?.lastSignInTime])}>{children}</Fragment>;
}

// 푸시 구독 자가치유: 로그인 세션이 잡히면 구독을 서버에 재업서트(유실·회전 복구).
// "다음 수업" 알림 스케줄도 이때 + 앱이 포그라운드로 돌아올 때마다 재계산해 올린다
// (시간표를 고치고 앱으로 돌아오면 다음 수업 알림도 곧 최신이 되도록). 바뀐 게 없으면
// syncNextClassAlerts 내부 서명 대조로 네트워크 호출은 건너뛴다.
function PushSync() {
  const { session, loading, geo } = useAuthContext();
  const expired = !!geo?.expired;
  const login = session?.metadata?.lastSignInTime;
  useEffect(() => {
    if (loading) return undefined;
    bindPushSession(expired ? null : session);
    if (!session || expired) return undefined;
    let active = true;
    const current = sessionGuard();
    const valid = () => active && current();
    if (!valid()) return undefined;
    syncPush().catch(() => {});
    // 복귀 중복은 무시하고, 편집·재연결은 진행 중인 조회 뒤 한 번 더 반영한다.
    let running = false;
    let queued = false;
    let retry = false;
    let lastSuccess = null;
    const sync = async (force = false) => {
      if (!valid()) return;
      if (!isNative) {
        await Promise.allSettled([syncNextClassAlerts({ force }), syncDailyBrief({ force })]);
        return;
      }
      if (running) { queued ||= force; return; }
      const age = Date.now() - lastSuccess;
      if (!force && !retry && lastSuccess !== null && age >= 0 && age < 60000) return;
      running = true;
      const options = { force: force || retry };
      const tasks = [syncNextClassAlerts(options), syncDailyBrief(options)];
      const fresh = () => valid() && !queued;
      tasks.push(alertBlocks(true).then(blocks => fresh() && saveWidget(blocks, valid)));
      const results = await Promise.allSettled(tasks);
      running = false;
      if (!valid()) return;
      retry = results.some(result => result.status === 'rejected');
      if (!retry) lastSuccess = Date.now();
      if (queued) { queued = false; void sync(true); }
    };
    void sync();
    let reconnect = false;
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !valid()) return;
      if (isNative) syncPush({ retryOnly: true, resumed: !reconnect }).catch(() => {});
      void sync(reconnect);
      reconnect = false;
    };
    const onChange = () => { void sync(true); };
    const onOnline = () => { reconnect = true; onVisible(); };
    window.addEventListener('online', onOnline);
    if (isNative) document.addEventListener('anytime:exam-changed', onChange);
    document.addEventListener('anytime:schedule-changed', onChange);
    if (isNative) window.addEventListener('palettechange', onChange);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      if (isNative) document.removeEventListener('anytime:exam-changed', onChange);
      document.removeEventListener('anytime:schedule-changed', onChange);
      window.removeEventListener('palettechange', onChange);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [session, login, loading, expired]);
  return null;
}

// (앱 복귀 시 서버 설정·카탈로그 버전 재확인은 useAuth 가 맡는다 — 부팅 RPC 와 같은 자리라 한 곳에 둔다)

// 알림 클릭 딥링크: 앱이 떠 있으면 SW 의 postMessage 로, 콜드스타트면 SW 가 캐시에
// 남긴 목적지(consumePendingNav)로 해당 글로 이동한다. SW 의 client.navigate()/
// openWindow(경로)가 플랫폼(WebAPK·iOS PWA)에 따라 경로를 무시하는 문제의 우회로.
function PushNavigator() {
  const navigate = useNavigate();
  useEffect(() => (isNative ? initNativeShell(navigate) : undefined), [navigate]);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const go = (path) => {
      if (path && window.location.pathname !== path) navigate(path);
    };
    const onMsg = (e) => {
      const d = e.data;
      if (d?.type !== 'PUSH_NAV' || typeof d.path !== 'string' || !d.path.startsWith('/')) return;
      consumePendingNav();  // 캐시 보험 소비(다음 부팅 때 이중 이동 방지)
      go(d.path);
    };
    // 백그라운드에 있던 앱이 알림 탭으로 다시 앞으로 나올 때: postMessage 가 유실됐어도
    // SW 가 남긴 목적지를 회수해 이동한다(가장 흔한 실패 경로의 안전망 — 콜드/웜 모두 커버).
    const onVisible = () => {
      if (document.visibilityState === 'visible') consumePendingNav().then(go);
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    document.addEventListener('visibilitychange', onVisible);
    consumePendingNav().then(go);  // 콜드스타트(openWindow 가 경로를 무시한 경우)
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMsg);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [navigate]);
  return null;
}

// 경로가 바뀌면 경계를 새로 세운다(key) — 한 화면이 죽었다고 다른 화면까지 못 열면 안 된다.
function RouteBoundary({ children }) {
  const { pathname } = useLocation();
  return <ErrorBoundary key={pathname}>{children}</ErrorBoundary>;
}

// 이미 로그인했으면 홈으로 (가입/로그인 화면 가드).
function PublicOnly({ children }) {
  const { session, loading } = useAuthContext();
  if (loading) return <div className="page-center">불러오는 중…</div>;
  if (session) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  return (
    <AuthProvider>
      <div className="app">
        <UpdatePrompt />
        <InstallGate>
        <PushSync />
        <PushNavigator />
        <div className="app-banners">
          <PushPrompt />
          <GeoBanner />
        </div>
        {/* 청크 로딩 실패(배포·캐시·네트워크)를 여기서 잡는다 — 없으면 그대로 검은 화면 */}
        <RouteBoundary>
        <Suspense fallback={<div className="page-center">불러오는 중…</div>}>
        <Routes>
          <Route path="/" element={<ProtectedRoute><Home /></ProtectedRoute>} />
          <Route path="/search" element={<ProtectedRoute><CourseSearch /></ProtectedRoute>} />
          <Route path="/wizard" element={<ProtectedRoute><Wizard /></ProtectedRoute>} />
          <Route path="/rooms" element={<ProtectedRoute><EmptyRooms /></ProtectedRoute>} />
          <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
          <Route path="/friends" element={<ProtectedRoute><Friends /></ProtectedRoute>} />
          <Route path="/calc" element={<ProtectedRoute><Calc /></ProtectedRoute>} />
          <Route path="/feedback" element={<ProtectedRoute><Feedback /></ProtectedRoute>} />
          <Route path="/admin" element={<ProtectedRoute><Admin /></ProtectedRoute>} />
          <Route path="/admin/moderation" element={<ProtectedRoute><Moderation /></ProtectedRoute>} />
          {/* 과목 하나만 다루는 화면 — 관리자 허브의 과목 검색에서 새 탭으로 연다 */}
          <Route path="/admin/courses/:code" element={<ProtectedRoute><AdminCourse /></ProtectedRoute>} />
          <Route path="/admin/exam" element={<ProtectedRoute><AdminExam /></ProtectedRoute>} />
          <Route path="/admin/:section" element={<ProtectedRoute><Admin /></ProtectedRoute>} />
          <Route path="/signup" element={<PublicOnly><Onboarding /></PublicOnly>} />
          <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
        </RouteBoundary>
        <TabBar />
        </InstallGate>
      </div>
    </AuthProvider>
  );
}
