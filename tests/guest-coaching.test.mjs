import test from 'node:test';
import assert from 'node:assert/strict';
import guest from '../netlify/functions/_lib/guest-coaching.js';
import agreement from '../netlify/functions/_lib/coaching-agreement.js';
import {guestOwner} from '../netlify/edge-functions/lib/guest-coaching.js';
import {verifySelfServeCoachingSubscription} from '../netlify/edge-functions/lib/selfserve-coaching-billing.js';
import plans from '../lib/coaching-memberships.json' with {type:'json'};
const reply=(code,data)=>({code,data});
function fixture(tier='local',style='glutes'){
 const document=agreement.documentFor(tier,style),email='fixture@example.invalid',requestId=crypto.randomUUID();
 const body={tier,style,document,signer:'Fixture',email,requestId,paidAgreement:true,electronicConsent:true,termsVersion:document.termsVersion,signature:[[[0,0],[50,40]]]};
 const plan=plans.find(p=>p.key===(tier==='local'?'zoom':tier));
 const price={active:true,product:plan.product,id:tier==='local'?'inline':plan.price,currency:'aud',unit_amount:plan.amount,tax_behavior:'inclusive',recurring:{interval:'week',interval_count:1}};
 const row={id:requestId,email,document,claim_token:crypto.randomUUID()};
 const query=async(path,opt)=>{
  if(path==='rpc/reserve_guest_coaching')return {id:requestId,expires:2000000000};
  if(path==='rpc/claim_paid_guest_coaching')return opt.body.p_token===row.claim_token;
  assert(!path.includes(row.claim_token));
  if(opt?.method==='PATCH')Object.assign(row,opt.body);
  return [row];
 };
 const session={status:'open',livemode:true,id:'cs_live_fixture',amount_total:plan.amount+9900,currency:'aud',url:'https://checkout.stripe.com/fixture'};
 const stripe={prices:{retrieve:async()=>price},customers:{listByEmail:async()=>({data:[]})},checkout:{sessions:{create:async(params,options)=>{
  assert.equal(options.idempotencyKey,'guest-coaching:'+requestId);
  assert.equal(params.customer_email,email);
  assert.equal(params.line_items[1].price_data.unit_amount,9900);
  assert.equal(params.line_items[0].price||params.line_items[0].price_data.unit_amount,tier==='local'?12500:plan.price);
  assert(!JSON.stringify(params.metadata).includes(email));
  return Object.assign(session,params);
 }}}};
 const run=()=>guest.guestCheckout({event:{body:JSON.stringify(body)},query,reply,stripe});
 return {body,row,price,session,stripe,run,query};
}
for(const tier of ['local','voice','zoom'])for(const style of ['glutes','strength','stability']){
 test('guest agreement to Stripe and verified setup '+tier+' '+style,async()=>{
  const {run,row,price,session,stripe,query}=fixture(tier,style);
  assert.deepEqual(await run(),{code:200,data:{guest:true,url:session.url}});
  assert.equal(session.amount_total,tier==='voice'?17400:22400);
  const subscription={id:'sub_fixture',status:'active',customer:'cus_fixture',livemode:true,metadata:session.metadata,items:{data:[{price,quantity:1,current_period_end:Date.now()/1000+10000}]}};
  verifySelfServeCoachingSubscription({...subscription,metadata:{...subscription.metadata,user_id:'pending'}});
  Object.assign(session,{customer:subscription.customer,subscription:subscription.id,invoice:'fixture',customer_details:{email:row.email},payment_status:'paid',status:'complete'});
  const invoice={id:'fixture',customer:session.customer,subscription:subscription.id,amount_paid:1,currency:'aud',status:'paid',livemode:true,billing_reason:'subscription_create'};
  let messages=0;
  const sync=()=>guestOwner({session,invoice,subscription,query,stripe,env:{get:()=> 'stub'},send:async(_,opts)=>{
   messages++;assert(JSON.parse(opts.body).text.includes('coaching-setup#'+row.claim_token));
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
test('no altered terms, duplicate subscriptions, missing ink or missing consent',async()=>{
 const {stripe,body,run}=fixture();
 body.electronicConsent=false;assert.equal((await run()).code,400);body.electronicConsent=true;
 stripe.customers.listByEmail=async()=>({data:[{id:'customer'}]});
 stripe.subscriptions={list:async()=>({data:[{status:'active'}]})};
 assert.equal((await run()).code,409);
 body.signature=[];assert.equal((await run()).code,400);
 const other=fixture();other.body.document.weekly=1;assert.equal((await other.run()).code,400);
});
