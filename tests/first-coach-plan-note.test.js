const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const steps = fs.readFileSync('js/dashboard/pbb-next-obvious-steps.js','utf8');
const flow = fs.readFileSync('lib/onboarding-progress.js','utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(data = [], storage = new Map()) {
  const w = {location:{search:''}, currentUser:{id:'new'}, userProfile:{id:'new',onboarding_complete:false},
    BalanceFreeStarter:{coachAssigned:()=>true}, addEventListener(){}};
  const reads = [];
  w.supabaseClient = {from(table){
    assert.equal(table,'custom_workout_programs');
    return {select(){return this;},eq(key,id){reads.push(id);return this;},limit(){return Promise.resolve(data).then(data=>({data}));}};
  }};
  const c={window:w,document:{readyState:'loading',addEventListener(){}}, setInterval(){}, URLSearchParams,
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}};
  vm.runInNewContext(flow,c);
  vm.runInNewContext(steps.replace('  function render() {',
    '  window.note = coachPlanNote; window.click = handleClick; function render() { return;'),c);
  return {w,reads,storage};
}
test('only a new assigned or guided member with confirmed empty history sees a dismissible note',async()=>{
  const {w,reads,storage}=fixture();
  assert.equal(w.note(),'');
  await tick();
  assert.match(w.note(),/data-dismiss-coach-plan/);
  assert.deepEqual(reads,['new']);
  w.click({target:{closest:()=>true},preventDefault(){},stopPropagation(){}});
  assert.equal(w.note(),'');
  const reload=fixture([],storage);
  assert.equal(reload.w.note(),'');
  assert.equal(reload.reads.length,0);
  w.currentUser={id:'other',user_metadata:{balance_onboarding_mode:'coach_guided'}};
  w.userProfile={id:'other',onboarding_complete:false};
  w.BalanceFreeStarter={};
  assert.equal(w.note(),'');
  await tick();
  assert.match(w.note(),/first workout/);
  w.activeCustomProgramCache={user_id:'other'};
  assert.equal(w.note(),'');
});
test('no waiting note for previous plans, unresolved reads, admins, self-service or completed accounts',async()=>{
  for (const history of [[{id:'past'}],null]) {
    const {w}=fixture(history); w.note(); await tick(); assert.equal(w.note(),'');
  }
  for (const change of [{isAdminViewing:true},{currentUser:{id:'new',email:'shannonrhysbirch@gmail.com'}},
    {BalanceFreeStarter:{}},{BalanceFreeStarter:{active:()=>true}},{userProfile:{id:'new',onboarding_complete:true}},
    {userProfile:{id:'new',workout_calendar:{mon:1}}},{userProfile:{id:'other'}},{guestMode:true}]) {
    const {w,reads}=fixture();Object.assign(w,change);
    assert.equal(w.note(),''); assert.equal(reads.length,0);
  }
  assert.doesNotMatch(fs.readFileSync('dashboard.html','utf8'),/id="coach-plan-note"/);
});
