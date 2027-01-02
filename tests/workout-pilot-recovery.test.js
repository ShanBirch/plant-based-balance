const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const src = require('fs').readFileSync(require.resolve('../js/dashboard/dashboard-script-5-initialize_stripe_for_inapp_pu.js'),'utf8');
const owner = '00a6605e-8edb-4917-85ba-24a23f179059';
const backup = {timestamp:Date.now(),duration:'05:00', workoutName:'Practice', sets:[1,2].map(set=>({exercise:'Press',set,reps:9}))};
function fixture() {
    const storage = new Map([['pbb_last_user_id',owner],['pbb_workout_backup',JSON.stringify(backup)]]);
    const saved = [];
    const ctx = vm.createContext({
        window:{currentUser:{id:owner}}, navigator:{onLine:false},workoutStartTime:null,
        localStorage:{getItem:key=>storage.get(key),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
        dbHelpers:{workouts:{createHistory:async(id,s)=>{saved.push(s);return {id:s.set}}}},
        setTimeout:fn=>fn(), console:{log(){},error(){}}
    });
    vm.runInContext(src.slice(src.indexOf('const WORKOUT_BACKUP_KEY'),src.indexOf('// Start auto-save interval'))+
        src.slice(src.indexOf('async function saveWorkoutWithRetry'),src.indexOf('// Show recovery dialog to user')),ctx);
    ctx.processSyncedWorkoutProgress=async()=>({newPBs:[]});
    return {ctx,saved,storage};
}
test('pilot closes silently, queues once offline and syncs once across concurrent checks',async()=>{
    const {ctx,saved}=fixture();
    assert.equal(ctx.checkForUnsavedWorkout(),true);
    ctx.checkForUnsavedWorkout();
    assert.equal(ctx.getWorkoutBackup(),null);
    assert.equal(ctx.getPendingWorkoutSaves().length,1);
    await ctx.flushPendingWorkoutSaves();
    assert.equal(saved.length,0);
    ctx.window.currentUser.id='someone-else';
    ctx.navigator.onLine=true;
    await ctx.flushPendingWorkoutSaves();
    assert.equal(saved.length,0);
    ctx.window.currentUser.id=owner;
    await Promise.all([ctx.flushPendingWorkoutSaves(),ctx.flushPendingWorkoutSaves()]);
    assert.deepEqual(saved.map(s=>s.set),[1,2]);
    assert.equal(saved[0].workoutName,'Practice');
    assert.equal(ctx.getPendingWorkoutSaves().length,0);
});
test('active, admin and failed offline storage leave recovery intact',()=>{
    const {ctx}=fixture();
    ctx.workoutStartTime=1;
    ctx.checkForUnsavedWorkout();
    ctx.workoutStartTime=null;
    ctx.window.isAdminViewing=true;
    ctx.checkForUnsavedWorkout();
    ctx.window.isAdminViewing=false;
    assert.equal(ctx.getWorkoutBackup().sets.length,2);
    ctx.localStorage.setItem=()=>{throw Error('full')};
    assert.equal(ctx.checkForUnsavedWorkout(),false);
    assert.equal(ctx.getWorkoutBackup().sets.length,2);
});
test('other members still get the continue option for their own backup',()=>{
    const {ctx,storage}=fixture();
    ctx.window.currentUser.id='member';
    assert.equal(ctx.getWorkoutBackup(),null);
    storage.set('pbb_workout_backup:member',JSON.stringify(backup));
    let shown=false;
    ctx.showWorkoutRecoveryDialog=()=>{shown=true};
    ctx.checkForUnsavedWorkout();
    assert.ok(shown);
});
test('partial failure only retries missing rows',async()=>{
    const {ctx,saved}=fixture();
    ctx.checkForUnsavedWorkout();
    ctx.navigator.onLine=true;
    const insert=ctx.dbHelpers.workouts.createHistory;
    ctx.dbHelpers.workouts.createHistory=async(id,s)=>{
        if(s.set===2) throw Error('offline');
        return insert(id,s);
    };
    await ctx.flushPendingWorkoutSaves();
    assert.equal(ctx.getPendingWorkoutSaves()[0].sets.length,1);
    ctx.dbHelpers.workouts.createHistory=insert;
    await ctx.flushPendingWorkoutSaves();
    assert.deepEqual(saved.map(s=>s.set),[1,2]);
});
test('lost acknowledgements and interrupted voice sync reuse the original row ID and verify values',async()=>{
    const {ctx,saved}=fixture();
    const rows=new Map();
    let mismatch=false;
    ctx.window.supabaseClient={auth:{getSession:async()=>({data:{session:{user:{id:owner}}}})},
        from(table){
            assert.equal(table,'workouts');
            const filters={};
            return {
                async insert(record){
                    if(rows.has(record.id))return {error:{code:'23505'}};
                    rows.set(record.id,record);
                    throw Error('Response lost');
                },
                select(){return this},eq(k,v){filters[k]=v;return this},
                single(){
                    assert.equal(filters.user_id,owner);
                    const row=rows.get(filters.id);
                    return {data:mismatch?{...row,reps:'1'}:row};
                }
            };
        }};
    const set={voiceRowId:'6b3244b1-4ef9-4183-bac5-14dd38c80d2b',exercise:'Press',date:'2027-01-02',
        set:1,reps:'9',kg:'20',time:'',workoutName:'Practice'};
    mismatch=true;
    await assert.rejects(ctx.saveWorkoutWithRetry([set],owner,0),/Unverified/);
    mismatch=false;
    const data=await ctx.saveWorkoutWithRetry([set],owner,0);
    assert.equal(data[0].id,set.voiceRowId);
    assert.equal(rows.size,1);
    assert.equal(saved.length,0);
    ctx.window.isAdminViewing=true;
    await assert.rejects(ctx.saveWorkoutWithRetry([set],owner,0),/Account changed/);
});
