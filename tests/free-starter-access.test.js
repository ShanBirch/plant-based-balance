const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
test('the actual first lesson supplies the eight questions required by the guarded completion API',()=>{
    const source=read('lib/learning-inline.js');
    const first=source.indexOf("id: 'mind-1-1', unitId:");
    const next=source.indexOf("id: 'mind-1-2', unitId:",first);
    const start=source.lastIndexOf('            {',first);
    const end=source.lastIndexOf('            },',next);
    const lesson=new Function('GAME_TYPES','LEARNING_IMAGES','return ('+source.slice(start,end)+'            });')(new Proxy({},{get:(_,key)=>key}),new Proxy({},{get:()=>''}));
    assert.equal(lesson.id,'mind-1-1');
    assert.equal(lesson.games.length,8);
    assert.ok(lesson.games.every(game=>game.type));
});
function storage() { const values = new Map(); return { getItem: key => values.get(key) || null, setItem: (k,v) => values.set(k,String(v)), removeItem: key => values.delete(key) }; }
test('free account creation preserves authentication and never enters the paid signup route',()=>{
    const source=read('login.html');
    const body=source.slice(source.indexOf('        function hasPendingFreeStarter()'),source.indexOf('        const dedicatedOnboardingTestEmails'));
    const sessionStorage=storage();
    const context={sessionStorage,localStorage:storage(),URLSearchParams,window:{location:{search:'?redirect=%2Fdashboard.html&account_first=1&meta_trial=facebook_5m_foundations_v3'}}};
    vm.runInNewContext(body+'\nthis.entry=signupEntryParams;this.destination=postAuthDestination;this.preview=isAccountFirstPreview;',context);
    assert.equal(context.preview(),true);
    sessionStorage.setItem('pbb_free_starter_invite','x'.repeat(43));
    assert.equal(context.preview(),false);
    assert.equal(context.entry().has('meta_trial'),false);
    assert.equal(context.entry().has('account_first'),false);
    assert.equal(context.destination('#access_token=test'),'/dashboard.html#access_token=test');
    sessionStorage.removeItem('pbb_free_starter_invite');
    context.localStorage.setItem('pbb_free_starter_invite','x'.repeat(43));
    assert.equal(context.preview(),false);
    assert.equal(context.entry().has('meta_trial'),false);
});
function client(reply, token) {
    const sessionStorage = storage(), localStorage = storage();
    if (token) sessionStorage.setItem('pbb_free_starter_invite',token);
    const window = { sessionStorage, localStorage, currentUser: {id:'jessie'}, document: { addEventListener(){}, querySelector(){return null;},getElementById(){return null;} }, fetch: async () => reply };
    vm.runInNewContext(read('lib/free-starter.js'), {window});
    return window;
}
test('only a server-confirmed grant unlocks the starter, and switching accounts removes it', async () => {
    const w = client({ok:true,json:async()=>({starter:{id:'grant',workoutsReady:false,workoutLimit:2}})},'x'.repeat(43));
    assert.equal(w.BalanceFreeStarter.active(),false);
    await w.BalanceFreeStarter.resolve({user:{id:'jessie'},access_token:'test'});
    assert.equal(w.BalanceFreeStarter.active(),true);
    assert.equal(w.BalanceFreeStarter.canStartWorkout(),false);
    assert.equal(w.sessionStorage.getItem('pbb_free_starter_invite'),null);
    assert.equal(w.localStorage.getItem('subscription_status'),null);
    w.currentUser = {id:'another-person'};
    assert.equal(w.BalanceFreeStarter.active(),false);
});
test('invalid or unavailable invitations never unlock access and remain retryable', async () => {
    const w=client({ok:false,json:async()=>({error:'Invitation unavailable'})},'x'.repeat(43));
    await assert.rejects(w.BalanceFreeStarter.resolve({user:{id:'jessie'},access_token:'test'}));
    assert.equal(w.BalanceFreeStarter.active(),false);
    assert.equal(w.BalanceFreeStarter.needsRetry('jessie'),true);
});
test('returning accounts restore access without needing the invitation again', async () => {
    const w=client({ok:true,json:async()=>({starter:{id:'grant',workoutsReady:true,workoutLimit:2}})});
    await w.BalanceFreeStarter.resolve({user:{id:'jessie'},access_token:'test'});
    assert.equal(w.BalanceFreeStarter.active(),true);
    assert.equal(w.BalanceFreeStarter.canStartWorkout(),true);
    assert.match(w.BalanceFreeStarter.welcomeCopy(), /ready in Movement/);
    assert.doesNotMatch(w.BalanceFreeStarter.welcomeCopy(), /awaiting my review/);
    assert.equal(w.BalanceFreeStarter.needsRetry('jessie'),true);
});
test('ordinary accounts get no starter rules',async()=>{
    const w=client({ok:true,json:async()=>({starter:null})});
    let previewRestarts=0;
    w.BalanceMetaAdTrial={resumeAfterStarterCheck:()=>previewRestarts++};
    await w.BalanceFreeStarter.resolve({user:{id:'jessie'},access_token:'test'});
    assert.equal(w.BalanceFreeStarter.active(),false);
    assert.equal(w.BalanceFreeStarter.canStartWorkout(),true);
    assert.equal(previewRestarts,0);
});
test('revoked cached starter access resumes the ordinary route once without retaining a grant',async()=>{
    const w=client({ok:true,json:async()=>({starter:null})});
    w.localStorage.setItem('pbb_free_starter_owner','jessie');
    let resumes=0;
    w.BalanceMetaAdTrial={resumeAfterStarterCheck:()=>resumes++};
    await w.BalanceFreeStarter.resolve({user:{id:'jessie'},access_token:'test'});
    assert.equal(w.BalanceFreeStarter.active(),false);
    assert.equal(resumes,1);
    assert.equal(w.localStorage.getItem('pbb_free_starter_owner'),null);
});
function endpoint({authOk=true, anonymous=false, assignments=[], rows=[], profiles=[], programs=rows, queryError=false, paidContinuation=false,selfSetup=false}={}) {
    const calls=[];
    const exports={};
    vm.runInNewContext(read('netlify/functions/free-starter-access.js'),{
        exports, process:{env:{SUPABASE_URL:'https://test.invalid',SUPABASE_SERVICE_ROLE_KEY:'server-only'}},
        require:name=>name==='node:crypto'?require(name):{supabaseQuery:async(...args)=>{calls.push(args);if(queryError)throw Error('conflict');return args[0].startsWith('coach_clients?') ? assignments : args[0]==='rpc/new_free_month_self_setup_allowed'?selfSetup:args[0]==='rpc/organic_outreach_paid_continuation_allowed'?paidContinuation:args[0].startsWith('users?') ? profiles : args[0].startsWith('custom_workout_programs?') ? programs : rows;}},
        fetch:async()=>({ok:authOk,json:async()=>({id:'verified-user',is_anonymous:anonymous})})
    });
    return {handler:exports.handler,calls};
}
test('standard text membership requires its live billing link and never claims a free grant',async()=>{
 for(const linked of [true,false]){
  const e=endpoint({profiles:[{subscription_status:'active',subscription_plan:'standard_text_coaching_weekly'}],rows:linked?[{id:'paid-link'}]:[]});
  const r=await e.handler({httpMethod:'POST',headers:{authorization:'Bearer test'},body:'{}'});
  assert.equal(r.statusCode,linked?200:409);
  if(linked)assert.deepEqual(JSON.parse(r.body),{starter:null,alreadyMember:true,standardText:true});
  assert.equal(e.calls.some(x=>x[0].startsWith('rpc/')),false);
 }
});
test('standard text marker is account-bound and distinct from free coaching and course access',async()=>{
 const w=client({ok:true,json:async()=>({starter:null,alreadyMember:true,standardText:true})});
 await w.BalanceFreeStarter.resolve({user:{id:'jessie'},access_token:'test'});
 assert.equal(w.BalanceFreeStarter.standardText(),true);assert.equal(w.BalanceFreeStarter.active(),false);assert.equal(w.BalanceFreeStarter.coached(),false);
 assert.equal(w.BalanceFreeStarter.allowsAction({id:'quiz'}),false);assert.equal(w.BalanceFreeStarter.allowsAction({id:'nutrition_tracker_intro'}),true);
 w.currentUser={id:'another'};assert.equal(w.BalanceFreeStarter.standardText(),false);
});
test('only verified new paid continuation carries the existing coaching programme beyond the free term',async()=>{
 const grant={id:'grant',experience:'coached_month_v1',workouts_ready:true,starts_at:'2026-01-01',ends_at:'2026-02-01',setup:{schedule:[{weekday:1}]}};
 for(const allowed of [true,false]){
  const e=endpoint({rows:[grant],profiles:[{subscription_status:'active',subscription_plan:'organic_coaching_continuation_weekly'}],programs:[{id:'real-program'}],paidContinuation:allowed});
  const r=await e.handler({httpMethod:'POST',headers:{authorization:'Bearer test'},body:'{}'});const body=JSON.parse(r.body);
  if(allowed){assert.equal(body.starter.experience,'coached_continuation_v1');assert.equal(body.starter.endsAt,null);assert.equal(body.starter.courseAccess,false);assert.equal(body.starter.paidContinuation,true);}
  else assert.deepEqual(body,{starter:null,alreadyMember:true});
 }
});
test('claim binds to the verified identity, hashes the secret, and ignores a supplied user id',async()=>{
    const e=endpoint({rows:[{id:'grant',workout_limit:2,workouts_ready:false}]});
    const token='x'.repeat(43);
    const r=await e.handler({httpMethod:'POST',headers:{authorization:'Bearer test'},body:JSON.stringify({token,user_id:'attacker'})});
    assert.equal(r.statusCode,200);
    const claim=e.calls.find(call=>call[0]==='rpc/claim_balance_free_starter');
    assert.equal(claim[1].body.p_user_id,'verified-user');
    assert.equal(claim[1].body.p_token_hash,require('node:crypto').createHash('sha256').update(token).digest('hex'));
    assert.equal(r.body.includes(token),false);
    assert.equal(r.body.includes('token_hash'),false);
});
test('a paid member keeps normal paid access instead of being limited to the starter',async()=>{
    const e=endpoint({rows:[{id:'grant',workout_limit:2}],profiles:[{subscription_status:'active'}]});
    const r=await e.handler({httpMethod:'POST',headers:{authorization:'Bearer test'},body:'{}'});
    assert.deepEqual(JSON.parse(r.body),{starter:null,alreadyMember:true});
    assert.equal(e.calls.some(call=>call[0]==='rpc/claim_balance_free_starter'),false);
});

test('coached month returns the server dates, real session count and no course entitlement',async()=>{
    const setup={schedule:[{weekday:2,time:'16:30'},{weekday:5,time:'17:15'},{weekday:7,time:'12:00'}],equipment:'none'};
    const e=endpoint({rows:[{id:'grant',experience:'coached_month_v1',workout_limit:2,workouts_ready:true,starts_at:'2026-10-24T00:00:00Z',ends_at:'2099-11-24T00:00:00Z',setup}],programs:[{id:'real-assigned-program'}]});
    const r=await e.handler({httpMethod:'POST',headers:{authorization:'Bearer test'},body:'{}'});
    const body=JSON.parse(r.body);
    assert.equal(r.statusCode,200);
    assert.equal(body.starter.courseAccess,false);
    assert.equal(body.starter.workoutLimit,3);
    assert.deepEqual(body.starter.setup,setup);
    assert.equal(e.calls.some(call=>call[0].includes('custom_workout_programs?user_id=eq.verified-user')),true);
});

test('coached access fails closed when the assigned program is missing or the free month ended',async()=>{
    const grant={id:'grant',experience:'coached_month_v1',starts_at:'2026-01-01T00:00:00Z',ends_at:'2099-02-01T00:00:00Z'};
    const event={httpMethod:'POST',headers:{authorization:'Bearer test'},body:'{}'};
    const missing=await endpoint({rows:[grant],programs:[]}).handler(event);
    assert.equal(missing.statusCode,409);
    assert.equal(JSON.parse(missing.body).grantUnavailable,true);
    const expired=await endpoint({rows:[{...grant,ends_at:'2000-01-01T00:00:00Z'}],programs:[{id:'existing'}]}).handler(event);
    assert.equal(expired.statusCode,403);
    assert.equal(JSON.parse(expired.body).expired,true);
});
test('starter Home actions describe the free offer without changing ordinary member actions',async()=>{
    const w=client({ok:true,json:async()=>({starter:{id:'grant',workoutsReady:false}})});
    const action={id:'coach_checkin_intro',title:'Paid coaching',body:'Weekly review',action:()=>{throw Error('must not open paid explainer');}};
    assert.equal(w.BalanceFreeStarter.adaptAction(action),action);
    await w.BalanceFreeStarter.resolve({user:{id:'jessie'},access_token:'test'});
    const adapted=w.BalanceFreeStarter.adaptAction(action);
    assert.equal(adapted.title,'What your free starter includes');
    assert.match(adapted.body,/not included/);
    adapted.action();
    assert.equal(action.title,'Paid coaching');
});
test('pending workout review keeps course steps but removes gates requiring an exercise programme',()=>{
    const source=read('dashboard.html');
    const start=source.indexOf('  function requiredOnboardingTourSteps()');
    const end=source.indexOf('\n  steps.push',start);
    const context={window:{BalanceFreeStarter:{active:()=>true,reviewPending:()=>true}},REQUIRED_ONBOARDING_TOUR_TITLES:['Check your workout week','Exercise','First lesson','Weekly goals'],findTourStep:title=>({title,workoutEducation:title==='Exercise'})};
    vm.runInNewContext(source.slice(start,end)+'\nthis.run=requiredOnboardingTourSteps;',context);
    const steps=context.run();
    assert.deepEqual(Array.from(steps,step=>step.title),['Your two free workouts','First lesson','Weekly goals']);
    assert.equal(steps.some(step=>step.workoutEducation||step.requiresWorkoutBrowse),false);
});
test('anonymous, missing-auth, malformed and conflicting claims fail without granting access',async()=>{
    const event={httpMethod:'POST',headers:{authorization:'Bearer test'},body:'{"token":"invalid"}'};
    for(const options of [{authOk:false},{anonymous:true}]) assert.equal((await endpoint(options).handler(event)).statusCode,401);
    assert.equal((await endpoint().handler({...event,headers:{}})).statusCode,401);
    assert.equal((await endpoint().handler(event)).statusCode,400);
    assert.equal((await endpoint({queryError:true}).handler({...event,body:JSON.stringify({token:'x'.repeat(43)})})).statusCode,409);
});
test('lesson handoff reaches Home even if progress persistence or an intermediate view fails',async()=>{
    const source=read('js/dashboard/pbb-social-journey.js');
    const body=source.slice(source.indexOf('  async function completeFirstCourseLesson()'),source.indexOf('  function showWelcome()',source.indexOf('  async function completeFirstCourseLesson()')));
    for(const fails of [false,true]) {
        const events=[];
        const context={window:{switchAppTab:tab=>events.push(tab)},sessionStorage:storage(),clearTimeout(){},setTimeout:fn=>fn(),document:{getElementById:()=>null},console:{warn(){}},closeJourney:()=>events.push('close'),renderCard(){},showToast(){},showGoals:async options=>{assert.equal(options.render,false);if(fails)throw Error('save error');return true;}};
        vm.runInNewContext(body+'\nthis.run=completeFirstCourseLesson;',context);
        await context.run();
        assert.deepEqual(events,['close','dashboard']);
    }
});

test('check-in-only access needs server dates and cohort but never a replacement program',async()=>{
 const grant={id:'support',experience:'coached_month_v1',workouts_ready:true,starts_at:'2026-10-30T00:00:00Z',ends_at:'2099-11-27T00:00:00Z',setup:{supportOnly:true,challengeIntakeId:'consistency_20261025',schedule:[]}};
 const e=endpoint({rows:[grant]});
 const r=await e.handler({httpMethod:'POST',headers:{authorization:'Bearer test'},body:'{}'});
 assert.equal(r.statusCode,200);assert.equal(JSON.parse(r.body).starter.courseAccess,false);
 assert.equal(e.calls.some(c=>c[0].startsWith('custom_workout_programs?')),false);
 for(const change of [{ends_at:null},{setup:{supportOnly:true}},{ends_at:'2020-01-01T00:00:00Z'}]){
  const bad=endpoint({rows:[{...grant,...change}]});
  assert.notEqual((await bad.handler({httpMethod:'POST',headers:{authorization:'Bearer test'},body:'{}'})).statusCode,200);
 }
});


test('verified self-setup free members need valid dates but no provisional programme',async()=>{
 const rows=[{id:'g',experience:'coached_month_v1',starts_at:new Date().toISOString(),ends_at:new Date(Date.now()+86400000).toISOString(),setup:{},workouts_ready:true}];
 for(const selfSetup of [true,false]){
  const e=endpoint({rows,programs:[],selfSetup});const r=await e.handler({httpMethod:'POST',headers:{authorization:'Bearer test'},body:'{}'});
  assert.equal(r.statusCode,selfSetup?200:409);
  if(selfSetup){assert.equal(JSON.parse(r.body).starter.selfSetup,true);assert.equal(JSON.parse(r.body).starter.courseAccess,false);}
 }
 const e=endpoint({rows:[{...rows[0],ends_at:null}],programs:[],selfSetup:true});
 assert.equal((await e.handler({httpMethod:'POST',headers:{authorization:'Bearer test'},body:'{}'})).statusCode,409);
});

test('only a verified pre-assignment on an unfinished account skips setup and grants no membership',async()=>{
 for(const [profile,client,expected] of [[{},'verified-user',true],[{},'different',false],[{onboarding_complete:true},'verified-user',false],[{is_test_account:true},'verified-user',false]]){
  const e=endpoint({profiles:[profile],assignments:[{client_id:client}]});
  const r=await e.handler({httpMethod:'POST',headers:{authorization:'Bearer test'},body:'{}'});
  const data=JSON.parse(r.body);
  assert.equal(!!data.coachAssigned,expected);assert.equal(data.starter,null);assert.equal(data.alreadyMember,undefined);
 }
});
