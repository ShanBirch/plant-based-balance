// Loaded only inside the opaque, storage-free client frame. All requests go
// through its private channel. No Supabase key or signed-in session enters here.
(() => {
    'use strict';
    if (window === parent || location.href !== 'about:srcdoc') return;
    for (const name of ['localStorage','sessionStorage']) {
        const values = new Map();
        Object.defineProperty(window,name,{value:{
            getItem:key => values.get(key) ?? null,
            setItem:(key,value) => values.set(key,String(value)),
            removeItem:key => values.delete(key),clear:() => values.clear()
        }});
    }
    // No worker, offline cache or device integrations in the preview realm.
    delete Navigator.prototype.serviceWorker;
    localStorage.setItem('pwa_banner_dismissed_v2','true');
    const {search,theme} = document.currentScript.dataset;
    let resolveReady;
    const ready = new Promise(resolve => { resolveReady = resolve; });
    window.balanceClientFrame = Object.freeze({search,ready});
    localStorage.setItem('userThemePreference',theme);
    const byId = id => document.getElementById(id);
    let port, snapshot, current, waiting;
    const send = msg => port.postMessage({...msg,client:snapshot.client.id});
    const status = text => window.showToast(text);
    const report = err => { console.error(err); status('Could not open workout. Try again.'); };

    // Read-only transport for the standard dashboard helpers. Never forward
    // table names, filters or RPCs to the host. It owns the only write path.
    const denied = {data:null,error:{message:'Read only in client view'}};
    const tables = new Map();
    function from(table) {
        let rows = tables.get(table) || [], single = false, write = false;
        const query = {
            select() { return this; },
            eq(key,value) {
                rows = rows.filter(row => !(key in row) || row[key] === value);
                return this;
            },
            single() { single = true; return this; },
            then(resolve,reject) {
                const data = single ? rows[0] || null : rows;
                return Promise.resolve(write ? denied : {data:structuredClone(data),error:null,count:rows.length}).then(resolve,reject);
            }
        };
        query.maybeSingle = query.single;
        for (const op of ['insert','update','upsert','delete']) query[op] = () => { write = true; return query; };
        for (const op of ['limit','order','range','in','not','neq','gt','gte','lt','lte','is','or','ilike','contains','filter','match','abortSignal'])
            query[op] = () => query;
        return query;
    }
    window.fetch = async input => {
        const url = new URL(input.url || input,document.baseURI);
        if (url.pathname === '/.netlify/functions/learn-action-review' &&
            url.searchParams.get('course_preview') === '1' && url.searchParams.get('client_id') === snapshot?.client.id)
            return Response.json({journey:snapshot.journey || null});
        return Response.json({error:'View only'},{status:403});
    };
    window.supabase = {createClient:() => ({
        from,
        auth:{
            async getUser() { await ready; return {data:{user:snapshot.viewer}}; },
            async getSession() { await ready; return {data:{session:{user:snapshot.viewer}}}; },
            onAuthStateChange:() => ({data:{subscription:{unsubscribe(){}}}})
        },
        async rpc(name) {
            await ready;
            if (name === 'my_balance_courses_locked') return {data:true};
            if (name === 'get_learning_summary') return {data:snapshot.progress};
            if (name === 'get_network_active_stories') return {data:snapshot.posts};
            return denied;
        },
        channel:() => ({on(){return this;},subscribe(){return this;},unsubscribe(){}}),
        removeChannel(){}
    })};

    function installLogger() {
        const start = window.startInlineWorkout;
        window.startInlineWorkout = async w => {
            if (current) return;
            const slot = snapshot.program?.weekly_schedule.find(s => s.key && s.key === w?.clientSlot) ||
                snapshot.program?.replacements?.find(s => s.key && s.key === w?.clientSlot);
            if (!slot || !isCoachSessionAvailable(w)) return status('This session is not available today.');
            current = slot;
            try {
                await start(w);
                const cards = document.querySelectorAll('#workout-exercises-list .exercise-logger-card');
                if (!cards.length) throw Error('Missing logger');
                cards.forEach((card,index) => card.dataset.assignedIndex = index);
                byId('view-active-workout').scrollTop = 0;
                send({type:'active'});
            } catch (err) {
                clearInterval(window.workoutTimer);
                current = null;
                report(err);
            }
        };
        window.quitWorkout = () => send({type:'cancel'});
        window.finishWorkout = () => {
            if (waiting || !current) return;
            const sets = [];
            for (const card of document.querySelectorAll('#workout-exercises-list .exercise-logger-card')) {
                const index = Number(card.dataset.assignedIndex);
                const exerciseNote = card.querySelector('.exercise-note-input')?.value.trim() || '';
                for (const wrapper of card.querySelectorAll('.set-wrapper')) {
                    // Unchanged targets are not evidence a set was performed.
                    if (!wrapper.dataset.entered && !wrapper.classList.contains('workout-focus-set-complete')) continue;
                    const value = selector => wrapper.querySelector(selector)?.value.trim().replace(',','.') || '';
                    const timed = card.classList.contains('workout-rest-timed');
                    const reps = timed ? '' : value('.input-reps'), kg = value('.input-kg'), seconds = timed ? value('.input-time') : '';
                    const drops = [];
                    if (wrapper.querySelector('.drop-set-toggle.active')) {
                        for (const row of wrapper.querySelectorAll('.drop-set-row')) {
                            const d = {reps:row.querySelector('.drop-reps').value.trim(),kg:row.querySelector('.drop-kg').value.trim()};
                            if (d.reps || d.kg) drops.push(d);
                        }
                    }
                    if (!reps && !kg && !seconds && !drops.length) continue;
                    if (!reps && !seconds) return status('Enter reps or time for ' + card.dataset.exerciseName);
                    sets.push({index,reps,kg,seconds,exerciseNote,drops});
                }
            }
            if (!sets.length) return status('Edit a set or tap its rest button to confirm the target before saving.');
            waiting = true;
            byId('view-active-workout').inert = true;
            send({type:'finish',key:current.key,sets});
        };
        document.addEventListener('input',e => {
            const row = e.target.closest('.set-wrapper');
            if (row) row.dataset.entered = '1';
        },true);
        window.loadAllCompletedWorkoutHistory = async () => snapshot.history;
        window.openPreviousWorkout = index => {
            const session = buildWorkoutHistorySessions(snapshot.history)[index];
            renderWorkoutJournalDetail(session);
            for (const row of session.sets) {
                const note = row.template_data?.exercise_note;
                if (!note && !row.template_data?.session_note) continue;
                const line = document.createElement('p');
                line.textContent = note ? row.exercise_name + ' · ' + note : row.template_data.session_note;
                byId('journal-detail-body').append(line);
            }
        };
    }

    addEventListener('message',event => {
        if (port || event.source !== parent || event.data?.type !== 'balance-client' || !event.ports[0]) return;
        snapshot = event.data.data;
        if (snapshot.client.id !== new URLSearchParams(search).get('view_as')) return;
        port = event.ports[0];
        port.onmessage = ({data:msg}) => {
            waiting = false;
            byId('view-active-workout').inert = false;
            if (msg.error) status(msg.error);
        };
        const {client,program,history,goals,points,plan,logs,weeks,meals,progress} = snapshot;
        for (const [table,rows] of Object.entries({
            users:[client],custom_workout_programs:[program],workouts:history,weekly_goals:[goals],
            user_points:[points],ai_generated_meal_plans:[plan],daily_nutrition:snapshot.nutrition,meal_logs:logs,ai_meal_plan_weeks:weeks,
            ai_generated_meals:meals,user_learning_progress:[progress],workout_replacements:program?.replacements
        })) tables.set(table,(rows || []).filter(Boolean));
        dbHelpers.customPrograms.getActive = async () => program;
        dbHelpers.workouts.getHistory = async () => history;
        dbHelpers.stories.getNetworkStories = async () => snapshot.posts;
        dbHelpers.stories.getBulkReactions = async () => [];
        for (const slot of snapshot.program?.weekly_schedule || []) {
            if (!slot.workout) continue;
            slot.workout.clientSlot = slot.key;
            if (slot.workout.exercises.length) slot.workout.type = 'inline';
        }
        window._completionGateHistoryRequested = true;
        window.activeCustomProgramCache = snapshot.program;
        const swaps = snapshot.program?.replacements || [];
        for (const r of swaps) if (r.key) r.replacement_workout.clientSlot = r.key;
        window.getReplacementForDay = (day, when = new Date()) => {
            const date = typeof when === 'string' ? when : getLocalDateString(when);
            return swaps.find(r => r.day_of_week === day && r.start_date <= date && date <= r.end_date);
        };
        if (snapshot.program?.order?.base) cacheWorkoutDayOrder(snapshot.program.order.base);
        if (snapshot.program?.order?.weeks) cacheWeeklyWorkoutDayOrders(snapshot.program.order.weeks);
        window.workoutHistoryCache = normalizeHistoryCache(snapshot.history);
        window.preloadWorkoutHistoryForExercises = async () => {};
        window.preloadExerciseNotes = async () => {};
        window.exerciseNotesCache = {};
        window.setExerciseSwitchContext = () => {};
        window.saveExerciseNote = () => {};
        window.maybeBuildWeeklyPlanAtWeekEnd = () => {};
        window.checkAllBadges = async () => {};
        window.attachCalendarDayDrag = () => {};
        installLogger();
        resolveReady();
    });
    window.addEventListener('pbbInitComplete', () => {
        if (!snapshot || !window.isAdminViewing || window.currentUser?.id !== snapshot.client.id) return;
        send({type:'ready'});
        switchAppTab('movement-tab',document.querySelector('.bottom-nav [onclick*="movement-tab"]'));
    },{once:true});

    // Keep normal browsing, drilldowns, scrolling and swipe handlers intact.
    document.addEventListener('click',e => {
        const control = e.target.closest('[onclick],button,a,input,textarea');
        if (!control) return;
        const action = (control.getAttribute('onclick') || '') + ' ' + control.id;
        if (control.matches('.course-path-card-open') && window.BalanceCourseAccess?.locked()) {
            e.preventDefault();
            e.stopImmediatePropagation();
            return status('Course catalogue only in account preview.');
        }
        if (control.closest('a,form,.profile-icon,.header-msg-icon') ||
            /message|chat|payment|checkout|subscription|logout|profile|purchase|postStory|reaction|comment|upload|share|saveMeal|logMeal|completeLesson|submitQuiz|startActiveWorkout|startLibraryWorkout|editProgram|deleteExercise|addExercise|swapExercise|openLogActivity/i.test(action)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            status('View only. You can log assigned workouts.');
        }
    },true);
})();
