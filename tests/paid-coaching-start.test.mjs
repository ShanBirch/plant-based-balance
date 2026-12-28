import assert from 'node:assert/strict';
import test from 'node:test';
import {paidStart} from '../netlify/functions/_lib/paid-coaching-start.mts';
import agreement from '../netlify/functions/_lib/coaching-agreement.js';
import curriculum from '../lib/learn-curriculum.js';
import fs from 'node:fs';
import vm from 'node:vm';

test('Only twelve-week coaching adds four playable lessons, without losing progress',()=>{
 const w=curriculum.weeks({settings:{learn_curriculum:'twelve_v1'}});
 assert.equal(w.length,12);assert.deepEqual(w.slice(0,10),curriculum.weeks('ten_v2'));
 const window={};const ctx={window};
 for(const f of ['learn-curriculum','balance-curriculum'])vm.runInNewContext(fs.readFileSync('lib/'+f+'.js','utf8'),ctx);
 assert.equal(window.BalanceCurriculum.forCourse('learn',11).length,0);
 window.BalanceCourseAccess={twelve:()=>true};
 for(const week of w.slice(10)){
  assert.equal(window.BalanceCurriculum.forCourse('learn',week.number).length,2);
  for(const id of week.lessonIds){
   const l=curriculum.practiceLesson(id,{SWIPE_TRUE_FALSE:'swipe'});
   assert(l.content.intro.length>200);assert.equal(l.games[0].type,'swipe');assert.equal(typeof l.games[0].answer,'boolean');
  }
 }
});
for(const guest of [true,false])for(const tier of ['local','zoom','voice'])for(const call of [true,false])
test('Stripe return '+tier+' guest='+guest+' call='+call,async t=>{
 const doc=agreement.documentFor(tier,'glutes',tier==='voice'?0:2,call?'call':'none');
 const session='cs_live_abcdefghijklmnopqrst',id=crypto.randomUUID(),now=Math.floor(Date.now()/1000);
 const metadata={agreement_id:id,paid_agreement:doc.termsVersion,balance_plan:'standard_'+tier+'_coaching_weekly',
  training_style:doc.style,coaching_learn:doc.learn,extra_pt_weekly:doc.extras,user_id:'user',guest_coaching:guest?'v1':undefined};
 const amount=(doc.first||doc.weekly+99)*100;
 const checkout={id:session,metadata,livemode:true,mode:'subscription',status:'complete',payment_status:'paid',currency:'aud',amount_total:amount,customer:'cus',
  invoice:{livemode:true,status:'paid',currency:'aud',billing_reason:'subscription_create',customer:'cus',amount_paid:amount,status_transitions:{paid_at:now}},
  subscription:{id:'sub_abc',status:'active',livemode:true,customer:'cus',start_date:now,metadata}};
 t.mock.method(globalThis,'fetch',async()=>Response.json(checkout));
 const bookings=[];let ready=false,held=false;
 const query=async path=>{
  if(path.startsWith('stripe_'))return ready?[{raw_summary:metadata,current_period_end:'2099-01-01'}]:[];
  if(path.startsWith('balance_bookings'))return bookings;
  if(path.startsWith('coaching_slot_holds'))return held?[{}]:[];
  return [{signer:'Private',email:'private@example.invalid',document:doc,user_id:'user',paid_at:ready,customer_id:'cus',subscription_id:'sub_abc',session_id:session}];
 };
 const book=async(req,_,auth)=>{
  const body=await req.json();assert.equal(body.name,'Private');assert.equal(auth.id,id);
  bookings.push({metadata:{signed_pt:id},calendar_event_id:'hidden',status:'confirmed',starts_at:body.startsAt});return {ok:true};
 };
 const run=(details={})=>paidStart(new Request('https://balanceneurosciencefitness.com/api/booking',{method:'POST',headers:{origin:'https://balanceneurosciencefitness.com'},body:JSON.stringify({session,...details})}),'stub',query,book,(code,data)=>({code,...data}));
 assert.equal((await run()).code,202);ready=true;
 const result=await run();assert.equal(result.code,200);assert.equal(result.services.length,(tier==='voice'?0:3)+Number(call));
 assert(!JSON.stringify(result).includes('Private'));
 checkout.invoice.amount_paid++;assert.equal((await run()).code,403);checkout.invoice.amount_paid--;
 checkout.payment_status='unpaid';assert.equal((await run()).code,202);checkout.payment_status='paid';
 if(tier!=='voice'){
  assert.equal(result.services[0].source,'member_'+tier+'_first');assert(!result.services.some(item=>item.source==='signed_checkin'));
  doc.appointments=[{}];held=true;assert.equal((await run()).code,202);held=false;
  const slot={seat:0,start:new Date(Date.now()+86400000).toISOString()};
  assert.equal((await run({...slot,seat:99})).code,409);
  assert.equal((await run(slot)).code,201);
  assert.equal((await run(slot)).code,409);assert.equal(bookings.length,1);
  assert((await run()).services[0].confirmed);
 }
 checkout.invoice.status_transitions.paid_at-=1900;assert.equal((await run()).code,403);
});
test('Stripe wire format keeps nested schedule phase items and weekly recurrence',()=>{
 const src=fs.readFileSync('netlify/edge-functions/stripe-webhook.js','utf8');
 const ctx={};
 vm.runInNewContext(src.slice(src.indexOf('function appendStripeFormValue'),src.indexOf('async function stripeRestRequest')),ctx);
 const form=new URLSearchParams();
 ctx.appendStripeFormValue(form,'phases',[{items:[{price:'base'}]},{items:[{price:'base'},{price_data:{unit_amount:9000,recurring:{interval:'week'}}}]},{items:[{price:'base'}]}]);
 assert.equal(form.get('phases[1][items][1][price_data][recurring][interval]'),'week');
 assert.equal(form.get('phases[1][items][1][price_data][unit_amount]'),'9000');
 assert.equal(form.get('phases[2][items][0][price]'),'base');
 assert(!form.has('phases[2][items][1][price]'));
});
