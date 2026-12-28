'use strict';
const {appointmentSummary}=require('./coaching-agreement');
// Dedicated test credentials only. Never select a live key or reuse client records.
const origin='https://balanceneurosciencefitness.com';
function testKey(env){
    return [env.STRIPE_TEST_SECRET_KEY,env.STRIPE_SECRET_KEY_TEST,env.STRIPE_SANDBOX_SECRET_KEY]
        .find(value=>/^sk_test_[a-zA-Z0-9]{16,}$/.test(value||''));
}
async function hostedPreview({env,doc,requestId,send=fetch,unavailable=()=>null}){
    const key=testKey(env);
    if(!key||!doc||!/^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(requestId))return null;
    const headers={Authorization:'Bearer '+key};
    const account=await send('https://api.stripe.com/v1/account',{headers,redirect:'error'});
    if(!account.ok||(await account.json()).id!=='acct_1GmycUCGCyRUsOfK')return null;
    const query=new URLSearchParams({tier:doc.tier,style:doc.style,...(doc.preferred?{times:doc.preferred.join(',')}:{}),...(doc.callTime?{call:doc.callTime}:{}),...(doc.learn?{learn:doc.learn}:{}),...(doc.extras?{extras:doc.extras}:{})});
    const base=origin+'/coaching-agreement?'+query;
    const body=new URLSearchParams({
        mode:'subscription',success_url:base+'&practice=complete',cancel_url:base+'&practice=1',
        'payment_method_types[0]':'card',customer_email:'preview@example.invalid',
        'metadata[purpose]':'balance_practice_only','subscription_data[metadata][purpose]':'balance_practice_only',
        'custom_text[submit][message]':'TEST ONLY. No real payment. '+doc.clauses[1][1]+appointmentSummary(doc)+(doc.appointments?' No reservation.':''),
        'line_items[0][price_data][recurring][interval]':'week'
    });
    for(const [index,name,amount] of [[0,doc.title+' · '+doc.delivery+(doc.firstMinutes?' · 65 min first session'+(doc.extras?' + '+doc.extras+' × 45 min':''):''),doc.weekly],[1,'One-time onboarding',99],...(doc.learn?[[2,'Balance Learn · '+(doc.learn==='upfront'?'12 weeks upfront':'week 1 of 12'),doc.learnCost]]:[])]){
        const item='line_items['+index+']';
        body.set(item+'[quantity]','1');
        body.set(item+'[price_data][currency]','aud');
        body.set(item+'[price_data][tax_behavior]','inclusive');
        body.set(item+'[price_data][product_data][name]',name);
        body.set(item+'[price_data][unit_amount]',String(amount*100));
    }
    const response=await send('https://api.stripe.com/v1/checkout/sessions',{method:'POST',redirect:'error',body,
        headers:{...headers,'Idempotency-Key':'balance-practice-'+requestId}});
    if(!response.ok)return unavailable('test request');
    const s=await response.json();
    if(s.livemode!==false||s.mode!=='subscription'||s.currency!=='aud'||s.amount_total!==(doc.first||doc.weekly+99)*100||
       !/^cs_test_[a-zA-Z0-9]+$/.test(s.id)||typeof s.url!=='string')return unavailable('test session details');
    const url=new URL(s.url);
    if(url.origin!=='https://checkout.stripe.com'||url.username||url.password)return unavailable('hosted domain');
    if(url.href.includes('cs_live_')||url.pathname==='/')return unavailable('test link');
    // A hosted path can be opaque. Verify it against a second Stripe read
    // using only the server-created test ID, never a browser-supplied URL.
    if(!['/c/pay/'+s.id,'/pay/'+s.id].includes(url.pathname)){
        const read=await send('https://api.stripe.com/v1/checkout/sessions/'+s.id,{headers,redirect:'error'});
        if(!read.ok)return unavailable('test session lookup');
        const verified=await read.json();
        if(verified.id!==s.id||verified.livemode!==false||verified.mode!=='subscription'||
           verified.status!=='open'||verified.metadata?.purpose!=='balance_practice_only'||
           verified.amount_total!==s.amount_total||verified.currency!=='aud'||!verified.url)
            return unavailable('session confirmation');
        const hosted=new URL(verified.url);
        if(hosted.origin!==url.origin||hosted.username||hosted.password||hosted.pathname!==url.pathname||
           hosted.href.includes('cs_live_'))return unavailable('hosted path confirmation');
        return hosted.href;
    }
    return url.href;
}
module.exports={testKey,hostedPreview};
