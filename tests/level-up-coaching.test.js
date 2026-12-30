const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('Level Up keeps checkout coverage separate from workouts for the current verified account during the event',async()=>{
    const window={currentUser:{id:'one'},addEventListener(){},
        supabaseClient:{rpc:async(name,args)=>{
            assert.equal(name,'my_level_up_coaching');
            assert.equal(args.expected,window.currentUser.id);
            assert.equal(args.details,false);
            return {data:{covered:args.expected==='one'}};
        }}};
    const ctx=vm.createContext({window});
    vm.runInContext("Date.now=()=>Date.parse('2027-01-19T00:00:00Z')",ctx);
    for(const file of ['level-up-coaching','onboarding-progress']) {
        vm.runInContext(fs.readFileSync('lib/'+file+'.js','utf8'),ctx);
    }
    const intake=window.LevelUpCoaching, flow=window.BalanceOnboardingProgress;
    assert.equal(flow.coachManaged(),false);
    await intake.load('one');
    assert.equal(intake.managed(),true);
    assert.equal(flow.coachManaged(),false);
    assert.equal(flow.awaitingWorkout(),false);
    window.currentUser.user_metadata={balance_onboarding_mode:'coach_guided'};
    assert.equal(flow.awaitingWorkout(),true);
    window.activeCustomProgramCache={user_id:'one',start_date:'2026-12-21',weekly_schedule:[{}],is_active:true};
    assert.equal(flow.awaitingWorkout(),false);
    delete window.currentUser.user_metadata;
    assert.equal(await flow.completionDestination(),'home');
    assert.equal(flow.needsCheckoutRecovery(),false);
    window.isAdminViewing=true;
    assert.equal(flow.coachManaged(),false);
    window.isAdminViewing=false;
    window.currentUser={id:'two'};
    assert.equal(flow.coachManaged(),false);
    await intake.load('two');
    assert.equal(flow.coachManaged(),false);
    window.currentUser={id:'one'};
    await intake.load('one');
    vm.runInContext("Date.now=()=>Date.parse('2027-02-08T00:00:00+10:00')",ctx);
    assert.equal(flow.coachManaged(),false);
});
