const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const picker = require('../js/dashboard/pbb-workout-exercise-switch.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'exercise_videos.js'), 'utf8');
const catalog = vm.runInNewContext(source + '\nEXERCISE_VIDEOS');
const occupied = (...names) => new Set(names.map(name => name.toLowerCase()));

test('equipment suggestions resolve to the phone-compatible catalog', () => {
    for (const [, group] of picker.groups) {
        for (const [name] of group) assert.ok(picker.isVideoBacked(catalog, name), name);
    }
    const choices = picker.switchChoices('Seated Chest Press', catalog, occupied('Seated Chest Press', 'Push Up'));
    assert.ok(choices.length >= 3);
    assert.ok(choices.slice(0, 3).every(choice => choice.equipment && choice.keepTarget && choice.name !== 'Push Up'));
    assert.equal(picker.switchChoices('Seated Leg Press', catalog, occupied())[0].equipment, 'No equipment');
});

test('the catalog fills missing suggestions with distinct demos for the same movement', () => {
    const choices = picker.switchChoices('Dumbbell Floor Press', catalog,
        occupied('Push Up', 'Resistance Band Chest Press', 'Dumbbell Bench Press', 'Dumbbell Floor Press')).slice(0, 3);
    assert.equal(choices.length, 3);
    assert.equal(new Set(choices.map(choice => catalog[choice.name])).size, 3);
    assert.ok(choices.every(choice => picker.sameMovement('Dumbbell Floor Press', choice.name)));
    assert.ok(choices.every(choice => !/pike|plyo/i.test(choice.name)));
});

test('library search excludes exercises already in the session and unsuitable demo URLs', () => {
    const library = { ...catalog, 'Floor Press Broken': 'https://example.com/clip.mp4' };
    const results = picker.switchChoices('Seated Chest Press', library, occupied('Dumbbell Floor Press'), 'floor press');
    assert.ok(results.length);
    assert.ok(results.every(choice => !['Floor Press Broken', 'Dumbbell Floor Press'].includes(choice.name)));
    assert.equal(picker.switchChoices('Unknown move', catalog, occupied()).length, 0);
    assert.equal(picker.sameMovement('Dumbbell Shoulder Press', 'Dumbbell Bench Press'), false);
    assert.equal(picker.sameMovement('Dumbbell Shoulder Press', 'Band Shoulder Press'), true);
});

test('program choices are keyed by member, program, and the original exercise', async () => {
    const rows = new Map();
    const client = {
        from(table) {
            assert.equal(table, 'workout_customizations');
            return {
                select() { return this; },
                eq(field, value) { assert.equal(field, 'user_id'); this.owner = value; return this; },
                async in(field, keys) {
                    assert.equal(field, 'workout_key');
                    return { data: keys.map(key => rows.get(this.owner + ':' + key)).filter(Boolean) };
                },
                upsert(row, options) {
                    assert.equal(options.onConflict, 'user_id,workout_key');
                    this.row = row;
                    return this;
                },
                async single() {
                    rows.set(this.row.user_id + ':' + this.row.workout_key, this.row);
                    return { data: this.row };
                }
            };
        }
    };
    const { saveProgramChoice, loadProgramChoices } = picker;
    await saveProgramChoice(client, 'member-a', 'coached/a', 'Bench Press', 'Push Up');
    await saveProgramChoice(client, 'member-a', 'coached/a', 'Bench Press', 'Dumbbell Floor Press');
    assert.equal(rows.size, 1);
    assert.deepEqual(await loadProgramChoices(client, 'member-a', 'coached/a', ['Bench Press', 'Squat']),
        new Map([['Bench Press', 'Dumbbell Floor Press'], ['Squat', undefined]]));
    assert.equal((await loadProgramChoices(client, 'member-b', 'coached/a', ['Bench Press'])).get('Bench Press'), undefined);
    assert.equal((await loadProgramChoices(client, 'member-a', 'coached/b', ['Bench Press'])).get('Bench Press'), undefined);
});
