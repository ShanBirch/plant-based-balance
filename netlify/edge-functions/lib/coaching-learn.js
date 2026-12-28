const WEEK=604800;
const idOf=x=>typeof x==='string'?x:x?.id;

// Week one is a one-time Checkout line. Each subsequent Learn payment is a
// one-time invoice item on entry to weeks 2–10. No Learn price ever recurs.
export async function scheduleCoachingLearn(stripe,s,invoice,doc){
 if(!doc.learn||invoice.billing_reason!=='subscription_create')return;
 const m=s.metadata,amount=doc.learn==='call'?9000:doc.learn==='weekly'?3000:doc.learn==='upfront'?24900:0;
 const fail=()=>{throw Error('Learn billing requires review')};
 try{
  if(!amount||m.coaching_learn!==doc.learn||m.learn_weeks!=='10'||invoice.status!=='paid'||
     invoice.amount_paid!==doc.first*100||invoice.currency!=='aud'||invoice.livemode!==true||
     (invoice.subscription||invoice.parent?.subscription_details?.subscription)!==s.id||
     m.initial_amount_minor!==String(doc.first*100)||m.minimum_total_minor!==String(doc.minimum*100))fail();
  if(doc.learn==='upfront')return;
  const current=await stripe.subscriptions.retrieve(s.id);
  const base=current.items.data[0].price;
  if(current.status!=='active'||current.metadata.agreement_id!==m.agreement_id||current.livemode!==true||
     current.items.data.length!==1||base.unit_amount!==doc.weekly*100||base.currency!=='aud')fail();
  const schedules=stripe.coachingSchedules;
  let schedule=current.schedule?await schedules.retrieve(idOf(current.schedule)):null;
  if(schedule?.metadata?.learn_agreement===m.agreement_id)return;
  const start=current.start_date;
  // A delayed replay must never start another course or bill a missed week.
  if(!start||start+WEEK<=Date.now()/1000||current.cancel_at||current.cancel_at_period_end)return;
  const line=invoice.lines?.data?.find(l=>l.amount===amount&&l.quantity===1&&l.currency==='aud');
  const product=idOf(line?.pricing?.price_details?.product||line?.price?.product);
  if(!product)fail();
  schedule??=await schedules.create({from_subscription:s.id},'learn-attach-'+s.id);
  if(schedule.metadata?.learn_agreement===m.agreement_id)return;
  if(schedule.phases?.length!==1||schedule.current_phase?.start_date!==start||schedule.metadata?.balance_membership_change)fail();
  const phases=Array.from({length:10},(_,i)=>({
   start_date:start+i*WEEK,end_date:start+(i===9?12:i+1)*WEEK,
   items:[{price:base.id,quantity:1}],proration_behavior:'none',
   ...(i?{add_invoice_items:[{price_data:{currency:'aud',product,unit_amount:amount,tax_behavior:'inclusive'},quantity:1}]}:{})
  }));
  const result=await schedules.update(schedule.id,{end_behavior:'release',proration_behavior:'none',
   metadata:{learn_agreement:m.agreement_id},phases},'learn-ten-weeks-'+s.id);
  if(result.phases?.length!==10||result.metadata?.learn_agreement!==m.agreement_id)fail();
 }catch(error){error.balanceScheduleFailure=true;throw error}
}

// Keep the finite items when a client gives notice before week twelve.
export function finishLearnSchedule(schedule,subscription,end){
 if(!schedule.metadata?.learn_agreement||schedule.metadata.learn_agreement!==subscription.metadata.agreement_id||
    idOf(schedule.subscription)!==subscription.id||!schedule.current_phase)throw Error('Review Learn schedule');
 const remaining=schedule.phases.filter(p=>p.start_date>=schedule.current_phase.start_date);
 if(!remaining.length||end<remaining.at(-1).end_date)throw Error('Review Learn end date');
 const params=new URLSearchParams({end_behavior:'cancel',proration_behavior:'none'});
 remaining.forEach((p,i)=>{
  const prefix='phases['+i+']';
  params.set(prefix+'[start_date]',p.start_date);
  params.set(prefix+'[end_date]',i===remaining.length-1?end:p.end_date);
  params.set(prefix+'[items][0][price]',idOf(p.items[0].price));
  params.set(prefix+'[items][0][quantity]',1);
  params.set(prefix+'[proration_behavior]','none');
  // Current phase has already invoiced. Never re-add its one-off charge.
  if(i&&p.add_invoice_items?.length){
   params.set(prefix+'[add_invoice_items][0][price]',idOf(p.add_invoice_items[0].price));
   params.set(prefix+'[add_invoice_items][0][quantity]',1);
  }
 });
 return params;
}
