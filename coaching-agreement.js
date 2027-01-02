'use strict';
(async()=>{
 const $=id=>document.getElementById(id);
 const params=new URLSearchParams(location.search);
 const withExtras=doc=>({...doc.extras?{extras:doc.extras}:{},...doc.learn?{learn:doc.learn}:{},...doc.preferred?{times:doc.preferred.join(',')}:{},...doc.callTime?{call:doc.callTime}:{}});
 const ptSummary=doc=>doc.breakdown|| (doc.extras?(doc.firstMinutes===65?'65 min + '+doc.extras:1+doc.extras)+' × 45 min/week · A$'+(doc.weekly+99)+' initially, then A$'+doc.weekly+'/week.':'');
 const endpoint='/.netlify/functions/coaching-membership';
 const message=text=>{$('status').textContent=text};
 const add=(parent,tag,text,css='')=>{
    const node=document.createElement(tag);
    node.className=css;node.textContent=text;parent.append(node);return node;
 };
 function draw(canvas,ink){
    const c=canvas.getContext('2d');
    c.clearRect(0,0,800,240);c.strokeStyle='#171714';c.lineWidth=3;c.lineJoin=c.lineCap='round';
    for(const stroke of ink){
        c.beginPath();for(const point of stroke)c.lineTo(...point);c.stroke();
    }
 }
 function learnRate(node,doc,review=false){
    const weekly=doc.during!==doc.weekly;
    node.replaceChildren();
    add(node,'span','A$'+doc.during+'/week'+(doc.learnWeeks===12?' for 12 weeks':weekly?' · weeks 1–10':'') ,'learn-headline');
    if(review){
        add(node,'span','A$'+doc.first+' today including A$99 onboarding · A$'+doc.minimum.toLocaleString('en-AU')+' minimum over 12 weeks.');
        return;
    }
    if(weekly&&doc.learnWeeks!==12)add(node,'span','A$'+doc.weekly+'/week from week 11','learn-transition');
    else if(!weekly)add(node,'span','Plus A$249 once for Learn','learn-transition');
    add(node,'span','A$'+doc.first+' today including week one, A$99 onboarding'+(weekly?'':' and A$249 Learn')+'. Minimum 12 weekly payments, A$'+doc.minimum.toLocaleString('en-AU')+' total.');
 }
 function render(doc,signed){
    const card=add($('documents'),'article','');
    if(signed){
        add(card,'p',doc.delivery,'pt-label');
        add(card,'h2',doc.title);
        if(doc.learn)learnRate(add(card,'p','','rate'),doc);
        else add(card,'p','A$'+doc.weekly+'/week · A$'+(doc.weekly+99)+' initially · 12 payments minimum','rate');
    }
    for(const [heading,text] of doc.clauses){
        // Consent appears in full beside the checkbox. Keep it in printed and saved copies.
        const css=!signed&&heading==='Electronic signature'?'print-consent':'';
        add(card,!signed&&heading==='Your coaching'?'h2':'h3',heading,css);
        add(card,'p',text,css);
    }

    if(signed){
        add(card,'h3','Signed by '+signed.signer);
        add(card,'p',signed.email+' · '+new Date(signed.signed_at).toISOString());
        add(card,'small','Agreement '+signed.id);
        const canvas=add(card,'canvas','');canvas.width=800;canvas.height=240;
        draw(canvas,signed.signature);$('print').hidden=false;
    }
 }
 async function request(path,session,body){
    const headers={'Content-Type':'application/json'};
    if(session)headers.Authorization='Bearer '+session.access_token;
    const response=await fetch(endpoint+path,{method:body?'POST':'GET',headers,cache:'no-store',body:body?JSON.stringify(body):undefined});
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'Please try again.');
    return data;
 }
 const holdKey='balance.coaching.hold';
 let cancelTimer=()=>{};
 function trackHold(id){
    if(!id)return;
    cancelTimer();
    const route=location.search;
    try{sessionStorage.setItem(holdKey,JSON.stringify({route,id}))}catch{}
    const note=document.createElement('p');
    note.setAttribute('role','timer');
    note.style.cssText='font-size:14px;font-weight:600;font-variant-numeric:tabular-nums';
    let end,handle,poll,stopped=false;
    function stop(){
        stopped=true;clearInterval(handle);clearTimeout(poll);
        try{sessionStorage.removeItem(holdKey)}catch{}
    }
    cancelTimer=()=>{stop();note.remove()};
    function tick(){
        const seconds=Math.ceil((end-Date.now())/1000);
        if(seconds<=0){
            stop();
            note.textContent='Slot hold ended. If unpaid, refresh availability and choose new times. If you submitted payment, wait for confirmation and reselect if needed. Please don’t pay twice.';
            $('same').hidden=true;$('qr').replaceChildren();
            return;
        }
        const clock=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
        note.textContent='Slots held for '+clock+' · Bank debit can clear later. Wait for your booking confirmation.';
    }
    async function check(){
        try{
            const response=await fetch(endpoint+'?hold=1',{method:'POST',body:id,cache:'no-store',redirect:'error'});
            if(!response.ok)throw Error();
            const data=await response.json();
            if(stopped)return;
            if(!data.until){
                stop();note.remove();
                if(!$('pay').hidden){
                    $('pay').hidden=true;
                    message('This hold has ended. Check your payment and booking confirmations before choosing another time.');
                }
                return;
            }
            end=Math.min(end??Infinity,Date.now()+Math.min(2100000,data.until-data.now));
            if(!note.isConnected){
                if($('pay').hidden)$('status').after(note);
                else $('qr').before(note);
                handle=setInterval(tick,1000);
            }
            tick();
        }catch{}
        if(!stopped)poll=setTimeout(check,15000);
    }
    check();
 }
 function handoff(url,hold){
    document.querySelector('nav a').href='/coaching'+(params.has('practice')?'?practice=1':'');
    $('review-label').hidden=true;$('package-calendar').hidden=true;$('package-summary').hidden=true;
    const qr=qrcode(0,'M');qr.addData(url);qr.make();
    $('qr').innerHTML=qr.createSvgTag({cellSize:5,margin:20,scalable:true});
    $('same').href=url;$('pay').hidden=false;
    $('pay').scrollIntoView();trackHold(hold);
 }
 function practiceHeader(tier){
    const mode=({local:'face-to-face',voice:'online',zoom:'zoom'})[tier]||'face-to-face';
    const nav=document.querySelector('nav');
    nav.firstElementChild.href='/coaching?practice=1#'+mode;
    nav.firstElementChild.textContent='‹ Packages';
    nav.lastElementChild.textContent='Reset preview';
    nav.lastElementChild.href=location.href;
    document.querySelector('footer').hidden=true;
    $('title').textContent='Preview agreement';
    message('No-charge preview · No membership, booking or payment will be created. Practice signatures stay on this screen.');
    $('status').className='practice-note';
 }
 function previewCheckout(doc){
    $('title').textContent='Checkout preview';
    const card=add($('documents'),'article','');
    add(card,'p','Balance simulation · No charge','pt-label');
    add(card,'h2',doc.title);
    add(card,'p',doc.delivery);
    const money=n=>'A$'+n.toLocaleString('en-AU');
    for(const [label,value] of [['First week',doc.weekly],['One-time onboarding',99],...(doc.learn?[[doc.learn==='upfront'?'Learn upfront':'Learn week 1',doc.learnCost]]:[]),['Due today',doc.first||doc.weekly+99]]){
        const row=add(card,'div','','preview-row');
        add(row,'span',label);add(row,'strong',money(value));
    }
    add(card,'p',doc.breakdown||'Then '+money(doc.weekly)+'/week · 12 weekly payments minimum · '+money(doc.weekly*12+99)+' minimum total including onboarding. All prices in AUD including GST.');
    add(card,'p',doc.clauses.find(([key])=>key==='Renewal and cancellation')[1]);
    add(card,'p','This practice screen does not collect payment details. No money will be taken.');
    const complete=add(card,'button','Simulate payment · '+money(doc.first||doc.weekly+99),'public-cta');
    const retry=add(card,'a','Start again','pt-sign');
    retry.href='?'+new URLSearchParams({practice:'1',tier:doc.tier,style:doc.style,...withExtras(doc)});
    complete.onclick=()=>{
        $('title').textContent='Preview complete';
        card.replaceChildren();
        add(card,'p','Simulation only · A$0 charged','pt-label');
        add(card,'h2',doc.title);
        add(card,'p',doc.delivery+' · '+money(doc.first||doc.weekly+99)+' initial payment simulated. No payment was made and no membership or booking was created.');
        card.append(retry);
        const again=add(card,'button','Retry checkout');again.onclick=()=>location.reload();
        scrollTo(0,0);
    };
 }
 async function practiceSign(doc,ink,configured,requestId){
    const length=ink.reduce((total,stroke)=>total+stroke.slice(1).reduce((sum,[x,y],i)=>
        sum+Math.hypot(x-stroke[i][0],y-stroke[i][1]),0),0);
    if(length<40){$('issue').textContent='Please draw a practice signature.';return}
    const url=new URL('/coaching-agreement','https://balanceneurosciencefitness.com');
    url.search=new URLSearchParams({practice:'checkout',tier:doc.tier,style:doc.style,...withExtras(doc)});
    const submit=$('sign').querySelector('[type=submit]');
    if(submit.disabled)return;
    submit.disabled=true;
    $('issue').textContent='Preparing your no-charge preview…';
    let hosted,reason;
    if(configured){
        try{
            const session=(await window.supabaseClient.auth.getSession()).data.session;
            if(session&&!session.user.is_anonymous){
                const result=await request('?practice=1',session,{tier:doc.tier,style:doc.style,...withExtras(doc),requestId});
                reason=result.reason;
                if(result.practice===true&&result.verifiedTest===true&&result.url){
                    const target=new URL(result.url);
                    if(target.origin==='https://checkout.stripe.com'&&!target.username&&!target.password&&
                        target.pathname!=='/'&&!target.href.includes('cs_live_'))hosted=target.href;
                    else reason='test link';
                }
            }
        }catch{ /* Always fall back to the non-billing simulation. */ }
    }
    $('pay').querySelector('h2').textContent=hosted?'Stripe test mode · No charge':'Preview payment · No charge';
    $('pay').querySelector('p').textContent=hosted?'Use Stripe test cards only. No real payment or Balance membership will be created.':'Scan with your phone or continue here to try a simulated checkout. Your practice signature has been cleared.';
    if(!hosted&&reason)$('pay').querySelector('p').textContent+=' Stripe test checkout unavailable ('+reason+').';
    $('documents').replaceChildren();
    $('clear').click();$('sign').reset();$('sign').hidden=true;
    $('title').textContent='Practice signature complete';
    if(doc.extras||doc.learn)message('No-charge preview · '+ptSummary(doc));
    handoff(hosted||url.href);
    const retry=add($('pay'),'a','Try signing again','pt-sign');
    retry.href=location.href;
 }
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
 $('print').onclick=()=>window.print();
 try{
    try{
        const saved=JSON.parse(sessionStorage.getItem(holdKey));
        if(params.has('paid'))sessionStorage.removeItem(holdKey);
        else if(saved && (saved.route===location.search||params.has('cancelled')))trackHold(saved.id);
    }catch{}
    if(params.has('paid')||params.has('cancelled')){
        const paid=params.has('paid');
        $('title').textContent=paid?'Check your email':'Checkout closed';
        message(paid?'Once Stripe confirms payment, we’ll email your private setup link. Open it on your own device to link coaching and view your signed copy. If it hasn’t arrived, contact Shannon before paying again.':'Return to your original payment link to continue. If the hold has ended, check availability again. If you’re unsure whether you paid, contact Shannon before trying again.');
        const a=add($('documents'),'a','Finish and clear this device','pt-sign');a.href='/coaching';return;
    }
    const key='balanceAgreementRoute';
    if(!location.search&&sessionStorage.getItem(key)){
        location.replace(location.pathname+sessionStorage.getItem(key));return;
    }
    const practice=params.has('practice');
    const extras=params.get('extras')||'0';
    if(location.search&&!practice)sessionStorage.setItem(key,location.search);
    const copies=params.has('copies'),tier=params.get('tier'),style=params.get('style');
    if(practice)practiceHeader(tier);
    if(!copies && !style && ['zoom','local','voice'].includes(tier)){
        const mode=({voice:'online',local:'face-to-face',zoom:'zoom'})[tier];
        const goalParams=new URLSearchParams();
        if(practice)goalParams.set('practice','1');
        if(extras&&tier!=='voice')goalParams.set(tier+'_extras',extras);
        if(tier==='local'&&params.get('times'))goalParams.set('times',params.get('times'));
        location.replace('/coaching?'+goalParams+'#'+mode);
        return;
    }
    if(!copies&&(!tier||!style)){
        message('Choose a goal to review your agreement.');
        const mode=({voice:'online',local:'face-to-face',zoom:'zoom'})[tier]||'face-to-face';
        const a=add($('documents'),'a','Choose a goal','public-cta');a.href='/coaching#'+mode;return;
    }
    let doc,configured=false;
    if(copies)$('title').textContent='My signed agreements';
    else{
        const data=await request('?preview=1&'+new URLSearchParams({tier,style,extras,times:params.get('times')||'',checkin:params.get('checkin')||'',call:params.get('call')||'',learn:params.get('learn')||'none'})+(practice?'&practice=1':''));
        doc=data.document;configured=data.testCheckoutConfigured===true;
        if(practice&&params.get('practice')==='complete'){
            $('title').textContent='Test checkout return';
            message('Practice only. '+ptSummary(doc)+' No real payment, membership or booking was created.');
            const a=add($('documents'),'a','Start again','pt-sign');
            a.href='?'+new URLSearchParams({practice:'1',tier,style,...withExtras(doc)});
            return;
        }
        if(practice&&params.get('practice')==='checkout'){previewCheckout(doc);return}
        render(doc);$('consent').textContent=doc.clauses.at(-1)[1];
    }
    let auth,session,guest=false;
    if(practice){
        $('sign').querySelector('h2').textContent='Practice signature · No charge';
        $('identity').textContent='Use a sample name and signature. Nothing you enter will be saved.';
        $('signer').autocomplete='off';
        $('consent').textContent='I have reviewed these sample terms. This practice signature does not form an agreement or authorise payment.';
        $('sign').querySelector('[type=submit]').textContent='Sign and continue · Preview';
    }else{
    auth=window.supabaseClient?.auth;
    session=auth?(await auth.getSession()).data.session:null;
    const signedIn=session&&!session.user.is_anonymous;
    if(copies&&!signedIn){message('');$('access').hidden=false;return}
    if(signedIn)auth.onAuthStateChange((event,next)=>{if(!next||next.user.id!==session.user.id)location.reload()});
    if(copies){
        const {copies:records,paidIds=[],booked=[]}=await request('?copies=1',session);
        for(const row of records){
            const doc=row.document;
            if(!paidIds.includes(row.id)||(doc.tier==='voice'&&doc.learn!=='call'))continue;
            const panel=add($('documents'),'section','');
            add(panel,'h2',doc.title+' · '+doc.delivery);
            for(const a of doc.appointments||[]){
                const b=booked.find(b=>b.id===row.id&&Date.parse(b.start)===Date.parse(a.start));
                const label=a.kind==='learn_call'?'Learn call':a.kind==='signed_checkin'?'Check-in':'PT';
                add(panel,'p',label+' · '+new Date(a.start).toLocaleString('en-AU',{timeZone:'Australia/Sydney'})+' Sydney · '+(b?.confirmed?'Confirmed':b?'Calendar invitation pending':'Awaiting confirmation or unavailable. Refresh before choosing another time.'));
            }
            if(doc.learn==='call')add(panel,'a','Book a 60-minute Learn call','pt-sign').href='/book?source=learn_call';
            if(doc.tier==='voice')continue;
            const base='/book?source=member_'+doc.tier+'_pt';

            if(doc.firstMinutes===65){
                add(panel,'a','Book your 65-minute check-in and PT','pt-sign').href=base.replace(/_pt$/,'_first');
                if(doc.extras)add(panel,'a','Book extra PT · 45 minutes','pt-sign').href=base;
                continue;
            }
            add(panel,'a','Choose a 45-minute PT time','pt-sign').href=base;
            add(panel,'a','Book your 20-minute check-in','pt-sign').href='/book?source=signed_checkin';
        }
        if(params.has('book')){
            add($('documents'),'a','Refresh payment status','pt-sign').href=location.href;
            add($('documents'),'a','Continue to Balance','pt-sign').href='/dashboard.html?membership=complete';
        }
        message(params.has('book')&&!paidIds.length?'Waiting for payment confirmation. Refresh shortly to book.':records.length?'Private copies for '+session.user.email:'No signed agreements yet.');
        for(const row of records)render(row.document,row);
        return;
    }
    const mode=signedIn?await request('?accountMode=1',session):{isTest:false};
    if(mode.isTest===true){
        location.replace('?'+new URLSearchParams({practice:'1',tier,style,...withExtras(doc)}));return;
    }
    if(mode.isTest!==false)throw Error('Unable to confirm account type. Please refresh.');
    guest=!signedIn||params.get('guest')==='1';
    if(guest){
        message(doc.delivery+' · No Balance account needed.');
        $('member-login').hidden=signedIn===true;
        $('email-field').hidden=false;$('email').required=true;
        $('identity').textContent='After payment, we’ll email a private link for account setup and your signed copy.';
        $('discard').hidden=false;
        document.querySelector('nav a:last-child').hidden=true;
        document.querySelector('footer a:last-child').hidden=true;
    }else{
        message(doc.delivery);
        $('identity').textContent='Signing as '+session.user.email;
        $('other-client').href='?'+new URLSearchParams({tier,style,guest:'1',...withExtras(doc)});
        $('other-client').hidden=false;
    }
    }
    if(!practice){
        $('review-label').hidden=false;
        $('title').textContent=doc.title;
    }else{
        $('title').textContent=doc.title;
        message(doc.delivery+' · Practice only. No charge, membership or booking.');
    }
    $('sign').hidden=false;
    const pad=$('pad'),ink=[];
    let pointer=null,requestId=crypto.randomUUID();
    function point(e){
        const r=pad.getBoundingClientRect();
        const value=(n,max)=>Math.round(Math.max(0,Math.min(n,1))*max);
        const p=[value((e.clientX-r.left)/r.width,800),value((e.clientY-r.top)/r.height,240)];
        const stroke=ink.at(-1),last=stroke.at(-1);
        if(!last||Math.hypot(last[0]-p[0],last[1]-p[1])>=2){stroke.push(p);draw(pad,ink)}
    }
    pad.onpointerdown=e=>{
        if(pointer!==null||e.button!==0)return;
        pointer=e.pointerId;pad.setPointerCapture(pointer);ink.push([]);point(e);
    };
    pad.onpointermove=e=>{if(e.pointerId===pointer)point(e)};
    pad.onlostpointercapture=()=>{pointer=null};
    $('clear').onclick=()=>{ink.length=0;draw(pad,ink);$('issue').textContent='';requestId=crypto.randomUUID()};
    const modeName={local:'face-to-face',zoom:'zoom',voice:'online'}[tier];
    function summary(){
        $('package-summary').hidden=false;
        const parts=[tier==='voice'?'Weekly voice-note check-in':'65 minutes · 20 min check-in + 45 min PT'];
        if(doc.track)parts.unshift('Training track · '+({glutes:'Women’s Glutes & Core',strength:'Men’s Strength & Muscle'})[doc.track]);
        if(doc.weeklyVoiceReview)parts.push('Weekly voice-note check-in with Shannon about your data and progress');
        if(doc.extras)parts.push(doc.extras+' extra 45-minute PT session'+(doc.extras>1?'s':'')+' (+A$'+90*doc.extras+'/week)');
        if(doc.learn)parts.push('Balance Learn · '+({weekly:'weekly check-in support (+A$30/week)',upfront:'weekly check-in support (+A$249 once)',call:'weekly 60-minute call (+A$90/week)'})[doc.learn]);
        $('inclusions').textContent=parts.join('\n');
        const total=$('total');
        total.replaceChildren();
        if(doc.learn)learnRate(total,doc,true);
        else{
            add(total,'span','A$'+doc.weekly+'/week','learn-headline');
            add(total,'span','A$'+(doc.weekly+99)+' today including A$99 onboarding · A$'+(doc.weekly*12+99).toLocaleString('en-AU')+' minimum over 12 weeks.');
        }
        const edit=new URLSearchParams({tier,style,...withExtras(doc)});
        if(practice)edit.set('practice','1');
        if(guest&&session)edit.set('guest','1');
        $('edit-package').href='/coaching?'+edit+'#'+modeName;
        document.querySelector('nav a').href=$('edit-package').href;
    }
    summary();
    const calendar=window.packageCalendar?.({
        getDoc:()=>doc,
        reset:()=>{$('accept').checked=false;$('clear').click();$('sign').hidden=true;lockOptions(true)},
        apply:async times=>{
            try{
                const data=await request('?preview=1&'+new URLSearchParams({tier,style,extras,learn:doc.learn||'none',...times}));
                const next=data.document;
                if(next.tier!==tier||next.style!==style||next.extras!==doc.extras||next.learn!==doc.learn||next.weekly!==doc.weekly||next.first!==doc.first)throw Error('Package changed.');
                doc=next;
                for(const [key,value] of Object.entries(times))value?params.set(key,value):params.delete(key);
                history.replaceState(null,'','?'+params);
                if(!practice)sessionStorage.setItem(key,location.search);
                $('documents').replaceChildren();render(doc);summary();
                if(!practice)$('consent').textContent=doc.clauses.at(-1)[1];
                $('other-client').href='?'+new URLSearchParams({tier,style,guest:'1',...withExtras(doc)});
                $('sign').hidden=false;
                calendar?.();
            }finally{lockOptions(false)}
        }
    });
    calendar?.();
    function lockOptions(locked){
        $('package-calendar').inert=locked;
        $('edit-package').inert=locked;
    }
    function clearGuest(){
        ink.length=0;draw(pad,ink);$('sign').reset();
        $('email').value='';$('signer').value='';
        $('qr').replaceChildren();$('same').removeAttribute('href');$('pay').hidden=true;
        $('issue').textContent='';
    }
    function finish(){
        cancelTimer();clearGuest();sessionStorage.removeItem(key);
        location.replace('/coaching#'+({local:'face-to-face',zoom:'zoom',voice:'online'})[tier]);
    }
    if(guest){
        clearGuest();$('member-login').onclick=()=>{clearGuest();params.delete('guest');sessionStorage.setItem(key,'?'+params)};
        $('finish').onclick=finish;$('discard').onclick=finish;
        window.addEventListener('pagehide',clearGuest);
        window.addEventListener('pageshow',event=>{if(event.persisted)finish()});
        let timer;
        const arm=()=>{clearTimeout(timer);timer=setTimeout(finish,5*60*1000)};
        for(const type of ['pointerdown','keydown','scroll'])window.addEventListener(type,arm,{passive:true});
        arm();
    }
    $('sign').onsubmit=async e=>{
        e.preventDefault();
        if($('sign').hidden)return;
        if(!ink.length||pointer!==null){$('issue').textContent='Please finish signing first.';return}
        if(practice){lockOptions(true);try{await practiceSign(doc,ink,configured,requestId)}finally{lockOptions(false)}return}
        const button=e.target.querySelector('[type=submit]');
        if(button.disabled)return;
        button.disabled=true;lockOptions(true);$('issue').textContent='Saving your signed copy…';
        try{
            if(guest){
                const data=await request('?guest=1',null,{tier,style,...withExtras(doc),document:doc,signer:$('signer').value,email:$('email').value,
                    signature:ink,requestId,electronicConsent:$('accept').checked,paidAgreement:true,termsVersion:doc.termsVersion});
                if(data.guest!==true||new URL(data.url).origin!=='https://checkout.stripe.com')throw Error('Cannot verify checkout.');
                clearGuest();$('sign').hidden=true;$('documents').replaceChildren();
                $('title').textContent=doc.title;
                message(doc.delivery+' · '+(doc.learn?'Balance Learn · '+(doc.learn==='call'?'weekly 60-minute call':doc.learn==='weekly'?'weekly check-in support':'upfront')+' · ':'')+(doc.extras&&doc.learn?(1+doc.extras)+' PT sessions/week · ':'')+(doc.breakdown||(doc.extras?'65 min + '+doc.extras+' × 45 min/week · ':'')+'A$'+(doc.weekly+99)+' today, then A$'+doc.weekly+'/week.'));
                $('pay').querySelector('p').textContent='Scan with your phone or pay here. After payment, check your email for private setup. On a shared device, clear this screen after scanning. It clears after five minutes of inactivity.';
                $('finish').hidden=false;handoff(data.url,data.hold);return;
            }
            const fresh=(await auth.getSession()).data.session;
            if(fresh?.user.id!==session.user.id)throw Error('Please sign in again.');
            const data=await request('',fresh,{tier,style,...withExtras(doc),document:doc,signer:$('signer').value,signature:ink,requestId,
                electronicConsent:$('accept').checked,paidAgreement:true,termsVersion:doc.termsVersion,source:'website_coaching'});
            if(!data.signed?.signed_at||new URL(data.url).origin!=='https://checkout.stripe.com')throw Error('Cannot verify checkout.');
            $('documents').replaceChildren();render(data.signed.document,data.signed);
            $('title').textContent='Coaching agreement';$('sign').hidden=true;message('Signed copy saved. Payment is still required.');
            handoff(data.url,data.hold);
        }catch(err){$('issue').textContent=err.message;button.disabled=false;lockOptions(false)}
    };
 }catch(err){message(err.message||'Could not open the agreement. Please refresh.')}
})();
