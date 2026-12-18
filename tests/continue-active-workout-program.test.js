const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../js/dashboard/dashboard-script-5-initialize_stripe_for_inapp_pu.js'), 'utf8');
const weekStart = source.indexOf('function getDateBasedCustomProgramWeekNumber(');
const weekEnd = source.indexOf('function workoutUsesCompletionGating(', weekStart);
const monthStart = source.indexOf('function getMonthlyCustomProgramContext(');
const monthEnd = source.indexOf('// Helper to get workout label', monthStart);
const weekHelpersEnd = source.indexOf('function getActiveCustomProgramWeekNumber(', weekStart);
const scope = {
  window: {},
  getLocalDateString: date => date.toISOString().slice(0, 10),
  getWorkoutSourceDayIndex: index => index,
  getExerciseWeeklyPlan: exercise => exercise.weeklyPlan || []
};
vm.createContext(scope);
vm.runInContext(source.slice(weekStart, weekHelpersEnd) + source.slice(monthStart, monthEnd), scope);

const program = {
  is_active: true,
  start_date: '2026-09-23',
  duration_weeks: 12,
  weekly_schedule: [{ day: 'Mon', workout: { name: 'Assigned strength' } }]
};

test('an active calendar-based plan repeats its last prescription once its duration ends', () => {
  assert.equal(scope.getDateBasedCustomProgramWeekNumber(program, new Date('2026-09-23T12:00:00Z')), 1);
  assert.equal(scope.getDateBasedCustomProgramWeekNumber(program, new Date('2026-12-15T12:00:00Z')), 12);
  assert.equal(scope.getDateBasedCustomProgramWeekNumber(program, new Date('2026-12-16T12:00:00Z')), 12);
  assert.equal(scope.getDateBasedCustomProgramWeekNumber(program, new Date('2027-02-01T12:00:00Z')), 12);
  assert.equal(scope.getDateBasedCustomProgramWeekNumber(program, new Date('invalid')), null);
});

test('month calendar retains the assigned workout after phase expiry but excludes inactive or not-yet-started plans', () => {
  scope.window.activeCustomProgramCache = program;
  const context = scope.getMonthlyCustomProgramContext(0, new Date('2026-12-21T12:00:00Z'));
  assert.equal(context.workout.name, 'Assigned strength');
  assert.equal(context.currentWeek, 12);
  assert.equal(scope.getMonthlyCustomProgramContext(0, new Date('2026-09-22T12:00:00Z')), null);
  scope.window.activeCustomProgramCache = { ...program, is_active: false };
  assert.equal(scope.getMonthlyCustomProgramContext(0, new Date('2026-12-21T12:00:00Z')), null);
});

test('completion-gated workouts still use actual unique dates, capped at their plan length', () => {
  const workout = { name: 'Assigned strength', completionGated: true, completionGateStartedAt: '2026-09-23' };
  scope.window.workoutHistoryCache = [
    { workoutName: workout.name, date: '2026-09-23' },
    { workoutName: workout.name, date: '2026-09-23' },
    { workoutName: workout.name, date: '2026-09-30' }
  ];
  assert.equal(scope.getCompletionGatedWorkoutWeekNumber(workout, program, 12), 3);
  scope.window.workoutHistoryCache = Array.from({ length: 15 }, (_, index) => ({
    workoutName: workout.name,
    date: new Date(Date.UTC(2026, 8, 23 + index)).toISOString().slice(0, 10)
  }));
  assert.equal(scope.getCompletionGatedWorkoutWeekNumber(workout, program, 12), 12);
});

test('weekly calendar, its workout launcher and Movement all resolve the same capped active-program week', () => {
  assert.equal((source.match(/const currentWeek = getDateBasedCustomProgramWeekNumber\(activeCustomProgram(?:, (?:today|previewDate))?\);/g) || []).length, 3);
  assert.doesNotMatch(source, /currentWeek <= activeCustomProgram\.duration_weeks/);
  assert.match(source, /!isCoachSessionAvailable\(dayWorkout, previewDate\) && !window\.isAdminViewing/);
});
