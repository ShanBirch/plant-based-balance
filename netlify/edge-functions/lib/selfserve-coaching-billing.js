import {isStandardTextSubscription,verifyStandardTextSubscription,ensureTextCoachingRelationship} from './standard-text-coaching-billing.js';
const legacyVersions = new Set(["standard_voice_7500_13w_20261101_v1","standard_zoom_12500_13w_20261101_v1"]);
export const EXTRA_COACHING_PLANS=[{"key":"voice","amount":7500,"price":"price_1UWnyfCGCyRUsOfK1MOjgOMq","product":"prod_balance_voice_support_20261101","name":"Voice support","plan":"standard_voice_coaching_weekly","checkinFormat":"voice","calls":0,"minimumWeeks":12,"termsVersion":"standard_voice_7500_12w_99_20261227_v2","renewal":"weekly","onboarding":9900},{"key":"zoom","amount":12500,"price":"price_1UWnygCGCyRUsOfKqOS6nA6f","product":"prod_balance_zoom_support_20261101","name":"Zoom coaching","plan":"standard_zoom_coaching_weekly","checkinFormat":"voice","calls":1,"minimumWeeks":12,"termsVersion":"standard_zoom_12500_12w_99_20261227_v2","renewal":"weekly","onboarding":9900}];
const localPlan={key:'local',plan:'standard_local_coaching_weekly',termsVersion:'standard_local_12500_12w_99_20261227_v2',amount:12500,calls:1,checkinFormat:'voice',renewal:'weekly'};
export function isSelfServeCoachingSubscription(s){return s?.metadata?.balance_plan===localPlan.plan||isStandardTextSubscription(s)||EXTRA_COACHING_PLANS.some(p=>s?.metadata?.balance_plan===p.plan||s?.items?.data?.some(i=>i.price?.id===p.price));}
export function verifySelfServeCoachingSubscription(s){
 if(isStandardTextSubscription(s)){verifyStandardTextSubscription(s);return;}if(!isSelfServeCoachingSubscription(s))return;
 const p=[localPlan,...EXTRA_COACHING_PLANS].find(p=>p.plan===s.metadata?.balance_plan),m=s.metadata||{},items=s.items?.data||[];
 const legacy = p && legacyVersions.has(m.paid_agreement) && m.paid_agreement.startsWith('standard_'+p.key+'_') && m.commitment_weeks==='13';
 const current = p && m.paid_agreement===p.termsVersion && m.commitment_weeks==='12'
     && (m.membership_change_source==='website' || (m.onboarding_minor==='9900' && !!m.agreement_id));
 const learn=m.coaching_learn,firstLearn=learn==='upfront'?24900:learn==='call'?9000:learn==='weekly'?3000:0;
 if(learn!==undefined&&(!firstLearn||!current||!['10','12'].includes(m.learn_weeks)||m.membership_change_source))throw Object.assign(Error('Invalid Learn selection'),{standardTextMembership:true});
 const extra=m.extra_pt_weekly===undefined?0:Number(m.extra_pt_weekly);
 if(m.extra_pt_weekly!==undefined&&(!current||m.membership_change_source||!['zoom','local'].includes(p.key)||!(/^[1-4]$/).test(m.extra_pt_weekly)||
    m.initial_amount_minor!==String(22400+extra*9000+firstLearn)||m.minimum_total_minor!==String(159900+extra*108000+firstLearn*(learn==='upfront'?1:Number(m.learn_weeks||10)))))throw Object.assign(Error('Invalid extra sessions'),{standardTextMembership:true});
 const combined=items.length===2&&m.learn_weeks==='12'&&['call','weekly'].includes(learn);
 if(combined){
  if(items[0]?.price?.unit_amount===firstLearn)items.reverse();
  const add=items[1]?.price;
  if(items[1]?.quantity!==1||add?.unit_amount!==firstLearn||add.currency!=='aud'||add.recurring?.interval!=='week'||add.recurring.interval_count!==1)
   throw Object.assign(Error('Invalid Learn price'),{standardTextMembership:true});
 }
 const price=items[0]?.price;
 if(!p||!m.user_id||(!legacy&&!current)||m.cancellation_notice_days!==(p===localPlan?'30':'0')||m.checkin_format!==p.checkinFormat||m.calls_per_week!==String(p.calls+extra)||m.renewal_policy!==p.renewal||(!combined&&items.length!==1)||items[0].quantity!==1||(p===localPlan||extra?!m.agreement_id:price.id!==p.price)||price.unit_amount!==p.amount+extra*9000||price.currency!=='aud'||price.recurring?.interval!=='week'||price.recurring.interval_count!==1)throw Object.assign(Error('Coaching membership price, owner or agreement mismatch'),{standardTextMembership:true});
}
export async function ensureSelfServeCoachingRelationship(s,query){
 verifySelfServeCoachingSubscription(s);if(isStandardTextSubscription(s))return ensureTextCoachingRelationship(s,query);if(!isSelfServeCoachingSubscription(s)||s.status!=='active')return;
 const uid=s.metadata.user_id,coach='00a6605e-8edb-4917-85ba-24a23f179059';
 await query('coach_clients?on_conflict=coach_id,client_id',{method:'POST',prefer:'resolution=ignore-duplicates,return=minimal',body:{coach_id:coach,client_id:uid,status:'active',assigned_at:new Date().toISOString()}});
}
