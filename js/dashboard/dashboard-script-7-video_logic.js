// Video Logic
let currentVideoUrl = '';

function cacheWorkoutVideosForOffline(videoUrls) {
    // Exercise videos stream more reliably when the native video element owns
    // byte-range requests. Do not pre-cache them through the service worker.
}
window.cacheWorkoutVideosForOffline = cacheWorkoutVideosForOffline;

if (!window.balanceClientFrame && 'caches' in window) {
    caches.delete('pbb-workout-videos-v1').catch(() => {});
    caches.delete('pbb-workout-videos-v2').catch(() => {});
}

function findVideoMatch(name) {
    const catalog = typeof EXERCISE_VIDEOS === 'undefined' ? {} : EXERCISE_VIDEOS;
    if(catalog[name]) return catalog[name];

    // Check user's custom exercises cache for video
    if (window._customExercisesCache && window._customExercisesCache.length > 0) {
        const customMatch = window._customExercisesCache.find(ex => ex.exercise_name === name);
        if (customMatch && customMatch.video_url) return customMatch.video_url;
    }

    // Clean name logic: Remove common prefixes and trim
    const cleanName = name.replace(/(Dumbbell|Barbell|Body Weight|Band|Cable|Machine) /gi, '').trim();
    if(catalog[cleanName]) return catalog[cleanName];

    // Fuzzy Search (Simple Includes)
    const keys = Object.keys(catalog);

    // 1. Try to find a key that CONTAINS the clean name
    const partialMatch = keys.find(k => k.toLowerCase().includes(cleanName.toLowerCase()));
    if(partialMatch) return catalog[partialMatch];

    // 2. Try to find a key that is CONTAINED BY the clean name
    const reverseMatch = keys.find(k => cleanName.toLowerCase().includes(k.toLowerCase()));
    if(reverseMatch) return catalog[reverseMatch];

    return '';
}

function getExerciseThumbnailSeekTime(video) {
    const duration = Number(video && video.duration);
    if (!Number.isFinite(duration) || duration <= 0) return 0.2;
    if (duration <= 0.12) return 0;
    return Math.min(0.35, Math.max(0.08, duration * 0.08), duration - 0.05);
}

function seekExerciseVideoThumbnailFrame(video, onReady, onError) {
    if (!video) return;

    const requestId = `${Date.now()}-${Math.random()}`;
    video.dataset.exerciseThumbnailRequest = requestId;
    let settled = false;
    let fallbackTimer = null;

    const isCurrent = () => video.dataset.exerciseThumbnailRequest === requestId;
    const cleanup = () => {
        if (fallbackTimer) clearTimeout(fallbackTimer);
        video.removeEventListener('loadeddata', seekFrame);
        video.removeEventListener('loadedmetadata', seekFrame);
        video.removeEventListener('seeked', finish);
        video.removeEventListener('error', fail);
    };
    const finish = () => {
        if (settled) return;
        if (!isCurrent()) {
            settled = true;
            cleanup();
            return;
        }
        settled = true;
        cleanup();
        if (typeof onReady === 'function') onReady();
    };
    const fail = () => {
        if (settled) return;
        if (!isCurrent()) {
            settled = true;
            cleanup();
            return;
        }
        settled = true;
        cleanup();
        if (typeof onError === 'function') onError();
    };
    const seekFrame = () => {
        if (settled) return;
        if (!isCurrent()) {
            settled = true;
            cleanup();
            return;
        }
        // Safari can stop at HAVE_METADATA until explicitly asked to seek.
        if (video.readyState < 1) return;

        const target = getExerciseThumbnailSeekTime(video);
        if (target <= 0 || Math.abs(Number(video.currentTime || 0) - target) < 0.03) {
            if (video.readyState >= 2) finish();
            return;
        }

        video.addEventListener('seeked', finish, { once: true });
        try {
            video.currentTime = target;
        } catch (_) {
            finish();
        }
    };

    video.addEventListener('error', fail, { once: true });
    video.addEventListener('loadedmetadata', seekFrame, { once: true });
    video.addEventListener('loadeddata', seekFrame, { once: true });
    if (video.readyState >= 1) seekFrame();

    fallbackTimer = setTimeout(() => {
        if (settled) return;
        if (!isCurrent()) {
            settled = true;
            cleanup();
            return;
        }
        if (video.readyState >= 2) finish();
        else fail();
    }, 5000);
}

function revealInlineExerciseThumbnail(video) {
    const container = video && video.closest ? video.closest('[data-video-container]') : null;
    if (!container) return;

    const loading = container.querySelector('.inline-video-thumbnail-loading');
    const playOverlay = container.querySelector('.inline-play-overlay');
    video.style.opacity = '1';
    container.dataset.thumbnailState = 'ready';
    if (loading) loading.style.display = 'none';
    if (playOverlay) playOverlay.style.display = 'flex';
}

function primeInlineExerciseThumbnail(video) {
    if (!video || video.dataset.thumbnailPriming === 'true' || video.dataset.thumbnailPrimed === 'true') return;

    if (video.getAttribute('poster')) {
        video.dataset.thumbnailPrimed = 'true';
        revealInlineExerciseThumbnail(video);
        return;
    }

    video.dataset.thumbnailPriming = 'true';
    seekExerciseVideoThumbnailFrame(video, () => {
        video.dataset.thumbnailPriming = 'false';
        video.dataset.thumbnailPrimed = 'true';
        revealInlineExerciseThumbnail(video);
    }, () => {
        video.dataset.thumbnailPriming = 'false';
        const container = video.closest('[data-video-container]');
        const loading = container && container.querySelector('.inline-video-thumbnail-loading');
        if (container) container.dataset.thumbnailState = 'unavailable';
        if (loading) loading.innerHTML = '<span style="font-size:0.8rem; font-weight:750; color:rgba(255,255,255,0.88);">Tap to load exercise preview</span>';
    });
}
window.primeInlineExerciseThumbnail = primeInlineExerciseThumbnail;

// Inline video playback for workout cards
let currentInlineVideo = null;

function clearInlineVideoLoadTimer(video) {
    if (video && video._pbbInlineLoadTimer) {
        clearTimeout(video._pbbInlineLoadTimer);
        video._pbbInlineLoadTimer = null;
    }
}

function getInlineVideoStatus(container, videoUrl) {
    if (!container) return null;

    let status = container.querySelector('.inline-video-status');
    if (status) return status;

    status = document.createElement('div');
    status.className = 'inline-video-status';
    status.style.cssText = 'display:none; position:absolute; inset:0; z-index:4; background:rgba(2,6,23,0.86); color:white; align-items:center; justify-content:center; flex-direction:column; gap:10px; text-align:center; padding:16px; box-sizing:border-box;';
    status.innerHTML = `
        <div style="font-size:0.88rem; font-weight:750; line-height:1.35;">Video is stuck loading</div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
            <button type="button" data-inline-video-retry style="border:none; background:#44FF44; color:#0f172a; border-radius:10px; min-height:38px; padding:8px 12px; font-weight:800; cursor:pointer;">Retry</button>
            <button type="button" data-inline-video-open style="border:1px solid rgba(255,255,255,0.35); background:rgba(255,255,255,0.12); color:white; border-radius:10px; min-height:38px; padding:8px 12px; font-weight:800; cursor:pointer;">Open</button>
        </div>
    `;

    const retryBtn = status.querySelector('[data-inline-video-retry]');
    const openBtn = status.querySelector('[data-inline-video-open]');
    if (retryBtn) {
        retryBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            e.preventDefault();
            status.style.display = 'none';
            const video = container.querySelector('video');
            const playOverlay = container.querySelector('.inline-play-overlay');
            if (video) {
                stopInlineVideo(video);
                startInlineVideoPlayback(container, video, videoUrl, playOverlay, true);
            }
        });
    }
    if (openBtn) {
        openBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            e.preventDefault();
            window.open(videoUrl, '_blank', 'noopener');
        });
    }

    container.appendChild(status);
    return status;
}

function showInlineVideoStatus(container, videoUrl) {
    const status = getInlineVideoStatus(container, videoUrl);
    if (status) status.style.display = 'flex';
}

function hideInlineVideoStatus(container) {
    const status = container ? container.querySelector('.inline-video-status') : null;
    if (status) status.style.display = 'none';
}


function getExerciseVideoBackup(videoUrl) {
    try {
        const canonical = new URL(videoUrl, window.location.href);
        canonical.hash = ''; canonical.search = '';
        return (window.PBB_EXERCISE_VIDEO_BACKUPS || {})[canonical.href] || '';
    } catch (_) { return ''; }
}

function reportExerciseVideoPlayback(videoUrl, stage, video, attempt, reason) {
    try {
        const asset = new URL(videoUrl, window.location.href).pathname.split('/').pop();
        window.trackBalanceActivity?.('exercise_video_' + stage, {
            asset: asset.slice(0, 100), attempt, reason,
            media_code: Number(video.error?.code || 0),
            ready_state: video.readyState, network_state: video.networkState,
            online: navigator.onLine !== false
        }, { dedupeKey: asset + ':' + stage + ':' + attempt, dedupeMs: 10000 });
    } catch (_) {}
}

function startInlineVideoPlayback(container, video, videoUrl, playOverlay, reload = false) {
    if (!container || !video || !videoUrl) return;
    if (typeof window !== 'undefined' && window.resolveExerciseVideoSource) videoUrl = window.resolveExerciseVideoSource(videoUrl);
    clearInlineVideoLoadTimer(video);
    const session = {};
    video._pbbPlaybackSession = session;
    const current = () => video._pbbPlaybackSession === session && video.isConnected !== false;
    const backup = getExerciseVideoBackup(videoUrl);
    const sources = [videoUrl, videoUrl];
    if (backup) sources.push(backup);
    let attempt = 0;
    let pendingRecovery = false;
    let recoveredReported = false;
    video.dataset.exerciseThumbnailRequest = '';
    if (video.dataset.thumbnailPrimed === 'true' && Number(video.currentTime || 0) > 0) {
        try { video.currentTime = 0; } catch (_) {}
    }
    revealInlineExerciseThumbnail(video);
    video.controls = true;
    video.muted = false;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    currentInlineVideo = video;

    const fail = reason => {
        if (!current()) return;
        clearInlineVideoLoadTimer(video);
        if (playOverlay) playOverlay.style.display = 'none';
        video.controls = true;
        showInlineVideoStatus(container, videoUrl);
        reportExerciseVideoPlayback(videoUrl, 'failed', video, attempt, reason);
    };
    const recover = reason => {
        if (!current() || pendingRecovery) return;
        clearInlineVideoLoadTimer(video);
        if (attempt >= sources.length - 1 || navigator.onLine === false) { fail(reason); return; }
        pendingRecovery = true;
        reportExerciseVideoPlayback(videoUrl, 'retry', video, attempt, reason);
        video._pbbInlineLoadTimer = setTimeout(() => {
            if (!current()) return;
            pendingRecovery = false;
            attempt++;
            run(true);
        }, 750);
    };
    const armTimeout = () => {
        if (pendingRecovery) return;
        clearInlineVideoLoadTimer(video);
        video._pbbInlineLoadTimer = setTimeout(() => recover('buffer_timeout'), 12000);
    };
    const run = force => {
        if (!current()) return;
        clearInlineVideoLoadTimer(video);
        hideInlineVideoStatus(container);
        if (playOverlay) playOverlay.style.display = 'none';
        const thisAttempt = attempt;
        video.onerror = () => recover('media_error');
        video.onwaiting = armTimeout;
        video.oncanplay = () => { if (current() && !pendingRecovery) clearInlineVideoLoadTimer(video); };
        video.onplaying = () => {
            if (!current()) return;
            clearInlineVideoLoadTimer(video);
            pendingRecovery = false;
            hideInlineVideoStatus(container);
            if (playOverlay) playOverlay.style.display = 'none';
            if (attempt && !recoveredReported) {
                recoveredReported = true;
                reportExerciseVideoPlayback(videoUrl, 'recovered', video, attempt, attempt > 1 ? 'backup' : 'primary_retry');
            }
        };
        if (force || video.error || video.src !== sources[attempt]) {
            video.src = sources[attempt];
            video.load();
        }
        armTimeout();
        video.play().catch(error => {
            if (!current() || thisAttempt !== attempt || error.name === 'AbortError') return;
            if (error.name === 'NotAllowedError') {
                clearInlineVideoLoadTimer(video);
                video.controls = true;
                if (playOverlay) playOverlay.style.display = 'flex';
                reportExerciseVideoPlayback(videoUrl, 'needs_tap', video, attempt, 'playback_policy');
                return;
            }
            recover('play_rejected');
        });
    };
    run(reload);
}

function playInlineVideo(event, videoUrl) {
    event.stopPropagation();
    event.preventDefault();

    // Get the container that was clicked
    const container = event.currentTarget;
    const video = container.querySelector('video');
    const playOverlay = container.querySelector('.inline-play-overlay');

    if (!video || !videoUrl) return;
    cacheWorkoutVideosForOffline(videoUrl);

    // Stop any other playing inline video
    if (currentInlineVideo && currentInlineVideo !== video) {
        stopInlineVideo(currentInlineVideo);
    }

    // Check if video is already playing - if so, pause it
    if (!video.paused) {
        video.pause();
        clearInlineVideoLoadTimer(video);
        hideInlineVideoStatus(container);
        if (playOverlay) playOverlay.style.display = 'flex';
        video.controls = false;
        currentInlineVideo = null;
        return;
    }

    startInlineVideoPlayback(container, video, videoUrl, playOverlay);

    // Listen for video end to reset
    video.onended = function() {
        clearInlineVideoLoadTimer(video);
        hideInlineVideoStatus(container);
        if (playOverlay) playOverlay.style.display = 'flex';
        video.controls = false;
        video.currentTime = 0;
        currentInlineVideo = null;
    };

    // Listen for pause to show overlay
    video.onpause = function() {
        if (video.ended) return;
        // Small delay to allow user to use controls
        setTimeout(() => {
            if (video.paused && !video.ended) {
                if (playOverlay) playOverlay.style.display = 'flex';
            }
        }, 100);
    };
}

function stopInlineVideo(video) {
    if (!video) return;
    clearInlineVideoLoadTimer(video);
    video.pause();
    video.currentTime = 0;
    video.controls = false;
    const container = video.closest('[data-video-container]');
    if (container) {
        const playOverlay = container.querySelector('.inline-play-overlay');
        if (playOverlay) playOverlay.style.display = 'flex';
    }
}

// =====================
// YOGA TIMER FUNCTIONS
// =====================

// Parse yoga time string (e.g., "2 min", "45 sec each", "5 breaths") to seconds
function parseYogaTimeToSeconds(timeStr) {
    if (!timeStr) return 60; // default 1 min

    const str = timeStr.toLowerCase().trim();

    // Handle "X breaths" - assume 5 seconds per breath
    const breathMatch = str.match(/(\d+)\s*breaths?/);
    if (breathMatch) {
        return parseInt(breathMatch[1]) * 5;
    }

    // Handle "X min" or "X minutes"
    const minMatch = str.match(/(\d+)\s*min/);
    if (minMatch) {
        return parseInt(minMatch[1]) * 60;
    }

    // Handle "X sec" or "X seconds"
    const secMatch = str.match(/(\d+)\s*sec/);
    if (secMatch) {
        return parseInt(secMatch[1]);
    }

    // Default to 60 seconds if unparseable
    return 60;
}

// Format seconds to display string (MM:SS)
function formatYogaTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
}

// Global yoga timer state
window.yogaTimers = {};

// Start yoga timer for a specific exercise
function startYogaTimer(exerciseIdx) {
    const timer = window.yogaTimers[exerciseIdx];
    if (!timer) return;

    const timerDisplay = document.getElementById(`yoga-timer-display-${exerciseIdx}`);
    const startBtn = document.getElementById(`yoga-timer-start-${exerciseIdx}`);
    const pauseBtn = document.getElementById(`yoga-timer-pause-${exerciseIdx}`);
    const resetBtn = document.getElementById(`yoga-timer-reset-${exerciseIdx}`);
    const progressRing = document.getElementById(`yoga-timer-progress-${exerciseIdx}`);

    if (timer.interval) {
        clearInterval(timer.interval);
    }

    timer.isRunning = true;
    startBtn.style.display = 'none';
    pauseBtn.style.display = 'inline-flex';
    resetBtn.style.display = 'inline-flex';

    timer.interval = setInterval(() => {
        timer.remaining--;

        if (timer.remaining <= 0) {
            timer.remaining = 0;
            clearInterval(timer.interval);
            timer.interval = null;
            timer.isRunning = false;

            // Timer complete - play sound and show completion
            timerDisplay.textContent = '0:00';
            timerDisplay.style.color = 'var(--primary)';
            startBtn.textContent = '✓ Done';
            startBtn.style.display = 'inline-flex';
            startBtn.style.background = 'var(--primary)';
            startBtn.disabled = true;
            pauseBtn.style.display = 'none';

            // Update progress ring
            if (progressRing) {
                progressRing.style.strokeDashoffset = '0';
            }

            // Play completion sound if available
            try {
                const audio = new Audio('data:audio/wav;base64,UklGRl9vT19XQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YU');
            } catch(e) {}

            // Vibrate on mobile if available
            if (navigator.vibrate) {
                navigator.vibrate([200, 100, 200]);
            }

            return;
        }

        timerDisplay.textContent = formatYogaTime(timer.remaining);

        // Update progress ring
        if (progressRing) {
            const circumference = 2 * Math.PI * 54; // radius 54
            const progress = timer.remaining / timer.total;
            const offset = circumference * progress;
            progressRing.style.strokeDashoffset = offset;
        }
    }, 1000);
}

// Pause yoga timer
function pauseYogaTimer(exerciseIdx) {
    const timer = window.yogaTimers[exerciseIdx];
    if (!timer) return;

    if (timer.interval) {
        clearInterval(timer.interval);
        timer.interval = null;
    }
    timer.isRunning = false;

    const startBtn = document.getElementById(`yoga-timer-start-${exerciseIdx}`);
    const pauseBtn = document.getElementById(`yoga-timer-pause-${exerciseIdx}`);

    startBtn.textContent = 'Resume';
    startBtn.style.display = 'inline-flex';
    pauseBtn.style.display = 'none';
}

// Reset yoga timer
function resetYogaTimer(exerciseIdx) {
    const timer = window.yogaTimers[exerciseIdx];
    if (!timer) return;

    if (timer.interval) {
        clearInterval(timer.interval);
        timer.interval = null;
    }
    timer.remaining = timer.total;
    timer.isRunning = false;

    const timerDisplay = document.getElementById(`yoga-timer-display-${exerciseIdx}`);
    const startBtn = document.getElementById(`yoga-timer-start-${exerciseIdx}`);
    const pauseBtn = document.getElementById(`yoga-timer-pause-${exerciseIdx}`);
    const resetBtn = document.getElementById(`yoga-timer-reset-${exerciseIdx}`);
    const progressRing = document.getElementById(`yoga-timer-progress-${exerciseIdx}`);

    timerDisplay.textContent = formatYogaTime(timer.total);
    timerDisplay.style.color = 'var(--text-main)';
    startBtn.textContent = 'Start';
    startBtn.style.display = 'inline-flex';
    startBtn.style.background = 'var(--primary)';
    startBtn.disabled = false;
    pauseBtn.style.display = 'none';
    resetBtn.style.display = 'none';

    // Reset progress ring
    if (progressRing) {
        const circumference = 2 * Math.PI * 54;
        progressRing.style.strokeDashoffset = circumference;
    }
}

// Clear all yoga timers when leaving workout
function clearAllYogaTimers() {
    Object.keys(window.yogaTimers).forEach(key => {
        const timer = window.yogaTimers[key];
        if (timer && timer.interval) {
            clearInterval(timer.interval);
        }
    });
    window.yogaTimers = {};
}

// ==========================================
// INTERVAL TIMER / STOPWATCH
// ==========================================

window.intervalTimerState = {
    workSeconds: 40,
    restSeconds: 20,
    totalRounds: 6,
    currentRound: 1,
    currentPhase: 'work', // 'work', 'rest', 'countdown'
    secondsLeft: 0,
    isRunning: false,
    isPaused: false,
    interval: null,
    audioCtx: null
};

function openIntervalTimer() {
    const view = document.getElementById('view-interval-timer');
    if (view) {
        view.style.display = 'block';
        view.dataset.timerScreen = 'setup';
        view.scrollTop = 0;
        pushNavigationState('view-interval-timer', closeIntervalTimer);
        document.getElementById('interval-timer-setup').style.display = 'flex';
        document.getElementById('interval-timer-active').style.display = 'none';
        document.getElementById('interval-timer-done').style.display = 'none';
        updateIntervalPreview();
    }
}

function closeIntervalTimer() {
    // Stop any running timer
    if (window.intervalTimerState.interval) {
        clearInterval(window.intervalTimerState.interval);
        window.intervalTimerState.interval = null;
    }
    window.intervalTimerState.isRunning = false;
    window.intervalTimerState.isPaused = false;

    const view = document.getElementById('view-interval-timer');
    if (view) view.style.display = 'none';
}

function adjustIntervalValue(type, delta) {
    const inputId = type === 'work' ? 'interval-work-input' : type === 'rest' ? 'interval-rest-input' : 'interval-rounds-input';
    const input = document.getElementById(inputId);
    const min = type === 'rounds' ? 1 : (type === 'rest' ? 0 : 5);
    const max = type === 'rounds' ? 100 : 300;
    let val = parseInt(input.value) || 0;
    val = Math.max(min, Math.min(max, val + delta));
    input.value = val;
    updateIntervalPreview();
}

function updateIntervalPreview() {
    const work = parseInt(document.getElementById('interval-work-input').value) || 0;
    const rest = parseInt(document.getElementById('interval-rest-input').value) || 0;
    const rounds = parseInt(document.getElementById('interval-rounds-input').value) || 1;

    const totalSec = (work + rest) * rounds;
    const totalMin = Math.floor(totalSec / 60);
    const totalRemSec = totalSec % 60;
    const totalStr = totalRemSec > 0 ? `${totalMin}:${String(totalRemSec).padStart(2, '0')}` : `${totalMin}:00`;

    const summary = document.getElementById('interval-total-summary');
    if (summary) summary.textContent = `${totalStr} total`;
}

function formatTimerSeconds(s) {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return m > 0 ? `${m}:${String(sec).padStart(2, '0')}` : `${sec}`;
}

// Audio beep using Web Audio API
function playTimerBeep(type) {
    try {
        if (!window.intervalTimerState.audioCtx) {
            window.intervalTimerState.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        const ctx = window.intervalTimerState.audioCtx;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (type === 'work') {
            // High double beep for work
            osc.frequency.value = 880;
            gain.gain.value = 0.3;
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.15);
            // Second beep
            const osc2 = ctx.createOscillator();
            const gain2 = ctx.createGain();
            osc2.connect(gain2);
            gain2.connect(ctx.destination);
            osc2.frequency.value = 880;
            gain2.gain.value = 0.3;
            osc2.start(ctx.currentTime + 0.2);
            osc2.stop(ctx.currentTime + 0.35);
        } else if (type === 'rest') {
            // Lower single beep for rest
            osc.frequency.value = 440;
            gain.gain.value = 0.25;
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.3);
        } else if (type === 'done') {
            // Triple high beep for done
            osc.frequency.value = 1047;
            gain.gain.value = 0.3;
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.15);
            for (let i = 1; i <= 2; i++) {
                const o = ctx.createOscillator();
                const g = ctx.createGain();
                o.connect(g);
                g.connect(ctx.destination);
                o.frequency.value = 1047;
                g.gain.value = 0.3;
                o.start(ctx.currentTime + i * 0.2);
                o.stop(ctx.currentTime + i * 0.2 + 0.15);
            }
        } else if (type === 'tick') {
            // Soft tick for last 3 seconds
            osc.frequency.value = 660;
            gain.gain.value = 0.15;
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.08);
        }

        // Also vibrate if supported
        if (navigator.vibrate) {
            if (type === 'done') navigator.vibrate([200, 100, 200, 100, 200]);
            else if (type === 'work' || type === 'rest') navigator.vibrate(150);
        }
    } catch (e) { /* audio not available */ }
}

function renderRoundDots() {
    const st = window.intervalTimerState;
    const container = document.getElementById('interval-round-dots');
    if (!container) return;
    container.setAttribute('aria-label', `Round ${st.currentRound} of ${st.totalRounds}`);

    if (st.totalRounds > 12) {
        const progress = Math.max(0, Math.min(100, (st.currentRound / st.totalRounds) * 100));
        container.innerHTML = `<div class="interval-round-progress-track"><span style="width:${progress}%"></span></div>`;
        return;
    }

    let html = '';
    for (let i = 1; i <= st.totalRounds; i++) {
        const isActive = i === st.currentRound;
        const isComplete = i < st.currentRound;
        const bg = isComplete ? '#d6ad55' : (isActive ? (st.currentPhase === 'work' ? '#d6ad55' : '#a98538') : 'var(--border)');
        const size = isActive ? '14px' : '10px';
        html += `<div style="width:${size}; height:${size}; border-radius:50%; background:${bg}; transition: all 0.3s;"></div>`;
    }
    container.innerHTML = html;
}

function updateTimerRing() {
    const st = window.intervalTimerState;
    const ring = document.getElementById('interval-timer-ring');
    if (!ring) return;

    const totalForPhase = st.currentPhase === 'work' ? st.workSeconds : st.restSeconds;
    const fraction = totalForPhase > 0 ? (totalForPhase - st.secondsLeft) / totalForPhase : 0;
    const circumference = 2 * Math.PI * 115; // r=115
    ring.setAttribute('stroke-dashoffset', (fraction * circumference).toFixed(2));

    // Balance gold for work, with a quieter antique-gold rest state.
    ring.setAttribute('stroke', st.currentPhase === 'work' ? '#d6ad55' : '#a98538');
}

function startIntervalTimer() {
    const st = window.intervalTimerState;
    const view = document.getElementById('view-interval-timer');

    st.workSeconds = Math.max(5, Math.min(300, parseInt(document.getElementById('interval-work-input').value) || 30));
    st.restSeconds = Math.max(0, Math.min(300, parseInt(document.getElementById('interval-rest-input').value) || 0));
    st.totalRounds = Math.max(1, Math.min(100, parseInt(document.getElementById('interval-rounds-input').value) || 8));
    document.getElementById('interval-work-input').value = st.workSeconds;
    document.getElementById('interval-rest-input').value = st.restSeconds;
    document.getElementById('interval-rounds-input').value = st.totalRounds;
    st.currentRound = 1;
    st.currentPhase = 'work';
    st.secondsLeft = st.workSeconds;
    st.isRunning = true;
    st.isPaused = false;

    // Show active timer, hide setup
    document.getElementById('interval-timer-setup').style.display = 'none';
    document.getElementById('interval-timer-active').style.display = 'block';
    document.getElementById('interval-timer-done').style.display = 'none';
    if (view) {
        view.dataset.timerScreen = 'running';
        view.scrollTop = 0;
    }

    // Init display
    document.getElementById('interval-timer-phase').textContent = 'WORK';
    document.getElementById('interval-timer-phase').style.color = '#8a6112';
    document.getElementById('interval-timer-display').textContent = formatTimerSeconds(st.secondsLeft);
    document.getElementById('interval-timer-round').textContent = `${st.currentRound} of ${st.totalRounds}`;
    document.getElementById('interval-pause-btn').textContent = 'Pause';
    renderRoundDots();
    updateTimerRing();

    playTimerBeep('work');

    // Start ticking
    if (st.interval) clearInterval(st.interval);
    st.interval = setInterval(tickIntervalTimer, 1000);
}

function tickIntervalTimer() {
    const st = window.intervalTimerState;
    if (!st.isRunning || st.isPaused) return;

    st.secondsLeft--;

    // Countdown ticks for last 3 seconds
    if (st.secondsLeft > 0 && st.secondsLeft <= 3) {
        playTimerBeep('tick');
    }

    if (st.secondsLeft <= 0) {
        // Phase ended
        if (st.currentPhase === 'work') {
            if (st.restSeconds > 0) {
                // Switch to rest
                st.currentPhase = 'rest';
                st.secondsLeft = st.restSeconds;
                document.getElementById('interval-timer-phase').textContent = 'REST';
                document.getElementById('interval-timer-phase').style.color = '#8a6a2d';
                playTimerBeep('rest');
            } else {
                // No rest - advance round
                advanceIntervalRound();
                return;
            }
        } else {
            // Rest ended - advance round
            advanceIntervalRound();
            return;
        }
    }

    document.getElementById('interval-timer-display').textContent = formatTimerSeconds(st.secondsLeft);
    updateTimerRing();
    renderRoundDots();
}

function advanceIntervalRound() {
    const st = window.intervalTimerState;

    if (st.currentRound >= st.totalRounds) {
        // All rounds done
        completeIntervalTimer();
        return;
    }

    st.currentRound++;
    st.currentPhase = 'work';
    st.secondsLeft = st.workSeconds;

    document.getElementById('interval-timer-phase').textContent = 'WORK';
    document.getElementById('interval-timer-phase').style.color = '#8a6112';
    document.getElementById('interval-timer-round').textContent = `${st.currentRound} of ${st.totalRounds}`;
    document.getElementById('interval-timer-display').textContent = formatTimerSeconds(st.secondsLeft);
    updateTimerRing();
    renderRoundDots();
    playTimerBeep('work');
}

function completeIntervalTimer() {
    const st = window.intervalTimerState;
    const view = document.getElementById('view-interval-timer');

    clearInterval(st.interval);
    st.interval = null;
    st.isRunning = false;

    playTimerBeep('done');

    // Calculate total time
    const totalSec = (st.workSeconds + st.restSeconds) * st.totalRounds;
    const totalMin = Math.floor(totalSec / 60);
    const totalRemSec = totalSec % 60;
    const totalStr = totalRemSec > 0 ? `${totalMin}:${String(totalRemSec).padStart(2, '0')}` : `${totalMin}:00`;

    document.getElementById('interval-timer-active').style.display = 'none';
    document.getElementById('interval-timer-done').style.display = 'block';
    document.getElementById('interval-done-summary').textContent = `${st.totalRounds} round${st.totalRounds === 1 ? '' : 's'} completed \u00b7 ${totalStr}`;
    if (view) {
        view.dataset.timerScreen = 'done';
        view.scrollTop = 0;
    }
}

function togglePauseIntervalTimer() {
    const st = window.intervalTimerState;
    st.isPaused = !st.isPaused;
    document.getElementById('interval-pause-btn').textContent = st.isPaused ? 'Resume' : 'Pause';
    document.getElementById('interval-pause-btn').style.background = st.isPaused ? '#f0d27a' : '#d6ad55';
}

function resetIntervalTimer() {
    const st = window.intervalTimerState;
    const view = document.getElementById('view-interval-timer');
    if (st.interval) {
        clearInterval(st.interval);
        st.interval = null;
    }
    st.isRunning = false;
    st.isPaused = false;

    document.getElementById('interval-timer-setup').style.display = 'flex';
    document.getElementById('interval-timer-active').style.display = 'none';
    document.getElementById('interval-timer-done').style.display = 'none';
    updateIntervalPreview();
    if (view) {
        view.dataset.timerScreen = 'setup';
        view.scrollTop = 0;
    }
}

// ==========================================
// END INTERVAL TIMER
// ==========================================

let pendingVideoUrl = '';

function playVideo() {
    const direct = document.getElementById('video-direct');
    const poster = document.getElementById('video-poster');

    if(poster) poster.style.display = 'none';

    // Play Backblaze B2 video in native player
    if (direct && pendingVideoUrl) {
        direct.dataset.exerciseThumbnailRequest = '';
        direct.style.display = 'block';
        direct.style.opacity = '1';
        direct.controls = true;
        direct.muted = false;
        if (direct.src !== pendingVideoUrl) direct.src = pendingVideoUrl;
        if (direct.dataset.modalThumbnailPrimed === 'true' && Number(direct.currentTime || 0) > 0) {
            try { direct.currentTime = 0; } catch (_) {}
        }
        direct.play().catch(e => {
            console.error("Video play error:", e);
            alert("Unable to play video. The video file may not be accessible.");
        });
    }
}

function openExerciseVideo(url, title, autoplay = false) {
    console.log("Opening video for:", title);

    // 1. Resolve URL if missing
    if (!url) {
        url = findVideoMatch(title);
        if(!url) {
            console.log("No video found for:", title);
            alert("Video coming soon for: " + title);
            return;
        }
    }

    // 2. Check if this is a Google Drive video (not yet migrated)
    if (url.includes('drive.google.com')) {
        alert(`This video hasn't been migrated yet.\n\n"${title}" is still on Google Drive and needs to be uploaded to Backblaze B2.\n\nPlease check the migration list.`);
        console.log("Google Drive video not migrated:", title, url);
        return;
    }

    // 3. Only support Backblaze B2 and direct video files
    if (!url.includes('backblazeb2.com') && !url.match(/\.(mp4|mov|webm)$/i)) {
        alert(`Unsupported video format.\n\nOnly Backblaze B2 videos are supported. This video needs to be migrated: "${title}"`);
        console.log("Unsupported video format:", title, url);
        return;
    }

    // 4. Setup video for Backblaze B2
    let embedUrl = url;
    let viewUrl = url;
    let type = 'b2'; // Backblaze B2 native video

    // 5. Setup Modal State
    currentVideoUrl = viewUrl;
    pendingVideoUrl = embedUrl;
    window.pendingVideoType = type;

    // 6. Setup Modal
    const modal = document.getElementById('video-modal');
    const direct = document.getElementById('video-direct');
    const poster = document.getElementById('video-poster');
    const titleEl = document.getElementById('video-modal-title');

    if(titleEl) titleEl.innerText = title;

    // Reset video player
    if(direct) {
        direct.src = '';
        direct.style.display = 'none';
        direct.style.opacity = '0';
        direct.controls = false;
        direct.muted = true;
        direct.dataset.modalThumbnailPrimed = 'false';
    }

    // Show the play control over a decoded frame from the exercise itself.
    if(poster) {
        poster.style.display = 'flex';
        poster.style.backgroundImage = 'none';
        poster.style.backgroundColor = '#0f172a';
    }

    if (direct) {
        direct.style.display = 'block';
        direct.src = pendingVideoUrl;
        direct.load();
        seekExerciseVideoThumbnailFrame(direct, () => {
            direct.pause();
            direct.dataset.modalThumbnailPrimed = 'true';
            direct.style.opacity = '1';
            if (poster) poster.style.backgroundColor = 'transparent';
        }, () => {
            direct.style.display = 'none';
        });
    }

    modal.style.display = 'flex';

    // Autoplay and auto-close for Easter egg videos
    if (autoplay && direct) {
        // Auto-play the video after a short delay
        setTimeout(() => {
            playVideo();

            // Add event listener to close modal when video ends
            const handleVideoEnd = () => {
                closeVideoModal();
                direct.removeEventListener('ended', handleVideoEnd);
            };
            direct.addEventListener('ended', handleVideoEnd);
        }, 500);
    }
}

function openVideoNewTab() {
    if(currentVideoUrl) window.open(currentVideoUrl, '_blank');
}

function closeVideoModal() {
    const modal = document.getElementById('video-modal');
    const direct = document.getElementById('video-direct');

    modal.style.display = 'none';

    // Stop video player
    if(direct) {
        direct.dataset.exerciseThumbnailRequest = '';
        direct.pause();
        direct.src = '';
        direct.style.opacity = '0';
    }
}

// Close on background click
document.getElementById('video-modal').addEventListener('click', function(e) {
    if (e.target === this) closeVideoModal();
});
