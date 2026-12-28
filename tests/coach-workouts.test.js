const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const { COACH_ID } = require('../netlify/functions/_lib/codex-dm-operator');

function fixture(t) {
    const id = randomUUID(), other = randomUUID(), program = {
        id: randomUUID(), weekly_schedule: [{ day:'Monday', workout: {name:'Strength', type:'inline', exercises:[{name:'Row',sets:3},{name:'Plank'}]} }]
    };
    const rows = [];
    const state = { coach:COACH_ID, active:true, id, other, program, rows };
    t.mock.method(globalThis, 'fetch', async url => {
        assert.match(url, /auth\/v1\/user$/);
        return {ok:true, json:async () => ({id:state.coach})};
    });
    t.mock.method(require('../netlify/functions/_lib/client-context'), 'supabaseQuery', async (path, options) => {
        if (path.startsWith('coach_clients?')) {
            assert.ok(path.includes('status=eq.active&coach_id=eq.' + COACH_ID));
            return state.active ? [id,other].map(id => ({client:{id,name:'Fixture'}})) : [];
        }
        const client = path.includes('user_id=eq.' + id) ? id : other;
        if (options) {
            assert.equal(options.method,'POST');
            assert.ok(path.startsWith('workouts?'));
            if (rows.some(r => r.id === options.body[0].id)) throw Error('duplicate');
            rows.push(...options.body);
            return options.body;
        }
        assert.ok(path.includes('user_id=eq.' + client));
        if (path.startsWith('custom_workout_programs?')) return [structuredClone(program)];
        return rows.filter(r => r.user_id === client && (!path.includes('workout_session_id') || path.endsWith(r.template_data.workout_session_id)));
    });
    delete require.cache[require.resolve('../netlify/functions/coach-workouts')];
    const { handler } = require('../netlify/functions/coach-workouts');
    state.call = async (body, token='Bearer test') => {
        const res = await handler({httpMethod:'POST', headers:{authorization:token}, body:JSON.stringify(body)});
        return {status:res.statusCode,...JSON.parse(res.body)};
    };
    state.payload = async () => ({
        action:'finish', client:id, session:randomUUID(), note:'Good control',
        key:(await state.call({action:'open',client:id})).program.weekly_schedule[0].key,
        sets:[{index:0,reps:'8',kg:'12.5',seconds:''},{index:0,reps:'7',kg:'12.5',seconds:''},{index:1,reps:'',kg:'',seconds:'45'}]
    });
    return state;
}

test('coach identity, active links, client binding and current prescription are required',async t => {
    const f = fixture(t);
    assert.equal((await f.call({action:'list'},'')).status,401);
    f.coach = f.other;
    assert.equal((await f.call({action:'list'})).status,403);
    f.coach = COACH_ID;
    const body = await f.payload();
    assert.equal((await f.call({...body, client:randomUUID()})).status,403);
    assert.equal((await f.call({...body, client:f.other})).status,409);
    assert.equal((await f.call({...body, sets:[]})).status,400);
    assert.equal((await f.call({...body, sets:[{...body.sets[0],index:9}]})).status,400);
    f.active = false;
    assert.equal((await f.call(body)).status,403);
    f.active = true;
    f.program.weekly_schedule[0].workout.exercises[0].sets++;
    assert.equal((await f.call(body)).status,409);
    assert.equal(f.rows.length,0);
});

test('atomic retry, attribution and client journal readback preserve actuals and plan',async t => {
    const f = fixture(t), original = structuredClone(f.program);
    const body = await f.payload();
    const responses = await Promise.all([f.call(body),f.call(body)]);
    assert.deepEqual(responses.map(r => r.status),[200,200]);
    assert.equal((await f.call({...body,note:'changed'})).status,409);
    assert.deepEqual(f.program,original);
    const {history} = await f.call({action:'open',client:f.id});
    assert.equal(history.length,3);
    assert.ok(history.every(row => row.user_id === f.id && row.template_data.coach_id === COACH_ID));
    assert.equal(history[0].template_data.session_note,body.note);
    assert.deepEqual(history.map(r => r.set_number),[1,2,1]);
    assert.equal(history[2].time_duration,'45');
    const source = fs.readFileSync('js/dashboard/pbb-deferred-yourworkouts.js','utf8');
    const sessions = vm.runInNewContext(source.slice(source.indexOf('function buildWorkoutHistorySessions'),source.indexOf('function renderWorkoutHistoryItem')) + '\nbuildWorkoutHistorySessions(history)', {history});
    assert.equal(sessions.length,1);
    assert.equal(sessions[0].exercises[0].name,'Row');
    assert.equal(sessions[0].sets[1].reps,'7');
    assert.equal(sessions[0].sets[0].weight_kg,'12.5');
});
