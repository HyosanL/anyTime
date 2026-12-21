// 네이티브 셸(Capacitor)에서만 달라지는 것들. 웹에서는 isNative 가 false 라 아무 일도 하지 않는다.
import { memberFile } from './memberFiles';
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Preferences } from '@capacitor/preferences';
import { weeklyNotifications } from './nativeSchedule';

export const isNative = Capacitor.isNativePlatform();

// 앱에 내장된 화면의 origin 은 localhost 라 /api 는 운영 도메인으로 보내야 한다.
export const fileRequest = (path, options) =>
  memberFile(path, options, isNative ? config => CapacitorHttp.request(config) : null);

export async function notifyPermission() {
  if ((await LocalNotifications.requestPermissions()).display !== 'granted') return false;
  // 안드로이드는 '정확한 알람'을 따로 켜야 수업 알림이 제시간에 온다. 거절해도 늦게는 온다.
  try {
    if (Capacitor.getPlatform() === 'android'
      && (await LocalNotifications.checkExactNotificationSetting()).exact_alarm !== 'granted') {
      await LocalNotifications.changeExactNotificationSetting();
    }
  } catch { /* 정확한 알람 미지원 기기도 일반 예약은 가능하다. */ }
  return true;
}

// ── 원격 푸시(FCM) ─ 웹의 pushManager 와 같은 모양으로 감싸 push.js 흐름을 그대로 쓴다.
// 패키지를 import 하면 웹 구현(firebase 12 필요)까지 번들에 들어가 이름으로만 연결한다.
let FirebaseMessaging;
try { FirebaseMessaging = registerPlugin('FirebaseMessaging'); } catch { /* FCM 없는 빌드 */ }
const TOKEN_KEY = 'push:fcm';
function hasMessaging() {
  try { return !!FirebaseMessaging && Capacitor.isPluginAvailable('FirebaseMessaging'); } catch { return false; }
}

// 같은 저장 대상에 대한 플러그인 호출은 순서대로 끝낸다. 실패해도 다음 삭제를 실행한다.
function serial() {
  let tail = Promise.resolve();
  return work => {
    const result = tail.then(work);
    tail = result.catch(() => {});
    return result;
  };
}
const writeWidget = serial();
const writeAlerts = serial();
const tokens = serial();
let tokenVersion = 0;
const subscriptionFor = (token, version) => {
  const endpoint = `fcm:${token}`;
  return {
    endpoint,
    toJSON: () => ({ endpoint, keys: { p256dh: '-', auth: '-' } }),
    unsubscribe: async () => {
      if (version !== tokenVersion || localStorage.getItem(TOKEN_KEY) !== token) return;
      await forgetNativeToken();
    },
  };
};

// 로그아웃 시 권한을 묻거나 새 토큰을 발급받지 않는다.
export function forgetNativeToken() {
  tokenVersion++;
  let saved;
  try {
    saved = localStorage.getItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
  } catch { /* 저장소 접근 불가 */ }
  if (saved && hasMessaging()) void tokens(() => FirebaseMessaging.deleteToken()).catch(() => {});
  return saved ? { endpoint: `fcm:${saved}` } : null;
}

function subscribe({ valid = () => true, prompt = false } = {}) {
  const version = tokenVersion;
  const current = () => version === tokenVersion && valid();
  return tokens(async () => {
    if (!current() || !hasMessaging()) return null;
    if (prompt) {
      const permission = await FirebaseMessaging.requestPermissions();
      if (!current() || permission?.receive === 'denied') return null;
    }
    const { token } = await FirebaseMessaging.getToken();
    if (!current()) {
      // 다음 세션의 발급보다 먼저 완료한다.
      try { await FirebaseMessaging.deleteToken(); } catch { /* 미설정 */ }
      return null;
    }
    if (typeof token !== 'string' || !token.trim()) return null;
    localStorage.setItem(TOKEN_KEY, token);
    return subscriptionFor(token, version);
  });
}
export const nativeRegistration = {
  pushManager: {
    subscribe,
    getSubscription: async (options) => {
      if (!localStorage.getItem(TOKEN_KEY) || !hasMessaging()) return null;
      try { return await subscribe(options); } catch { return null; }
    },
  },
};

async function removePending(matches) {
  const { notifications } = await LocalNotifications.getPending();
  const old = notifications.filter(n => matches(n.id)).map(({ id }) => ({ id }));
  if (old.length) await LocalNotifications.cancel({ notifications: old });
}

let alertVersion = 0;
export function scheduleWeekly(baseId, items, valid = () => true) {
  const version = alertVersion;
  const current = () => version === alertVersion && valid();
  return writeAlerts(async () => {
    if (!current()) return;
    const matches = id => id >= baseId && id < baseId + 1000;
    await removePending(matches);
    if (items.length && current()) {
      await LocalNotifications.schedule({ notifications: weeklyNotifications(baseId, items) });
      if (!current()) await removePending(matches);
    }
  });
}
export function notifyNow(title, body) {
  const version = alertVersion;
  return writeAlerts(() => version === alertVersion && LocalNotifications.schedule({
    notifications: [{ id: 1, title, body, extra: { path: '/' }, schedule: { at: new Date(Date.now() + 1000) } }],
  }));
}

export function cancelAlerts() {
  alertVersion++;
  return writeAlerts(() => removePending(id => id === 1 || (id >= 1000 && id < 3000)));
}

const WidgetBridge = registerPlugin('WidgetBridge');
async function storeWidget(value) {
  // 한 저장소의 실패가 다른 저장소의 삭제를 가로막지 않게 한다.
  const writes = [() => Preferences.set({ key: 'widget', value })];
  if (Capacitor.getPlatform() === 'ios') writes.push(() => WidgetBridge.save({ value }));
  const results = await Promise.allSettled(writes.map(fn => Promise.resolve().then(fn)));
  if (results.some(r => r.status === 'rejected')) throw new Error('위젯 저장 실패');
}
let widgetVersion = 0;
export async function saveWidget(blocks, valid = () => true) {
  if (!isNative) return;
  if (!blocks) widgetVersion++;
  const version = widgetVersion;
  const current = () => version === widgetVersion && valid();
  return writeWidget(async () => {
    if (!blocks) return storeWidget('');
    if (!current()) return;
    try { await storeWidget(JSON.stringify({ updated: Date.now(), blocks })); }
    finally { if (!current()) await storeWidget(''); }
  });
}
export const clearNativeData = () => Promise.allSettled([cancelAlerts(), saveWidget(null)]);

// ── 파일 저장/공유 ─ 웹뷰는 <a download> 가 안 된다. 반환: 'shared' | 'cancelled'
export async function shareBlob(blob, name) {
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  const path = name.replace(/[\\/:]/g, '_');
  const { uri } = await Filesystem.writeFile({ path, data, directory: Directory.Cache });
  try {
    await Share.share({ files: [uri] });
    return 'shared';
  } catch (e) {
    if (/cancel/i.test(e?.message ?? '')) return 'cancelled';
    throw e;
  }
}

// ── 셸 동작: 알림 탭 이동, 안드로이드 뒤로가기, 햅틱 ─ 반환값은 해제 함수.
export function initNativeShell(go) {
  const open = (path) => { if (typeof path === 'string' && /^\/(?![/\\])/.test(path)) go(path); };
  const listen = (plugin, event, handler) => {
    try { return Promise.resolve(plugin.addListener(event, handler)).catch(() => null); }
    catch { return Promise.resolve(null); }
  };
  const listeners = [
    listen(LocalNotifications, 'localNotificationActionPerformed', (e) => open(e.notification.extra?.path)),
    hasMessaging() && listen(FirebaseMessaging, 'notificationActionPerformed', (e) => {
      const data = e.notification.data;
      open(data?.path || (data?.post_id ? `/board/post/${data.post_id}` : '/'));
    }),
    listen(App, 'backButton', () => {
      // 열린 시트·모달이 있으면 그것부터 닫는다(모두 바깥을 누르면 닫힌다).
      const overlay = [...document.querySelectorAll('[class*="overlay"], .img-lightbox')].pop();
      const details = document.querySelector('.tt-multi-panel .tt-multi-head button');
      if (overlay) overlay.click();
      else if (details) details.click();
      else if (window.history.state?.idx > 0) window.history.back();
      else App.minimizeApp();
    }),
  ].filter(Boolean);
  const tap = (e) => {
    if (e.target.closest('.tabbar a, [role="tab"], input[type="checkbox"]')) {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    }
  };
  document.addEventListener('click', tap, true);
  return () => {
    document.removeEventListener('click', tap, true);
    listeners.forEach((l) => l.then(h => h?.remove()).catch(() => {}));
  };
}
