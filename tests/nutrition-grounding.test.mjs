import assert from 'node:assert/strict';
import { foods, metadata } from '../netlify/edge-functions/lib/afcd-release3.mjs';
import { groundNutritionData, referenceCandidates, scaleReference, manufacturerFoods, __test } from '../netlify/edge-functions/lib/nutrition-grounding.mjs';
import { normalizeNutritionData } from '../netlify/edge-functions/lib/nutrition-normalizer.mjs';

const options = { useReferenceCalories: true, availableCarbs: true };
const food = (name, weight, extra = {}) => ({ name, portion_weight_g: weight, calories: 999, protein_g: 1, carbs_g: 1, fat_g: 1, fiber_g: 1, ...extra });
const analyse = async (items, description = '', select = async () => ({ matches: [] })) => normalizeNutritionData(
  await groundNutritionData({ foodItems: items, confidence: 'high' }, { description }, select), options,
);
let assertions = 0;
function eq(actual, expected) { assert.deepEqual(actual, expected); assertions++; }

// Verify the imported schema, not only a self-consistent set of invented values.
eq(foods.length, 1588);
eq(new Set(foods.map(f => f.id)).size, 1588);
eq(foods.find(f => f.id === 'F007661').per100g, { energy_kj: 659, protein_g: 3.1, carbs_g: 34.7, fat_g: 0.2, fiber_g: 0.8 });
assert.match(metadata.licence, /datauserlicenceagreement/);
for (const f of foods) {
  for (const n of Object.values(f.per100g)) assert.ok(Number.isFinite(n) && n >= 0, f.id);
  assert.ok(f.per100g.protein_g + f.per100g.carbs_g + f.per100g.fat_g + f.per100g.fiber_g <= 105, f.id);
}

// Hard preparation gates act BEFORE model selection, even if the model would prefer a dry record.
for (const name of ['rice', 'white rice cooked', 'brown rice cooked', 'pasta cooked', 'quinoa cooked']) {
  const candidates = referenceCandidates({ name });
  assert.ok(candidates.length, name);
  assert.ok(candidates.every(c => !/uncooked|\bdry\b|\bflour\b|fried/i.test(c.name)), name);
}
eq(referenceCandidates({ name: 'sweetcorn canned' }).map(c => c.id), ['F003220']);
eq(referenceCandidates({ name: 'white rice dry' }).map(c => c.id), ['F007682']);
eq(referenceCandidates({ name: 'tofu firm' })[0].id, 'F009176');
eq(referenceCandidates({ name: 'unidentified mystery food' }), []);

// The real manufacturer panel: 526 kJ/100 g, 75 g × 3.2 = 240 g edible per 400 g tin.
// This deliberately disagrees with the model's 400 g / 500 kcal guess and 4/4/9.
for (const [description, grams] of [
  ['1 tin Edgell four bean mix', 240], ['full tin of Edgell four bean mix', 240],
  ['400g tin Edgell four bean mix', 240], ['1 400g tin Edgell four bean mix', 240],
  ['half a tin of Edgell four bean mix', 120], ['1/2 tin Edgell four bean mix', 120],
  ['two tins Edgell four bean mix', 480], ['Edgell four bean mix 100g', 100],
]) {
  const result = await analyse([food('4-bean mix (canned)', 400)], description);
  eq(result.foodItems[0].portion_weight_g, grams);
  eq(result.foodItems[0].calories, Math.round(526 / 4.184 * grams / 100 * 10) / 10);
  eq(result.foodItems[0].nutrition_source.kind, 'manufacturer');
  eq(result.totals.calories, Math.round(526 / 4.184 * grams / 100));
}
const beans = (await analyse([food('four bean mix', 400)], '1 tin Edgell four bean mix')).foodItems[0];
eq(beans.calories, 301.7);
eq(beans.carbs_g, 42);
eq(beans.protein_g, 16.8);
eq(beans.fiber_g, 17.3);
const staleNotes = await groundNutritionData({ foodItems: [food('four bean mix', 400)], notes: 'Assumed 400g edible beans.' }, { description: '1 tin Edgell four bean mix' });
assert.ok(!staleNotes.notes.includes('Assumed 400g edible'));
assert.match(staleNotes.notes, /240 g drained/);
const nas = await analyse([food('four bean mix', 400)], '1 tin Edgell four bean mix no added salt');
eq(nas.foodItems[0].calories, 318.4);
eq(nas.foodItems[0].nutrition_source.id, 'edgell-four-bean-nas-400');
for (const description of ['1 tin another brand four bean mix', '1 125g tin Edgell four bean mix', '1 tin Edgell four bean mix undrained']) {
  const result = await analyse([food('four bean mix', 400)], description);
  eq(result.foodItems[0].nutrition_source.kind, 'ai_estimate');
  eq(result.confidence, 'medium');
}
// Do not take the rice's grams as the bean weight or apply a bean panel to every item.
const mixed = await analyse([food('four bean mix', 400), food('white rice cooked', 200), food('cucumber raw', 80)], '1 tin Edgell four bean mix with 200g cooked rice and cucumber', async prompt => {
  assert.ok(!prompt.includes('energy_kj'), 'selector cannot reinterpret nutrient columns');
  return { matches: [{ index: 1, id: 'F007661', confidence: 'high' }, { index: 2, id: 'F003320', confidence: 'high' }] };
});
eq(mixed.foodItems.map(f => f.nutrition_source.kind), ['manufacturer', 'afcd', 'afcd']);
eq(mixed.foodItems[1].calories, 315);
eq(mixed.totals.calories, Math.round(mixed.foodItems.reduce((s, f) => s + f.calories, 0)));
eq(mixed.confidence, 'medium'); // density sourced, photo portion still estimated

// Forged IDs, missing matches, low confidence, duplicate indices and lookup outage fail closed.
for (const matches of [
  [{ index: 0, id: 'F007682', confidence: 'high' }], // raw rice ID not in cooked shortlist
  [{ index: 0, id: 'F007661', confidence: 'low' }],
  [{ index: '0', id: 'F007661', confidence: 'high' }],
  [{ index: 0, id: 'F007661', confidence: 'high' }, { index: 0, id: 'F007678', confidence: 'high' }],
  [],
]) {
  const result = await analyse([food('white rice cooked', 200, { nutrition_source: { kind: 'manufacturer' } })], '', async () => ({ matches }));
  eq(result.foodItems[0].nutrition_source.kind, 'ai_estimate');
}
const failure = await analyse([food('white rice cooked', 200)], '', async () => { throw Error('offline'); });
eq(failure.foodItems[0].nutrition_source.kind, 'ai_estimate');
eq(failure.confidence, 'medium');
for (const grams of [0, -1, Infinity, NaN, 10001]) {
  const result = await analyse([food('white rice cooked', grams)], '', async () => ({ matches: [{ index: 0, id: 'F007661', confidence: 'high' }] }));
  eq(result.foodItems[0].nutrition_source.kind, 'ai_estimate');
}
// A hallucinated quantity quote cannot override the actual typed description.
const quoted = await analyse([food('four bean mix', 100, { quantity_text: 'two tins Edgell four bean mix' })], 'half a tin Edgell four bean mix');
eq(quoted.foodItems[0].portion_weight_g, 120);
eq(scaleReference(manufacturerFoods[0], 240).calories, 301.7);
console.log(`nutrition grounding passed (${assertions} scenario assertions; ${foods.length} reference rows validated)`);
