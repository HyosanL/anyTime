import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { recordCheck, lastCheck, formatCheck, invalidateCheck } from './scheduleCheck.js';
import { readOnce, snapshot, restore } from './scheduleReads.js';
import { layoutTimetable, buildClassBlocks, pad2 } from './timetableLayout.js';

const source = file => readFileSync(new URL(file, import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replaceAll('export ', '');
const slot = (title, startMin, endMin, day = 1) => ({ id: title, title, day, startMin, endMin });
const rows = (...classBlocks) => layoutTimetable({ classBlocks }).cells;

test('same-hour boundary is not an intersection and entries never reference their container', () => {
  const a = slot('A', 540, 570), b = slot('B', 570, 600);
  const cell = rows(b, a)['1-9'];
  assert.deepEqual(cell.entries.map(x => x.title), ['A', 'B']);
  assert.equal(cell.hasOverlap, false);
  assert.equal(cell.span, 1);
  assert.equal(cell.skip, false);
  assert.ok(cell.entries.every(x => !('entries' in x)));
  JSON.stringify(cell);
  assert.equal(rows(a, { ...b, startMin: 569 })['1-9'].hasOverlap, true);
  assert.equal(rows(slot('A', 540, 600), slot('B', 570, 630))['1-10'].hasOverlap, false);
});

test('a nested class splits the spanning block; common blocks only fill unused hours', () => {
  const { cells, days } = layoutTimetable({
    classBlocks: [slot('A', 480, 780), slot('B', 600, 660), slot('C', 605, 655), slot('Sunday', 600, 660, 7)],
    commonBlocks: [{ day: 1, startMin: 420, endMin: 840, label: 'free' }],
  });
  assert.equal(days.at(-1), 7);
  assert.deepEqual([7,8,9,10,11,12,13].map(h => cells['1-' + h].span), [1,2,0,1,2,0,1]);
  assert.equal(cells['1-10'].entries.length, 3);
  assert.equal(cells['1-10'].hasOverlap, true);
  assert.equal(cells['1-13'].entries[0].block, true);
  assert.equal(cells['7-10'].hasOverlap, false);
  assert.deepEqual(layoutTimetable({}), { empty: true });
});

test('same-hour regular and custom classes keep memo, room and deletion identity', () => {
  const blocks = buildClassBlocks({
    mine: [{ courseName:'A', courseCode:'X', year:2026, term:1, sectionNo:2,
      times:[{dayOfWeek:1,startPeriod:1,endPeriod:1,room:'R'}] }],
    periods:[{no:1,startTime:'09:00',endTime:'09:30'}],
    customClasses:[slot('B', 570, 600)], colors:['red','blue'], fg:'black',
  });
  const { entries } = rows(...blocks)['1-9'];
  assert.equal(entries[0].memoTo, '/memo/X/2026/1/2');
  assert.equal(entries[0].meta, 'R');
  assert.equal(entries[1].id, 'B');
  assert.equal(entries[1].custom, true);
});

test('canvas gives each of three simultaneous classes its own text and vertical space', () => {
  const drawn = [];
  const ctx = new Proxy({ measureText: text => ({width: text.length * 9}),
    fillText: (text, x, y) => drawn.push({text,x,y}) }, { get: (o,k) => o[k] ?? (() => {}) });
  const render = runInNewContext(source('timetableImage.js') + '\nrenderTimetableGrid', {
    document:{createElement: () => ({getContext: () => ctx})},
    getPaletteKey: () => '', paletteByKey: () => ({colors:['red','blue'],fg:'black'}),
    dayLabel: String, overlayTint: () => '', contrastText: () => ({}),
    layoutTimetable, buildClassBlocks, pad2,
  });
  render({ customClasses:['A','B','C'].map(t => slot(t,540,600)), textScale:1.4 });
  const titles = drawn.filter(o => /^[ABC]$/.test(o.text));
  assert.deepEqual(titles.map(o => o.text), ['A','B','C']);
  assert.ok(titles[1].y - titles[0].y >= 80 && titles[2].y - titles[1].y >= 80);
});

test('server time matches only one user, login, semester and schedule; local reads never advance it', t => {
  const data = new Map();
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {configurable:true, value:{
    getItem:k => data.get(k) ?? null, setItem:(k,v) => data.set(k,v), removeItem:k => data.delete(k),
  }});
  t.after(() => desc ? Object.defineProperty(globalThis, 'localStorage', desc) : delete globalThis.localStorage);
  const user = {uid:'demo',metadata:{lastSignInTime:'one'}};
  const table = {id:'A',year:2026,term:2};
  const time = Date.UTC(2026, 9, 12, 0, 17);
  assert.equal(formatCheck(lastCheck(user, table)), '최근 확인 시각 없음');
  recordCheck(user, table, time);
  assert.match(formatCheck(lastCheck(user, table, time + 12)), /09:17/);
  assert.equal(lastCheck(user, table, time + 99), time);
  for (const other of [null, {...user, uid:'other'}, {...user, metadata:{lastSignInTime:'two'}}])
    assert.equal(lastCheck(other,table,time), null);
  for (const other of [{id:'B'},{year:2027},{term:1}])
    assert.equal(lastCheck(user,{...table,...other},time), null);
  for (const now of [time-1,time+86400000]) assert.equal(lastCheck(user,table,now),null);
  invalidateCheck('A');
  assert.equal(lastCheck(user,table,time),null);
});

test('parallel strict and offline readers share one request without reporting a cached result as fresh', async () => {
  const user = {uid:'demo',metadata:{lastSignInTime:'one'}};
  let calls = 0;
  const custom = runInNewContext(source('customClass.js') + '\nlistCustomClasses', {
    readOnce,snapshot,restore,auth:{currentUser:user},db:{},collection:()=>1,query:()=>1,orderBy:()=>1,
    localStorage:{getItem:() => JSON.stringify(snapshot(user,[slot('cached',540,600)]))},
    getDocs:async () => { calls++; throw new Error('offline'); },
  });
  const results = await Promise.allSettled([custom('demo','A'),custom('demo','A',{serverOnly:true})]);
  assert.equal(calls,1);
  assert.equal(results[0].value[0].title,'cached');
  assert.equal(results[1].status,'rejected');
});

test('logout removes the check, selection and cached classes without removing drafts', async () => {
  const localStorage = {
    'anytime:checked:tt:one': 'saved', 'anytime:customClassCache:tt:one':'sample',
    'anytime:selectedTimetable':'one', 'anytime:selectedTimetableAt':'time', draft:'keep',
    removeItem(key) { delete this[key]; },
  };
  const removed = [];
  const clear = runInNewContext('(' + source('cache.js').match(/async function clearScheduleSnapshots[^]*?\n}/)[0] + ')', {
    localStorage, IDBKeyRange:{bound:()=>null}, STORE:'test',
    getDB:async () => ({transaction:()=>({store:{getAllKeys:async()=>['tt-entries:one'],delete:key=>removed.push(key)}})}),
  });
  await clear();
  assert.deepEqual(Object.keys(localStorage),['draft','removeItem']);
  assert.deepEqual(removed,['timetables','tt-entries:one']);
});

test('only current, successful timetable mutations trigger a coalesced refresh', async () => {
  const auth = {currentUser:{uid:'test',metadata:{lastSignInTime:'first'}}};
  let callback, sent = 0, cleared = 0;
  const change = runInNewContext(source('scheduleReads.js') + '\nscheduleChanged', {
    setTimeout:fn => { callback = fn; return 1; }, clearTimeout:id => { if (id) cleared++; },
    document:{dispatchEvent:() => sent++}, Event,
  });
  const add = runInNewContext(source('customClass.js') + '\naddCustomClass', {
    auth, scheduleChanged:change, invalidateCheck:()=>{}, callFn:async (_,data)=>({ok:data.title !== 'fail',data:{id:'a'}}),
  });
  await assert.rejects(add('one',slot('fail',540,600)));
  assert.equal(callback,undefined);
  await add('one',slot('A',540,600));
  await add('one',slot('B',600,660));
  assert.equal(cleared,1);
  callback();
  assert.equal(sent,1);
  await add('one',slot('C',660,720));
  auth.currentUser = null;
  callback();
  assert.equal(sent,1);
});
