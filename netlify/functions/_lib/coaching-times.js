const origin='https://balanceneurosciencefitness.com';
async function holdTimes(doc,id,until,query,send=fetch){
 if(!doc?.appointments?.length)return true;
 const existing=await query('coaching_slot_holds?agreement_id=eq.'+id+'&select=id,kind,seat,starts_at,expires_at&expires_at=gt.'+encodeURIComponent(new Date().toISOString()));
 if(existing?.length)return existing.length===doc.appointments.length&&doc.appointments.every(a=>existing.some(h=>h.kind===a.kind&&h.seat===a.seat&&Date.parse(h.starts_at)===Date.parse(a.start)&&Date.parse(h.expires_at)>=until*1000));
 const sources=[...new Set(doc.appointments.map(x=>x.kind))];
 const results=await Promise.all(sources.map(async kind=>{
  const res=await send(origin+'/api/booking?source='+kind,{redirect:'error',cache:'no-store'});
  if(!res.ok)return false;
  const d=await res.json();
  const slots=d.dates?.flatMap(day=>day.slots)||[];
  return d.ok&&d.calendarConnected&&doc.appointments.filter(a=>a.kind===kind).every(a=>slots.some(s=>Date.parse(s.start)===Date.parse(a.start)));
 }));
 if(!results.every(Boolean))return false;
 return await query('rpc/hold_coaching_slots',{method:'POST',body:{p_id:id,p_times:doc.appointments,p_until:new Date(until*1000).toISOString()}})===true;
}
module.exports={holdTimes};
