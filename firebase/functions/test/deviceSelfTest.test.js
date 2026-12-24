import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { isPushEndpoint, subscriptionId } from '../src/lib/pushEndpoint.js';
import { pushFanout } from '../src/lib/pushFanout.js';

// Exercise the callable body without initializing a Firebase project.
const script = readFileSync(new URL('../src/push.js', import.meta.url),'utf8');
const body = script.slice(script.indexOf('const TEST_KINDS')).replace('export const sendSelfTestPush =','const sendSelfTestPush =');
for (const os of ['ios','android']) {
  test(os+' anonymous subscription: only the requested device, no web fallback or duplicate',async () => {
    const endpoint = 'fcm:' + os.repeat(15);
    let target = endpoint;
    const sent = [];
    const call = runInNewContext(body + '\nsendSelfTestPush', {
      onCall: (_,f) => f, callable:()=>{}, requireActive:async r=>{ if(!r.auth) throw Error('auth'); return 'synthetic'; },
      assertUnderLimit:async()=>{},invalid:m=>{throw Error(m);},isPushEndpoint,subscriptionId,
      db:{collection:()=>({doc:id=>({ get:async()=>({exists:id===subscriptionId(endpoint),
        data:()=>({endpoint:target,p256dh:'-',auth:'-'})}) })})},
      pushFanoutUrl:{value:()=>''},pushFanoutSecret:{value:()=>''},
      pushFanout:(a,b,msg,targets,opts)=>pushFanout(a,b,msg,targets,{...opts,
        send:async()=>assert.fail('unexpected web request'),
        messaging:()=>({sendEach:async batch=>{sent.push(...batch);return {responses:[{success:true}]};}})}),
    });
    const req = {auth:true,data:{endpoint,kind:'plain'}};
    await assert.rejects(call({...req,auth:false}));
    await assert.rejects(call({auth:true,data:{endpoint:'fcm:bad',kind:'plain'}}));
    target = 'fcm:'+'x'.repeat(50);
    await assert.rejects(call(req));
    assert.equal(sent.length,0);
    target = endpoint;
    assert.equal((await call(req)).status,'OK');
    assert.equal(sent.length,1);
    assert.equal(sent[0].token,endpoint.slice(4));
    assert.equal(sent[0].notification.title,'🔔 테스트 알림');
    assert.equal(sent[0].apns.payload.aps.sound,'default');
    assert.equal(sent[0].android.priority,'high');
    assert.equal((await call({...req,data:{endpoint,kind:'quiet'}})).status,'OK');
    assert.equal(sent[1].apns.payload.aps.sound,undefined);
  });
}

for (const kind of ['comment','reply','hot']) {
  test(kind+' shares transport with web but never forwards a device token or post title to another channel',async()=>{
    const token = 'fcm:' + 's'.repeat(45);
    const web = 'https://push.services.mozilla.com/synthetic';
    const native = {endpoint:token,p256dh:'-',auth:'-'};
    const browser = {endpoint:web,p256dh:'web',auth:'test'};
    const sent = [], posted = [];
    const results = await pushFanout('https://check.invalid/', 'synthetic',
      {kind,post_id:'synthetic-42',title:'private-title',body:'private-body'},
      [native,browser,native], {sync:true,
        messaging:()=>({sendEach:async batch=>{sent.push(...batch);return {responses:[{success:true}]};}}),
        send:async (_,opts)=>{
          posted.push(...JSON.parse(opts.body).targets);
          return Response.json({results:[{endpoint:web,status:201}]});
        }});
    assert.deepEqual(posted,[browser]);
    assert.equal(sent.length,1);
    assert.equal(sent[0].data.path,'/');
    assert.ok(!JSON.stringify(sent).includes('private-'));
    assert.deepEqual(results.map(row=>row.status),[201,201,201]);
  });
}
