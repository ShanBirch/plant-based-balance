'use strict';
// Optional, individual first-week bookings. The server checks availability again
// before issuing Stripe Checkout and after the verified first payment.
window.packageCalendar=function({getDoc,apply,reset}){
 const host=document.getElementById('package-calendar');
 const fmt=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Sydney',weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
 let revision=0;
 const cache=new Map();
 const read=kind=>{
  if(!cache.has(kind))cache.set(kind,fetch('/api/booking?source='+kind,{cache:'no-store'}).then(async r=>{
   const d=await r.json();
   if(!r.ok||!d.ok||!d.calendarConnected)throw Error();
   return d.dates.flatMap(day=>day.slots).filter(s=>Date.parse(s.end)+(kind==='member_local_pt'?900000:0)<=Date.now()+604800000);
  }));
  return cache.get(kind);
 };
 async function show(){
  const doc=getDoc(),rev=++revision;
  const kinds=[];
  if(doc.tier!=='voice'){
   for(let i=0;i<=Number(doc.extras||0);i++)kinds.push(['member_'+doc.tier+'_pt','PT '+(i+1)+' · 45 minutes',doc.preferred?.[i]]);
   kinds.push(['signed_checkin','Accountability check-in · 20 minutes',doc.checkinTime]);
  }
  if(doc.learn==='call')kinds.push(['learn_call','Learn coaching call · 60 minutes',doc.callTime]);
  host.hidden=!kinds.length;
  if(host.hidden)return;
  const box=host.querySelector('div'),status=host.querySelector('[role=status]');
  box.replaceChildren();status.textContent='Checking Shannon’s calendar…';
  const data=await Promise.all(kinds.map(([kind])=>read(kind).catch(()=>null)));
  if(rev!==revision)return;
  const occupied=(doc.appointments||[]).map(a=>({start:Date.parse(a.start),end:Date.parse(a.start)+60000*(a.kind==='signed_checkin'?20:a.kind==='member_zoom_pt'?45:60)}));
  let stale=false;
  kinds.forEach(([kind,title,current],i)=>{
   const label=document.createElement('label'),select=document.createElement('select');
   label.textContent=title;select.dataset.kind=kind;
   select.add(new Option(data[i]?.length?'Choose a time or book later':data[i]?'No times this week · book later':'Calendar unavailable · book later',''));
   for(const slot of data[i]||[]){
    const start=Date.parse(slot.start),end=Date.parse(slot.end)+(kind==='member_local_pt'?900000:0);
    if(start!==Date.parse(current)&&occupied.some(a=>start<a.end&&end>a.start))continue;
    select.add(new Option(fmt.format(new Date(start)),new Date(start).toISOString()));
   }
   if(current&&![...select.options].some(o=>o.value===current)){
    select.add(new Option('Unavailable · '+fmt.format(new Date(current)),current));stale=true;
   }
   select.value=current||'';
   label.append(select);box.append(label);
   select.onchange=async()=>{
    const all=[...box.querySelectorAll('select')];
    const times=all.filter(s=>s.dataset.kind.startsWith('member_')&&s.value).map(s=>s.value).sort();
    reset();status.textContent='Updating your agreement…';
    for(const el of all)el.disabled=true;
    try{
     await apply({times:times.join(','),checkin:all.find(s=>s.dataset.kind==='signed_checkin')?.value||'',call:all.find(s=>s.dataset.kind==='learn_call')?.value||''});
    }catch{
     status.textContent='Unable to update the agreement. Refresh times to try again.';
     host.querySelector('button').disabled=false;
    }
   };
  });
  document.querySelector('#sign button[type=submit]').disabled=stale;
  status.textContent=stale?'A selected time is no longer available. Choose another time or remove it before signing.':'';
 }
 host.querySelector('button').onclick=()=>{cache.clear();show()};
 return show;
};
