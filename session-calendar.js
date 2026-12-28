'use strict';
window.sessionCalendar=(()=>{
 const format=options=>new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Sydney',...options});
 const date=format({weekday:'short',day:'numeric',month:'short'}),time=format({hour:'numeric',minute:'2-digit'});
 const stamp=start=>date.format(new Date(start))+', '+time.format(new Date(start));
 function week(start){
  const day=new Date(new Date(start).toLocaleDateString('sv-SE',{timeZone:'Australia/Sydney'})+'T00:00:00Z');
  return day.getTime()-(day.getUTCDay()+6)%7*86400000;
 }
 function button(host,text,fn){
  const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=fn;host.append(b);return b;
 }
 function group(host,name){
  const el=document.createElement('div');el.className=name;host.append(el);return el;
 }
 const opening=Date.parse('2027-01-04T00:00:00+11:00');
 const day=86400000;
 function range(local,end,now=Date.now()){
  const start=local?Math.max(now,opening):now;
  const until=end||start+7*day;
  const first=new Date(new Date(start).toLocaleDateString('sv-SE',{timeZone:'Australia/Sydney'})+'T12:00:00+11:00').getTime();
  const last=new Date(new Date(until-1).toLocaleDateString('sv-SE',{timeZone:'Australia/Sydney'})+'T12:00:00+11:00').getTime();
  return {start,until,dates:Array.from({length:Math.max(0,1+Math.round((last-first)/day))},(_,i)=>new Date(first+i*day))};
 }
 function draw(host,slots,pick,period){
  host.replaceChildren();host.classList.add('session-grid');
  const days=new Map((period?.dates||[]).map(d=>[date.format(d),[]]));
  if(!slots.length&&!days.size){host.textContent='No matching times available. Refresh or contact Shannon to arrange this session.';return}
  for(const slot of slots){
   const key=date.format(new Date(slot.start));
   if(!days.has(key))days.set(key,[]);
   days.get(key).push(slot);
  }
  const keys=[...days.keys()],available=keys.filter(k=>days.get(k).length);
  const size=5;
  let current=available[0],page=Math.max(0,Math.floor(keys.indexOf(current)/size)*size);
  function move(n){
   page+=n*size;current=keys.slice(page,page+size).find(k=>days.get(k).length);render();
  }
  function render(){
   host.replaceChildren();
   const visible=keys.slice(page,page+size);
   const nav=group(host,'session-nav');
   const previous=button(nav,'‹ Prev',()=>move(-1));
   previous.disabled=!page;previous.setAttribute('aria-label','Previous dates');
   const caption=group(nav,'date-range');
   caption.textContent=visible[0].split(', ').pop()+' – '+visible.at(-1).split(', ').pop();
   const next=button(nav,'Next ›',()=>move(1));
   next.disabled=page+size>=keys.length;next.setAttribute('aria-label','Next dates');
   const dates=group(host,'shared-booking-dates');
   for(const key of visible){
    const b=button(dates,key.replace(', ','\n'),()=>{current=key;render()});
    b.className='booking-date-button';b.setAttribute('aria-pressed',String(current===key));
    b.disabled=!days.get(key).length;
    b.setAttribute('aria-label',key+(b.disabled?' · unavailable':''));
   }
   const list=days.get(current)||[];
   group(host,'date-hint').textContent=!available.length?'No matching times this week. Refresh or contact Shannon.':
    !list.length?'No times on these dates. Use the arrows to see other days.':
    available.length===1?'Only '+current+' is available for this session.':'Choose a date above. Grey dates are unavailable.';
   const times=group(host,'shared-booking-times');
   const append=slot=>{
    const b=button(times,time.format(new Date(slot.start)),()=>pick(new Date(slot.start).toISOString(),b));
    b.className='booking-slot';b.setAttribute('aria-label',stamp(slot.start));
   };
   list.slice(0,9).forEach(append);
   if(list.length>9)button(host,'Show all times',e=>{list.slice(9).forEach(append);e.currentTarget.remove()});
  }
  render();
 }
 return {draw,button,group,stamp,week,range};
})();
