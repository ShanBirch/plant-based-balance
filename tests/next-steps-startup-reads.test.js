const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../js/dashboard/pbb-next-obvious-steps.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture({ pending = false } = {}) {
    const calls = [];
    const timers = [];
    const window = Object.assign(new EventTarget(), {
        currentUser: { id: 'first' }, _pbbAuthGuardPending: pending,
        getLocalDateString: () => '2026-12-23'
    });
    let clock = 0;
    let beforeRender = true;
    let updates = 0;
    const document = Object.assign(new EventTarget(), {
        readyState: 'loading',
        getElementById: id => id === 'next-obvious-steps-card' && beforeRender ? {} : null
    });
    const controls = { meal: { data: [] } };
    window.supabaseClient = {
        from(table) {
            const response = table === 'meal_logs' ? controls.meal : { data: [] };
            const query = {
                select() { return this; }, neq() { return this; }, gte() { return this; }, lt() { return this; },
                limit() { return this; }, order() { return this; },
                eq(key, id) { if (key === 'user_id') calls.push([table, id]); return this; },
                then(resolve, reject) { return Promise.resolve(response).then(resolve, reject); }
            };
            return query;
        }
    };
    window.addEventListener('pbbNextStepsUpdated', () => updates++);
    window.document = document;
    const context = {
        window, document, CustomEvent, console,
        localStorage: { getItem: () => null },
        setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
        setInterval() {}, clearTimeout() {},
        Date: class extends Date { static now() { return clock; } }
    };
    // Observe the private status object without adding a production debug API.
    vm.runInNewContext(source.replace('var dailyState = {', 'var dailyState = window.observed = {'), context);
    function start() {
        document.dispatchEvent(new Event('DOMContentLoaded'));
        beforeRender = false;
    }
    function delayedFallback() {
        clock += 1800;
        timers.find(timer => timer.ms === 1800).fn();
    }
    return { window, calls, controls, start, delayedFallback, updates: () => updates,
        advance: ms => { clock += ms; },
        startup: () => window.pbbNextSteps.refreshStatus({ startup: true }) };
}

test('Home, auth readiness and the 1.8 s fallback share one 15-read batch, including while pending', async () => {
    const f = fixture();
    let release;
    f.controls.meal = new Promise(resolve => { release = resolve; });
    f.start();
    f.window.dispatchEvent(new Event('pbbCurrentUserReady'));
    const home = f.startup();
    assert.equal(f.calls.length, 15);
    release({ data: [{ meal_type: 'dinner' }] });
    await home;
    f.delayedFallback();
    await tick();
    assert.equal(f.calls.length, 15);
    assert.equal(f.updates(), 1);
    assert.equal(f.window.observed.status.nutrition, true);
    f.advance(2000);
    await f.startup();
    assert.equal(f.calls.length, 30, 'stale reads expire');
});

test('a fresh read after logging wins over a slow startup response', async () => {
    const f = fixture();
    let release;
    f.controls.meal = new Promise(resolve => { release = resolve; });
    f.start();
    f.controls.meal = { data: [{ meal_type: 'lunch' }] };
    await f.window.pbbNextSteps.refreshStatus();
    release({ data: [] });
    await tick();
    assert.equal(f.calls.length, 30);
    assert.equal(f.updates(), 1);
    assert.equal(f.window.observed.status.nutrition, true);
});

test('failed and offline reads can recover immediately, while legitimate empty rows are reusable', async () => {
    const f = fixture();
    f.controls.meal = { error: { message: 'offline' } };
    f.start();
    await tick();
    f.controls.meal = { data: [] };
    f.delayedFallback();
    await tick();
    await f.startup();
    assert.equal(f.calls.length, 30);
    f.window.dispatchEvent(new Event('online'));
    await tick();
    assert.equal(f.calls.length, 45);
});

test('waits for authentication, separates member, preview and local day, and discards old responses', async () => {
    const f = fixture({ pending: true });
    f.start();
    assert.equal(f.calls.length, 0);
    f.window._pbbAuthGuardPending = false;
    let release;
    f.controls.meal = new Promise(resolve => { release = resolve; });
    f.window.dispatchEvent(new Event('pbbCurrentUserReady'));
    f.window.currentUser = { id: 'second' };
    f.controls.meal = { data: [] };
    await f.startup();
    release({ data: [{ meal_type: 'dinner' }] });
    await tick();
    assert.equal(f.updates(), 1);
    assert.equal(f.window.observed.status.nutrition, false);
    assert.equal(f.calls.filter(([, id]) => id === 'second').length, 15);
    f.window.isAdminViewing = true;
    await f.startup();
    f.window.getLocalDateString = () => '2026-12-24';
    await f.startup();
    assert.equal(f.calls.length, 60);
});

test('native health becoming available and a foreground resume both refresh the card', async () => {
    const f = fixture();
    f.start();
    await tick();
    f.window._nativeHealthReady = true;
    f.window.NativeHealth = { async getSummary() { return { steps: 5400 }; } };
    await f.startup();
    assert.equal(f.window.observed.status.step_count, 5400);
    f.window.document.dispatchEvent(new Event('visibilitychange'));
    await tick();
    assert.equal(f.calls.length, 45);
});

test('a pending identity check invalidates an old batch even if the same user returns', async () => {
    const f = fixture();
    f.start();
    f.window._pbbAuthGuardPending = true;
    await tick();
    assert.equal(f.updates(), 0);
    f.window._pbbAuthGuardPending = false;
    await f.startup();
    assert.equal(f.updates(), 1);
    await f.window.pbbNextSteps.refreshStatus({ startup: true, force: true });
    assert.equal(f.calls.length, 45);
});
