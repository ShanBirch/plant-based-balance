// Signed-in purchases only. Guests receive their private linking email instead.
export async function memberWelcome({subscription:s,invoice,doc,email,query,env,send=fetch}){
 const m=s.metadata||{};
 if(m.balance_welcome!=='v1'||m.guest_coaching||!m.agreement_id||!doc||!email||
    s.status!=='active'||s.livemode!==true||invoice?.livemode!==true||invoice.status!=='paid'||
    invoice.billing_reason!=='subscription_create'||invoice.customer!==s.customer||
    (invoice.subscription||invoice.parent?.subscription_details?.subscription)!==s.id||
    invoice.currency!=='aud'||invoice.amount_paid!==(doc.first||doc.weekly+99)*100)return;
 const id=m.agreement_id;
 if((await query('coaching_welcome_sent?select=agreement_id&agreement_id=eq.'+encodeURIComponent(id))).length)return;
 const key=env.get('RESEND_API_KEY'),from=env.get('BOOKING_EMAIL_FROM');
 const fail=()=>{throw Object.assign(Error('Member confirmation needs retry'),{standardTextMembership:true})};
 if(!key||!from)fail();
 const text=[
  'Your first payment is confirmed. Welcome to Balance!',
  doc.title+' · '+doc.delivery,
  doc.breakdown||('A$'+(doc.weekly+99)+' paid including A$99 onboarding. A$'+doc.weekly+'/week. Minimum A$'+(doc.weekly*12+99)+' over 12 weekly payments.'),
  doc.clauses[0][1],
  ...(doc.learn?[doc.clauses.find(c=>c[0]==='Balance Learn')[1]]:[]),
  'Sign in with your Balance account to see your private signed agreement and manage your sessions.',
  'https://balanceneurosciencefitness.com/coaching-agreement?copies=1',
  ...(doc.appointments?['Look for a separate calendar invitation for each confirmed time. If a time became unavailable, choose another time at no extra cost.']:[]),
  'For help or cancellation, contact shannon@balanceneurosciencefitness.com.'
 ].join('\n\n');
 const result=await send('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':'member-coaching-'+id},
  body:JSON.stringify({from,to:[email],subject:'Your Balance coaching payment is confirmed',text})});
 if(!result.ok)fail();
 await query('coaching_welcome_sent?on_conflict=agreement_id',{method:'POST',prefer:'resolution=ignore-duplicates,return=minimal',body:{agreement_id:id}});
}
