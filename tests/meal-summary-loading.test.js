const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function section(file, start, end) {
    const source = fs.readFileSync(path.resolve(__dirname, '../js/dashboard', file), 'utf8');
    return source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
}

const meals = section('dashboard-script-11-calorie_tracker_functions.js', 'async function loadTodayNutrition()', '// Update weekly metrics UI');
const points = section('dashboard-script-10-points_widget_functions.js', 'async function checkDailyLogBonusStatus(', '// Award points for a workout');
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
    const queries = [], updates = [], calls = [];
    const window = {
        currentUser: { id: 'member' },
        authHelpers: { getSession: async () => ({ user: window.currentUser }) },
        supabaseClient: { from(table) {
            const chain = new Proxy({}, { get(_, key) {
                if (key === 'then') return resolve => queries.push({table, resolve: data => resolve({data})});
                return () => chain;
            }});
            return chain;
        }}
    };
    const noop = () => {};
    const context = vm.createContext({window, console, getLocalDateString: () => '2026-12-23',
        updateNutritionUI: (data, meals) => updates.push([data, meals]), checkAndResetNewDay:noop,
        refreshNativeRecentMealsCache:noop, cacheNutritionData:noop, loadWeeklyMetrics:noop,
        loadNutritionRangeSummaries:async()=>{}, setDailyLogButtonClaimed:()=>calls.push('claimed'),
        setDailyLogButtonDayCompleted:()=>calls.push('completed')
    });
    vm.runInContext(meals + '\n' + points,context);
    return {context, window, queries, updates, calls};
}

test('today’s meal list and summary start together and the bonus check reuses the summary',async()=>{
    for (const claimed of [true,false]) {
        const f=fixture();
        const done=f.context.loadTodayNutrition();
        await tick();
        assert.deepEqual(f.queries.map(q=>q.table),['daily_nutrition','meal_logs']);
        const summary={calorie_goal:2130,day_completed:true};
        f.queries[1].resolve([{id:'meal'}]);
        f.queries[0].resolve(summary);
        await done;await tick();
        assert.deepEqual(f.updates[0],[summary,[{id:'meal'}]]);
        assert.equal(f.queries[2].table,'point_transactions');
        f.queries[2].resolve(claimed?{id:'claim'}:null);
        await tick();
        assert.equal(f.queries.length,3);
        assert.deepEqual(f.calls,[claimed?'claimed':'completed']);
    }
});

test('standalone bonus check can still fetch completion, and an empty day needs no duplicate lookup',async()=>{
    for(const summary of [undefined,null]){
        const f=fixture();
        const done=f.context.checkDailyLogBonusStatus(summary);
        await tick(); f.queries[0].resolve(null); await tick();
        if(summary===undefined) {
            assert.equal(f.queries[1].table,'daily_nutrition');
            f.queries[1].resolve({day_completed:true});
        }
        await done;
        assert.equal(f.queries.length,summary===null?1:2);
        assert.deepEqual(f.calls,summary===null?[]:['completed']);
    }
});

test('a late meal response does not render into a different account',async()=>{
    const f=fixture();
    const done=f.context.loadTodayNutrition();
    await tick();
    f.window.currentUser={id:'other'};
    f.queries[0].resolve({calorie_goal:2130});
    f.queries[1].resolve([]);
    await done;
    assert.deepEqual(f.updates,[]);
    assert.equal(f.queries.length,2);
});
