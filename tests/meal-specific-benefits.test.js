const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const studio = fs.readFileSync('js/dashboard/pbb-private-share-studio.js', 'utf8');
const source = studio.slice(studio.indexOf('  function mealNutritionLesson('), studio.indexOf('  function renderMealCompletePage('));
const lesson = vm.runInNewContext(source + '\nmealNutritionLesson');

test('uses the analysis for arbitrary foods without substituting generic advice', () => {
  const insight = 'Buckwheat provides carbohydrate to fuel your activity.';
  assert.equal(lesson({ meal_insight: insight, calories: 200 }, 'Buckwheat'), insight);
});

test('kombucha fallback describes this drink without promising gut benefits', () => {
  const text = lesson({ calories: 20, protein_g: 0 }, 'Kombucha (pineapple lime)');
  assert.match(text, /20 calories/);
  assert.match(text, /fermented tea/);
  assert.match(text, /do not guarantee/);
  assert.doesNotMatch(text, /muscle|fibre|carbohydrate/);
  assert.doesNotMatch(lesson({ calories: 120 }, 'Kombucha'), /light drink/);
});

test('fallback checks every ingredient and uses the actual serving', () => {
  assert.match(lesson({ calories: 200, food_items: [{ name: 'almonds' }] }, 'Snack'), /unsaturated fats/);
  assert.match(lesson({ calories: 100, fiber_g: 4 }, 'Bran snack'), /4 g of fibre/);
  assert.match(lesson({ calories: 120 }, 'Unknown snack'), /Unknown snack provides about 120 calories/);
  assert.doesNotMatch(lesson({}, 'Unknown'), /muscle repair|Think about/);
});

test('analysis survives text, voice, photo and native save paths into completion', () => {
  const tracker = fs.readFileSync('js/dashboard/dashboard-script-11-calorie_tracker_functions.js', 'utf8');
  assert.equal((tracker.match(/meal_insight: nutritionData.meal_insight/g) || []).length, 4);
  assert.match(tracker, /meal_insight: data.pendingRecentMeal \? null : nutritionData.meal_insight/);
  assert.match(tracker, /meal.meal_insight = mealData.meal_insight/);
  assert.match(tracker, /privateMeal.meal_insight = data.meal_insight/);
});
