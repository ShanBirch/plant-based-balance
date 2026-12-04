(function (root) {
    'use strict';

    // Each group contains alternatives for the same movement. Put common, low-equipment options first.
    const groups = [
        [/\b(?:chest press|bench press|floor press|push[ -]?ups?)\b/i,
            [['Push Up', 'No equipment'], ['Dumbbell Floor Press', 'Dumbbells'], ['Resistance Band Chest Press', 'Resistance band'], ['Dumbbell Bench Press', 'Dumbbells + bench']]],
        [/\b(?:leg press|squats?)\b/i,
            [['Air Squat', 'No equipment'], ['Dumbbell Goblet Squat', 'Dumbbell'], ['Resistance Band Squat', 'Resistance band'], ['Dumbbell Heel Elevated Goblet Squat', 'Dumbbell + heel wedge']]],
        [/\b(?:split squat|lunges?)\b/i,
            [['Reverse Lunge', 'No equipment'], ['Dumbbell Walking Lunge', 'Dumbbells'], ['Kettlebell Walking Lunges', 'Kettlebell']]],
        [/\b(?:hip thrust|glute bridge)\b/i,
            [['Glute Bridge', 'No equipment'], ['Dumbbell Hip Thrust', 'Dumbbell + bench'], ['SuperBand Kneeling Hip Thrust', 'Resistance band + anchor']]],
        [/\b(?:shoulder press|overhead press|military press)\b/i,
            [['Dumbbell Standing Shoulder Press', 'Dumbbells'], ['Band Shoulder Press', 'Resistance band'], ['Dumbbell Single Arm Shoulder Press', 'Dumbbell'], ['Kettlebell Single Arm Shoulder Press', 'Kettlebell']]],
        [/\b(?:rows?)\b/i,
            [['Dumbbell Bent Over Row', 'Dumbbells'], ['Band Bent Over Row', 'Resistance band'], ['Dumbbell Single Arm Bent Over Row', 'Dumbbell']]],
        [/\b(?:romanian deadlift|rdl|stiff leg deadlift)\b/i,
            [['Dumbbell Romanian Deadlift', 'Dumbbells'], ['Barbell Romanian Deadlift', 'Barbell'], ['Dumbbell Single Leg Romanian Deadlift', 'Dumbbell']]],
        [/\b(?:lat pull[ -]?down|pull[ -]?ups?|chin[ -]?ups?)\b/i,
            [['Pull Up', 'Pull-up bar'], ['Machine Assisted Wide Grip Pull Up', 'Assisted pull-up machine'], ['Wide Grip Lat Pulldown', 'Cable machine'], ['Narrow Grip Lat Pulldown', 'Cable machine']]],
        [/\b(?:biceps?|preacher|hammer) curls?\b/i,
            [['Dumbbell Bicep Curl', 'Dumbbells'], ['Dumbbell Hammer Curl', 'Dumbbells'], ['Barbell Bicep Curl', 'Barbell']]]
    ];
    const videoPattern = /^(?:\/assets\/exercise-videos\/compat\/|https:\/\/f005\.backblazeb2\.com\/file\/plantbasedbalancestories\/balance-social\/app-exercise-videos\/phone-v1\/)[^?#]+\.mp4$/i;

    function movementGroup(name) {
        const lower = name.toLowerCase();
        if (/\b(?:jump|hold|plank|stretch|fly|upright)\b|\b(?:to|into)\b/.test(lower)) return null;
        // Check split squats before the wider squat group.
        if (/\bsplit squats?\b/.test(lower)) return groups[2];
        return groups.find(([match]) => match.test(lower));
    }

    function switchChoices(name, catalog, occupied, query = '') {
        const currentUrl = catalog[name];
        const hasDemo = candidate => Object.hasOwn(catalog, candidate) && videoPattern.test(catalog[candidate])
            && catalog[candidate] !== currentUrl && !occupied.has(candidate.toLowerCase());
        const group = movementGroup(name);
        if (!query) {
            return (group?.[1] || []).filter(([candidate]) => hasDemo(candidate))
                .map(([candidate, equipment]) => ({ name: candidate, equipment, keepTarget: true }));
        }
        const terms = query.toLowerCase().split(/\s+/);
        const score = candidate => typeof root?.scoreExerciseMatch === 'function'
            ? root.scoreExerciseMatch(candidate, terms, query)
            : (candidate.toLowerCase().startsWith(query.toLowerCase()) ? 1 : 0);
        return Object.keys(catalog).filter(candidate => hasDemo(candidate) && candidate !== 'Rest'
            && terms.every(term => typeof root?.addExerciseSearchTermMatches === 'function'
                ? root.addExerciseSearchTermMatches(candidate.toLowerCase(), term, terms)
                : candidate.toLowerCase().includes(term)))
            .sort((a, b) => score(b) - score(a) || a.localeCompare(b))
            .slice(0, 24)
            .map(candidate => ({ name: candidate, keepTarget: !!group && movementGroup(candidate) === group }));
    }

    function programRowKey(programKey, original) {
        return 'program-switch-v1/' + encodeURIComponent(programKey) + '/' + encodeURIComponent(original);
    }

    async function loadProgramChoices(client, userId, programKey, names) {
        const keys = [...new Set(names.map(name => programRowKey(programKey, name)))];
        if (!keys.length) return new Map();
        const { data, error } = await client.from('workout_customizations')
            .select('workout_key,added_exercises').eq('user_id', userId).in('workout_key', keys);
        if (error) throw error;
        const rows = new Map((data || []).map(row => [row.workout_key, row.added_exercises?.[0]?.name]));
        return new Map(names.map(name => [name, rows.get(programRowKey(programKey, name))]));
    }

    async function saveProgramChoice(client, userId, programKey, original, name) {
        const key = programRowKey(programKey, original);
        const { data, error } = await client.from('workout_customizations').upsert({
            user_id: userId,
            workout_key: key,
            added_exercises: [{ name }],
            removed_exercises: []
        }, { onConflict: 'user_id,workout_key' }).select('workout_key,added_exercises').single();
        if (error) throw error;
        if (data?.workout_key !== key || data.added_exercises?.[0]?.name !== name) {
            throw new Error('Program exercise switch did not round-trip');
        }
    }

    function isVideoBacked(catalog, name) {
        return Object.hasOwn(catalog, name) && videoPattern.test(catalog[name]);
    }

    function sameMovement(original, replacement) {
        const group = movementGroup(original);
        return !!group && group === movementGroup(replacement);
    }

    const program = { loadProgramChoices, saveProgramChoice, isVideoBacked, sameMovement };
    if (typeof module !== 'undefined' && module.exports) module.exports = { switchChoices, groups, ...program };
    if (!root?.document) return;

    const document = root.document;
    const enteredSet = '.input-time,.input-reps,.input-kg,.drop-reps,.drop-kg';

    function hasStarted(card) {
        return !!card.querySelector('.workout-focus-set-complete,.drop-set-toggle.active,[data-exercise-timer-started]')
            || [...card.querySelectorAll(enteredSet)].some(input => input.value && (input.value !== input.defaultValue || !input.closest('[data-prefilled]')));
    }

    function track(name, details) {
        try { root.trackBalanceActivity?.(name, { feature: 'workout_exercise_switch_v1', ...details }); } catch (_) {}
    }

    function open(card, returnFocus) {
        const name = card?.dataset.exerciseName;
        if (!name || !card.parentElement || document.getElementById('workout-switch-dialog') || typeof EXERCISE_VIDEOS === 'undefined') return;

        const dialog = document.createElement('dialog');
        dialog.id = 'workout-switch-dialog';
        dialog.setAttribute('aria-labelledby', 'workout-switch-title');
        dialog.innerHTML = `
            <div class="workout-switch-panel">
                <header class="workout-switch-header">
                    <div><h2 id="workout-switch-title">Switch exercise</h2><p class="workout-switch-original"></p></div>
                    <button type="button" class="workout-switch-close" aria-label="Close exercise picker" autofocus>×</button>
                </header>
                <input type="search" class="workout-switch-search" placeholder="Search exercises" aria-label="Search exercises" autocomplete="off">
                <label class="workout-switch-keep" hidden><input type="checkbox"> Keep for this program</label>
                <div class="workout-switch-scroll">
                    <p class="workout-switch-status" role="status" hidden></p>
                    <div class="workout-switch-list"></div>
                </div>
            </div>`;
        const close = dialog.querySelector('.workout-switch-close');
        const search = dialog.querySelector('.workout-switch-search');
        const keep = dialog.querySelector('.workout-switch-keep');
        const status = dialog.querySelector('.workout-switch-status');
        const programKey = card.dataset.switchProgramKey;
        const programOriginal = card.dataset.switchProgramOriginal;
        const userId = root.currentUser?.id;
        const client = root.supabaseClient;
        keep.hidden = !programKey || !programOriginal || !userId || !client || !!root.isAdminViewing;
        const results = dialog.querySelector('.workout-switch-list');
        const original = dialog.querySelector('.workout-switch-original');
        original.textContent = name + ' · This workout only';
        const occupied = new Set([...card.parentElement.querySelectorAll(':scope > .exercise-logger-card[data-exercise-name]')]
            .map(element => element.dataset.exerciseName.toLowerCase()));
        let page = 0;
        let preview = null;
        let applied = false;
        let searching = false;
        let saving = false;
        keep.addEventListener('change', () => {
            original.textContent = name + (keep.firstElementChild.checked ? ' · This workout and future workouts in this program' : ' · This workout only');
        });

        function showNotice(message) {
            const notice = document.createElement('p');
            notice.setAttribute('role', 'status');
            notice.textContent = message;
            results.append(notice);
        }

        function render() {
            preview = null;
            results.replaceChildren();
            results.parentElement.scrollTop = 0;
            if (hasStarted(card)) {
                search.hidden = true;
                keep.hidden = true;
                showNotice('This exercise already has set activity. You can add another exercise from the workout menu.');
                return;
            }

            const query = search.value.trim();
            const choices = switchChoices(name, EXERCISE_VIDEOS, occupied, query);
            if (!query && programOriginal && !occupied.has(programOriginal.toLowerCase()) &&
                isVideoBacked(EXERCISE_VIDEOS, programOriginal) && !choices.some(choice => choice.name === programOriginal)) {
                choices.unshift({ name: programOriginal, equipment: 'Original exercise', keepTarget: sameMovement(name, programOriginal) });
            }
            const visible = query ? choices : choices.slice(page, page + 3);
            if (!visible.length) showNotice(query ? 'No matching exercises with demos.' : 'Search the library to choose a replacement.');
            for (const choice of visible) {
                const row = document.createElement('div');
                row.className = 'workout-switch-choice';
                const title = document.createElement('strong');
                title.textContent = choice.name;
                const watch = document.createElement('button');
                watch.type = 'button';
                watch.textContent = 'Watch demo';
                watch.setAttribute('aria-label', 'Watch demo for ' + choice.name);
                watch.setAttribute('aria-expanded', 'false');
                const use = document.createElement('button');
                use.type = 'button';
                use.textContent = 'Use';
                use.setAttribute('aria-label', 'Use ' + choice.name);
                use.className = 'workout-switch-use';
                const url = EXERCISE_VIDEOS[choice.name];
                row.append(title);
                if (choice.equipment) {
                    const gear = document.createElement('small');
                    gear.textContent = choice.equipment;
                    row.append(gear);
                }
                const actions = document.createElement('div');
                actions.className = 'workout-switch-choice-actions';
                actions.append(watch, use);
                row.append(actions);
                watch.addEventListener('click', () => {
                    const wasOpen = preview?.button === watch;
                    if (preview) {
                        preview.video.remove();
                        preview.button.setAttribute('aria-expanded', 'false');
                        preview = null;
                    }
                    if (wasOpen) return;
                    const video = document.createElement('video');
                    video.controls = true;
                    video.playsInline = true;
                    video.preload = 'metadata';
                    video.src = url;
                    video.setAttribute('aria-label', choice.name + ' demo');
                    video.addEventListener('error', () => {
                        const message = document.createElement('small');
                        message.textContent = 'Demo unavailable right now.';
                        video.replaceWith(message);
                        if (preview?.video === video) preview.video = message;
                    }, { once: true });
                    row.append(video);
                    watch.setAttribute('aria-expanded', 'true');
                    preview = { button: watch, video };
                    video.scrollIntoView({ block: 'nearest' });
                });
                use.addEventListener('click', async () => {
                    if (saving) return;
                    const saveToProgram = !keep.hidden && keep.firstElementChild.checked;
                    if (saveToProgram) {
                        if (hasStarted(card) || !card.isConnected || root.currentUser?.id !== userId) return;
                        saving = true;
                        dialog.setAttribute('aria-busy', 'true');
                        status.hidden = false;
                        status.textContent = 'Saving your program…';
                        dialog.querySelectorAll('button,input').forEach(control => { control.disabled = true; });
                        try {
                            await saveProgramChoice(client, userId, programKey, programOriginal, choice.name);
                        } catch (error) {
                            status.textContent = 'Couldn’t save the program switch. Try again or choose this workout only.';
                            status.scrollIntoView({ block: 'nearest' });
                            return;
                        } finally {
                            saving = false;
                            dialog.removeAttribute('aria-busy');
                            dialog.querySelectorAll('button,input').forEach(control => { control.disabled = false; });
                        }
                        if (root.currentUser?.id !== userId || !dialog.open) return;
                    }
                    if (hasStarted(card) || !root.switchActiveWorkoutExercise?.(card, choice.name, url, choice.keepTarget)) {
                        results.replaceChildren();
                        showNotice('Couldn’t switch this exercise. Close the picker to return to your workout.');
                        return;
                    }
                    applied = true;
                    track('workout_exercise_switch_applied', { method: query ? 'search' : 'suggestion', scope: saveToProgram ? 'program' : 'session' });
                    dialog.close();
                });
                results.append(row);
            }
            if (!query && choices.length > 3) {
                const more = document.createElement('button');
                more.type = 'button';
                more.className = 'workout-switch-more';
                more.textContent = page ? 'First suggestions' : 'More suggestions';
                more.addEventListener('click', () => {
                    page = page ? 0 : 3;
                    render();
                    results.querySelector('.workout-switch-more')?.focus({ preventScroll: true });
                });
                results.append(more);
            }
        }

        const dismiss = () => { if (!saving && dialog.open) dialog.close(); };
        dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
        close.addEventListener('click', dismiss);
        search.addEventListener('input', () => {
            page = 0;
            if (!searching && search.value.trim()) {
                searching = true;
                track('workout_exercise_switch_searched');
            }
            render();
        });
        dialog.addEventListener('click', event => {
            if (event.target === dialog) dismiss();
        });
        const updateViewport = () => {
            if (root.visualViewport) dialog.style.setProperty('--workout-switch-height', root.visualViewport.height + 'px');
        };
        dialog.addEventListener('close', () => {
            root.visualViewport?.removeEventListener('resize', updateViewport);
            root.syncAndroidHistoryAfterSwipe?.(dialog.id);
            dialog._pbbSwipeBackCleanup?.();
            dialog.remove();
            const focus = applied
                ? document.querySelector('#workout-exercises-list .workout-swipe-active .workout-set-options')
                : returnFocus;
            focus?.focus({ preventScroll: true });
        }, { once: true });

        // Native dialog handles focus trapping and dismissal. Keep the previous card interactive after close.
        document.getElementById('view-active-workout').append(dialog);
        render();
        dialog.showModal();
        root.pushNavigationState?.(dialog.id, dismiss);
        for (const type of ['touchstart', 'touchmove', 'touchend']) {
            dialog.addEventListener(type, event => event.stopPropagation(), { passive: true });
        }
        updateViewport();
        root.visualViewport?.addEventListener('resize', updateViewport);
        track('workout_exercise_switch_opened');
    }

    root.PBBWorkoutExerciseSwitch = { open, ...program };
})(typeof window !== 'undefined' ? window : null);
