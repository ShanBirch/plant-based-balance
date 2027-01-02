(()=>{
 try{sessionStorage.removeItem('balance.coaching.hold')}catch{}
 const main=document.querySelector('main'),storage='balance.firstWeek';
 let session=location.hash.slice(1),timer,showCalls=false,busy=false;
 history.replaceState(null,'',location.pathname);
 try{
  if(session)sessionStorage.setItem(storage,session);
  else session=sessionStorage.getItem(storage);
 }catch{}
 function clear(){
  session=null;clearTimeout(timer);main.replaceChildren();
  try{sessionStorage.removeItem(storage)}catch{}
 }
 document.getElementById('clear').onclick=()=>{clear();location.replace('/coaching')};
 window.addEventListener('pagehide',()=>{main.replaceChildren();clearTimeout(timer)});
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
 function add(parent,tag,text){
  const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;
 }
 const time=value=>new Date(value).toLocaleString('en-AU',{timeZone:'Australia/Sydney',weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
 async function check(details={}){
  const res=await fetch('/api/booking?mode=paid-start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session,...details}),cache:'no-store',redirect:'error'});
  return res.json();
 }
 function problem(){
  main.replaceChildren();add(main,'h1','Check your confirmation');
  add(main,'p','We couldn’t confirm your appointments here. Please don’t pay again. Check your email for setup or open your signed agreements after signing in. Contact Shannon if you need help.');
  add(main,'button','Check again').onclick=()=>load();
 }
 async function options(card,item,seat,end,first){
  const note=add(card,'p','Checking Shannon’s calendar…');
  try{
   const res=await fetch('/api/booking?source='+item.source,{cache:'no-store'});
   const data=await res.json();
   if(!data.ok||!data.calendarConnected)throw Error();
   const {draw,group,week,range}=window.sessionCalendar;
   const slots=data.dates.flatMap(d=>d.slots).filter(s=>Date.parse(s.end)+(item.source.startsWith('member_local')?900000:0)<=end&&Date.parse(s.start)>Date.now()&&
    (!first||(week(first)===week(s.start)&&Date.parse(s.start)>Date.parse(first))));
   note.remove();
   const grid=group(card,'session-grid');
   let selected='';
   const submit=add(card,'button','Confirm time');submit.disabled=true;submit.hidden=true;
   draw(grid,slots,(value,b)=>{
    selected=value;
    for(const el of grid.querySelectorAll('.booking-slot'))el.setAttribute('aria-pressed',String(el===b));
    submit.hidden=false;submit.disabled=false;submit.textContent='Confirm '+time(value);
   },range(item.source.startsWith('member_local'),end));
   grid.addEventListener('click',e=>{if(!e.target.closest('.booking-slot')){selected='';submit.hidden=true}});
   submit.onclick=async()=>{
    if(busy||!selected)return;
    busy=true;submit.disabled=true;submit.textContent='Confirming…';
    try{
     const result=await check({seat,start:selected});
     await load(0,result.saved?'':'That time couldn’t be confirmed. Check your appointments and choose an available time.');
    }catch{problem()}finally{busy=false}
   };
  }catch{note.textContent='Calendar unavailable. Try again shortly.';add(card,'button','Refresh times').onclick=()=>load()}
 }
 async function load(attempt=0,notice=''){
  clearTimeout(timer);
  if(!session)return problem();
  try{
   const data=await check();
   if(!session)return;
   main.replaceChildren();
   if(data.failed){
    add(main,'h1','Payment needs attention');
    add(main,'p','No booking is confirmed here. Check your email for Stripe’s payment instructions or contact Shannon to retry the existing invoice. Please don’t start another subscription.');
    add(main,'a','Contact Shannon').href='/contact';
    add(main,'button','Check payment again').onclick=()=>load();
    return;
   }
   if(data.waiting&&attempt>=12){
    add(main,'h1','Payment confirmation pending');
    add(main,'p','Australian bank debits can take up to two business days. Please don’t pay again. Check your email for confirmation. If the 35-minute hold expires, choose available times after payment clears.');
    add(main,'button','Check payment again').onclick=()=>load();
    return;
   }
   if(data.waiting&&attempt<12){
    add(main,'h1','Confirming your payment and times…');add(main,'p','You can stay here. Please don’t pay again.');
    timer=setTimeout(()=>load(attempt+1),2500);return;
   }
   if(!data.services){if(data.expired)clear();return problem()}
   add(main,'header','PAYMENT CONFIRMED');
   const online=data.tier==='voice',done=data.services.every(x=>x.booked);
   add(main,'h1',online&&!showCalls?'Welcome to Online Coaching':done?'Your first week':'Book your sessions');
   add(main,'p',data.guest?'Check your email for your private Balance setup link. Open it on your own device to access your coaching and signed agreement.':'You can find your signed agreement in your Balance account.');
   if(!data.guest)add(main,'a',online?'Set up Online Coaching':'Open Balance').href=online?'/online-coaching-welcome':'/dashboard';
   if(data.weeklyVoiceReview)add(main,'p','Shannon will review your data and send a weekly voice-note check-in in Balance. No extra booking is needed.');
   if(notice)add(main,'p',notice);
   if(online&&!showCalls){
    add(main,'p','Your weekly voice-note check-in doesn’t need an appointment.');
    if(data.services.length)add(main,'button',done?'View your Learn call':'Book your Learn call').onclick=()=>{showCalls=true;load()};
    return;
   }
   add(main,'p','Times are shown in Sydney time. Your sessions are included. No further payment is needed.');
   const pending=new Map();
   const first=data.services.find(s=>s.source.endsWith('_first'));
   add(main,'p',data.services.filter(s=>s.booked).length+' of '+data.services.length+' booked');
   data.services.forEach((item,seat)=>{
    const card=add(main,'article','');add(card,'h2',item.label);
    if(item.booked)add(card,'p',(item.confirmed?'Confirmed · ':'Calendar confirmation pending · ')+time(item.booked));
    else{
     const extra=first&&item.source.endsWith('_pt');
     if(extra&&!first.booked)add(card,'p','Book your 65-minute session first.');
     else if(!pending.has(item.source))pending.set(item.source,options(card,item,seat,item.source.startsWith('member_local')?data.end:data.paidEnd||data.end,extra?first.booked:null));
     else add(card,'p','Choose the previous PT session first.');
    }
   });
   if(data.services.some(x=>x.booked&&!x.confirmed))add(main,'button','Refresh confirmation').onclick=()=>load();
  }catch{problem()}
 }
 load();
})();
