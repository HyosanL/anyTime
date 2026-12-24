import { auth } from '../firebase';
import { callFn } from './functions';
import { isNative, nativeRegistration, notifyPermission, notifyNow, cancelAlerts, clearNativeData, forgetNativeToken } from './native';
import { getPause } from './nativeSchedule';

// 웹은 서비스워커, 네이티브는 같은 모양의 FCM 어댑터.
export const pushRegistration = () => (isNative ? Promise.resolve(nativeRegistration) : navigator.serviceWorker.ready);

// 웹푸시 클라이언트 — 익명성 원칙: 서버에 보내는 식별자는 endpoint(브라우저가 발급한
// 임의 URL)뿐이고, 계정(uid)과는 어디서도 연결하지 않는다.
const ENABLED_KEY = 'push:enabled';   // '1' = 이 기기에서 푸시 켬
const DND_KEY = 'push:dnd';           // 방해금지 시간(디바이스 시간 기준). { on, start, end }

// SW 와 공유하는 저장소(SW 는 localStorage 접근 불가 → Cache API 로 미러).
// push-sw.js 의 META_CACHE 와 키가 맞아야 한다. (nextClass.js 도 /next-class-schedule 미러에 재사용)
export const META_CACHE = 'push-meta';

// 방해금지 기본값 — 요청대로 기본 켬(22:30~08:00). push-sw.js 의 DND_DEFAULT 와 일치시킬 것.
export const DND_DEFAULT = { on: true, start: '22:30', end: '08:00' };

export function pushSupported() {
  return isNative || 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}
export function pushEnabled() {
  return pushSupported() && (isNative || Notification.permission === 'granted')
    && localStorage.getItem(ENABLED_KEY) === '1';
}

let sessionVersion = 0;
let pushVersion = 0;
let owner;
let login;
let detached = false;
let pendingRegistration;
let retryRegistration = false;
let lastAttempt = null;
let stopChanges;
let confirmedEndpoint;
let testRequest;

export function sessionGuard(forPush = false) {
  const user = auth.currentUser;
  const signedIn = user?.metadata?.lastSignInTime;
  const current = sessionVersion;
  const registration = pushVersion;
  return () => !!user && (owner === undefined || owner === user) && !detached && current === sessionVersion &&
    (!forPush || registration === pushVersion) &&
    user === auth.currentUser && signedIn === user.metadata?.lastSignInTime;
}

// React 재마운트와 실제 로그인 교체를 구분한다. 정리 작업은 새 저장보다 먼저 큐에 넣는다.
export function bindPushSession(user) {
  const signedIn = user?.metadata?.lastSignInTime;
  if (owner === user && login === signedIn) return;
  if ((owner || !user) && !detached) void detachPush();
  owner = user;
  login = signedIn;
  sessionVersion++;
  detached = !user;
  stopChanges?.();
  stopChanges = undefined;
  if (isNative && user) {
    const current = sessionGuard();
    stopChanges = nativeRegistration.listenForChange(stillChanged => {
      if (!current() || !pushEnabled()) return;
      const valid = sessionGuard(true);
      // Registration in progress may itself have triggered tokenReceived.
      if (pendingRegistration) {
        void pendingRegistration.then(sub => {
          if (!valid() || !stillChanged()) return;
          if (!sub) retryRegistration = true;
          else void registerNative(valid);
        });
      } else void registerNative(valid);
    });
  }
}

let mirrorTail = Promise.resolve();
export function queueMirror(work) {
  const pending = mirrorTail.then(work);
  mirrorTail = pending.catch(() => {});
  return pending;
}

function b64uToU8(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4;
  if (pad) s += '='.repeat(4 - pad);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getSubscription() {
  const valid = sessionGuard(true);
  if (!valid() || !pushEnabled()) return null;
  if (isNative && pendingRegistration) {
    const sub = await pendingRegistration;
    return valid() ? sub : null;
  }
  const reg = await pushRegistration();
  const sub = await reg.pushManager.getSubscription(isNative ? { valid } : undefined);
  return valid() ? sub : null;
}

async function subscribe(reg) {
  return reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: b64uToU8(import.meta.env.VITE_VAPID_PUBLIC_KEY),
  });
}

// 구독을 가져오되, 서버 VAPID 키가 바뀌어 옛 키로 만든 구독이면 해지하고 새 키로 다시 만든다
// (권한은 이미 있어 프롬프트 없이 조용히 끝난다). 키를 바꾼 뒤 사용자의 다음 방문에 자가치유.
async function ensureSubscription(reg, valid) {
  if (!valid()) return null;
  if (isNative) return reg.pushManager.subscribe({ valid });
  const sub = await reg.pushManager.getSubscription();
  if (!valid()) return null;
  if (!import.meta.env.VITE_VAPID_PUBLIC_KEY) return sub;
  if (!sub) return subscribe(reg);
  const want = b64uToU8(import.meta.env.VITE_VAPID_PUBLIC_KEY);
  const have = sub.options?.applicationServerKey;
  if (have && have.byteLength === want.length && new Uint8Array(have).every((b, i) => b === want[i])) return sub;
  if (!have) return sub;   // 키를 읽을 수 없는 브라우저는 그대로 둔다
  await sub.unsubscribe();
  return valid() ? subscribe(reg) : null;
}

async function registerToServer(sub, valid) {
  if (!sub || !valid()) return;
  const j = sub.toJSON();
  const response = await callFn('pushSubscribe', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth },
    undefined, isNative ? { timeout: 12000 } : undefined);
  if (!valid()) {
    if (!pushEnabled()) await callFn('pushUnsubscribe', { endpoint: j.endpoint }, undefined, { timeout: 3000 });
    return;
  }
  return !!response?.ok;
}

function registerNative(valid, prompt = false) {
  if (pendingRegistration) return pendingRegistration;
  lastAttempt = Date.now();
  const previous = confirmedEndpoint || nativeRegistration.currentEndpoint();
  const pending = nativeRegistration.pushManager.subscribe({ prompt, valid })
    .then(async sub => {
      const ok = await registerToServer(sub, valid);
      if (!valid()) return null;
      retryRegistration = !ok;
      if (ok) {
        confirmedEndpoint = sub.endpoint;
        if (previous && previous !== sub.endpoint) {
          // Device token rotation. Do not remove the new registration or reuse another login.
          const payload = { endpoint: previous };
          await Promise.allSettled(['pushUnsubscribe','adminPushUnsubscribe'].map(name =>
            callFn(name, payload, undefined, { timeout: 3000 })));
        }
      }
      return sub;
    })
    .catch(() => { if (valid()) retryRegistration = true; return null; })
    .finally(() => { if (pendingRegistration === pending) pendingRegistration = null; });
  pendingRegistration = pending;
  return pending;
}

// 푸시 켜기 — 반드시 사용자 제스처(버튼 클릭)에서 호출(권한 프롬프트 정책).
// 반환: 'ON' | 'DENIED' | 'UNSUPPORTED' | 'ERROR'
export async function enablePush() {
  if (!pushSupported() || (!isNative && !import.meta.env.VITE_VAPID_PUBLIC_KEY)) return 'UNSUPPORTED';
  const valid = sessionGuard(true);
  if (!valid()) return 'ERROR';
  try {
    if (isNative) {
      if (!await notifyPermission()) return 'DENIED';
      if (!valid()) return 'ERROR';
      localStorage.setItem(ENABLED_KEY, '1');   // 수업 알림은 기기 예약이라 FCM 없이도 동작
      // 원격 플러그인의 설정 누락·응답 지연은 기기 알림을 막지 않는다.
      void registerNative(valid, true);
      return 'ON';
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return 'DENIED';
    const reg = await navigator.serviceWorker.ready;
    const sub = await ensureSubscription(reg, valid);
    if (!sub || !valid()) return 'ERROR';
    await registerToServer(sub, valid);
    if (!valid()) return 'ERROR';
    localStorage.setItem(ENABLED_KEY, '1');
    mirrorDnd(getDnd());   // 켜자마자 방해금지 설정을 SW(Cache)로 내려둔다
    return 'ON';
  } catch {
    return 'ERROR';
  }
}

export async function detachPush() {
  detached = true;
  sessionVersion++;
  const clear = async () => {
    if (!('caches' in window)) return;
    const cache = await caches.open(META_CACHE);
    await Promise.all(['/watch-reasons', '/next-class-schedule', '/today-summary-schedule'].map(key => cache.delete(key)));
  };
  await Promise.race([
    Promise.allSettled([disablePush(true), queueMirror(clear)]),
    new Promise(resolve => setTimeout(resolve, 1500)),
  ]);
}

export async function disablePush(detach = false) {
  pushVersion++;
  pendingRegistration = null;
  testRequest = null;
  lastAttempt = null;
  confirmedEndpoint = null;
  retryRegistration = false;
  try { localStorage.removeItem('nextclass:ranAt'); localStorage.removeItem('dailybrief:ranAt'); } catch { /* 무시 */ }
  try { localStorage.removeItem(ENABLED_KEY); } catch { /* 무시 */ }
  // 구독이 지워지면 서버 nextClassAlerts/todaySummaryAlerts 필드도 문서와 함께 사라진다 —
  // 재업로드 서명을 비워, 다시 켰을 때(같은 endpoint·같은 설정이어도) 재업로드되게 한다.
  try { localStorage.removeItem('nextclass:sig'); } catch { /* 무시 */ }
  try { localStorage.removeItem('dailybrief:sig'); } catch { /* 무시 */ }
  try {
    const native = typeof isNative !== 'undefined' && isNative;
    const cleanup = native ? (detach ? clearNativeData() : cancelAlerts()).catch(() => {}) : null;
    const sub = native ? forgetNativeToken() : await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
    if (sub) {
      const payload = { endpoint: sub.endpoint };
      await Promise.allSettled([
        sub.unsubscribe?.(),
        callFn('pushUnsubscribe', payload, undefined, { timeout: 3000 }),
        callFn('adminPushUnsubscribe', payload, undefined, { timeout: 3000 }),
      ]);
    }
    await cleanup;
  } catch { /* 이미 해지됐으면 무시 */ }
}

// 관리자 기기 등록 — 수정제안·신고삭제·자동반영 알림 대상. 일반 구독(완전 익명)과 별도 표에
// uid 와 함께 저장한다(관리자 기기만). 관리자 전용 화면 진입 시 호출한다.
// adminPushSubscribe CF는 비관리자면 permission-denied 를 던지지만 callFn 이 그 실패를
// {ok:false}로 삼켜 여기선 무해하게 무시된다(옛 admin_push_subscribe() 의 조용한 no-op과 같은 결과).
export async function syncAdminPush() {
  if (!pushEnabled()) return;
  try {
    const sub = await getSubscription();
    if (!sub) return;
    const j = sub.toJSON();
    await callFn('adminPushSubscribe', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
  } catch { /* 오프라인 등 — 다음 진입 때 재시도 */ }
}

// 앱 시작 시 자가치유(로그인 후 1회) — 구독이 살아있으면 서버에 재업서트(서버 유실·
// endpoint 회전 복구), 권한은 있는데 구독이 사라졌으면 조용히 재구독(프롬프트 안 뜸).
// 앱/SW 업데이트로 구독이 끊기는 문제를 사용자의 다음 방문 시점으로 바운드한다.
export async function syncPush({ retryOnly = false, resumed = false } = {}) {
  const valid = sessionGuard(true);
  if (!pushEnabled()) return;
  if (isNative) {
    if (resumed && (pendingRegistration || !retryRegistration ||
      (lastAttempt !== null && Date.now() - lastAttempt < 300000))) return;
    if (retryOnly && pendingRegistration) await pendingRegistration;
    if (valid() && pushEnabled() && (!retryOnly || retryRegistration)) await registerNative(valid);
    return;
  }
  if (retryOnly) return;
  if ('caches' in window) caches.open(META_CACHE).then(c => c.delete('/watch-reasons')).catch(() => {});
  mirrorDnd(getDnd());           // 방해금지 설정도 SW(Cache)로 미러 — 조용한 알림 판정에 사용
  try {
    const reg = await pushRegistration();
    if (!valid() || !pushEnabled()) return;
    const sub = await ensureSubscription(reg, valid);
    if (!valid() || !pushEnabled() || !sub) return;
    await registerToServer(sub, valid);
  } catch { /* 오프라인 등 — 다음 실행 때 재시도 */ }
}

// ── 알림 클릭 딥링크 ─────────────────────────────────────────────────
// SW 가 notificationclick 때 캐시에 남긴 목적지를 회수(1회성). openWindow 가
// 경로를 무시하는 플랫폼에서도 앱 부팅 시 여기로 목적지가 전달된다.
export async function consumePendingNav() {
  if (!('caches' in window)) return null;
  try {
    const c = await caches.open(META_CACHE);
    const r = await c.match('/pending-nav');
    if (!r) return null;
    await c.delete('/pending-nav');
    const { path, ts } = await r.json();
    if (typeof path !== 'string' || !path.startsWith('/')) return null;
    if (!ts || Date.now() - ts > 3 * 60 * 1000) return null;  // 오래된 클릭은 무시
    return path;
  } catch { return null; }
}

// ── 방해금지 시간(디바이스 시간 기준, 기기별 설정) ────────────────────
// 서버는 관여하지 않는다 — 창 판정·조용한 알림 처리는 전부 이 기기의 SW 가 한다
// (익명성 유지: 서버에 시간대·수면패턴 같은 정보를 남기지 않는다). SW 는 localStorage
// 를 못 읽으므로 Cache API(META_CACHE '/dnd-config')로 미러해 push 핸들러가 읽는다.
export function getDnd() {
  try {
    const v = JSON.parse(localStorage.getItem(DND_KEY));
    if (v && typeof v === 'object') return { ...DND_DEFAULT, ...v };
  } catch { /* 파싱 실패 → 기본값 */ }
  return { ...DND_DEFAULT };
}
async function mirrorDnd(cfg) {
  try {
    const c = await caches.open(META_CACHE);
    await c.put('/dnd-config', new Response(JSON.stringify({ ...cfg, pause: getPause() ?? undefined })));
  } catch { /* 미러 실패 시 SW 는 자체 기본값(기본 켬)으로 폴백 — 무시 */ }
}
export async function setDnd(patch) {
  const next = { ...getDnd(), ...patch };
  try { localStorage.setItem(DND_KEY, JSON.stringify(next)); } catch { /* 무시 */ }
  await mirrorDnd(next);
  return next;
}

// 실기기 푸시 테스트 — 실제 푸시와 100% 같은 경로(sendSelfTestPush CF → /api/push-fanout
// → 푸시서비스 → SW)로 한 건 발송하고, 발송 결과를 돌려받는다. 성공이면 { status:'OK' },
// 실패면 구독 만료/거부/네트워크 등을 그대로 실어 준다(호출부가 문구로 변환).
// kind: 'plain' | 'quiet' | 'next_class' | 'today_summary'
export function sendServerTestPush(kind) {
  if (!isNative || kind === 'next_class' || kind === 'today_summary') return runSelfTest(kind);
  if (testRequest) return testRequest;
  const request = runSelfTest(kind).finally(() => { if (testRequest === request) testRequest = null; });
  testRequest = request;
  return request;
}

async function runSelfTest(kind) {
  const valid = sessionGuard(true);
  if (!valid() || !pushEnabled()) return { status: 'NO_SUB' };
  // 네이티브의 수업 알림은 서버를 거치지 않으므로 기기 알림으로 확인한다.
  if (isNative && (kind === 'next_class' || kind === 'today_summary')) {
    await notifyNow(kind === 'next_class' ? '⏰ 다음 수업' : '🌅 오늘 수업', '09:00 경제원론 · 302');
    return { status: valid() ? 'OK' : 'NO_SUB' };
  }
  if (navigator.onLine === false) return { status: 'NETWORK' };
  let sub;
  try {
    // Await the server registration, including an offline retry. Never resend a test.
    if (isNative) {
      const cached = nativeRegistration.currentEndpoint();
      sub = cached && confirmedEndpoint === cached && !retryRegistration && !pendingRegistration
        ? { endpoint: cached } : await registerNative(valid);
      if (!valid()) return { status: 'NO_SUB' };
      if (sub && retryRegistration) return { status: 'REGISTRATION' };
    } else sub = await getSubscription();
  } catch { /* 아래에서 NO_SUB 처리 */ }
  if (!sub || !valid()) return { status: 'NO_SUB' };
  const res = await callFn('sendSelfTestPush', { endpoint: sub.endpoint, kind }, undefined, { timeout: 15000 });
  if (!valid()) return { status: 'NO_SUB' };
  if (isNative && (!res.ok || res.data?.status === 'GONE')) {
    if (res.data?.status === 'GONE' && nativeRegistration.currentEndpoint() === sub.endpoint) {
      forgetNativeToken();
    }
    confirmedEndpoint = null;
    retryRegistration = true;
  }
  if (res.ok) return res.data || { status: 'OK' };
  // callFn 이 HttpsError('invalid-argument') 등을 { ok:false, status:<code>, message } 로 감싼다.
  return { status: 'FAIL', code: res.status, message: res.message };
}
