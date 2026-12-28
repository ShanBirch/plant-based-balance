const {holdTimes}=require('./coaching-times');
const {appointmentSummary,documentFor,learnItems,ptPackage,validInk,local}=require('./coaching-agreement');
const plans=require('../../../lib/coaching-memberships.json');
const ORIGIN='https://balanceneurosciencefitness.com';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const planFor=tier=>tier==='local'?local:plans.find(p=>p.key===tier&&p.onboarding);
const unavailable='We can’t open another checkout for this email. Use your existing payment link or sign in to check your membership. An unfinished guest checkout may take 35 minutes to expire. If you may have paid, contact Shannon before retrying.';
const deny=(reply)=>reply(409,{error:unavailable});
const table='balance_guest_coaching';
async function guestCheckout({event,query,stripe,reply}){
    const body=JSON.parse(event.body||'{}');
    const {tier,style,signature,requestId}=body;
    const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
    const signer=typeof body.signer==='string'?body.signer.trim():'';
    const p=planFor(tier),doc=documentFor(tier,style,body.extras,body.learn,body.document?.preferred,body.document?.checkinTime,body.document?.callTime);
    if(!p||!doc||!UUID.test(requestId)||body.paidAgreement!==true||body.electronicConsent!==true||
       body.termsVersion!==p.termsVersion||JSON.stringify(body.document)!==JSON.stringify(doc)||
       !validInk(signature)||signer.length<2||signer.length>120||/[\x00-\x1f]/.test(signer)||
       email.length>254||!/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email)){
        return reply(400,{error:'Please check your name, email and signature and accept the current agreement.'});
    }
    const reference=p.key==='local'?plans.find(x=>x.key==='zoom'):p;
    const price=await stripe.prices.retrieve(reference.price);
    if(!price.active||price.product!==reference.product||price.unit_amount!==p.amount||price.currency!=='aud'||
        price.tax_behavior!=='inclusive'||price.recurring?.interval!=='week'||price.recurring.interval_count!==1)return deny(reply);
    const matches=await stripe.customers.listByEmail(email);
    if(matches.has_more||matches.data.length>10)return deny(reply);
    for(const customer of matches.data){
        const subs=await stripe.subscriptions.list(customer.id);
        if(subs.has_more||subs.data.some(s=>!['canceled','incomplete_expired'].includes(s.status)))return deny(reply);
    }
    // Reclaim only a Stripe-confirmed expired hold. Never return another device's session.
    const prior=(await query(table+'?select=id,expires_at,session_id&closed=eq.false&paid_at=is.null&email=eq.'+encodeURIComponent(email)))[0];
    if(prior?.id===requestId&&!prior.session_id&&Date.parse(prior.expires_at)<Date.now()+1800000){
        return reply(409,{error:'This checkout window has ended. Refresh the page to review your details and sign again. If you may have paid, contact Shannon first.'});
    }
    if(prior?.session_id&&Date.parse(prior.expires_at)<=Date.now()){
        const old=await stripe.checkout.sessions.retrieve(prior.session_id);
        if(old.status==='expired'&&old.metadata?.agreement_id===prior.id){
            await query(table+'?id=eq.'+prior.id+'&paid_at=is.null',{method:'PATCH',body:{closed:true},prefer:'return=minimal'});
        }
    }
    const lock=await query('rpc/reserve_guest_coaching',{method:'POST',body:{p_id:requestId,p_email:email,p_signer:signer,p_doc:doc,p_ink:signature}});
    if(lock?.id!==requestId)return deny(reply);
    if(!lock.session&&!await holdTimes(doc,requestId,lock.expires,query)){
        await query(table+'?id=eq.'+requestId+'&session_id=is.null&paid_at=is.null',{method:'PATCH',body:{closed:true},prefer:'return=minimal'});
        return reply(409,{error:'A selected time is no longer available. Refresh times or remove the selection and sign again.'});
    }
    const params=guestPayload(doc,email,requestId,lock.expires);
    const {metadata}=params;
    const session=lock.session?await stripe.checkout.sessions.retrieve(lock.session):await stripe.checkout.sessions.create(params,{idempotencyKey:'guest-coaching:'+requestId});
    if(session.status!=='open'||session.livemode!==true||!/^cs_live_[a-zA-Z0-9]+$/.test(session.id)||
       session.metadata?.agreement_id!==requestId||session.currency!=='aud'||session.amount_total!==Number(metadata.initial_amount_minor)||
       !session.url?.startsWith('https://checkout.stripe.com/'))return deny(reply);
    if(!lock.session){
        const rows=await query(table+'?id=eq.'+requestId+'&closed=eq.false&select=id',{method:'PATCH',body:{session_id:session.id}});
        if(rows?.[0]?.id!==requestId)return deny(reply);
    }
    return reply(200,{guest:true,url:session.url});
}
async function claimGuest({event,query,stripe,reply,user}){
    const {token}=JSON.parse(event.body||'{}');
    const failed=()=>reply(409,{error:'Open the private setup email and sign in with the verified email used for payment. If already linked, check My signed agreements.'});
    if(!user?.email_confirmed_at||!user.email||user.is_anonymous||!UUID.test(token))return failed();
    const [row]=await query(table+'?select=claim_token,id,subscription_id,customer_id,document,email&review=eq.false&closed=eq.false&paid_at=not.is.null&email=eq.'+encodeURIComponent(user.email.trim().toLowerCase()));
    if(!row||row.claim_token!==token||row.email!==user.email.trim().toLowerCase())return failed();
    const s=await stripe.subscriptions.retrieve(row.subscription_id);
    const items=s.items?.data||[],item=items.find(i=>i.price?.unit_amount===row.document.weekly*100),price=item?.price,p=planFor(row.document.tier);
    if(row.document.learn&&s.metadata?.learn_weeks!==String(row.document.learnWeeks||10))return failed();
    const extra=items.find(i=>i!==item);
    if(items.length!==1&&(items.length!==2||row.document.learnWeeks!==12||!['call','weekly'].includes(row.document.learn)||
       extra?.quantity!==1||extra.price?.unit_amount!==row.document.learnCost*100||extra.price.currency!=='aud'||
       extra.price.recurring?.interval!=='week'||extra.price.recurring.interval_count!==1))return failed();
    const end=Number(s.current_period_end||item?.current_period_end)*1000;
    if(!p||s.livemode!==true||s.status!=='active'||s.pause_collection||s.customer!==row.customer_id||s.id!==row.subscription_id||
       s.metadata?.agreement_id!==row.id||s.metadata.guest_coaching!=='v1'||s.metadata.balance_plan!==p.plan||
       s.metadata.coaching_learn!==row.document.learn||s.metadata.training_style!==row.document.style||s.metadata.paid_agreement!==row.document.termsVersion||
       !item||item.quantity!==1||price.unit_amount!==row.document.weekly*100||price.currency!=='aud'||
       (row.document.extras?(s.metadata.extra_pt_weekly!==String(row.document.extras)||s.metadata.calls_per_week!==String(row.document.extras+1)):(s.metadata.extra_pt_weekly||p.price&&price.id!==p.price))||
       price.recurring?.interval!=='week'||price.recurring.interval_count!==1||!(end>Date.now()))return failed();
    const claimed=await query('rpc/claim_paid_guest_coaching',{method:'POST',body:{p_user:user.id,p_token:token,
        p_subscription:s.id,p_price:price.id,p_end:new Date(end).toISOString()}});
    return claimed===true?reply(200,{linked:true,tier:row.document.tier,learnCall:row.document.learn==='call'}):failed();
}
function guestPayload(doc,email,requestId,expires){
    const {tier,style}=doc,p=planFor(tier);
    const metadata={guest_coaching:'v1',agreement_id:requestId,training_style:style,balance_plan:p.plan,
        balance_product:'standard_'+tier+'_coaching',checkin_format:p.checkinFormat,checkins_per_week:'1',calls_per_week:String(p.calls),
        programme_updates:'weekly',commitment_weeks:'12',commitment_label:'12 weekly payments',onboarding_minor:'9900',
        initial_amount_minor:String(p.amount+9900),minimum_total_minor:String(12*p.amount+9900),
        cancellation_notice_days:tier==='local'?'30':'0',paid_agreement:p.termsVersion,terms_version:p.termsVersion,
        renewal_policy:'weekly',acquisition_lane:'guest_membership',outreach_enrolment:'none'};
    const main=p.price?{quantity:1,price:p.price}:{quantity:1,price_data:{currency:'aud',unit_amount:12500,tax_behavior:'inclusive',
        recurring:{interval:'week'},product_data:{name:'Balance · Snap Fitness Tweed South PT',description:'65 minutes each week (20-minute accountability check-in then 45 minutes of PT)'}}};
    return {
        mode:'subscription',allowed_payment_method_types:['card'],customer_email:email,expires_at:expires,
        line_items:[ptPackage(doc,metadata,main),{quantity:1,price_data:{currency:'aud',unit_amount:9900,tax_behavior:'inclusive',product_data:{name:'Balance coaching onboarding (once)'}}},...learnItems(doc,metadata)],
        metadata,subscription_data:{metadata},client_reference_id:requestId,
        custom_text:{submit:{message:doc.title+' · '+doc.delivery+'. '+doc.clauses[1][1]+appointmentSummary(doc)}},
        success_url:ORIGIN+'/coaching-start#{CHECKOUT_SESSION_ID}',
        cancel_url:ORIGIN+'/coaching-agreement?cancelled=1'
    };
}
module.exports={guestCheckout,guestPayload,claimGuest,ORIGIN,checkoutVersion:'2026-10-28.endive'};
