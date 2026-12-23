const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'admin-dashboard.html'), 'utf8');
function block(start, end) {
    const pos = html.indexOf(start);
    const stop = html.indexOf(end, pos);
    assert.ok(pos >= 0 && stop > pos, start);
    return html.slice(pos, stop);
}

function fixture() {
    const requests = [];
    const panel = { setAttribute(key, value) { this[key] = value; } };
    const client = {
        rpc(name, params) {
            return new Promise(resolve => requests.push({ name, params, resolve }));
        }
    };
    const context = vm.createContext({
        window: { supabaseClient: client },
        document: { getElementById: () => panel },
        console
    });
    vm.runInContext([
        block('const APP_STATS_VIEWS =', 'function renderAppStats('),
        block('const appInsightRanges =', 'function setAppStatsView('),
        block('function adminEsc(', '\n        }') + '\n}',
        block('function escapeHtml(str)', 'function repairAdminMojibake'),
        'function loadView(view, force) { appStatsView = view; return loadAppInsights(force); }'
    ].join('\n'), context);
    return { context, requests, client, panel };
}

const empty = { features: [], actions: [], speed: { starts: 0, ready: 0, paint_count: 0 } };
const example = {
    features: [{ feature: 'Meals', people: 2, opens: 0, taps: 21 }, { feature: 'Home', people: 3, opens: 5, taps: 16 }],
    actions: [{ feature: 'Meals', action: '<script>', people: 1, taps: 4 }, { feature: 'Home', action: 'View progress', people: 3, taps: 8 }],
    speed: { starts: 9, ready: 6, paint_count: 5, paint_p50: 164, paint_p90: 541, ready_p50: 1200, ready_p90: 3250 }
};

test('feature reach and taps rank separately, with escaped labels and independent timing samples', () => {
    const { context } = fixture();
    const markup = context.renderAppInsights(example);
    assert.ok(markup.indexOf('Home') < markup.indexOf('Meals'));
    assert.ok(markup.indexOf('View progress') < markup.indexOf('&lt;script&gt;'));
    assert.doesNotMatch(markup, /<script>/);
    assert.match(markup, /First content.*<td>5<\/td>\s*<td><strong>164 ms/);
    assert.match(markup, /Dashboard ready.*<td>6<\/td>\s*<td><strong>1.20 s.*3.25 s/);
    assert.match(markup, /9 tracked starts/);
    assert.match(context.renderAppInsights(empty), /Waiting for timing samples/);
    assert.doesNotMatch(context.renderAppInsights(empty), /NaN|0 ms|undefined/);
});

test('late responses cannot replace a newer range and Refresh retries failed reads', async () => {
    const { panel, requests, context } = fixture();
    const day = context.loadView('day');
    const month = context.loadView('month');
    await Promise.resolve();
    assert.equal(requests[0].name, 'balance_app_insights');
    assert.equal(requests[1].params.p_since, context.appStatsWindowStart('month').toISOString());
    requests[1].resolve({ data: example });
    await month;
    requests[0].resolve({ data: empty });
    await day;
    assert.match(panel.innerHTML, /View progress/);
    assert.equal(panel['aria-busy'], 'false');
    await context.loadView('day');
    assert.equal(requests.length, 2);
    assert.match(panel.innerHTML, /Waiting for timing samples/);
    const failed = context.loadView('day', true);
    await Promise.resolve();
    requests[2].resolve({ error: { message: 'private error' } });
    await failed;
    assert.match(panel.innerHTML, /Refresh/);
    assert.doesNotMatch(panel.innerHTML, /private error/);
    const retry = context.loadView('day');
    await Promise.resolve();
    requests[3].resolve({ data: example });
    await retry;
    assert.match(panel.innerHTML, /View progress/);
});

test('login data pages beyond a server cap and never treats taps, errors or timing events as app opens', async () => {
    const { context, client } = fixture();
    const pages = [];
    client.from = table => ({
        select(columns, options) { assert.equal(table, 'user_activity'); this.count = options.count; return this; },
        in(key, types) { assert.equal(key, 'activity_type'); assert.deepEqual([...types], ['login', 'page_view']); return this; },
        gte() { return this; }, lte() { return this; }, order() { return this; },
        range(offset) {
            pages.push(offset);
            return { count: this.count ? 5 : null, data: [1, 2, 3, 4, 5].slice(offset, offset + 2) };
        }
    });
    assert.deepEqual([...await context.appStatsFetchOpens('2026-12-01')], [1, 2, 3, 4, 5]);
    assert.deepEqual(pages, [0, 2, 4]);
});
