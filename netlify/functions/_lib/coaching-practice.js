'use strict';
const {guestPayload,checkoutVersion}=require('./guest-coaching');
const Stripe=require('./stripe-checkout-client');
// Dedicated test credentials only. Never select a live key or reuse client records.
const origin='https://balanceneurosciencefitness.com';
function testKey(env){
    return [env.STRIPE_TEST_SECRET_KEY,env.STRIPE_SECRET_KEY_TEST,env.STRIPE_SANDBOX_SECRET_KEY]
        .find(value=>/^sk_test_[a-zA-Z0-9]{16,}$/.test(value||''));
}
async function hostedPreview({env,doc,requestId,send=fetch,unavailable=()=>null}){
    const key=testKey(env);
    if(!key||!doc||!/^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.test(requestId))return null;
    const headers={Authorization:'Bearer '+key,'Stripe-Version':checkoutVersion};
    const account=await send('https://api.stripe.com/v1/account',{headers,redirect:'error'});
    if(!account.ok||(await account.json()).id!=='acct_1GmycUCGCyRUsOfK')return null;
    const query=new URLSearchParams({tier:doc.tier,style:doc.style,...(doc.preferred?{times:doc.preferred.join(',')}:{}),...(doc.callTime?{call:doc.callTime}:{}),...(doc.learn?{learn:doc.learn}:{}),...(doc.extras?{extras:doc.extras}:{})});
    const base=origin+'/coaching-agreement?'+query;
    // Exercise the guest Checkout schema in the sandbox, with no live price IDs or fulfilment markers.
    const params=guestPayload(doc,'preview@example.invalid',requestId,Math.floor(Date.now()/1000)+2100);
    params.success_url=base+'&practice=complete';
    params.cancel_url=base+'&practice=1';
    params.metadata=params.subscription_data.metadata={purpose:'balance_practice_only'};
    params.custom_text.submit.message='TEST ONLY. No real payment. '+params.custom_text.submit.message+(doc.appointments?' No reservation.':'');
    if(params.line_items[0].price){
        params.line_items[0]={quantity:1,price_data:{currency:'aud',tax_behavior:'inclusive',unit_amount:doc.weekly*100,
            recurring:{interval:'week'},product_data:{name:doc.title+' · '+doc.delivery}}};
    }
    const body=Stripe.encode(params);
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
