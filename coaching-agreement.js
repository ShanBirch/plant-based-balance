'use strict';
(async()=>{
 const $=id=>document.getElementById(id);
 const params=new URLSearchParams(location.search);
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
 function render(doc,signed){
    const card=add($('documents'),'article','');
    add(card,'p',doc.delivery,'pt-label');
    add(card,'h2',doc.title);
    add(card,'p','A$'+doc.weekly+'/week · A$'+(doc.weekly+99)+' initially · 12 payments minimum','rate');
    for(const [heading,text] of doc.clauses){add(card,'h3',heading);add(card,'p',text)}
    add(card,'small',doc.version+' · '+doc.termsVersion);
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
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
 $('print').onclick=()=>window.print();
 try{
    const key='balanceAgreementRoute';
    if(!location.search&&sessionStorage.getItem(key)){
        location.replace(location.pathname+sessionStorage.getItem(key));return;
    }
    if(location.search)sessionStorage.setItem(key,location.search);
    const copies=params.has('copies'),tier=params.get('tier'),style=params.get('style');
    if(!copies && !style && ['zoom','local','voice'].includes(tier)){
        message('Choose a training style to review your agreement.');
        for(const [id,name] of Object.entries({glutes:'Women’s Glutes & Core',strength:'Men’s Strength & Muscle',stability:'Balance & Stability'})){
            const a=add($('documents'),'a',name,'pt-sign');a.href='?tier='+tier+'&style='+id;
        }
        return;
    }
    if(!copies&&(!tier||!style)){
        message('Choose a training style to review your agreement.');
        const mode=({voice:'online',local:'face-to-face',zoom:'zoom'})[tier]||'face-to-face';
        const a=add($('documents'),'a','Choose a style','public-cta');a.href='/coaching#'+mode;return;
    }
    let doc;
    if(copies)$('title').textContent='My signed agreements';
    else{
        doc=(await request('?preview=1&'+new URLSearchParams({tier,style}))).document;
        render(doc);$('consent').textContent=doc.clauses.at(-1)[1];
    }
    const auth=window.supabaseClient.auth;
    const session=(await auth.getSession()).data.session;
    if(!session||session.user.is_anonymous){message('');$('access').hidden=false;return}
    auth.onAuthStateChange((event,next)=>{if(!next||next.user.id!==session.user.id)location.reload()});
    if(copies){
        const records=(await request('?copies=1',session)).copies;
        message(records.length?'Private copies for '+session.user.email:'No signed agreements yet.');
        for(const row of records)render(row.document,row);
        return;
    }
    message('Review the terms, then sign below. No payment is taken on this page.');
    $('sign').hidden=false;$('identity').textContent='Signing as '+session.user.email;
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
    $('sign').onsubmit=async e=>{
        e.preventDefault();
        if(!ink.length||pointer!==null){$('issue').textContent='Please finish signing first.';return}
        const button=e.target.querySelector('[type=submit]');
        if(button.disabled)return;
        button.disabled=true;$('issue').textContent='Saving your signed copy…';
        try{
            const fresh=(await auth.getSession()).data.session;
            if(fresh?.user.id!==session.user.id)throw Error('Please sign in again.');
            const data=await request('',fresh,{tier,style,document:doc,signer:$('signer').value,signature:ink,requestId,
                electronicConsent:$('accept').checked,paidAgreement:true,termsVersion:doc.termsVersion,source:'website_coaching'});
            if(!data.signed?.signed_at||new URL(data.url).origin!=='https://checkout.stripe.com')throw Error('Cannot verify checkout.');
            $('documents').replaceChildren();render(data.signed.document,data.signed);
            $('sign').hidden=true;message('Signed copy saved. Payment is still required.');
            $('same').href=data.url;$('pay').hidden=false;
            const qr=qrcode(0,'M');qr.addData(data.url);qr.make();
            $('qr').innerHTML=qr.createSvgTag({cellSize:5,margin:20,scalable:true});
            $('pay').scrollIntoView();
        }catch(err){$('issue').textContent=err.message;button.disabled=false}
    };
 }catch(err){message(err.message||'Could not open the agreement. Please refresh.')}
})();
