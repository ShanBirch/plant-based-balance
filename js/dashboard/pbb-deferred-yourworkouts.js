function openYourWorkouts() {
    console.log('openYourWorkouts: Starting...');

    try {
        // First, hide all other views
        hideAllAppViews();

        // Get the view element
        const viewEl = document.getElementById('view-your-workouts');
        if (!viewEl) {
            console.error('openYourWorkouts: view-your-workouts element not found!');
            return;
        }

        // Show the view with explicit styles to ensure visibility
        viewEl.style.display = 'block';
        viewEl.style.visibility = 'visible';
        viewEl.style.opacity = '1';
        viewEl.scrollTop = 0; // Scroll to top of view
        window.scrollTo(0, 0); // Also scroll main window
        console.log('openYourWorkouts: View displayed');

        // Hide bottom nav safely
        const bottomNav = document.querySelector('.bottom-nav');
        if (bottomNav) {
            bottomNav.style.display = 'none';
        }

        // Hide any open modals/overlays that might be covering the view
        // Skip the onboarding wizard — closing it without setting completion flags causes it to re-trigger
        document.querySelectorAll('.modal-overlay, .onboarding-overlay, .completion-modal-overlay').forEach(el => {
            if (el.id === 'onboarding-wizard') return;
            el.style.display = 'none';
            el.classList.remove('active');
        });

        renderYourWorkoutsList().catch(err => {
            console.error('openYourWorkouts: Failed to render workouts list', err);
        });

        // Push navigation state
        if (typeof pushNavigationState === 'function') {
            pushNavigationState('view-your-workouts', () => closeYourWorkouts());
        }

        console.log('openYourWorkouts: Complete');
    } catch(err) {
        console.error('openYourWorkouts: Error occurred', err);
        // Even if there's an error, try to show the view
        const viewEl = document.getElementById('view-your-workouts');
        if (viewEl) {
            viewEl.style.display = 'block';
        }
    }
}

function closeYourWorkouts() {
    document.getElementById('view-your-workouts').style.display = 'none';
    switchAppTab('movement-tab');
}

// Track where the progress view was opened from ('home' or 'movement')
window._progressViewOrigin = 'movement';

function openProgressFromMovement() {
    window._progressViewOrigin = 'movement';
    hideAllAppViews();

    const viewEl = document.getElementById('view-progress');
    if (viewEl) {
        viewEl.style.display = 'block';
        viewEl.scrollTop = 0;
        window.scrollTo(0, 0);
    }

    // Hide bottom nav
    const bottomNav = document.querySelector('.bottom-nav');
    if (bottomNav) {
        bottomNav.style.display = 'none';
    }

    // Initialize progress data
    if (typeof initProgressView === 'function') {
        initProgressView();
    }

    // Push navigation state for back button support
    if (typeof pushNavigationState === 'function') {
        pushNavigationState('view-progress', () => closeProgressView());
    }
}

function closeProgressView() {
    const viewEl = document.getElementById('view-progress');
    if (viewEl) {
        viewEl.style.display = 'none';
    }
    // Navigate back to wherever Progress was opened from
    if (window._progressViewOrigin === 'home') {
        switchAppTab('dashboard');
    } else {
        switchAppTab('movement-tab');
    }
}

let previousWorkoutHistorySessions = [];
let workoutJournalPreviousNavDisplay = null;

async function renderYourWorkoutsList() {
    console.log('renderYourWorkoutsList: Starting...');
    previousWorkoutHistorySessions = [];
    const listContainer = document.getElementById('your-workouts-list');
    const emptyState = document.getElementById('your-workouts-empty');

    if (!listContainer) {
        console.error('renderYourWorkoutsList: listContainer not found');
        return;
    }

    try {
        const user = window.currentUser;
        if (!user) {
            console.log('renderYourWorkoutsList: No user logged in');
            if (listContainer) listContainer.style.display = 'none';
            if (emptyState) emptyState.style.display = 'flex';
            return;
        }

        const history = await loadAllCompletedWorkoutHistory(user.id);
        if (user.id !== window.currentUser?.id) return;
        const sessions = buildWorkoutHistorySessions(history);
        console.log('renderYourWorkoutsList: Found', sessions.length, 'completed sessions');

        if (sessions.length === 0) {
            if (listContainer) listContainer.style.display = 'none';
            if (emptyState) emptyState.style.display = 'flex';
        } else {
            if (listContainer) listContainer.style.display = 'grid';
            if (emptyState) emptyState.style.display = 'none';
            previousWorkoutHistorySessions = sessions;
            listContainer.innerHTML = sessions.map((session, index) => renderWorkoutHistoryItem(session, index)).join('');
            console.log('renderYourWorkoutsList: Rendered', sessions.length, 'history cards');
        }

    } catch(err) {
        console.error('renderYourWorkoutsList: Error loading workouts:', err);
        if (listContainer) listContainer.style.display = 'none';
        if (emptyState) emptyState.style.display = 'flex';
    }
}

async function loadAllCompletedWorkoutHistory(userId) {
    if (!window.supabaseClient || typeof window.supabaseClient.from !== 'function') {
        throw new Error('Workout history is unavailable');
    }

    const pageSize = 1000;
    const history = [];

    for (let from = 0; ; from += pageSize) {
        const { data, error } = await window.supabaseClient
            .from('workouts')
            .select('id,workout_date,exercise_name,set_number,reps,weight_kg,time_duration,template_name,template_data,created_at,is_drop_set,drop_set_weights,drop_set_reps')
            .eq('user_id', userId)
            .eq('workout_type', 'history')
            .order('workout_date', { ascending: false })
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(from, from + pageSize - 1);

        if (error) throw error;

        const page = Array.isArray(data) ? data : [];
        history.push(...page);
        if (page.length < pageSize) break;
    }

    return history;
}

function escapeWorkoutHistoryHtml(value) {
    return String(value || '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
}

function buildWorkoutHistorySessions(rows) {
    const savedSessions = new Map();
    const legacySessions = new Map();
    const batches = [];
    // Older logs have no session ID. Apply the journal's 30-minute gap by date and name.
    rows.filter(row => row?.workout_date).reverse().forEach(row => {
        const sessionId = row.template_data?.workout_session_id;
        const sessions = sessionId ? savedSessions : legacySessions;
        const key = sessionId || row.workout_date;
        const current = sessions.get(key);
        const gap = current ? Date.parse(row.created_at) - Date.parse(current.at(-1).created_at) : 0;
        const name = current?.find(set => set.template_name)?.template_name;
        const sameName = !name || !row.template_name || name === row.template_name;
        if (current && (sessionId || (sameName && !(gap > 30 * 60000)))) {
            current.push(row);
        } else {
            const batch = [row];
            sessions.set(key, batch);
            batches.push(batch);
        }
    });

    return batches.map(sets => {
        const date = sets[0].workout_date;
        if (sets[0].template_data?.workout_session_id) {
            sets.sort((a, b) => a.template_data.exercise_order - b.template_data.exercise_order || a.set_number - b.set_number);
        }
        const exercisesByName = new Map();
        sets.forEach(set => {
            const name = String(set.exercise_name || '').trim() || 'Exercise';
            const exerciseKey = set.template_data?.workout_session_id ? set.template_data.exercise_order : name;
            if (!exercisesByName.has(exerciseKey)) exercisesByName.set(exerciseKey, { name, sets: 0, bestWeight: 0, bestReps: 0, setList: [] });
            const exercise = exercisesByName.get(exerciseKey);
            const weight = Number(set.weight_kg) || 0;
            const reps = Number(set.reps) || 0;
            exercise.sets += 1;
            exercise.bestWeight = Math.max(exercise.bestWeight, weight);
            exercise.bestReps = Math.max(exercise.bestReps, reps);
            exercise.setList.push(set);
        });
        const exercises = Array.from(exercisesByName.values());
        return {
            date,
            created_at: sets.reduce((latest, row) => !latest || String(row.created_at || '') > String(latest) ? row.created_at : latest, null),
            sets,
            exercises,
            activities: [],
            workoutName: sets.find(row => row.template_name)?.template_name || ''
        };
    }).sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || '').localeCompare(a.created_at || ''));
}

function renderWorkoutHistoryItem(session, index) {
    const date = new Date(session.date + 'T12:00:00');
    const dateLabel = date.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
    const title = session.workoutName || 'Workout';
    const timeLabel = session.created_at ? new Date(session.created_at).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) : '';
    const setCount = session.exercises.reduce((total, exercise) => total + exercise.sets, 0);
    const exerciseNames = session.exercises.slice(0, 3).map(exercise => escapeWorkoutHistoryHtml(exercise.name)).join(', ')
        + (session.exercises.length > 3 ? ' +' + (session.exercises.length - 3) : '');
    return `<button type="button" class="balance-workout-history-item" onclick="openPreviousWorkoutDetail(${index})">
        <span class="balance-workout-history-date">${escapeWorkoutHistoryHtml(dateLabel)}</span>
        <span class="balance-workout-history-copy">
            <span class="balance-workout-history-name">${escapeWorkoutHistoryHtml(title)}</span>
            <span class="balance-workout-history-meta">${timeLabel ? escapeWorkoutHistoryHtml(timeLabel) + ' · ' : ''}${session.exercises.length} exercise${session.exercises.length === 1 ? '' : 's'} · ${setCount} set${setCount === 1 ? '' : 's'}</span>
            <span class="balance-workout-history-exercises">${exerciseNames}</span>
        </span>
        <span class="balance-workout-history-chevron" aria-hidden="true">›</span>
    </button>`;
}

// These rows belong to this list, not the separately refreshed Movement journal.
function openPreviousWorkoutDetail(index) {
    const entry = previousWorkoutHistorySessions[index];
    renderWorkoutJournalDetail(entry, entry && !window.isAdminViewing ? button => repeatPreviousWorkout(entry, button) : null);
}

// Both workout surfaces use the same renderer, loaded with Previous Workouts.
function renderWorkoutJournalDetail(entry, onRepeat = null) {
    if (!entry) return;
    try {

        var view = document.getElementById('view-workout-journal-detail');
        var titleEl = document.getElementById('journal-detail-title');
        var body = document.getElementById('journal-detail-body');
        if (!view || !body) return;

        var date = new Date(entry.date + 'T12:00:00');
        var dateLabel = date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
        if (titleEl) titleEl.textContent = onRepeat && entry.workoutName ? entry.workoutName : dateLabel;
        const repeatButton = document.getElementById('journal-detail-repeat');
        if (repeatButton) {
            repeatButton.hidden = !onRepeat;
            repeatButton.onclick = onRepeat ? () => onRepeat(repeatButton) : null;
        }

        // Compute totals
        var totalSets = 0;
        var totalVolume = 0;
        var sessionMaxWeight = 0;
        entry.exercises.forEach(function(ex) {
            totalSets += ex.sets;
            ex.setList.forEach(function(s) {
                var kg = parseFloat(s.weight_kg) || 0;
                var reps = parseInt(s.reps) || 0;
                totalVolume += kg * reps;
                if (kg > sessionMaxWeight) sessionMaxWeight = kg;
            });
        });

        // Duration from first → last set timestamp, if we have them
        var durationMin = 0;
        if (entry.sets && entry.sets.length > 1) {
            var times = entry.sets.map(function(s) { return new Date(s.created_at || 0).getTime(); }).filter(function(t) { return t > 0; });
            if (times.length > 1) {
                durationMin = Math.round((Math.max.apply(null, times) - Math.min.apply(null, times)) / 60000);
            }
        }

        var summaryBits = [
            entry.exercises.length + ' exercise' + (entry.exercises.length !== 1 ? 's' : ''),
            totalSets + ' set' + (totalSets !== 1 ? 's' : '')
        ];
        if (sessionMaxWeight > 0) summaryBits.push('top set ' + sessionMaxWeight + ' kg');
        if (durationMin > 0) summaryBits.push(durationMin + ' min');

        var html = (onRepeat && entry.workoutName ? '<p class="workout-history-detail-date">' + escapeWorkoutHistoryHtml(dateLabel) + '</p>' : '')
            + '<div style="background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%); color: white; border-radius: 18px; padding: 18px; margin-bottom: 16px; box-shadow: 0 8px 20px rgba(99,102,241,0.25);">'
            +   '<div style="font-size: 0.7rem; font-weight: 800; opacity: 0.85; text-transform: uppercase; letter-spacing: 0.5px;">Total volume</div>'
            +   '<div style="font-size: 2rem; font-weight: 800; line-height: 1.1; margin-top: 4px;">' + Math.round(totalVolume).toLocaleString() + ' kg</div>'
            +   '<div style="display: flex; gap: 14px; font-size: 0.78rem; opacity: 0.92; margin-top: 6px; flex-wrap: wrap;">'
            +     summaryBits.map(function(b) { return '<span>' + b + '</span>'; }).join('')
            +   '</div>'
            + '</div>';

        entry.exercises.forEach(function(ex) {
            // Sort sets by set_number so they show in the order they were performed
            var sorted = ex.setList.slice().sort(function(a, b) {
                return (parseInt(a.set_number) || 0) - (parseInt(b.set_number) || 0);
            });
            var exVolume = 0;
            var exMax = 0;
            var rowsHtml = sorted.map(function(s) {
                var kg = parseFloat(s.weight_kg) || 0;
                var reps = parseInt(s.reps) || 0;
                var vol = kg * reps;
                exVolume += vol;
                if (kg > exMax) exMax = kg;
                var kgStr = kg > 0 ? kg + ' kg' : '—';
                var time = parseFloat(s.time_duration) || 0;
                var repsStr = [reps > 0 ? reps : '', time > 0 ? time + ' sec' : ''].filter(Boolean).join(' · ') || '—';
                var volStr = vol > 0 ? Math.round(vol) : '—';
                return '<div style="display: grid; grid-template-columns: 40px 1fr 1fr 1fr; gap: 8px; padding: 8px 0; border-top: 1px solid #f1f5f9; font-size: 0.85rem;">'
                    +   '<div style="color: #94a3b8; font-weight: 700; text-align: center;">' + escapeWorkoutHistoryHtml(s.set_number) + '</div>'
                    +   '<div style="text-align: center; color: var(--text-main); font-weight: 600;">' + repsStr + '</div>'
                    +   '<div style="text-align: center; color: var(--text-main); font-weight: 600;">' + kgStr + '</div>'
                    +   '<div style="text-align: center; color: #64748b; font-weight: 600;">' + volStr + '</div>'
                    + '</div>';
            }).join('');

            var metaBits = [ex.sets + ' set' + (ex.sets !== 1 ? 's' : '')];
            if (exMax > 0) metaBits.push('max ' + exMax + ' kg');
            if (exVolume > 0) metaBits.push('volume ' + Math.round(exVolume).toLocaleString() + ' kg');

            html += '<div style="background: white; border-radius: 16px; padding: 16px; margin-bottom: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.04); border: 1px solid #f1f5f9;">'
                +   '<div style="font-weight: 800; color: var(--text-main); font-size: 1rem;">' + escapeWorkoutHistoryHtml(ex.name) + '</div>'
                +   '<div style="display: flex; gap: 10px; flex-wrap: wrap; font-size: 0.75rem; color: var(--text-muted); margin-top: 3px;">'
                +     metaBits.map(function(b) { return '<span>' + b + '</span>'; }).join('')
                +   '</div>'
                +   '<div style="display: grid; grid-template-columns: 40px 1fr 1fr 1fr; gap: 8px; margin-top: 12px; padding-bottom: 4px; font-size: 0.65rem; color: #94a3b8; font-weight: 800; text-transform: uppercase; text-align: center;">'
                +     '<div>Set</div><div>' + (sorted.some(function(s) { return Number(s.time_duration) > 0; }) ? 'Reps / Time' : 'Reps') + '</div><div>Weight</div><div>Vol</div>'
                +   '</div>'
                +   rowsHtml
                + '</div>';
        });

        // Activities (if any on the same day)
        if (entry.activities && entry.activities.length > 0) {
            html += '<div style="background: white; border-radius: 16px; padding: 16px; margin-bottom: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.04); border: 1px solid #f1f5f9;">'
                +   '<div style="font-weight: 800; color: var(--text-main); font-size: 1rem; margin-bottom: 8px;">Activities</div>';
            entry.activities.forEach(function(a) {
                var label = a.activity_label || a.activity_type || 'Activity';
                var mins = a.duration_minutes ? a.duration_minutes + ' min' : '';
                var cals = a.estimated_calories ? Math.round(a.estimated_calories) + ' cal' : '';
                var meta = [mins, cals].filter(Boolean).join(' · ');
                html += '<div style="display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-top: 1px solid #f1f5f9; font-size: 0.88rem;">'
                    +   '<div style="color: var(--text-main); font-weight: 600;">' + escapeWorkoutHistoryHtml(label) + '</div>'
                    +   '<div style="color: #64748b; font-weight: 600; font-size: 0.8rem;">' + meta + '</div>'
                    + '</div>';
            });
            html += '</div>';
        }

        body.innerHTML = html;
        const alreadyOpen = view.style.display === 'block';
        view.style.display = 'block';
        view.scrollTop = 0;
        const bottomNav = document.querySelector('.bottom-nav');
        if (bottomNav) {
            if (!alreadyOpen) workoutJournalPreviousNavDisplay = bottomNav.style.display;
            bottomNav.style.display = 'none';
        }

        if (!alreadyOpen && typeof pushNavigationState === 'function') {
            try { pushNavigationState('view-workout-journal-detail', function() { closeWorkoutJournalDetail(); }); } catch(e) {}
        }
    } catch (err) {
        console.error('Error opening workout journal detail:', err);
    }
}

let previousWorkoutStarting = false;

async function repeatPreviousWorkout(entry, button) {
    const detail = document.getElementById('view-workout-journal-detail');
    const list = document.getElementById('view-your-workouts');
    const userId = window.currentUser?.id;
    if (!userId || window.isAdminViewing || previousWorkoutStarting) return;
    const action = button.onclick;
    previousWorkoutStarting = true;
    button.disabled = true;
    button.textContent = 'Starting…';

    try {
        await window.pbbEnsureWorkoutRuntimeReady(['startPreviousWorkout', 'findVideoMatch']);
        if (window.currentUser?.id !== userId || detail.style.display !== 'block' || button.onclick !== action) return;
        const exercises = entry.exercises.map(exercise => ({
            name: exercise.name,
            historySets: exercise.setList.slice().sort((a, b) => a.set_number - b.set_number)
        }));
        startPreviousWorkout(entry.workoutName || 'Workout', exercises, () => {
            list.style.display = 'block';
            detail.style.display = 'block';
            button.focus({ preventScroll: true });
        });
    } catch (error) {
        window.pbbNotifyWorkoutRuntimeStillLoading(error);
    } finally {
        previousWorkoutStarting = false;
        button.disabled = false;
        button.textContent = 'Start This Workout';
    }
}

function closeWorkoutJournalDetail() {
    const view = document.getElementById('view-workout-journal-detail');
    if (!view || view.style.display !== 'block') return;
    view.style.display = 'none';
    const bottomNav = document.querySelector('.bottom-nav');
    if (bottomNav && workoutJournalPreviousNavDisplay !== null) {
        bottomNav.style.display = workoutJournalPreviousNavDisplay;
    }
    workoutJournalPreviousNavDisplay = null;
}

async function renderYourProgramsList() {
    console.log('renderYourProgramsList: Starting...');
    const listContainer = document.getElementById('your-programs-list');
    const emptyState = document.getElementById('your-programs-empty');

    if (!listContainer) {
        console.error('renderYourProgramsList: listContainer not found');
        return;
    }

    try {
        const user = window.currentUser;
        if (!user) {
            console.log('renderYourProgramsList: No user logged in');
            if (listContainer) listContainer.style.display = 'none';
            if (emptyState) emptyState.style.display = 'block';
            return;
        }

        // Fetch programs from database
        let programs = [];
        if (typeof dbHelpers !== 'undefined' && dbHelpers.customPrograms) {
            console.log('renderYourProgramsList: Fetching from database...');
            programs = await dbHelpers.customPrograms.getAll(user.id);
            window.savedProgramsCache = programs;
        }

        console.log('renderYourProgramsList: Found', programs?.length || 0, 'programs');

        if (!programs || programs.length === 0) {
            if (listContainer) listContainer.style.display = 'none';
            if (emptyState) emptyState.style.display = 'block';
        } else {
            if (listContainer) listContainer.style.display = 'flex';
            if (emptyState) emptyState.style.display = 'none';

            listContainer.innerHTML = programs.map(p => {
                const name = p.program_name || 'Untitled Program';
                const duration = p.duration_weeks || 4;
                const isActive = p.is_active;
                const schedule = p.weekly_schedule || [];
                const workoutDays = schedule.filter(s => s.workout && s.workout.type !== 'rest').length;

                // Calculate progress if active
                let progressHtml = '';
                if (isActive && p.start_date) {
                    const startDate = new Date(p.start_date);
                    const today = new Date();
                    const msPerWeek = 7 * 24 * 60 * 60 * 1000;
                    const weeksElapsed = Math.floor((today - startDate) / msPerWeek) + 1;
                    const progress = Math.min(100, Math.round((weeksElapsed / duration) * 100));
                    progressHtml = `
                        <div style="margin-top: 8px; background: #e2e8f0; border-radius: 4px; height: 4px; overflow: hidden;">
                            <div style="background: var(--primary); height: 100%; width: ${progress}%;"></div>
                        </div>
                        <div style="font-size: 0.7rem; color: var(--text-muted); margin-top: 4px;">Week ${Math.min(weeksElapsed, duration)} of ${duration}</div>
                    `;
                }

                return `
                <div onclick="viewProgramDetails('${p.id}')" style="background: white; border-radius: 16px; padding: 16px; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,0.05); border: ${isActive ? '2px solid var(--primary)' : '1px solid #f1f5f9'}; ${isActive ? 'border-left: 4px solid var(--primary);' : ''}">
                    <div style="display: flex; align-items: center; gap: 12px;">
                        <div style="width: 48px; height: 48px; background: ${isActive ? 'linear-gradient(135deg, var(--primary), #22c55e)' : 'linear-gradient(135deg, #64748b, #94a3b8)'}; border-radius: 12px; display: flex; align-items: center; justify-content: center; color: white; font-weight: 800; font-size: 1rem; flex-shrink: 0;">
                            ${duration}w
                        </div>
                        <div style="flex: 1; min-width: 0;">
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <div style="font-weight: 700; color: var(--text-main); font-size: 0.95rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${name}</div>
                                ${isActive ? '<span style="background: var(--primary); color: white; font-size: 0.65rem; padding: 2px 8px; border-radius: 10px; font-weight: 700;">ACTIVE</span>' : ''}
                            </div>
                            <div style="font-size: 0.8rem; color: var(--text-muted);">${workoutDays} workout days • ${duration} weeks</div>
                            ${progressHtml}
                        </div>
                        <svg viewBox="0 0 24 24" style="width: 20px; height: 20px; fill: #94a3b8; flex-shrink: 0;"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>
                    </div>
                </div>
                `;
            }).join('');
            console.log('renderYourProgramsList: Rendered', programs.length, 'program cards');
        }

    } catch(err) {
        console.error('renderYourProgramsList: Error loading programs:', err);
        if (listContainer) listContainer.style.display = 'none';
        if (emptyState) emptyState.style.display = 'block';
    }
}

async function viewProgramDetails(programId) {
    // Show program details with options to activate, edit, or delete
    try {
        const user = window.currentUser;
        if (!user) return;

        const programs = window.savedProgramsCache || await dbHelpers.customPrograms.getAll(user.id);
        const program = programs.find(p => p.id === programId);
        if (!program) return;

        const schedule = program.weekly_schedule || [];
        const scheduleText = schedule.map(s => {
            if (!s.workout) return `${s.day}: Not set`;
            if (s.workout.type === 'rest') return `${s.day}: Rest Day`;
            return `${s.day}: ${s.workout.name}`;
        }).join('\n');

        const action = prompt(
            `${program.program_name}\n` +
            `Duration: ${program.duration_weeks} weeks\n` +
            `Status: ${program.is_active ? 'Active' : 'Inactive'}\n\n` +
            `Weekly Schedule:\n${scheduleText}\n\n` +
            `Options:\n` +
            `1 = ${program.is_active ? 'Deactivate' : 'Activate'}\n` +
            `2 = Delete\n` +
            `Cancel = Close`,
            ''
        );

        if (action === '1') {
            if (program.is_active) {
                await dbHelpers.customPrograms.deactivate(programId);
                alert('Program deactivated. Your calendar will use the default schedule.');
            } else {
                await dbHelpers.customPrograms.activate(user.id, programId);
                alert(`Program "${program.program_name}" activated! Your ${program.duration_weeks}-week program starts today.`);
            }
            renderYourProgramsList();
            if (typeof renderWeeklyCalendar === 'function') renderWeeklyCalendar();
            if (typeof renderMovementView === 'function') renderMovementView();
        } else if (action === '2') {
            if (confirm(`Are you sure you want to delete "${program.program_name}"? This cannot be undone.`)) {
                await dbHelpers.customPrograms.delete(programId);
                alert('Program deleted.');
                renderYourProgramsList();
                if (typeof renderWeeklyCalendar === 'function') renderWeeklyCalendar();
                if (typeof renderMovementView === 'function') renderMovementView();
            }
        }
    } catch (err) {
        console.error('viewProgramDetails: Error', err);
        alert('An error occurred. Please try again.');
    }
}

function renderYourWorkoutsLibrary(container) {
    console.log('renderYourWorkoutsLibrary: Starting...');
    if (typeof WORKOUT_LIBRARY === 'undefined') {
        console.warn('renderYourWorkoutsLibrary: WORKOUT_LIBRARY is undefined');
        container.innerHTML = '<div style="text-align: center; padding: 20px; color: var(--text-muted);">Workout library not available</div>';
        return;
    }

    const categories = Object.keys(WORKOUT_LIBRARY);
    const categoryIcons = {
        'gym': '🏋️',
        'yoga': '🧘',
        'bodyweight': '💪',
        'home': '🏠',
        'cardio': '🏃',
        'hiit': '⚡'
    };

    container.innerHTML = categories.map(categoryKey => {
        const category = WORKOUT_LIBRARY[categoryKey];
        const icon = categoryIcons[categoryKey] || category.icon || '💪';
        const name = category.name || categoryKey.charAt(0).toUpperCase() + categoryKey.slice(1);

        // Count total workouts in category
        let totalWorkouts = 0;
        if (category.subcategories) {
            Object.values(category.subcategories).forEach(sub => {
                if (sub.workouts) totalWorkouts += sub.workouts.length;
            });
        }

        return `
        <div onclick="openLibraryCategory('${categoryKey}')" style="background: white; border-radius: 16px; padding: 16px; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,0.05); border: 1px solid #f1f5f9; display: flex; align-items: center; gap: 12px;">
            <div style="width: 48px; height: 48px; background: linear-gradient(135deg, #f59e0b, #ef4444); border-radius: 12px; display: flex; align-items: center; justify-content: center; font-size: 1.5rem; flex-shrink: 0;">
                ${icon}
            </div>
            <div style="flex: 1; min-width: 0;">
                <div style="font-weight: 700; color: var(--text-main); font-size: 0.95rem; margin-bottom: 2px;">${name}</div>
                <div style="font-size: 0.8rem; color: var(--text-muted);">${totalWorkouts} workouts available</div>
            </div>
            <div style="color: #f59e0b; font-weight: 600; font-size: 0.8rem;">Browse →</div>
        </div>
        `;
    }).join('');
    console.log('renderYourWorkoutsLibrary: Rendered', categories.length, 'categories');
}

function viewWorkoutHistoryDetail(date) {
    // Navigate to progress view (now inside Movement tab)
    closeYourWorkouts();
    setTimeout(() => { if(typeof openProgressFromMovement === 'function') openProgressFromMovement(); }, 100);
}
