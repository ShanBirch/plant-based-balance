import { parseModelJsonObject } from './model-json.mjs';
import { callOpenAIGeminiCompat, shouldUseOpenAIPrimary } from './openai-responses.mjs';

export async function selectNutritionReferences(prompt) {
  const payload = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0, maxOutputTokens: 2048, responseMimeType: 'application/json' },
  };
  const openAI = Deno.env.get('OPENAI_API_KEY');
  const gemini = Deno.env.get('GEMINI_API_KEY');
  if (openAI && (shouldUseOpenAIPrimary() || !gemini)) {
    const { data } = await callOpenAIGeminiCompat(payload, { profile: 'nutrition', label: 'nutrition-reference-match', signal: AbortSignal.timeout(12000) });
    const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('');
    return parseModelJsonObject(text, 'food reference IDs');
  }
  if (!gemini) throw new Error('No reference selector configured');
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${gemini}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('Reference selector unavailable');
  const data = await response.json();
  return parseModelJsonObject(data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join(''), 'food reference IDs');
}

export const NUTRITION_PORTION_INSTRUCTIONS = `
PORTION AND FOOD IDENTIFICATION RULES:
- Break the meal into separate ingredients wherever identifiable (rice, beans, corn, tomato, cucumber), not a guessed recipe plus its ingredients. Never count food twice.
- Use the existing typed description to identify brands and quantities. Do not ask follow-up questions or require weighing.
- For a plated ready-to-eat meal, rice/pasta/grains are COOKED unless the description explicitly specifies dry or uncooked weight. Estimate the edible amount actually shown; account for depth and occlusion without choosing the largest plausible portion.
- For canned beans or corn, distinguish drained edible weight from package gross weight. A 400 g tin is not 400 g drained beans. Do not invent a drained yield; the server can apply a verified manufacturer serving count when available.
- Do not invent a brand from appearance. Only provide brand when named in the description or readable on packaging.
- Preserve visible preparation details in reference_query, including peeled/unpeeled, skin on/off, and lean meat versus meat with skin/fat. Do not guess a specific cultivar when unknown.
- Do not add invisible oil, sauces or dressing automatically; include only when mentioned or evidenced.
- For EACH foodItem also return reference_query (short generic food identity, e.g. 'white rice cooked', 'cucumber raw'), preparation ('cooked', 'raw', 'canned', 'dry' or 'unknown'), brand (or empty string), and quantity_text (the EXACT relevant words copied from the user description, or empty string). Keep portion_weight_g as your best estimate; server calculations will replace nutrients with verified references when matched.
- Published label/reference calories can differ from 4/4/9 because fibre and other energy factors differ. Do not force label energy to equal 4/4/9. For unsourced estimates use a consistent Australian available-carbohydrate basis (carbs_g excludes fibre), and account for fibre separately.
`;
