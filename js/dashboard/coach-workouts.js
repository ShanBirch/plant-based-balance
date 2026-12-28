(() => {
    'use strict';
    const coach = '00a6605e-8edb-4917-85ba-24a23f179059';
    const view = document.getElementById('coach-workouts');
    const entry = document.getElementById('coach-entry');
    const allowed = () => window.currentUser?.id === coach;
    let revision = 0, dirty = false, saving = false;
    const el = (tag, text, cls) => {
        const node = document.createElement(tag);
        if (text != null) node.textContent = text;
        if (cls) node.className = cls;
        return node;
    };
    function button(text, action, cls) {
        const b = el('button', text, cls);
        b.type = 'button';
        b.onclick = action;
        return b;
    }
    async function request(body) {
        const {data} = await window.supabaseClient.auth.getSession();
        if (!allowed() || data?.session?.user?.id !== coach) throw Error('Sign in as coach again.');
        const response = await fetch('/.netlify/functions/coach-workouts', {
            method:'POST', headers:{Authorization:'Bearer ' + data.session.access_token, 'Content-Type':'application/json'},
            body:JSON.stringify(body), signal:AbortSignal.timeout(25000)
        });
        const result = await response.json();
        if (!response.ok) throw Error(result.error || 'Please try again.');
        return result;
    }
    function canLeave() {
        return !saving && (!dirty || confirm('Discard the unsaved workout for this client?'));
    }
    function reset() {
        revision++;
        dirty = saving = false;
        view.close();
        view.replaceChildren();
    }
    function close() {
        if (!view.open || !canLeave()) return;
        window.syncAndroidHistoryAfterSwipe?.(view.id);
        reset();
    }
    window.closeCoachWorkouts = close;
    view.oncancel = e => { e.preventDefault(); close(); };
    function refresh() {
        entry.hidden = !allowed();
        if (entry.hidden && view.open) reset();
    }
    document.addEventListener('pbbInitComplete', refresh);
    window.addEventListener('focus', refresh);
    new MutationObserver(refresh).observe(document.getElementById('view-profile'), {attributes:true, attributeFilter:['style','class']});
    refresh();

    function screen(client) {
        revision++;
        dirty = false;
        const head = el('header');
        const identity = el('div');
        identity.append(el('small', client ? 'COACHING' : 'COACH TOOLS'), el('strong', client?.name || client?.email || 'My clients'));
        if (client?.name) identity.append(el('span', client.email));
        head.append(identity);
        if (client) head.append(button('Switch', choose));
        const exit = button('×', close);
        exit.setAttribute('aria-label','Close to Settings');
        head.append(exit);
        const main = el('div', null, 'cw-body');
        view.replaceChildren(head, main);
        if (!view.open) {
            view.showModal();
            window.pushNavigationState?.(view.id, close);
        }
        return main;
    }

    async function load(client, body, render) {
        if (!canLeave()) return;
        const main = screen(client), current = revision;
        main.append(el('p','Loading…'));
        try {
            const data = await request(body);
            if (current !== revision || !allowed()) return;
            main.replaceChildren();
            render(main, data);
        } catch (err) {
            if (current === revision) main.replaceChildren(el('p',err.message), button('Try again', () => load(client, body, render)));
        }
    }
    function choose() {
        load(null, {action:'list'}, (main, {clients}) => {
            const search = el('input');
            search.type = 'search';
            search.placeholder = 'Search by name or email';
            search.setAttribute('aria-label', search.placeholder);
            const results = el('div');
            clients.sort((a,b) => (a.name || a.email).localeCompare(b.name || b.email));
            search.oninput = () => {
                results.replaceChildren();
                for (const c of clients) {
                    if (!(c.name + ' ' + c.email).toLowerCase().includes(search.value.trim().toLowerCase())) continue;
                    const b = button(c.name || c.email, () => openClient(c), 'cw-client');
                    if (c.name) b.append(el('span',c.email));
                    results.append(b);
                }
                if (!results.children.length) results.append(el('p','No matching active clients.'));
            };
            main.append(search,results);
            search.oninput();
        });
    }
    document.getElementById('coach-choose').onclick = choose;

    function review(main, rows, saved = false) {
        const groups = new Map();
        for (const row of rows) {
            const key = row.template_data?.workout_session_id || row.workout_date + row.template_name;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(row);
        }
        for (const sets of [...groups.values()].slice(0,10)) {
            const details = el('details'), first = sets[0];
            details.open = saved;
            details.append(el('summary', first.workout_date + ' · ' + (first.template_name || 'Workout') + ' · ' + sets.length + (sets.length === 1 ? ' set' : ' sets')));
            sets.sort((a,b) => (a.template_data?.exercise_order ?? 0) - (b.template_data?.exercise_order ?? 0) || a.set_number - b.set_number);
            for (const s of sets) {
                const actual = [s.reps && s.reps + ' reps', s.weight_kg && s.weight_kg + ' kg', s.time_duration && s.time_duration + ' sec'];
                details.append(el('p',s.exercise_name + ' · ' + s.set_number + ' — ' + actual.filter(Boolean).join(' · ')));
                if (s.template_data?.session_note) details.append(el('p','Note · ' + s.template_data.session_note));
            }
            if (first.template_data?.coach_id === coach) details.append(el('small','Logged by Coach Shannon'));
            main.append(details);
        }
    }
    function openClient(client) {
        load(client, {action:'open', client:client.id}, (main, data) => {
            if (data.client.id !== client.id) throw Error('Client mismatch.');
            const {program,history,date} = data;
            main.append(el('small','CURRENT PROGRAM'), el('h2',program?.program_name || 'No active program'));
            for (const slot of program?.weekly_schedule || []) {
                const w = slot.workout;
                if (!w || date > w.availableUntil) continue;
                const row = el('div', null, 'cw-slot');
                const start = button(w.name, () => workout(data, slot, true), 'cw-start');
                start.disabled = !w.exercises.length || date < w.availableFrom;
                start.append(el('span', slot.day + ' · ' + (date < w.availableFrom ? 'From ' + w.availableFrom :
                    w.exercises.length ? 'Log workout →' : 'No prescribed sets')));
                row.append(start, button('Preview', () => workout(data, slot, false)));
                main.append(row);
            }
            main.append(el('h2','Recent history'));
            if (!history.length) main.append(el('p','No workouts recorded.'));
            review(main, history);
        });
    }
    function addSet(list, name) {
        const wrap = el('div', null, 'cw-set');
        const index = list.children.length + 1;
        // Use the app logger inputs without its personal autosave, timers or drop-set controls.
        const template = el('template');
        template.innerHTML = getSetRowHtml(name, index, false, null);
        wrap.append(el('strong',index));
        for (const key of ['reps','kg','time']) {
            const input = template.content.querySelector('.input-' + key);
            input.removeAttribute('style');
            input.inputMode = key === 'kg' ? 'decimal' : 'numeric';
            input.placeholder = key === 'time' ? 'Sec' : input.placeholder;
            input.setAttribute('aria-label', name + ' set ' + index + ' ' + input.placeholder);
            wrap.append(input);
        }
        list.append(wrap);
    }

    function workout(data, slot, edit) {
        const {client,program,history} = data;
        const w = slot.workout, main = screen(client);
        const week = getCustomProgramWorkoutWeekNumber(w, program, getDateBasedCustomProgramWeekNumber(program), history);
        const session = crypto.randomUUID();
        const programButton = button('View program', () => openClient(client));
        main.append(programButton, el('h2',w.name), el('small',(edit ? 'LOG ACTUAL SETS' : 'PREVIEW') + ' · WEEK ' + week));
        if (w.notes || w.description || w.note) main.append(el('p',w.notes || w.description || w.note));
        const completedToday = history.some(row => row.workout_date === data.date && row.template_name === w.name);
        if (completedToday) main.append(el('strong','Already logged today. Check recent history before saving another session.'));
        if (edit) main.append(el('p','Leave skipped sets blank. Enter reps or seconds for each completed set.'));
        const form = el('fieldset');
        form.oninput = () => { dirty = true; };
        main.append(form);
        const lists = w.exercises.map(ex => {
            const card = el('section');
            const plan = getExerciseWeeklyPlan(ex).find((p,i) => Number(p.week || i+1) === week);
            const count = Number(plan?.totalSets || plan?.sets || ex.sets) || 3;
            const kg = plan?.weightKg ?? ex.prescribedWeightKg ?? ex.weight_kg ?? ex.weight;
            const reps = plan?.targetReps || plan?.reps || ex.reps;
            const target = [plan?.target || (count + ' sets' + (reps ? ' × ' + reps : '')),
                kg != null && kg !== '' && String(kg).replace(/\s*kg$/i,'') + ' kg', plan?.detail];
            card.append(el('strong',ex.name), el('p',target.filter(Boolean).join(' · ')));
            if (ex.coachCue || ex.desc || ex.description) card.append(el('p',ex.coachCue || ex.desc || ex.description));
            form.append(card);
            if (!edit) return null;
            const labels = el('div', null, 'cw-set');
            for (const label of ['#','Reps','Kg','Sec']) labels.append(el('small', label));
            card.append(labels);
            const list = el('div');
            for (let i=0; i<Math.min(30,count); i++) addSet(list, ex.name);
            card.append(list,button('+ Add set', () => addSet(list, ex.name)));
            return list;
        });
        if (!edit) return;
        const note = el('textarea');
        note.placeholder = 'Session notes (optional)';
        note.maxLength = 1000;
        const error = el('p');
        error.setAttribute('role','alert');
        const finish = button('Finish & save for ' + (client.name || client.email), save, 'cw-primary');
        form.append(note);
        main.append(error, finish);

        async function save() {
            if (saving) return;
            const sets = [];
            for (const [index,list] of lists.entries()) {
                for (const row of list.children) {
                    const [reps,kg,seconds] = [...row.querySelectorAll('input')].map(i => i.value.trim().replace(',','.'));
                    if (!reps && !kg && !seconds) continue;
                    if ((!reps && !seconds) || [reps,seconds].some(v => v && !/^[1-9]\d*$/.test(v)) || (kg && !/^\d{1,4}(?:\.\d{1,3})?$/.test(kg))) {
                        error.textContent = 'Check ' + w.exercises[index].name + '. Enter whole reps or seconds and a numeric weight.';
                        row.querySelector('input').focus();
                        return;
                    }
                    sets.push({index,reps,kg,seconds});
                }
            }
            if (!sets.length) { error.textContent = 'Log at least one set first.'; return; }
            if (completedToday && !confirm('This workout is already in today’s history. Save another session?')) return;
            const current = revision;
            saving = finish.disabled = form.disabled = true;
            finish.textContent = 'Saving…';
            error.textContent = '';
            try {
                const {rows} = await request({action:'finish',client:client.id,key:slot.key,session,sets,note:note.value});
                if (current !== revision || !allowed()) return;
                saving = dirty = false;
                const result = screen(client);
                result.append(el('h2','Saved to client history'));
                review(result,rows,true);
                result.append(programButton);
            } catch (err) {
                if (current !== revision) return;
                saving = finish.disabled = form.disabled = false;
                finish.textContent = 'Retry save';
                error.textContent = err.message;
            }
        }
    }
})();
