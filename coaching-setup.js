'use strict';
(async()=>{
 const $=id=>document.getElementById(id);
 const message=text=>{$('status').textContent=text};
 const key='balancePendingCoaching';
 try{
  const fragment=location.hash.slice(1);
  if(/^[a-f0-9-]{36}$/.test(fragment)){
   history.replaceState(null,'',location.pathname);
   sessionStorage.setItem(key,fragment);
  }
  const token=sessionStorage.getItem(key);
  if(!token){message('Open your private link from the Balance setup email. If you already linked your coaching, open My signed agreements.');return}
  const auth=window.supabaseClient.auth;
  const session=(await auth.getSession()).data.session;
  if(!session||session.user.is_anonymous){
   message('Create an account or sign in to finish setup.');$('access').hidden=false;return;
  }
  $('identity').textContent='Signed in as '+session.user.email;
  $('link').hidden=false;
  message('Only the verified email used for this agreement can link the purchase.');
  $('activate').onclick=async()=>{
   $('activate').disabled=true;
   try{
    const fresh=(await auth.getSession()).data.session;
    if(fresh?.user.id!==session.user.id)throw Error('Sign in again and reopen your private link.');
    const res=await fetch('/.netlify/functions/coaching-membership?claim=1',{method:'POST',cache:'no-store',
     headers:{Authorization:'Bearer '+fresh.access_token,'Content-Type':'application/json'},body:JSON.stringify({token})});
    const data=await res.json();
    if(!res.ok||!data.linked)throw Error(data.error||'Unable to link coaching. Contact Shannon for help.');
    sessionStorage.removeItem(key);$('link').hidden=true;$('continue').hidden=false;
    $('book-pt').hidden=!['local','zoom'].includes(data.tier)&&!data.learnCall;
    if(data.learnCall)$('book-pt').textContent='Open coaching bookings and Learn calls';
    message('Your coaching is linked. You can go straight into Balance. Shannon will add your workouts and meal plan when they’re ready.');
   }catch(error){message(error.message);$('activate').disabled=false}
  };
 }catch{message('Could not load setup. Open the link on your personal device and try again.')}
})();
