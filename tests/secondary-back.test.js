const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('dashboard.html', 'utf8');
const navigation = fs.readFileSync('js/dashboard/dashboard-script-5-initialize_stripe_for_inapp_pu.js', 'utf8');
const handlers = [...html.matchAll(/<button type="button" class="secondary-back" aria-label="Back [^"]+" onclick="([^"]+)"/g)].map(m => m[1]);

test('each secondary back control closes only its own Android history entry', () => {
    const views = {
        'view-program-builder': 'closeProgramBuilder',
        'view-workout-builder': 'movement-tab',
        'view-workout-overview': 'closeWorkoutOverview',
        'view-interval-timer': 'closeIntervalTimer',
        'view-week-session': 'closeWeekSessionDetail',
        'view-week-workouts': 'closeWeekWorkoutsView',
        'view-insights': 'closeInsightsView',
        'view-insights-metric-detail': 'closeInsightsMetricDetail',
        'weekly-trends-page': 'closeWeeklyTrendsPage',
        'movement-weekly-trends-page': 'closeMovementWeeklyTrendsPage',
        'recovery-trends-page': 'closeRecoveryTrendsPage',
        'view-workout-journal-detail': 'closeWorkoutJournalDetail',
        'view-progress': 'closeProgressView',
        'view-your-workouts': 'closeYourWorkouts',
        'view-workout-library': 'movement-tab',
        'view-prebuilt-programs': 'movement-tab',
        'view-workout-subcategories': 'closeWorkoutSubcategories',
        'view-workout-list': 'closeWorkoutList',
    };
    const swipe = navigation.slice(navigation.indexOf('function syncAndroidHistoryAfterSwipe'), navigation.indexOf('function enableSwipeBackNavigation'));
    for (const [viewId, expected] of Object.entries(views)) {
        const matches = handlers.filter(h => h.includes("'" + viewId + "'"));
        assert.equal(matches.length, 1, viewId);
        const calls = [];
        const parent = {viewId: 'parent'};
        const navigationStack = [parent, {viewId}];
        const context = {
            navigationStack, devicePlatform: 'android', setTimeout() {},
            history: {state: {viewId}, back: () => calls.push('back')},
            switchAppTab: tab => calls.push(tab),
            [expected]: () => calls.push(expected),
        };
        vm.runInNewContext(swipe + '\n' + matches[0], context);
        assert.deepEqual(calls, ['back', expected]);
        assert.deepEqual(navigationStack, [parent]);
        assert.equal(context.suppressNextAndroidPopState, true);
    }
});

test('returning from a coach session restores the existing list without adding history', () => {
    const list = { style: { display: 'none' }, scrollTop: 370 };
    const detail = { style: { display: 'block' } };
    const views = { 'view-week-workouts': list, 'view-week-session': detail };
    const close = navigation.slice(navigation.indexOf('function closeWeekSessionDetail()'), navigation.indexOf('async function openWeekSessionDetail('));
    vm.runInNewContext(close + '\ncloseWeekSessionDetail()', { document: { getElementById: id => views[id] } });
    assert.equal(detail.style.display, 'none');
    assert.equal(list.style.display, 'block');
    assert.equal(list.scrollTop, 370);
    assert.match(navigation, /pushNavigationState\('view-week-session', closeWeekSessionDetail\)/);
});

test('Workout Overview restores the library layers and falls back to Movement for direct entry', () => {
    const ids = ['view-workout-library', 'view-workout-subcategories', 'view-workout-list'];
    const views = Object.fromEntries(ids.map(id => [id, { style: {display: 'block'} }]));
    views['view-workout-overview'] = {style: {}};
    const tabs = [];
    const context = {
        document: { getElementById: id => views[id], querySelector: () => ({style: {}}) },
        hideAllAppViews: () => Object.values(views).forEach(v => { v.style.display = 'none'; }),
        pushNavigationState: (id, back) => { context.back = back; },
        switchAppTab: tab => tabs.push(tab)
    };
    const overview = navigation.slice(navigation.indexOf('let workoutOverviewParents'), navigation.indexOf('function showWorkoutOverview('));
    vm.runInNewContext(overview + '\npresentWorkoutOverview()', context);
    context.back();
    assert.ok(ids.every(id => views[id].style.display === 'block'));
    assert.deepEqual(tabs, []);
    context.hideAllAppViews();
    context.presentWorkoutOverview();
    context.back();
    assert.deepEqual(tabs, ['movement-tab']);
});
