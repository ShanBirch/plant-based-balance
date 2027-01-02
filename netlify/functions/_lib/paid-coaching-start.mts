// The Stripe return is a short-lived capability for first-week scheduling only.
// Never return a customer, account, signed copy, meeting link or setup token.
export async function paidStart(req:Request,key:string,query:Function,book:Function,json:Function){
 const deny=()=>json(403,{expired:true}), wait=()=>json(202,{waiting:true});
 if(req.headers.get('origin')!=='https://balanceneurosciencefitness.com'||!key)return deny();
 const {session,seat,start}=await req.json() as any;
 if(typeof session!=='string'||!/^cs_live_[A-Za-z0-9]{15,160}$/.test(session))return deny();
 const response=await fetch('https://api.stripe.com/v1/checkout/sessions/'+session+'?expand[]=subscription&expand[]=invoice',
  {headers:{Authorization:'Bearer '+key},redirect:'error',cache:'no-store'});
 if(!response.ok)return response.status===404?deny():wait();
 const c=await response.json() as any,s=c.subscription,m=c.metadata,id=m?.agreement_id,invoice=c.invoice;
 if(c.id!==session||c.livemode!==true||c.mode!=='subscription'||!(/^[0-9a-f-]{36}$/).test(id))return deny();
 if(c.status!=='complete')return wait();
 if(c.payment_status!=='paid'){
  // The session capability can show a generic state only. Never expose an invoice URL or account details.
  if(invoice?.status==='void'||invoice?.status==='uncollectible'||['past_due','unpaid','canceled','incomplete_expired'].includes(s?.status))
   return json(402,{failed:true});
  return wait();
 }
 const now=Date.now()/1000,paid=invoice?.status_transitions?.paid_at;
 if(s?.livemode!==true||s.status!=='active'||s.pause_collection||s.metadata?.agreement_id!==id||s.customer!==c.customer||
    invoice?.livemode!==true||invoice.customer!==c.customer||invoice.billing_reason!=='subscription_create'||invoice.status!=='paid'||
    !(paid<=now+60&&paid>now-1800)||!(s.start_date>now-604800&&s.start_date<=paid+60)||!/^sub_[a-zA-Z0-9]+$/.test(s.id))return deny();
 const guest=m.guest_coaching==='v1';
 const [row]=await query((guest?'balance_guest_coaching':'balance_signed_coaching')+'?id=eq.'+id+
  '&select=signer,email,document,'+(guest?'session_id,paid_at,subscription_id,customer_id,closed,review':'user_id'));
 if(!row)return deny();
 if(guest){
  if(row.closed||row.review||row.session_id!==session)return deny();
  if(!row.paid_at)return wait();
  if(row.subscription_id!==s.id||row.customer_id!==s.customer)return deny();
 }else{
  if(!row.user_id||m.user_id!==row.user_id||s.metadata.user_id!==row.user_id)return deny();
  const [link]=await query('stripe_subscription_links?select=raw_summary,current_period_end&subscription_status=eq.active&user_id=eq.'+row.user_id+'&stripe_subscription_id=eq.'+s.id);
  if(link?.raw_summary?.agreement_id!==id||!(Date.parse(link.current_period_end)>Date.now()))return wait();
 }
 const d=row.document,paidEnd=(s.start_date+604800)*1000,end=Math.max(s.start_date*1000,d.firstMinutes===65&&d.tier==='local'?Date.parse('2027-01-04T00:00:00+11:00'):0)+604800000,amount=(d.first||d.weekly+99)*100;
 if(!['voice','zoom','local'].includes(d.tier)||d.termsVersion!==m.paid_agreement||d.style!==m.training_style||
   d.learn!==m.coaching_learn||Number(m.extra_pt_weekly||0)!==(d.extras||0)||m.balance_plan!=='standard_'+d.tier+'_coaching_weekly'||
   c.amount_total!==amount||c.currency!=='aud'||invoice.amount_paid!==amount||invoice.currency!=='aud')return deny();
 if(d.appointments?.length&&(await query('coaching_slot_holds?select=id&agreement_id=eq.'+id)).length)return wait();
 const rows=await query('balance_bookings?select=metadata,starts_at,calendar_event_id,status&metadata->>signed_agreement_id=eq.'+id);
 const services:any[]=[];
 function add(source:string,n:number,suffix:string,label:string){
  const prev=rows.find((b:any)=>b.status==='confirmed'&&(b.metadata.signed_support||b.metadata.signed_pt)===id+(suffix||(n>1?':'+n:'')));
  services.push({source,n,suffix,label,booked:prev?.starts_at,confirmed:!!prev?.calendar_event_id&&prev.status==='confirmed'});
 }
 if(d.tier!=='voice'){
  const mode=d.tier==='local'?'Face-to-face':'Zoom';
  if(d.firstMinutes===65)add('member_'+d.tier+'_first',1,'',mode+' · 65 min (20 min check-in then 45 min PT)');
  for(let n=d.firstMinutes===65?2:1;n<=1+(d.extras||0);n++)add('member_'+d.tier+'_pt',n,'',(n>1?'Extra '+(n-1)+' · ':'')+mode+' PT · 45 min');
  if(d.firstMinutes!==65)add('signed_checkin',1,':checkin','Accountability check-in · 20 min');
 }
 if(d.learn==='call')add('learn_call',1,':learn','Balance Learn call · 60 min');
 if(seat!==undefined){
  const item=services[seat];
  if(!Number.isInteger(seat)||!item||item.booked||typeof start!=='string'||!(Date.parse(start)>Date.now()&&Date.parse(start)<(item.suffix?paidEnd:end)))return json(409,{changed:true});
  if(d.firstMinutes===65&&!item.suffix){
   const first=services[0].booked;
   const local=d.tier==='local';
   const week=(iso:string)=>{
    const date=new Date(new Date(iso).toLocaleDateString('sv-SE',{timeZone:'Australia/Sydney'})+'T00:00:00Z');
    return date.getTime()-(date.getUTCDay()+6)%7*86400000;
   };
   if(Date.parse(start)+60000*((item.n===1?65:45)+(local?15:0))>end||
      (item.n>1&&(!first||week(start)!==week(first)||Date.parse(start)<Date.parse(first)+(local?80:65)*60000)))return json(409,{changed:true});
  }
  const request=new Request(req.url,{method:'POST',body:JSON.stringify({name:row.signer,email:row.email,source:item.source,startsAt:start,visitorTimeZone:'Australia/Sydney'})});
  const booked=await book(request,false,{id,count:item.n,seat:item.n,suffix:item.suffix,combined:d.firstMinutes===65&&!item.suffix});
  return booked.ok?json(201,{saved:true}):json(409,{changed:true});
 }
 return json(200,{guest,tier:d.tier,...(d.weeklyVoiceReview?{weeklyVoiceReview:true}:{}),end,paidEnd,services:services.map(({source,label,booked,confirmed})=>({source,label,booked,confirmed}))});
}
