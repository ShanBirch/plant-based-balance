import assert from 'node:assert/strict';
import test from 'node:test';
import {paidStart} from '../netlify/functions/_lib/paid-coaching-start.mts';
import agreement from '../netlify/functions/_lib/coaching-agreement.js';
import curriculum from '../lib/learn-curriculum.js';
import fs from 'node:fs';
import vm from 'node:vm';

test('Only twelve-week coaching adds ten playable lessons, without losing progress',()=>{
 const w=curriculum.weeks({settings:{learn_curriculum:'twelve_v1'}});
 assert.equal(w.length,12);assert.deepEqual(w.slice(0,10),curriculum.weeks('ten_v2'));
 const window={};const ctx={window};
 for(const f of ['learn-curriculum','balance-curriculum'])vm.runInNewContext(fs.readFileSync('lib/'+f+'.js','utf8'),ctx);
 assert.equal(window.BalanceCurriculum.forCourse('learn',11).length,0);
 window.BalanceCourseAccess={twelve:()=>true};
 const ids=w.flatMap(x=>x.lessonIds);
 assert.equal(new Set(ids).size,60);
 const previous=new Set([...ids.slice(0,50),...[1,2,3,4].map(n=>'learn-practice-'+n)]);
 assert.deepEqual(ids.filter(id=>!previous.has(id)),[5,6,7,8,9,10].map(n=>'learn-practice-'+n));
 for(const week of w.slice(10)){
  assert.equal(window.BalanceCurriculum.forCourse('learn',week.number).length,5);
  assert.deepEqual(Array.from(window.BalanceCurriculum.forCourse('learn',week.number),x=>x.id),week.lessonIds);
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
 assert.equal(result.weeklyVoiceReview,tier==='voice'?undefined:true);
 assert(!JSON.stringify(result).includes('Private'));
 checkout.invoice.amount_paid++;assert.equal((await run()).code,403);checkout.invoice.amount_paid--;
 checkout.payment_status='unpaid';assert.equal((await run()).code,202);
 checkout.subscription.status='past_due';
 assert.deepEqual(await run({seat:0,start:new Date(Date.now()+3600000).toISOString()}),{code:402,failed:true});
 assert.equal(bookings.length,0);
 checkout.payment_status='paid';checkout.subscription.status='active';
 checkout.subscription.start_date=now-2*86400;
 assert.equal((await run()).code,200);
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
import {memberWelcome} from '../netlify/edge-functions/lib/coaching-welcome.js';
test('confirmed members get a single private payment summary, never on practice, unpaid, guest or renewal events',async()=>{
 const doc=agreement.documentFor('zoom','glutes',1,'call',['2027-01-04T01:00:00.000Z','2027-01-04T04:00:00.000Z'],'','2027-01-05T01:00:00.000Z');
 const id=crypto.randomUUID();
 const subscription={id:'sub_one',customer:'cus_one',metadata:{balance_welcome:'v1',agreement_id:id},status:'active',livemode:true};
 const invoice={status:'paid',livemode:true,billing_reason:'subscription_create',amount_paid:40400,currency:'aud',subscription:subscription.id,customer:subscription.customer};
 let recorded=false,attempts=0;
 const run=()=>memberWelcome({subscription,invoice,doc,email:'fixture@example.invalid',env:{get:()=> 'fixture'},
  query:async(path,opts)=>{assert(path.startsWith('coaching_welcome_sent?'));if(opts)recorded=true;return recorded?[{}]:[]},
  send:async(url,opts)=>{
   assert.equal(opts.headers['Idempotency-Key'],'member-coaching-'+id);
   const message=JSON.parse(opts.body);
   assert.match(message.text,/A\$404 today/);assert.match(message.text,/A\$305\/week/);
   assert.match(message.text,/reviews your data and sends you a weekly voice-note check-in/);
   assert.match(message.text,/65 minutes/);assert.match(message.text,/calendar invitation/);
   assert.match(message.text,/coaching-agreement\?copies=1/);for(const body of [message.text,message.html]){
    assert(!body.includes('coaching-setup#'));
    assert(!body.includes('choose a password'));
    assert(body.includes('usual login for fixture@example.invalid'));
    assert(body.includes('apps.apple.com')&&body.includes('play.google.com'));
   }
   return {ok:++attempts>1};
  }});
 invoice.livemode=false;await run();invoice.livemode=true;
 invoice.status='open';await run();invoice.status='paid';
 invoice.billing_reason='subscription_cycle';await run();invoice.billing_reason='subscription_create';
 subscription.metadata.guest_coaching='v1';await run();delete subscription.metadata.guest_coaching;
 assert.equal(attempts,0);await assert.rejects(run);assert(!recorded);await run();await run();assert(recorded);assert.equal(attempts,2);
});
test('practice checkout keeps exact PT and Learn times without creating calendar entries',async()=>{
 const {default:practice}=await import('../netlify/functions/_lib/coaching-practice.js');
 for(const tier of ['local','zoom']){
  const doc=agreement.documentFor(tier,'glutes',1,'call',['2027-01-04T01:00:00.000Z','2027-01-04T04:00:00.000Z'],'','2027-01-05T01:00:00.000Z');
  const send=async(url,{body,headers})=>{
   assert.equal(headers['Stripe-Version'],'2026-10-28.endive');
   if(url.endsWith('/account'))return Response.json({id:'acct_1GmycUCGCyRUsOfK'});
   assert.equal(url,'https://api.stripe.com/v1/checkout/sessions');
   assert.equal(body.get('allowed_payment_method_types[0]'),'card');
   assert.equal(body.get('allowed_payment_method_types[1]'),'au_becs_debit');
   assert(!body.has('payment_method_types[0]'));
   for(const field of ['success_url','cancel_url']){
    const params=new URL(body.get(field)).searchParams;
    assert.equal(params.get('times'),doc.preferred.join(','));assert.equal(params.get('call'),doc.callTime);
    assert.equal(params.get('learn'),'call');assert.equal(params.get('extras'),'1');
   }
   assert.equal(body.get('custom_text[submit][message]'),'TEST ONLY. No real payment or booking.');
   return Response.json({livemode:false,mode:'subscription',currency:'aud',amount_total:40400,id:'cs_test_demo',url:'https://checkout.stripe.com/c/pay/cs_test_demo'});
  };
  assert(await practice.hostedPreview({env:{STRIPE_TEST_SECRET_KEY:'sk_test_'+'a'.repeat(20)},doc,requestId:crypto.randomUUID(),send}));
 }
});
test('the first gym calendar starts at opening in Sydney and leaves remote and later weeks unchanged',()=>{
 const window={};
 vm.runInNewContext(fs.readFileSync('session-calendar.js','utf8'),{window});
 const {range}=window.sessionCalendar;
 const early=Date.parse('2026-12-28T02:00:00Z'),later=Date.parse('2027-01-14T02:00:00Z');
 const gym=range(true,undefined,early);
 assert.equal(gym.start,Date.parse('2027-01-04T00:00:00+11:00'));
 assert.equal(gym.until,Date.parse('2027-01-11T00:00:00+11:00'));
 assert.equal(gym.dates.length,7);
 assert.equal(range(false,undefined,early).until,early+604800000);
 assert.equal(range(true,undefined,later).until,later+604800000);
 assert.equal(range(true,gym.until,early).dates.length,7);
});
