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

test('month calendar retains an active assignment before its start and after its phase ends', () => {
  scope.window.activeCustomProgramCache = program;
  const context = scope.getMonthlyCustomProgramContext(0, new Date('2026-12-21T12:00:00Z'));
  assert.equal(context.workout.name, 'Assigned strength');
  assert.equal(context.currentWeek, 12);
  assert.equal(scope.getMonthlyCustomProgramContext(0, '2026-09-22').workout.name, 'Assigned strength');
  assert.equal(scope.getMonthlyCustomProgramContext(0, '2026-09-22').currentWeek, 1);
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
  assert.equal((source.match(/const currentWeek = getDateBasedCustomProgramWeekNumber\(activeCustomProgram(?:, displayDate)?\);/g) || []).length, 2);
  assert.match(source, /const customContext = getMonthlyCustomProgramContext\(dayIndexFromMonday, previewDate\);/);
  assert.doesNotMatch(source, /currentWeek <= activeCustomProgram\.duration_weeks/);
  assert.match(source, /!isCoachSessionAvailable\(dayWorkout, previewDate\) && !window\.isAdminViewing/);
});


test('tapping Wednesday and starting the workout uses the same assigned session before the plan start', async () => {
  class LocalDate extends Date {
    constructor(...args) { super(...(args.length ? args : ['2026-12-20T12:00:00'])); }
  }
  const calls = [];
  const plan = {
    ...program,
    start_date: '2027-01-04',
    weekly_schedule: Array.from({ length: 7 }, (_, day) => ({
      workout: { type: 'inline', name: day === 2 ? 'Wednesday Pull' : day === 4 ? 'Friday Legs' : 'Other', exercises: [{ name: day === 2 ? 'Pulldown' : 'Squat' }] }
    }))
  };
  const runtime = {
    Date: LocalDate,
    window: { activeCustomProgramCache: plan, isAdminViewing: false },
    getLocalDateString: date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
    getWorkoutSourceDayIndex: (index, date) => {
      // Simulate a different order for a later week to catch accidental use of today.
      const key = typeof date === 'string' ? date : runtime.getLocalDateString(date);
      return key === '2027-01-06' && index === 2 ? 4 : index;
    },
    getReplacementForDay: () => null,
    openCalendarActionModal: (...args) => calls.push(args),
    isCoachSessionAvailable: () => true,
    getCustomProgramWorkoutWeekNumber: (workout, active, week) => week,
    startInlineWorkout: workout => calls.push(workout),
    showToast: text => { throw new Error(text); }
  };
  vm.createContext(runtime);
  vm.runInContext(source.slice(weekStart, weekEnd) + source.slice(monthStart, source.indexOf('function renderMonthlyDayCell(', monthStart)) + source.slice(source.indexOf('window.openMonthlyDayDetail ='), source.indexOf("// Returns today's recommended workout")), runtime);
  runtime.window.openMonthlyDayDetail('2026-12-16');
  assert.deepEqual(calls[0], [2, 'Wednesday Pull', '2026-12-16']);
  await runtime.window.openCalendarWorkout(calls[0][0], calls[0][2]);
  assert.equal(calls[1].name, 'Wednesday Pull');
  assert.equal(calls[1].exercises[0].name, 'Pulldown');
  assert.equal(calls[1].currentWeek, 1);
  runtime.window.isAdminViewing = true;
  runtime.window.openMonthlyDayDetail('2027-01-06');
  assert.deepEqual(calls[2], [2, 'Friday Legs', '2027-01-06']);
  await runtime.window.openCalendarWorkout(calls[2][0], calls[2][2]);
  assert.equal(calls[3].name, 'Friday Legs');
});
