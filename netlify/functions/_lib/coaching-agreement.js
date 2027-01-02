const plans = require('../../../lib/coaching-memberships.json');
const styles = {
    'first-five': 'Your First Five',
    'last-five': 'Your Last Five',
    'add-five': 'Add Five',
    glutes: 'Women’s Glutes & Core',
    strength: 'Men’s Strength & Muscle',
    stability: 'Balance & Stability',
};
// Retain legacy style identifiers for existing signed and pending agreements.
const goalTracks = new Map();
for (const goal of ['first-five', 'last-five', 'add-five']) {
    for (const track of ['glutes', 'strength']) {
        const id = goal + '_' + track;
        styles[id] = styles[goal] + ' · ' + styles[track];
        goalTracks.set(id, {goal, track});
    }
}
const delivery = {voice: 'Online coaching', zoom: 'Zoom PT', local: 'Face-to-face PT at Snap Fitness Tweed South'};
const local = {...plans.find(p=>p.key==='zoom'), key:'local', name:delivery.local,
    plan:'standard_local_coaching_weekly', termsVersion:'standard_local_12500_12w_99_20261227_v2',
    price:null, product:null};
const missed = 'Your training week runs from Monday 12 am to the next Monday 12 am, Sydney time. Give at least 24 hours’ notice before your PT session to receive a replacement credit. The replacement must take place in the same training week as the original session. Unused replacement credit expires at the end of that week. Less notice or a no-show forfeits that session. If Shannon cancels, you can choose a replacement or credit without this expiry. Reasonable exceptions, including illness, emergencies and lack of available replacement times, will be considered. Your Australian Consumer Law rights remain unaffected.';
function trainingWeek(iso){
    const date=new Date(new Date(iso).toLocaleDateString('sv-SE',{timeZone:'Australia/Sydney'})+'T00:00:00Z');
    return date.getTime()-(date.getUTCDay()+6)%7*86400000;
}
function documentFor(tier,style,extras=0,learn='none',preferred=[],checkin='',call='') {
    if(!Array.isArray(preferred)||preferred.length>5||(tier==='voice'&&preferred.length)||
       preferred.some((iso,i)=>typeof iso!=='string'||iso.length!==24||!Number.isFinite(Date.parse(iso))||
       new Date(iso).toISOString()!==iso||(i>0&&Date.parse(iso)-Date.parse(preferred[i-1])<2700000)))return null;
    preferred=preferred.slice(0,1+extras);
    if(!['none','weekly','upfront','call'].includes(learn))return null;
    if(!Number.isInteger(extras)||extras<0||extras>4||(extras&&tier==='voice'))return null;
    if(!Object.hasOwn(styles,style)||!Object.hasOwn(delivery,tier))return null;
    const plan=tier==='local'?local:plans.find(p=>p.key===tier);
    const weekly=plan.amount/100+90*extras;
    const pt=tier!=='voice';
    if(checkin||preferred.some(start=>trainingWeek(start)!==trainingWeek(preferred[0])))return null;
    const first='Your first '+(tier==='zoom'?'live Zoom':'in-person')+' appointment each week is 65 minutes. Start with a 20-minute accountability check-in, followed by 45 minutes of PT. Shannon also reviews your data and sends you a weekly voice-note check-in in Balance. No extra booking is needed. ';
    const support=tier==='voice'?'Weekly training updates, a personalised meal plan and a weekly voice-note check-in with Shannon.':
        first+'Training program, calorie-tracking support'+(tier==='zoom'?' and personalised meal plan':'')+'. Extra 45-minute PT sessions are optional at A$90 each and require separate agreement.'+(tier==='zoom'?' An extra weekly Zoom slot renews at A$90 per week until cancelled.':'');
    const included=extras?first+extras+' extra 45-minute PT session'+(extras>1?'s':'')+' at A$90 each per week, after your first appointment in the same Sydney week. Training program, calorie-tracking support'+(tier==='zoom'?' and personalised meal plan':'')+'.':support;
    const clauses=[
        ['Your coaching',included+' Balance app access is included. Balance Learn is optional and billed separately only if agreed.'],
        ['Payment',(extras?'A$125 base + A$'+90*extras+' for '+extras+' extra PT session'+(extras===1?'':'s')+' each week. Extras renew with the package and share its 12-payment minimum and cancellation terms. ':'')+'All prices are AUD including GST. A$'+(weekly+99)+' today covers week one and A$99 onboarding once. Then A$'+weekly+' every seven days. Minimum 12 weekly payments, A$'+(weekly*12+99).toLocaleString('en-AU')+' total including onboarding. Signing alone does not take payment. Your agreement starts when payment succeeds.'],
        ['Renewal and cancellation','After the minimum, billing continues weekly until cancelled. '+(tier==='local'?'Give 30 days’ notice by email.':'Cancel before the next payment with no additional notice.')+' Early cancellation takes effect no sooner than the end of the minimum. Contact shannon@balanceneurosciencefitness.com or use Balance membership settings.'],
        ...(pt?[['Missed PT sessions',missed]]:[]),
        ['Health and safety','Exercise carries risk. Tell Shannon about injuries, medical conditions and changes that affect training. Stop if you feel pain or unwell. Seek medical advice where appropriate. Coaching and general nutrition guidance do not replace medical care. Results vary.'],
        ['Your rights and privacy','Nothing here limits your consumer guarantees or remedies under Australian Consumer Law. Balance stores this agreement, your account identity and signature privately to administer coaching and resolve questions. You can retrieve a signed copy from your Balance account.'],
        ['Electronic signature','I have reviewed this agreement, agree to its terms and recurring payments, and consent to signing electronically. I intend my handwritten signature to confirm my acceptance.']
    ];
    let addOn={};
    if(learn!=='none'){
        const rate=learn==='call'?90:learn==='weekly'?30:0;
        const once=learn==='upfront'?249:0;
        const first=weekly+99+rate+once,during=weekly+rate,minimum=weekly*12+99+rate*12+once;
        const support=learn==='call'?'a dedicated 60-minute coaching call each week':'weekly check-in support. Talk the lessons through with Shannon during your weekly check-in';
        const cost=once?'A$249 once':('A$'+rate+'/week for 12 weeks');
        const breakdown='A$'+first+' today including A$99 onboarding once. A$'+during+'/week for 12 weeks. Minimum A$'+minimum.toLocaleString('en-AU')+' total. Learn ends after 12 weeks. Coaching continues at A$'+weekly+'/week until cancelled.';
        clauses[0][1]=included+' Balance app access is included.';
        clauses[1][1]='All prices in AUD including GST. '+(extras?'A$125 base plus '+extras+' × A$90 recurring extra PT sessions each week under the same minimum and cancellation terms. ':'')+'Balance Learn '+cost+'. '+breakdown+' Signing alone does not take payment. Your agreement starts when payment succeeds.';
        clauses.splice(2,0,['Balance Learn','Twelve weeks of app lessons with '+support+'. '+cost+'.']);
        addOn={learnWeeks:12,learn,first,during,minimum,breakdown,learnCost:rate+once};
    }
    if(call&&learn!=='call')return null;
    const appointments=preferred.map((start,i)=>({start,kind:'member_'+tier+(i?'_pt':'_first'),seat:i+1}));

    if(call)appointments.push({start:call,kind:'learn_call',seat:1});
    if(appointments.length){
        let free=0;
        for(const a of [...appointments].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start))){
            if(typeof a.start!=='string'||!Number.isFinite(Date.parse(a.start))||new Date(a.start).toISOString()!==a.start||Date.parse(a.start)<free)return null;
            free=Date.parse(a.start)+60000*(a.kind==='member_local_first'?80:a.kind==='member_zoom_first'?65:a.kind==='member_zoom_pt'?45:60);
        }
        addOn.appointments=appointments;
        if(call)addOn.callTime=call;

        const date=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Sydney',dateStyle:'medium',timeStyle:'short'});
        clauses.splice(-1,0,['First-week appointments (Sydney)',appointments.map(a=>(a.kind==='learn_call'?'Learn call':a.seat===1?'Check-in + PT (65 min)':'Extra PT (45 min)')+' '+date.format(new Date(a.start))).join(' · ')+'. Times are held during checkout and rechecked after payment. Wait for the calendar invitation. If availability changes, choose another time at no extra cost. Book subsequent weeks separately.']);
        if(preferred.length)addOn.preferred=preferred;
    }
    return {...(pt?{firstMinutes:65,weeklyVoiceReview:true}:{}),version:pt?'coaching-20261228-voice-v6':learn!=='none'?'coaching-20261228-learn-v4':extras?'coaching-20261228-pt-v2':'coaching-20261227-v1',...addOn,...(extras?{extras}:{}),tier,style,...goalTracks.get(style),title:styles[style],delivery:delivery[tier],weekly,termsVersion:plan.termsVersion,clauses};
}
function validInk(ink) {
    if(!Array.isArray(ink)||!ink.length||ink.length>100||JSON.stringify(ink).length>90000)return false;
    let distance=0;
    for(const stroke of ink){
        if(!Array.isArray(stroke)||!stroke.length)return false;
        for(const [i,p] of stroke.entries()){
            if(!Array.isArray(p)||p.length!==2||!p.every((n,k)=>Number.isInteger(n)&&n>=0&&n<=(k?240:800)))return false;
            if(i)distance+=Math.hypot(p[0]-stroke[i-1][0],p[1]-stroke[i-1][1]);
        }
    }
    return distance>=40;
}
// One recurring Stripe item keeps cancellation and billing in sync for the whole package.
function ptPackage(doc,metadata,base){
    if(doc?.firstMinutes===65)metadata.pt_terms='first65';
    if(doc?.weeklyVoiceReview)metadata.weekly_voice_review='included';
    if(!doc?.extras)return base;
    const count=1+doc.extras,amount=doc.weekly*100;
    Object.assign(metadata,{extra_pt_weekly:String(doc.extras),calls_per_week:String(count),
        initial_amount_minor:String(amount+9900),minimum_total_minor:String(amount*12+9900)});
    return {quantity:1,price_data:{currency:'aud',unit_amount:amount,tax_behavior:'inclusive',recurring:{interval:'week'},
        product_data:{name:'Balance · '+doc.delivery+' · '+count+' sessions/week',
        description:'A$125 base + '+doc.extras+' × A$90 extra weekly PT. First session each week is 65 minutes (20 min check-in then 45 min PT). Extra sessions are 45 minutes.'}}};
}
function learnItems(doc,metadata){
    if(!doc?.learn)return [];
    Object.assign(metadata,{coaching_learn:doc.learn,learn_weeks:String(doc.learnWeeks||10),initial_amount_minor:String(doc.first*100),minimum_total_minor:String(doc.minimum*100)});
    return [{quantity:1,price_data:{currency:'aud',unit_amount:doc.learnCost*100,tax_behavior:'inclusive',product_data:{
        name:'Balance Learn · '+(doc.learn==='upfront'?(doc.learnWeeks||10)+' weeks upfront':(doc.learn==='call'?'60-minute weekly call · ':'')+'weekly lessons ('+(doc.learnWeeks||10)+' weeks)'),
        description:doc.breakdown}}}];
}
module.exports={learnItems,ptPackage,documentFor,validInk,local};
