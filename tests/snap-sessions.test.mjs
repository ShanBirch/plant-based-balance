import {test} from 'node:test';
import assert from 'node:assert/strict';
import {snapSessions} from '../netlify/functions/_lib/snap-sessions.mts';

test('Snap visits use verified identity and recheck the live slot before making a change', async t=>{
 const now=Date.parse('2027-01-04T00:00:00Z');
 t.mock.method(Date,'now',()=>now);
 const v={id:'one',credit:false,starts_at:'2027-01-05T00:00:00Z',minutes:45,week_end:'2027-01-10T13:00:00Z'};
 let verified=true,connected=true,busy=false,changed=false,synced=false,fail=false;
 const events=[], pushes=[];
 t.mock.method(globalThis,'fetch',async(url,init)=>{
   if(url.endsWith('/auth/v1/user')) return Response.json({id:'owner',email_confirmed_at:verified});
   events.push([init.method,url]); return new Response('',{status:200});
 });
 const start='2027-01-06T01:00:00Z';
 const app=snapSessions({
  push:async event=>{pushes.push(event); return {statusCode:200,body:'{"sent":1}'};},
  auth:()=>({url:'https://test.invalid',key:'fixture'}),
  availability:async minutes=>({calendarConnected:connected,slots:busy?[]:[start,v.week_end].map(s=>({start:s,end:new Date(Date.parse(s)+minutes*60000).toISOString()}))}),
  calendar:async()=>({id:'primary',token:'fixture'}),
  write:async()=>{if(fail) throw Error();events.push(['write']);},
  store:async(path,opts)=>{
   if(path==='rpc/snap_pt_claim')return [{job:'test',client_name:'Fixture',previous_at:v.starts_at,next_at:start}];
   if(path==='snap_pt_notices?job=eq.test')return [];
   if(path.startsWith('balance_bookings?'))return [{id:'one',metadata:{snap_sync:'job',snap_previous:'ba1a'+'1'.repeat(32)},status:'confirmed'}];
   const args=JSON.parse(opts.body);
   if(path.endsWith('synced')){synced=true;return;}
   assert.equal(args.p_user,'owner');
   if(path.endsWith('sessions'))return [v];
   assert.equal(args.p_new,start);
   changed=true; return 'one';
  }
 });
 const call=(action,token=true)=>app.handle(new Request('https://test.invalid/',{method:'POST',headers:token?{Authorization:'Bearer test'}:{},body:JSON.stringify({action,expected:v.starts_at,id:v.id,credit:v.credit,start,user:'someone-else'})}));
 assert.equal((await call('list',false)).status,401);
 verified=false; assert.deepEqual((await (await call('list')).json()).sessions,[]); verified=true;
 assert.deepEqual((await (await call('slots')).json()).slots,[start]);
 busy=true; assert.equal((await call('move')).status,409);busy=false;
 connected=false;assert.equal((await call('move')).status,503);connected=true;
 v.starts_at=new Date(now+86400000-1).toISOString();
 assert.equal((await call('cancel')).status,409);
 assert.equal((await call('move')).status,409);
 assert.equal(changed,false); assert.equal(pushes.length,0);
 v.starts_at=new Date(now+86400000).toISOString();
 fail=true;
 assert.deepEqual(await (await call('move')).json(),{saved:true,syncing:true});
 assert.ok(changed && !synced);
 assert.equal(events.length,0);
 fail=false;await app.sync();
 assert.ok(synced);
 assert.equal(pushes.length,1);
 const payload=JSON.parse(pushes[0].body);
 assert.equal(pushes[0].internalSnap,true);
 assert.equal(payload.senderName,'Snap PT rescheduled');
 assert.match(payload.messageText,/Fixture.*11:00.* to .*12:00.*NSW time/);
 assert.equal(payload.recipientId,'00a6605e-8edb-4917-85ba-24a23f179059');
 assert.deepEqual(events.map(e=>e[0]),['write','DELETE','DELETE']);
});

test('Cancellation and rebooking use distinct tags and only accepted pushes leave the queue',async()=>{
 const previous_at='2027-01-05T00:00:00Z';
 const notices=[
  {job:'a',client_name:'A',previous_at,next_at:null,rebooking:false},
  {job:'b',client_name:'B',previous_at,next_at:'2027-01-06T01:00:00Z',rebooking:true}
 ];
 const sent=[],deleted=[];
 const app=snapSessions({
   store:async(path,opts)=>{
     if(path==='rpc/snap_pt_claim')return notices.filter(n=>!deleted.includes(n.job));
     if(opts.method==='DELETE')deleted.push(path.split('eq.')[1]);
   },
   push:async event=>{
     sent.push(JSON.parse(event.body));
     return {statusCode:200,body:JSON.stringify({sent:sent.length===1?0:1})};
   }
 });
 await app.notify();
 assert.deepEqual(deleted,['b']);
 assert.equal(sent[0].senderName,'Snap PT cancelled');
 assert.match(sent[0].messageText,/A.*11:00/);
 assert.equal(sent[1].senderName,'Snap PT rebooked');
 assert.match(sent[1].messageText,/B.*12:00/);
 assert.doesNotMatch(sent[1].messageText,/11:00/);
 assert.notEqual(sent[0].collapseKey,sent[1].collapseKey);
 await app.notify();
 assert.deepEqual(deleted,['b','a']);
 assert.equal(sent[0].collapseKey,sent[2].collapseKey);
});

test('Public notification requests cannot send a Snap alert by adding internal fields to JSON',async t=>{
 const {default:webPush}=await import('../netlify/modern-runtime/vendor/web-push.bundle.cjs');
 globalThis.__PBB_WEB_PUSH_DEPENDENCY__=webPush;
 t.mock.method(webPush.default||webPush,'setVapidDetails',()=>{});
 Object.assign(process.env,{SUPABASE_SERVICE_ROLE_KEY:'fixture',VAPID_PUBLIC_KEY:'fixture',VAPID_PRIVATE_KEY:'fixture'});
 t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected network call');});
 const {default:legacy}=await import('../netlify/functions/send-dm-notification.js');
 const owner='00a6605e-8edb-4917-85ba-24a23f179059';
 const body=JSON.stringify({recipientId:owner,senderId:owner,type:'snap_pt_change',internalSnap:true,messageText:'test'});
 assert.equal((await legacy.handler({httpMethod:'POST',body})).statusCode,403);
});
