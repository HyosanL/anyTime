import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { restore, snapshot } from './scheduleReads.js';

const source = name => readFileSync(new URL(name, import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replaceAll('export ', '');
const tick = () => new Promise(resolve => setImmediate(resolve));
const user = uid => ({uid, metadata:{lastSignInTime:'initial'}});
const result = (name, fromCache = false) => ({
  metadata:{fromCache}, exists: () => true, data: () => ({name, boardOpen:true, geoValidDays:90}),
});

// Exercise actual auth and boot code with an in-memory hook dispatcher and deferred reads.
function setup() {
  const auth = {currentUser:null};
  const events = new Map(), cache = new Map(), reads = [], hooks = [], effects = [];
  let cursor, change, clears = 0;
  const dom = {
    visibilityState:'visible',
    addEventListener:(name, fn) => events.set(name, fn),
    removeEventListener:(name, fn) => { if (events.get(name) === fn) events.delete(name); },
  };
  function slot(create) {
    const i = cursor++;
    return hooks[i] ??= create();
  }
  const api = runInNewContext(source('appInfo.js') + source('../hooks/useAuth.js') + '\n;({useAuth,fetchBootInfo,BOOT_DEFAULTS})', {
    auth, db:{}, queueMicrotask, document:dom, window:dom, restore, snapshot,
    localStorage:{getItem:key=>cache.get(key), setItem:(key,value)=>cache.set(key,value), removeItem:key=>cache.delete(key)},
    onAuthStateChanged:(_,fn)=>{change=fn;return ()=>{};},
    noteCatalogVersion:()=>{}, clearLegacyBoardCopies:()=>{}, forgetReads:()=>{},
    clearScheduleSnapshots:()=>{clears++;},
    doc:(_,collection)=>collection, withDeadline:promise=>promise,
    getDoc:collection=>new Promise((resolve,reject)=>reads.push({collection,resolve,reject})),
    useState(value) {
      const state = slot(()=>({value}));
      return [state.value, next=>{state.value=next;}];
    },
    useRef:value=>slot(()=>({current:value})),
    useCallback(fn,deps) {
      const memo = slot(()=>({}));
      if (!memo.deps || deps.some((item,i)=>item!==memo.deps[i])) Object.assign(memo,{deps,fn});
      return memo.fn;
    },
    useMemo:fn=>fn(),
    useEffect(fn,deps) {
      const effect = slot(()=>({}));
      if (!effect.deps || deps.some((item,i)=>item!==effect.deps[i])) {
        effect.deps=deps;
        effects.push(()=>{effect.cleanup?.();effect.cleanup=fn();});
      }
    },
  });
  function render() {
    cursor = 0;
    const state = api.useAuth();
    effects.splice(0).forEach(fn=>fn());
    return state;
  }
  render();
  return { ...api, cache, reads, dom, render, events, clears:()=>clears,
    login(account) {auth.currentUser=account;change(account);return render();},
    finish(name, fromCache=false) {reads.splice(-2).forEach(r=>r.resolve(result(name,fromCache)));},
  };
}

test('login and foreground coalesce pending reads, skip cached authority and recover on reconnect', async () => {
  const x = setup();
  assert.equal(x.login(user('one')).loading,false);
  for(let i=0;i<10;i++) x.events.get('visibilitychange')();
  assert.equal(x.reads.length,2);
  x.finish('cache',true);
  await tick();
  assert.equal(x.cache.size,0);
  assert.equal(x.render().settings.boardOpen,null);
  x.dom.visibilityState='hidden';
  x.events.get('online')();
  assert.equal(x.reads.length,0);
  x.dom.visibilityState='visible';
  x.events.get('visibilitychange')();
  x.finish('online');
  await tick();
  assert.equal(x.render().cadet.name,'online');
  x.events.get('visibilitychange')();
  assert.equal(x.reads.length,0);
  x.events.get('online')();
  x.reads[0].reject(Object.assign(Error('denied'),{code:'permission-denied'}));
  x.reads[1].resolve(result('config'));
  await tick();
  assert.equal(x.render().geo.expired,true);
  assert.equal(x.cache.size,0);
  assert.equal(x.clears(),1);
});

test('new account owns separate boot read and old auth responses cannot overwrite it', async () => {
  const x = setup();
  x.login(user('a'));
  const first = x.fetchBootInfo();
  x.login(user('b'));
  assert.notEqual(first,x.fetchBootInfo());
  assert.equal(x.reads.length,4);
  x.finish('B');
  await tick();
  x.finish('A');
  await tick();
  assert.equal(x.render().cadet.name,'B');
  assert.equal(x.render().session.uid,'b');
  x.events.get('online')();
  x.login(null);
  x.finish('revoked');
  await tick();
  assert.equal(x.cache.size,0);
  assert.equal(x.events.has('online'),false);
});

test('manual profile update wins over stale slow startup for same login', async () => {
  const x=setup();
  const state=x.login(user('one'));
  const refresh=state.refreshCadet();
  assert.deepEqual(x.reads.map(r=>r.collection),['users','config','users']);
  x.finish('fresh');
  await refresh;
  x.reads[0].resolve(result('late'));
  await tick();
  assert.equal(x.render().cadet.name,'fresh');
});

test('reconnect during stalled login retries only once after a cached response', async () => {
  const x = setup();
  x.login(user('offline'));
  for (let i=0;i<8;i++) x.events.get('online')();
  assert.equal(x.reads.length,2);
  x.finish('stale',true);
  await tick();
  assert.equal(x.reads.length,2);
  x.finish('current');
  await tick();
  assert.equal(x.render().cadet.name,'current');
  assert.equal(x.reads.length,0);
});
