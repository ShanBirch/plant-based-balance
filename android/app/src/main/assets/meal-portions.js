'use strict';
// All modes reduce to a multiplier of a single source column or photographed plate.
function measure(value) {
    const text = String(value || '').replace(',', '.');
    if (/\d\s*[x×]\s*\d/i.test(text)) return null;
    const matches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(kg|g|grams?|ml|millilit(?:re|er)s?|l|lit(?:re|er)s?)\b/gi)];
    if (matches.length !== 1) return null;
    const [, number, suffix] = matches[0];
    return { size: Number(number) * (/^(kg|l)/i.test(suffix) ? 1000 : 1),
        unit: /^(kg|g)/i.test(suffix) ? 'g' : 'ml' };
}

const positive = n => Number.isFinite(n) && n > 0 && n <= 100000 ? n : 0;
const round = n => Math.round(n * 10) / 10;

function readMeal(data) {
    const barcode = !!data.barcode;
    const panel = data.panel === true;
    const plate = !barcode && !panel;
    let name = String(data.name || '').trim();
    let base, unit, serving, pack, count, basis, items, portion;
    if (plate) {
        items = data.foodItems;
        if (!items?.length || !positive(data.totals?.calories)) throw Error('No clear meal');
        name = items.map(item => item.name).join(', ');
        base = data.totals;
        if (items.every(item => positive(item.portion_weight_g))) {
            basis = items.reduce((sum, i) => sum + i.portion_weight_g, 0);
            unit = 'g';
        }
    } else if (panel) {
        if (data.unreadable || !['100','serving'].includes(String(data.basis))) throw Error('Unreadable');
        const calories = positive(data.kcal) || positive(data.kj) / 4.184;
        if (!calories || (positive(data.kcal) && positive(data.kj) &&
            Math.abs(data.kj / 4.184 - calories) > Math.max(3, calories * .08))) throw Error('Check energy');
        base = {calories};
        for (const k of ['protein_g','carbs_g','fat_g','fiber_g','sodium_mg']) {
            if (Number.isFinite(data[k]) && data[k] >= 0) base[k] = data[k];
        }
        unit = ['g','ml'].includes(data.unit) ? data.unit : null;
        serving = positive(data.serving);
        count = positive(data.servingsPerPack);
        pack = positive(data.pack) || count * serving;
        if (!serving && pack && count) serving = pack / count;
        portion = data.basis === 'serving';
        basis = portion ? serving : 100;
        if (!unit && !portion) throw Error('Missing units');
        name ||= 'Packaged food';
    } else {
        name = [name, data.brand].filter(Boolean).join(' · ');
        const size = measure(data.servingSize);
        const packet = measure(data.quantity);
        unit = size?.unit || packet?.unit || 'g';
        serving = size?.size || 0;
        pack = packet?.unit === unit ? packet.size : 0;
        portion = (data.hasServingCalories ?? (data.isPerServing && !data.servingWeightG))
            && positive(data.perServing?.calories) && (serving || !positive(data.per100g?.calories));
        base = portion ? data.perServing : data.per100g;
        basis = portion ? serving : 100;
        if (!positive(base?.calories)) throw Error('No usable energy');
    }
    const modes = {};
    if (plate) modes.plate = {label:'% of plate', factor:.01, initial:100};
    if (portion || serving) modes.servings = {label:'Servings', factor:portion ? 1 : serving / basis, initial:1};
    if (basis && unit) modes[unit] = {label:unit === 'g' ? 'Grams' : 'Millilitres', factor:1/basis, initial:plate ? basis : serving || ''};
    if (pack && basis || count && portion) modes.pack = {label:'% of pack', factor:(basis && pack ? pack / basis : count)/100, initial:100};
    const key = barcode ? 'code:'+data.barcode : plate ? 'plate:'+name.toLowerCase().slice(0,160)
        : 'label:'+unit+':'+basis+':'+JSON.stringify(base);
    return {key,name,plate,panel,barcode,base,basis,unit,pack,serving,portion,modes,items,data};
}

function calculateMeal(m, mode, amount, title) {
    if (!positive(amount) || !m.modes[mode]) return null;
    const scale = amount * m.modes[mode].factor;
    if (!positive(scale) || !positive(m.base.calories * scale)) return null;
    const portion = amount + ({plate:'% of plate',pack:'% of pack',servings:' serving'+(amount===1?'':'s'),
        g:' g',ml:' ml'})[mode];
    const weight = m.basis && m.unit ? round(m.basis * scale) : null;
    const detail = portion + (weight && mode !== m.unit ? ' · '+ weight +' '+m.unit : '');
    function scaled(source) {
        const out = {};
        for (const [k,v] of Object.entries(source)) {
            if (Number.isFinite(v) && (k === 'calories' || /_(g|mg|mcg)$/.test(k))) {
                out[k] = k === 'calories' ? Math.round(v * scale) : round(v * scale);
            }
        }
        return out;
    }
    const totals = scaled(m.base);
    const foodItems = m.plate ? m.items.map(i => ({name:i.name,...scaled(i),
        portion:i.portion_weight_g ? round(i.portion_weight_g * scale)+' g' : amount+'% of '+i.portion}))
        : [{name:title,portion:detail,...totals,...(weight && m.unit === 'g' ? {portion_weight_g:weight} : {})}];
    const source = m.plate ? 'Photo estimate' : m.panel ? 'Label reading' : 'Barcode database';
    const analysis = {foodItems, totals, confidence:m.plate ? m.data.confidence || 'low' : 'medium',
        ...(m.plate && m.data.micronutrients ? {micronutrients:scaled(m.data.micronutrients)} : {}),
        ...(m.plate && scale === 1 ? {meal_insight:m.data.meal_insight} : {}),
        inputMethod:m.barcode ? 'barcode' : 'photo', notes:source+' · '+detail,
        ...(m.barcode ? {barcode:m.data.barcode} : {})};
    return {analysis,title,detail};
}

if (typeof module !== 'undefined') module.exports = {measure, readMeal, calculateMeal};
