// This bootstrap replaces the player in the public site build.
(function(){
 if(window.__courseLoader)return;
 let loading,loadedFor,requested=false;
 const uid=()=>window.currentUser?.id;
 const allowed=()=>!!uid()&&!window.guestMode&&window.BalanceCourseAccess?.locked()===false;
 function gate(){
  const host=document.getElementById('learning-content');
  if(!host)return;
  host.innerHTML='<section style="padding:24px 16px max(48px,env(safe-area-inset-bottom));max-width:520px;margin:auto"><h2>Balance courses</h2><p></p><button class="course-detail-primary" type="button"></button></section>';
  const retry=allowed()||(!window.BalanceCourseAccess?.ready()&&uid());
  host.querySelector('p').textContent=retry?'Checking your course access…':'A course purchase is required to open lessons and quizzes. Your saved progress stays here.';
  const button=host.querySelector('button');
  button.textContent=retry?'Try again':'View course options';
  button.onclick=retry?()=>window.BalanceCourseAccess?.refresh().then(open):()=>window.BalanceMetaAdTrial?.openCourseCheckout?.();
 }
 async function ensure(){
  if(!allowed()||loadedFor===uid())return;
  if(loading)return loading;
  const id=uid();
  loading=(async()=>{
   const session=(await window.supabaseClient.auth.getSession()).data?.session;
   if(session?.user?.id!==id)return;
   const res=await fetch('/.netlify/functions/course-player',{cache:'no-store',headers:{Authorization:'Bearer '+session.access_token,'X-Course-User':id}});
   if(!res.ok)throw Error('Course unavailable');
   const code=await res.text();
   if(uid()!==id||!allowed()||!code.includes('initializeBalanceLearning'))return;
   const script=document.createElement('script');
   script.textContent=code;
   document.head.append(script);
   script.remove();
   if(window.initLearning===open)throw Error('Course unavailable');
   loadedFor=id;
  })().catch(()=>{if(requested)gate();}).finally(()=>{loading=null;});
  return loading;
 }
 async function open(){
  requested=true;
  gate();
  await ensure();
  if(allowed()&&loadedFor===uid())return window.initLearning();
 }
 window.__courseLoader=ensure;
 const reset=()=>{
  if(loadedFor&&(!allowed()||uid()!==loadedFor))location.reload();
 };
 window.addEventListener('focus',reset);
 window.addEventListener('pbbInitComplete',reset);
 // Dispose of the in-memory player on session change, including shared devices.
 const bind=()=>{
  if(!window.supabaseClient?.auth?.onAuthStateChange)return;
  window.supabaseClient.auth.onAuthStateChange((event,session)=>{
   if(loadedFor&&(event==='SIGNED_OUT'||session?.user?.id!==loadedFor))location.reload();
  });
  window.removeEventListener('pbbInitComplete',bind);
 };
 window.addEventListener('pbbInitComplete',bind);
 bind();
 window.initLearning=window.renderLearningHome=open;
 window.openCoursePage=window.startLesson=()=>allowed()?open():window.BalanceMetaAdTrial?.openCourseCheckout?.();
 window.addEventListener('balanceCourseAccessReady',()=>{
  if(loadedFor&&(loadedFor!==uid()||!allowed())){location.reload();return;}
  if(!loadedFor)(requested?open():ensure());
 });
 ensure();
})();
