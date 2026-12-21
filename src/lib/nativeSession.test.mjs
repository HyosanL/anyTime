import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { weeklyNotifications } from './nativeSchedule.js';

// Execute the actual module bodies with only in-memory Capacitor, Firebase and DOM doubles.
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function setup({ platform = 'ios', messaging, blocks = async () => [] } = {}) {
  const state = new Map();
  const pending = new Map();
  const events = new Map();
  const calls = [];
  const auth = { currentUser: { uid: 'sample-a', metadata: { lastSignInTime: 'one' } } };
  const localStorage = {
    getItem: key => state.get(key) ?? null,
    setItem: (key, value) => state.set(key, value),
    removeItem: key => state.delete(key),
  };
  const notifications = {
    requestPermissions: async () => ({ display: 'granted' }),
    getPending: async () => ({ notifications: [...pending.values()] }),
    schedule: async ({ notifications }) => notifications.forEach(n => pending.set(n.id, n)),
    cancel: async ({ notifications }) => notifications.forEach(n => pending.delete(n.id)),
    addListener: async () => ({ remove() {} }),
  };
  const widget = { save: async ({ value }) => state.set('bridge', value) };
  const preferences = { set: async ({ value }) => state.set('preferences', value) };
  const context = {
    auth, localStorage, weeklyNotifications, window: {}, navigator: {}, Response,
    document: {
      addEventListener(name, fn) { events.set(name, fn); },
      removeEventListener(name, fn) { if (events.get(name) === fn) events.delete(name); },
    },
    setTimeout: () => {}, LocalNotifications: notifications, Preferences: preferences,
    App: { addListener: notifications.addListener },
    Capacitor: { isNativePlatform: () => platform !== 'web', getPlatform: () => platform, isPluginAvailable: () => !!messaging },
    registerPlugin: name => name === 'WidgetBridge' ? widget : messaging,
    callFn: async name => { calls.push(name); return { ok: true }; },
    parseHM: () => 450, minToHM: () => '09:00', readOnce: () => blocks(),
  };
  function load(file, names) {
    const source = read(file).replace(/^import .*$/gm, '').replaceAll('export ', '').replaceAll('import.meta.env', '{}');
    Object.assign(context, runInNewContext('(() => {\n' + source + '\nreturn {' + names + '}; })()', context, { filename: file }));
  }
  load('native.js', 'isNative,nativeRegistration,notifyPermission,notifyNow,cancelAlerts,clearNativeData,forgetNativeToken,scheduleWeekly,saveWidget,initNativeShell');
  load('push.js', 'bindPushSession,sessionGuard,detachPush,disablePush,enablePush,pushEnabled,syncPush,watchPost,queueMirror,META_CACHE');
  load('nextClass.js', 'syncNextClassAlerts,alertBlocks');
  load('dailyBrief.js', 'syncDailyBrief');
  const effect = read('../App.jsx').split('function PushSync() {')[1].split('  return null;')[0];
  const mount = () => runInNewContext('(() => {' + effect + '\n})()', {
    ...context, useAuthContext: () => ({ session: auth.currentUser }), useEffect: fn => { context.cleanup = fn(); },
  });
  context.bindPushSession(auth.currentUser);
  const switchUser = () => {
    auth.currentUser = { uid: 'sample-b', metadata: { lastSignInTime: 'two' } };
    context.bindPushSession(auth.currentUser);
  };
  return { ...context, state, pending, events, calls, widget, preferences, notifications, mount, switchUser, context };
}

test('late timetable read cannot repopulate the widget after logout starts', async () => {
  const gate = deferred();
  const x = setup({ blocks: () => gate.promise });
  x.mount();
  await x.detachPush(); // Firebase signOut has not returned yet.
  gate.resolve([{ subject: 'previous' }]);
  await tick();
  assert.equal(x.state.get('bridge'), '');
  assert.equal(x.state.get('preferences'), '');
});

test('in-flight widget writes finish before cleanup and the next account write', async () => {
  const x = setup();
  const gate = deferred();
  x.widget.save = async ({ value }) => { if (value.includes('old')) await gate.promise; x.state.set('bridge', value); };
  const old = x.saveWidget(['old'], x.sessionGuard());
  await tick();
  x.switchUser();
  const fresh = x.saveWidget(['new'], x.sessionGuard());
  gate.resolve();
  await Promise.all([old, fresh]);
  for (const key of ['bridge', 'preferences']) assert.deepEqual(JSON.parse(x.state.get(key)).blocks, ['new']);
});

for (const [sync, key] of [['syncNextClassAlerts', 'nextclass'], ['syncDailyBrief', 'dailybrief']]) {
  test(sync + ' removes late reservations and does not restore throttling', async () => {
    const x = setup({ blocks: async () => [{ day: 1, startMin: 540, subject: 'sample' }] });
    x.state.set('push:enabled', '1');
    x.state.set('nextclass:lead', '5');
    x.state.set('dailybrief:on', '1');
    const gate = deferred();
    const original = x.notifications.schedule;
    let started = false;
    x.notifications.schedule = async data => { started = true; await gate.promise; await original(data); };
    const work = x[sync]();
    await tick();
    assert.ok(started);
    x.switchUser();
    gate.resolve();
    await work;
    await tick();
    assert.equal(x.pending.size, 0);
    assert.equal(x.state.has(key + ':ranAt'), false);
  });
}

test('late permission and token results cannot re-enable alerts after logout', async () => {
  const permission = deferred();
  const x = setup();
  x.notifications.requestPermissions = () => permission.promise;
  const result = x.enablePush();
  await x.detachPush();
  permission.resolve({ display: 'granted' });
  assert.equal(await result, 'ERROR');
  assert.equal(x.pushEnabled(), false);
  const gate = deferred();
  const y = setup({ messaging: { requestPermissions: async () => ({}), getToken: () => gate.promise, deleteToken: async () => {} } });
  assert.equal(await y.enablePush(), 'ON');
  await tick();
  y.switchUser();
  gate.resolve({ token: 'synthetic' });
  await tick();
  assert.equal(y.state.has('push:fcm'), false);
  assert.deepEqual(y.calls, []);
});

test('no messaging config, VAPID or exact alarm plugin required for local alerts', async () => {
  for (const messaging of [undefined, { addListener() { throw Error('unconfigured'); }, getToken: async () => { throw Error('missing'); } }]) {
    const x = setup({ platform: 'android', messaging });
    const cleanup = x.initNativeShell(() => {});
    assert.equal(await x.enablePush(), 'ON');
    await x.syncPush();
    await x.scheduleWeekly(1000, [{ mow: 540, title: 'sample' }]);
    assert.equal(x.pending.size, 1);
    assert.deepEqual(x.calls, []);
    cleanup();
  }
  assert.equal(await setup({ platform: 'web' }).enablePush(), 'UNSUPPORTED');
});

test('configured native registration works without VAPID and logout never requests permission again', async () => {
  let requests = 0;
  const x = setup({ messaging: {
    requestPermissions: async () => { requests++; return { receive: 'granted' }; },
    getToken: async () => ({ token: 'synthetic' }), deleteToken: async () => {},
  } });
  await x.enablePush();
  await x.watchPost('example');
  await x.syncPush();
  assert.deepEqual(x.calls, ['pushSubscribe', 'pushWatch', 'pushSubscribe']);
  await x.detachPush();
  assert.equal(requests, 1);
  assert.equal(x.state.has('push:watched'), false);
  assert.equal(x.state.has('push:fcm'), false);
});

test('delayed watch confirmation cannot restore a previous account watch list', async () => {
  const x = setup({ messaging: {
    requestPermissions: async () => ({}), getToken: async () => ({ token: 'sample' }), deleteToken: async () => {},
  } });
  const gate = deferred();
  const started = deferred();
  x.context.callFn = async name => {
    if (name === 'pushWatch') { started.resolve(); await gate.promise; }
    return { ok: true };
  };
  await x.enablePush();
  const watch = x.watchPost('synthetic');
  await started.promise;
  x.switchUser();
  gate.resolve();
  await watch;
  assert.equal(x.state.has('push:watched'), false);
});

test('web cache writes finish before logout cleanup; missing VAPID preserves an existing subscription', async () => {
  const x = setup({ platform: 'web', blocks: async () => [{ day: 1, startMin: 540, subject: 'sample' }] });
  const gate = deferred();
  const started = deferred();
  const entries = new Set();
  x.context.window.PushManager = {};
  x.context.window.Notification = x.context.Notification = { permission: 'granted' };
  x.context.window.caches = x.context.caches = { open: async () => ({
    async put(key) {
      if (key === '/next-class-schedule') { started.resolve(); await gate.promise; }
      entries.add(key);
    },
    async delete(key) { entries.delete(key); },
  }) };
  const sub = { endpoint: 'mock', toJSON: () => ({ endpoint: 'mock', keys: {} }), unsubscribe: async () => {} };
  const reg = { pushManager: { getSubscription: async () => sub } };
  x.context.navigator.serviceWorker = { ready: reg, getRegistration: async () => reg };
  x.state.set('push:enabled', '1');
  x.state.set('nextclass:lead', '5');
  await x.syncPush();
  assert.deepEqual(x.calls, ['pushSubscribe']);
  const sync = x.syncNextClassAlerts();
  await started.promise;
  const logout = x.detachPush();
  gate.resolve();
  await Promise.all([sync, logout]);
  assert.equal(entries.has('/next-class-schedule'), false);
  assert.equal(x.calls.includes('setNextClassAlerts'), false);
  assert.equal(x.state.has('nextclass:ranAt'), false);
});

test('a timetable change bypasses the resume throttle and updates widget and both schedules', async () => {
  let rows = [{ day:1, startMin:540, endMin:590, subject:'before', room:'R' }];
  const x = setup({ blocks: async () => rows });
  x.state.set('push:enabled','1');
  x.state.set('nextclass:lead','5');
  x.state.set('dailybrief:on','1');
  x.mount();
  await tick();
  assert.ok(x.pending.size >= 2);
  assert.ok(x.state.get('bridge').includes('before'));
  rows = [{ ...rows[0], subject:'after', startMin:600 }];
  x.events.get('anytime:schedule-changed')();
  await tick();
  assert.ok(x.state.get('bridge').includes('after'));
  assert.ok([...x.pending.values()].every(row => row.body.includes('after')));
  rows = [];
  x.events.get('anytime:schedule-changed')();
  await tick();
  assert.equal(x.pending.size, 0);
  assert.deepEqual(JSON.parse(x.state.get('bridge')).blocks, []);
});

test('Android back closes the timetable list before navigating away', () => {
  const x = setup({ platform:'android' });
  let back, closed = 0;
  x.App.addListener = (name, fn) => { if (name === 'backButton') back = fn; };
  x.document.querySelectorAll = () => [];
  x.document.querySelector = selector => selector.includes('tt-multi') ? { click: () => closed++ } : null;
  x.initNativeShell(() => {});
  back();
  assert.equal(closed, 1);
});
