const test = require('node:test');
const assert = require('node:assert/strict');
const { parse } = require('../js/dashboard/workout-talk');

test('recognises whole workout commands and corrections with context', () => {
    const draft = parse('Got nine at eighty kilos.');
    assert.deepEqual(draft,{reps:9,kg:80});
    assert.deepEqual(parse('actually seven',null,draft),{reps:7,kg:80});
    assert.deepEqual(parse('same weight, eight',80),{reps:8,kg:80});
    assert.deepEqual(parse('10 reps at 82.5kg'),{reps:10,kg:82.5});
    assert.equal(parse('skip this set'),'skip this set');
});
test('rejects chatter, missing or conflicting context and invalid quantities', () => {
    for (const s of ['yeah','nine','seven or eight at 80 kg','got nine at -80 kg',
        'actually seven','skip this exercise','confirm it','same weight eight',
        'can you confirm','got 0 at 10 kg','nine at 80','9 at 80 lbs','9 at 80 kg and 7'])
        assert.equal(parse(s),null,s);
});
const {collect,historyFor,feedback} = require('../js/dashboard/workout-talk');
test('follows up on just the missing measurement in either order', () => {
    assert.equal(parse("I'm done"),'done');
    assert.deepEqual(parse('Done, I got nine at eighty kilos'),{kg:80,reps:9});
    const reps = collect('i got nine',null,75);
    assert.match(reps.ask,/weight/);
    assert.deepEqual(collect('eighty kilos',reps.fields,75).fields,{kg:80,reps:9});
    const weight = collect('same weight',null,75);
    assert.match(weight.ask,/reps/);
    assert.deepEqual(collect('eight',weight.fields,75).fields,{kg:75,reps:8});
    assert.equal(collect('over there',{},75),null);
});
test('matches history by set number and only praises like-for-like increases', () => {
    const history={date:'2026-10-01',sets:[{set:2,kg:75,reps:8}]};
    const today=new Date(2026,9,8);
    assert.equal(historyFor(history,0,today),null);
    const old=historyFor(history,1,today);
    assert.match(old.line,/Last week/);
    assert.match(historyFor(history,1,new Date(2026,9,18)).line,/Last time/);
    assert.match(feedback({reps:9,kg:75},old),/One more rep/);
    assert.doesNotMatch(feedback({reps:9,kg:60},old),/more/);
});

const language = require('../js/dashboard/workout-language');
const {number} = require('../js/dashboard/workout-talk');
test('offline model understands unseen reports and avoids overheard or hypothetical numbers', async () => {
    for (const text of ['Yep, I did nine reps', 'I managed to squeeze out nine clean reps']) {
        const result = await language.interpret(text, {offeredKg:20},number);
        assert.deepEqual(result,{intent:'result',reps:9,kg:null});
    }
    for (const text of ['he did nine reps', 'maybe nine', 'I did not get nine', 'I will try nine reps', 'I did nine or ten'])
        assert.equal(await language.interpret(text,{},number),null);
    assert.equal((await language.interpret('I went lighter',{},number)).intent,'changed');
});
test('on-device model receives set context and cannot invent a value or confirm', async () => {
    let reply,closed = 0;
    global.LanguageModel = {availability:async()=>'available',create:async()=>({
        prompt:async prompt=>{assert.match(prompt,/"offeredKg":20/);return JSON.stringify(reply);},
        destroy:()=>closed++
    })};
    try {
        const infer = () => language.interpret('I squeezed out nine using eighteen kilos',{offeredKg:20},number);
        reply = {intent:'combined',reps:9,kg:18};
        assert.deepEqual(await infer(),reply);
        reply = {intent:'combined',reps:9,kg:20};
        assert.equal(await infer(),null);
        reply = {intent:'confirm',reps:9,kg:18};
        assert.equal(await infer(),null);
        assert.equal(closed,3);
    } finally { delete global.LanguageModel; }
});

test('pain reports take precedence over a number or technique question', () => {
    const {discomfort} = require('../js/dashboard/workout-talk');
    assert.equal(discomfort('That one hurt my back'),'back');
    assert.equal(discomfort('Got nine but my shoulder hurts'),'shoulder');
    assert.equal(discomfort('pain in my lower back, any technique tips?'),'lower back');
    assert.equal(discomfort('I have chest pain'),'urgent');
    assert.equal(discomfort('I can’t breathe'),'urgent');
    assert.equal(discomfort('shoulder press nine reps'),null);
    assert.equal(discomfort("It didn't hurt"),null);
});
