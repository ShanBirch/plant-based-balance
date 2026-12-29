'use strict';
const el = id => document.getElementById(id);
let meal, memory, result, busy = false, builder = false;
el('back').onclick = () => CameraHost.back();

function failed(save = false) {
    busy = false;
    el('title').textContent = save ? 'Couldn’t save this meal' : 'Couldn’t read the photo';
    el('notice').textContent = save ? 'Reopen the camera to check your account.' : 'Check your connection or take a clearer photo.';
    el('review').hidden = true;
    el('retry').hidden = save;
}
function refine() {
    if (busy) return;
    busy = true;
    el('review').hidden = el('retry').hidden = true;
    el('title').textContent = 'Checking your photo…';
    el('notice').textContent = 'Nothing has been logged yet.';
    CameraHost.refine(el('context').value.trim());
}
el('retry').onclick = refine;
el('refine').onclick = refine;

function showMeal(raw, saved, forBuilder) {
    busy = false;
    builder = forBuilder;
    el('retry').hidden = true;
    const data = JSON.parse(raw);
    try {
        memory = JSON.parse(saved);
        meal = readMeal(data);
    } catch {
        el('review').hidden = true;
        el('title').textContent = 'Let’s get a clearer reading';
        el('notice').textContent = 'Fill the frame with the nutrition panel or meal. Nothing was logged.';
        return;
    }
    const m = meal, old = memory[m.key];
    el('source').textContent = m.barcode ? 'Barcode · Open Food Facts' : m.panel ? 'Label · check the numbers' :
        'Photo estimate · '+(['high','medium','low'].includes(data.confidence) ? data.confidence : 'low')+' confidence';
    el('title').textContent = m.name;
    el('notice').textContent = m.plate ? m.items.map(i => i.name+' · '+i.portion).join(' / ') :
        'Compare with the packet before logging.';
    el('rename').hidden = !m.panel;
    el('product').value = m.name === 'Packaged food' && old?.title ? old.title : m.name;
    el('correction').hidden = !m.plate;
    el('question').textContent = data.confidence === 'high' ? 'Anything to change?' : 'Can you confirm the amounts or any hidden oils?';
    const size = n => round(n)+' '+m.unit;
    el('basis').textContent = [
        round(m.base.calories)+' kcal '+(m.plate ? 'pictured' : m.portion ? 'per serving' : 'per '+size(100)),
        m.serving && m.unit && 'Serving '+size(m.serving),
        m.pack && m.unit && 'Pack '+size(m.pack)
    ].filter(Boolean).join(' · ');
    el('edit').hidden = !m.panel;
    el('fields').replaceChildren();
    if (m.panel) {
        for (const key of ['calories','protein_g','carbs_g','fat_g','fiber_g']) {
            const label = document.createElement('label');
            label.textContent = key.replace('_g',' (g)')+' per '+(m.portion ? 'serving' : size(100));
            const input = document.createElement('input');
            input.type = 'number';
            input.inputMode = 'decimal';
            input.step = 'any';
            input.min = 0;
            input.value = m.base[key] == null ? '' : round(m.base[key]);
            input.oninput = () => {
                if (input.valueAsNumber >= 0) m.base[key] = input.valueAsNumber;
                else delete m.base[key];
                el('basis').textContent = (m.base.calories || '—')+' kcal per '+(m.portion ? 'serving' : size(100));
                update();
            };
            label.append(input);
            el('fields').append(label);
        }
    }
    el('mode').replaceChildren(...Object.entries(m.modes).map(([key,v]) => new Option(v.label,key)));
    el('amount').value = m.modes[el('mode').value].initial;
    el('usual').hidden = !old || !m.modes[old.mode];
    if (!el('usual').hidden) {
        el('usual').textContent = 'Use last portion · '+old.detail;
        el('usual').onclick = () => {
            el('mode').value = old.mode;
            el('amount').value = old.amount;
            update();
        };
    }
    el('review').hidden = false;
    el('save').textContent = builder ? 'Add to meal' : 'Log meal';
    update();
    window.scrollTo(0,0);
}

function update() {
    const title = meal.panel ? el('product').value.trim() || meal.name : meal.name;
    result = calculateMeal(meal, el('mode').value, el('amount').valueAsNumber, title);
    const t = result?.analysis.totals;
    el('energy').textContent = t ? t.calories+' kcal' : 'Enter your portion';
    el('macros').textContent = t ? ['protein_g','carbs_g','fat_g'].map(k =>
        (t[k] == null ? '—' : t[k]+' g')+' '+k.split('_')[0]).join(' · ') : '';
    el('detail').textContent = result?.detail || '';
    el('save').disabled = !result || busy;
}
el('mode').onchange = () => {
    el('amount').value = meal.modes[el('mode').value].initial;
    update();
};
el('amount').oninput = el('product').oninput = update;
el('save').onclick = () => {
    if (busy || !result) return;
    busy = true;
    el('save').disabled = true;
    delete memory[meal.key];
    memory[meal.key] = {mode:el('mode').value,amount:el('amount').valueAsNumber,detail:result.detail,title:result.title};
    result.memory = Object.fromEntries(Object.entries(memory).slice(-100));
    CameraHost.save(JSON.stringify(result));
};
