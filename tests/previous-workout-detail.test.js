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
        'your-workouts-list', 'your-workouts-empty', 'view-workout-journal-detail',
        'journal-detail-title', 'journal-detail-body'
    ].map(id => [id, element()]));
    const bottomNav = element();
    bottomNav.style.display = 'none';
    const navigation = [];
    const logs = [
        { workout_date: '2026-12-11', exercise_name: 'Squat & press', set_number: 2, reps: 6, weight_kg: 22, template_name: 'Current workout' },
        { workout_date: '2026-12-11', exercise_name: 'Squat & press', set_number: 1, reps: 8, weight_kg: 20 },
        { workout_date: '2026-10-30', exercise_name: 'Seated curl', set_number: 1, reps: 10, weight_kg: 12 }
    ];
    const query = { select: () => query, eq: () => query, order: () => query, range: async () => ({ data: logs }) };
    const ctx = vm.createContext({
        window: { currentUser: { id: 'fixture-user' }, supabaseClient: { from: () => query } },
        document: { getElementById: id => elements[id], querySelector: () => bottomNav },
        console: { log() {}, error: e => { throw e; } },
        pushNavigationState: (id, close) => navigation.push([id, close])
    });
    vm.runInContext(historyScript, ctx);
    const tap = (i) => {
        const handlers = Array.from(elements['your-workouts-list'].innerHTML.matchAll(/onclick="([^"]+)"/g));
        return vm.runInContext(handlers[i][1], ctx);
    };
    return { ctx, elements, bottomNav, navigation, tap };
}

test('a saved workout opens with its own sets before the meal tracker loads', async () => {
    const { ctx, elements, bottomNav, navigation, tap } = fixture();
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
    const { ctx, elements, tap } = fixture();
    await vm.runInContext('renderYourWorkoutsList()', ctx);
    const start = movementScript.indexOf('function openWorkoutJournalDetail(');
    const end = movementScript.indexOf('\nasync function loadMovementWorkoutPatterns', start);
    assert.ok(start >= 0 && end > start);
    vm.runInContext(movementScript.slice(start, end), ctx);
    ctx.window._journalWorkoutSessions = [{
        date: '2026-12-13', exercises: [{ name: 'Movement only', sets: 1, setList: [{ set_number: 1, reps: 9, weight_kg: 11 }] }]
    }];

    tap(1);
    assert.match(elements['journal-detail-body'].innerHTML, /Seated curl/);
    assert.doesNotMatch(elements['journal-detail-body'].innerHTML, /Movement only/);

    vm.runInContext('closeWorkoutJournalDetail(); openWorkoutJournalDetail(0)', ctx);
    assert.match(elements['journal-detail-body'].innerHTML, /Movement only/);
});
