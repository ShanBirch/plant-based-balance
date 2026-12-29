const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {model} = require('../lib/level-up-today').LevelUpToday;
const active = {state:'active',joined:true,moods:2,earned:{meals:2,workouts:4,social:1,progress_photos:2}};

test('partial rows and weekly credit use separate periods', () => {
    const {rows,message} = model(active);
    const byKey = Object.fromEntries(rows.map(r => [r.key,r]));
    assert.match(message,/^7\/18 XP/);
    assert.equal(byKey.meals.hint,'2/3');
    assert.equal(byKey.meals.next,true);
    assert.equal(byKey.mood.hint,'2/3');
    assert.equal(byKey.mood.done,false);
    assert.equal(byKey.social.done,false);
    assert.equal(byKey.social.award,'+1');
    assert.equal(byKey.progress_photos.weekly,true);
    assert.equal(byKey.progress_photos.done,true);
});

test('all daily caps add to 18, even with a weekly photo', () => {
    const {message,rows} = model({...active,moods:3,earned:{...active.earned,meals:3,nutrition:2,
        wearables:2,learning:2,weigh_ins:1,diary:1,mood:1,social:2}});
    assert.match(message,/18\/18 XP.*All done/);
    assert.equal(rows.length,10);
    assert.ok(rows.every(r => r.done && !r.next));
});

test('only eligible accounts see ticks and scores', () => {
    for (const state of ['preview','unjoined','ended','public','loading','error']) {
        const {message,rows}=model({...active,state,starts:'2027-01-18'});
        assert.ok(rows.every(r => !r.done && !r.next));
        assert.doesNotMatch(message,/\/18/);
        if (state==='preview') assert.match(message,/18 Jan/);
    }
    assert.throws(()=>model({...active,earned:null}));
    assert.throws(()=>model({...active,earned:{social:15}}));
});

test('the compact checklist precedes collapsed rules and account awards', () => {
    for (const file of ['dashboard.html','xp-guide.html']) {
        const html=fs.readFileSync(file,'utf8');
        assert.match(html,/Earn XP today[\s\S]+id="xp-today"[\s\S]+<details id="xp-details">\s*<summary>See all XP details<\/summary>[\s\S]+Level Up Challenge scoring[\s\S]+Account XP[\s\S]+<\/details>/);
    }
});
