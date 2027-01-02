(function(w){
    'use strict';
    const tz='Australia/Sydney';
    const format=(date,options)=>new Date(date).toLocaleString('en-AU',{timeZone:tz,...options});
    const dateKey=date=>new Date(date).toLocaleDateString('sv-SE',{timeZone:tz});
    const time=date=>format(date,{hour:'numeric',minute:'2-digit'});
    const label=date=>format(date,{weekday:'short',day:'numeric',month:'short'})+' · '+time(date)+' NSW';
    const owner=()=>!w.guestMode && !w.isAdminViewing && !w.currentUser?.is_anonymous && w.currentUser?.id;
    let uid, sessions=[], loaded=0, generation=0, dialog, pending=false;
    const current=()=>uid && owner()===uid;
    const visits=date=>current()?sessions.filter(s=>!s.credit && dateKey(s.starts_at)===date):[];
    function element(parent,tag,text,action){
        const node=document.createElement(tag);
        node.textContent=text;
        if(action){ node.type='button'; node.onclick=action; }
        parent.append(node);
        return node;
    }
    async function api(action,visit,start){
        const account=uid;
        const {data}=await w.supabaseClient.auth.getSession();
        if(!account || owner()!==account || data.session?.user?.id!==account) throw Error();
        const response=await fetch('/api/booking?mode=snap-sessions',{
            method:'POST',headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},
            body:JSON.stringify({action,id:visit?.id,expected:visit?.starts_at,credit:visit?.credit,start})
        });
        if(!response.ok || owner()!==account) throw Error();
        return response.json();
    }
    const isCoach=()=>owner()==='00a6605e-8edb-4917-85ba-24a23f179059';
    function previewLink(){
        const host=document.getElementById('snap-coach-preview');
        if(!host)return;
        host.replaceChildren();
        if(isCoach()){
            const btn=element(host,'button','View client booking calendar',()=>open({preview:true,minutes:45}));
            btn.className='snap-visit';
        }
    }
    // Only public availability enters the preview. It never reads or posts a member visit.
    async function previewSlots(minutes){
        const source=minutes===65?'member_local_first':'member_local_pt';
        const response=await fetch('/api/booking?source='+source,{cache:'no-store'});
        const data=await response.json();
        if(!response.ok||!data.calendarConnected||!data.ok)throw Error();
        return data.dates.flatMap(d=>d.slots.map(s=>s.start));
    }
    function refresh(force=false){
        if(owner()!==uid){
            uid=owner(); generation++; sessions=[]; loaded=0; pending=false;
            dialog?.close();
            document.querySelectorAll('.snap-visit').forEach(node=>node.remove());
        }
        previewLink();
        if(!uid || !w.supabaseClient?.auth || pending || (!force && Date.now()-loaded<60000)) return;
        pending=true;
        const seq=++generation;
        api('list').then(result=>{
            if(seq!==generation || !current()) return;
            const changed=sessions.length || result.sessions.length;
            sessions=result.sessions;
            loaded=Date.now();
            if(sessions.some(v=>v.syncing)) setTimeout(()=>{if(seq===generation && current()) refresh(true);},60000);
            if(changed || force){
                w.renderWeeklyCalendar?.();
                if(document.getElementById('monthly-calendar')?.style.display==='block') w.renderMonthlyCalendar?.();
            }
        }).catch(()=>{if(seq===generation && (force || sessions.length)) w.showToast?.('Refresh Calendar to check your PT bookings.');})
          .finally(()=>{if(seq===generation) pending=false;});
    }
    function button(parent,v,workout){
        const btn=element(parent,'button','',()=>open(v,workout));
        btn.className='snap-visit';
        element(btn,'strong',v.credit?'Rebook your PT session':'PT with Shannon');
        element(btn,'span',v.credit?'Use by '+format(Date.parse(v.week_end)-1,{weekday:'long',day:'numeric',month:'short'}):label(v.starts_at));
        element(btn,'small','Snap Fitness Tweed South');
    }
    function extras(waiting){
        const box=document.getElementById('snap-upcoming');
        if(!box) return;
        box.replaceChildren();
        if(!current()) return;
        const now=new Date();
        now.setDate(now.getDate()-(now.getDay()+6)%7);
        const week=Array.from({length:7},(_,i)=>{const d=new Date(now); d.setDate(d.getDate()+i); return d.toLocaleDateString('sv-SE');});
        for(const v of sessions) if(waiting || v.credit || !week.includes(dateKey(v.starts_at))) button(box,v);
    }
    function renderDay(parent,date,workout){
        const rows=visits(date);
        for(const v of rows) button(parent,v,workout);
        return !!rows.length;
    }
    function open(v,workout){
        if(!current() || (v.preview?!isCoach():!sessions.includes(v))) return;
        dialog?.close();
        const modal=dialog=document.createElement('dialog');
        modal.className='snap-manage';
        modal.setAttribute('aria-label','Manage Snap Fitness session');
        document.body.append(modal);
        const header=element(modal,'header','');
        element(header,'strong',v.preview?'Client preview':v.credit?'Rebook PT':'PT with Shannon');
        element(header,'button',v.preview?'Back to coach':'Close',()=>modal.close());
        const body=element(modal,'div','');
        body.className='snap-body';
        const active=()=>current() && modal.open && dialog===modal;
        function screen(title){
            body.replaceChildren();
            element(body,'h3',title);
            body.scrollTop=0;
        }
        function message(){
            if(v.preview)return;
            element(body,'button','Message Shannon',()=>{modal.close();w.openMessageInbox?.();});
        }
        function main(){
            if(v.preview){
                screen('Book your sessions');
                element(body,'p','Live availability at Tweed South · NSW time. Preview only. No bookings or changes will be made.');
                for(const [name,minutes] of [['First session · 65 min',65],['Extra session · 45 min',45],['Reschedule · example only',45]])
                    element(body,'button',name,()=>{v.minutes=minutes;v.example=name.startsWith('Reschedule');slots();});
                return;
            }
            screen(v.credit?'Replacement session':label(v.starts_at));
            element(body,'p','Snap Fitness Tweed South · '+v.minutes+' min');
            if(workout && !v.credit) element(body,'button','Open workout',()=>{modal.close();workout();});
            if(v.syncing){
                element(body,'p','Updating Google Calendar. Reopen Calendar shortly.');
                return message();
            }
            if(!v.credit && Date.parse(v.starts_at)-Date.now()<86400000){
                element(body,'p','Changes require 24 hours’ notice. Message Shannon for help.');
                return message();
            }
            element(body,'p','Replacement sessions must be taken by '+format(Date.parse(v.week_end)-1,{weekday:'long',day:'numeric',month:'long'})+' (NSW time).');
            element(body,'button',v.credit?'Choose a time':'Reschedule',slots);
            if(!v.credit) element(body,'button','Cancel this session',()=>confirmChange(null));
            message();
        }
        function problem(){
            screen('Couldn’t confirm this change');
            element(body,'p','Close and check your calendar again before retrying.');
            message();
            refresh(true);
        }
        async function slots(){
            screen('Checking availability…');
            try{
                const result=v.preview?{slots:await previewSlots(v.minutes)}:await api('slots',v);
                if(!active()) return;
                screen('Choose a day · NSW time');
                if(v.preview){
                    element(body,'p',v.example?'Example only · Move a 45-minute visit within its booked week. 24 hours’ notice applies.':'Live availability · '+v.minutes+' min · Preview only');
                    if(v.example && result.slots.length){
                        const original=result.slots[0];
                        element(body,'p','Example visit · '+label(original));
                        const day=Date.parse(dateKey(original)+'T00:00Z');
                        const monday=day-((new Date(day).getUTCDay()+6)%7)*86400000;
                        result.slots=result.slots.filter(t=>Date.parse(t)>=Date.parse(original)+3600000 && Date.parse(dateKey(t)+'T00:00Z')<monday+7*86400000);
                    }
                }
                if(!result.slots.length){
                    element(body,'p','No times are available this week.'+(v.credit?'':' Your booking is unchanged.'));
                    message();
                }else{
                    const days=element(body,'section','');
                    const times=element(body,'section','');
                    days.className='snap-dates'; times.className='snap-times';
                    const monday=Date.parse(v.week_end)-7*86400000+12*3600000;
                    const dates=v.preview?[...new Set(result.slots.map(dateKey))].map(d=>d+'T12:00Z'):Array.from({length:7},(_,i)=>monday+i*86400000);
                    for(const date of dates){
                        const available=result.slots.filter(t=>dateKey(t)===dateKey(date));
                        const day=element(days,'button',format(date,{weekday:'short'})+' '+format(date,{day:'numeric'}),()=>{
                            for(const b of days.children) b.setAttribute('aria-pressed',String(b===day));
                            times.replaceChildren();
                            for(const slot of available) element(times,'button',time(slot),()=>confirmChange(slot));
                        });
                        day.disabled=!available.length;
                    }
                    days.querySelector('button:enabled')?.click();
                }
                element(body,'button','Back',main);
            }catch{if(active()){screen('Availability unavailable');message();element(body,'button','Back',main);}}
        }
        function confirmChange(start){
            if(v.preview){
                screen(v.example?'Example replacement':'Example booking');
                element(body,'p',label(start)+' · '+v.minutes+' min. This is a preview. Nothing was booked or moved.');
                element(body,'button','Back to times',slots);
                element(body,'button','Start again',main);
                return;
            }
            screen(start?'Book '+label(start)+'?':'Cancel '+label(v.starts_at)+'?');
            element(body,'p',start ? (v.credit?'This uses your replacement session.':'This replaces '+label(v.starts_at)+'.') :
                'Only this session will be cancelled. Rebook by Sunday in the same week. Your membership stays active.');
            element(body,'button',start?'Confirm time':'Confirm cancellation',async()=>{
                screen('Saving…');
                try{
                    const result=await api(start?'move':'cancel',v,start);
                    if(!result.saved) throw Error();
                    sessions=sessions.filter(item=>item.id!==v.id);
                    generation++; pending=false;
                    loaded=Date.now();
                    w.renderWeeklyCalendar?.();
                    if(document.getElementById('monthly-calendar')?.style.display==='block') w.renderMonthlyCalendar?.();
                    refresh(true);
                    if(!active()) return;
                    screen(start?'Booked · '+label(start):'Session cancelled');
                    if(result.syncing) element(body,'p','Google Calendar is still updating.');
                    element(body,'button','Done',()=>modal.close());
                }catch{if(active()) problem();}
            });
            element(body,'button','Back',main);
        }
        modal.onclose=()=>{modal.remove(); if(dialog===modal) dialog=null;};
        main(); modal.showModal();
    }
    function monthly(date){
        const found=visits(date);
        if(!found.length) return false;
        const d=new Date(date+'T12:00:00');
        const index=(d.getDay()+6)%7;
        const sameWeek=new Date(); sameWeek.setDate(sameWeek.getDate()-(sameWeek.getDay()+6)%7+index);
        const workout=sameWeek.toLocaleDateString('sv-SE')===date && !w.BalanceOnboardingProgress?.awaitingWorkout?.() &&
            w.getMonthlyWorkoutLabel?.(index,w.isMaleUser?.(),d);
        open(found[0],workout && !/^rest/i.test(workout)?()=>w.openCalendarWorkout(index,date):null);
        return true;
    }
    w.SnapPT={refresh,extras,renderDay,monthly,booked:date=>!!visits(date).length};
    w.addEventListener('pageshow',()=>refresh());
    w.addEventListener('focus',()=>{if(sessions.length || owner()!==uid) refresh(true);});
    w.addEventListener('pbbInitComplete',()=>refresh());
})(window);
