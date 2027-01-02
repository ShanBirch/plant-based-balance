import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../netlify/functions/balance-booking.mts';
import agreement from '../netlify/functions/_lib/coaching-agreement.js';
import times from '../netlify/functions/_lib/coaching-times.js';
import {confirmCoachingTimes} from '../netlify/edge-functions/lib/confirm-coaching.js';
const id=crypto.randomUUID(),start=new Date(Date.now()+172800000).toISOString();
const doc=agreement.documentFor('zoom','strength',0,'none',[start]);
test('coaching availability check refuses stale times, missing calendar, overlaps and DB races',async()=>{
 assert.equal(agreement.documentFor('zoom','strength',1,'call',[start],start),null);
 assert.equal(agreement.documentFor('voice','strength',0,'weekly',[],'',start),null);
 let calendarConnected=true,available=false,canHold=true;
 const query=async path=>path.includes('rpc/')?canHold:[];
 const check=()=>times.holdTimes(doc,id,Math.floor(Date.now()/1000)+2100,query,async()=>Response.json({ok:true,calendarConnected,dates:[{slots:available?[{start}]:[]}]}));
 assert.equal(await check(),false);
 available=true;calendarConnected=false;assert.equal(await check(),false);
 calendarConnected=true;canHold=false;assert.equal(await check(),false);
 canHold=true;assert.equal(await check(),true);
});
test('verified confirmation rechecks Google busy, only creates paid slots once and rejects unauthenticated callbacks',async()=>{
 const saved=globalThis.fetch,original=globalThis.Netlify;
 const env={get:n=>({SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture',GOOGLE_CALENDAR_CLIENT_ID:'test',GOOGLE_CALENDAR_CLIENT_SECRET:'test'}[n]||'')};
 globalThis.Netlify={env};
 const h={id:crypto.randomUUID(),kind:'member_zoom_first',seat:1,starts_at:start,ends_at:new Date(Date.parse(start)+3900000).toISOString(),expires_at:new Date(Date.now()+360000).toISOString()};
 let held=true,busy=true,events=0,rows=0;
 globalThis.fetch=async(url,init={})=>{
  const s=String(url);
  if(s.includes('coaching_slot_holds')){
   if(init.method==='DELETE')held=false;
   return Response.json(held?[h]:[]);
  }
  if(s.includes('balance_signed_coaching'))return Response.json([{email:'test@example.invalid',signer:'Fixture',document:doc}]);
  if(s.includes('balance_booking_settings'))return Response.json([{booking_enabled:true}]);
  if(s.includes('app_private_secrets'))return Response.json(s.includes('extra_calendar_ids')?[]:[{value:'fake-refresh'}]);
  if(s.includes('oauth2.googleapis.com'))return Response.json({access_token:'fixture'});
  if(s.includes('/freeBusy'))return Response.json({calendars:{primary:{busy:busy?[{start,end:h.ends_at}]:[]}}});
  if(s.includes('balance_bookings')&&init.method==='POST'){
   rows++;const [record]=JSON.parse(init.body);assert.equal(record.metadata.signed_pt,id);assert.equal(record.metadata.pt_terms,'first65');assert.equal(Date.parse(record.ends_at)-Date.parse(record.starts_at),65*60000);return Response.json([record]);
  }
  if(s.includes('balance_bookings'))return Response.json([]);
  if(s.includes('/events?')){events++;assert(JSON.parse(init.body).id.startsWith('ba1c'));return Response.json({id:'fixture'});}
  throw Error('Unexpected operation');
 };
 try{
  const execute=(url,init)=>handler(new Request(url,init));
  assert.equal((await execute('https://balance.test/api/booking?mode=confirm-package',{method:'POST',body:'{}'})).status,403);
  await confirmCoachingTimes(doc,id,env,execute);
  assert.equal(rows,0);assert.equal(events,0);
  held=true;busy=false;
  h.expires_at=new Date(Date.now()-1000).toISOString();
  await confirmCoachingTimes(doc,id,env,execute);
  assert.equal(rows,0);assert.equal(events,0);assert.equal(held,false);
  held=true;h.expires_at=new Date(Date.now()+360000).toISOString();
  await confirmCoachingTimes(doc,id,env,execute);
  await confirmCoachingTimes(doc,id,env,execute);
  assert.equal(rows,1);assert.equal(events,1);
 }finally{globalThis.fetch=saved;globalThis.Netlify=original}
});
test('new weekly PT starts with one combined visit, preserves the gym buffer and keeps calls separate',()=>{
 const a='2027-01-04T01:00:00.000Z',after=min=>new Date(Date.parse(a)+min*60000).toISOString();
 for(const tier of ['zoom','local']){
  const length=tier==='local'?80:65;
  const make=times=>agreement.documentFor(tier,'glutes',1,'call',times,'',after(240));
  assert.equal(make([a,after(length-1)]),null);
  assert.equal(make([after(length),a]),null);
  assert.equal(make([a,after(7*1440)]),null);
  assert.equal(agreement.documentFor(tier,'glutes',1,'none',[a],after(130)),null);
  const d=make([a,after(length)]);
  assert.deepEqual(d.appointments.map(x=>x.kind),['member_'+tier+'_first','member_'+tier+'_pt','learn_call']);
  assert.equal(d.firstMinutes,65);assert.equal(d.minimum,3759);
  const metadata={};agreement.ptPackage(d,metadata,{});assert.equal(metadata.pt_terms,'first65');
 }
 assert.equal(agreement.documentFor('voice','glutes').firstMinutes,undefined);
});
