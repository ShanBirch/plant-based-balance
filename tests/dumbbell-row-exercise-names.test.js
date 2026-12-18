const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const videos = vm.runInNewContext(read('exercise_videos.js') + '\nEXERCISE_VIDEOS;');
test('two-handed and single-arm rows resolve to distinct verified exercise clips', () => {
  assert.match(videos['Dumbbell Two-Handed Row'], /9ba179d8a01755cf4ffbac1c\.mp4$/);
  assert.match(videos['Dumbbell Single Arm Bent Over Row'], /7347b5a06d8b2ada5ca28343\.mp4$/);
  assert.notEqual(videos['Dumbbell Two-Handed Row'], videos['Dumbbell Single Arm Bent Over Row']);
});
test('historic two-handed exercise remains playable and is hidden from library search', () => {
  assert.equal(videos['Dumbbell Bent Over Row'], videos['Dumbbell Two-Handed Row']);
  assert.ok(Object.keys(videos).includes('Dumbbell Two-Handed Row'));
  assert.ok(!Object.keys(videos).includes('Dumbbell Bent Over Row'));
});
test('program templates use the correct name for bilateral and unilateral rowing', () => {
  const standard = read('workout_library.js');
  assert.match(standard, /name: "Dumbbell Single Arm Bent Over Row", sets: 3, reps: "6 each side", desc: "Unilateral dumbbell row"/);
  for (const name of ['workout_library.js', 'workout_library_extended.js']) {
    assert.match(read(name), /name: "Dumbbell Two-Handed Row"/);
    assert.doesNotMatch(read(name), /name: "Dumbbell Bent Over Row"/);
  }
});
