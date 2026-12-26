const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const read = name => fs.readFileSync(path.join(__dirname, '../js/dashboard/', name), 'utf8');
const app = read('dashboard-script-5-initialize_stripe_for_inapp_pu.js');
const cycle = read('dashboard-script-9-hormone_hub_superboost_engine.js');
const builder = read('dashboard-script-12-program_builder_state.js');

function section(source, start, end) {
    const from = source.indexOf(start);
    const to = end ? source.indexOf(end, from + start.length) : source.length;
    assert.ok(from >= 0 && to > from, start);
    return source.slice(from, to);
}

function setup({ deferred = false } = {}) {
    const calls = [];
    const storage = new Map();
    const renders = [];
    const window = Object.assign(new EventTarget(), { currentUser: { id: 'member' } });
    const result = {
        facts: { additional_data: { cycle_length: 29 } },
        program: { id: 'plan', user_id: 'member', is_active: true },
        swaps: [{ day_of_week: 2, start_date: '2026-12-23', end_date: '2026-12-23' }],
        profile: { program_start_date: '2026-12-01' },
        quiz: { equipment_access: 'gym' },
        checkin: { energy: 'high' }
    };
    const query = name => (...args) => {
        calls.push([name, ...args]);
        return Promise.resolve(result[name]);
    };
    window.getUserFacts = query('facts');
    window.getUserProfile = query('profile');
    const ctx = vm.createContext({
        window, Event,
        console: { log() {}, warn() {}, error() {} },
        document: { getElementById: () => null },
        localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
        userCycleData: { logs: {} },
        cacheWeeklyWorkoutDayOrders() {},
        getLocalDateString: () => '2026-12-23',
        dbHelpers: {
            customPrograms: { getActive: query('program') },
            workoutReplacements: { getActive: query('swaps') },
            quizResults: { getLatest: query('quiz') },
            checkins: { get: query('checkin') }
        },
        renderCycleStatus() {},
        renderBuildCustomMovementFallback() {},
        checkAndRenderCycleSync: () => renders.push('sync'),
        renderWeeklyCalendar: () => renders.push(ctx.getReplacementForDay?.(2)?.day_of_week ?? 'week'),
        switchCalendarView: view => renders.push(view),
        _ensureWorkoutHistoryCache: query('history')
    });
    vm.runInContext(
        section(app, 'function getActiveDashboardUserId(', 'function stampSessionProfileForActiveUser(') +
        section(app, 'async function readSchedulePart(', 'async function updateCycleData(') +
        section(app, 'function customProgramUsesCompletionGating(', 'function normalizeWorkoutNameForProgress(') +
        section(app, 'async function renderMovementView(', '// 3. Calculate Cycle Phase') +
        'return {dbProfile, checkin};}', ctx);
    function finishLoading() {
        vm.runInContext(
            section(cycle, 'async function initCycleView(', 'function renderCycleStatus(') +
            section(cycle, '// Script 3 already awaits') +
            section(builder, 'let activeReplacementsCache', 'const CALENDAR_ACTIVITY_FALLBACK_TYPES') +
            section(builder, 'function replacementUserId(', '// Open the calendar action modal') +
            section(builder, '// Normally initCalendarView'), ctx);
    }
    if (!deferred) finishLoading();
    return { ctx, calls, result, renders, storage, finishLoading, names: () => calls.map(([name]) => name) };
}

test('one parallel calendar batch paints the assigned schedule with swaps; reopening reads fresh data', async () => {
    const { ctx, result, names, renders, storage } = setup();
    storage.set('calendarViewPreference', 'monthly');
    const pending = ctx.initCalendarView();
    assert.deepEqual(names(), ['facts', 'program', 'swaps'], 'all queries ran before yielding');
    assert.deepEqual(renders, []);
    await pending;
    assert.equal(ctx.window.activeCustomProgramCache.id, 'plan');
    assert.equal(ctx.userCycleData.cycleLength, 29);
    assert.deepEqual(renders, ['sync', 2, 'monthly']);
    assert.equal(ctx.getReplacementForDay(2, '2026-12-30'), null);
    result.swaps = [];
    result.program = { id: 'new' };
    await ctx.initCycleView();
    assert.deepEqual(names(), ['facts', 'program', 'swaps', 'facts', 'program', 'swaps']);
    assert.equal(ctx.window.activeCustomProgramCache.id, 'new');
    assert.deepEqual(renders, ['sync', 2, 'monthly', 'week', 'monthly']);
});

test('deferred iOS scripts run Cycle Sync and fetch missing swaps once after the calendar opens', async () => {
    const { ctx, names, renders, finishLoading } = setup({ deferred: true });
    await ctx.initCalendarView();
    assert.deepEqual(renders, ['week']);
    finishLoading();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(names(), ['facts', 'program', 'swaps']);
    assert.deepEqual(renders, ['week', 'sync', 2]);
});

test('Movement reads dated swaps alongside the program; only gated plans wait for history', async () => {
    const { ctx, result, names, storage } = setup();
    const pending = ctx.renderMovementView();
    assert.deepEqual(names(), ['program', 'profile', 'quiz', 'checkin', 'swaps']);
    const { dbProfile, checkin } = await pending;
    assert.equal(dbProfile.equipment_access, 'gym');
    assert.equal(checkin.energy, 'high');
    assert.equal(JSON.parse(storage.get('userProfile')).equipment_access, 'gym');
    result.program = { id: 'gated', progressionMode: 'completion_gated' };
    result.checkin = Promise.reject(new Error('check-in unavailable'));
    result.quiz = Promise.reject(new Error('quiz unavailable'));
    const fallback = await ctx.renderMovementView();
    assert.equal(fallback.checkin, null);
    assert.equal(fallback.dbProfile.program_start_date, '2026-12-01');
    assert.equal(ctx.window.activeCustomProgramCache.id, 'gated');
    assert.deepEqual(names(), ['program', 'profile', 'quiz', 'checkin', 'swaps', 'program', 'profile', 'quiz', 'checkin', 'swaps', 'history']);
});

test('Movement alone loads the dated session and refreshes rest and expired swaps on return', async () => {
    const { ctx, result } = setup();
    const swap = {day_of_week: 0, start_date: '2026-12-28', end_date: '2027-01-03'};
    result.swaps = [{...swap, replacement_workout: {type: 'inline', name: 'Temporary'}}];
    await ctx.renderMovementView();
    assert.equal(ctx.getReplacementForDay(0, '2026-12-28').replacement_workout.name, 'Temporary');
    assert.equal(ctx.getReplacementForDay(0, '2027-01-04'), null);
    result.swaps = [{...swap, replacement_workout: {type: 'rest'}}];
    await ctx.renderMovementView();
    assert.equal(ctx.getReplacementForDay(0, '2026-12-28').replacement_workout.type, 'rest');
    result.swaps = [];
    await ctx.renderMovementView();
    assert.equal(ctx.getReplacementForDay(0, '2026-12-28'), null);
});

test('Movement card opens the dated inline workout in one tap over a rest or strength template', async () => {
    const { ctx, result } = setup();
    const temporary = { type: 'inline', name: 'Travel', exercises: [{ name: 'Push Up' }] };
    result.swaps[0].replacement_workout = temporary;
    result.program.start_date = '2027-01-04';
    result.program.weekly_schedule = Array.from({ length: 7 }, () => ({ workout: { type: 'rest' } }));
    let card, opened;
    Object.assign(ctx, {
        Date: class extends Date { constructor(value) { super(value ?? '2026-12-23T12:00:00'); } },
        document: {
            createElement: () => ({ style: {} }),
            getElementById: () => ({ appendChild: child => { card = child; } })
        },
        workoutUsesCompletionGating: () => false, isMaleUser: () => false,
        applyWorkoutDayOrder: x => x, getWorkoutSourceDayIndex: x => x,
        getCustomProgramWorkoutWeekNumber: () => 1, getDateBasedCustomProgramWeekNumber: () => 1,
        escapeCalendarHtml: String, startInlineWorkout: async workout => { opened = workout; }
    });
    vm.runInContext(section(app, 'async function renderMovementView(', 'void loadMovementSavedWorkouts(todayDiv') +
        '}\n' + section(app, 'window.openCalendarWorkout = async function', '// Active custom program takes precedence') +
        'throw Error("Unexpected base plan"); };', ctx);
    for (const type of ['rest', 'inline']) {
        result.program.weekly_schedule[2].workout = { type, name: 'Base', exercises: [{ name: 'Row' }] };
        await ctx.renderMovementView();
        assert.match(card.innerHTML, /Travel/);
        opened = null;
        await card.onclick();
        assert.equal(opened, temporary);
    }
});

test('check-in refresh shares only the same-turn program read; later opens see changes', async () => {
    const { ctx, result, names } = setup();
    await Promise.all([ctx.initCycleView(), ctx.renderMovementView()]);
    assert.deepEqual(names(), ['facts', 'program', 'swaps', 'profile', 'quiz', 'checkin']);
    result.program = null;
    await ctx.renderMovementView();
    assert.equal(ctx.window.activeCustomProgramCache, null);
    assert.equal(names().filter(name => name === 'program').length, 2);
});

test('late responses cannot overwrite another account or a newer calendar swap', async () => {
    const { ctx, result, renders, storage } = setup();
    const oldCalendar = ctx.initCalendarView();
    const oldMovement = ctx.renderMovementView();
    ctx.window.currentUser = { id: 'other' };
    await Promise.all([oldCalendar, oldMovement]);
    assert.deepEqual(renders, []);
    assert.equal(ctx.window.activeCustomProgramCache, undefined);
    assert.equal(storage.size, 0);
    assert.equal(ctx.getReplacementForDay(2), null);
    let release;
    const previous = result.swaps;
    result.swaps = new Promise(resolve => { release = resolve; });
    const pending = ctx.loadActiveReplacements();
    result.swaps = [];
    await ctx.loadActiveReplacements();
    release(previous);
    await pending;
    assert.equal(ctx.getReplacementForDay(2), null);
});

test('an older calendar response never replaces a newer Movement program', async () => {
    const { ctx, result } = setup();
    let release;
    result.program = new Promise(resolve => { release = resolve; });
    const pending = ctx.initCalendarView();
    await Promise.resolve();
    result.program = { id: 'new' };
    await ctx.renderMovementView();
    release({ id: 'old' });
    await pending;
    assert.equal(ctx.window.activeCustomProgramCache.id, 'new');
});

test('an offline calendar keeps only the matching account plan and does not drop swaps', async () => {
    const { ctx, result, renders } = setup();
    ctx.window.activeCustomProgramCache = result.program;
    result.program = Promise.reject(new Error('offline'));
    result.facts = Promise.reject(new Error('offline'));
    await ctx.initCalendarView();
    assert.equal(ctx.window.activeCustomProgramCache.id, 'plan');
    assert.deepEqual(renders, ['sync', 2]);
    ctx.window.currentUser = { id: 'other' };
    assert.equal(ctx.getReplacementForDay(2), null);
    await ctx.initCalendarView();
    assert.equal(ctx.window.activeCustomProgramCache, null);
});

test('a date rollover during Movement refresh gets the new local check-in', async () => {
    const { ctx, calls } = setup();
    const pending = ctx.renderMovementView();
    ctx.getLocalDateString = () => '2026-12-24';
    await pending;
    assert.deepEqual(calls.filter(([name]) => name === 'checkin'), [
        ['checkin', 'member', '2026-12-23'],
        ['checkin', 'member', '2026-12-24']
    ]);
});
