const {documentFor,local}=require('../netlify/functions/_lib/coaching-agreement');
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const plans=require('../lib/coaching-memberships.json');
function harness(opts={}){const calls=[];let tier='text';class Stripe{constructor(){this.prices={retrieve:async id=>{const p=plans.find(p=>p.price===id);return {active:true,product:p.product,unit_amount:opts.badPrice?1:p.amount,currency:'aud',tax_behavior:'inclusive',recurring:{interval:'week',interval_count:1}};}};this.subscriptions={list:async()=>({data:opts.subscriptions||[]})};this.subscriptionSchedules={retrieve:async()=>({})};this.checkout={sessions:{retrieve:async()=>({id:'old',status:opts.oldComplete?'complete':'open'}),expire:async id=>calls.push({expired:id}),create:async params=>{calls.push({checkout:params});return {id:'new-checkout',livemode:true,currency:'aud',amount_total:Number(params.metadata.initial_amount_minor),url:'https://checkout.stripe.com/fake'};}}};}}
const query=async(path,options)=>{calls.push({path,options});if(path==='balance_signed_coaching')return [{...options.body,signed_at:'2026-12-27T00:00:00Z'}];if(path.startsWith('users?'))return [{id:'own',is_test_account:!!opts.qa,subscription_status:'free',...(opts.subscriptions?{stripe_customer_id:'cus_own'}:{})}];if(path.startsWith('balance_free_starters'))return opts.free||opts.expiredFree&&!path.includes('ends_at=gt.')?[{ends_at:opts.expiredFree?'2026-10-01':'2026-12-01'}]:[];if(path.startsWith('coach_clients'))return opts.relationship?[{id:'rel'}]:[];if(path==='rpc/claim_coaching_checkout')return {claimed:!opts.busy,session_id:opts.old?'old':null};return [];};
const c={exports:{},process:{env:{SUPABASE_URL:'https://test.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture',STRIPE_SECRET_KEY:'fixture'}},fetch:async()=>({ok:opts.auth!==false,json:async()=>({id:'own',email:'qa@example.test',email_confirmed_at:'2026-12-25'})}),require:name=>name.includes('coaching-times')?require('../netlify/functions/_lib/coaching-times'):name.includes('guest-coaching')?require('../netlify/functions/_lib/guest-coaching'):name.includes('coaching-practice')?require('../netlify/functions/_lib/coaching-practice'):name.includes('coaching-agreement')?require('../netlify/functions/_lib/coaching-agreement'):name.includes('client-context')?{supabaseQuery:query}:name.includes('stripe-checkout-client')?Stripe:name==='node:crypto'?{randomUUID:()=> 'lease-own'}:plans};vm.runInNewContext(fs.readFileSync('netlify/functions/coaching-membership.js','utf8'),c);return {calls,handler:c.exports.handler};}
function event(p,extra={}){return {httpMethod:'POST',headers:{authorization:'Bearer fixture',origin:'https://balanceneurosciencefitness.com'},body:JSON.stringify({tier:p.key,termsVersion:p.termsVersion,paidAgreement:true,...(p.onboarding?{document:documentFor(p.key,'strength'),style:'strength',signer:'Test Client',signature:[[[1,1],[100,60],[148,85]]],requestId:'cd1602a0-cbfb-493c-a792-7a53e9f2764e',electronicConsent:true}:{}),...extra})};}
for(const p of plans)test(p.key+': exact price, inclusions, paid agreement and account binding reach checkout',async()=>{const h=harness({free:true,relationship:true});const r=await h.handler(event(p));assert.equal(r.statusCode,200);const c=h.calls.find(x=>x.checkout).checkout;assert.equal(c.line_items[0].price,p.price);assert.equal(c.client_reference_id,'own');assert.equal(c.subscription_data.metadata.checkin_format,p.checkinFormat);assert.equal(c.subscription_data.metadata.calls_per_week,String(p.calls));assert.equal(c.subscription_data.metadata.commitment_weeks,String(p.minimumWeeks));if(p.onboarding)assert.equal(c.custom_text,undefined);else assert.match(c.custom_text.submit.message,/649\.87/);
  assert.equal(c.line_items.length,p.key==='text'?1:2);if(p.key!=='text'){assert.equal(c.line_items[1].price_data.unit_amount,9900);assert.equal(c.line_items[1].price_data.recurring,undefined);assert.equal(c.metadata.minimum_total_minor,p.key==='voice'?'99900':'159900');}assert.equal(c.subscription_data.metadata.renewal_policy,'weekly');assert.equal(c.subscription_data.metadata.outreach_enrolment,'none');assert.ok(h.calls.find(x=>x.path==='rpc/finish_coaching_checkout').options.body.p_session_id==='new-checkout');});
test('QA can see all three tiers but cannot create live checkout',async()=>{const h=harness({qa:true});const r=await h.handler({httpMethod:'GET',headers:{authorization:'Bearer fixture'}});const d=JSON.parse(r.body);assert.equal(d.catalog.length,3);assert.equal(d.canBuy,false);assert.equal((await h.handler(event(plans[1]))).statusCode,409);assert.equal(h.calls.some(x=>x.checkout),false);});
for(const [name,opts,extra,status] of [['no consent',{}, {paidAgreement:false},400],['wrong version',{}, {termsVersion:'stale'},400],['wrong price',{badPrice:true},{},503],['concurrent checkout',{busy:true},{},409],['existing paid',{subscriptions:[{id:'existing',status:'active',metadata:{}}]},{},409],['existing written agreement',{relationship:true},{},409]])test(name+' cannot create a new subscription',async()=>{const h=harness(opts);assert.equal((await h.handler(event(plans[0],extra))).statusCode,status);assert.equal(h.calls.some(x=>x.checkout),false);});
test('switching selections expires the previous unpaid session; completed purchases cannot be duplicated',async()=>{const h=harness({old:true});assert.equal((await h.handler(event(plans[2]))).statusCode,200);assert.equal(h.calls.findIndex(x=>x.expired==='old')<h.calls.findIndex(x=>x.checkout),true);const completed=harness({old:true,oldComplete:true});assert.equal((await completed.handler(event(plans[1]))).statusCode,409);assert.equal(completed.calls.some(x=>x.checkout),false);});
test('Settings has one in-app Manage entry and preserves nested cancellation',()=>{const html=fs.readFileSync('dashboard.html','utf8');assert.match(html,/<strong>Manage membership<\/strong>/);assert.doesNotMatch(html,/id="settings-cancel-subscription"/);const ui=fs.readFileSync('js/dashboard/pbb-membership.js','utf8');assert.match(ui,/<details name="coaching-plans"/);assert.match(ui,/Payment and cancellation/);assert.match(ui,/ptCheckin/);});

test('a shared Stripe customer cannot expose another member subscription or permit a duplicate checkout',async()=>{const h=harness({subscriptions:[{id:'other',status:'active',metadata:{user_id:'another-member'},items:{data:[{price:{unit_amount:12500}}]}}]});const r=JSON.parse((await h.handler({httpMethod:'GET',headers:{authorization:'Bearer fixture'}})).body);assert.deepEqual(r.subscriptions,[]);assert.equal(r.canBuy,false);assert.equal(r.hasBilling,true);assert.equal((await h.handler(event(plans[0]))).statusCode,409);});

test('a completed free month can deliberately buy coaching without an active free grant or duplicate paid billing',async()=>{const h=harness({expiredFree:true,relationship:true});const d=JSON.parse((await h.handler({httpMethod:'GET',headers:{authorization:'Bearer fixture'}})).body);assert.equal(d.current.freeUntil,null);assert.equal(d.canBuy,true);assert.equal((await h.handler(event(plans[1]))).statusCode,200);});

test('a cancelled online coaching signup returns to the public Voice offer', async () => {
    const h = harness();
    const response = await h.handler(event(plans[1], { source: 'website_online_coaching' }));
    assert.equal(response.statusCode, 200);
    const { checkout } = h.calls.find(call => call.checkout);
    assert.equal(checkout.cancel_url, 'https://balanceneurosciencefitness.com/online-coaching.html');
    assert.equal(checkout.success_url, 'https://balanceneurosciencefitness.com/coaching-start#{CHECKOUT_SESSION_ID}');
    assert.equal(checkout.subscription_data.metadata.signup_source, 'website_online_coaching');
    assert.equal(checkout.metadata.balance_plan, 'standard_voice_coaching_weekly');
    assert.equal(checkout.custom_text,undefined);
    assert.match(h.calls.find(x=>x.path==='balance_signed_coaching').options.body.document.clauses[1][1], /A\$174 today.*12 weekly payments.*A\$999 total/);
});

test('signed local PT routes a private agreement to one subscription and one onboarding charge',async()=>{
 const h=harness(),r=await h.handler(event(local));assert.equal(r.statusCode,200);
 const saved=h.calls.find(x=>x.path==='balance_signed_coaching').options.body;
 const c=h.calls.find(x=>x.checkout).checkout;
 assert.equal(saved.user_id,'own');assert.equal(saved.email,'qa@example.test');
 assert.equal(c.metadata.agreement_id,saved.id);assert.equal(c.metadata.cancellation_notice_days,'30');
 assert.deepEqual(Array.from(c.allowed_payment_method_types),['card','au_becs_debit']);
 assert.equal(c.metadata.training_style,'strength');assert.equal(c.custom_text,undefined);
  assert.equal(c.line_items.length,2);
 assert.equal(c.line_items[0].price_data.unit_amount,12500);assert.equal(c.line_items[1].price_data.unit_amount,9900);
 assert.equal(c.line_items[1].price_data.recurring,undefined);
});
test('unsigned, blank, stale, or substituted agreements cannot create checkout',async()=>{
 for(const change of [{signature:[]},{signature:[[[1,2],[1,2]]]},{electronicConsent:false},{style:'glutes'},{document:null},{termsVersion:'old'}]){
  const h=harness();assert.equal((await h.handler(event(plans[1],change))).statusCode,400);assert(!h.calls.some(c=>c.checkout));
 }
});

test('all public goal and track combinations preview exact terms and copies are bound to the authenticated owner',async()=>{
 const h=harness(),js=fs.readFileSync('public-coaching.js','utf8');
 const goals=['first-five','last-five','add-five'];
 for(const goal of goals)assert(js.includes("'"+goal+"'"));
 for(const tier of ['local','voice','zoom'])for(const style of ['stability',...goals.flatMap(goal=>[goal,goal+'_glutes',goal+'_strength'])]){
  const res=await h.handler({httpMethod:'GET',queryStringParameters:{tier,style,preview:'1'}});
  const doc=JSON.parse(res.body).document;
  assert.equal(doc.style,style);assert.equal(doc.weekly,tier==='voice'?75:125);
  assert.equal(doc.clauses.some(([heading])=>heading==='Missed PT sessions'),tier!=='voice');
 }
 const e={httpMethod:'GET',queryStringParameters:{copies:'1',user_id:'other'}};
 assert.equal((await h.handler(e)).statusCode,401);
 assert.equal((await h.handler({...e,headers:{authorization:'Bearer owner'}})).statusCode,200);
 assert.match(h.calls.at(-1).path,/user_id=eq.own&/);
 assert.equal(h.calls.some(c=>c.checkout),false);
});

test('test account mode is authenticated, read only, and blocks even a complete signed request before Stripe',async()=>{
 const h=harness({qa:true,subscriptions:[]});
 const e={httpMethod:'GET',queryStringParameters:{accountMode:'1'}};
 assert.equal((await h.handler(e)).statusCode,401);
 const r=await h.handler({...e,headers:{authorization:'Bearer fixture'}});
 assert.deepEqual(JSON.parse(r.body),{isTest:true});
 for(const plan of [local,plans[1],plans[2]]){
  assert.equal((await h.handler(event(plan,{practice:true}))).statusCode,409);
 }
 assert(h.calls.every(c=>c.path?.startsWith('users?')&&!c.options));
 const real=await harness().handler({...e,headers:{authorization:'Bearer fixture'}});
 assert.deepEqual(JSON.parse(real.body),{isTest:false});
});

test('preview checkout requires test mode, the Balance account, verified totals and a matching hosted test link',async()=>{
 const {hostedPreview}=require('../netlify/functions/_lib/coaching-practice');
 const env={STRIPE_TEST_SECRET_KEY:'sk_test_'+'x'.repeat(30)};
 const requestId='cd1602a0-cbfb-493c-a792-7a53e9f2764e';
 for(const tier of ['voice','zoom','local']){
  const doc=documentFor(tier,'glutes');
  const calls=[];
  let id='acct_1GmycUCGCyRUsOfK';
  const session={livemode:false,id:'cs_test_ABC',mode:'subscription',amount_total:(doc.weekly+99)*100,currency:'aud',url:'https://checkout.stripe.com/c/pay/cs_test_ABC#example'};
  let change={};
  const send=async(url,options)=>{
   calls.push(options);
   assert.match(options.headers.Authorization,/^Bearer sk_test_/);
   return {ok:true,json:async()=>url.endsWith('/account')?{id}:{...session,...change}};
  };
  const invoke=other=>hostedPreview({env,doc,requestId,send,...other});
  assert.equal(await invoke({env:{STRIPE_SECRET_KEY:'sk_live_mock',STRIPE_TEST_SECRET_KEY:'sk_live_mock'}}),null);
  assert.equal(calls.length,0);
  assert.equal(await invoke(),session.url);
  const body=calls[1].body;
  assert.equal(body.get('line_items[0][price_data][unit_amount]'),String(doc.weekly*100));
  assert.equal(body.get('line_items[1][price_data][unit_amount]'),'9900');
  assert(!body.has('line_items[1][price_data][recurring][interval]'));
  assert(!body.has('customer'));assert(!body.has('metadata[user_id]'));
  for(const path of ['/pay/','/c/pay/']){
   change={url:'https://checkout.stripe.com'+path+'cs_test_ABC?client=web#example'};
   assert.equal(await invoke(),change.url);
  }
  for(change of [{livemode:true},{id:'cs_live_ABC'},{url:'https://example.org/c/pay/cs_test_ABC'},{amount_total:99},{currency:'usd'},{url:'https://checkout.stripe.com/c/pay/cs_test_other'}]){
   assert.equal(await invoke(),null);
  }
  change={};id='other';calls.length=0;assert.equal(await invoke(),null);assert.equal(calls.length,1);
 }
});
test('practice API cannot fall through to a live checkout',async()=>{
 for(const qa of [true,false]){
  const h=harness({qa});
  const r=await h.handler({...event(local),queryStringParameters:{practice:'1'}});
  assert.equal(r.statusCode,qa?200:403);
  if(qa)assert.deepEqual(JSON.parse(r.body),{url:null,practice:true});
  assert(h.calls.every(c=>c.path?.startsWith('users?')&&!c.options));
 }
});

test('opaque Stripe routes require independent open test-session confirmation',async()=>{
 const {hostedPreview}=require('../netlify/functions/_lib/coaching-practice');
 const env={STRIPE_TEST_SECRET_KEY:'sk_test_'+'x'.repeat(30)};
 const session={livemode:false,id:'cs_test_fixture',mode:'subscription',amount_total:22400,currency:'aud',status:'open',metadata:{purpose:'balance_practice_only'},url:'https://checkout.stripe.com/c/pay/opaque#fixture'};
 const run=change=>hostedPreview({env,doc:localDoc,requestId:'cd1602a0-cbfb-493c-a792-7a53e9f2764e',send:async path=>{
  if(path.endsWith('/account'))return Response.json({id:'acct_1GmycUCGCyRUsOfK'});
  if(path.endsWith('/sessions'))return Response.json(session);
  assert.equal(path,'https://api.stripe.com/v1/checkout/sessions/cs_test_fixture');
  return Response.json({...session,...change});
 }});
 const localDoc=documentFor('local','glutes');
 assert.equal(await run({}),session.url);
 for(const change of [{id:'cs_test_other'},{livemode:true},{metadata:{}},{url:'https://checkout.stripe.com/c/pay/other'},{url:'https://example.com/c/pay/opaque'},{amount_total:1},{status:'complete'}])assert.equal(await run(change),null);
});
for(const plan of [local,plans.find(p=>p.key==='zoom')])test(plan.key+' weekly extras use one recurring price and one onboarding fee',async()=>{
 for(const extras of [1,2,3,4]){
  const h=harness(),document=documentFor(plan.key,'strength',extras);
  const result=await h.handler(event(plan,{extras,document}));
  assert.equal(result.statusCode,200);
  const c=h.calls.find(c=>c.checkout).checkout;
  assert.equal(c.custom_text,undefined);
  assert.equal(c.line_items.length,2);
  assert.equal(c.line_items[0].price_data.unit_amount,12500+extras*9000);
  assert.equal(c.line_items[1].price_data.unit_amount,9900);
  assert.equal(c.metadata.calls_per_week,String(1+extras));
  assert.equal(c.metadata.minimum_total_minor,String(159900+extras*108000));
  assert.equal(c.metadata.initial_amount_minor,String(22400+extras*9000));
  assert.equal(JSON.parse(result.body).signed.document.extras,extras);
 }
 for(const extras of [-1,1,5,2.5,'2',null]){
  const h=harness();assert.equal((await h.handler(event(plan,{extras}))).statusCode,400);
  assert(!h.calls.some(c=>c.checkout));
 }
 assert.equal(documentFor('voice','strength',1),null);
});
test('Learn pricing agrees across signed member and test-mode checkout',async()=>{
 const {hostedPreview}=require('../netlify/functions/_lib/coaching-practice');
 for(const p of [local,plans[1],plans[2]])for(const learn of ['weekly','upfront','call']){
  const extras=p.key==='voice'?0:3,doc=documentFor(p.key,'strength',extras,learn),h=harness();
  const result=await h.handler(event(p,{extras,learn,document:doc}));
  assert.equal(result.statusCode,200);
  const c=h.calls.find(x=>x.checkout).checkout;
  assert.equal(c.metadata.initial_amount_minor,String(doc.first*100));
  assert.equal(c.metadata.minimum_total_minor,String(doc.minimum*100));
  assert.equal(c.custom_text,undefined);
  assert.equal(c.line_items.length,3);
  assert.equal(c.line_items[2].price_data.unit_amount,doc.learnCost*100);
  const send=async(url,{body})=>{
   if(url.endsWith('/account'))return Response.json({id:'acct_1GmycUCGCyRUsOfK'});
   assert.equal(body.get('line_items[2][price_data][unit_amount]'),String(doc.learnCost*100));
   assert.equal(body.get('line_items[0][price_data][unit_amount]'),String(doc.weekly*100));
   return Response.json({livemode:false,mode:'subscription',currency:'aud',amount_total:doc.first*100,id:'cs_test_qa',url:'https://checkout.stripe.com/c/pay/cs_test_qa'});
  };
  assert(await hostedPreview({env:{STRIPE_TEST_SECRET_KEY:'sk_test_'+'x'.repeat(20)},doc,requestId:crypto.randomUUID(),send}));
 }
});
