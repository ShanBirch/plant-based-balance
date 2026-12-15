const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const historyScript = fs.readFileSync(path.join(root, 'js/dashboard/pbb-deferred-yourworkouts.js'), 'utf8');
const movementScript = fs.readFileSync(path.join(root, 'js/dashboard/dashboard-script-11-calorie_tracker_functions.js'), 'utf8');

test('the Previous Workouts list and detail move out of their hidden parent tab together', () => {
    const appScript = fs.readFileSync(path.join(root, 'js/dashboard/dashboard-script-5-initialize_stripe_for_inapp_pu.js'), 'utf8');
    const start = appScript.indexOf('    const overlayIds = ');
    const end = appScript.indexOf('    // 2. Initialize', start);
    assert.ok(start >= 0 && end > start);

    const list = {};
    const detail = {};
    const moved = [];
    vm.runInNewContext(appScript.slice(start, end), {
        document: {
            getElementById: id => ({ 'view-your-workouts': list, 'view-workout-journal-detail': detail })[id],
            body: { appendChild: view => moved.push(view) }
        }
    });
    assert.deepEqual(moved, [list, detail]);
});

function fixture() {
    const element = () => ({ style: {}, innerHTML: '', scrollTop: 200 });
    const elements = Object.fromEntries([
        'view-your-workouts', 'your-workouts-list', 'your-workouts-empty', 'view-workout-journal-detail',
        'journal-detail-title', 'journal-detail-body'
    ].map(id => [id, element()]));
    elements['view-your-workouts'].style.display = 'block';
    const button = { isConnected: true, setAttribute() {}, removeAttribute() {}, focus() {} };
    const bottomNav = element();
    bottomNav.style.display = 'none';
    const navigation = [];
    const launches = [];
    const logs = [
        { workout_date: '2026-12-11', exercise_name: 'Squat & press', set_number: 2, reps: 6, weight_kg: 22, template_name: 'Current workout' },
        { workout_date: '2026-12-11', exercise_name: 'Squat & press', set_number: 1, reps: 8, weight_kg: 20, is_drop_set: true, drop_set_weights: '15,10', drop_set_reps: '5,4' },
        { workout_date: '2026-10-30', exercise_name: 'Seated curl', set_number: 1, reps: 10, weight_kg: 12 }
    ];
    const query = { select: () => query, eq: () => query, order: () => query, range: async () => ({ data: logs }) };
    const ctx = vm.createContext({
        window: { currentUser: { id: 'fixture-user' }, supabaseClient: { from: () => query } },
        document: { getElementById: id => elements[id], querySelector: () => bottomNav },
        console: { log() {}, error: e => { throw e; } },
        pushNavigationState: (id, close) => navigation.push([id, close]),
        startPreviousWorkout: (name, exercises, onCancel) => {
            elements['view-your-workouts'].style.display = 'none';
            launches.push({ name, exercises, onCancel });
        }
    });
    ctx.window.pbbEnsureWorkoutRuntimeReady = async () => {};
    ctx.button = button;
    vm.runInContext(historyScript, ctx);
    const tap = (i) => {
        const handlers = Array.from(elements['your-workouts-list'].innerHTML.matchAll(/onclick="([^"]+)"/g));
        return vm.runInContext('(function () { return ' + handlers[i][1] + '; }).call(button)', ctx);
    };
    return { ctx, elements, bottomNav, navigation, tap, launches };
}

test('coach view can still inspect saved sets before the meal tracker loads', async () => {
    const { ctx, elements, bottomNav, navigation, tap } = fixture();
    ctx.window.isAdminViewing = true;
    await vm.runInContext('renderYourWorkoutsList()', ctx);

    tap(0);
    assert.equal(elements['view-workout-journal-detail'].style.display, 'block');
    assert.equal(elements['view-workout-journal-detail'].scrollTop, 0);
    const first = elements['journal-detail-body'].innerHTML;
    assert.match(first, /Squat &amp; press/);
    assert.ok(first.lastIndexOf('20 kg') < first.lastIndexOf('22 kg'));
    assert.match(first, /292 kg/);
    assert.equal(navigation[0][0], 'view-workout-journal-detail');

    navigation[0][1]();
    assert.equal(elements['view-workout-journal-detail'].style.display, 'none');
    assert.equal(bottomNav.style.display, 'none', 'leaving the details must not expose the nav over workout history');
    tap(1);
    assert.match(elements['journal-detail-body'].innerHTML, /Seated curl/);
    assert.doesNotMatch(elements['journal-detail-body'].innerHTML, /Squat/);
});

test('a late Movement journal load does not replace the Previous Workouts card data', async () => {
    const { ctx, elements, tap, launches } = fixture();
    await vm.runInContext('renderYourWorkoutsList()', ctx);
    const start = movementScript.indexOf('function openWorkoutJournalDetail(');
    const end = movementScript.indexOf('\nasync function loadMovementWorkoutPatterns', start);
    assert.ok(start >= 0 && end > start);
    vm.runInContext(movementScript.slice(start, end), ctx);
    ctx.window._journalWorkoutSessions = [{
        date: '2026-12-13', exercises: [{ name: 'Movement only', sets: 1, setList: [{ set_number: 1, reps: 9, weight_kg: 11 }] }]
    }];

    await tap(1);
    assert.equal(launches[0].exercises[0].name, 'Seated curl');
    assert.equal(elements['view-workout-journal-detail'].style.display, undefined);

    vm.runInContext('closeWorkoutJournalDetail(); openWorkoutJournalDetail(0)', ctx);
    assert.match(elements['journal-detail-body'].innerHTML, /Movement only/);
});

test('one tap launches the selected workout and its exact sets without opening the summary', async () => {
    const { ctx, elements, tap, launches } = fixture();
    await vm.runInContext('renderYourWorkoutsList()', ctx);
    await Promise.all([tap(0), tap(0)]);
    assert.equal(elements['view-workout-journal-detail'].style.display, undefined);
    assert.equal(launches.length, 1);
    assert.equal(launches[0].name, 'Current workout');
    const sets = launches[0].exercises[0].historySets;
    assert.equal(sets[0].weight_kg, 20);
    assert.equal(sets[0].drop_set_weights, '15,10');
    assert.equal(sets[1].weight_kg, 22);
    assert.equal(sets[1].reps, 6);

    launches[0].onCancel();
    assert.equal(elements['view-your-workouts'].style.display, 'block');
    await tap(1);
    assert.equal(launches[1].exercises[0].name, 'Seated curl');
});

test('leaving Previous Workouts while the player loads cancels the launch', async () => {
    const { ctx, elements, tap, launches } = fixture();
    await vm.runInContext('renderYourWorkoutsList()', ctx);
    let finishLoading;
    ctx.window.pbbEnsureWorkoutRuntimeReady = () => new Promise(resolve => { finishLoading = resolve; });
    const pending = tap(0);
    elements['view-your-workouts'].style.display = 'none';
    finishLoading();
    await pending;
    assert.equal(launches.length, 0);
    assert.equal(ctx.button.disabled, false);
});

test('two same-day saves of the same workout stay separate and keep exercise order', () => {
    const { ctx } = fixture();
    ctx.logs = [
        ['latest', 0, 'B', '04', 50],
        ['earlier', 0, 'A', '03', 20],
        ['earlier', 1, 'B', '02', 30]
    ].map(([sessionId, order, exercise, minute, weight]) => ({
        workout_date: '2026-12-15', template_name: 'Same name', exercise_name: exercise,
        set_number: 1, weight_kg: weight, created_at: '2026-12-15T02:' + minute + ':00Z',
        template_data: { workout_session_id: sessionId, exercise_order: order }
    }));
    const sessions = JSON.parse(vm.runInContext('JSON.stringify(buildWorkoutHistorySessions(logs))', ctx));
    assert.deepEqual(sessions.map(session => session.exercises.map(exercise => exercise.name)), [['B'], ['A', 'B']]);
    assert.equal(sessions[0].sets[0].weight_kg, 50);
});
