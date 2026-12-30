const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('js/dashboard/dashboard-script-5-initialize_stripe_for_inapp_pu.js','utf8');
function extract(name){const start=source.indexOf('function '+name+'(');const next=/\n(?:async )?function /.exec(source.slice(start+1));return (name==='checkAndTriggerOnboarding'?'async ':'')+source.slice(start,next?start+1+next.index:source.length);}
function runtime(){
 const values=new Map(),classes=new Set(['active']);
 const modal={style:{display:'flex'},dataset:{launchState:'open'},classList:{contains:x=>classes.has(x),remove:x=>classes.delete(x)}};
 const window={location:{search:''},currentUser:{id:'prepared',user_metadata:{balance_onboarding_mode:'coach_guided',balance_coach_prepared:true}},_onboardingWizardPending:true};
 const storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 window.localStorage=storage;
 vm.runInNewContext(fs.readFileSync('lib/onboarding-progress.js','utf8'),{window});
 const calls=[];const c={window,URLSearchParams,document:{getElementById:()=>modal},localStorage:storage,setOnboardingScrollLock:v=>calls.push(['scroll',v]),setOnboardingNavigationGate:v=>calls.push(['gate',v])};
 vm.createContext(c);for(const fn of ['enterCoachPreparedDashboard','isOnboardingNavigationLocked','checkAndTriggerOnboarding','initOnboardingWizard'])vm.runInContext(extract(fn),c);
 return {c,window,values,modal,calls};
}
test('prepared account opens directly without completing profile, consent or tour records',async()=>{
 const {c,window,values,modal,calls}=runtime();
 window.BalanceOnboardingProgress.save('setup',{screen:'intro'});
 await c.checkAndTriggerOnboarding();
 assert.equal(modal.style.display,'none');assert.equal(modal.dataset.launchState,undefined);
 assert.equal(window._onboardingWizardPending,false);assert.equal(c.isOnboardingNavigationLocked(),false);
 assert.deepEqual(calls,[['scroll',false],['gate',false]]);
 assert.equal(values.size,0);assert.equal(window.currentUser.user_metadata.balance_app_tour_completed_at,undefined);
 assert.equal(window.userProfile,undefined);assert.equal(window.currentUser.user_metadata.age,undefined);
 c.initOnboardingWizard();assert.equal(modal.style.display,'none'); // late deferred trigger
});
test('fresh-device and reopened entry is account-scoped and leaves ordinary setup intact',()=>{
 const {c,window,modal}=runtime();
 assert.equal(c.initOnboardingWizard(),true);assert.equal(c.isOnboardingNavigationLocked(),false);
 window.currentUser={id:'ordinary',user_metadata:{}};
 modal.style.display='flex';window._onboardingWizardPending=true;
 assert.equal(c.enterCoachPreparedDashboard(),false);assert.equal(c.isOnboardingNavigationLocked(),true);
 window.currentUser={id:'prepared',user_metadata:{balance_onboarding_mode:'coach_guided',balance_coach_prepared:true}};window.guestMode=true;
 assert.equal(window.BalanceOnboardingProgress.isCoachPreparedMember(),false);window.guestMode=false;window.isAdminViewing=true;
 assert.equal(window.BalanceOnboardingProgress.isCoachPreparedMember(),false);
});
test('an existing session refreshes the prepared preference after an admin change',async()=>{
 const {c,window,modal}=runtime();
 window.currentUser.user_metadata={balance_onboarding_mode:'coach_guided'};
 window.supabaseClient={auth:{getUser:async()=>({data:{user:{id:'prepared',user_metadata:{balance_onboarding_mode:'coach_guided',balance_coach_prepared:true}}}})}};
 await c.checkAndTriggerOnboarding();
 assert.equal(modal.style.display,'none');assert.equal(c.isOnboardingNavigationLocked(),false);
 assert.equal(window.currentUser.user_metadata.balance_coach_prepared,true);
});

test('verified read-only admin preview opens Home without target auth metadata or profile writes',async()=>{
 const {c,window,modal,values}=runtime();
 window.isAdminViewing=true;
 window.currentUser={id:'viewed-member',user_metadata:{name:'Jennie'}};
 window.supabaseClient={auth:{getUser:async()=>{throw Error('Must not replace target identity with admin');}}};
 await c.checkAndTriggerOnboarding();
 assert.equal(modal.style.display,'none');assert.equal(c.isOnboardingNavigationLocked(),false);
 assert.equal(c.initOnboardingWizard(),true);
 assert.equal(window.currentUser.id,'viewed-member');assert.equal(values.size,0);
 assert.equal(window.userProfile,undefined);
});

test('cached session without any coach flags refreshes before opening the questionnaire',async()=>{
 const {c,window,modal}=runtime();
 window.currentUser.user_metadata={};window._pbbUsingCachedSessionUser=true;
 window.supabaseClient={auth:{getUser:async()=>({data:{user:{id:'prepared',user_metadata:{balance_onboarding_mode:'coach_guided',balance_coach_prepared:true}}}})}};
 await c.checkAndTriggerOnboarding();
 assert.equal(modal.style.display,'none');assert.equal(c.isOnboardingNavigationLocked(),false);
});

for(const tier of ['local','zoom','voice','text'])test(tier+' coaching skips setup and waits for an assigned program without writing profile or tour completion',async()=>{
 const {c,window:w,values}=runtime();
 w.currentUser.user_metadata={};
 w.userProfile={id:'prepared',subscription_status:'active',subscription_plan:'standard_'+tier+'_coaching_weekly'};
 w.BalanceOnboardingProgress.save('setup',{screen:'intro'});
 await c.checkAndTriggerOnboarding();
 assert.equal(c.isOnboardingNavigationLocked(),false);
 assert.equal(values.size,0);
 assert.equal(w.userProfile.onboarding_complete,undefined);
 assert.equal(w.BalanceOnboardingProgress.awaitingWorkout(),true);
 w.activeCustomProgramCache={is_active:true,start_date:'2027-01-04',weekly_schedule:[{day:'Mon'}],user_id:'other'};
 assert.equal(w.BalanceOnboardingProgress.awaitingWorkout(),true);
 w.activeCustomProgramCache.user_id='prepared';
 assert.equal(w.BalanceOnboardingProgress.awaitingWorkout(),false);
 w.currentUser={id:'other'};
 assert.equal(w.BalanceOnboardingProgress.coachManaged(),false);
});
test('invitations, direct guidance and transfers bypass setup while independent and guest entry are unchanged',()=>{
 const {window:w}=runtime(),p=w.BalanceOnboardingProgress;
 w.currentUser.user_metadata={balance_onboarding_mode:'coach_guided'};
 assert.equal(p.coachManaged(),true);
 w.currentUser.user_metadata={};
 w.userProfile={id:'prepared',subscription_status:'active',subscription_plan:'balance_learn_weekly'};
 assert.equal(p.coachManaged(),false);
 w.userProfile.is_transferred_client=true;
 assert.equal(p.coachManaged(),true);
 w.userProfile=null;
 for(const key of ['active','standardText','coachAssigned']){
  w.BalanceFreeStarter={[key]:()=>true};assert.equal(p.coachManaged(),true);
 }
 w.guestMode=true;assert.equal(p.coachManaged(),false);
});
test('a missing coached meal plan does not load a demo, generate a plan or display the generator',async()=>{
 const {window:w,c}=runtime();
 const elements={};c.document.getElementById=id=>elements[id]??={style:{}};
 w.supabaseClient={from(){return this},select(){return this},eq(){return this},order(){return this},limit(){return this},async maybeSingle(){return {data:null}}};
 c.localStorage.getItem=()=>{throw Error('no local demo')};
 c._aiMealPlanCache={user_id:'someone-else'};
 vm.runInContext(extract('showAiPlanEmpty'),c);
 vm.runInContext('async '+extract('loadExistingAiMealPlanInner'),c);
 await c.loadExistingAiMealPlanInner();
 assert.equal(c._aiMealPlanCache,null);
 assert.equal(elements['ai-plan-empty'].style.display,'none');
 assert.equal(elements['coach-meal-note'].hidden,false);
 w.currentUser={id:'ordinary'};
 c.showAiPlanEmpty();
 assert.equal(elements['coach-meal-note'].hidden,true);
 assert.equal(elements['ai-plan-empty'].style.display,'block');
});

test('the coach can use personal templates and history without an assigned program, even during startup',()=>{
 const {window:w}=runtime();
 const flow=w.BalanceOnboardingProgress;
 w.currentUser={id:'00a6605e-8edb-4917-85ba-24a23f179059',user_metadata:{balance_onboarding_mode:'coach_guided'}};
 w.LevelUpCoaching={managed:()=>true};
 w.BalanceFreeStarter={coachAssigned:()=>true};
 w.activeCustomProgramCache=null;
 assert.equal(flow.isCoachGuidedMember(),false);
 assert.equal(flow.coachManaged(),false);
 assert.equal(flow.awaitingWorkout(),false);
 w.currentUser.email='shannonrhysbirch@gmail.com';
 w.userProfile={id:w.currentUser.id,onboarding_complete:true};
 assert.equal(flow.awaitingWorkout(),false);
 w.currentUser={id:'new-client',user_metadata:{balance_onboarding_mode:'coach_guided'}};
 assert.equal(flow.awaitingWorkout(),true);
});
