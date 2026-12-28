import {confirmCoachingTimes} from './confirm-coaching.js';
import {scheduleCoachingLearn} from './coaching-learn.js';
// Called only after Stripe webhook signature verification. An unclaimed purchase
// never populates the legacy email-based customer mirror.
export async function guestOwner({subscription:s,session,invoice,query,stripe,env,send=fetch}){
    const m=s.metadata;
    if(m.guest_coaching!=='v1')return;
    const fail=()=>{throw Object.assign(Error('Guest coaching payment needs reconciliation'),{standardTextMembership:true})};
    if(!/^[0-9a-f-]{36}$/.test(m.agreement_id)||s.livemode!==true)fail();
    const path='balance_guest_coaching?id=eq.'+m.agreement_id;
    const [row]=await query(path+'&select=id,user_id,email,document,session_id,subscription_id,customer_id,paid_at,claim_token,notified_at,closed,review');
    if(!row||row.document.learn!==m.coaching_learn||(row.document.learn&&String(row.document.learnWeeks||10)!==m.learn_weeks)||!row.session_id||(row.document.extras||0)!==Number(m.extra_pt_weekly||0)||row.document.style!==m.training_style||row.document.termsVersion!==m.paid_agreement||
       m.balance_plan!=='standard_'+row.document.tier+'_coaching_weekly'||(row.subscription_id&&row.subscription_id!==s.id)||
       (row.customer_id&&row.customer_id!==s.customer))fail();
    if(row.user_id){
        if(!row.paid_at||s.id!==row.subscription_id||s.customer!==row.customer_id)fail();
        s.metadata={...m,user_id:row.user_id};
        return row.user_id;
    }
    if(row.review||row.closed||s.status!=='active')return null;
    if(row.paid_at&&row.notified_at)return null;
    const checkout=session||await stripe.guestSession(row.session_id);
    if(checkout.status!=='complete'||checkout.payment_status!=='paid')return null;
    const invoiceId=checkout.invoice||(invoice?.billing_reason==='subscription_create'?invoice.id:s.latest_invoice);
    if(!invoiceId)fail();
    const paid=invoice?.id===invoiceId?invoice:await stripe.invoices.retrieve(invoiceId);
    const amount=(row.document.first||row.document.weekly+99)*100;
    if(checkout.id!==row.session_id||checkout.livemode!==true||checkout.mode!=='subscription'||
       checkout.customer!==s.customer||checkout.subscription!==s.id||checkout.metadata?.agreement_id!==row.id||
       checkout.currency!=='aud'||checkout.amount_total!==amount||checkout.customer_details?.email?.trim().toLowerCase()!==row.email||
       paid.id!==invoiceId||paid.livemode!==true||paid.status!=='paid'||paid.billing_reason!=='subscription_create'||
       paid.currency!=='aud'||paid.amount_paid!==amount||paid.customer!==s.customer||
       (paid.subscription||paid.parent?.subscription_details?.subscription)!==s.id)fail();
    await scheduleCoachingLearn(stripe,s,paid,row.document);
    const saved=await query(path+'&review=eq.false&closed=eq.false&select=id',{method:'PATCH',body:{
        subscription_id:s.id,customer_id:s.customer,paid_at:row.paid_at||new Date().toISOString()}});
    if(!saved?.length)return null;
    await confirmCoachingTimes(row.document,row.id,env);
    const key=env.get('RESEND_API_KEY'),from=env.get('BOOKING_EMAIL_FROM');
    if(!key||!from||!row.claim_token)fail();
    const text=['Your first payment is confirmed. Welcome to Balance!',
        row.document.title+' · '+row.document.delivery+'. '+(row.document.firstMinutes===65?'First weekly session is 65 minutes (20 min check-in then 45 min PT). '+(row.document.extras?row.document.extras+' extra 45-minute PT sessions per week. ':''):row.document.extras?(row.document.extras+1)+' × 45 min/week including '+row.document.extras+' extra. ':'')+(row.document.breakdown?'Balance Learn included. '+row.document.breakdown:'A$'+(row.document.weekly+99)+' initially, then A$'+row.document.weekly+'/week. Minimum A$'+(row.document.weekly*12+99)+' across 12 weekly payments including onboarding.'),
        'On your own device, open the private link below to create or sign in to your Balance account using this email address. Verify your email and link your coaching to access your signed copy.',
        'https://balanceneurosciencefitness.com/coaching-setup#'+row.claim_token,
        ...(row.document.appointments?['Look for separate calendar invitations. If a time changed, open your signed agreement after setup to rebook at no charge.']:[]),
        'Keep this link private. If you already have an account, sign in instead of creating another one. If you need help or wish to cancel, email shannon@balanceneurosciencefitness.com.'].join('\n\n');
    const receipt=await send('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+key,
        'Content-Type':'application/json','Idempotency-Key':'guest-coaching-'+row.id},
        body:JSON.stringify({from,to:[row.email],subject:'Set up your Balance coaching',text})});
    if(!receipt.ok)fail();
    await query(path,{method:'PATCH',prefer:'return=minimal',body:{notified_at:new Date().toISOString()}});
    return null;
}
