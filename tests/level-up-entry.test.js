const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const src=fs.readFileSync('netlify/edge-functions/lib/level-up-entry.js');
const modulePromise=import('data:text/javascript;base64,'+src.toString('base64'));
test('private signup and setup receipts only acknowledge confirmed pushes',async()=>{
  const {service}=await modulePromise;
  const receipts=[], attempts=[];
  const worker=service({get:()=>''},async(url,req)=>{
    assert.ok(url.endsWith('/rpc/level_up_notice_delivery'));
    const {delivered}=JSON.parse(req.body);
    if(delivered)receipts.push(delivered);
    return Response.json(delivered?{}:['signup','setup'].map(stage=>({
      stage,coach:'private',alert:stage,answers:'sensitive',member:'other'
    })));
  });
  await worker.notifyCoach(async event=>{
    assert.equal(event.internalLevelUp,true);
    const p=JSON.parse(event.body);
    assert.equal(p.recipientId,'private');
    assert.doesNotMatch(event.body,/sensitive|other/);
    attempts.push(p.alertId);
    return {statusCode:200,body:JSON.stringify({sent:Number(p.alertId==='signup')})};
  });
  assert.deepEqual(attempts,['signup','setup']);
  assert.deepEqual(receipts,['signup']);
});
const member={id:'member',email:'member@example.com',email_confirmed_at:'now'};
const charge={id:'ch',paid:true,status:'succeeded',payment_intent:'pi',amount:6000,livemode:true,amount_refunded:0};
const metadata={product_type:'january_level_up_2027',member:'member',attempt:'attempt'};
const payment_intent={metadata,livemode:true,status:'succeeded',id:'pi',amount_received:6000,currency:'aud',latest_charge:charge};
const complete={id:'cs',object:'checkout.session',client_reference_id:'member',livemode:true,metadata,
  mode:'payment',amount_total:6000,currency:'aud',status:'complete',payment_status:'paid',payment_intent};
const open={...complete,status:'open',payment_status:'unpaid',payment_intent:null,url:'https://checkout.stripe.com/pay'};
const hold={member:'member',id:'attempt',state:'holding',created_at:new Date().toISOString(),valid_until:new Date(Date.now()+2160000).toISOString()};
const now=Date.now()/1000;
const sub={livemode:true,status:'active',items:{data:[{current_period_end:now+5000,current_period_start:now-5000,
  price:{id:'price_1UWlnXCGCyRUsOfKeq1Kn01q'}}]},latest_invoice:{customer_email:member.email,id:'inv',customer:'cust',status:'paid',amount_paid:3000,
  lines:{data:[{amount:3000,period:{end:now+5000}}]}}};
async function mock(data={}) {
  const {service}=await modulePromise;
  const requests=[];
  const http=async (url,{headers,body})=>{
    const reply=x=>Response.json(x);
    const path=new URL(url).pathname;
    if (path.endsWith('/user')) return reply(member);
    if (path.endsWith('/level_up_manage')) {
      const {op,who,attempt,sid}=JSON.parse(body);
      assert.equal(who,member.id);
      if (op==='reserve' && !data.entry) data.entry={...hold};
      if (op==='review' || op==='client') data.entry={...hold,state:op};
      if (op==='bind'||op==='paid') {
        assert.equal(attempt,'attempt');
        data.entry={...hold,session_id:sid,state:op==='bind'?'holding':'paid'};
      }
      if (op==='revoke'||op==='expire') data.entry=null;
      return reply({entry:data.entry,joined:data.joined});
    }
    if (path.endsWith('/level_up_entry')) return reply(url.includes('id=eq.')?[data.entry]:[]);
    if (path.startsWith('/rest/v1/')) return reply([]);
    if (path==='/v1/customers') return reply({data:[{id:'cust'}]});
    if (path==='/v1/subscriptions') {
      if(data.fail) return new Response(null,{status:500});
      return reply({data:data.sub?[data.sub]:[]});
    }
    if (path==='/v1/invoice_payments') return reply({data:[{payment:{payment_intent:'pi'}}]});
    if (path==='/v1/payment_intents/pi') return reply(payment_intent);
    if (path==='/v1/checkout/sessions/cs') return reply(data.session||open);
    if (path==='/v1/checkout/sessions' && body) {
      requests.push({headers,body});
      return reply(open);
    }
    throw Error(path);
  };
  return {api:service({get:()=>''},http),requests};
}
test('fixed AUD card session for verified member, repeated clicks reuse it, missed webhook reconciles',async()=>{
  const data={};
  const {api,requests}=await mock(data);
  const request=()=>new Request('https://example.org',{method:'POST',headers:{Authorization:'Bearer mock'},
    body:JSON.stringify({action:'checkout',amount:1,member:'other',email:'wrong@example.com'})});
  for(let i=0;i<2;i++) assert.equal((await api.request(request())).url,open.url);
  assert.equal(requests.length,1);
  const {body,headers}=requests[0];
  assert.equal(body.get('line_items[0][price_data][unit_amount]'),'6000');
  assert.equal(body.get('line_items[0][price_data][currency]'),'aud');
  assert.equal(body.get('mode'),'payment');
  assert.equal(body.get('customer_email'),member.email);
  assert.equal(headers['Idempotency-Key'],'level-up-attempt');
  assert.equal((await api.handle(member,{action:'join'})).state,'holding');
  data.session=complete;
  assert.equal((await api.handle(member,{action:'join'})).state,'paid');
  await api.webhook(complete);
  assert.equal(data.entry.state,'paid');
  data.session={...complete,payment_intent:{...payment_intent,latest_charge:{...charge,amount_refunded:6000}}};
  await api.webhook(complete);
  assert.equal(data.entry,null);
});
test('wrong identity, mode, amount, currency, test charge, unrelated payment, failed and unpaid',async()=>{
  const {validatePayment}=await modulePromise;
  for (const bad of [{client_reference_id:'other'},{mode:'subscription'},{amount_total:1},{currency:'usd'},
    {livemode:false},{metadata:{...metadata,attempt:'wrong'}},{payment_intent:{...payment_intent,status:'failed'}}]) {
    assert.throws(()=>validatePayment({...complete,...bad},hold));
  }
  assert.equal(validatePayment(open,hold),'bind');
  assert.equal(validatePayment({...open,status:'expired'},hold),'expire');
  assert.equal(validatePayment({...complete,payment_status:'unpaid'},hold),'bind');
});
test('existing, direct, verified membership, paused, trial, stale and unavailable Stripe',async()=>{
  for(const [data,state] of [[{joined:true},'joined'],[{entry:{state:'direct'}},'direct'],[{sub},'client'],
    [{sub:{...sub,pause_collection:{}}},'review'],[{sub:{...sub,status:'trialing'}},'standard'],
    [{sub:{...sub,items:{data:[]}}},'review']]) {
    const {api,requests}=await mock(data);
    assert.equal((await api.handle(member,{action:'check'})).state,state);
    assert.equal(requests.length,0);
  }
  const {api,requests}=await mock({fail:true});
  await assert.rejects(()=>api.handle(member,{action:'checkout'}));
  assert.equal(requests.length,0);
  assert.equal((await api.request(new Request('https://example.org'))).state,'signin');
});
