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
    window.isAdminViewing = true;
    window.balanceClientFrame = true;
    window.WORKOUT_DB = {};
    window.getLocalDateString = (date = new Date()) => new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Brisbane'}).format(date);
    const byId = id => document.getElementById(id);
    const one = selector => document.querySelector(selector);
    const tabs = ['dashboard','meals','movement-tab','learning','cycle','friends'];
    let port, snapshot, active, current, waiting, noticeTimer;
    const send = msg => port.postMessage({...msg,client:snapshot.client.id});
    function status(text) {
        const box = byId('client-status');
        box.hidden = !text;
        box.textContent = text;
        clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => box.hidden = true,5000);
    }
    function shortcut(text, action) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'client-shortcut';
        b.textContent = text;
        b.onclick = action;
        return b;
    }
    function tabButton(tab) { return one('.bottom-nav [onclick*="\'' + tab + '\'"]'); }
    function open(tab) {
        if (!tabs.includes(tab) || current) return;
        active = tab;
        document.querySelectorAll('.bottom-nav button').forEach(b => b.classList.toggle('active',b === tabButton(tab)));
        hideAllAppViews();
        const page = byId(tab === 'movement-tab' ? tab : 'view-' + tab);
        page.classList.add('active');
        page.style.display = 'block';
        page.scrollTop = 0;
        window.scrollTo(0,0);
        one('.bottom-nav').style.display = 'flex';
        status('');
        if (tab === 'movement-tab') return movement().catch(report);
        if (tab === 'cycle') {
            if (!snapshot.program) {
                byId('calendar-period-heading').textContent = 'No active program';
                byId('calendar-view-toggle')?.remove();
                return;
            }
            switchCalendarView('weekly');
            renderWeeklyCalendar();
            byId('calendar-period-heading').textContent = snapshot.program.program_name;
            document.querySelectorAll('.calendar-day-row').forEach((row,i) => {
                const date = new Date();
                date.setDate(date.getDate() - (date.getDay()+6)%7 + i);
                const w = getReplacementForDay(i,date)?.replacement_workout || snapshot.program.weekly_schedule[getWorkoutSourceDayIndex(i)]?.workout;
                const cell = row.querySelector('.cal-context');
                if (!w?.exercises.length) { cell.onclick = null; return; }
                const preview = document.createElement('details');
                const title = document.createElement('summary');
                title.textContent = 'Preview';
                preview.append(title);
                for (const ex of w.exercises) {
                    const line = document.createElement('p');
                    line.textContent = [ex.name,ex.sets && ex.sets + ' sets',ex.reps,ex.coachCue].filter(Boolean).join(' · ');
                    preview.append(line);
                }
                row.after(preview);
            });
            return;
        }
        status('Loading…');
        send({type:'tab',tab});
    }
    function report(err) {
        console.error(err);
        status('Could not display this section. Reopen the tab to retry.');
    }

    async function movement() {
        const grid = byId('movement-grid-container');
        grid.replaceChildren();
        const plan = snapshot.program;
        if (plan) {
            await renderMovementView();
            const highlight = byId('today-workout-card');
            if (highlight && !getReplacementForDay((new Date().getDay()+6)%7)) {
                highlight.onclick = () => window._pbbTodayInlineWorkout ?
                    startInlineWorkout(window._pbbTodayInlineWorkout) : open('cycle');
            }
            grid.prepend(shortcut(plan.program_name + ' · View program ›', () => open('cycle')));
        } else {
            grid.append(shortcut('No active workout program', () => open('cycle')));
        }
        if (!byId('previous-workouts-card')) grid.append(shortcut('Previous workouts',openYourWorkouts));
    }

    function loadScript(file) {
        return new Promise((resolve,reject) => {
            const script = document.createElement('script');
            script.src = file;
            script.onload = resolve;
            script.onerror = reject;
            document.head.append(script);
        });
    }
    let courseScript, feedScript;
    async function showTab(tab,data) {
        if (tab !== active) return;
        status('');
        if (tab === 'dashboard') {
            const p = data.points;
            const goals = byId('weekly-goals-card');
            if (data.goals?.selected_goals?.length) {
                goals.replaceChildren();
                const title = document.createElement('strong');
                title.textContent = 'Weekly goals · ' + (data.goals.completed_count || 0) + ' of ' + data.goals.selected_goals.length;
                goals.append(title);
                for (const goal of data.goals.selected_goals) {
                    const line = document.createElement('p');
                    line.textContent = [goal.label,goal.target,goal.unit].filter(Boolean).join(' ');
                    goals.append(line);
                }
                goals.style.setProperty('display','block','important');
            }
            byId('home-welcome-title').textContent = snapshot.client.name || 'Home';
            byId('home-welcome-date').textContent = new Date().toLocaleDateString('en-AU',{dateStyle:'full'});
            byId('tamagotchi-streak').textContent = p.current_streak || 0;
            if (data.level) {
                byId('balance-level-number').textContent = data.level.level;
                byId('balance-level-rank').textContent = data.level.title;
                byId('balance-level-xp-fill').style.width = data.level.progress + '%';
            } else byId('balance-level-number').parentElement.parentElement.hidden = true;
            byId('balance-level-xp-text').textContent = (p.lifetime_points || 0) + ' XP';
            byId('daily-workout-trend-card').style.setProperty('display','block','important');
            byId('daily-workout-trend-text').textContent = (p.total_workouts_logged || 0) + ' workouts · ' + (p.total_meals_logged || 0) + ' meals logged';
            byId('daily-workout-trend-card').onclick = () => open('movement-tab');
            return;
        }
        if (tab === 'learning') {
            await (courseScript ||= loadScript('/lib/learning-inline.js?v=20261204-quiz-only'));
            await window._pbbLearningContentReady;
            window.supabaseClient.rpc = async name => {
                if (name !== 'get_learning_summary') throw Error('Read only');
                return {data:data.progress};
            };
            await initLearning();
            byId('learning-content').inert = true;
            return;
        }
        if (tab === 'friends') {
            await (feedScript ||= loadScript('/lib/stories.js?v=client2'));
            dbHelpers.stories = {getNetworkStories:async () => data.posts,getBulkReactions:async () => []};
            await loadPhotoFeed('friends-photo-feed','friends-feed-empty');
            return;
        }
        if (tab === 'meals') {
            const logs = data.logs || [];
            let text = byId('client-meal-totals');
            if (!text) {
                text = document.createElement('p');
                text.id = 'client-meal-totals';
                byId('meals-content-container').before(text);
            }
            text.textContent = 'Today · ' + logs.length + (logs.length === 1 ? ' meal · ' : ' meals · ') + Math.round(logs.reduce((n,r) => n + Number(r.calories),0)) + ' kcal';
            if (logs.length) {
                const details = document.createElement('details');
                const summary = document.createElement('summary');
                summary.textContent = 'Logged meals';
                details.append(summary);
                for (const log of logs) {
                    const line = document.createElement('p');
                    line.textContent = [log.meal_type,log.meal_description,Math.round(log.calories) + ' kcal'].filter(Boolean).join(' · ');
                    details.append(line);
                }
                text.append(details);
            }
            byId('today').style.display = 'none';
            byId('meal-plan-store').style.display = 'block';
            byId('meal-plan-store').classList.add('active');
            if (!data.plan) { text.append(' · No active meal plan'); return; }
            const numbers = [...new Set([...data.weeks,...data.meals].map(m => m.week_number))].sort((a,b) => a-b);
            _aiMealPlanCache = {...data.plan,weeks:numbers.map(week_number => ({
                week_number,...data.weeks.find(w => w.week_number === week_number),
                days:['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((day_name,day_of_week) => ({
                    day_name,day_of_week,meals:data.meals.filter(m => m.week_number === week_number && m.day_of_week === day_of_week)
                }))
            }))};
            showAiPlanLoaded(_aiMealPlanCache);
        }
    }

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
            byId('journal-detail-body').prepend(shortcut('Movement',() => open('movement-tab')));
        };
        window.closeYourWorkouts = () => open('movement-tab');
        window.closeWorkoutJournalDetail = window.closeYourWorkouts;
        byId('view-your-workouts').prepend(shortcut('Movement',window.closeYourWorkouts));
    }

    addEventListener('message',event => {
        if (port || event.source !== parent || event.data?.type !== 'balance-client' || !event.ports[0]) return;
        snapshot = event.data.data;
        port = event.ports[0];
        port.onmessage = ({data:msg}) => {
            if (msg.tab) {
                if (msg.error) return status(msg.error);
                return showTab(msg.tab,msg.data).catch(report);
            }
            waiting = false;
            byId('view-active-workout').inert = false;
            if (msg.error) status(msg.error);
        };
        window.currentUser = {id:snapshot.client.id,name:snapshot.client.name};
        window.adminViewUserId = snapshot.client.id;
        window.getUserProfile = async () => window.currentUser;
        window.supabaseClient = Object.create(null);
        window.dbHelpers = {
            customPrograms:{getActive:async () => snapshot.program},
            workouts:{getHistory:async () => snapshot.history,getCustomWorkouts:async () => []},
            quizResults:{getLatest:async () => null},checkins:{get:async () => null},
            personalBests:{getForExercises:async () => ({})}
        };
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
        window.loadAiMealPlanLoggedTypes = async () => [];
        window.showToast = status;
        window.switchAppTab = open;
        window.openCalendarActionModal = (index,name,date) => {
            const workout = getReplacementForDay(index,date)?.replacement_workout ||
                snapshot.program?.weekly_schedule[getWorkoutSourceDayIndex(index,date)]?.workout;
            if (workout?.exercises?.length) return openCalendarWorkout(index,date);
            status('No assigned sets on that day.');
        };
        window.attachCalendarDayDrag = () => {};
        installLogger();
        open('movement-tab');
    });
    // Only allow navigation, passive browsing and the active logger controls.
    document.addEventListener('click', e => {
        const target = e.target;
        if (target.closest('a,form') || !target.closest('.bottom-nav,#movement-grid-container,#daily-workout-trend-card,.client-shortcut,.cal-context,#view-active-workout,.balance-workout-history-item,#ai-plan-day-tabs,#ai-plan-week-tabs,#ai-plan-meals-list,#calendar-view-toggle,#monthly-calendar,#weekly-calendar details,#client-meal-totals details,#video-modal')) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    },true);
})();
