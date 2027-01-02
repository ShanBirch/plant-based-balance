(function(){
 let twelve=false,owner=null,locked=true,pending=null;
 async function refresh(){
  const uid=window.currentUser?.id;if(!uid||!window.supabaseClient)return;
  if(pending)return pending;
  pending=(async()=>{try{
   const session=await window.supabaseClient.auth.getSession();
   if(session.data?.session?.user?.id!==uid)return;
   const result=await window.supabaseClient.rpc('my_balance_courses_locked');
   if(window.currentUser?.id!==uid)return;
   if(result.error||typeof result.data!=='boolean')return;
   const course=result.data?null:await Promise.resolve(window.supabaseClient.rpc('my_coaching_twelve')).catch(()=>null);
   if(window.currentUser?.id!==uid)return;
   twelve=course?.data===true&&!course.error;
   if(owner===uid&&locked===result.data)return;owner=uid;locked=result.data;
   window.dispatchEvent(new CustomEvent('balanceCourseAccessReady'));
   window.pbbNextSteps?.refresh?.();
   if(document.getElementById('view-learning')?.getClientRects().length)window.renderLearningHome?.();
  }catch{locked=true;}finally{pending=null;}})();return pending;
 }
 window.BalanceCourseAccess={bridge:()=>owner===window.currentUser?.id&&owner==="2f67ca67-7566-48d6-b29f-b2d73caa24d4"&&!locked,twelve:()=>twelve&&owner===window.currentUser?.id&&!locked,ready:()=>owner===window.currentUser?.id,locked:()=>owner!==window.currentUser?.id||locked,refresh};
 window.addEventListener('pbbInitComplete',refresh);document.addEventListener('pbbInitComplete',refresh);window.addEventListener('focus',refresh);
 document.addEventListener('DOMContentLoaded',()=>{let count=0;const timer=setInterval(()=>{refresh();if(owner===window.currentUser?.id&&owner||++count>120)clearInterval(timer);},500);});
})();
