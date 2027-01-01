let customWorkoutSelection = [];
const reportedSets = new WeakMap();
function builderReport(name) {
    if (window.isAdminViewing || window.currentUser?.id !== '00a6605e-8edb-4917-85ba-24a23f179059') return;
    return reportedSets.get(customWorkoutSelection)?.get(name);
}
function addBuilderReport(fields) {
    const {name,sets,reps,kg} = fields;
    if (!reportedSets.has(customWorkoutSelection)) reportedSets.set(customWorkoutSelection,new Map());
    const records = reportedSets.get(customWorkoutSelection);
    if (!records.has(name)) records.set(name,[]);
    const rows = records.get(name);
    rows.push(...Array.from({length:sets},()=>({reps,kg})));
    addCustomExerciseToBuilderSelection(name);
    return name + ' · ' + sets + ' × ' + reps + (kg == null ? '' : ' at ' + kg + ' kg') +
        ' added. Tap Start to review all ' + rows.length + ' sets.';
}

if (typeof window.pbbEnsureWorkoutRuntimeReady !== 'function') {
    window.pbbEnsureWorkoutRuntimeReady = function(requiredFunctions, options = {}) {
        const timeoutMs = options.timeoutMs || 20000;
        const startedAt = Date.now();
        const required = Array.isArray(requiredFunctions) ? requiredFunctions : [];

        const waitForFunctions = () => new Promise((resolve, reject) => {
            const check = () => {
                const missing = required.filter(name => typeof window[name] !== 'function');
                if (missing.length === 0) {
                    resolve(true);
                    return;
                }

                if (Date.now() - startedAt >= timeoutMs) {
                    reject(new Error(`Workout runtime not ready: ${missing.join(', ')}`));
                    return;
                }

                setTimeout(check, 50);
            };

            check();
        });

        const loaders = [];
        if (required.includes('findVideoMatch') && typeof window.findVideoMatch !== 'function' && typeof window.ensureVideoLogicScript === 'function') {
            loaders.push(window.ensureVideoLogicScript());
        }
        if (typeof window.pbbEnsureWorkoutDashboardRuntimeScript === 'function') {
            loaders.push(window.pbbEnsureWorkoutDashboardRuntimeScript());
        }

        if (loaders.length === 0) return waitForFunctions();
        return Promise.all(loaders).then(waitForFunctions);
    };
}

if (typeof window.pbbEnsureWorkoutDashboardRuntimeScript !== 'function') {
    window.pbbEnsureWorkoutDashboardRuntimeScript = function() {
        const required = [
            'normalizeHistoryCache',
            'preloadExerciseNotes',
            'formatPreviousWorkoutSummary',
            'getPreviousWorkoutSummary',
            'getExerciseNotesHtml',
            'setupVolumeTracking',
            'startWorkoutTimer',
            'pushNavigationState',
            'showLastVolumePopup'
        ];
        const isReady = () => required.every(name => typeof window[name] === 'function');
        if (isReady()) return Promise.resolve(true);
        if (window._pbbWorkoutDashboardRuntimePromise) return window._pbbWorkoutDashboardRuntimePromise;

        window._pbbWorkoutDashboardRuntimePromise = new Promise((resolve, reject) => {
            const src = 'js/dashboard/dashboard-script-5-initialize_stripe_for_inapp_pu.js?v=20261223-parallel-schedule';
            const startedAt = Date.now();
            let settled = false;

            const finishIfReady = () => {
                if (settled) return true;
                if (isReady()) {
                    settled = true;
                    resolve(true);
                    return true;
                }
                return false;
            };

            const poll = () => {
                if (finishIfReady()) return;
                if (Date.now() - startedAt > 20000) {
                    settled = true;
                    reject(new Error('Workout dashboard runtime script did not become ready'));
                    return;
                }
                setTimeout(poll, 50);
            };

            const attach = (script) => {
                script.addEventListener('load', finishIfReady, { once: true });
                script.addEventListener('error', () => {
                    if (!settled) {
                        settled = true;
                        reject(new Error('Workout dashboard runtime script failed to load'));
                    }
                }, { once: true });
                poll();
            };

            const existing = Array.from(document.scripts).find(script => (script.src || '').includes('dashboard-script-5-initialize_stripe_for_inapp_pu.js'));
            if (existing) {
                attach(existing);
                return;
            }

            const script = document.createElement('script');
            script.src = src;
            attach(script);
            document.head.appendChild(script);
        }).catch(error => {
            window._pbbWorkoutDashboardRuntimePromise = null;
            throw error;
        });

        return window._pbbWorkoutDashboardRuntimePromise;
    };
}

if (typeof window.pbbNotifyWorkoutRuntimeStillLoading !== 'function') {
    window.pbbNotifyWorkoutRuntimeStillLoading = function(error) {
        console.error('Workout runtime is still loading:', error);
        alert('Workout is still loading. Give it a few seconds and tap Start again.');
    };
}

function setBuilderLibraryStatus(html) {
    const list = document.getElementById('builder-library-list');
    if (list) list.innerHTML = html;
}

function hasExerciseVideoLibrary() {
    return typeof EXERCISE_VIDEOS !== 'undefined' && Object.keys(EXERCISE_VIDEOS || {}).length > 0;
}

function loadBuilderScriptOnce(src, isReady) {
    if (isReady()) return Promise.resolve();
    const key = `pbb_loader_${src.replace(/[^a-z0-9]/gi, '_')}`;
    if (window[key]) return window[key];

    window[key] = new Promise((resolve, reject) => {
        const finishIfReady = () => {
            if (isReady()) {
                resolve();
                return true;
            }
            return false;
        };

        const appendScript = () => {
            const script = document.createElement('script');
            script.src = `${src}${src.includes('?') ? '&' : '?'}builder_load=${Date.now()}`;
            script.onload = () => finishIfReady() || reject(new Error(`${src} loaded but data was not available`));
            script.onerror = () => reject(new Error(`Could not load ${src}`));
            document.head.appendChild(script);
        };

        const existing = Array.from(document.scripts).find(script => (script.src || '').includes(src));
        if (existing) {
            existing.addEventListener('load', () => finishIfReady() || appendScript(), { once: true });
            existing.addEventListener('error', appendScript, { once: true });
            setTimeout(() => finishIfReady() || appendScript(), 2500);
            return;
        }

        appendScript();
    });

    return window[key];
}

async function ensureWorkoutBuilderExerciseLibrary() {
    if (hasExerciseVideoLibrary()) return true;

    setBuilderLibraryStatus(`
        <div style="padding:22px; text-align:center; color:#475569; background:#f8fafc; border-radius:16px; border:1px solid #e2e8f0;">
            <strong style="display:block; color:#0f172a; margin-bottom:6px;">Loading exercises...</strong>
            <div style="font-size:0.85rem;">Give it a moment, this can take a few seconds on iPhone.</div>
        </div>`);

    try {
        if (typeof window.ensureBalanceExerciseCatalog === 'function') await window.ensureBalanceExerciseCatalog();
        else await loadBuilderScriptOnce('exercise_videos.js', hasExerciseVideoLibrary);
        return true;
    } catch (err) {
        console.error('Workout builder exercise library failed to load:', err);
        setBuilderLibraryStatus(`
            <div style="padding:22px; text-align:center; color:#991b1b; background:#fef2f2; border-radius:16px; border:1px solid #fecaca;">
                <strong style="display:block; margin-bottom:6px;">Exercises did not load</strong>
                <div style="font-size:0.85rem; margin-bottom:14px;">Check your connection and try again.</div>
                <button onclick="ensureWorkoutBuilderExerciseLibrary().then(() => filterExerciseLibrary(document.getElementById('builder-search')?.value || ''))" style="border:none; background:#dc2626; color:white; padding:10px 16px; border-radius:12px; font-weight:800;">Retry</button>
            </div>`);
        return false;
    }
}

async function openWorkoutBuilder() {
    customWorkoutSelection = []; // Reset on open
    window.currentBuilderWorkoutName = null;
    window.balanceMasterBuilderReturn = null;
    const nameField = document.getElementById('builder-workout-name');
    if (nameField) nameField.value = '';
    window.builderLimit = 50;
    const search = document.getElementById('builder-search');
    if (search) search.value = '';
    updateBuilderUI();
    if (typeof hideAllAppViews === 'function') hideAllAppViews();
    const builderView = document.getElementById('view-workout-builder');
    if (!builderView) {
        console.error('Workout builder view element not found');
        return;
    }
    builderView.style.display = 'block';
    const bottomNav = document.querySelector('.bottom-nav');
    if (bottomNav) bottomNav.style.display = 'none';

    // Push navigation state for Android back button
    if (typeof pushNavigationState === 'function') {
        pushNavigationState('view-workout-builder', () => switchAppTab('movement-tab'));
    }

    if (await ensureWorkoutBuilderExerciseLibrary()) {
        filterExerciseLibrary('');
        if (window.currentUser?.id === '00a6605e-8edb-4917-85ba-24a23f179059' && !window.isAdminViewing) {
            import('./workout-report.js?v=1').then(()=>window.BalanceReports.mountBuilderTalk(builderView,addBuilderReport))
                .catch(()=>{}); // Manual builder remains available without the private pilot.
        }
    }
}

function exerciseSearchTermMatches(keyLower, term, terms) {
    if (keyLower.includes(term)) return true;
    if (term === 'hip' && terms.some(t => t.includes('abduct') || t.includes('adduct'))) {
        return keyLower.includes('abduct') || keyLower.includes('adduct');
    }
    return false;
}

function filterExerciseLibrary(query) {
    const list = document.getElementById('builder-library-list');
    if (!list) {
        console.error("Builder library list element not found!");
        return;
    }
    list.innerHTML = '';

    // Safety check for library loading
    if (typeof EXERCISE_VIDEOS === 'undefined') {
        ensureWorkoutBuilderExerciseLibrary().then((ready) => {
            if (ready) filterExerciseLibrary(document.getElementById('builder-search')?.value || '');
        });
        return;
    }

    // Global or scoped state for pagination
    if(typeof window.builderLimit === 'undefined') window.builderLimit = 50;

    const terms = query.toLowerCase().split(' ').filter(t => t);

    const allKeys = Object.keys(EXERCISE_VIDEOS);
    if (allKeys.length === 0) {
        list.innerHTML = '<div style="padding:20px; text-align:center;">Library is empty.</div>';
        return;
    }

    // 1. Gather matches from the search query only.
    const matchedKeys = [];
    for (let key of allKeys) {
        const keyLower = key.toLowerCase();

        // Check search query
        let matchesQuery = true;
        if (terms.length > 0) {
            for (let term of terms) {
                if (!exerciseSearchTermMatches(keyLower, term, terms)) {
                    matchesQuery = false;
                    break;
                }
            }
        }

        if (matchesQuery) {
            matchedKeys.push(key);
        }
    }

    // 2. Sort by relevance score if there's a search query
    if (terms.length > 0) {
        matchedKeys.sort((a, b) => {
            const scoreA = scoreExerciseMatch(a, terms, query);
            const scoreB = scoreExerciseMatch(b, terms, query);
            return scoreB - scoreA;
        });
    }

    // 3. Render Selection
    const keysToRender = matchedKeys.slice(0, window.builderLimit);

    keysToRender.forEach(key => {
        const isSelected = customWorkoutSelection.includes(key);
        const div = document.createElement('div');
        div.style.cssText = `background:white; border:1px solid ${isSelected ? 'var(--primary)' : '#f1f5f9'}; padding:15px; border-radius:16px; display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; min-height:60px;`;
        if(isSelected) div.style.background = '#f0fdf4';

        div.innerHTML = `
            <div style="font-weight:600; font-size:0.95rem; color:var(--text-main); flex:1; padding-right:10px;">${key}</div>
            <button onclick="toggleBuilderItem(this, '${key.replace(/'/g, "\\'")}')" style="width:32px; height:32px; border-radius:50%; border:none; background:${isSelected ? 'var(--primary)' : '#f1f5f9'}; color:${isSelected ? 'white' : '#94a3b8'}; display:flex; align-items:center; justify-content:center; cursor:pointer;">
                ${isSelected ? '✓' : '+'}
            </button>
        `;
        list.appendChild(div);
    });

    // 4. Load More Button
    if (matchedKeys.length > window.builderLimit) {
        const moreDiv = document.createElement('div');
        moreDiv.innerHTML = `<button onclick="window.builderLimit += 50; filterExerciseLibrary(document.getElementById('builder-search').value)" style="width:100%; padding:15px; border:none; background:#f1f5f9; color:var(--text-muted); font-weight:600; border-radius:12px; cursor:pointer;">Load More (${matchedKeys.length - window.builderLimit} remaining)</button>`;
        list.appendChild(moreDiv);
    }

    if (matchedKeys.length === 0) {
        list.innerHTML = '<div style="text-align:center; padding:40px; color:var(--text-muted);">No exercises found</div>';
    }
}

function toggleBuilderItem(btn, key) {
    const index = customWorkoutSelection.indexOf(key);
    const parent = btn.parentElement;
    
    if (index > -1) {
        reportedSets.get(customWorkoutSelection)?.delete(key);
        customWorkoutSelection.splice(index, 1);
        parent.style.borderColor = '#f1f5f9';
        parent.style.background = 'white';
        btn.style.background = '#f1f5f9';
        btn.style.color = '#94a3b8';
        btn.innerHTML = '+';
    } else {
        customWorkoutSelection.push(key);
        parent.style.borderColor = 'var(--primary)';
        parent.style.background = '#f0fdf4';
        btn.style.background = 'var(--primary)';
        btn.style.color = 'white';
        btn.innerHTML = '✓';
    }
    updateBuilderUI();
}

function addCustomExerciseToBuilderSelection(exerciseName) {
    if (!exerciseName) return false;

    if (typeof EXERCISE_VIDEOS !== 'undefined' && !Object.prototype.hasOwnProperty.call(EXERCISE_VIDEOS, exerciseName)) {
        EXERCISE_VIDEOS[exerciseName] = '';
    }

    if (!customWorkoutSelection.includes(exerciseName)) {
        customWorkoutSelection.push(exerciseName);
    }

    const search = document.getElementById('builder-search');
    if (search) search.value = exerciseName;

    updateBuilderUI();
    filterExerciseLibrary(exerciseName);
    return true;
}

window.addCustomExerciseToBuilderSelection = addCustomExerciseToBuilderSelection;

function updateBuilderUI() {
    const floatAction = document.getElementById('builder-floating-action');
    const countSpan = document.getElementById('builder-count');
    if (!floatAction || !countSpan) return;
    
    if (customWorkoutSelection.length > 0) {
        floatAction.style.display = 'block';
        countSpan.innerText = customWorkoutSelection.length;
    } else {
        floatAction.style.display = 'none';
    }
}

async function startCustomBuilderWorkout() {
    if (customWorkoutSelection.length === 0) return;
    if (window._pbbStartingCustomBuilderWorkout) return;
    window._pbbStartingCustomBuilderWorkout = true;

    try {
        try {
            await window.pbbEnsureWorkoutRuntimeReady([
                'normalizeHistoryCache',
                'preloadWorkoutHistoryForExercises',
                'preloadExerciseNotes',
                'findVideoMatch',
                'formatPreviousWorkoutSummary',
                'getPreviousWorkoutSummary',
                'getExerciseNotesHtml',
                'createExerciseVideoBlockHtml',
                'setupVolumeTracking',
                'hideAllAppViews',
                'startWorkoutTimer',
                'pushNavigationState',
                'showLastVolumePopup'
            ]);
        } catch (error) {
            window.pbbNotifyWorkoutRuntimeStillLoading(error);
            return;
        }

        // Reuse name if already set by the SAVE button, otherwise prompt once
        const workoutName = (document.getElementById('builder-workout-name')?.value || window.currentBuilderWorkoutName || '').trim();
        if (!workoutName) { showToast('Give your workout a name first.','info'); document.getElementById('builder-workout-name')?.focus(); return; }
        window.currentBuilderWorkoutName = workoutName;

        // Auto-save the workout to database
        const user = window.currentUser;
        if (user) {
            try {
                const savedWorkout = await dbHelpers.workouts.saveCustomWorkout(user.id, workoutName, {
                    exercises: customWorkoutSelection,
                    date: new Date().toISOString()
                });
                // Track the workout ID so any added exercises get saved back
                window.currentCustomWorkoutId = savedWorkout?.id || null;
                window.currentWorkoutName = workoutName;
                // Refresh the cache
                const savedWorkouts = await dbHelpers.workouts.getCustomWorkouts(user.id);
                window.savedWorkoutsCache = savedWorkouts;
                if (typeof window.refreshWeeklyGoalsCard === 'function') {
                    window.refreshWeeklyGoalsCard();
                }
                await preloadWorkoutHistoryForExercises(user.id, customWorkoutSelection);
            } catch(e) {
                console.error("Failed to auto-save workout:", e);
                window.currentCustomWorkoutId = null;
            }
        }

        // Preload personal bests and exercise notes for all exercises in this workout
        if (user) {
            try {
                window.personalBestsCache = await dbHelpers.personalBests.getForExercises(user.id, customWorkoutSelection);
            } catch(e) { console.error("Failed to load personal bests", e); window.personalBestsCache = {}; }
            await preloadExerciseNotes(customWorkoutSelection);
        }

        // Construct a dynamic workout object
        const customWorkout = {
            title: workoutName,
            name: workoutName,
            description: 'Your personalized session',
            exercises: customWorkoutSelection.map(key => ({
                name: key,
                sets: builderReport(key)?.length || (window._coachExerciseSetCounts && window._coachExerciseSetCounts[key]) || 3,
                reps: '12',
                videoUrl: '', // Will be looked up
                desc: ''
            }))
        };

        // Clear coach set counts after building the workout so they don't leak into future non-coach sessions
        window._coachExerciseSetCounts = null;

        // Hijack the player
        document.getElementById('workout-player-title').innerText = customWorkout.title;
        document.getElementById('workout-player-goal').innerText = customWorkout.description;

        const list = document.getElementById('workout-exercises-list');
        list.innerHTML = '';

        customWorkout.exercises.forEach((ex, idx) => {
            const card = document.createElement('div');
            card.className = 'exercise-logger-card'; // Required for addWorkoutSet to find parent
            card.setAttribute('data-exercise-name', ex.name);
            card.setAttribute('data-is-user-added', 'false');
            card.style.cssText = "background:white; border-radius:24px; box-shadow:0 10px 30px rgba(0,0,0,0.05); margin-bottom:25px; overflow:hidden; border:1px solid #f1f5f9;";

            const videoUrl = findVideoMatch(ex.name);
            const previousSummaryHtml = formatPreviousWorkoutSummary(ex.name);
            const previousSummary = getPreviousWorkoutSummary(ex.name);
            const escapedName = ex.name.replace(/'/g, "\\'");

            card.innerHTML = `
            <div style="padding: 15px; background: #f8fafc; border-bottom: 1px solid #e2e8f0;">
                <h3 style="margin: 0 0 5px 0; font-size: 1.05rem; font-weight: 700; color: var(--text-main);">${ex.name}</h3>
                <div style="color: var(--text-muted); font-size: 0.85rem;">Custom Exercise</div>
                ${previousSummaryHtml}
            </div>

            ${getExerciseNotesHtml(ex.name)}

            ${videoUrl ? createExerciseVideoBlockHtml(videoUrl, ex.name) : ''}

            <!-- Volume Tracker -->
            <div class="volume-display" style="display: flex; justify-content: space-between; align-items: center; padding: 10px 15px; background: linear-gradient(135deg, #fefce8 0%, #fef9c3 100%); border-bottom: 1px solid #fef08a;">
                <div style="display: flex; align-items: center; gap: 8px;">
                    <svg viewBox="0 0 24 24" style="width: 18px; height: 18px; fill: #ca8a04;"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-5 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z"/></svg>
                    <span style="font-size: 0.75rem; font-weight: 700; color: #a16207; text-transform: uppercase;">Volume</span>
                </div>
                <div style="text-align: right;">
                    <div class="volume-value" style="font-size: 1rem; font-weight: 800; color: #854d0e;">0 kg</div>
                    <div class="volume-comparison" style="font-size: 0.7rem; font-weight: 600;">${previousSummary && previousSummary.totalVolume > 0 ? `<span style="color: #94a3b8;">Last: ${previousSummary.totalVolume.toLocaleString()} kg — beat it!</span>` : '<span style="color: #94a3b8;">Enter weight & reps</span>'}</div>
                </div>
                <div class="volume-progress-container" style="display: ${previousSummary && previousSummary.totalVolume > 0 ? 'block' : 'none'}; margin-top: 8px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                        <span class="volume-target-label" style="font-size: 0.65rem; font-weight: 600; color: #a16207;">Target: ${previousSummary && previousSummary.totalVolume > 0 ? previousSummary.totalVolume.toLocaleString() + ' kg' : '—'}</span>
                        <span class="volume-percentage" style="font-size: 0.65rem; font-weight: 700; color: #a16207;">0%</span>
                    </div>
                    <div style="height: 6px; background: #fef08a; border-radius: 3px; overflow: hidden;">
                        <div class="volume-progress-bar" style="height: 100%; width: 0%; background: #ca8a04; border-radius: 3px; transition: width 0.3s ease, background 0.3s ease;"></div>
                    </div>
                </div>
            </div>

            <div style="display:grid; grid-template-columns:40px 1fr 1fr 1fr 32px 32px; gap:8px; padding:10px 15px 0 15px; font-size:0.7rem; color:#94a3b8; font-weight:800; text-transform:uppercase; letter-spacing:0.5px; text-align:center;">
                <div>Set</div><div>Time</div><div>Reps</div><div>Kg</div><div></div><div></div>
            </div>

            <div class="sets-list-container">
                ${(() => {
                    const spoken = builderReport(ex.name);
                    const numSets = spoken?.length || (previousSummary && previousSummary.setCount > 0 ? previousSummary.setCount : ex.sets);
                    return Array.from({length: numSets}, (_, setIdx) => {
                        const prevSet = spoken?.[setIdx] || previousSummary?.sets?.[setIdx];
                        const prefillKg = prevSet && prevSet.kg && prevSet.kg !== '0' && prevSet.kg !== '' ? prevSet.kg : '';
                        const prefillReps = prevSet && prevSet.reps ? prevSet.reps : '';
                        const hasPrefill = prefillKg || prefillReps;
                        return `
                        <div class="set-wrapper${spoken ? ' workout-focus-set-complete' : ''}"${!spoken && hasPrefill ? ' data-prefilled="true"' : ''}>
                            <div class="workout-set-row" style="display: grid; grid-template-columns: 40px 1fr 1fr 1fr 32px 32px; gap: 8px; align-items: center; padding: 10px 15px; border-top: 1px solid #f8fafc;">
                                <div class="set-number" style="font-weight: 800; color: #94a3b8; font-size: 0.85rem; text-align: center;">${setIdx + 1}</div>
                                <input type="text" class="input-time" placeholder="-" data-exercise="${ex.name}" data-set="${setIdx + 1}" data-field="time" style="width:100%; border: none; background: #f8fafc; border-radius: 8px; padding: 10px 5px; text-align: center; font-weight: 700; color: var(--text-main); font-size: 0.9rem;">
                                <input type="text" class="input-reps" placeholder="Reps" value="${prefillReps}" data-exercise="${ex.name}" data-set="${setIdx + 1}" data-field="reps" style="width:100%; border: none; background: #f8fafc; border-radius: 8px; padding: 10px 5px; text-align: center; font-weight: 700; color: var(--text-main); font-size: 0.9rem;">
                                <input type="text" class="input-kg" placeholder="Kg" value="${prefillKg}" data-exercise="${ex.name}" data-set="${setIdx + 1}" data-field="weight" style="width:100%; border: none; background: #f8fafc; border-radius: 8px; padding: 10px 5px; text-align: center; font-weight: 700; color: var(--text-main); font-size: 0.9rem;">
                                <button class="drop-set-toggle" onclick="toggleDropSet(this)" title="Toggle Drop Set">DS</button>
                                <button class="delete-set-btn" onclick="deleteSetRow(this)" title="Delete Set" style="width:32px; height:32px; border:none; background:transparent; color:#ef4444; cursor:pointer; border-radius:8px; display:flex; align-items:center; justify-content:center; transition:background 0.2s;"><svg viewBox="0 0 24 24" style="width:16px; height:16px; fill:currentColor;"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg></button>
                            </div>
                            <div class="drop-set-container">
                                <div class="drop-set-inputs">
                                    <div class="drop-set-row">
                                        <div class="drop-indicator">↓1</div>
                                        <input type="text" class="drop-reps" placeholder="Reps">
                                        <input type="text" class="drop-kg" placeholder="Kg">
                                        <button class="drop-add-btn" onclick="addDropRow(this)">+</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    `}).join('');
                })()}
            </div>

            <div style="padding:15px; border-top:1px solid #f8fafc;">
                <button onclick="addWorkoutSet(this, '${ex.name.replace(/'/g, "\\'")}', false)" style="width:100%; background:transparent; border:2px dashed #e2e8f0; color:#94a3b8; font-weight:700; font-size:0.8rem; padding:12px; border-radius:12px; cursor:pointer;">+ ADD SET</button>
            </div>
        `;
            list.appendChild(card);

            // Setup volume tracking for this card
            setupVolumeTracking(card);
        });

        hideAllAppViews();
        document.getElementById('view-active-workout').style.display = 'block';
        if (typeof ensureWorkoutAddExerciseVideoButton === 'function') {
            ensureWorkoutAddExerciseVideoButton();
        }
        startWorkoutTimer();
        if (customWorkoutSelection.some(builderReport)) window.backupWorkoutData?.();

        // Push navigation state for Android back button
        pushNavigationState('view-active-workout', () => quitWorkout());

        // Show total volume popup and tracker
        showLastVolumePopup();
    } finally {
        window._pbbStartingCustomBuilderWorkout = false;
    }

}
