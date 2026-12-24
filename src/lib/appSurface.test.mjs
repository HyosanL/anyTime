import test from 'node:test';
import assert from 'node:assert/strict';
import { presentation } from '../../surfacePlugin.js';
import { startSurface } from './appSurface.js';
import { renderSurface } from './surfaceRules.js';

const sheet = JSON.stringify({schema:1,rules:[['','.tt-meta',[['font-size','1rem']]]]});
function fixture(online = true) {
  const map = new Map(), events = {}, styles = [], calls = [];
  let next = sheet, clock = 1;
  const target = {
    addEventListener(name, cb) { events[name] = cb; },
    removeEventListener(name) { delete events[name]; },
  };
  const win = {...target, navigator:{onLine:online},localStorage:{
    setItem:(k,v)=>map.set(k,v),getItem:k=>map.get(k),removeItem:k=>map.delete(k),
  }};
  const doc = {...target,createElement:()=>({}),head:{append:style=>styles.push(style)}};
  const request = async (url,options) => {
    calls.push({url,options});
    if (next instanceof Error) throw next;
    return new Response(next,{ headers:{'content-type':'application/json; charset=utf-8'} });
  };
  return { doc, win, events, styles, calls, map, next:v=>next=v, advance:x=>clock+=x,
    run:()=>startSurface({doc,win,now:()=>clock,request}) };
}
test('production presentation only includes validated rules',()=>{
  const css=renderSurface(presentation());
  for(const name of ['.tt-', '.home-', '.exam-', '.tabbar', '.board-']) assert.ok(css.includes(name),name);
  assert.doesNotMatch(css,/url\(|@import|javascript:/i);
});
test('invalid data never becomes an active stylesheet',()=>{
  for (const data of [sheet.replace('1rem','url(https://example.invalid)'),sheet.replace('1rem','1rem}body{color:red'),
    sheet.replace('.tt-meta','input[value]'), sheet.replace('1rem','u/**/rl(x)'),sheet.replace('1rem','image-set(x)'),
    sheet.replace('font-size','position'),'<html>',sheet.replace('schema":1','schema":2'),'x'.repeat(160001)]) {
    assert.throws(()=>renderSurface(data));
  }
});
test('cold start, slow resume, reconnect, offline restart and expiry',async()=>{
  const f=fixture();
  const h=f.run();
  await Promise.all([h.refresh(),f.events.visibilitychange(),f.events.online()]);
  assert.equal(f.calls.length,1);
  const {url,options}=f.calls[0];
  assert.equal(url,'https://anytime.rokafa.app/app-surface-v1.json');
  assert.equal(options.credentials,'omit');
  assert.equal(options.redirect,'error');
  assert.equal(options.referrerPolicy,'no-referrer');
  assert.match(f.styles[0].textContent,/1rem/);
  f.advance(61000);
  f.doc.hidden=true;
  await f.events.visibilitychange();
  assert.equal(f.calls.length,1);
  f.doc.hidden=false;
  f.next(sheet.replace('1rem','2rem'));
  await f.events.visibilitychange();
  assert.match(f.styles[0].textContent,/2rem/);
  for(const value of [new Error('offline'),'<html>',sheet.replace('.tt-meta','script')]) {
    f.next(value);
    assert.equal(await h.refresh(true),false);
    assert.match(f.styles[0].textContent,/2rem/);
  }
  h.stop();
  f.win.navigator.onLine=false;
  f.run().stop();
  assert.match(f.styles[1].textContent,/2rem/);
  f.advance(7*86400000);
  f.run().stop();
  assert.equal(f.styles.length,2);
  assert.equal(f.map.size,0);
});
test('airplane mode first install uses packaged UI until network comes back',async()=>{
  const f=fixture(false);
  f.run();
  assert.equal(f.calls.length,0);
  f.win.navigator.onLine=true;
  await f.events.online();
  assert.equal(f.styles.length,1);
});
