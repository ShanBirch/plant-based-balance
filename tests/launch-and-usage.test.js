const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const html = read('dashboard.html');
const telemetry = read('js/dashboard/pbb-app-telemetry.js');
const migration = read('supabase/migrations/20261223083215_balance_app_insights.sql');

test('the launch surface precedes blocking resources and signed-in content stays guarded', () => {
    const first = html.indexOf('id="login-loading-overlay"');
    assert.ok(html.slice(0,first).includes(read('js/dashboard/script_part_1.js').trim()));
    assert.ok(first > 0 && first < html.indexOf('<script src='));
    assert.doesNotMatch(html.slice(0, first), /<link [^>]*rel="stylesheet"/);
    assert.match(html.slice(0, first), /html:not\(\[data-pbb-shell-ready\]\) body > \.container/);
    for (const src of ['lib/auth-guard.js', 'lib/supabase.js']) {
        const url = html.split('as="script" href="' + src)[1].split('"')[0];
        assert.equal(read('js/dashboard/script_part_2.js').split(src + url).length, 3);
    }
});

test('optional cards finish in the background and do not repaint a different account', async () => {
    for (const change of [false, true]) {
        let release, rendered = 0;
        const timers = [];
        const window = {
            currentUser: { id: 'one' },
            pbbNextSteps: {
                refreshStatus: ({ startup }) => new Promise(resolve => { if (startup) release = resolve; }),
                refresh: () => rendered++
            }
        };
        vm.runInNewContext(read('js/dashboard/pbb-startup-shell.js'), {
            window, document: { querySelectorAll: () => [{ sheet: {} }] },
            requestAnimationFrame: fn => fn(), setTimeout: (fn,ms) => timers.push({fn,ms}), clearTimeout() {}
        });
        const ready = window.BalanceStartupShell.prepare();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(typeof release, 'function');
        timers.find(t => t.ms === 180).fn();
        await ready;
        assert.equal(window._pbbHomeRefreshDeferred, true);
        assert.equal(rendered, 0);
        if (change) window.currentUser.id = 'two';
        release(true);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(rendered, change ? 0 : 1);
    }
});

test('native startup tolerates an absent bridge, observes permission flags and skips previews', () => {
    const script = read('js/dashboard/dashboard-script-3-1_get_user_data.js');
    const start = script.indexOf('// Native app: permissions & health/push');
    const source = script.slice(start, script.indexOf('// Switch to dashboard', start));
    assert.ok(start > 0);
    for (const flag of [null, 'native_permissions_requested:member', 'native_permissions_requested:other', 'native_permissions_requested']) {
        for (const preview of [true, false]) {
            let count = 0;
            const window = { isAdminViewing:preview, NativePush: { init: () => count++ } };
            vm.runInNewContext(source, { window, startupUserId:'member', isNativeApp:()=>true,
                localStorage:{ getItem:key=>key===flag?'true':null } });
            assert.equal(count, Number(!preview && !!flag && !flag.endsWith(':other')));
        }
    }
});

function tracker() {
    const elements = new Map(), rows = [], timers = [], handlers = {};
    let callback;
    const document = {
        documentElement: {}, readyState:'complete', hidden:false,
        getElementById: id => elements.get(id), addEventListener: (k,f) => handlers[k]=f
    };
    const window = {
        BalanceTelemetryPrivacy: require('../lib/telemetry-privacy'),
        currentUser:{id:'fixture'}, addEventListener: (k,f) => handlers[k]=f,
        getComputedStyle: node => node.style,
        performance:{ now:()=> 935.25, getEntriesByName: name => name==='first-contentful-paint' ? [{startTime:86}] : [] },
        supabaseClient:{ from:()=>({ insert:async batch=>{ rows.push(...batch); return {}; } }) }
    };
    vm.runInNewContext(telemetry, {
        window, document, setTimeout:(fn,ms)=>timers.push({fn,ms}), setInterval(){},
        MutationObserver:class { constructor(fn){callback=fn} observe(){} }
    });
    return {window,handlers,rows,show(id,display='block'){
        const target = { id, style:{display}, getClientRects:()=>[{}] };
        elements.set(id,target);
        callback([{type:'attributes',target}]);
        return target;
    },scan(){ timers.splice(0).filter(t=>t.ms===80).forEach(t=>t.fn()); }};
}

test('measure actual view changes, including a return and a late modal, without text or dynamic IDs', async()=>{
    const h=tracker();
    h.show('view-dashboard');h.scan();
    h.show('view-dashboard','none');h.show('view-meals');h.scan();
    h.show('view-meals');h.scan();
    const modal=h.show('direct-message-modal');h.scan();
    const button = { parentElement:modal,tagName:'BUTTON',id:'private-123',closest:()=>null,
        getAttribute:key=>key==='onclick'?"finishWorkout('PRIVATE_ARGUMENT')":'PRIVATE_LABEL' };
    h.handlers.click({target:{closest:()=>button}});
    h.show('direct-message-modal','none');h.show('view-meals','none');h.show('view-dashboard');h.scan();
    h.show('private-123');h.scan();
    h.handlers.balanceLoaderDismissed(); h.handlers.balanceLoaderDismissed();
    await h.window.flushBalanceActivity();
    const events = type=>h.rows.filter(row=>row.activity_type===type).map(row=>row.activity_data);
    assert.deepEqual(events('app_tab_opened').map(d=>d.tab),['dashboard','meals','dashboard']);
    assert.deepEqual(events('app_surface_opened').map(d=>d.surface),['direct_message']);
    assert.equal(events('app_surface_closed').length,1);
    assert.equal(events('ui_action')[0].surface,'direct_message');
    assert.doesNotMatch(JSON.stringify(h.rows),/PRIVATE_|private-123/i);
    assert.equal(events('app_ready').length,1);
    assert.equal(events('app_ready')[0].paint_ms,86);
    assert.equal(events('app_ready')[0].ready_ms,935);
});

test('guests and admin previews do not emit member feature or timing events',async()=>{
    for(const flag of ['guestMode','isAdminViewing']){
        const h=tracker();
        h.window[flag]=true;h.show('view-meals');h.scan();
        h.handlers.balanceLoaderDismissed();
        delete h.window[flag];
        await h.window.flushBalanceActivity();
        assert.deepEqual(h.rows.map(r=>r.activity_type),['telemetry_ready']);
    }
});

test('each real dashboard app view has a static analytics label and the report is admin-only',()=>{
    const views=[...html.matchAll(/id="([\w-]+)" class="app-view\b/g)].map(m=>m[1]).filter(id=>!id.endsWith('-stub'));
    assert.ok(views.length>=28);
    for(const name of views){
        assert.ok(telemetry.includes(name),name);
        assert.ok(migration.includes("('"+name+"',"),name);
    }
    assert.match(migration,/security invoker set search_path = ''/);
    assert.match(migration,/user_id = viewer/);
    assert.match(migration,/raise exception 'Administrator required'/);
    assert.match(migration,/from public, anon;/);
    assert.match(migration,/u.is_test_account is not true/);
});

test('all eleven random launch scenes render inline with and without motion', () => {
    const source=html.match(/<script id="balance-signal-motion">([\s\S]*?)<\/script>/)[1];
    const scenes=new Set();
    for(const matches of [true,false]){
        for(let n=0;n<11;n++){
            const svg={dataset:{}},caption={};
            const math=Object.create(Math);
            math.random=()=>(n+.5)/11;
            vm.runInNewContext(source,{Math:math,getComputedStyle:()=>({getPropertyValue:()=>'#123456'}),document:{getElementById:id=>id==='balance-signal'?svg:caption},window:{matchMedia:()=>({matches})}});
            scenes.add(svg.dataset.scene);
            if(n===10) assert.equal(caption.textContent,"Your brain is always doing its best with what it’s learnt.");
            if(n===9) assert.match(caption.textContent,/start making a decision up to 10 seconds/);
            assert.ok(caption.textContent?.length);
            if(n===5) assert.equal(caption.textContent,'You cannot isolate a human from their environment.');
            if(n===7) assert.equal(caption.textContent,'Free will is an illusion.');
            if(n===8) assert.ok(caption.textContent.endsWith('what to expect next.'));
            assert.ok(svg.src.startsWith('data:image/svg+xml;charset=utf-8,'));
            const markup=decodeURIComponent(svg.src.split(',')[1]);
            assert.match(markup,/<(?:path|circle) /);
            assert.equal(markup.includes('<animate'),!matches);
            assert.doesNotMatch(markup,/undefined|NaN|var\(|href=|<script/);
            if(!matches) assert.match(markup,/begin="-/);
        }
    }
    assert.equal(scenes.size,11);
    assert.match(html,/id="login-loading-bar"/);
});
