(function() {
    var ADMIN_BACKUP_KEY = '_admin_ls_backup';
    var isViewAs = new URLSearchParams(window.location.search).get('view_as');

    // All user-specific localStorage keys that must be isolated
    var USER_KEYS = [
        'userProfile', 'dashboardInitialized',
        'fitgotchi_model_src', 'fitgotchi_camera_orbit', 'fitgotchi_fov', 'fitgotchi_scale',
        'fitgotchi_level', 'fitgotchi_rank', 'fitgotchi_xp_text', 'fitgotchi_xp_percent', 'fitgotchi_streak',
        'profile_photo', 'userGender', 'pbb_user_gender_owner_id', 'userThemePreference', 'dietaryPreference',
        'pbb_water_goal_ml', 'weighInDoneCardDismissedDate', 'quizDoneCardDismissedDate',
        'dailyQuizLessonToday', 'progressPhotoDoneCardDismissedDate', 'mealTipCardDismissedDate',
        'workoutTrendCardDismissedDate', 'movementTrendCardDismissedDate', 'myCurrentWorkout',
        'myCurrentWorkoutId', 'weightUnitPreference', 'lastWellnessCheck', 'pbb_points_data',
        'pbb_points_level', 'onboardingComplete', 'program_start_date',
        'battleStats', 'unallocatedStatPoints', 'previousLifetimePoints', 'pendingLevelUpCelebration',
        'selectedBackground', 'cachedNutritionStreak', 'cachedNutritionData', 'myChatStats', 'plant_based_learning_progress',
        'customPBSlots', 'pbSlotsMigratedV2'
    ];

    if (isViewAs) {
        // A client preview may coexist with the coach dashboard in another
        // tab. Keep all application state in this document except SDK auth.
        // A direct admin preview never submits client changes. Preserve the
        // real SDK refresh and the explicit read-only preview endpoints.
        var fetchAsAdmin = window.fetch.bind(window);
        window.fetch = function(input,options) {
            var method = (options?.method || input.method || 'GET').toUpperCase();
            if (window.isAdminViewing && !['GET','HEAD'].includes(method)) {
                var path = new URL(input.url || input,location.href).pathname;
                var allowed = method === 'POST' && (
                    path === '/auth/v1/token' || path === '/.netlify/functions/admin-member-preview' ||
                    /^\/rest\/v1\/rpc\/(get_network_active_stories|get_bulk_comment_counts|get_story_reactions|get_story_comments|get_learning_summary)$/.test(path)
                );
                if (!allowed) return Promise.resolve(Response.json({message:'Read-only account preview'},{status:403}));
            }
            return fetchAsAdmin(input,options);
        };
        var store = window.localStorage;
        var authKey = 'sb-hzapaorxqboevxnumxkv-auth-token';
        function memoryStorage(auth) {
            var values = new Map();
            return {
                get length() { return values.size; },
                key: function(i) { return Array.from(values.keys())[i] || null; },
                getItem: function(k) { return auth && k === authKey ? store.getItem(k) : values.get(k) ?? null; },
                setItem: function(k,v) { if (auth && k === authKey) store.setItem(k,v); else values.set(k,String(v)); },
                removeItem: function(k) { if (auth && k === authKey) store.removeItem(k); else values.delete(k); },
                clear: function() { values.clear(); }
            };
        }
        Object.defineProperty(window,'localStorage',{value:memoryStorage(true)});
        Object.defineProperty(window,'sessionStorage',{value:memoryStorage(false)});
        localStorage.setItem('pwa_banner_dismissed_v2','true');
        var theme = store.getItem('userThemePreference');
        if (theme) localStorage.setItem('userThemePreference',theme);
        // Dashboard overlays normally add history entries. Never leave a
        // browsable stack of the viewed account behind after returning.
        history.pushState = history.replaceState.bind(history);
        window.addEventListener('pageshow',function(e) {
            if (e.persisted) location.replace('/dashboard.html');
        });
    } else if (localStorage.getItem(ADMIN_BACKUP_KEY)) {
        // RETURNING from view-as mode: restore admin's localStorage
        try {
            var backup = JSON.parse(localStorage.getItem(ADMIN_BACKUP_KEY));
            // Clear any viewed-user data that may have been written
            USER_KEYS.forEach(function(k) { localStorage.removeItem(k); });
            // Restore admin's original values
            Object.keys(backup).forEach(function(k) {
                localStorage.setItem(k, backup[k]);
            });
        } catch (e) { /* ignore parse errors */ }
        localStorage.removeItem(ADMIN_BACKUP_KEY);
    }
})();
