import {test} from 'node:test';
import assert from 'node:assert/strict';
import {snapSessions} from '../netlify/functions/_lib/snap-sessions.mts';

test('Snap visits use verified identity and recheck the live slot before making a change', async t=>{
 const now=Date.parse('2027-01-04T00:00:00Z');
 t.mock.method(Date,'now',()=>now);
 const v={id:'one',credit:false,starts_at:'2027-01-05T00:00:00Z',minutes:45,week_end:'2027-01-10T13:00:00Z'};
 let verified=true,connected=true,busy=false,changed=false,synced=false,fail=false;
 const events=[];
 t.mock.method(globalThis,'fetch',async(url,init)=>{
   if(url.endsWith('/auth/v1/user')) return Response.json({id:'owner',email_confirmed_at:verified});
   events.push([init.method,url]); return new Response('',{status:200});
 });
 const start='2027-01-06T01:00:00Z';
 const app=snapSessions({
  auth:()=>({url:'https://test.invalid',key:'fixture'}),
  availability:async minutes=>({calendarConnected:connected,slots:busy?[]:[start,v.week_end].map(s=>({start:s,end:new Date(Date.parse(s)+minutes*60000).toISOString()}))}),
  calendar:async()=>({id:'primary',token:'fixture'}),
  write:async()=>{if(fail) throw Error();events.push(['write']);},
  store:async(path,opts)=>{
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
 assert.equal(changed,false);
 v.starts_at=new Date(now+86400000).toISOString();
 fail=true;
 assert.deepEqual(await (await call('move')).json(),{saved:true,syncing:true});
 assert.ok(changed && !synced);
 assert.equal(events.length,0);
 fail=false;await app.sync();
 assert.ok(synced);
 assert.deepEqual(events.map(e=>e[0]),['write','DELETE','DELETE']);
});
