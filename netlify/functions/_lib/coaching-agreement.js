const plans = require('../../../lib/coaching-memberships.json');
const styles = {
    glutes: 'Women’s Glutes & Core',
    strength: 'Men’s Strength & Muscle',
    stability: 'Balance & Stability',
};
const delivery = {voice: 'Online coaching', zoom: 'Zoom PT', local: 'Face-to-face PT at Snap Fitness Tweed South'};
const local = {...plans.find(p=>p.key==='zoom'), key:'local', name:delivery.local,
    plan:'standard_local_coaching_weekly', termsVersion:'standard_local_12500_12w_99_20261227_v2',
    price:null, product:null};
const missed = 'Your training week runs from Monday 12 am to the next Monday 12 am, Sydney time. Give at least 24 hours’ notice before your PT session to receive a replacement credit. The replacement must take place in the same training week as the original session. Unused replacement credit expires at the end of that week. Less notice or a no-show forfeits that session. If Shannon cancels, you can choose a replacement or credit without this expiry. Reasonable exceptions, including illness, emergencies and lack of available replacement times, will be considered. Your Australian Consumer Law rights remain unaffected.';
function documentFor(tier,style) {
    if(!Object.hasOwn(styles,style)||!Object.hasOwn(delivery,tier))return null;
    const plan=tier==='local'?local:plans.find(p=>p.key===tier);
    const weekly=plan.amount/100;
    const pt=tier!=='voice';
    const support=tier==='voice'?'Weekly training updates, a personalised meal plan and a weekly voice-note check-in with Shannon.':
        'One 45-minute '+(tier==='zoom'?'live Zoom':'in-person')+' PT session and one separate 20-minute accountability check-in each week. Training program, calorie-tracking support'+(tier==='zoom'?' and personalised meal plan':'')+'. Extra 45-minute PT sessions are optional at A$90 each and require separate agreement.'+(tier==='zoom'?' An extra weekly Zoom slot renews at A$90 per week until cancelled.':'');
    const clauses=[
        ['Your coaching',support+' Balance app access is included. Balance Learn is optional and billed separately only if agreed.'],
        ['Payment','All prices are AUD including GST. A$'+(weekly+99)+' today covers week one and A$99 onboarding once. Then A$'+weekly+' every seven days. Minimum 12 weekly payments, A$'+(pt?'1,599':'999')+' total including onboarding. Signing alone does not take payment. Your agreement starts when payment succeeds.'],
        ['Renewal and cancellation','After the minimum, billing continues weekly until cancelled. '+(tier==='local'?'Give 30 days’ notice by email.':'Cancel before the next payment with no additional notice.')+' Early cancellation takes effect no sooner than the end of the minimum. Contact shannon@balanceneurosciencefitness.com or use Balance membership settings.'],
        ...(pt?[['Missed PT sessions',missed]]:[]),
        ['Health and safety','Exercise carries risk. Tell Shannon about injuries, medical conditions and changes that affect training. Stop if you feel pain or unwell. Seek medical advice where appropriate. Coaching and general nutrition guidance do not replace medical care. Results vary.'],
        ['Your rights and privacy','Nothing here limits your consumer guarantees or remedies under Australian Consumer Law. Balance stores this agreement, your account identity and signature privately to administer coaching and resolve questions. You can retrieve a signed copy from your Balance account.'],
        ['Electronic signature','I have reviewed this agreement, agree to its terms and recurring payments, and consent to signing electronically. I intend my handwritten signature to confirm my acceptance.']
    ];
    return {version:'coaching-20261227-v1',tier,style,title:styles[style],delivery:delivery[tier],weekly,termsVersion:plan.termsVersion,clauses};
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
module.exports={documentFor,validInk,local};
