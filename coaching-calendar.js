'use strict';
window.packageCalendar=function({getDoc,apply,reset}){
 const host=document.getElementById('package-calendar'),box=host.querySelector('div'),status=host.querySelector('[role=status]'),refresh=host.querySelector('button');
 const {draw,button,group,stamp,week,range}=window.sessionCalendar;
 let revision=0,chooseCall=false,pending=false;
 const cache=new Map();
 const read=kind=>{
  if(!cache.has(kind))cache.set(kind,fetch('/api/booking?source='+kind,{cache:'no-store'}).then(async r=>{
   const d=await r.json();
   if(!r.ok||!d.ok||!d.calendarConnected)throw Error();
   const local=kind.startsWith('member_local'),period=range(local);
   return d.dates.flatMap(day=>day.slots).filter(s=>Date.parse(s.start)>=period.start&&Date.parse(s.end)+(local?900000:0)<=period.until);
  }));
  return cache.get(kind);
 };
 async function show(){
  const doc=getDoc(),rev=++revision,pt=doc.tier!=='voice',call=doc.learn==='call',times=doc.preferred||[];
  const count=pt?1+(doc.extras||0):0,total=count+Number(call),picked=times.length+Number(!!doc.callTime);
  host.hidden=!total;
  if(host.hidden)return;
  box.replaceChildren();status.textContent='';
  const items=doc.appointments||[];
  const save=async(values,learn)=>{
   if(pending)return;
   pending=true;reset();status.textContent='Updating your agreement…';
   try{await apply({times:values.sort().join(','),call:learn||''})}
   catch{status.textContent='Refresh times to try again.'}
   finally{pending=false}
  };
  group(box,'session-count').textContent=picked+' of '+total+' selected · Sydney time';
  const chosen=group(box,'session-actions');
  for(const a of items){
   const learn=a.kind==='learn_call';
   const label=learn?'Learn · 60 min':a.seat===1?'Check-in + PT · 65 min':'Extra PT · 45 min';
   button(chosen,label+' · '+stamp(a.start)+' · Change date or remove',()=>{
    chooseCall=learn;
    save(learn?[...times]:a.seat===1?[]:times.filter(t=>t!==a.start),learn?'':doc.callTime);
   }).title=(!learn&&a.seat===1&&times.length>1)?'Clear all PT times':'Remove this time';
  }
  if(items.length>1)button(chosen,'Clear all',()=>save([],''));
  if(times.length>1)group(box,'session-hint').textContent='Removing the first appointment clears the later PT times too.';
  const needPT=times.length<count,needCall=call&&!doc.callTime;
  if(!needCall)chooseCall=false;
  else if(!needPT)chooseCall=true;
  const next=needPT?'member_'+doc.tier+(times.length?'_pt':'_first'):'';
  const kind=chooseCall?'learn_call':next;
  const label=times.length?'Extra PT · 45 min':'Check-in + PT · 65 min';
  if(needPT&&needCall){
   const tabs=group(box,'session-actions');
   for(const [text,learn] of [[label,false],['Learn call · 60 min',true]])
    button(tabs,text,()=>{chooseCall=learn;show()}).setAttribute('aria-pressed',String(learn===chooseCall));
  }else if(kind)group(box,'session-focus').textContent=chooseCall?'Learn call · 60 min':label;
  const grid=group(box,'session-grid');
  if(kind)grid.textContent='Checking Shannon’s calendar…';
  const data=new Map(await Promise.all([...new Set([...items.map(x=>x.kind),kind].filter(Boolean))].map(async k=>[k,await read(k).catch(()=>null)])));
  if(rev!==revision)return;
  const stale=items.some(a=>!data.get(a.kind)?.some(s=>Date.parse(s.start)===Date.parse(a.start)));
  document.querySelector('#sign button[type=submit]').disabled=stale;
  if(stale)status.textContent='A selected time is unavailable. Remove it or refresh before signing.';
  if(!kind)return;
  if(!data.get(kind)){grid.textContent='Calendar unavailable. You can book after joining.';return}
  const occupied=items.map(a=>({start:Date.parse(a.start),end:Date.parse(a.start)+60000*({member_local_first:80,member_zoom_first:65,member_zoom_pt:45}[a.kind]||60)}));
  const slots=data.get(kind).filter(slot=>{
   const start=Date.parse(slot.start),end=Date.parse(slot.end)+(kind.startsWith('member_local')?900000:0);
   if(!chooseCall&&times.length&&(start<Date.parse(times[0])||week(slot.start)!==week(times[0])))return false;
   return !occupied.some(a=>start<a.end&&end>a.start);
  });
  draw(grid,slots,start=>save(chooseCall?[...times]:[...times,start],chooseCall?start:doc.callTime),range(kind.startsWith('member_local')));
 }
 refresh.onclick=()=>{cache.clear();show()};
 return show;
};
