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
            [['Dumbbell Bicep Curl', 'Dumbbells'], ['Dumbbell Hammer Curl', 'Dumbbells'], ['Barbell Bicep Curl', 'Barbell']]],
        [/\blateral raises?\b/i,
            [['Dumbbell Lateral Raise', 'Dumbbells'], ['Band Lateral Raise', 'Resistance band'], ['Dumbbell Single Arm Lateral Raise', 'Dumbbell']]],
        [/\bcalf raises?\b/i,
            [['Body Weight Calf Raise', 'No equipment'], ['Dumbbell Calf Raise', 'Dumbbells'], ['Band Calf Raise', 'Resistance band']]],
        [/\b(?:leg|hamstring) curls?\b/i,
            [['Slider Single Leg Hamstring Curl', 'Slider'], ['Suspension Hamstring Curl', 'Suspension trainer'], ['Machine Lying Leg Curl', 'Leg curl machine']]],
        [/\btriceps? (?:extensions?|pushdowns?)\b/i,
            [['Dumbbell Lying Tricep Extension', 'Dumbbells'], ['Band Overhead Tricep Extension', 'Resistance band'], ['Cable Rope Tricep Extension', 'Cable machine']]],
        [/\bhip abductions?\b/i,
            [['Lying Hip Abductions', 'No equipment'], ['Mini Band Standing Hip Abduction', 'Mini band'], ['Mini Band Side Lying Hip Abduction', 'Mini band']]],
        [/\bchest fly(?:es|s)?\b/i,
            [['Dumbbell Flat Bench Chest Fly', 'Dumbbells + bench'], ['Band Anchored Chest Fly', 'Resistance band + anchor'], ['Cable Standing Horizontal Chest Fly', 'Cable machine']]]
    ];
    const videoPattern = /^(?:\/assets\/exercise-videos\/compat\/|https:\/\/f005\.backblazeb2\.com\/file\/plantbasedbalancestories\/balance-social\/app-exercise-videos\/phone-v1\/)[^?#]+\.mp4$/i;

    function movementGroup(name) {
        const lower = name.toLowerCase();
        if (/\b(?:jump(?:ing)?|hold|plank|stretch|upright|farmer|pilates|piked?|plyo(?:metric)?|handstand)\b|\b(?:to|into|with)\b/.test(lower)) return null;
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
            const seen = new Set();
            const related = group ? Object.keys(catalog).filter(candidate => movementGroup(candidate) === group)
                .sort((a, b) => a.length - b.length || a.localeCompare(b)) : [];
            return [...(group?.[1] || []), ...related.map(candidate => [candidate])]
                .filter(([candidate]) => {
                    if (!hasDemo(candidate) || seen.has(catalog[candidate])) return false;
                    seen.add(catalog[candidate]);
                    return true;
                })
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
        const request = client.from('workout_customizations')
            .select('workout_key,added_exercises').eq('user_id', userId).in('workout_key', keys);
        const { data, error } = await (typeof request.abortSignal === 'function' && typeof AbortSignal.timeout === 'function'
            ? request.abortSignal(AbortSignal.timeout(2400)) : request);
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
        if (!name || !card.parentElement || document.getElementById('workout-switch-dialog')) return;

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
                <div class="workout-switch-scroll">
                    <p class="workout-switch-status" role="status" hidden></p>
                    <div class="workout-switch-list"></div>
                </div>
            </div>`;
        const close = dialog.querySelector('.workout-switch-close');
        const search = dialog.querySelector('.workout-switch-search');
        const status = dialog.querySelector('.workout-switch-status');
        const programKey = card.dataset.switchProgramKey;
        const programOriginal = card.dataset.switchProgramOriginal;
        const userId = root.currentUser?.id;
        const client = root.supabaseClient;
        const canKeep = !!(programKey && programOriginal && userId && client && !root.isAdminViewing);
        const results = dialog.querySelector('.workout-switch-list');
        const original = dialog.querySelector('.workout-switch-original');
        original.textContent = name;
        const occupied = new Set([...card.parentElement.querySelectorAll(':scope > .exercise-logger-card[data-exercise-name]')]
            .map(element => element.dataset.exerciseName.toLowerCase()));
        let page = 0;
        let catalog = typeof EXERCISE_VIDEOS === 'undefined' ? null : EXERCISE_VIDEOS;
        let applied = false;
        let searching = false;
        let saving = false;
        function showNotice(message) {
            const notice = document.createElement('p');
            notice.setAttribute('role', 'status');
            notice.textContent = message;
            results.append(notice);
        }


        async function loadCatalog() {
            status.hidden = true;
            results.replaceChildren();
            showNotice('Loading exercises…');
            search.disabled = true;
            try {
                catalog = await root.ensureBalanceExerciseCatalog();
                if (dialog.open) render();
            } catch (_) {
                if (!dialog.open) return;
                results.replaceChildren();
                showNotice('Couldn’t load the exercise library.');
                const retry = document.createElement('button');
                retry.type = 'button';
                retry.textContent = 'Try again';
                retry.addEventListener('click', loadCatalog);
                results.append(retry);
            } finally {
                search.disabled = !catalog;
            }
        }

        function pausePreviews() {
            results.querySelectorAll('video').forEach(video => video.pause());
        }

        function showKeepPrompt(choice) {
            pausePreviews();
            search.hidden = true;
            dialog.querySelector('h2').textContent = 'Keep this exercise?';
            original.textContent = choice.name;
            results.replaceChildren();
            const text = document.createElement('p');
            text.textContent = 'Would you like to use it in future workouts in this program too?';
            const actions = document.createElement('div');
            actions.className = 'workout-switch-keep-actions';
            const today = document.createElement('button');
            today.type = 'button';
            today.textContent = 'This workout only';
            today.addEventListener('click', () => dialog.close());
            const keep = document.createElement('button');
            keep.type = 'button';
            keep.className = 'workout-switch-use';
            keep.textContent = 'Keep for this program';
            keep.addEventListener('click', async () => {
                if (saving || root.currentUser?.id !== userId) return;
                saving = true;
                dialog.setAttribute('aria-busy', 'true');
                status.hidden = false;
                status.textContent = 'Saving your program…';
                [today, keep, close].forEach(button => { button.disabled = true; });
                try {
                    await saveProgramChoice(client, userId, programKey, programOriginal, choice.name);
                    track('workout_exercise_switch_program_saved');
                    dialog.close();
                } catch (_) {
                    status.textContent = 'Couldn’t save the program switch. Try again or keep the switch for this workout only.';
                    status.scrollIntoView({ block: 'nearest' });
                } finally {
                    saving = false;
                    dialog.removeAttribute('aria-busy');
                    [today, keep, close].forEach(button => { button.disabled = false; });
                }
            });
            actions.append(today, keep);
            results.append(text, actions);
            results.parentElement.scrollTop = 0;
            today.focus({ preventScroll: true });
        }

        function render() {
            pausePreviews();
            results.replaceChildren();
            results.parentElement.scrollTop = 0;
            if (hasStarted(card)) {
                search.hidden = true;
                showNotice('This exercise already has set activity. You can add another exercise from the workout menu.');
                return;
            }

            const query = search.value.trim();
            const choices = switchChoices(name, catalog, occupied, query);
            if (!query && programOriginal && !occupied.has(programOriginal.toLowerCase()) &&
                isVideoBacked(catalog, programOriginal) && !choices.some(choice => choice.name === programOriginal)) {
                choices.unshift({ name: programOriginal, equipment: 'Original exercise', keepTarget: sameMovement(name, programOriginal) });
            }
            const visible = choices.slice(page, page + 3);
            if (!visible.length) showNotice(query ? 'No matching exercises with demos.' : 'Search the library to choose a replacement.');
            for (const choice of visible) {
                const row = document.createElement('div');
                row.className = 'workout-switch-choice';
                const title = document.createElement('strong');
                title.textContent = choice.name;
                const use = document.createElement('button');
                use.type = 'button';
                use.textContent = 'Use';
                use.setAttribute('aria-label', 'Use ' + choice.name);
                use.className = 'workout-switch-use';

                const url = catalog[choice.name];
                const source = root.resolveExerciseVideoSource?.(url) || url;
                const video = document.createElement('video');
                video.controls = true;
                video.playsInline = true;
                video.muted = true;
                video.preload = 'auto';
                const poster = root.findExerciseThumbnail?.(choice.name, source);
                if (poster) video.poster = poster;
                const videoSrc = source.includes('#') ? source : source + '#t=0.1';
                video.src = videoSrc;
                video.setAttribute('aria-label', choice.name + ' demo');
                video.addEventListener('play', () => {
                    for (const other of results.querySelectorAll('video')) {
                        if (other !== video) other.pause();
                    }
                });
                video.addEventListener('error', () => {
                    const retry = document.createElement('button');
                    retry.type = 'button';
                    retry.textContent = 'Retry video';
                    retry.setAttribute('aria-label', 'Retry video for ' + choice.name);
                    video.replaceWith(retry);
                    retry.addEventListener('click', () => {
                        retry.replaceWith(video);
                        video.load();
                    }, { once: true });
                });

                const details = document.createElement('div');
                details.className = 'workout-switch-choice-details';
                details.append(title);
                if (choice.equipment) {
                    const gear = document.createElement('small');
                    gear.textContent = choice.equipment;
                    details.append(gear);
                }
                details.append(use);
                row.append(video, details);

                use.addEventListener('click', () => {
                    if (hasStarted(card) || !root.switchActiveWorkoutExercise?.(card, choice.name, url, choice.keepTarget)) {
                        results.replaceChildren();
                        showNotice('Couldn’t switch this exercise. Close the picker to return to your workout.');
                        return;
                    }
                    applied = true;
                    track('workout_exercise_switch_applied', { method: query ? 'search' : 'suggestion' });
                    if (canKeep) showKeepPrompt(choice);
                    else dialog.close();
                });
                results.append(row);
            }
            if (choices.length > 3) {
                const pagination = document.createElement('div');
                pagination.className = 'workout-switch-pagination';
                for (const [label, change] of [[query ? 'Previous results' : 'Previous suggestions', -3], [query ? 'More results' : 'More suggestions', 3]]) {
                    const nextPage = page + change;
                    if (nextPage < 0 || nextPage >= choices.length) continue;
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.textContent = label;
                    button.addEventListener('click', () => {
                        page = nextPage;
                        render();
                        results.querySelector('button.workout-switch-use')?.focus({ preventScroll: true });
                    });
                    pagination.append(button);
                }
                results.append(pagination);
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
            pausePreviews();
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
        dialog.showModal();
        if (catalog) render();
        else loadCatalog();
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
