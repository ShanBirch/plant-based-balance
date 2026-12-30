const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const curriculum = require('../lib/learn-curriculum');

test('Nutrition outside Learn has a mix of true and false answers', () => {
    const src = fs.readFileSync('lib/learning-inline.js', 'utf8');
    const literal = src.match(/const LESSONS = (\{[\s\S]*?\n    \});/)[1];
    const lessons = vm.runInNewContext('(' + literal + ')', {
        LEARNING_IMAGES: {}, MUSCLE_IMAGES: {}, GAME_TYPES: {SWIPE_TRUE_FALSE:'tf'}
    });
    const meal = lessons['fuel-4'].find(l => l.id === 'fuel-4-4');
    const pairs = meal.games.find(g => g.pairs).pairs;
    assert.equal(pairs.length, 4);
    for (const side of ['left','right']) {
        assert.equal(new Set(pairs.map(p => p[side].trim().toLowerCase())).size, pairs.length);
    }
    const learn = new Set(curriculum.weeks().flatMap(w => w.lessonIds));
    const questions = Object.values(lessons).flat()
        .filter(l => l.id.startsWith('fuel-') && !learn.has(l.id))
        .flatMap(l => l.games).filter(q => q.type === 'tf');
    assert.ok(questions.length > 0);
    for (const q of questions) {
        assert.equal(typeof q.answer, 'boolean');
        assert.ok(q.question.trim() && q.explanation.trim());
    }
    const share = questions.filter(q => q.answer).length / questions.length;
    assert.ok(share >= 0.4 && share <= 0.6);
});
