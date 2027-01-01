const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../js/dashboard/dashboard-script-5-initialize_stripe_for_inapp_pu.js'), 'utf8');
const body = source.slice(source.indexOf('function createWorkoutExerciseCard('));
const expression = body.match(/const numSets = [^;]+;/)[0];
function count(overrides = {}) {
  return vm.runInNewContext(expression + 'numSets', {
    historySets: undefined, isUserAdded: false, sessionSwap: false,
    ex: {}, prescribedSets: 4, hasWeekSpecificPlan: false,
    previousSummary: {setCount: 3}, ...overrides
  });
}
test('assigned four-set workout keeps four rows after a three-set session', () => {
  assert.equal(count(), 4);
  assert.equal(count({prescribedSets: 2, previousSummary: {setCount: 5}}), 2);
  assert.equal(count({previousSummary: null}), 4);
});
test('historical session editing retains exact saved rows', () => {
  assert.equal(count({historySets: [{}, {}, {}]}), 3);
});
test('user-added exercises retain history defaults unless coach overrides', () => {
  assert.equal(count({isUserAdded: true}), 3);
  assert.equal(count({isUserAdded: true, ex: {prescriptionOverridesHistory: true}}), 4);
});
