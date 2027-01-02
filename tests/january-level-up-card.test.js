const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../js/dashboard/dashboard-script-6-ai_coach_draft_mode_logic_auth.js'), 'utf8');
const card = source.slice(source.indexOf('const JANUARY_LEVEL_UP_ID'), source.indexOf("window.addEventListener('pbbInitComplete'", source.indexOf('const JANUARY_LEVEL_UP_ID')));

test('registration count reflects server responses, including retries and leaving', async () => {
    const elements = {};
    const currentUser = { id: 'fixture' };
    let joined = false, others = 0, failed = false;
    const context = { currentUser, Date: { parse: Date.parse, now: () => Date.parse('2027-01-10T12:00:00Z') },
        clearTimeout() {}, setTimeout() {}, document: { createElement: () => ({style:{}}), getElementById: id => elements[id] ||= {dataset:{},style:{},id} },
        getBrisbaneDateKey: () => '2027-01-10',
        supabaseClient: {
            auth: { getSession: async () => ({ data: { session: { user: currentUser } } }) },
            async rpc(name, args) {
                if (name === 'january_level_up_roster') return {data:[{display_name:'Example',is_me:true}]};
                if (failed) return { error: 'offline' };
                if (name === 'leave_january_level_up') { joined = false; return {}; }
                assert.equal(name, 'january_level_up');
                if (args.p_join && others < 50) joined = true;
                return {data: {open:true, joined, participants:others + Number(joined),
                    id:'02b4c10f-9974-4d42-bdfd-831dbc6af733'}};
            }
        }
    };
    assert.doesNotMatch(fs.readFileSync('dashboard.html','utf8'), /id="lu-(edit|queue)"/);
    context.LevelUpCoaching = {load: async () => {}};
    context.window = context;
    vm.runInNewContext(card, context);
    const refresh = context.refreshJanuaryLevelUp;
    const count = () => elements['level-up-count'].textContent;
    await refresh();
    assert.equal(count(), '0 people joined');
    assert.equal(elements['level-up-countdown'].textContent, 'Starts in 7d 02:00:00');
    assert.equal(elements['level-up-join'].textContent, 'Join');
    await refresh('join');
    assert.equal(count(), '1 person joined');
    assert.equal(elements['level-up-countdown'].textContent, 'Starts in 7d 02:00:00');
    assert.equal(elements['level-up-join'].disabled, false);
    assert.equal(elements['level-up-join'].textContent, 'View leaderboard');
    elements['january-roster'] = {append(row){this.row=row;}};
    elements['level-up-join'].onclick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(elements['january-roster'].row.textContent, 'Example (you)');
    assert.equal(elements['january-preview'].hidden,false);
    assert.equal(elements['january-overview'].style.display, 'block');
    context.closeJanuaryOverview();
    assert.equal(elements['january-overview'].style.display, 'none');
    others = 2;
    await refresh();
    assert.equal(count(), '3 people joined');
    await refresh('leave');
    assert.equal(count(), '2 people joined');
    others = 50;
    await refresh('join');
    assert.equal(count(), '50 people joined');
    assert.equal(elements['level-up-join'].textContent, 'Full');
    assert.equal(elements['level-up-join'].disabled, true);
    assert.equal(elements['level-up-join'].onclick, null);
    others = 49;
    await refresh();
    assert.equal(elements['level-up-join'].textContent, 'Join');
    await refresh('join');
    assert.equal(elements['level-up-join'].textContent, 'View leaderboard');
    assert.equal(elements['level-up-withdraw'].hidden, false);
    await refresh('leave');
    others = 2;
    failed = true;
    await refresh();
    assert.equal(count(), 'Participant count unavailable');
});

test('January event stays open through Sunday night Brisbane time', () => {
    const {shouldDisplayChallenge} = require('../lib/challenge-display-window');
    const event = {end_date:'2027-02-07'};
    assert.equal(shouldDisplayChallenge(event, new Date('2027-02-07T13:59:59.999Z')), true);
    assert.equal(shouldDisplayChallenge(event, new Date('2027-02-07T14:00:00Z')), false);
});

test('timer changes at Brisbane midnight and clears on close', () => {
    const context = {};
    vm.runInNewContext(card, context);
    const at = value => context.januaryCountdown(Date.parse(value));
    assert.equal(at('2027-01-17T13:59:59.500Z'), 'Starts in 00:00:01');
    assert.equal(at('2027-01-17T14:00:00.000Z'), 'Ends in 21d 00:00:00');
    assert.equal(at('2027-02-07T13:59:59.555Z'), 'Ends in 00:00:01');
    assert.equal(at('2027-02-07T14:00:00.000Z'), '');
    assert.equal(at('2027-02-08T00:00:00.000Z'), '');
});

test('the joined action switches from preview to live rankings and preserves the guide', () => {
    const html = fs.readFileSync('dashboard.html', 'utf8');
    const preview=html.slice(html.indexOf('id="january-overview"'),html.indexOf('<!-- Challenge XP Guide Page'));
    assert.match(preview,/level-podium[\s\S]*?silver[\s\S]*?gold[\s\S]*?bronze[\s\S]*?january-roster/);
    assert.doesNotMatch(preview,/How it works|<ol>/i);
    assert.match(html, /id="january-title">Level Up leaderboard<\/h2>/);
    assert.match(html, /id="level-up-countdown" role="timer"/);
    assert.match(html, /id="january-overview"[\s\S]*?openXpGuidePage\(event, JANUARY_LEVEL_UP_ID\)/);
    assert.match(card, /ranking \? \(\) => openChallengeLeaderboard\(data.id\)\s*: data.joined \? openJanuaryOverview/);
    assert.doesNotMatch(html+source, /Balance Level Up/);
});

test('January results show standings without opening prizes or offering a claim', () => {
    const elements = {};
    const context = {
        currentUser: {id: 'fixture'},
        document: {getElementById: id => elements[id] ||= {style:{}}}
    };
    context.window = context;
    vm.runInNewContext(card + '\nlet currentChallengeId = JANUARY_LEVEL_UP_ID;\n' +
        source.slice(source.indexOf('function openChallengePrizesPage('), source.indexOf('function _managePendingChallengePoller(')) +
        source.slice(source.indexOf('function updateCompletionBanner('), source.indexOf('function updatePodium(')), context);
    context.openChallengePrizesPage();
    assert.equal(elements['challenge-prizes-page'], undefined);
    for (const progress of [{winner:true}, {review_required:true}, {}]) {
        context.updateCompletionBanner([{user_id:'fixture', milestone_progress:progress}]);
        assert.equal(elements['challenge-claim-reward-btn'].style.display, 'none');
        assert.match(elements['challenge-complete-subtitle'].textContent, /active days/);
        assert.doesNotMatch(elements['challenge-complete-subtitle'].textContent, /reward|prize|session/i);
    }
});
