import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {build,weeks} from '../lib/weekday-courses.mjs';
import {check,prepare} from '../lib/weekday-review.mjs';
const src=fs.readFileSync('lib/learning-inline.js','utf8');
const data=src.match(/const LESSONS = (\{[\s\S]*?\n    \});/)[1];
const lessons=Object.values(vm.runInNewContext('('+data+')',{
    GAME_TYPES:new Proxy({},{get:(_,k)=>k.toLowerCase()}),LEARNING_IMAGES:{},MUSCLE_IMAGES:{}
})).flat();
const lookup=id=>lessons.find(l=>l.id===id);
for(const [key,n] of Object.entries(weeks)){
    test(key+' has a reading and playable quiz for each weekday',()=>{
        const before=JSON.stringify(lessons);
        const get=key==='Menopause'?id=>({...lessons[0],id}):lookup;
        const daily=build(key,get,Array(18).fill('Example|Story|Question|A|B|Second|C|D').join('\n'));
        assert.equal(daily.length,n.length*5);
        assert.equal(new Set(daily.map(l=>l.id)).size,daily.length);
        for(const l of daily){
            assert.ok(l.content.intro && l.games.length>=2,l.id);
            for(const g of l.games){
                const q=prepare(g);
                assert.ok(q.label && q.choices.length>=2,l.id);
                for(const a of q.answers){
                    assert.ok(a.length && a.every(v=>v!==undefined&&q.choices.includes(v)),l.id);
                    assert.ok(check(q,a));
                }
                assert.equal(check(q,[]),false);
            }
        }
        if(key==='Movement')assert.equal(daily.at(-1).games.length,8);
        assert.equal(JSON.stringify(lessons),before);
    });
}
test('private review needs a protected payload, and guest sessions cannot open the player',()=>{
    assert.throws(()=>build('Menopause',lookup,''));
    let appended=false;
    const ctx={window:{BalanceCourseAccess:{locked:()=>false}},ownerCourseReview:()=>false,document:{createElement(){appended=true;}}};
    vm.runInNewContext(src.slice(src.indexOf('window.openWeekdayReview ='),src.indexOf('    function getCoursePath(progress)')),ctx);
    return ctx.window.openWeekdayReview().then(()=>assert.equal(appended,false));
});
test('only accepted orders pass and multiple selections ignore tap order',()=>{
    const q=prepare({items:['A','B','C'],acceptableOrders:[[0,1,2],[1,0,2]]});
    assert.ok(check(q,['B','A','C']));
    assert.ok(!check(q,['A','C','B']));
    assert.ok(check({kind:'many',answers:[['A','B']]},['B','A']));
});
