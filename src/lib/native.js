// 네이티브 셸(Capacitor)에서만 달라지는 것들. 웹에서는 isNative 가 false 라 아무 일도 하지 않는다.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Preferences } from '@capacitor/preferences';
import { weeklyNotifications, pausedNotifications, getPause } from './nativeSchedule';

export const isNative = Capacitor.isNativePlatform();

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
// Let the authenticated owner react to token changes without exposing tokens to DOM events.
export const nativeRegistration = {
  listenForChange(onChange) {
    if (!hasMessaging()) return () => {};
    let active = true;
    let handle;
    try {
      handle = Promise.resolve(FirebaseMessaging.addListener('tokenReceived', ({ token }) => {
        if (!active || !token || localStorage.getItem(TOKEN_KEY) === token) return;
        onChange(() => active && token !== localStorage.getItem(TOKEN_KEY));
      })).catch(() => null);
    } catch { return () => {}; }
    return () => { active = false; void handle.then(h => h?.remove()).catch(() => {}); };
  },
  currentEndpoint() {
    const token = localStorage.getItem(TOKEN_KEY);
    return token ? 'fcm:' + token : null;
  },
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
      const pause = getPause();
      // 다음 수업 46 + 오늘 요약 14 = 60 (iOS 는 앱당 64개까지)
      const notifications = pause ? pausedNotifications(baseId, items, pause, new Date(), baseId === 2000 ? 14 : 46)
        : weeklyNotifications(baseId, items);
      if (notifications.length) await LocalNotifications.schedule({ notifications });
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

export const hasSchedulePanel = isNative;   // Android 상시 알림, iPhone 실시간 현황
const PANEL_KEY = 'schedulePanel';
export async function schedulePanelEnabled() {
  return hasSchedulePanel && (await Preferences.get({ key: PANEL_KEY })).value === '1';
}

// 실시간 수업 알림은 서버 없이 기기에서만 만든다.
export async function setSchedulePanel(enabled, valid) {
  if (!hasSchedulePanel || !valid()) return false;
  const version = widgetVersion;
  const ios = Capacitor.getPlatform() === 'ios';
  if (enabled && !ios && (await LocalNotifications.requestPermissions()).display !== 'granted') return false;
  return writeWidget(async () => {
    if (!valid() || version !== widgetVersion) return false;
    // iOS 는 설정에서 실시간 현황을 끈 기기면 on=false 를 돌려준다.
    if (ios && !(await WidgetBridge.setLive({ on: enabled })).on && enabled) return false;
    if (enabled) await Preferences.set({ key: PANEL_KEY, value: '1' });
    else await Preferences.remove({ key: PANEL_KEY });
    return true;
  });
}

const WidgetBridge = registerPlugin('WidgetBridge');
async function storeWidget(value) {
  // 한 저장소의 실패가 다른 저장소의 삭제를 가로막지 않게 한다.
  const writes = [() => Preferences.set({ key: 'widget', value })];
  if (Capacitor.getPlatform() === 'ios') writes.push(() => WidgetBridge.save({ value }));
  if (!value && hasSchedulePanel) writes.push(() => Preferences.remove({ key: PANEL_KEY }));
  const results = await Promise.allSettled(writes.map(fn => Promise.resolve().then(fn)));
  if (results.some(r => r.status === 'rejected')) throw new Error('위젯 저장 실패');
  if (hasSchedulePanel && (await Preferences.get({ key: 'widget' })).value !== value) {
    throw new Error('위젯 저장 확인 실패');
  }
}
let widgetVersion = 0;
async function widgetSnapshot() {
  const value = (await Preferences.get({ key: 'widget' })).value;
  try { return JSON.parse(value || 'null'); } catch { return null; }
}
// v 가 없는 예전 저장본의 'classes' 는 고른 값이 아니라 기본값이었다 → 자동으로 본다.
const widgetMode = snapshot => snapshot?.mode === 'exams' ? 'exams'
  : snapshot?.v === 2 && snapshot.mode === 'classes' ? 'classes' : 'auto';
export function readWidgetMode() {
  return writeWidget(async () => widgetMode(await widgetSnapshot()));
}

// Change display only, including when offline. Never extend the validity of the saved schedule.
export async function setWidgetMode(mode, valid) {
  return ['auto', 'classes', 'exams'].includes(mode) && patchWidget({ mode }, valid);
}
// 홈에서 직접 고른 보기 { exams, auto, until }. 자동 판정이 auto 인 동안, until 까지만 위젯도 따른다.
export const setWidgetPick = (pick, valid) => patchWidget({ pick }, valid);
// 방해금지 기간이 바뀌면 저장본에 다시 실어 상시 알림·실시간 현황이 바로 따르게 한다.
export const syncWidgetPause = (valid) => patchWidget({}, valid);
async function patchWidget(patch, valid) {
  if (!isNative || !valid()) return false;
  const version = widgetVersion;
  const current = () => valid() && version === widgetVersion;
  return writeWidget(async () => {
    if (!current()) return false;
    const saved = await widgetSnapshot();
    if (!current()) return false;
    const age = Date.now() - saved?.updated;
    const keep = Number.isFinite(saved?.updated) && age >= 0 && age < 14 * 86400000 &&
      Array.isArray(saved.blocks);
    const base = keep ? saved : { updated: 0, blocks: [] };
    try {
      await storeWidget(JSON.stringify({ v: 2, updated: base.updated, blocks: base.blocks,
        mode: widgetMode(saved), pick: saved?.pick, pause: getPause() ?? undefined, ...patch }));
      return current();
    } catch (error) {
      if (current()) await storeWidget(JSON.stringify({ ...base, v: 2, mode: widgetMode(saved) }));
      throw error;
    } finally {
      if (!current()) await storeWidget('');
    }
  });
}
let widgetNotice = '';
export const lastWidgetNotice = () => widgetNotice;
function reportWidget(note) {
  widgetNotice = note;
  document.dispatchEvent?.(new Event('anytime:widget-status'));
}
export async function saveWidget(blocks, valid = () => true) {
  if (!isNative) return;
  if (!blocks) {
    widgetVersion++;
    reportWidget('');
  }
  const version = widgetVersion;
  const current = () => version === widgetVersion && valid();
  return writeWidget(async () => {
    if (!blocks) return storeWidget('');
    if (!current()) return;
    try {
      const saved = await widgetSnapshot();
      const mode = widgetMode(saved);
      if (!current()) return;
      const updated = Date.now();
      await storeWidget(JSON.stringify({ v: 2, updated, blocks, mode, pick: saved?.pick, pause: getPause() ?? undefined }));
      if (current()) reportWidget(new Date(updated).toLocaleTimeString('ko-KR') +
        (blocks.length ? ' · 위젯 일정 저장을 확인했어요.' : ' · 위젯에 표시할 확정 일정이 없어요.'));
    } catch (error) {
      if (current()) reportWidget('위젯 저장을 확인하지 못했어요. 다시 시도해 주세요.');
      throw error;
    } finally { if (!current()) await storeWidget(''); }
  });
}
// 세션 종료 때만 이미 알림 센터에 표시된 이 앱의 알림까지 정리한다.
// 새 회원의 예약과 순서를 지키고, 예약 조회 실패가 표시된 알림 삭제를 막지 않게 한다.
export function clearNativeData() {
  if (!isNative) return Promise.resolve();
  alertVersion++;
  const clear = writeAlerts(async () => {
    try {
      await LocalNotifications.cancelAll();
    } catch {
      await removePending(id => id === 1 || (id >= 1000 && id < 3000));
    } finally {
      await LocalNotifications.removeAllDeliveredNotifications();
    }
  });
  return Promise.allSettled([clear, saveWidget(null)]);
}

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
      open(data?.path || '/');
    }),
    hasMessaging() && listen(FirebaseMessaging, 'notificationReceived', (e) => {
      // No notification body, token or navigation path leaves this handler.
      if (document.visibilityState !== 'visible' || localStorage.getItem('push:enabled') !== '1') return;
      const title = e.notification?.title;
      if (title === '🔔 테스트 알림' || title === '🌙 무음 테스트') {
        document.dispatchEvent(new Event('anytime:remote-test'));
      }
    }),
    listen(App, 'backButton', () => {
      // 열린 시트·모달이 있으면 그것부터 닫는다(모두 바깥을 누르면 닫힌다).
      const overlay = [...document.querySelectorAll('[class*="overlay"]')].pop();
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
