const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('dashboard.html', 'utf8');
const navigation = fs.readFileSync('js/dashboard/dashboard-script-5-initialize_stripe_for_inapp_pu.js', 'utf8');
const handlers = [...html.matchAll(/<button type="button" class="secondary-back" aria-label="Back [^"]+" onclick="([^"]+)"/g)].map(m => m[1]);

test('each secondary back control closes only its own Android history entry', () => {
    const views = {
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
