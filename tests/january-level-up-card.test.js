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
    const context = { currentUser, document: { getElementById: id => elements[id] ||= {} },
        getBrisbaneDateKey: () => '2027-01-10',
        supabaseClient: {
            auth: { getSession: async () => ({ data: { session: { user: currentUser } } }) },
            async rpc(name, args) {
                if (failed) return { error: 'offline' };
                if (name === 'leave_january_level_up') { joined = false; return {}; }
                assert.equal(name, 'january_level_up');
                if (args.p_join) joined = true;
                return {data: {open:true, joined, participants:others + Number(joined),
                    id:'02b4c10f-9974-4d42-bdfd-831dbc6af733'}};
            }
        }
    };
    context.window = context;
    vm.runInNewContext(card, context);
    const refresh = context.refreshJanuaryLevelUp;
    const count = () => elements['level-up-count'].textContent;
    await refresh();
    assert.equal(count(), '0 people joined');
    assert.equal(elements['level-up-join'].textContent, 'Join');
    await refresh('join');
    assert.equal(count(), '1 person joined');
    others = 2;
    await refresh();
    assert.equal(count(), '3 people joined');
    await refresh('leave');
    assert.equal(count(), '2 people joined');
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
