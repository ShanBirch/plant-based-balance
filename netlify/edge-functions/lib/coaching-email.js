// Render both formats from the same steps. Only the private setup link carries a claim.
const escapeHtml=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export function coachingEmail({email,claimToken,details}){
 const site='https://balanceneurosciencefitness.com';
 const blocks=[
  ['heading','Welcome to Balance!'],
  ['p','Your first payment is confirmed.'],
  ...(claimToken?[
   ['heading','1. Set up your account'],
   ['p','On your phone, open the private link below and choose “Create your Balance account”. Enter '+email+' and choose a password.'],
   ['link','Set up my coaching',site+'/coaching-setup#'+encodeURIComponent(claimToken)],
   ['p','Already have a Balance account with this email? Choose “Sign in to Balance” and use your usual login.'],
   ['heading','2. Link your coaching'],
   ['p','If you get a verification email, confirm your email address. Then reopen the private link above, sign in if asked and tap “Link my coaching”. Keep this link private.']
  ]:[]),
  ['heading',(claimToken?'3. ':'')+'Download the Balance app'],
  ['link','iPhone · App Store','https://apps.apple.com/app/balance-fitness-gamified/id6761238161'],
  ['link','Android · Google Play','https://play.google.com/store/apps/details?id=com.fitgotchi.app'],
  ['p','Open Balance and sign in '+(claimToken?'with '+email+' and the password you just set, or use your existing login.':'using your usual login for '+email+'.')],
  ['p','If the email fields are hidden, tap “Sign in with email instead”. If you forgot your password, tap “Forgot your password?” on the sign-in screen.'],
  ['p','You can skip the questionnaire. I’ll prepare your workouts and meal plan personally. They’ll appear in Balance as I add them. You can message me in Inbox in the meantime.'],
  ['heading','Your coaching'],
  ...details.map(line=>['p',line]),
  ['link','View my signed agreement',site+'/coaching-agreement?copies=1'],
  ['p','For help or cancellation, email shannon@balanceneurosciencefitness.com.']
 ];
 const text=blocks.map(([,label,url])=>url?label+'\n'+url:label).join('\n\n');
 const html='<div style="max-width:540px;margin:auto;padding:16px;background:#fff;color:#202e29;font:16px/1.5 Arial,sans-serif;overflow-wrap:anywhere">'+blocks.map(([type,label,url])=>{
  const copy=escapeHtml(label);
  if(type==='link')return '<a style="display:block;margin:10px 0;padding:13px 8px;background:#185644;color:#fff;text-decoration:none;text-align:center;font-weight:bold;border-radius:10px" href="'+escapeHtml(url)+'">'+copy+'</a>';
  if(type==='heading')return '<h2 style="font-size:21px;margin:18px 0 6px">'+copy+'</h2>';
  return '<p style="margin:8px 0 14px">'+copy+'</p>';
 }).join('')+'</div>';
 return {text,html};
}
