(function (root) {
    'use strict';

    const STORAGE_KEY = 'pbb_workout_player_view_v1';
    function normalizeMode(value) {
        return value === 'list' ? 'list' : 'swipe';
    }

    function isEligibleUser(user) {
        return !!(user && user.id);
    }

    function isFocusPilotUser(user) {
        return isEligibleUser(user);
    }

    function clampIndex(index, count) {
        if (!Number.isFinite(index) || count <= 0) return 0;
        return Math.min(Math.max(Math.trunc(index), 0), count - 1);
    }

    const exported = {
        normalizeMode,
        isEligibleUser,
        isFocusPilotUser,
        clampIndex
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = exported;
    }

    if (!root || !root.document) return;

    const document = root.document;
    let currentIndex = 0;
    let currentWorkoutKey = null;
    let touchStart = null;
    let syncQueued = false;
    let focusMenuOpen = false;

    function getView() {
        return document.getElementById('view-active-workout');
    }

    function getContainer() {
        return document.getElementById('workout-exercises-list');
    }

    function getCards() {
        const container = getContainer();
        return container ? Array.from(container.querySelectorAll(':scope > .exercise-logger-card')) : [];
    }

    function readMode() {
        try {
            return normalizeMode(root.localStorage.getItem(STORAGE_KEY));
        } catch (error) {
            return 'swipe';
        }
    }

    function writeMode(mode) {
        try {
            root.localStorage.setItem(STORAGE_KEY, normalizeMode(mode));
        } catch (error) {
            // The player still works when storage is unavailable.
        }
    }

    function addStyles() {
        if (document.getElementById('pbb-workout-swipe-player-styles')) return;
        const style = document.createElement('style');
        style.id = 'pbb-workout-swipe-player-styles';
        style.textContent = `
            #view-active-workout {
                --workout-swipe-surface: #ffffff;
                --workout-swipe-soft: #f7f3e9;
                --workout-swipe-border: #e7dcc2;
                --workout-swipe-text: #171717;
                --workout-swipe-muted: #665f53;
                --workout-swipe-accent: #a8791f;
            }
            #workout-player-experiment-controls,
            #workout-swipe-actions,
            #workout-swipe-pager { display: none; }
            #view-active-workout.workout-player-enabled #workout-player-experiment-controls {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                margin: 4px 0 16px;
                padding: 8px 9px 8px 12px;
                border: 1px solid var(--workout-swipe-border);
                border-radius: 14px;
                background: var(--workout-swipe-surface);
                color: var(--workout-swipe-text);
                -webkit-text-fill-color: var(--workout-swipe-text);
                box-shadow: 0 5px 18px rgba(15,23,42,.05);
            }
            .workout-player-experiment-label {
                font-size: .74rem;
                font-weight: 850;
                letter-spacing: .02em;
            }
            .workout-player-mode-switch {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 3px;
                min-width: 148px;
                padding: 3px;
                border-radius: 11px;
                background: var(--workout-swipe-soft);
            }
            .workout-player-mode-switch button {
                min-height: 38px;
                padding: 7px 13px;
                border: 0;
                border-radius: 8px;
                background: transparent;
                color: var(--workout-swipe-muted);
                -webkit-text-fill-color: var(--workout-swipe-muted);
                font: inherit;
                font-size: .76rem;
                font-weight: 850;
                cursor: pointer;
            }
            .workout-player-mode-switch button[aria-pressed="true"] {
                background: var(--workout-swipe-text);
                color: var(--workout-swipe-surface);
                -webkit-text-fill-color: var(--workout-swipe-surface);
                box-shadow: 0 3px 10px rgba(15,23,42,.18);
            }
            #view-active-workout.workout-player-enabled #workout-form-check-top-btn,
            #view-active-workout.workout-player-enabled #workout-share-set-btn,
            #view-active-workout.workout-player-enabled #workout-add-exercise-video-btn,
            #view-active-workout.workout-player-enabled #workout-add-existing-wrap {
                display: none !important;
            }
            #view-active-workout.workout-player-enabled #workout-swipe-actions {
                display: grid;
                grid-template-columns: repeat(4, minmax(0, 1fr));
                gap: 7px;
                margin: 0 0 13px;
            }
            .workout-swipe-action {
                min-width: 0;
                min-height: 58px;
                padding: 8px 4px;
                border: 1px solid var(--workout-swipe-border);
                border-radius: 13px;
                background: var(--workout-swipe-surface);
                color: var(--workout-swipe-text);
                -webkit-text-fill-color: var(--workout-swipe-text);
                box-shadow: 0 4px 14px rgba(15,23,42,.05);
                font: inherit;
                font-size: .64rem;
                line-height: 1.12;
                font-weight: 800;
                cursor: pointer;
            }
            .workout-swipe-action-icon {
                display: block;
                margin: 0 auto 5px;
                color: var(--workout-swipe-accent);
                -webkit-text-fill-color: var(--workout-swipe-accent);
                font-size: 1.05rem;
                line-height: 1;
            }
            #view-active-workout.workout-swipe-mode #workout-swipe-pager {
                display: grid;
                grid-template-columns: 48px 1fr 48px;
                align-items: center;
                gap: 9px;
                margin: 0 0 11px;
            }
            .workout-swipe-nav {
                width: 48px;
                min-height: 48px;
                border: 1px solid var(--workout-swipe-border);
                border-radius: 14px;
                background: var(--workout-swipe-surface);
                color: var(--workout-swipe-text);
                -webkit-text-fill-color: var(--workout-swipe-text);
                font-size: 1.25rem;
                font-weight: 900;
                cursor: pointer;
            }
            .workout-swipe-nav:disabled { opacity: .35; cursor: default; }
            .workout-swipe-progress { min-width: 0; text-align: center; }
            #workout-swipe-count {
                display: block;
                color: var(--workout-swipe-text);
                -webkit-text-fill-color: var(--workout-swipe-text);
                font-size: .77rem;
                font-weight: 900;
            }
            #workout-swipe-hint {
                display: block;
                margin-top: 2px;
                color: var(--workout-swipe-muted);
                -webkit-text-fill-color: var(--workout-swipe-muted);
                font-size: .64rem;
                font-weight: 650;
            }
            #workout-swipe-dots {
                display: flex;
                justify-content: center;
                gap: 4px;
                margin-top: 6px;
            }
            .workout-swipe-dot {
                width: 5px;
                height: 5px;
                border-radius: 999px;
                background: var(--workout-swipe-border);
            }
            .workout-swipe-dot.is-active { width: 16px; background: var(--workout-swipe-accent); }
            #view-active-workout.workout-swipe-mode #workout-exercises-list > .exercise-logger-card:not(.workout-swipe-active) {
                display: none !important;
            }
            #view-active-workout.workout-swipe-mode #workout-exercises-list > .exercise-logger-card.workout-swipe-active {
                display: block !important;
                margin-bottom: 12px !important;
                border-color: var(--workout-swipe-border) !important;
                box-shadow: 0 12px 34px rgba(15,23,42,.10) !important;
                animation: workoutSwipeCardIn .18s ease-out;
            }
            .workout-swipe-prescription {
                display: none;
                flex-wrap: wrap;
                gap: 6px;
                margin-top: 10px;
            }
            #view-active-workout.workout-swipe-mode .workout-swipe-prescription { display: flex; }
            .workout-swipe-prescription span {
                padding: 6px 9px;
                border: 1px solid var(--workout-swipe-border);
                border-radius: 999px;
                background: var(--workout-swipe-soft);
                color: var(--workout-swipe-text);
                -webkit-text-fill-color: var(--workout-swipe-text);
                font-size: .7rem;
                font-weight: 850;
            }
            #view-active-workout.workout-swipe-mode .workout-swipe-active .workout-exercise-tip:not(:empty) {
                margin-top: 9px;
                padding: 10px 11px;
                border-left: 3px solid var(--workout-swipe-accent);
                border-radius: 0 9px 9px 0;
                background: var(--workout-swipe-soft);
                color: var(--workout-swipe-muted) !important;
                -webkit-text-fill-color: var(--workout-swipe-muted) !important;
                line-height: 1.4;
            }
            #view-active-workout.workout-swipe-mode .workout-swipe-active .workout-exercise-tip:not(:empty)::before {
                content: 'Tip';
                display: block;
                margin-bottom: 3px;
                color: var(--workout-swipe-text);
                -webkit-text-fill-color: var(--workout-swipe-text);
                font-size: .64rem;
                font-weight: 900;
                letter-spacing: .06em;
                text-transform: uppercase;
            }
            @keyframes workoutSwipeCardIn {
                from { opacity: .55; transform: translateX(10px); }
                to { opacity: 1; transform: translateX(0); }
            }
            #workout-focus-title,
            #workout-focus-menu-button,
            #workout-focus-messages-button,
            #workout-focus-progress,
            #workout-focus-menu,
            #workout-focus-cues-page,
            .workout-focus-set-done,
            .workout-focus-card-footer { display: none; }
            #view-active-workout.workout-focus-pilot {
                --workout-focus-bg: #f7f0df;
                --workout-focus-surface: #fffaf0;
                --workout-focus-surface-strong: #ffffff;
                --workout-focus-border: #decba0;
                --workout-focus-text: #17140f;
                --workout-focus-muted: #6d6454;
                --workout-focus-gold: #b8892b;
                --workout-focus-gold-text: #755511;
                --workout-focus-gold-soft: #efe0b9;
                background: var(--workout-focus-bg) !important;
                color: var(--workout-focus-text);
                -webkit-text-fill-color: var(--workout-focus-text);
            }
            html.pbb-admin-view-active #view-active-workout.workout-focus-pilot {
                top: var(--admin-view-banner-offset, 0px) !important;
                height: calc(100vh - var(--admin-view-banner-offset, 0px)) !important;
            }
            #view-active-workout.workout-focus-pilot #workout-player-topbar {
                min-height: 68px;
                padding: calc(9px + max(42px, env(safe-area-inset-top, 0px))) max(14px, env(safe-area-inset-right, 0px)) 9px max(14px, env(safe-area-inset-left, 0px)) !important;
                display: grid !important;
                grid-template-columns: 54px minmax(0, 1fr) 44px 44px;
                gap: 8px;
                background: color-mix(in srgb, var(--workout-focus-bg) 95%, transparent) !important;
                border-bottom: 1px solid var(--workout-focus-border);
                color: var(--workout-focus-text) !important;
                -webkit-text-fill-color: var(--workout-focus-text) !important;
                backdrop-filter: blur(18px);
            }
            html.pbb-admin-view-active #view-active-workout.workout-focus-pilot #workout-player-topbar { padding-top: 9px !important; }
            #view-active-workout.workout-focus-pilot #workout-cancel-action {
                min-height: 44px;
                padding: 8px 4px !important;
                color: var(--workout-focus-text) !important;
                -webkit-text-fill-color: var(--workout-focus-text) !important;
                font-size: .82rem;
                font-weight: 800 !important;
            }
            #view-active-workout.workout-focus-pilot #workout-save-action { display: none; }
            #view-active-workout.workout-focus-pilot #workout-player-topbar-center { min-width: 0; }
            #view-active-workout.workout-focus-pilot #workout-focus-title {
                display: block !important;
                overflow: hidden;
                color: var(--workout-focus-text);
                -webkit-text-fill-color: var(--workout-focus-text);
                font-size: .76rem;
                font-weight: 900;
                letter-spacing: .01em;
                line-height: 1.15;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            #view-active-workout.workout-focus-pilot #workout-timer {
                margin-top: 3px;
                color: var(--workout-focus-gold-text) !important;
                -webkit-text-fill-color: var(--workout-focus-gold-text) !important;
                font-size: .84rem !important;
                line-height: 1;
            }
            #view-active-workout.workout-focus-pilot #workout-focus-menu-button,
            #view-active-workout.workout-focus-pilot #workout-focus-messages-button {
                display: inline-grid;
                place-items: center;
                justify-self: end;
                width: 38px;
                height: 34px;
                box-sizing: border-box;
                padding: 0 !important;
                text-indent: 0;
                letter-spacing: 0;
                appearance: none;
                -webkit-appearance: none;
                border: 1px solid var(--workout-focus-border);
                border-radius: 12px;
                background: var(--workout-focus-surface);
                color: var(--workout-focus-text);
                -webkit-text-fill-color: var(--workout-focus-text);
                font: inherit;
                font-size: 1.2rem;
                font-weight: 900;
                line-height: 1;
                cursor: pointer;
            }
            #view-active-workout.workout-focus-pilot #workout-focus-menu-button > svg,
            #view-active-workout.workout-focus-pilot #workout-focus-messages-button > svg {
                display: block;
                width: 20px;
                height: 20px;
                margin: 0;
                fill: currentColor;
                pointer-events: none;
            }
            #view-active-workout.workout-focus-pilot #workout-focus-progress {
                position: sticky;
                top: calc(63px + max(42px, env(safe-area-inset-top, 0px)));
                z-index: 100;
                display: block;
                height: 3px;
                background: var(--workout-focus-gold-soft);
            }
            html.pbb-admin-view-active #view-active-workout.workout-focus-pilot #workout-focus-progress { top: 68px; }
            #view-active-workout.workout-focus-pilot #workout-focus-progress-bar {
                display: block;
                width: 0;
                height: 100%;
                border-radius: 0 999px 999px 0;
                background: var(--workout-focus-gold);
                transition: width .2s ease;
            }
            #view-active-workout.workout-focus-pilot #total-volume-bar,
            #view-active-workout.workout-focus-pilot #workout-player-title,
            #view-active-workout.workout-focus-pilot #workout-player-goal,
            #view-active-workout.workout-focus-pilot #workout-player-experiment-controls,
            #view-active-workout.workout-focus-pilot #workout-swipe-actions,
            #view-active-workout.workout-focus-pilot #start-rest-timer-btn { display: none !important; }
            #view-active-workout.workout-focus-pilot #workout-content-wrapper {
                width: min(100%, 620px);
                margin: 0 auto;
                padding: 14px max(12px, env(safe-area-inset-right, 0px)) calc(110px + max(20px, env(safe-area-inset-bottom, 0px))) max(12px, env(safe-area-inset-left, 0px)) !important;
            }
            #view-active-workout.workout-focus-pilot #workout-swipe-pager {
                grid-template-columns: 44px 1fr 44px;
                margin: 0 0 10px;
            }
            #view-active-workout.workout-focus-pilot .workout-swipe-nav {
                width: 44px;
                min-height: 44px;
                border-color: var(--workout-focus-border);
                background: var(--workout-focus-surface);
                color: var(--workout-focus-text);
                -webkit-text-fill-color: var(--workout-focus-text);
                box-shadow: none;
            }
            #view-active-workout.workout-focus-pilot #workout-swipe-count {
                color: var(--workout-focus-text);
                -webkit-text-fill-color: var(--workout-focus-text);
            }
            #view-active-workout.workout-focus-pilot #workout-swipe-hint {
                color: var(--workout-focus-muted);
                -webkit-text-fill-color: var(--workout-focus-muted);
            }
            #view-active-workout.workout-focus-pilot #workout-swipe-dots { display: none; }
            #view-active-workout.workout-focus-pilot #workout-exercises-list > .exercise-logger-card.workout-swipe-active {
                overflow: hidden;
                margin-bottom: 14px !important;
                border: 1px solid var(--workout-focus-border) !important;
                border-radius: 22px !important;
                background: var(--workout-focus-surface-strong) !important;
                color: var(--workout-focus-text) !important;
                -webkit-text-fill-color: var(--workout-focus-text) !important;
                box-shadow: 0 14px 38px rgba(74,55,20,.12) !important;
            }
            #view-active-workout.workout-focus-pilot .workout-swipe-active > div:first-child {
                background: var(--workout-focus-surface) !important;
                border-color: var(--workout-focus-border) !important;
            }
            #view-active-workout.workout-focus-pilot .workout-swipe-prescription { display:flex !important; flex-wrap:wrap; gap:6px; color:var(--workout-focus-text); -webkit-text-fill-color:var(--workout-focus-text); }
            #view-active-workout.workout-focus-pilot .exercise-note-section { display: none !important; }
            #view-active-workout.workout-focus-pilot .exercise-logger-card :is(.exercise-weekly-plan, .exercise-coach-cue) { display: none !important; }
            /* Keep prescribed safety, equipment and optional-session guidance visible before logging. */
            #view-active-workout.workout-focus-pilot .workout-swipe-active .workout-exercise-tip:not(:empty) {
                display: block !important;
                white-space: normal;
                overflow-wrap: anywhere;
            }
            #view-active-workout.workout-focus-pilot .workout-set-row {
                grid-template-columns: 24px minmax(44px, 1fr) minmax(44px, 1fr) 68px 44px !important;
                gap: 5px !important;
                justify-content: stretch;
                padding: 10px 14px !important;
                border-color: var(--workout-focus-border) !important;
            }
            #view-active-workout.workout-focus-pilot .sets-list-container { overflow-x: auto; }
            #view-active-workout.workout-focus-pilot .workout-set-row { min-width: 0; }
            #view-active-workout.workout-focus-pilot .workout-rest-period { font-size: .75rem; text-align: center; color: var(--workout-focus-text); -webkit-text-fill-color: var(--workout-focus-text); }
            #view-active-workout.workout-focus-pilot .workout-set-heading {
                display:grid !important;
                grid-template-columns:24px minmax(44px, 1fr) minmax(44px, 1fr) 68px 44px !important;
                gap:5px !important; padding:10px 14px 0 !important; text-align:center;
                color:var(--workout-focus-text); -webkit-text-fill-color:var(--workout-focus-text);
            }
            #view-active-workout.workout-focus-pilot .workout-set-heading > * { display:none; }
            #view-active-workout.workout-focus-pilot .workout-set-heading > :is(.set-label,.reps-label,.weight-label,.rest-label) { display:block; }
            #view-active-workout.workout-focus-pilot .set-label,
            #view-active-workout.workout-focus-pilot .workout-set-row > .set-number { grid-column:1; grid-row:1; }
            #view-active-workout.workout-focus-pilot .reps-label,
            #view-active-workout.workout-focus-pilot .workout-set-row > .input-reps,
            #view-active-workout.workout-focus-pilot .workout-set-row > .workout-time-field { grid-column:2; grid-row:1; }
            #view-active-workout.workout-focus-pilot .weight-label,
            #view-active-workout.workout-focus-pilot .workout-set-row > .input-kg { grid-column:3; grid-row:1; }
            #view-active-workout.workout-focus-pilot .rest-label,
            #view-active-workout.workout-focus-pilot .workout-set-row > .workout-rest-period { grid-column:4; grid-row:1; }
            #view-active-workout.workout-focus-pilot .workout-set-row > .workout-set-options { grid-column:5; grid-row:1; }
            #view-active-workout.workout-focus-pilot .exercise-logger-card:not(.workout-rest-timed) .workout-time-field,
            #view-active-workout.workout-focus-pilot .workout-rest-timed .workout-set-row > .input-reps { display:none; }
            #view-active-workout.workout-focus-pilot .workout-set-row > .drop-set-toggle,
            #view-active-workout.workout-focus-pilot .workout-set-row > .delete-set-btn { display:none !important; }
            #view-active-workout.workout-focus-pilot .workout-set-row > .input-reps,
            #view-active-workout.workout-focus-pilot .workout-set-row > .input-kg { width:100%; min-width:0; max-width:none; justify-self:stretch; }
            #view-active-workout.workout-focus-pilot .workout-set-options { width:44px; height:44px; border:1px solid var(--workout-focus-border); border-radius:10px; background:var(--workout-focus-surface); color:var(--workout-focus-text); -webkit-text-fill-color:var(--workout-focus-text); font-size:1.1rem; cursor:pointer; }
            #view-active-workout.workout-focus-pilot .workout-set-options[aria-expanded="true"] { background:var(--workout-focus-gold-soft); }
            #view-active-workout.workout-focus-pilot .workout-set-options-menu { margin:0 14px 10px auto; width:min(210px, calc(100% - 28px)); padding:6px; border:1px solid var(--workout-focus-border); border-radius:12px; background:var(--workout-focus-surface); color:var(--workout-focus-text); box-shadow:0 6px 16px rgba(0,0,0,.12); }
            #view-active-workout.workout-focus-pilot .workout-set-options-menu[hidden] { display:none; }
            #view-active-workout.workout-focus-pilot .workout-set-options-menu button { display:block; width:100%; min-height:44px; padding:10px 12px; border:0; border-radius:8px; text-align:left; background:transparent; color:var(--workout-focus-text); -webkit-text-fill-color:var(--workout-focus-text); font:inherit; font-size:.8rem; cursor:pointer; }
            #view-active-workout.workout-focus-pilot .workout-set-options-menu button:hover { background:var(--workout-focus-gold-soft); }
            #view-active-workout.workout-focus-pilot .workout-set-options-menu button:disabled { opacity:.5; cursor:default; }
            #view-active-workout.workout-focus-pilot :is(.workout-set-options,.workout-set-options-menu button):focus-visible { outline:2px solid var(--workout-focus-gold); outline-offset:2px; }
            #view-active-workout.workout-focus-pilot .workout-set-row input,
            #view-active-workout.workout-focus-pilot .exercise-note-input {
                min-width: 0;
                background: var(--workout-focus-bg) !important;
                color: var(--workout-focus-text) !important;
                -webkit-text-fill-color: var(--workout-focus-text) !important;
                border-color: var(--workout-focus-border) !important;
            }
            #view-active-workout.workout-focus-pilot .workout-focus-set-done {
                min-width: 58px;
                display: grid;
                place-items: center;
                width: 100%;
                min-height: 44px;
                border: 1px solid var(--workout-focus-border);
                border-radius: 10px;
                background: var(--workout-focus-surface);
                color: var(--workout-focus-muted);
                -webkit-text-fill-color: var(--workout-focus-muted);
                font: inherit;
                font-size: .72rem;
                font-weight: 900;
                cursor: pointer;
            }
            #view-active-workout.workout-focus-pilot .set-wrapper.workout-focus-set-complete {
                background: color-mix(in srgb, var(--workout-focus-gold-soft) 42%, transparent);
            }
            #view-active-workout.workout-focus-pilot .set-wrapper.workout-focus-set-complete .workout-focus-set-done {
                border-color: var(--workout-focus-gold);
                background: var(--workout-focus-gold);
                color: #17140f;
                -webkit-text-fill-color: #17140f;
            }
            #view-active-workout.workout-focus-pilot .workout-focus-card-footer {
                display: grid;
                gap: 8px;
                padding: 0 14px 15px;
            }
            .workout-focus-complete-button {
                min-height: 50px;
                border: 0;
                border-radius: 14px;
                background: var(--workout-focus-gold);
                color: #17140f;
                -webkit-text-fill-color: #17140f;
                font: inherit;
                font-size: .84rem;
                font-weight: 900;
                cursor: pointer;
                box-shadow: 0 7px 18px rgba(184,137,43,.22);
            }
            .workout-focus-next-up {
                color: var(--workout-focus-muted);
                -webkit-text-fill-color: var(--workout-focus-muted);
                font-size: .72rem;
                font-weight: 750;
                text-align: center;
            }
            #view-active-workout.workout-focus-pilot #workout-focus-menu {
                position: fixed;
                inset: 0;
                z-index: 1200;
                display: none;
                align-items: flex-start;
                justify-content: flex-end;
                padding: calc(70px + env(safe-area-inset-top, 0px)) 12px 12px;
                background: rgba(17,14,9,.3);
            }
            #view-active-workout.workout-focus-pilot #workout-focus-menu.is-open { display: flex; }
            .workout-focus-menu-card {
                width: min(88vw, 330px);
                overflow: hidden;
                border: 1px solid var(--workout-focus-border);
                border-radius: 18px;
                background: var(--workout-focus-surface-strong);
                box-shadow: 0 20px 60px rgba(18,14,7,.28);
            }
            .workout-focus-menu-heading {
                padding: 14px 16px 8px;
                color: var(--workout-focus-muted);
                -webkit-text-fill-color: var(--workout-focus-muted);
                font-size: .68rem;
                font-weight: 900;
                letter-spacing: .08em;
                text-transform: uppercase;
            }
            .workout-focus-menu-item {
                width: 100%;
                min-height: 52px;
                padding: 11px 16px;
                display: flex;
                align-items: center;
                gap: 12px;
                border: 0;
                border-top: 1px solid var(--workout-focus-border);
                background: transparent;
                color: var(--workout-focus-text);
                -webkit-text-fill-color: var(--workout-focus-text);
                font: inherit;
                font-size: .84rem;
                font-weight: 820;
                text-align: left;
                cursor: pointer;
            }
            .workout-focus-menu-icon {
                width: 26px;
                color: var(--workout-focus-gold);
                -webkit-text-fill-color: var(--workout-focus-gold);
                font-size: 1rem;
                font-weight: 900;
                text-align: center;
            }
            .workout-focus-menu-item.is-finish {
                color: var(--workout-focus-gold-text);
                -webkit-text-fill-color: var(--workout-focus-gold-text);
            }
            #view-active-workout.workout-focus-pilot #workout-focus-cues-page {
                position: fixed;
                inset: var(--admin-view-banner-offset, 0px) 0 0;
                z-index: 1300;
                display: none;
                flex-direction: column;
                overflow-y: auto;
                background: var(--workout-focus-bg);
                color: var(--workout-focus-text);
                -webkit-text-fill-color: var(--workout-focus-text);
            }
            #view-active-workout.workout-focus-pilot #workout-focus-cues-page.is-open { display: flex; }
            .workout-focus-cues-header {
                position: sticky;
                top: 0;
                z-index: 1;
                min-height: calc(64px + max(42px, env(safe-area-inset-top, 0px))); height:auto; flex-shrink:0; box-sizing:border-box;
                padding: calc(10px + max(42px, env(safe-area-inset-top, 0px))) 14px 10px;
                display: grid;
                grid-template-columns: 48px minmax(0, 1fr) 48px;
                align-items: center;
                border-bottom: 1px solid var(--workout-focus-border);
                background: var(--workout-focus-surface);
            }
            .workout-focus-cues-back {
                width: 40px;
                height: 40px;
                border: 1px solid var(--workout-focus-border);
                border-radius: 12px;
                background: var(--workout-focus-surface-strong);
                color: var(--workout-focus-text);
                -webkit-text-fill-color: var(--workout-focus-text);
                font: inherit;
                font-size: 1.3rem;
                font-weight: 900;
                cursor: pointer;
            }
            .workout-focus-cues-heading {
                overflow: hidden;
                font-size: .9rem;
                font-weight: 900;
                text-align: center;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .workout-focus-cues-body {
                width: min(100%, 620px);
                margin: 0 auto;
                padding: 22px 14px calc(40px + env(safe-area-inset-bottom, 0px));
            }
            .workout-focus-cues-kicker {
                color: var(--workout-focus-gold-text);
                -webkit-text-fill-color: var(--workout-focus-gold-text);
                font-size: .68rem;
                font-weight: 900;
                letter-spacing: .1em;
                text-transform: uppercase;
            }
            .workout-focus-cues-exercise {
                margin: 5px 0 16px;
                color: var(--workout-focus-text);
                -webkit-text-fill-color: var(--workout-focus-text);
                font-size: 1.45rem;
                font-weight: 900;
                line-height: 1.15;
            }
            .workout-focus-cues-card {
                padding: 18px;
                border: 1px solid var(--workout-focus-border);
                border-radius: 20px;
                background: var(--workout-focus-surface-strong);
                box-shadow: 0 14px 38px rgba(74,55,20,.1);
            }
            .workout-focus-cues-card .exercise-technique-force {
                margin-top: 0;
                color: var(--workout-focus-text) !important;
                -webkit-text-fill-color: var(--workout-focus-text) !important;
            }
            .workout-focus-cues-card .exercise-technique-columns,
            .workout-focus-cues-card .exercise-technique-reset {
                color: var(--workout-focus-muted) !important;
                -webkit-text-fill-color: var(--workout-focus-muted) !important;
            }
            .workout-focus-cues-card .exercise-technique-subtitle {
                color: var(--workout-focus-gold-text) !important;
                -webkit-text-fill-color: var(--workout-focus-gold-text) !important;
            }
            .workout-focus-cues-card ul {
                margin: 0;
                padding-left: 18px;
            }
            .workout-focus-cues-card li {
                margin: 0 0 7px;
                color: var(--workout-focus-muted);
                -webkit-text-fill-color: var(--workout-focus-muted);
                font-size: .82rem;
                line-height: 1.48;
            }
            .workout-focus-cues-card .exercise-technique-reset {
                margin-top: 14px;
                border-color: var(--workout-focus-border);
                background: var(--workout-focus-gold-soft);
            }
            .workout-focus-cues-empty {
                margin: 0;
                color: var(--workout-focus-muted);
                -webkit-text-fill-color: var(--workout-focus-muted);
                line-height: 1.5;
            }
            #view-active-workout.workout-focus-pilot button:focus-visible,
            #view-active-workout.workout-focus-pilot input:focus-visible,
            #view-active-workout.workout-focus-pilot textarea:focus-visible {
                outline: 3px solid var(--workout-focus-gold);
                outline-offset: 2px;
            }
            #view-active-workout.workout-focus-pilot button:active:not(:disabled) {
                transform: translateY(1px);
            }
            html.pbb-theme-dark #view-active-workout,
            body.dark-mode #view-active-workout,
            body.pbb-theme-dark #view-active-workout {
                --workout-swipe-surface: #17191d;
                --workout-swipe-soft: #24272d;
                --workout-swipe-border: #3b4049;
                --workout-swipe-text: #f7f4ed;
                --workout-swipe-muted: #c5beb0;
                --workout-swipe-accent: #e1b95f;
            }
            html.pbb-theme-dark #view-active-workout.workout-focus-pilot,
            body.dark-mode #view-active-workout.workout-focus-pilot,
            body.pbb-theme-dark #view-active-workout.workout-focus-pilot {
                --workout-focus-bg: #0f1012;
                --workout-focus-surface: #18191d;
                --workout-focus-surface-strong: #202126;
                --workout-focus-border: #3b3529;
                --workout-focus-text: #f5eddb;
                --workout-focus-muted: #c5bda9;
                --workout-focus-gold: #dfb75e;
                --workout-focus-gold-text: #dfb75e;
                --workout-focus-gold-soft: #3a3020;
            }
            @media (max-width: 360px) {
                #workout-content-wrapper { padding-left: 11px !important; padding-right: 11px !important; }
                #view-active-workout.workout-player-enabled #workout-swipe-actions { gap: 5px; }
                .workout-swipe-action { padding-left: 2px; padding-right: 2px; font-size: .59rem; }
                .workout-player-mode-switch { min-width: 136px; }
            }
            @media (prefers-reduced-motion: reduce) {
                #view-active-workout.workout-swipe-mode #workout-exercises-list > .exercise-logger-card.workout-swipe-active { animation: none; }
            }
        `;
        document.head.appendChild(style);
    }

    function makeButton(label, icon, handler) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'workout-swipe-action';
        button.setAttribute('aria-label', label);
        const iconEl = document.createElement('span');
        iconEl.className = 'workout-swipe-action-icon';
        iconEl.setAttribute('aria-hidden', 'true');
        iconEl.textContent = icon;
        const labelEl = document.createElement('span');
        labelEl.textContent = label;
        button.append(iconEl, labelEl);
        button.addEventListener('click', handler);
        return button;
    }

    function callGlobal(name, argument) {
        if (typeof root[name] === 'function') root[name](argument);
    }

    function workoutContext() {
        const title = document.getElementById('workout-player-title');
        return {
            source: 'workout',
            workoutName: root.currentWorkoutName || (title ? title.textContent : '')
        };
    }

    function closeFocusMenu() {
        focusMenuOpen = false;
        const menu = document.getElementById('workout-focus-menu');
        const button = document.getElementById('workout-focus-menu-button');
        if (menu) menu.classList.remove('is-open');
        if (button) button.setAttribute('aria-expanded', 'false');
    }

    function toggleFocusMenu() {
        focusMenuOpen = !focusMenuOpen;
        const menu = document.getElementById('workout-focus-menu');
        const button = document.getElementById('workout-focus-menu-button');
        if (menu) menu.classList.toggle('is-open', focusMenuOpen);
        if (button) button.setAttribute('aria-expanded', String(focusMenuOpen));
        if (focusMenuOpen) {
            const firstItem = menu && menu.querySelector('.workout-focus-menu-item');
            if (firstItem) firstItem.focus({ preventScroll: true });
        }
    }

    function runFocusAction(action) {
        closeFocusMenu();
        root.setTimeout(action, 0);
    }

    function closeScienceCues() {
        const page = document.getElementById('workout-focus-cues-page');
        if (!page) return;
        page.classList.remove('is-open');
        page.setAttribute('aria-hidden', 'true');
        const menuButton = document.getElementById('workout-focus-menu-button');
        if (menuButton) menuButton.focus({ preventScroll: true });
    }

    function openScienceCues() {
        const cards = getCards();
        const card = cards[currentIndex] || cards[0];
        const page = document.getElementById('workout-focus-cues-page');
        const title = page && page.querySelector('.workout-focus-cues-exercise');
        const content = page && page.querySelector('.workout-focus-cues-card');
        if (!page || !title || !content || !card) return;

        title.textContent = card.dataset.exerciseName || 'Current exercise';
        content.replaceChildren();
        card.querySelectorAll('.workout-exercise-tip, .exercise-weekly-plan, .exercise-coach-cue').forEach((source) => {
            if (source.textContent.trim()) content.appendChild(source.cloneNode(true));
        });
        const source = card.querySelector('.exercise-technique-panel .exercise-technique-body');
        if (source) {
            Array.from(source.children).forEach((child) => content.appendChild(child.cloneNode(true)));
        } else {
            const empty = document.createElement('p');
            empty.className = 'workout-focus-cues-empty';
            empty.textContent = 'Form cues are not available for this exercise yet.';
            content.appendChild(empty);
        }
        page.classList.add('is-open');
        page.setAttribute('aria-hidden', 'false');
        page.scrollTop = 0;
        const back = page.querySelector('.workout-focus-cues-back');
        if (back) back.focus({ preventScroll: true });
    }

    function makeMenuItem(label, icon, action, extraClass) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `workout-focus-menu-item${extraClass ? ` ${extraClass}` : ''}`;
        button.innerHTML = `<span class="workout-focus-menu-icon" aria-hidden="true">${icon}</span><span>${label}</span>`;
        button.addEventListener('click', () => runFocusAction(action));
        return button;
    }

    function openWorkoutMessages() {
        closeFocusMenu();
        const ids = ['feed-messages-panel', 'direct-message-modal', 'group-chat-modal'];
        const returnToWorkout = () => {
            callGlobal('closeDirectMessageModal');
            callGlobal('closeGroupChatModal');
            callGlobal('closeFeedMessagesPanel');
            document.body.classList.remove('workout-messages-open');
            document.getElementById('workout-focus-messages-button')?.focus();
        };
        document.body.classList.add('workout-messages-open');
        ids.forEach(id => {
            const panel = document.getElementById(id);
            if (!panel || panel.querySelector('.workout-chat-return')) return;
            const handle = document.createElement('button');
            handle.type = 'button';
            handle.className = 'workout-chat-return';
            handle.setAttribute('aria-label', 'Return to workout');
            handle.innerHTML = '<span aria-hidden="true">⌃</span> Swipe up to return to workout';
            let startY = null;
            handle.addEventListener('pointerdown', event => { startY = event.clientY; handle.setPointerCapture(event.pointerId); });
            handle.addEventListener('pointerup', event => { if (startY !== null && startY - event.clientY > 30) returnToWorkout(); startY = null; });
            handle.addEventListener('pointercancel', () => { startY = null; });
            handle.addEventListener('click', returnToWorkout);
            panel.appendChild(handle);
        });
        callGlobal('openFeedMessagesPanel');
    }

    function ensureFocusShell() {
        const view = getView();
        const topbar = document.getElementById('workout-player-topbar');
        if (!view || !topbar) return;

        if (!document.getElementById('workout-focus-messages-button')) {
            const messages = document.createElement('button');
            messages.id = 'workout-focus-messages-button';
            messages.type = 'button';
            messages.setAttribute('aria-label', 'Open messages');
            messages.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm1 4v2h14V7zm0 4v2h10v-2z"/></svg>';
            messages.addEventListener('click', openWorkoutMessages);
            topbar.appendChild(messages);
        }

        if (!document.getElementById('workout-focus-menu-button')) {
            const button = document.createElement('button');
            button.id = 'workout-focus-menu-button';
            button.type = 'button';
            button.setAttribute('aria-label', 'Workout options');
            button.setAttribute('aria-haspopup', 'menu');
            button.setAttribute('aria-expanded', 'false');
            button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
            button.addEventListener('click', toggleFocusMenu);
            topbar.appendChild(button);
        }

        if (!document.getElementById('workout-focus-progress')) {
            const progress = document.createElement('div');
            progress.id = 'workout-focus-progress';
            progress.setAttribute('aria-hidden', 'true');
            progress.innerHTML = '<span id="workout-focus-progress-bar"></span>';
            topbar.insertAdjacentElement('afterend', progress);
        }

        if (!document.getElementById('workout-focus-menu')) {
            const menu = document.createElement('div');
            menu.id = 'workout-focus-menu';
            menu.setAttribute('role', 'presentation');
            const card = document.createElement('div');
            card.className = 'workout-focus-menu-card';
            card.setAttribute('role', 'menu');
            card.innerHTML = '<div class="workout-focus-menu-heading">Workout options</div>';
            card.append(
                makeMenuItem('Film Form Check', '◉', () => callGlobal('openFormCheck', workoutContext())),
                makeMenuItem('Share a Set', '↗', () => callGlobal('openWorkoutFeedShare', workoutContext())),
                makeMenuItem('Exercise Details & Form Cues', '◎', openScienceCues),
                makeMenuItem('Add Exercise', '+', () => callGlobal('openAddExerciseModal')),
                makeMenuItem('Finish & Save Workout', '✓', () => callGlobal('finishWorkout'), 'is-finish')
            );
            menu.appendChild(card);
            menu.addEventListener('click', (event) => {
                if (event.target === menu) closeFocusMenu();
            });
            view.appendChild(menu);
        }

        if (!document.getElementById('workout-focus-cues-page')) {
            const page = document.createElement('section');
            page.id = 'workout-focus-cues-page';
            page.setAttribute('aria-hidden', 'true');
            page.setAttribute('aria-label', 'Exercise details and form cues');
            page.innerHTML = `
                <header class="workout-focus-cues-header">
                    <button class="workout-focus-cues-back" type="button" aria-label="Back to workout">‹</button>
                    <div class="workout-focus-cues-heading">Exercise Details</div>
                    <span aria-hidden="true"></span>
                </header>
                <div class="workout-focus-cues-body">
                    <div class="workout-focus-cues-kicker">Form science</div>
                    <h2 class="workout-focus-cues-exercise">Current exercise</h2>
                    <div class="workout-focus-cues-card"></div>
                </div>
            `;
            page.querySelector('.workout-focus-cues-back').addEventListener('click', closeScienceCues);
            view.appendChild(page);
        }
    }

    function toggleSetDone(wrapper, forceComplete) {
        if (!wrapper) return false;
        const shouldComplete = typeof forceComplete === 'boolean'
            ? forceComplete
            : !wrapper.classList.contains('workout-focus-set-complete');
        wrapper.classList.toggle('workout-focus-set-complete', shouldComplete);
        const button = wrapper.querySelector('.workout-focus-set-done');
        if (button) {
            button.textContent = '▶';
            button.setAttribute('aria-pressed', String(shouldComplete));
            button.setAttribute('aria-label', (shouldComplete ? 'Restart' : 'Start') + ' ' + button.dataset.restSeconds + ' second rest for set ' + wrapper.querySelector('.set-number')?.textContent.trim());
        }
        return shouldComplete;
    }

    function completeNextSet(card) {
        if (!card) return;
        const wrappers = Array.from(card.querySelectorAll('.set-wrapper'));
        const nextWrapper = wrappers.find((wrapper) => !wrapper.classList.contains('workout-focus-set-complete'));
        if (!nextWrapper) return;
        toggleSetDone(nextWrapper, true);
        if (typeof root.startRestTimer === 'function') root.startRestTimer(true, root.getWorkoutRestSeconds(card));
    }

    function closeSetOptions() {
        document.querySelectorAll('.workout-set-options-menu').forEach((menu) => { menu.hidden = true; });
        document.querySelectorAll('.workout-set-options').forEach((button) => { button.setAttribute('aria-expanded', 'false'); });
    }

    function ensureSetOptions(wrapper, row) {
        if (row.querySelector('.workout-set-options')) return;
        const drop = row.querySelector('.drop-set-toggle');
        const remove = row.querySelector('.delete-set-btn');
        if (!drop || !remove) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'workout-set-options';
        button.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
        button.setAttribute('aria-label', 'Set options');
        button.setAttribute('aria-haspopup', 'menu');
        button.setAttribute('aria-expanded', 'false');
        const menu = document.createElement('div');
        menu.className = 'workout-set-options-menu';
        menu.setAttribute('role', 'menu');
        menu.hidden = true;
        const addDrop = document.createElement('button');
        addDrop.type = 'button';
        addDrop.setAttribute('role', 'menuitem');
        addDrop.textContent = 'Add Drop Set';
        addDrop.addEventListener('click', () => {
            closeSetOptions();
            if (drop.classList.contains('active')) {
                const add = wrapper.querySelector('.drop-add-btn');
                if (add && typeof root.addDropRow === 'function') root.addDropRow(add);
            } else if (typeof root.toggleDropSet === 'function') root.toggleDropSet(drop);
        });
        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.setAttribute('role', 'menuitem');
        deleteButton.textContent = 'Delete';
        deleteButton.addEventListener('click', () => {
            closeSetOptions();
            if (typeof root.deleteSetRow === 'function') root.deleteSetRow(remove);
        });
        if (wrapper.closest('[data-switch-exercise]')) {
            const switchExercise = document.createElement('button');
            switchExercise.type = 'button';
            switchExercise.setAttribute('role', 'menuitem');
            switchExercise.textContent = 'Switch exercise';
            switchExercise.addEventListener('click', () => {
                closeSetOptions();
                root.PBBWorkoutExerciseSwitch?.open(wrapper.closest('.exercise-logger-card'), button);
            });
            menu.append(switchExercise);
        }
        menu.append(addDrop, deleteButton);
        button.addEventListener('click', () => {
            const opening = menu.hidden;
            closeSetOptions();
            menu.hidden = !opening;
            button.setAttribute('aria-expanded', String(opening));
            deleteButton.disabled = wrapper.closest('.sets-list-container').querySelectorAll('.set-wrapper').length <= 1;
        });
        row.appendChild(button);
        row.insertAdjacentElement('afterend', menu);
    }

    function ensureFocusCard(card, index, cards) {
        const seconds = root.getWorkoutRestSeconds(card);
        card.querySelectorAll('.workout-rest-period:not(button)').forEach((label) => { label.textContent = seconds + 's'; });
        card.classList.toggle('workout-rest-timed', typeof root.isTimeBasedExercise === 'function' ? root.isTimeBasedExercise({ name: card.dataset.exerciseName || '', reps: card.dataset.prescribedReps || '' }) : /plank|hold|stretch/i.test(card.dataset.exerciseName || ''));
        const heading = card.querySelector('.workout-rest-heading')?.parentElement;
        if (heading) {
            heading.classList.add('workout-set-heading');
            const labels = heading.children;
            ['set-label', 'time-label', 'reps-label', 'weight-label', 'rest-label'].forEach((name, i) => labels[i]?.classList.add(name));
            if (labels[2]) labels[2].textContent = card.classList.contains('workout-rest-timed') ? 'Time (sec)' : 'Reps';
            if (labels[3]) labels[3].textContent = 'Weight';
            if (labels[4]) labels[4].textContent = 'Rest';
        }
        card.querySelectorAll('.set-wrapper').forEach((wrapper) => {
            const row = wrapper.querySelector('.workout-set-row');
            if (!row) return;
            row.querySelector('.input-time')?.parentElement.classList.add('workout-time-field');
            ensureSetOptions(wrapper, row);
            if (row.querySelector('.workout-focus-set-done')) return;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'workout-focus-set-done workout-rest-period';
            button.dataset.restSeconds = String(seconds);
            button.textContent = '▶';
            button.setAttribute('aria-label', 'Start ' + seconds + ' second rest for set ' + wrapper.querySelector('.set-number')?.textContent.trim());
            button.setAttribute('aria-pressed', String(wrapper.classList.contains('workout-focus-set-complete')));
            button.addEventListener('click', () => {
                const completed = toggleSetDone(wrapper, true);
                if (completed && typeof root.startRestTimer === 'function') root.startRestTimer(true, root.getWorkoutRestSeconds(card));
            });
            const restLabel = row.querySelector('.workout-rest-period');
            if (restLabel) restLabel.replaceWith(button);
            else row.appendChild(button);
        });

        let footer = card.querySelector('.workout-focus-card-footer');
        if (!footer) {
            footer = document.createElement('div');
            footer.className = 'workout-focus-card-footer';
            const complete = document.createElement('button');
            complete.type = 'button';
            complete.className = 'workout-focus-complete-button';
            complete.textContent = 'Complete set & start rest';
            complete.addEventListener('click', () => completeNextSet(card));
            const nextUp = document.createElement('div');
            nextUp.className = 'workout-focus-next-up';
            footer.append(complete, nextUp);
            card.appendChild(footer);
        }
        const nextUp = footer.querySelector('.workout-focus-next-up');
        const nextCard = cards[index + 1];
        if (nextUp) {
            nextUp.textContent = nextCard
                ? `Next up: ${nextCard.dataset.exerciseName || 'Next exercise'}`
                : 'Final exercise — finish and save from the ••• menu';
        }
    }

    function ensureControls() {
        const wrapper = document.getElementById('workout-content-wrapper');
        const goal = document.getElementById('workout-player-goal');
        const list = getContainer();
        if (!wrapper || !goal || !list) return;

        if (!document.getElementById('workout-player-experiment-controls')) {
            const controls = document.createElement('div');
            controls.id = 'workout-player-experiment-controls';
            controls.innerHTML = `
                <span class="workout-player-experiment-label">Workout view</span>
                <div class="workout-player-mode-switch" role="group" aria-label="Workout view">
                    <button type="button" data-workout-mode="list">List</button>
                    <button type="button" data-workout-mode="swipe">Swipe</button>
                </div>
            `;
            controls.querySelectorAll('[data-workout-mode]').forEach((button) => {
                button.addEventListener('click', () => setMode(button.dataset.workoutMode));
            });
            goal.insertAdjacentElement('afterend', controls);
        }

        if (!document.getElementById('workout-swipe-actions')) {
            const actions = document.createElement('div');
            actions.id = 'workout-swipe-actions';
            actions.setAttribute('aria-label', 'Workout actions');
            actions.append(
                makeButton('Form Check', '◉', () => callGlobal('openFormCheck', workoutContext())),
                makeButton('Share Set', '↗', () => callGlobal('openWorkoutFeedShare', workoutContext())),
                makeButton('Add Existing', '+', () => callGlobal('openAddExerciseModal')),
                makeButton('Create New', '✦', () => callGlobal('openCreateCustomExerciseModal', 'workout'))
            );
            list.insertAdjacentElement('beforebegin', actions);
        }

        if (!document.getElementById('workout-swipe-pager')) {
            const pager = document.createElement('div');
            pager.id = 'workout-swipe-pager';
            pager.innerHTML = `
                <button id="workout-swipe-prev" class="workout-swipe-nav" type="button" aria-label="Previous exercise">‹</button>
                <div class="workout-swipe-progress" aria-live="polite">
                    <span id="workout-swipe-count">0 of 0</span>
                    <span id="workout-swipe-hint">Swipe for next exercise</span>
                    <div id="workout-swipe-dots" aria-hidden="true"></div>
                </div>
                <button id="workout-swipe-next" class="workout-swipe-nav" type="button" aria-label="Next exercise">›</button>
            `;
            pager.querySelector('#workout-swipe-prev').addEventListener('click', previous);
            pager.querySelector('#workout-swipe-next').addEventListener('click', next);
            list.insertAdjacentElement('beforebegin', pager);
        }
    }

    function ensurePrescription(card) {
        let prescription = card.querySelector('.workout-swipe-prescription');
        if (!prescription) {
            prescription = document.createElement('div');
            prescription.className = 'workout-swipe-prescription';
            const headerCopy = card.firstElementChild && card.firstElementChild.querySelector('[style*="flex: 1"]');
            (headerCopy || card.firstElementChild || card).appendChild(prescription);
        }

        const setCount = card.dataset.prescribedSets || card.querySelectorAll('.set-wrapper').length || 1;
        const repTarget = card.dataset.prescribedReps || 'Log each set';
        prescription.replaceChildren();
        const sets = document.createElement('span');
        sets.textContent = `${setCount} ${String(setCount) === '1' ? 'set' : 'sets'}`;
        const reps = document.createElement('span');
        reps.textContent = `Target: ${repTarget}`;
        prescription.append(sets, reps);
    }

    function renderPager(cards) {
        const count = document.getElementById('workout-swipe-count');
        const dots = document.getElementById('workout-swipe-dots');
        const previousButton = document.getElementById('workout-swipe-prev');
        const nextButton = document.getElementById('workout-swipe-next');
        if (count) count.textContent = cards.length ? `${currentIndex + 1} of ${cards.length}` : '0 of 0';
        if (previousButton) previousButton.disabled = currentIndex <= 0;
        if (nextButton) nextButton.disabled = !cards.length || currentIndex >= cards.length - 1;
        if (dots) {
            dots.replaceChildren();
            cards.forEach((card, index) => {
                const dot = document.createElement('span');
                dot.className = `workout-swipe-dot${index === currentIndex ? ' is-active' : ''}`;
                dots.appendChild(dot);
            });
        }
    }

    function applyMode(options) {
        const view = getView();
        if (!view) return 'list';
        const enabled = isEligibleUser(root.currentUser);
        const focusPilot = isFocusPilotUser(root.currentUser);
        view.classList.toggle('workout-player-enabled', enabled);
        view.classList.toggle('workout-focus-pilot', focusPilot);
        const cancelAction = document.getElementById('workout-cancel-action');
        if (cancelAction) cancelAction.textContent = focusPilot ? 'Exit' : 'Cancel';
        if (!focusPilot) closeFocusMenu();
        if (!enabled) {
            view.classList.remove('workout-swipe-mode');
            getCards().forEach((card) => {
                card.classList.remove('workout-swipe-active');
                card.removeAttribute('aria-hidden');
            });
            return 'list';
        }

        const mode = focusPilot ? 'swipe' : readMode();
        view.classList.toggle('workout-swipe-mode', mode === 'swipe');
        document.querySelectorAll('[data-workout-mode]').forEach((button) => {
            button.setAttribute('aria-pressed', String(button.dataset.workoutMode === mode));
        });

        const workoutKey = String(root.currentWorkoutKey || root.currentWorkoutName || 'workout');
        if (workoutKey !== currentWorkoutKey) {
            currentWorkoutKey = workoutKey;
            currentIndex = 0;
            closeScienceCues();
        }

        const cards = getCards();
        const focusName = options && options.focusName;
        if (focusName) {
            const foundIndex = cards.findIndex((card) => card.dataset.exerciseName === focusName);
            if (foundIndex >= 0) currentIndex = foundIndex;
        }
        currentIndex = clampIndex(currentIndex, cards.length);
        cards.forEach((card, index) => {
            ensurePrescription(card);
            if (focusPilot) ensureFocusCard(card, index, cards);
            const active = mode === 'swipe' && index === currentIndex;
            card.classList.toggle('workout-swipe-active', active);
            if (mode === 'swipe') card.setAttribute('aria-hidden', String(!active));
            else card.removeAttribute('aria-hidden');
        });
        renderPager(cards);
        const title = document.getElementById('workout-focus-title');
        if (title) title.textContent = root.currentWorkoutName || document.getElementById('workout-player-title')?.textContent || 'Workout';
        const progress = document.getElementById('workout-focus-progress-bar');
        if (progress) progress.style.width = cards.length ? `${((currentIndex + 1) / cards.length) * 100}%` : '0%';

        if (mode === 'swipe' && options && options.scroll) {
            const content = document.getElementById('workout-content-wrapper');
            if (content) view.scrollTo({ top: Math.max(0, content.offsetTop - 8), behavior: 'smooth' });
        }
        return mode;
    }

    // The pilot follows the signed-in owner, never the viewed client or a cached profile.
    const pilotId = '00a6605e-8edb-4917-85ba-24a23f179059';
    let pilotEpoch = 0, checking = false, verified = false, watching = false;
    const ownAccount = () => root.currentUser?.id === pilotId && !root.isAdminViewing &&
        !root.guestMode && !root.balanceClientFrame && !root._pbbAuthGuardPending &&
        !/[?&](view_as|onboarding_replay|onboarding_source)=/.test(root.location.search);
    // Only the separate Voice Test APK provides PixelCoach. Its detached widget
    // WebView has no Capacitor bridge, so it identifies its dashboard at startup.
    // These are feature switches only. Owner/session checks remain mandatory.
    const voiceTest = () => root.Capacitor?.isPluginAvailable?.('PixelCoach') === true ||
        (!root.Capacitor && /FitGotchi-Native/.test(root.navigator?.userAgent || '') &&
         /[?&]native_rev=private_widget_11(?:&|$)/.test(root.location.search));
    function pilotScreen() {
        if (!ownAccount()) return null;
        if (getView()?.getClientRects().length && getCards().length) return 'workout';
        if (voiceTest() && document.getElementById('view-dashboard')?.getClientRects().length &&
            document.getElementById('balance-level-bar')) return 'home';
        return null;
    }
    root.BalanceVoiceAllowed = ownAccount;
    let screen;
    function hidePilot() {
        screen = null;
        pilotEpoch++;
        checking = verified = false;
        root.BalanceVoicePilot?.close();
    }
    async function checkPilot() {
        const next = pilotScreen();
        if (screen && screen !== next) hidePilot();
        if (!next) {
            if (verified || checking) hidePilot();
            return;
        }
        if (verified) {
            const panel = document.getElementById('balance-talk');
            if (panel) panel.hidden = false;
            return;
        }
        if (checking) return;
        const auth = root.supabaseClient?.auth;
        if (!auth) return;
        screen = next;
        const ownWorkout = () => pilotScreen() === next;
        const epoch = ++pilotEpoch;
        checking = true;
        try {
            if (!watching) {
                auth.onAuthStateChange((event,session) => {
                    if (event === 'SIGNED_OUT' || session?.user?.id !== pilotId) hidePilot();
                });
                watching = true;
            }
            const session = (await auth.getSession()).data?.session;
            if (epoch !== pilotEpoch || !ownWorkout() || session?.user?.id !== pilotId || !session.access_token) return;
            const response = await root.fetch('/.netlify/functions/coaching-support-preview?replay=1',{
                headers:{Authorization:'Bearer ' + session.access_token}, cache:'no-store',signal:AbortSignal.timeout(8000)
            });
            if (!response.ok) return;
            const result = await response.json();
            if (result.adminPreview !== true || result.userId !== pilotId || epoch !== pilotEpoch || !ownWorkout()) return;
            await import('./workout-language.js?v=owner1');
            await import('./workout-report.js?v=1');
            if (voiceTest()) {
                await import('./voice-tools.js?v=1');
                await import('./workout-talk.js?v=owner8');
            } else {
                await import('./workout-talk-legacy.js?v=owner6');
            }
            if (epoch !== pilotEpoch || !ownWorkout()) return;
            verified = true;
            root.BalanceVoicePilot.open(() => verified && epoch === pilotEpoch && ownWorkout(), next);
        } catch { /* A failed pilot check must never interrupt a manual workout. */ }
        finally { if (epoch === pilotEpoch) checking = false; }
    }

    function sync(options) {
        addStyles();
        ensureControls();
        ensureFocusShell();
        const mode = applyMode(options || {});
        checkPilot();
        return mode;
    }

    function queueSync(options) {
        if (syncQueued) return;
        syncQueued = true;
        root.requestAnimationFrame(() => {
            syncQueued = false;
            sync(options);
        });
    }

    function setMode(mode) {
        writeMode(mode);
        sync({ scroll: normalizeMode(mode) === 'swipe' });
    }

    function goTo(index) {
        closeSetOptions();
        const cards = getCards();
        const nextIndex = clampIndex(index, cards.length);
        if (nextIndex === currentIndex) return;
        currentIndex = nextIndex;
        sync({ scroll: true });
    }

    function next() {
        goTo(currentIndex + 1);
    }

    function previous() {
        goTo(currentIndex - 1);
    }

    function bindInteractions() {
        const container = getContainer();
        if (!container || container.dataset.swipePlayerBound === 'true') return;
        container.dataset.swipePlayerBound = 'true';
        container.addEventListener('click', (event) => {
            const addSetButton = event.target.closest('button[onclick*="addWorkoutSet"]');
            if (addSetButton) root.setTimeout(() => sync(), 0);
        });
        container.addEventListener('touchstart', (event) => {
            if (!getView() || !getView().classList.contains('workout-swipe-mode')) return;
            if (event.target.closest('input, textarea, select, button, video, a, summary, [data-video-container]')) return;
            const touch = event.changedTouches[0];
            touchStart = { x: touch.clientX, y: touch.clientY };
        }, { passive: true });
        container.addEventListener('touchend', (event) => {
            if (!touchStart) return;
            const touch = event.changedTouches[0];
            const deltaX = touch.clientX - touchStart.x;
            const deltaY = touch.clientY - touchStart.y;
            touchStart = null;
            if (Math.abs(deltaX) < 55 || Math.abs(deltaX) < Math.abs(deltaY) * 1.2) return;
            if (deltaX < 0) next();
            else previous();
        }, { passive: true });
    }

    function recoverStartup() {
        try {
            const key = 'balance.coach.start.v3';
            const raw = root.localStorage.getItem(key);
            if (!raw) return;
            const {step,at} = JSON.parse(raw);
            const age = Date.now() - at;
            if (!['tap','begin','cue','text_ready','voice_ready','paint'].includes(step) ||
                !Number.isFinite(age) || age < 0 || age > 1800000) return;
            let checks = 0;
            const poll = root.setInterval(async () => {
                if (++checks > 60 || root.localStorage.getItem(key) !== raw) return root.clearInterval(poll);
                if (root.currentUser?.id !== pilotId || root.isAdminViewing || root.guestMode ||
                    root._pbbAuthGuardPending || !root.supabaseClient?.auth || !root.trackBalanceActivity ||
                    /[?&](view_as|onboarding_replay|onboarding_source)=/.test(root.location.search)) return;
                root.clearInterval(poll);
                try {
                    const result = await root.supabaseClient.auth.getSession();
                    if (result.data?.session?.user?.id !== pilotId || root.currentUser?.id !== pilotId ||
                        root.isAdminViewing || root.guestMode || root.localStorage.getItem(key) !== raw) return;
                    root.trackBalanceActivity('coach_start_recovered',{step},{immediate:true});
                    root.localStorage.removeItem(key);
                } catch {}
            },500);
        } catch {}
    }
    function init() {
        recoverStartup();
        sync();
        root.addEventListener('pbbInitComplete',checkPilot);
        root.addEventListener('pbbCurrentUserReady',checkPilot);
        const home = document.getElementById('view-dashboard');
        if (home && typeof root.MutationObserver === 'function') {
            new root.MutationObserver(checkPilot).observe(home,{attributes:true,attributeFilter:['style','hidden','class']});
        }
        const workout = getView();
        if (workout && typeof root.MutationObserver === 'function') {
            new root.MutationObserver(checkPilot).observe(workout,{attributes:true,attributeFilter:['style','hidden']});
        }
        bindInteractions();
        const container = getContainer();
        if (container && typeof root.MutationObserver === 'function') {
            const observer = new root.MutationObserver(() => queueSync());
            observer.observe(container, { childList: true });
        }
        document.addEventListener('click', (event) => {
            if (!event.target.closest('.workout-set-options,.workout-set-options-menu')) closeSetOptions();
        });
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') closeSetOptions();
            const view = getView();
            if (!view || view.style.display === 'none' || !view.classList.contains('workout-swipe-mode')) return;
            const cuesPage = document.getElementById('workout-focus-cues-page');
            if (event.key === 'Escape' && cuesPage && cuesPage.classList.contains('is-open')) {
                closeScienceCues();
                return;
            }
            if (event.key === 'Escape' && focusMenuOpen) {
                closeFocusMenu();
                return;
            }
            if (document.activeElement && document.activeElement.matches('input, textarea, select, button')) return;
            if (event.key === 'ArrowRight') next();
            if (event.key === 'ArrowLeft') previous();
        });
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) sync();
        });
    }

    root.PBBWorkoutSwipePlayer = Object.assign(exported, {
        init,
        sync,
        setMode,
        goTo,
        next,
        previous
    });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})(typeof window !== 'undefined' ? window : null);
