import test from 'node:test';
import assert from 'node:assert/strict';
import guest from '../netlify/functions/_lib/guest-coaching.js';
import agreement from '../netlify/functions/_lib/coaching-agreement.js';
import {guestOwner} from '../netlify/edge-functions/lib/guest-coaching.js';
import {verifySelfServeCoachingSubscription} from '../netlify/edge-functions/lib/selfserve-coaching-billing.js';
import plans from '../lib/coaching-memberships.json' with {type:'json'};
const reply=(code,data)=>({code,data});
function fixture(tier='local',style='glutes',extras=0,learn='none'){
 const document=agreement.documentFor(tier,style,extras,learn),email='fixture@example.invalid',requestId=crypto.randomUUID();
 const body={tier,style,extras,learn,document,signer:'Fixture',email,requestId,paidAgreement:true,electronicConsent:true,termsVersion:document.termsVersion,signature:[[[0,0],[50,40]]]};
 const plan=plans.find(p=>p.key===(tier==='local'?'zoom':tier));
 const price={active:true,product:plan.product,id:tier==='local'?'inline':plan.price,currency:'aud',unit_amount:document.weekly*100,tax_behavior:'inclusive',recurring:{interval:'week',interval_count:1}};
 const row={id:requestId,email,document,claim_token:crypto.randomUUID()};
 const query=async(path,opt)=>{
  if(path==='rpc/reserve_guest_coaching')return {id:requestId,expires:2000000000};
  if(path==='rpc/claim_paid_guest_coaching')return opt.body.p_token===row.claim_token;
  assert(!path.includes(row.claim_token));
  if(opt?.method==='PATCH')Object.assign(row,opt.body);
  return [row];
 };
 const session={status:'open',livemode:true,id:'cs_live_fixture',amount_total:(document.first||document.weekly+99)*100,currency:'aud',url:'https://checkout.stripe.com/fixture'};
 const stripe={prices:{retrieve:async()=>({...price,unit_amount:plan.amount})},customers:{listByEmail:async()=>({data:[]})},checkout:{sessions:{create:async(params,options)=>{
  assert.equal(options.idempotencyKey,'guest-coaching:'+requestId);
  assert.equal(params.customer_email,email);
  assert.equal(params.custom_text,undefined);
  assert.equal(params.metadata.checkin_format,'voice');
  assert.equal(params.metadata.weekly_voice_review,tier==='voice'?undefined:'included');
  assert.equal(params.metadata.calls_per_week,String(tier==='voice'?0:extras+1));
  assert.match(document.clauses[0][1],/weekly voice-note check-in/);
  assert.doesNotMatch(document.clauses[0][1],/Saturday/);
  assert.deepEqual(params.allowed_payment_method_types,['card','au_becs_debit']);
  assert(!('payment_method_types' in params));
  assert.equal(params.line_items[1].price_data.unit_amount,9900);
  assert.equal(params.line_items[0].price||params.line_items[0].price_data.unit_amount,extras?document.weekly*100:tier==='local'?12500:plan.price);
  assert(!JSON.stringify(params.metadata).includes(email));
  assert.equal(params.success_url,'https://balanceneurosciencefitness.com/coaching-start#{CHECKOUT_SESSION_ID}');
  return Object.assign(session,params);
 }}}};
 const run=()=>guest.guestCheckout({event:{body:JSON.stringify(body)},query,reply,stripe});
 return {body,row,price,session,stripe,run,query};
}
for(const tier of ['local','voice','zoom'])for(const extras of (tier==='voice'?[0]:[0,1,2,3,4]))for(const style of ['glutes','strength','stability','first-five','last-five','add-five',...['first-five','last-five','add-five'].flatMap(goal=>['glutes','strength'].map(track=>goal+'_'+track))]){
 test('guest agreement to Stripe and verified setup '+tier+' '+style+' '+extras,async()=>{
  const {run,row,price,session,stripe,query}=fixture(tier,style,extras);
  assert.deepEqual(await run(),{code:200,data:{guest:true,url:session.url}});
  assert.equal(session.amount_total,tier==='voice'?17400:22400+extras*9000);
  const subscription={id:'sub_fixture',status:'active',customer:'cus_fixture',livemode:true,metadata:session.metadata,items:{data:[{price,quantity:1,current_period_end:Date.now()/1000+10000}]}};
  verifySelfServeCoachingSubscription({...subscription,metadata:{...subscription.metadata,user_id:'pending'}});
  if(extras){
    assert.equal(session.metadata.minimum_total_minor,String(159900+extras*108000));
    assert.equal(session.metadata.calls_per_week,String(extras+1));
    assert.throws(()=>verifySelfServeCoachingSubscription({...subscription,metadata:{...subscription.metadata,user_id:'pending',extra_pt_weekly:'0'}}));
  }
  Object.assign(session,{customer:subscription.customer,subscription:subscription.id,invoice:'fixture',customer_details:{email:row.email},payment_status:'paid',status:'complete'});
  const invoice={id:'fixture',customer:session.customer,subscription:subscription.id,amount_paid:1,currency:'aud',status:'paid',livemode:true,billing_reason:'subscription_create'};
  let messages=0;
  const sync=()=>guestOwner({session,invoice,subscription,query,stripe,env:{get:()=> 'stub'},send:async(_,opts)=>{
   messages++;
   const mail=JSON.parse(opts.body);
   for(const body of [mail.text,mail.html]){
    if(tier!=='voice')assert.match(body,/review your data and send you a weekly voice-note check-in/);
    assert(body.includes('coaching-setup#'+row.claim_token));
    assert.equal(body.split(row.claim_token).length,2);
    assert(body.includes(row.email+' and choose a password'));
    assert(body.includes('Link my coaching'));
    assert(body.includes('https://apps.apple.com/app/balance-fitness-gamified/id6761238161'));
    assert(body.includes('https://play.google.com/store/apps/details?id=com.fitgotchi.app'));
    assert(body.includes('Sign in with email instead'));
   }
   assert.equal(opts.headers['Idempotency-Key'],'guest-coaching-'+row.id);return {ok:true};
  }});
  await assert.rejects(sync);assert.equal(messages,0);
  invoice.amount_paid=session.amount_total;
  await sync();await sync();assert.equal(messages,1);assert(row.paid_at);
  stripe.subscriptions={retrieve:async()=>subscription};
  const claim=async(email,token=row.claim_token,confirmed=true)=>(await guest.claimGuest({event:{body:JSON.stringify({token})},user:{email,email_confirmed_at:confirmed,id:'verified'},stripe,query,reply})).code;
  assert.equal(await claim('wrong@example.invalid'),409);
  assert.equal(await claim(row.email,crypto.randomUUID()),409);
  assert.equal(await claim(row.email,row.claim_token,false),409);
  assert.equal(await claim(row.email),200);
  row.user_id='verified';assert.equal(await sync(),'verified');
 });
}
test('expired failed request needs fresh consent, while an open session is reused only on its own device',async()=>{
 const {body,row,session,stripe,run}=fixture();
 row.expires_at=new Date(Date.now()-60000).toISOString();
 assert.equal((await run()).code,409);
 const query=async path=>path==='rpc/reserve_guest_coaching'?{id:body.requestId,session:session.id}:[row];
 row.session_id=session.id;
 row.expires_at=new Date(Date.now()+300000).toISOString();
 stripe.checkout.sessions.create=async()=>assert.fail('duplicate checkout');
 stripe.checkout.sessions.retrieve=async()=>({...session,metadata:{agreement_id:body.requestId}});
 assert.equal((await guest.guestCheckout({event:{body:JSON.stringify(body)},query,reply,stripe})).code,200);
});
test('an old Stripe customer with no current billing still needs an eligible reservation',async()=>{
 const {run,stripe,body,query}=fixture();
 stripe.customers.listByEmail=async()=>({data:[{id:'former'}]});
 stripe.subscriptions={list:async()=>({data:[{status:'canceled'}]})};
 const denied=await guest.guestCheckout({event:{body:JSON.stringify(body)},query:(path,opts)=>path==='rpc/reserve_guest_coaching'?null:query(path,opts),reply,stripe});
 assert.equal(denied.code,409);
 assert.match(denied.data.error,/sign in/);
 assert.equal((await run()).code,200);
});
test('no altered terms, duplicate subscriptions, missing ink or missing consent',async()=>{
 const {stripe,body,run}=fixture();
 body.electronicConsent=false;assert.equal((await run()).code,400);body.electronicConsent=true;
 stripe.customers.listByEmail=async()=>({data:[{id:'customer'}]});
 stripe.subscriptions={list:async()=>({data:[{status:'active'}]})};
 assert.equal((await run()).code,409);
 body.signature=[];assert.equal((await run()).code,400);
 const other=fixture();other.body.document.weekly=1;assert.equal((await other.run()).code,400);
});
import {finishLearnSchedule} from '../netlify/edge-functions/lib/coaching-learn.js';
for(const weeks of [10,12])for(const tier of ['voice','local','zoom'])for(const learn of ['weekly','upfront','call'])for(const extras of tier==='voice'?[0]:[0,1,4]){
 test('Learn '+learn+' '+tier+' '+extras+' only '+weeks+' weeks',async()=>{
  const {run,row,session,price,stripe,query}=fixture(tier,'strength',extras,learn);
  assert.equal((await run()).code,200);
  const doc=row.document,weekly=(tier==='voice'?75:125)+90*extras;
  const fee=learn==='call'?90:learn==='weekly'?30:249;
  assert.equal(doc.first,weekly+99+fee);
  assert.equal(doc.during,weekly+(learn==='upfront'?0:fee));
  assert.equal(doc.minimum,12*weekly+99+fee*(learn==='upfront'?1:12));
  assert.equal(session.line_items.length,3);
  assert.equal(session.line_items[2].price_data.unit_amount,fee*100);
  assert(!session.line_items[2].price_data.recurring);
  assert.equal(doc.learnWeeks,12);
  assert.equal(session.metadata.learn_weeks,'12');
  assert.equal(doc.minimum,doc.first+11*doc.during);
  if(weeks===10){
   delete doc.learnWeeks;
   doc.minimum-=learn==='upfront'?0:fee*2;
   session.metadata.learn_weeks='10';
   session.metadata.minimum_total_minor=String(doc.minimum*100);
  }
  const start=Math.floor(Date.now()/1000)-30,W=604800;
  const s={id:'sub',customer:'customer',livemode:true,status:'active',start_date:start,metadata:session.metadata,items:{data:[{price,quantity:1}]}};
  verifySelfServeCoachingSubscription({...s,metadata:{...s.metadata,user_id:'test'}});
  Object.assign(session,{status:'complete',payment_status:'paid',invoice:'initial',subscription:s.id,customer:s.customer,customer_details:{email:row.email}});
  const invoice={id:'initial',livemode:true,status:'paid',billing_reason:'subscription_create',amount_paid:doc.first*100,customer:s.customer,subscription:s.id,currency:'aud',lines:{data:[{pricing:{price_details:{price:'once',product:'learn'}},quantity:1,amount:fee*100,currency:'aud'}]}};
  let schedule,created=0;
  stripe.subscriptions={retrieve:async()=>s};
  stripe.coachingSchedules={
   create:async()=>{created++;s.schedule='sched';return {id:'sched',current_phase:{start_date:start},phases:[{}]}},
   update:async(id,body)=>{
    if(weeks===12){
     const add=body.phases[1].items[1];
     assert.equal(add.price_data.unit_amount,fee*100);
     assert.equal(add.price_data.recurring.interval,'week');
     body.phases[1].items[1]={price:'recurring',quantity:1};
    }else for(const p of body.phases.slice(1)){
     assert.equal(p.add_invoice_items[0].price_data.unit_amount,fee*100);
     assert(!p.add_invoice_items[0].price_data.recurring);
     p.add_invoice_items=[{price:'once',quantity:1}];
    }
    return schedule={...body,id,subscription:s.id};
   },
   retrieve:async()=>schedule
  };
  const sync=()=>guestOwner({subscription:s,session,invoice,query,stripe,env:{get:()=> 'stub'},send:async()=>({ok:true})});
  await sync();row.notified_at=null;await sync();
  assert.equal(created,learn==='upfront'?0:1);
  if(schedule&&weeks===12){
   assert.equal(schedule.end_behavior,'release');
   assert.deepEqual(schedule.phases.map(p=>[(p.start_date-start)/W,(p.end_date-start)/W,p.items.length]),[[0,1,1],[1,12,2],[12,13,1]]);
   for(let week=1;week<=13;week++){
    const phase=schedule.phases.find(p=>p.start_date<=start+(week-1)*W&&p.end_date>start+(week-1)*W);
    assert.equal(phase.items.length,week>1&&week<=12?2:1);
    schedule.current_phase=phase;
    if(week<=12)for(const n of [12,15]){
     const cancel=finishLearnSchedule(schedule,s,start+n*W);
     assert.equal(cancel.get('end_behavior'),'cancel');
     const i=week===1?1:0;
     assert.equal(cancel.get('phases['+i+'][items][1][price]'),'recurring');
     assert.equal(Number(cancel.get('phases['+i+'][end_date]')),start+12*W);
     assert.equal(cancel.get('phases['+(i+1)+'][end_date]'),n===12?null:String(start+n*W));
    }
   }
   const add={quantity:1,price:{...price,unit_amount:fee*100,id:'recurring'}};
   const check=()=>verifySelfServeCoachingSubscription({...s,metadata:{...s.metadata,user_id:'test'},items:{data:[add,...s.items.data]}});
   check();add.price.unit_amount++;assert.throws(check);
  }else if(schedule){
   assert.equal(schedule.end_behavior,'release');assert.equal(schedule.phases.length,10);
   const charges=schedule.phases.filter(p=>p.add_invoice_items).map(p=>(p.start_date-start)/W+1);
   assert.deepEqual(charges,[2,3,4,5,6,7,8,9,10]);
   assert(schedule.phases.every(p=>p.items.length===1&&p.items[0].price===price.id));
   assert.equal(schedule.phases.at(-1).end_date,start+12*W);
   for(const week of [1,5,10,11]){
    schedule.current_phase={start_date:start+Math.min(week-1,9)*W};
    const cancel=finishLearnSchedule(schedule,s,start+12*W);
    assert.equal(cancel.get('end_behavior'),'cancel');
    assert.equal([...cancel.keys()].filter(k=>k.endsWith('[price]')&&k.includes('add_invoice_items')).length,Math.max(0,10-week));
   }
  }
 });
}
test('Learn cannot stack or accept arbitrary prices',()=>{
 for(const option of [['weekly','call'],'free','249',null,true])assert.equal(agreement.documentFor('zoom','strength',0,option),null);
});

test('twelve-week goals and training tracks survive agreement and checkout',async()=>{
 for(const [id,goal] of Object.entries({'first-five':'Your First Five','last-five':'Your Last Five','add-five':'Add Five'})){
  for(const [track,title] of Object.entries({glutes:'Women’s Glutes & Core',strength:'Men’s Strength & Muscle'})){
   for(const tier of ['local','zoom','voice'])for(const learn of ['weekly','upfront','call']){
    const style=id+'_'+track,extras=tier==='voice'?0:2;
    const {run,session,body}=fixture(tier,style,extras,learn);
    assert.equal(body.document.title,goal+' · '+title);
    assert.equal(body.document.goal,id);
    assert.equal(body.document.track,track);
    assert.equal((await run()).code,200);
    assert.equal(session.metadata.training_style,style);
    assert.equal(session.metadata.coaching_learn,learn);
    assert.equal(session.amount_total,100*((tier==='voice'?75:305)+99+({weekly:30,upfront:249,call:90})[learn]));
   }
  }
 }
 assert.equal(agreement.documentFor('local','stability_glutes'),null);
 assert.equal(agreement.documentFor('local','stability').title,'Balance & Stability');
});
