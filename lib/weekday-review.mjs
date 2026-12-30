import {build, weeks} from './weekday-courses.mjs';
const names={Nutrition:'Nutrition',Movement:'Movement',Longevity:'Longevity',Menopause:'Menopause',Hormones:'Energy & Hormones'};
const days=['Monday','Tuesday','Wednesday','Thursday','Friday'];
const esc = x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const prose = s=>esc(s).replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replaceAll('\n','<br>');
const shuffle=arr=>{
    const a=arr.slice();
    for(let i=a.length-1;i>0;i--){
        const j=Math.floor(Math.random()*(i+1));
        [a[i],a[j]]=[a[j],a[i]];
    }
    return a;
};
export function prepare(g) {
    let choices=[],answers=[],label=g.question||g.sentence,kind='single',prefix='';
    if(g.pairs){
        kind='match';
        label='Match each item to its partner.';
        choices=shuffle(g.pairs.map(p=>p.right));
        answers=[g.pairs.map(p=>p.right)];
    } else if(g.items){
        kind='order';
        choices=shuffle(g.items);
        answers=(g.acceptableOrders||[g.correctOrder||g.items.map((_,i)=>i)]).map(a=>a.map(i=>g.items[i]));
        prefix='Tap in order. Tap a choice again to remove it.';
    } else if(g.options){
        const raw=g.options.map((o,i)=>({text:o.text??o,correct:o.correct??(i===g.correctIndex||o===g.answer)}));
        choices=shuffle(raw.map(o=>o.text));
        answers=[raw.filter(o=>o.correct).map(o=>o.text)];
        if(g.type.toLowerCase()==='tap_all'){kind='many';prefix='Select all that apply.'}
    } else {
        choices=['True','False'];answers=[[g.answer?'True':'False']];
    }
    return {kind,label,prefix,choices,answers};
}
export function check(q,selected){
    return q.answers.some(a=>a.length===selected.length && (q.kind==='many'
        ? a.every(v=>selected.includes(v)) : a.every((v,i)=>v===selected[i])));
}
const style=`
:host{display:block;box-sizing:border-box;height:100vh;height:100dvh;background:var(--bg);padding-top:max(52px,env(safe-area-inset-top),var(--safe-area-top,0px));padding-bottom:max(36px,env(safe-area-inset-bottom));color-scheme:light dark;font:16px/1.55 system-ui,sans-serif;--bg:#f8f5ed;--fg:#26221b;--panel:#fffefb;--gold:#815e22;--line:#dcd2c0;--tint:#f4e7cc;color:var(--fg)}
@media(prefers-color-scheme:dark){:host{--bg:#121211;--fg:#f7f1e6;--panel:#201f1c;--gold:#ebc27a;--line:#514935;--tint:#45361e}}
*{box-sizing:border-box}
.frame{background:var(--bg);height:100%;overflow:auto;overscroll-behavior:contain;padding:4px max(16px,env(safe-area-inset-right)) 12px max(16px,env(safe-area-inset-left));overflow-wrap:anywhere}
@media(orientation:landscape){.frame{padding-inline:max(48px,env(safe-area-inset-left),env(safe-area-inset-right))}}main{max-width:760px;margin:auto}
nav,.bar{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:9px}
h1,h2{font:normal clamp(26px,5vw,40px)/1.18 Georgia,serif;margin:14px 0}
h3{margin:8px 0;font-size:18px;line-height:1.4}small{color:var(--gold);font-weight:650;letter-spacing:.04em}
article,button,select{background:var(--panel);color:inherit;border:1px solid var(--line);border-radius:14px;padding:13px;font:inherit;max-width:100%;text-align:left}
article{margin:18px 0;padding:clamp(15px,4vw,28px)}
button,select{cursor:pointer;min-height:46px}
button:hover,button[aria-pressed=true],.inset{background:var(--tint);border-color:var(--gold)}
button:focus-visible,select:focus-visible{outline:3px solid var(--gold);outline-offset:2px}
label,.row{display:block;width:100%;margin:10px 0}
label select{width:100%;display:block;margin-top:6px}
.primary{background:#e7c17c;color:#251c0b;font-weight:700;border-color:#b6904d}
.primary:hover{background:#f2d59f}
button:disabled{opacity:.6;cursor:default}
.inset{padding:16px;border-radius:12px;margin:12px 0}
progress{accent-color:#bb8a36;width:100%;height:8px;margin:12px 0}
summary{cursor:pointer;padding:8px 0}
`;
export function mount(host,{lookup,privateData,valid,close,initial='Movement'}){
    const root=host.attachShadow({mode:'open'});
    let privateTitles=[],course=initial,week=0,lessons=[],index=0,step=0,score=0,serial=0;
    const done=new Set();
    const $=s=>root.querySelector(s);
    function page(body){
        if(!valid(course)){close();return false;}
        root.innerHTML='<style>'+style+'</style><div class="frame"><main><nav><small>BALANCE &nbsp; / &nbsp; COACH REVIEW</small><button id="exit">Close</button></nav>'+body+'</main></div>';
        $('#exit').onclick=close;
        const heading=$('h1');
        if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
        $('.frame').scrollTop=0;
        return true;
    }
    async function choose(k,w=0){
        const token=++serial;
        if(!valid(''))return close();
        course=k;week=w;lessons=[];
        if(k==='Menopause')root.innerHTML='<style>'+style+'</style><div class="frame" role="status">Opening private lessons… <button id="exit">Close</button></div>';
        if(k==='Menopause')$('#exit').onclick=close;
        try{
            const source=k==='Menopause'?await privateData():null;
            if(serial!==token)return;
            if(!valid(k))throw Error();
            privateTitles=source?.titles||[];
            lessons=build(k,id=>source?source.lessons.find(l=>l.id===id):lookup(id),source?.cases);
            overview();
        }catch{
            if(serial!==token)return;
            course='';
            if(page('<h1>Course unavailable</h1><p>Open the course with the authorised coach account.</p><button id="home">Other courses</button>'))$('#home').onclick=()=>choose('Movement');
        }
    }
    function overview(){
        const current=lessons.slice(week*5,week*5+5);
        if(!page('<h1>One lesson a day</h1><p>Monday to Friday · Weekends for catch-up. Try any day here. Review ticks last until you close this view. No XP or client progress changes.</p><div class="bar"><select aria-label="Course" id="course">'+Object.keys(names).map(k=>'<option value="'+k+'" '+(k===course?'selected':'')+'>'+names[k]+'</option>').join('')+'</select><select aria-label="Week" id="week">'+weeks[course].map((_,i)=>'<option value="'+i+'" '+(i===week?'selected':'')+'>Week '+(i+1)+' of '+weeks[course].length+'</option>').join('')+'</select></div><h2>'+esc(privateTitles[week]||weeks[course][week])+'</h2>'+current.map((l,i)=>'<button class="row" data-day="'+i+'"><small>'+days[i]+' · '+l.games.length+' questions'+(done.has(l.id)?' · Reviewed':'')+'</small><br>'+esc(l.title)+'</button>').join('')))return;
        $('#course').onchange=e=>choose(e.target.value);
        $('#week').onchange=e=>{week=Number(e.target.value);overview();};
        root.querySelectorAll('[data-day]').forEach(b=>b.onclick=()=>{index=week*5+Number(b.dataset.day);read();});
    }
    const heading=()=>'<button id="back">‹ '+esc(names[course])+'</button><p><small>Week '+(week+1)+' · '+days[index%5]+'</small></p>';
    function read(){
        const l=lessons[index];
        if(!page(heading()+'<h1>'+esc(l.title)+'</h1><article>'+prose(l.content.intro)+(l.content.keyPoint?'<div class="inset">'+prose(l.content.keyPoint)+'</div>':'')+(l.activity?'<p>'+prose(l.activity)+'</p>':'')+'</article><button class="primary" id="start">Start quiz · '+l.games.length+' questions</button>'))return;
        $('#back').onclick=overview;
        $('#start').onclick=()=>{step=score=0;quiz();};
    }
    function quiz(){
        const l=lessons[index],g=l.games[step];
        if(!g){
            done.add(l.id);
            if(!page(heading()+'<h1>'+score+' of '+l.games.length+' correct</h1><p>'+esc(l.title)+'</p><div class="bar"><button id="again">Review lesson</button><button class="primary" id="next">'+(index+1<lessons.length?'Next lesson':'Course overview')+'</button></div>'))return;
            $('#back').onclick=overview;$('#again').onclick=read;
            $('#next').onclick=()=>{if(index+1>=lessons.length)return overview();index++;week=Math.floor(index/5);read();};
            return;
        }
        const q=prepare(g),pick=[];
        const fields=q.kind==='match'?g.pairs.map(p=>'<label>'+esc(p.left)+'<select><option value="">Choose a match</option>'+[...new Set(q.choices)].map(v=>'<option>'+esc(v)+'</option>').join('')+'</select></label>').join(''):
           q.choices.map((v,i)=>'<button class="row" aria-pressed="false" data-option="'+i+'">'+esc(v)+'</button>').join('');
        if(!page(heading()+'<details><summary>Read the lesson again</summary>'+prose(l.content.intro)+'</details><progress value="'+(step+1)+'" max="'+l.games.length+'"></progress><small>Question '+(step+1)+' of '+l.games.length+'</small><article>'+(g.scenario?'<p>'+prose(g.scenario)+'</p>':'')+'<h1>'+prose(q.label)+'</h1>'+esc(q.prefix)+(g.orderHint?'<p>'+esc(g.orderHint)+'</p>':'')+fields+'</article><button class="primary" id="check" disabled>Check answer</button><div role="status" id="feedback"></div>'))return;
        $('#back').onclick=read;
        const options=[...root.querySelectorAll('[data-option]')],selects=[...root.querySelectorAll('select')];
        selects.forEach(s=>s.onchange=()=>{$('#check').disabled=selects.some(s=>!s.value);});
        options.forEach((b,i)=>b.onclick=()=>{
            if(q.kind==='single')pick.length=0;
            if(pick.includes(i))pick.splice(pick.indexOf(i),1);else pick.push(i);
            options.forEach((o,j)=>{
                o.setAttribute('aria-pressed',String(pick.includes(j)));
                o.textContent=(q.kind==='order'&&pick.includes(j)?(pick.indexOf(j)+1)+'. ':'')+q.choices[j];
            });
            $('#check').disabled=q.kind==='order'?pick.length!==options.length:!pick.length;
        });
        $('#check').onclick=()=>{
            if(!valid(course))return close();
            const ok=check(q,selects.length?selects.map(s=>s.value):pick.map(i=>q.choices[i]));
            if(ok)score++;
            [...options,...selects].forEach(b=>b.disabled=true);
            $('#check').hidden=true;
            const answer=q.answers[0].map((v,j)=>esc(g.pairs?g.pairs[j].left+' → '+v:v)).join(q.kind==='order'?' → ':'<br>');
            $('#feedback').innerHTML='<div class="inset"><h3>'+(ok?'Correct':'Review the answer')+'</h3>'+(ok?'':answer)+(g.explanation?'<p>'+prose(g.explanation)+'</p>':(l.practice||step===l.games.length-1?'<details><summary>Check the reasoning</summary>'+prose(l.content.intro)+'</details>':''))+'</div><button id="next" class="primary">'+(step+1===l.games.length?'See results':'Next question')+'</button>';
            $('#next').onclick=()=>{step++;quiz();};
            $('#next').focus();$('#feedback').scrollIntoView({block:'nearest'});
        };
    }
    choose(course);
    return {current:()=>course,dispose(){serial++;lessons=[];root.replaceChildren();}};
}
