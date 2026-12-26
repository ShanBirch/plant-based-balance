const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '..', 'js/dashboard/pbb-next-obvious-steps.js'), 'utf8');
const onboardingIds = [
  'meal_plan_intro',
  'shopping_list_intro',
  'nutrition_tracker_intro',
  'workout_week_intro',
  'feed_intro',
  'foundations_intro',
  'coach_checkin_intro',
  'coach_message_intro',
  'weekly_goals_intro'
];

function loadPlan({ createdAt, seen = [], week = 1, goals = [], planningWeek = null, metaTrial = false, loadingJourney = false, renderCard = false, accessPolicy=null, showAll=false, suggestions=false }) {
  const userId = 'test-user';
  const storage = new Map();
  if(showAll)storage.set('pbb_next_steps_show_all','1');
  seen.forEach(id => storage.set(`pbb_onboarding_step_seen:${userId}:${id}`, '1'));

  const localStorage = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
    removeItem(key) { storage.delete(key); }
  };
  const card = { style: {}, innerHTML: '', classList: { toggle() {} } };
  const document = {
    documentElement: { classList: { add() {} } },
    readyState: 'loading',
    hidden: false,
    addEventListener() {},
    getElementById(id) { return renderCard && id === 'next-obvious-steps-card' ? card : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement() { return { addEventListener() {} }; },
    head: { appendChild() {} }
  };
  const window = {
    metaAdTrialMode: metaTrial,
    currentUser: { id: userId, email: 'member@example.com', created_at: createdAt },
    document,
    localStorage,
    location: { search: '' },
    socialJourney: {
      isUnifiedPlanActive() { return !loadingJourney; },
      getCurrentWeek() { return week; }
    },
    weeklyGoals: {
      getState() {
        return { week: planningWeek, selected: goals.map(id => ({ id })), progress: { goals: [] } };
      }
    },
    getCurrentCourseLessonDestination() {
      return { courseId: 'balance-foundations', itemId: 'mind-1-1', title: 'Complete today\'s Balance lesson', body: 'Keep going.', cta: 'Open Course' };
    },
    addEventListener() {},
    getComputedStyle() { return { display: 'none', visibility: 'visible', opacity: '1' }; }
  };
  window.window = window;
  if(accessPolicy)window.BalanceFreeStarter=accessPolicy;

  vm.runInNewContext(source, {
    window,
    document,
    localStorage,
    URLSearchParams,
    CustomEvent: function CustomEvent() {},
    console,
    setTimeout() { return 0; },
    clearTimeout() {},
    setInterval() { return 0; },
    Date,
    Number,
    Math
  });

  if (renderCard) {
    window.pbbNextSteps.refresh();
    return card;
  }
  return suggestions?window.pbbNextSteps.getSuggestions():window.pbbNextSteps.getPlan();
}

test('real free-month policy excludes every course to-do across goals, weeks and legacy show-all',async()=>{
 const values=new Map(),storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const window={currentUser:{id:'test-user'},localStorage:storage,sessionStorage:storage,document:{addEventListener(){},documentElement:{classList:{remove(){},toggle(){}}},querySelector:()=>null,getElementById:()=>null},fetch:async()=>({ok:true,json:async()=>({starter:{experience:'coached_month_v1',workoutsReady:true,endsAt:'2099-01-01',setup:{}}})})};
 vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../lib/free-starter.js'),'utf8'),{window});await window.BalanceFreeStarter.resolve({user:{id:'test-user'},access_token:'fixture'});
 for(const showAll of [false,true])for(const week of [1,2,5]){
  const input={createdAt:'2026-11-01T00:00:00Z',week,showAll,accessPolicy:window.BalanceFreeStarter,goals:['daily_quiz_days','questions_answered','perfect_lessons']};
  for(const suggestions of [false,true]){
   const plan=loadPlan({...input,suggestions});const ids=plan.map(item=>item.id);
   for(const id of ['foundations_intro','learn_weekly_action','balance_journey','fitgotchi_intro','quiz'])assert.equal(ids.includes(id),false,`${week}/${showAll}/${suggestions}/${id}`);
  }
 }
});

test('first Home render uses To do next while course state is still loading', () => {
  const card = loadPlan({ createdAt: '2026-09-18T04:42:50Z', loadingJourney: true, renderCard: true });
  assert.match(card.innerHTML, /To do next/);
  assert.doesNotMatch(card.innerHTML, /What to do today/);
  assert.equal(card.style.display, 'block');
});

test('existing accounts never receive first-run introduction cards', () => {
  const plan = loadPlan({ createdAt: '2025-01-01T00:00:00Z', week: 1 });
  const ids = plan.map(item => item.id);

  onboardingIds.forEach(id => assert.equal(ids.includes(id), false, `${id} should be hidden`));
  assert.equal(ids.includes('quiz'), true, 'normal daily plan items should remain');
});

test('unknown account age fails closed instead of treating the member as new', () => {
  const plan = loadPlan({ createdAt: null, week: 1 });
  const ids = plan.map(item => item.id);

  onboardingIds.forEach(id => assert.equal(ids.includes(id), false, `${id} should be hidden`));
});

test('new accounts receive incomplete onboarding cards only', () => {
  const plan = loadPlan({
    createdAt: '2026-08-20T01:00:00Z',
    seen: ['meal_plan_intro'],
    week: 1
  });
  const ids = plan.map(item => item.id);

  assert.equal(ids.includes('feed_intro'), true);
  assert.equal(ids.includes('meal_plan_intro'), false, 'meal plan prompt should stay gone after it is opened');
  assert.equal(ids.includes('workout_week_intro'), true);
  assert.equal(ids.includes('coach_checkin_intro'), true);
  assert.equal(ids.includes('coach_message_intro'), true);
  assert.equal(ids.includes('weekly_goals_intro'), true);
  assert.equal(ids.includes('foundations_intro'), true);
});

test('the Shannon check-in explainer sits before the welcome video and covers the full review', () => {
  const onboardingStart = source.indexOf('var ONBOARDING_ACTION_IDS');
  const onboardingEnd = source.indexOf('];', onboardingStart);
  const onboardingSource = source.slice(onboardingStart, onboardingEnd);
  const foundationsIndex = onboardingSource.indexOf("'foundations_intro'");
  const checkinIndex = onboardingSource.indexOf("'coach_checkin_intro'");
  const coachIndex = onboardingSource.indexOf("'coach_message_intro'");

  assert.ok(foundationsIndex >= 0 && checkinIndex > foundationsIndex && coachIndex > checkinIndex);
  assert.match(source, /title: 'Check how Shannon does check-ins'/);
  assert.match(source, /title:'Weekly goals'/);
  assert.match(source, /title:'Meals and photos'/);
  assert.match(source, /title:'Course progress'/);
  assert.match(source, /title:'Workouts'/);
  assert.match(source, /title:'Check-in form'/);
  assert.match(source, /title:'Progress photos'/);
  assert.match(source, /title:'Sleep and steps'/);
  assert.match(source, /title:'Mood, energy and stress'/);
  assert.match(source, /overflow-y:auto;overscroll-behavior:contain/);
  assert.match(source, /env\(safe-area-inset-top,0px\)/);
  assert.match(source, /-webkit-text-fill-color:#17130d/);
});

test('the Meta onboarding preview exposes the full guided Home checklist', () => {
  const plan = loadPlan({ createdAt: null, metaTrial: true });
  const ids = plan.map(item => item.id);

  assert.equal(JSON.stringify(ids.slice(0, onboardingIds.length)), JSON.stringify(onboardingIds));
  assert.equal(ids.length, onboardingIds.length, 'the guided setup should not mix in normal daily actions');
  assert.match(source, /ONBOARDING_ACTION_IDS\.concat\(\['activity_insights_intro'\]\)/);
  assert.match(source, /storedKey\.indexOf\('pbb_onboarding_step_seen:'\)/);
});

test('activity insights onboarding is also restricted to new accounts', () => {
  const existingPlan = loadPlan({ createdAt: '2025-01-01T00:00:00Z', week: 2 });
  const newPlan = loadPlan({ createdAt: '2026-08-20T01:00:00Z', week: 2 });

  assert.equal(existingPlan.some(item => item.id === 'activity_insights_intro'), false);
  assert.equal(newPlan.some(item => item.id === 'activity_insights_intro'), true);
});

test('activity insights reviews the first week at the start of Week 2', () => {
  const weekOnePlan = loadPlan({ createdAt: '2026-08-20T01:00:00Z', week: 1 });
  const weekTwoPlan = loadPlan({ createdAt: '2026-08-20T01:00:00Z', week: 2 });
  const weekTwoIds = weekTwoPlan.map(item => item.id);
  const insight = weekTwoPlan.find(item => item.id === 'activity_insights_intro');

  assert.equal(weekOnePlan.some(item => item.id === 'activity_insights_intro'), false);
  assert.ok(insight);
  assert.equal(insight.title, 'Review your first week in Activity Insights');
  assert.match(insight.body, /before you begin Week 2/);
  assert.equal(insight.cta, 'View Insights');
  assert.ok(weekTwoIds.indexOf('balance_journey') < weekTwoIds.indexOf('activity_insights_intro'));
  assert.ok(weekTwoIds.indexOf('activity_insights_intro') < weekTwoIds.indexOf('quiz'));
  assert.match(source, /openInsightsTarget\(\)/);
});

test('water and sleep review are not Home actions even when selected as goals', () => {
  const plan = loadPlan({
    createdAt: '2025-01-01T00:00:00Z',
    goals: ['water_goal_days', 'sleep_7h_nights']
  });
  const ids = plan.map(item => item.id);

  assert.equal(ids.includes('hydration'), false);
  assert.equal(ids.includes('sleep'), false);
  assert.doesNotMatch(source, /title: 'Hit your water goal'/);
  assert.doesNotMatch(source, /title: 'Check your sleep trend'/);
});

test('weekly goals recur for returning members until a selection is saved', () => {
  const options = {
    createdAt: '2026-03-01T00:00:00Z',
    seen: ['weekly_goals_intro'],
    planningWeek: { start: '2026-12-21' },
    suggestions: true
  };
  const prompts = overrides => loadPlan({ ...options, ...overrides })
    .filter(item => item.id === 'weekly_goals_intro');
  assert.equal(prompts({}).length, 1);
  assert.equal(prompts({ goals: ['steps'] }).length, 0);
  assert.equal(prompts({ planningWeek: { start: '2026-12-28' } }).length, 1);
  assert.equal(prompts({ createdAt: '2026-11-01T00:00:00Z', seen: [] }).length, 1);
  assert.equal(prompts({ createdAt: '2026-11-01T00:00:00Z', seen: [], goals: ['steps'] }).length, 0);
});
