const fs = require('fs');
const path = require('path');
const test = require('node:test');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const dashboard = fs.readFileSync(path.join(root, 'dashboard.html'), 'utf8');
const insights = fs.readFileSync(path.join(root, 'js/dashboard/dashboard-script-2-activity_insights_view.js'), 'utf8');

test('summary values render before any deferred graph dependency', () => {
  const snapshots = insights.indexOf('renderInsightsSnapshotCards();', insights.indexOf('async function initInsightsView'));
  const ensureGraphs = insights.indexOf('await ensureInsightsAnalyticsRenderers();', snapshots);
  const bodyGraph = insights.indexOf("updateInsightsBodyWeightTimeframe(bodyWeightDays)", ensureGraphs);
  assert.ok(snapshots > 0);
  assert.ok(ensureGraphs > snapshots);
  assert.ok(bodyGraph > ensureGraphs);
});

test('Android and iPhone open Activity Insights without racing the analytics script', () => {
  assert.match(insights, /function ensureInsightsAnalyticsRenderers\(\)/);
  assert.match(insights, /dashboard-script-8-progress_analytics_view\.js\?v=5-recording-points/);
  assert.match(dashboard, /querySelector\('script\[src\*="dashboard-script-8-progress_analytics_view\.js"\]'\)/);
  assert.match(dashboard, /data-pbb-progress-analytics|dataset\.pbbProgressAnalytics/);
});

test('the first render uses the already-selected timeframe instead of waiting for a second tap', () => {
  assert.match(insights, /function _getInsightsSelectedDays\(navId, fallbackDays\)/);
  assert.match(insights, /_getInsightsSelectedDays\('insights-cal-timeframe-nav', 30\)/);
  assert.match(insights, /_getInsightsSelectedDays\('insights-sleep-timeframe-nav', 14\)/);
  assert.match(insights, /renderInsightsSleep\(sleepData, sleepDays\)/);
  assert.match(insights, /updateInsightsDailyCaloriesTimeframe\(calorieDays\)/);
});

test('one graph failure cannot stop the remaining Activity Insights visuals', () => {
  assert.match(insights, /function _renderInsightsSafely\(label, render\)/);
  for (const label of ['body weight', 'daily calories', 'sleep', 'strength volume', 'steps']) {
    assert.match(insights, new RegExp(`_renderInsightsSafely\\('${label}'`));
  }
});

const analytics = fs.readFileSync(path.join(root, 'js/dashboard/dashboard-script-8-progress_analytics_view.js'), 'utf8');

test('weight renders with weigh-ins alone and uses the actual dates', () => {
  const container = {};
  const browser = { window: {}, document: { getElementById: () => container }, localStorage: { getItem: () => null } };
  vm.runInNewContext(analytics.slice(analytics.indexOf('function getProgressChartTimeline'),
    analytics.indexOf('function updateIntakeGraphTimeframe')), browser);
  browser.renderBodyWeightGraph([
    { weigh_in_date: '2026-11-01', weight_kg: 81 },
    { weigh_in_date: '2026-11-02', weight_kg: 80 },
    { weigh_in_date: '2026-12-01', weight_kg: 79 }
  ], 'insights-bodyweight-container');
  const markerPositions = Array.from(container.innerHTML.matchAll(/<circle cx="([\d.]+)"/g), match => Number(match[1]));
  assert.equal(markerPositions.length, 3);
  assert.ok(markerPositions[1] - markerPositions[0] < (markerPositions[2] - markerPositions[1]) / 10);
  assert.match(container.innerHTML, /Current \(kg\)/);
  assert.doesNotMatch(container.innerHTML, /Your intake this period|NaN/);
});

test('calorie intake excludes empty days from totals and counts calendar gaps in coverage', () => {
  const container = {};
  const browser = { window: {}, document: { getElementById: () => container } };
  vm.runInNewContext(analytics.slice(analytics.indexOf('function getProgressChartTimeline'),
    analytics.indexOf('function updateIntakeGraphTimeframe')), browser);
  browser.renderTotalIntakeGraph([
    { nutrition_date: '2026-11-01', total_calories: 2100 },
    { nutrition_date: '2026-11-06', total_calories: 0 },
    { nutrition_date: '2026-11-10', total_calories: 2000 }
  ], 'insights-daily-calories-container');
  assert.match(container.innerHTML, /2\/10 days logged/);
  assert.match(container.innerHTML, /20%/);
  assert.match(container.innerHTML, /Latest logged/);
  assert.doesNotMatch(container.innerHTML, /NaN|4,100/);
});

test('sparse weight dots retain original dates, precision and preferred units', () => {
  const container = {};
  let describe;
  let unit = 'kg';
  const browser = {
    document: { getElementById: () => container },
    localStorage: { getItem: () => unit },
    bindRecordingPoints: (_, callback) => { describe = callback; }
  };
  vm.runInNewContext(analytics.slice(analytics.indexOf('function getProgressChartTimeline'),
    analytics.indexOf('function updateIntakeGraphTimeframe')), browser);
  const rows = Array.from({ length: 60 }, (_, i) => ({
    weigh_in_date: new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
    weight_kg: 80.35 - i / 10
  }));
  browser.renderBodyWeightGraph([...rows].reverse());
  const indices = Array.from(container.innerHTML.matchAll(/data-record="(\d+)"/g), m => Number(m[1]));
  assert.equal(indices.at(-1), 59);
  assert.ok(indices.length < rows.length);
  for (const i of indices) {
    assert.equal(describe(i, d => d), rows[i].weigh_in_date + ' · ' + rows[i].weight_kg + ' kg');
  }
  unit = 'lbs';
  browser.renderBodyWeightGraph(rows);
  assert.equal(describe(0, d => d), '2026-01-01 · 177.1 lbs');
});
