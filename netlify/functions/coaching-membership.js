const {holdTimes}=require('./_lib/coaching-times');
const {guestCheckout,claimGuest,ORIGIN,checkoutVersion}=require('./_lib/guest-coaching');
const {testKey,hostedPreview}=require('./_lib/coaching-practice');
const {local,learnItems,ptPackage,documentFor,validInk}=require('./_lib/coaching-agreement');
const {supabaseQuery:query}=require('./_lib/client-context');
const Stripe=require('./_lib/stripe-checkout-client');
const {randomUUID}=require('node:crypto');
const plans=require('../../lib/coaching-memberships.json');
const money=n=>(n/100).toFixed(2);
function terms(p){
 if(p.onboarding){
  const support=p.calls?'65-minute Zoom appointment (20-minute check-in then 45 min PT) plus a weekly voice-note check-in reviewing your data':'voice-note check-in';
  return `AUD${money(p.amount)} weekly + AUD99 once for onboarding. AUD${money(p.amount+p.onboarding)} today including week one. Minimum 12 weekly payments (AUD${money(p.amount*p.minimumWeeks+p.onboarding)} total including GST). Then weekly until cancelled, no extra notice. Includes a meal plan, training updates and a weekly ${support}. Learn is separate.`;
 }
 return `AUD${money(p.amount)} every week. Three-month initial minimum of 13 weekly payments (AUD${money(p.amount*13)} including GST). No upfront fee. ${p.renewal==='fixed'?'Ends after the initial term.':'Then weekly until cancelled; no additional notice period.'} Includes a meal plan, weekly programme updates and one weekly ${p.checkinFormat==='text'?'text':'voice-note'} check-in${p.calls?' plus one 45-minute Zoom PT session each week':''}. Course access is separate.`;}
const reply=(statusCode,body)=>({statusCode,headers:{'Content-Type':'application/json','Cache-Control':'no-store'},body:JSON.stringify(body)});
exports.handler=async event=>{
 if(!['GET','POST'].includes(event.httpMethod))return reply(405,{error:'Method not allowed'});
 const params=event.queryStringParameters||{};
 // A random agreement ID can only reveal the remaining hold, never client or payment data.
 if(event.httpMethod==='POST'&&params.hold==='1'){
  const id=event.body||'';
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id))return reply(400,{});
  try{
   const rows=await query('coaching_slot_holds?select=expires_at&agreement_id=eq.'+id+'&order=expires_at.asc&limit=1');
   return reply(200,{now:Date.now(),until:Date.parse(rows?.[0]?.expires_at)||null});
  }catch{return reply(503,{})}
 }
 if(event.httpMethod==='GET'&&params.preview==='1'){
  const times=params.times?params.times.split(','):[];
  const document=documentFor(params.tier,params.style,params.extras===undefined?0:/^[0-4]$/.test(params.extras)?Number(params.extras):-1,params.learn,times,params.checkin,params.call);
  return document?reply(200,{document,...(params.choices==='1'?{choices:Object.fromEntries(['none','weekly','upfront','call'].map(option=>[option,(params.tier==='voice'?[0]:[0,1,2,3,4]).map(n=>documentFor(params.tier,params.style,n,option,times,params.checkin,option==='call'?params.call:undefined))]))}:{}),...(params.practice==='1'?{testCheckoutConfigured:!!testKey(process.env)}:{})}):reply(400,{error:'Choose a training style.'});
 }
 const authorization=event.headers?.authorization||event.headers?.Authorization||'';
 if(params.guest!=null){
  if(params.guest!=='1'||authorization||event.httpMethod!=='POST'||params.practice!=null||
     (event.headers?.origin||event.headers?.Origin)!==ORIGIN)return reply(403,{error:'Open checkout from Balance.'});
  if(!event.body||event.body.length>110000)return reply(400,{error:'Please clear and sign again.'});
  try{return await guestCheckout({event,query,reply,stripe:new Stripe(process.env.STRIPE_SECRET_KEY,{apiVersion:checkoutVersion})});}
  catch{return reply(503,{error:'Unable to open checkout. Retry on this device or contact Shannon before paying again.'});}
 }
 if(!/^Bearer \S+$/i.test(authorization))return reply(401,{error:'Please sign in.'});
 let uid,lease;
 try{
  const auth=await fetch(process.env.SUPABASE_URL+'/auth/v1/user',{headers:{Authorization:authorization,apikey:process.env.SUPABASE_SERVICE_ROLE_KEY||process.env.SUPABASE_SERVICE_KEY}});
  if(!auth.ok)return reply(401,{error:'Please sign in again.'});const user=await auth.json();uid=user.id;if(!uid||user.is_anonymous)return reply(401,{error:'Use your own member account.'});
  if(event.httpMethod==='GET'&&params.copies==='1'){
   const copies=await query('balance_signed_coaching?user_id=eq.'+encodeURIComponent(uid)+'&order=signed_at.desc&limit=10');
   const active=await query('stripe_subscription_links?select=raw_summary&user_id=eq.'+encodeURIComponent(uid)+'&subscription_status=eq.active&current_period_end=gt.'+encodeURIComponent(new Date().toISOString()));
   const paidIds=(active||[]).map(x=>x.raw_summary?.agreement_id).filter(id=>/^[a-f0-9-]{36}$/.test(id));
   const appointments=paidIds.length?await query('balance_bookings?select=starts_at,calendar_event_id,metadata&status=eq.confirmed&metadata->>signed_agreement_id=in.('+paidIds.join(',')+')'): [];
   return reply(200,{copies,paidIds,booked:(appointments||[]).map(b=>({id:b.metadata.signed_agreement_id,start:b.starts_at,confirmed:!!b.calendar_event_id}))});
  }
  const profile=(await query(`users?id=eq.${encodeURIComponent(uid)}&select=id,is_test_account,subscription_plan,subscription_status,stripe_customer_id&limit=1`))?.[0];if(!profile)return reply(409,{error:'Your account could not be loaded.'});
  if(event.httpMethod==='GET'&&params.accountMode==='1')return reply(200,{isTest:!!profile.is_test_account});
  if(params.practice!=null){
   if(params.practice!=='1'||event.httpMethod!=='POST'||profile.is_test_account!==true||
      (event.headers?.origin||event.headers?.Origin)!=='https://balanceneurosciencefitness.com')return reply(403,{error:'Preview unavailable.'});
   const {tier,style,requestId,extras,learn,times,call}=JSON.parse(event.body||'{}');
   let reason;
   const unavailable=label=>{reason=label;return null};
   const url=await hostedPreview({env:process.env,doc:documentFor(tier,style,extras,learn,times?String(times).split(','):[],'',call),requestId,unavailable}).catch(()=>unavailable('connection'));
   return reply(200,{url,practice:true,reason,...(url?{verifiedTest:true}:{})});
  }
  if(profile.is_test_account&&event.httpMethod==='POST')return reply(409,{error:'Test accounts can preview memberships but cannot make live purchases.'});
  const stripe=new Stripe(process.env.STRIPE_SECRET_KEY,{apiVersion:checkoutVersion});
  if(params.claim!=null){
   if(params.claim!=='1'||event.httpMethod!=='POST'||(event.headers?.origin||event.headers?.Origin)!==ORIGIN)return reply(403,{error:'Open your private setup link.'});
   return await claimGuest({event,query,reply,stripe,user});
  }
  const [links,free,relationship,freeHistory]=await Promise.all([query(`stripe_subscription_links?user_id=eq.${uid}&subscription_status=in.(active,trialing,past_due,unpaid,incomplete,paused)&select=stripe_subscription_id&limit=100`),query(`balance_free_starters?user_id=eq.${uid}&revoked_at=is.null&ends_at=gt.${encodeURIComponent(new Date().toISOString())}&select=ends_at&limit=1`),query(`coach_clients?client_id=eq.${uid}&select=id&limit=1`),query(`balance_free_starters?user_id=eq.${uid}&revoked_at=is.null&select=ends_at&limit=1`)]);
  let subscriptions=[];
  if(profile.stripe_customer_id){const listed=await stripe.subscriptions.list(profile.stripe_customer_id);subscriptions=(listed.data||[]).filter(s=>['active','trialing','past_due','unpaid','incomplete','paused'].includes(s.status));if(listed.has_more)throw Error('Your memberships need a billing review.');}
  const customerHasSubscriptions=!!subscriptions.length;
  subscriptions=subscriptions.filter(s=>!s.metadata?.user_id||s.metadata.user_id===uid);
  const hasBilling=customerHasSubscriptions||!!links?.length||['active','trialing','paid','paying','past_due','unpaid'].includes(profile.subscription_status);
  for(const s of subscriptions){if(s.schedule){const schedule=await stripe.subscriptionSchedules.retrieve(typeof s.schedule==='string'?s.schedule:s.schedule.id);if(schedule.metadata?.balance_membership_change==='website_v1')s.balanceScheduled={name:schedule.metadata.target_name,effectiveAt:Number(schedule.metadata.effective_at)};}}
  const canBuy=!profile.is_test_account&&!hasBilling&&(!relationship?.length||!!freeHistory?.length);
  const catalog=plans.map(p=>({...p,terms:terms(p),ready:p.renewal!=='pending'}));
  if(event.httpMethod==='GET')return reply(200,{catalog,current:{plan:profile.subscription_plan,status:profile.subscription_status,freeUntil:free?.[0]?.ends_at||null},subscriptions:subscriptions.sort((a,b)=>Number(!!b.metadata?.agreement_id)-Number(!!a.metadata?.agreement_id)).map(s=>({id:s.id,signedPt:!!s.metadata?.agreement_id,learn:s.metadata?.coaching_learn,learnUntil:s.metadata?.coaching_learn?Number(s.start_date)+(s.metadata.learn_weeks==='12'?12:10)*604800:null,weeklyVoiceReview:s.metadata?.weekly_voice_review==='included',combinedPt:s.metadata?.pt_terms==='first65',ptCount:s.metadata?.extra_pt_weekly?Number(s.metadata.calls_per_week):null,ptCheckin:s.status==="active"&&s.metadata?.commitment_weeks==="12"&&["standard_local_coaching_weekly","standard_zoom_coaching_weekly","zoom_pt_1_weekly"].includes(s.metadata?.balance_plan),plan:s.metadata?.balance_plan,name:s.metadata?.extra_pt_weekly?(s.metadata.balance_plan==='standard_local_coaching_weekly'?'Face-to-face':'Zoom')+' PT · '+s.metadata.calls_per_week+' sessions/week':plans.find(p=>p.plan===s.metadata?.balance_plan)?.name||s.items?.data?.[0]?.price?.nickname||(s.metadata?.balance_plan||'Your existing membership').replaceAll('_',' '),amount:s.items?.data?.[0]?.price?.unit_amount,currency:s.items?.data?.[0]?.price?.currency,interval:s.items?.data?.[0]?.price?.recurring?.interval,scheduled:s.balanceScheduled||null,status:s.status})),canBuy,isTest:!!profile.is_test_account,hasBilling});
  const body=JSON.parse(event.body||'{}'),p=body.tier==='local'?local:plans.find(p=>p.key===body.tier);
  if(!p||p.renewal==='pending')return reply(409,{error:'This membership is not ready for purchase yet.'});
  if(!canBuy)return reply(409,{error:profile.is_test_account?'Test accounts can preview memberships but cannot make live purchases.':'Review your existing membership before buying another plan.'});
  if(body.paidAgreement!==true||body.termsVersion!==p.termsVersion)return reply(400,{error:'Please review and agree to this plan’s price and terms.'});
  const origin=event.headers?.origin||event.headers?.Origin;if(!['https://balanceneurosciencefitness.com','https://future-balance.netlify.app','https://plantbased-balance.org','https://www.plantbased-balance.org'].includes(origin))return reply(403,{error:'Open checkout from Balance.'});
  let signed;
  if(p.onboarding){
   const doc=documentFor(p.key,body.style,body.extras,body.learn,body.document?.preferred,body.document?.checkinTime,body.document?.callTime);
   if(!doc||!user.email||!user.email_confirmed_at||!body.electronicConsent||body.electronicConsent!==true||
      JSON.stringify(doc)!==JSON.stringify(body.document)||!validInk(body.signature)||
      typeof body.signer!=='string'||body.signer.trim().length<2||body.signer.length>120||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(body.requestId||'')){
    return reply(400,{error:'Use a verified email and sign the current agreement before paying.'});
   }
   signed={id:body.requestId,user_id:uid,signer:body.signer.trim(),email:user.email,document:doc,signature:body.signature};
  }
  // The local plan uses an inline price. Verify the shared Balance PT SKU in this Stripe account before issuing a link.
  const reference=p.key==='local'?plans.find(item=>item.key==='zoom'):p;
  if(reference.price){
  const price=await stripe.prices.retrieve(reference.price);
  if(!price.active||price.product!==reference.product||price.unit_amount!==p.amount||price.currency!=='aud'||price.tax_behavior!=='inclusive'||price.recurring?.interval!=='week'||price.recurring.interval_count!==1)throw Error('This price needs a review.');
  }
  lease=randomUUID();const locked=await query('rpc/claim_coaching_checkout',{method:'POST',body:{p_user_id:uid,p_lease:lease}});if(!locked?.claimed)return reply(409,{error:'A checkout is already opening. Please try again shortly.'});
  if(user.email){
   const pending=await query('balance_guest_coaching?select=id&closed=eq.false&or=(session_id.not.is.null,paid_at.not.is.null,review.eq.true,expires_at.gt.'+encodeURIComponent(new Date().toISOString())+')&email=eq.'+encodeURIComponent(user.email.trim().toLowerCase())+'&limit=1');
   if(pending?.length)return reply(409,{error:'You have a guest checkout in progress. Use your original device or check your email for setup instructions.'});
  }
  if(locked.session_id){const previous=await stripe.checkout.sessions.retrieve(locked.session_id);if(previous.status==='complete')return reply(409,{error:'Your previous purchase is being confirmed. Please refresh your membership.'});if(previous.status==='open'&&signed&&previous.metadata?.agreement_id===signed.id){
    const existing=await query('balance_signed_coaching?user_id=eq.'+uid+'&id=eq.'+signed.id);
    if(existing?.[0]?.document?.version!==signed.document.version||existing[0].document.style!==body.style||existing[0].document.tier!==p.key||existing[0].document.extras!==signed.document.extras||existing[0].document.learn!==signed.document.learn||String(existing[0].document.preferred)!==String(signed.document.preferred)||existing[0].document.callTime!==signed.document.callTime||existing[0].document.checkinTime!==signed.document.checkinTime)return reply(409,{error:'Review your saved agreement.'});
    return reply(200,{url:previous.url,signed:existing[0],...(signed.document.appointments?.length?{hold:signed.id}:{})});
  }
  if(previous.status==='open')await stripe.checkout.sessions.expire(previous.id);}
  if(signed){
   let saved;
   try {saved=await query('balance_signed_coaching',{method:'POST',body:signed});}
   catch(error){
    if(error.sqlstate!=='23505')throw error;
    saved=await query('balance_signed_coaching?user_id=eq.'+uid+'&id=eq.'+signed.id);
    const prior=saved?.[0];
    if(!prior||prior.signer!==signed.signer||prior.email!==signed.email||prior.document?.version!==signed.document.version||
       prior.document.termsVersion!==p.termsVersion||prior.document.style!==body.style||prior.document.extras!==signed.document.extras||prior.document.learn!==signed.document.learn||String(prior.document.preferred)!==String(signed.document.preferred)||prior.document.callTime!==signed.document.callTime||prior.document.checkinTime!==signed.document.checkinTime||
       JSON.stringify(prior.signature)!==JSON.stringify(signed.signature))return reply(409,{error:'Please clear your signature and sign again.'});
   }
   if(!saved?.[0]?.signed_at)throw Error('Signature was not saved');
   signed=saved[0];
  }
  const metadata={...(signed?{balance_welcome:'v1',agreement_id:signed.id,training_style:signed.document.style}:{}),user_id:uid,balance_plan:p.plan,balance_product:'standard_'+p.key+'_coaching',checkin_format:p.checkinFormat,checkins_per_week:'1',calls_per_week:String(p.calls),meal_plan:'included',programme_updates:'weekly',commitment_weeks:String(p.minimumWeeks),commitment_label:p.minimumWeeks+' weekly payments',...(p.onboarding?{onboarding_minor:String(p.onboarding),initial_amount_minor:String(p.amount+p.onboarding),minimum_total_minor:String(p.amount*p.minimumWeeks+p.onboarding)}:{}),cancellation_notice_days:p.key==='local'?'30':'0',paid_agreement:p.termsVersion,terms_version:p.termsVersion,renewal_policy:p.renewal,acquisition_lane:'standard_membership',outreach_enrolment:'none'};
  const native=/FitGotchi-Native/i.test(event.headers?.['user-agent']||event.headers?.['User-Agent']||'');
  const onlineCoachingSignup = p.key === 'voice' && ['website_online_coaching','website_coaching'].includes(body.source);
  if (onlineCoachingSignup) metadata.signup_source = 'website_online_coaching';
  const successPath = signed?'/coaching-start#{CHECKOUT_SESSION_ID}':onlineCoachingSignup ? '/online-coaching-welcome.html' : '/dashboard.html?membership=complete';
  const cancelPath = onlineCoachingSignup ? '/online-coaching.html' : '/dashboard.html?membership=cancelled';
  const mainItem=p.price?{price:p.price,quantity:1}:{quantity:1,price_data:{currency:'aud',unit_amount:p.amount,tax_behavior:'inclusive',recurring:{interval:'week'},product_data:{name:'Balance · Snap Fitness Tweed South PT',description:'65 minutes each week (20-minute accountability check-in then 45 minutes of PT)'}}};
  const expires=Math.floor(Date.now()/1000)+2100;
  if(signed?.document.appointments&&!await holdTimes(signed.document,signed.id,expires,query))return reply(409,{error:'A selected time is no longer available. Refresh times or remove the selection and sign again.'});
  const session=await stripe.checkout.sessions.create({mode:'subscription',...(signed?{allowed_payment_method_types:['card','au_becs_debit']}:{}),...(signed?.document.appointments?{expires_at:expires}:{}),line_items:[ptPackage(signed?.document,metadata,mainItem),...(p.onboarding?[{quantity:1,price_data:{currency:'aud',unit_amount:p.onboarding,tax_behavior:'inclusive',product_data:{name:'Balance coaching onboarding (once)'}}}]:[]),...learnItems(signed?.document,metadata)],...(profile.stripe_customer_id?{customer:profile.stripe_customer_id}:{customer_email:user.email}),client_reference_id:uid,success_url:origin+(native&&!signed?'/checkout-return.html?status=complete':successPath),cancel_url:origin+(native?'/checkout-return.html?status=cancelled':cancelPath),metadata,subscription_data:{metadata},...(signed?{}:{custom_text:{submit:{message:terms(p)}}}),integration_identifier:'balance_in_app_coaching_rqmvptna'},{idempotencyKey:'balance-coaching:'+uid+':'+(signed?.id||lease)});
  if((signed?.document.extras||signed?.document.learn)&&(session.amount_total!==Number(metadata.initial_amount_minor)||session.currency!=='aud'||session.livemode!==true))throw Error('Incorrect package');
  if(!session.url?.startsWith('https://checkout.stripe.com/'))throw Error('Checkout could not open.');
  await query('rpc/finish_coaching_checkout',{method:'POST',body:{p_user_id:uid,p_lease:lease,p_session_id:session.id}});lease=null;return reply(200,{url:session.url,signed,...(signed?.document.appointments?.length?{hold:signed.id}:{})});
 }catch{return reply(503,{error:'Membership could not be confirmed. Please retry. No new payment has been confirmed.'});}
 finally{if(uid&&lease)await query('rpc/finish_coaching_checkout',{method:'POST',body:{p_user_id:uid,p_lease:lease,p_session_id:null}}).catch(()=>{});}
};
exports.terms=terms;
