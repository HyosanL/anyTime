import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { weeklyNotifications, pausedNotifications, getPause } from './nativeSchedule.js';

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
    cancelAll: async () => pending.clear(),
    removeAllDeliveredNotifications: async () => {},
    requestPermissions: async () => ({ display: 'granted' }),
    getPending: async () => ({ notifications: [...pending.values()] }),
    schedule: async ({ notifications }) => notifications.forEach(n => pending.set(n.id, n)),
    cancel: async ({ notifications }) => notifications.forEach(n => pending.delete(n.id)),
    addListener: async () => ({ remove() {} }),
  };
  const widget = { save: async ({ value }) => state.set('bridge', value), setLive: async ({ on }) => ({ on }) };
  const preferences = {
    set: async ({ key, value }) => state.set(key === 'widget' ? 'preferences' : key, value),
    get: async ({ key }) => ({value:state.get(key === 'widget' ? 'preferences' : key) ?? null}),
    remove: async ({ key }) => state.delete(key),
  };
  const context = {
    auth, localStorage, weeklyNotifications, pausedNotifications, getPause, window: {}, navigator: {}, Response,
    document: {
      addEventListener(name, fn) { events.set(name, fn); },
      removeEventListener(name, fn) { if (events.get(name) === fn) events.delete(name); },
    },
    setTimeout: () => {}, LocalNotifications: notifications, Preferences: preferences,
    App: { addListener: notifications.addListener },
    Capacitor: { isNativePlatform: () => platform !== 'web', getPlatform: () => platform, isPluginAvailable: () => !!messaging },
    registerPlugin: name => name === 'WidgetBridge' ? widget : messaging,
    callFn: async name => { calls.push(name); return { ok: true }; },
    parseHM: () => 450, minToHM: () => '09:00', readOnce: async () => ({blocks:await blocks()}),
  };
  context.document.visibilityState = 'visible';
  context.window.addEventListener = context.document.addEventListener;
  context.window.removeEventListener = context.document.removeEventListener;
  function load(file, names) {
    const source = read(file).replace(/^import .*$/gm, '').replaceAll('export ', '').replaceAll('import.meta.env', '{}');
    Object.assign(context, runInNewContext('(() => {\n' + source + '\nreturn {' + names + '}; })()', context, { filename: file }));
  }
  load('native.js', 'isNative,readWidgetMode,setWidgetMode,lastWidgetNotice,setSchedulePanel,schedulePanelEnabled,nativeRegistration,notifyPermission,notifyNow,cancelAlerts,clearNativeData,forgetNativeToken,scheduleWeekly,saveWidget,initNativeShell');
  load('push.js', 'sendServerTestPush,bindPushSession,sessionGuard,detachPush,disablePush,enablePush,pushEnabled,syncPush,queueMirror,META_CACHE');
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
  await tick();
  await x.syncPush();
  assert.deepEqual(x.calls, ['pushSubscribe', 'pushSubscribe']);
  await x.detachPush();
  assert.equal(requests, 1);
  assert.equal(x.state.has('push:fcm'), false);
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

for (const platform of ['android', 'ios']) {
  test(platform + ' merges foreground events and keeps only the latest queued timetable', async () => {
    const slow = deferred();
    let reads = 0;
    const x = setup({ platform, blocks: async () => ++reads === 1 ? slow.promise : [{subject:'new'}] });
    x.mount();
    for (let i = 0; i < 12; i++) x.events.get('visibilitychange')();
    assert.equal(reads, 1);
    x.events.get('anytime:schedule-changed')();
    x.events.get('anytime:schedule-changed')();
    slow.resolve([{subject:'old'}]);
    await tick();
    assert.equal(reads, 2);
    assert.match(x.state.get('preferences'), /new/);
    for (let i = 0; i < 12; i++) x.events.get('visibilitychange')();
    assert.equal(reads, 2);
    x.context.cleanup();
    assert.equal(x.events.has('online'), false);
  });
}

test('failed edit keeps old widget and retries both throttled alerts on foreground reconnect', async () => {
  let offline = false, title = 'first';
  const x = setup({blocks: async () => {
    if (offline) throw Error('offline');
    return [{day:1, startMin:540, endMin:590, subject:title, room:'R'}];
  }});
  for (const key of ['push:enabled','dailybrief:on']) x.state.set(key,'1');
  x.state.set('nextclass:lead','5');
  x.mount();
  await tick();
  offline = true;
  x.events.get('anytime:schedule-changed')();
  await tick();
  assert.match(x.state.get('bridge'), /first/);
  offline = false;
  title = 'second';
  x.document.visibilityState = 'hidden';
  x.events.get('online')();
  await tick();
  assert.match(x.state.get('bridge'), /first/);
  x.document.visibilityState = 'visible';
  x.events.get('visibilitychange')();
  await tick();
  assert.match(x.state.get('bridge'), /second/);
  assert.ok(x.pending.size >= 2);
  assert.ok([...x.pending.values()].every(n => n.body.includes('second')));
});

for (const platform of ['android', 'ios']) {
  test(platform + ' session exit clears delivered alerts independently of pending lookup failure', async () => {
    const x = setup({platform});
    const gate = deferred();
    let removed = 0;
    x.notifications.cancelAll = async () => { throw Error('cancel error'); };
    x.notifications.getPending = async () => { throw Error('read error'); };
    x.notifications.removeAllDeliveredNotifications = async () => { removed++; await gate.promise; };
    await x.saveWidget([{subject:'previous'}]);
    const done = x.clearNativeData();
    await tick();
    assert.equal(removed, 1);
    assert.equal(x.state.get('preferences'), '');
    const next = x.notifyNow('new','next');
    await tick();
    assert.equal(x.pending.size,0);
    gate.resolve();
    await Promise.all([done,next]);
    assert.equal(x.pending.get(1).body,'next');
  });
}

test('offline registration retries once on reconnect without prompting or re-registering healthy devices', async () => {
  let tokens = 0, prompts = 0, attempts = 0;
  const x = setup({messaging:{
    requestPermissions: async () => { prompts++; return {receive:'granted'}; },
    getToken: async () => { tokens++; return {token:'example'}; },
  }});
  x.context.callFn = async () => ({ok: ++attempts > 1});
  x.state.set('push:enabled','1');
  x.mount();
  await tick();
  assert.equal(attempts,1);
  x.document.visibilityState='hidden';
  x.events.get('online')();
  await tick();
  assert.equal(attempts,1);
  x.document.visibilityState='visible';
  x.events.get('visibilitychange')();
  await tick();
  x.events.get('online')();
  await tick();
  assert.equal(prompts,0);
  assert.equal(tokens,2);
  assert.equal(attempts,2);
});

test('delayed reconnect cannot re-register a signed-out device or request permission', async () => {
  const pending = deferred();
  let tokens = 0, prompts = 0;
  const x = setup({ platform:'android', messaging:{
    requestPermissions: async () => { prompts++; return {receive:'granted'}; },
    getToken: async () => { tokens++; return pending.promise; },
    deleteToken: async () => {},
  }});
  x.state.set('push:enabled','1');
  x.mount();
  await tick();
  x.events.get('online')();
  await x.detachPush();
  pending.resolve({token:'example'});
  await tick();
  assert.equal(tokens,1);
  assert.equal(prompts,0);
  assert.equal(x.state.has('push:fcm'),false);
  assert.equal(x.calls.includes('pushSubscribe'),false);
});

test('Android schedule panel is local, opt-in and independent of remote and exact alarms', async () => {
  const x = setup({platform:'android'});
  const valid = x.sessionGuard();
  let prompts = 0;
  assert.equal(await x.schedulePanelEnabled(),false);
  x.notifications.requestPermissions = async () => { prompts++; return {display:'denied'}; };
  assert.equal(await x.setSchedulePanel(true,valid),false);
  assert.equal(await x.schedulePanelEnabled(),false);
  x.notifications.requestPermissions = async () => { prompts++; return {display:'granted'}; };
  assert.equal(await x.setSchedulePanel(true,valid),true);
  assert.equal(await x.schedulePanelEnabled(),true);
  assert.equal(x.pushEnabled(),false);
  assert.deepEqual(x.calls,[]);
  await x.setSchedulePanel(false,valid);
  assert.equal(prompts,2);
  assert.equal(await x.schedulePanelEnabled(),false);
  await x.setSchedulePanel(true,valid);
  await x.detachPush();
  assert.equal(await x.schedulePanelEnabled(),false);
  assert.equal(x.state.get('preferences'),'');
});

test('late panel permission is ignored after an account change; iOS asks no notification permission', async () => {
  const x = setup({platform:'android'});
  const gate = deferred();
  x.notifications.requestPermissions = () => gate.promise;
  const work = x.setSchedulePanel(true,x.sessionGuard());
  x.switchUser();
  gate.resolve({display:'granted'});
  assert.equal(await work,false);
  assert.equal(await x.schedulePanelEnabled(),false);
  const ios = setup();
  ios.notifications.requestPermissions = () => assert.fail('unnecessary permission');
  assert.equal(await ios.setSchedulePanel(true,ios.sessionGuard()),true);
  assert.equal(await ios.schedulePanelEnabled(),true);
  ios.widget.setLive = async () => ({on:false});   // 실시간 현황을 꺼 둔 기기
  await ios.setSchedulePanel(false,ios.sessionGuard());
  assert.equal(await ios.setSchedulePanel(true,ios.sessionGuard()),false);
  assert.equal(await ios.schedulePanelEnabled(),false);
});

for (const platform of ['android','ios']) {
  test(platform + ' widget verifies storage, flags failures and clears diagnostic on logout', async () => {
    const x = setup({ platform });
    await x.saveWidget([{ subject:'synthetic' }]);
    assert.match(x.lastWidgetNotice(), /저장을 확인/);
    assert.ok(!x.lastWidgetNotice().includes('synthetic'));
    if (platform === 'android') x.preferences.get = async () => ({ value: 'stale' });
    else x.widget.save = async () => { throw Error('unavailable'); };
    await assert.rejects(x.saveWidget([]));
    assert.match(x.lastWidgetNotice(), /확인하지 못/);
    await x.clearNativeData();
    assert.equal(x.lastWidgetNotice(),'');
  });
  test(platform + ' remote test requires this device registration; offline local test stays local', async () => {
    const x = setup({ platform, messaging:{ getToken:async () => ({token:'synthetic-'+platform}) } });
    x.state.set('push:enabled','1');
    x.navigator.onLine = false;
    assert.equal((await x.sendServerTestPush('plain')).status, 'NETWORK');
    assert.equal((await x.sendServerTestPush('next_class')).status, 'OK');
    assert.equal(x.pending.size,1);
    assert.equal(x.calls.length,0);
    x.navigator.onLine = true;
    x.context.callFn = async () => ({ok:false});
    assert.equal((await x.sendServerTestPush('plain')).status, 'REGISTRATION');
    x.context.callFn = async (name, payload) => {
      assert.equal(payload.endpoint, 'fcm:synthetic-'+platform);
      x.calls.push(name);
      return {ok:true,data:{ status:'OK' }};
    };
    assert.equal((await x.sendServerTestPush('plain')).status,'OK');
    assert.deepEqual(x.calls,['pushSubscribe','sendSelfTestPush']);
  });
}
test('sign out during registration prevents a late remote test', async () => {
  const gate = deferred();
  const x = setup({messaging:{getToken:async () => gate.promise}});
  x.state.set('push:enabled','1');
  const test = x.sendServerTestPush('plain');
  await tick();
  x.switchUser();
  gate.resolve({ token:'old' });
  assert.equal((await test).status,'NO_SUB');
  assert.ok(!x.calls.includes('sendSelfTestPush'));
});

for (const platform of ['ios','android']) {
  test(platform+' widget mode works offline, preserves age, survives sync and resets on logout',async()=>{
    const x=setup({ platform });
    const stored=()=>JSON.parse(x.state.get(platform==='ios'?'bridge':'preferences'));
    assert.equal(await x.readWidgetMode(),'auto');
    const valid=x.sessionGuard();
    const blocks=[{day:1,subject:'a'},{day:1,date:'2026-12-21',subject:'b'}];
    await x.saveWidget(blocks);
    const saved=stored();
    x.navigator.onLine=false;
    assert.ok(await x.setWidgetMode('exams',valid));
    assert.deepEqual(stored(),{...saved,mode:'exams'});
    assert.equal(await x.readWidgetMode(),'exams');
    await x.saveWidget(blocks);
    assert.equal(stored().mode,'exams');
    assert.ok(await x.setWidgetMode('classes',valid));
    assert.equal(stored().mode,'classes');
    assert.equal(x.calls.length,0);
    x.state.set('preferences',JSON.stringify({...saved,updated:1}));
    assert.ok(await x.setWidgetMode('exams',valid));
    assert.deepEqual(stored().blocks,[]);
    x.switchUser();
    assert.equal(await x.setWidgetMode('exams',valid),false);
    assert.equal(await x.readWidgetMode(),'auto');
  });
}
test('logout during widget mode switch removes shared content and selection',async()=>{
  const x=setup(), gate=deferred();
  await x.saveWidget([{subject:'old'}]);
  const save=x.widget.save;
  x.widget.save=async row=>{if(row.value.includes('exams'))await gate.promise;await save(row);};
  const set=x.setWidgetMode('exams',x.sessionGuard());
  await tick();
  x.switchUser();
  gate.resolve();
  assert.equal(await set,false);
  assert.equal(await x.readWidgetMode(),'auto');
  assert.equal(x.state.get('bridge'),'');
});

for (const platform of ['android','ios']) {
  test(platform+' token rotation replaces the old device and ignores duplicate or stale events',async()=>{
    let receive,token='initial';
    const x=setup({platform,messaging:{
      addListener:(type,cb)=>{if(type==='tokenReceived')receive=cb;return {remove(){}};},
      getToken:async()=>({token}),deleteToken:async()=>{},
    }});
    x.state.set('push:enabled','1');
    await x.syncPush();
    const events=[];
    x.context.callFn=async (name,data)=>{events.push([name,data.endpoint]);return {ok:true};};
    token='second';
    receive({token});
    receive({token});
    await tick();
    receive({token});
    await tick();
    assert.deepEqual(events,[['pushSubscribe','fcm:second'],['pushUnsubscribe','fcm:initial'],
      ['adminPushUnsubscribe','fcm:initial']]);
    const old=receive;
    x.switchUser();
    await tick();
    old({token:'obsolete'});
    await tick();
    assert.equal(events.filter(([fn])=>fn==='pushSubscribe').length,1);
  });
}
test('remote test double tap sends once, expired device token cannot be reused',async()=>{
  let deleted=0;
  const x=setup({messaging:{getToken:async()=>({token:'synthetic'}),deleteToken:async()=>{deleted++;}}});
  x.state.set('push:enabled','1');
  await x.syncPush();
  x.context.callFn=async name=>{x.calls.push(name);return {ok:true,data:{status:'GONE'}};};
  const result=await Promise.all([x.sendServerTestPush('plain'),x.sendServerTestPush('plain')]);
  assert.deepEqual(x.calls,['pushSubscribe','sendSelfTestPush']);
  assert.ok(result.every(r=>r.status==='GONE'));
  assert.equal(x.state.has('push:fcm'),false);
  assert.equal(deleted,1);
});
