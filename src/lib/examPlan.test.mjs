import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { applyExamEdits, koreaDate, examPlans, examPeriod, widgetExams, linkStore } from './examPlan.js';
import { readOnce, snapshot, restore } from './scheduleReads.js';

const semester = {year:2026,term:2};
const today = '2026-12-21';
const sheet = {grade:1,columns:['A'],cells:[
  {day:1,from:1,to:2,c0:0,c1:0,text:'입문(가상-101)',date:today},
  {day:3,from:2,to:2,c0:0,c1:0,text:'직접',date:'2026-12-30'},
  {day:4,from:3,to:3,c0:0,c1:0,text:'시간누락',date:'2026-12-31'},
]};
const exam = {...semester,published:true,kind:'final',weekOf:today,sheets:[sheet]};
const study = {exams:[exam]};
const mine = ['입문','연결','시간누락'].map((courseName,id)=>({courseName,id}));
const courses = {mine,periods:[{no:1,startTime:'08:00',endTime:'08:50'},{no:2,startTime:'09:00',endTime:'09:50'}]};
const links = {'2026-2-final':{'연결':'3:2:직접'}};
const rows = data => widgetExams(data,semester,courses,links,today);

test('KST date boundary, best grade sheet and manual course mapping share one plan',()=>{
  assert.equal(koreaDate(Date.parse('2026-12-20T14:59:59Z')),'2026-12-20');
  assert.equal(koreaDate(Date.parse('2026-12-20T15:00:00Z')),today);
  assert.equal(examPlans(study,semester,mine,links,today)[0].grade,1);
  assert.deepEqual(rows(study),[
    {date:today,day:1,startMin:480,endMin:590,subject:'입문',room:''},
    {date:'2026-12-30',day:3,startMin:540,endMin:590,subject:'연결',room:''},
  ]);
});

test('unpublished, wrong term, past and invalid exam rows stay out of widgets',()=>{
  for (const delta of [{published:false},{year:2025},{term:1},{sheets:[]}]) {
    assert.deepEqual(rows({...study,exams:[{...exam,...delta}]}),[]);
  }
  for (const date of ['2026-12-01','2026-12-32','2027-03-01']) {
    assert.deepEqual(rows({...study,exams:[{...exam,sheets:[{...sheet,cells:[{...sheet.cells[0],date}]}]}]}),[]);
  }
  assert.notEqual(linkStore({uid:'A'}),linkStore({uid:'B'}));
  assert.notEqual(linkStore({uid:'A',metadata:{lastSignInTime:'1'}}),linkStore({uid:'A',metadata:{lastSignInTime:'2'}}));
});

const source = file => readFileSync(new URL(file,import.meta.url),'utf8').replace(/^import .*$/gm,'').replaceAll('export ','');
test('simultaneous native exams and weekly alerts share one read but dated exams never repeat',async()=>{
  const auth={currentUser:{uid:'A'}};
  let reads=0;
  const alertBlocks=runInNewContext(source('nextClass.js').match(/function alertBlocks[^]*?\n}/)[0]+'\nalertBlocks',{
    auth,readOnce,getCatalog:async()=>{reads++;return {};},currentSemester:()=>semester,
    listTimetables:async()=>[{...semester,id:'demo',isPrimary:true}],listEntries:async()=>[],listCustomClasses:async()=>[],
    buildMyTimetable:()=>courses,computeBlocks:()=>[{day:2}],memberStudy:async()=>study,readExamLinks:()=>links,
    widgetExams:(...args)=>widgetExams(...args,today),paint:blocks=>blocks,
  });
  const [regular,widget]=await Promise.all([alertBlocks(),alertBlocks(true)]);
  assert.equal(reads,1);
  assert.deepEqual(regular,[{day:2}]);
  assert.deepEqual(widget,[...regular,...rows(study)]);
});

test('widget blocks carry the same theme colour per course as the app grid',()=>{
  const paint=runInNewContext(source('nextClass.js').match(/function paint[^]*?\n}/)[0]+'\npaint',{
    getPaletteKey:()=>'k',paletteByKey:()=>({colors:['#111111','#222222'],fg:'#eeeeee'}),
    buildClassBlocks:({mine,colors})=>mine.map((s,i)=>({title:s.courseName,color:colors[i]})),
  });
  const out=paint([{subject:'b'},{subject:'a'},{subject:'other'}],{mine:[{courseName:'a'},{courseName:'b'}]},[]);
  assert.deepEqual(out.map(x=>x.color),['#222222','#111111','#111111']);
  assert.ok(out.every(x=>x.fg==='#eeeeee'));
});

test('member study queries coalesce, and private or revoked schedules cannot enter a member cache',async()=>{
  let reads=0, denied=false;
  const state=new Map();
  const auth={currentUser:{uid:'test',metadata:{lastSignInTime:'login'}}};
  const api=runInNewContext(source('studyStore.js')+'\n;({memberStudy,readStudyCache,listExams})',{
    auth,db:{},where:()=>true,collection:(_,name)=>name,query:ref=>ref,doc:()=>true,
    snapshot,restore,withDeadline:p=>p,getDoc:async()=>({exists:()=>false}),
    getDocs:async name=>{
      reads++;
      if(denied)throw Object.assign(Error('permission denied'),{code:'permission-denied'});
      return {docs:name==='examSchedules'?[{data:()=>exam}]:[]};
    },
    localStorage:{setItem:(k,v)=>state.set(k,v),getItem:k=>state.get(k)??null,removeItem:k=>state.delete(k)},
  });
  await Promise.all([api.memberStudy(auth.currentUser),api.memberStudy(auth.currentUser)]);
  assert.equal(reads,1);
  assert.equal(api.readStudyCache('test').exams.length,1);
  auth.currentUser={uid:'other',metadata:{lastSignInTime:'second'}};
  assert.equal(api.readStudyCache('other').exams.length,0);
  await api.listExams(true);
  assert.equal(api.readStudyCache('other').exams.length,0);
  await api.listExams();
  denied=true;
  await assert.rejects(api.listExams());
  assert.equal(api.readStudyCache('other').exams.length,0);
});

test('week includes earlier exams until Sunday, excludes previous week on Monday',()=>{
  for (const date of ['2026-12-23','2026-12-27']) {
    assert.equal(widgetExams(study,semester,courses,links,date)[0].date, today);
  }
  assert.ok(!widgetExams(study,semester,courses,links,'2026-12-28').some(e=>e.date===today));
});

test('date switch matches the widget rule', () => {
  const at = (day, time = '09:00') => Date.parse(`2026-12-${day}T${time}:00+09:00`);
  const cls = day => ({ day, startMin: 540, endMin: 600 });
  const exam = date => ({ date, startMin: 540, endMin: 600 });
  const week = [cls(1), { day: 2, startMin: 480, endMin: 540 }, exam('2026-12-23')];
  assert.equal(examPeriod(week, at(21)), false);
  assert.equal(examPeriod(week, at(22, '08:59')), false);
  assert.equal(examPeriod(week, at(22)), true);
  assert.equal(examPeriod(week, at(26)), false);
  assert.equal(examPeriod([cls(4), exam('2026-12-23'), exam('2026-12-25')], at(24)), true);
});

test('직접 고친 시험은 그 과목의 시험을 대신하고, 빈 목록은 삭제, 새 이름은 추가다', () => {
  const matched = [{ id:'1', courseName:'가', times:[{ date:'2026-12-14' }] }, { id:'2', courseName:'나', times:[{ date:'2026-12-15' }] }];
  const out = applyExamEdits(matched, { 가:[], 나:[{ date:'2026-12-16', from:3, to:4, room:'201' }], 다:[{ date:'2026-12-18', from:1, to:1, room:'' }] });
  assert.deepEqual(out.map(c => [c.id, c.courseName, c.times[0].date, c.times[0].dayOfWeek, c.times[0].startPeriod]),
    [['2', '나', '2026-12-16', 3, 3], ['edit:다', '다', '2026-12-18', 5, 1]]);
});
