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
 function draw(host,slots,pick){
  host.replaceChildren();host.classList.add('session-grid');
  if(!slots.length){host.textContent='No matching times available. Refresh or contact Shannon to arrange this session.';return}
  const days=new Map();
  for(const slot of slots){
   const key=date.format(new Date(slot.start));
   if(!days.has(key))days.set(key,[]);
   days.get(key).push(slot);
  }
  const keys=[...days.keys()];
  let page=0,current=keys[0];
  function render(){
   host.replaceChildren();
   const dates=group(host,'shared-booking-dates');
   for(const key of keys.slice(page,page+5)){
    const b=button(dates,key.replace(', ','\n'),()=>{current=key;render()});
    b.className='booking-date-button';b.setAttribute('aria-pressed',String(current===key));
   }
   if(keys.length>5){
    const nav=group(host,'session-nav');
    if(page)button(nav,'Earlier dates',()=>{page-=5;current=keys[page];render()});
    if(page+5<keys.length)button(nav,'Later dates',()=>{page+=5;current=keys[page];render()});
   }
   const times=group(host,'shared-booking-times'),list=days.get(current);
   const append=slot=>{
    const b=button(times,time.format(new Date(slot.start)),()=>pick(new Date(slot.start).toISOString(),b));
    b.className='booking-slot';b.setAttribute('aria-label',stamp(slot.start));
   };
   list.slice(0,9).forEach(append);
   if(list.length>9)button(host,'Show all times',e=>{list.slice(9).forEach(append);e.currentTarget.remove()});
  }
  render();
 }
 return {draw,button,group,stamp,week};
})();
