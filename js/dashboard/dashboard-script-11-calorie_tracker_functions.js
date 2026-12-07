// ==========================================
// CALORIE TRACKER FUNCTIONS
// This file contains functions related to calorie tracking
// ==========================================

let mealCameraSource = 'widget'; // Track where camera was opened from
let mealCameraStream = null; // Camera stream (legacy, no longer used)
let capturedMealFile = null; // Captured meal photo file
const mealCapturedPhotoPreviewUrls = new Map();
const mealPhotoRecoveryInFlight = new Set();
const mealCapturedPhotoFallbacks = new Map(); // Original photos awaiting a successful upload
let selectedMealType = 'breakfast'; // Default meal type
let selectedInputMethod = null; // 'photo', 'text', or 'voice'
let isRecordingVoice = false;
let speechRecognition = null;
const NUTRITION_SUMMARY_RANGES = ['day', 'week', 'month'];
let activeNutritionSummaryRange = (function() {
    try {
        const saved = localStorage.getItem('nutritionSummaryRange');
        return NUTRITION_SUMMARY_RANGES.includes(saved) ? saved : 'day';
    } catch (e) {
        return 'day';
    }
})();
let _nutritionRangeSummaries = null;
let _nutritionRangeSummaryPromise = null;
let _lastNutritionDailyData = null;
let _lastNutritionMealsData = [];

// Auto-detect meal type based on current time
function autoDetectMealType() {
    const hour = new Date().getHours();
    if (hour < 11) return 'breakfast';
    if (hour < 15) return 'lunch';
    if (hour < 21) return 'dinner';
    return 'snack';
}

// Run fn as soon as the DOM is ready. On iOS this file is loaded with
// `document.head.appendChild(...)` ~2.5s after pbbInitComplete to reduce
// init memory pressure — which means DOMContentLoaded has already fired by
// the time we parse. A bare `document.addEventListener('DOMContentLoaded',
// fn)` therefore silently never runs on iOS, breaking every init block
// below (most visibly: the Quick Log submit button stayed disabled
// because its input listener never attached). Use this helper instead.
function _runWhenDomReady(fn) {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
        // Async to preserve the "runs after current script" semantics
        // callers implicitly relied on with DOMContentLoaded.
        setTimeout(fn, 0);
    }
}

// Simple text input modal functions
let simpleMealInputInitialized = false;

function selectSimpleMealType(type) {
    selectedMealType = type;
    document.querySelectorAll('.simple-meal-type-bubble').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.type === type);
    });
}

function selectPhotoMealType(type) {
    selectedMealType = type;
    document.querySelectorAll('.meal-photo-type-pill').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.type === type);
    });
}

function openMealTextInput(source) {
    // Keep in-app text logging in the WebView so Android does not leave an
    // invisible QuickMealActivity over the app while background analysis runs.
    if (typeof openQuickMealTextInput === 'function') {
        openQuickMealTextInput();
        return;
    }
    // Native fallback is kept for older bundles where the WebView overlay has
    // not loaded yet.
    if (window.NativePermissions && typeof window.NativePermissions.openQuickMealText === 'function') {
        window.NativePermissions.openQuickMealText();
        return;
    }
    // Final fallback (should not normally trigger — kept as a safety net)
    openMealInputModal(source);
    setTimeout(() => {
        if (typeof selectInputMethod === 'function') {
            selectInputMethod('text');
        }
    }, 50);
}

function closeMealTextModal() {
    const modal = document.getElementById('meal-text-modal');
    if (modal) modal.classList.remove('visible');
}

async function submitSimpleMealText() {
    const textarea = document.getElementById('simple-meal-input');
    const submitBtn = document.getElementById('simple-meal-submit');
    
    if (!textarea) {
        console.error('simple-meal-input not found');
        showToast('Text input not available. Please refresh and try again.', 'error');
        return;
    }
    
    const description = textarea.value.trim();

    if (description.length < 3) {
        alert('Please describe what you ate.');
        return;
    }

    // Close modal immediately and show quick confirmation so user can continue
    closeMealTextModal();
    showToast('📝 Analysing your meal in the background...', 'info');

    // Capture meal type before it can be reset
    const capturedMealType = selectedMealType;

    // Run analysis in background — user can keep using the app
    analyzeMealInBackground({
        description: description,
        mealType: capturedMealType,
        inputMethod: 'text',
        saveFn: async (nutritionData) => {
            await saveMealLogWithType({
                meal_insight: nutritionData.meal_insight,
                foodItems: nutritionData.foodItems,
                totals: nutritionData.totals,
                micronutrients: nutritionData.micronutrients,
                confidence: nutritionData.confidence,
                notes: nutritionData.notes || description,
                mealType: capturedMealType,
                inputMethod: 'text',
                mealDescription: description
            });
        }
    });
}

// ── Quick Meal Mode (app shortcut) ─────────────────────────────────
// When _quickMealMode is true, meal submission minimizes the app and
// fires a local notification with the meal summary + remaining calories.

// When a photo is attached to the Quick Log overlay (iOS camera flow or
// "cancelled shortcut" flow), these hold the captured File and its blob
// preview URL. Cleared when the overlay closes or submits.
let quickMealAttachedPhotoFile = null;
let quickMealAttachedPhotoPreviewUrl = null;

function openQuickMealTextInput() {
    const overlay = document.getElementById('quick-meal-text-overlay');
    if (!overlay) return;
    selectedMealType = autoDetectMealType();
    // Highlight the auto-detected meal type pill
    overlay.querySelectorAll('.quick-meal-type-pill').forEach(btn => {
        const isActive = btn.dataset.type === selectedMealType;
        btn.classList.toggle('active', isActive);
        btn.style.background = isActive ? 'rgba(123,168,131,0.3)' : 'transparent';
        btn.style.color = isActive ? '#fff' : '#9ca3af';
    });
    const input = document.getElementById('quick-meal-text-input');
    if (input) { input.value = ''; }

    // Reflect whether a photo has already been attached via
    // openQuickMealWithPhoto (which calls this function after staging the
    // photo). If not, hide the preview and require text before enabling.
    const hasPhoto = !!quickMealAttachedPhotoFile;
    const preview = document.getElementById('quick-meal-photo-preview');
    const subtitle = document.getElementById('quick-meal-subtitle');
    if (!hasPhoto && preview) preview.style.display = 'none';
    if (subtitle) {
        subtitle.textContent = hasPhoto
            ? 'Add a description or just tap Log Meal'
            : 'Describe what you ate';
    }

    const btn = document.getElementById('quick-meal-submit-btn');
    if (btn) {
        btn.disabled = !hasPhoto;
        btn.style.opacity = hasPhoto ? '1' : '0.5';
    }
    overlay.style.display = 'flex';
    // Only auto-focus (and auto-raise the keyboard) when there's no photo.
    // If a photo is attached the user may want to just tap Log Meal, and
    // raising the keyboard immediately covers the photo preview on iOS.
    if (!hasPhoto) {
        setTimeout(() => { if (input) input.focus(); }, 100);
    }
}

/**
 * Open the Quick Log overlay with a captured meal photo pre-attached.
 * Matches the Android QuickMealActivity flow where after taking a photo
 * the user sees a card with the photo preview and can optionally type a
 * description before tapping Log Meal. `file` is a File / Blob from a
 * `<input type=file capture=environment>` or the camera.
 */
function openQuickMealWithPhoto(file) {
    if (!file) return;
    // Release any previous preview URL
    if (quickMealAttachedPhotoPreviewUrl) {
        try { URL.revokeObjectURL(quickMealAttachedPhotoPreviewUrl); } catch (e) {}
        quickMealAttachedPhotoPreviewUrl = null;
    }
    quickMealAttachedPhotoFile = file;
    try {
        quickMealAttachedPhotoPreviewUrl = URL.createObjectURL(file);
    } catch (e) {
        quickMealAttachedPhotoPreviewUrl = null;
    }

    // Open the overlay (this will now detect the attached photo and skip
    // auto-focus / enable the submit button).
    openQuickMealTextInput();

    const preview = document.getElementById('quick-meal-photo-preview');
    const previewImg = document.getElementById('quick-meal-photo-preview-img');
    if (preview && previewImg) {
        if (quickMealAttachedPhotoPreviewUrl) {
            previewImg.src = quickMealAttachedPhotoPreviewUrl;
        }
        preview.style.display = 'block';
    }
}

function closeQuickMealTextInput() {
    const overlay = document.getElementById('quick-meal-text-overlay');
    if (overlay) overlay.style.display = 'none';
    window._quickMealMode = false;
    // Release any attached photo state so the next open starts clean.
    if (quickMealAttachedPhotoPreviewUrl) {
        try { URL.revokeObjectURL(quickMealAttachedPhotoPreviewUrl); } catch (e) {}
        quickMealAttachedPhotoPreviewUrl = null;
    }
    quickMealAttachedPhotoFile = null;
    const preview = document.getElementById('quick-meal-photo-preview');
    if (preview) preview.style.display = 'none';
}

// Quick Manual Entry — let users type calories and macros directly
// without going through the AI text/photo flow.
function openQuickManualEntry(source) {
    const overlay = document.getElementById('quick-manual-entry-overlay');
    if (!overlay) return;

    selectedMealType = autoDetectMealType();
    overlay.querySelectorAll('.quick-manual-type-pill').forEach(btn => {
        const isActive = btn.dataset.type === selectedMealType;
        btn.classList.toggle('active', isActive);
        btn.style.background = isActive ? 'rgba(123,168,131,0.3)' : 'transparent';
        btn.style.color = isActive ? '#fff' : '#9ca3af';
    });

    ['quick-manual-name','quick-manual-calories','quick-manual-protein',
     'quick-manual-carbs','quick-manual-fat','quick-manual-fiber'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });

    _quickManualUpdateSubmitState();

    overlay.style.display = 'flex';

    if (typeof pushNavigationState === 'function') {
        try { pushNavigationState('quick-manual-entry-overlay', closeQuickManualEntry); } catch (e) {}
    }

    setTimeout(() => {
        const cal = document.getElementById('quick-manual-calories');
        if (cal) cal.focus();
    }, 100);

    // Wire up input listeners once — keep the submit button disabled
    // until at least one macro/calorie has a numeric value > 0.
    if (!overlay.dataset.listenersAttached) {
        ['quick-manual-calories','quick-manual-protein',
         'quick-manual-carbs','quick-manual-fat'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('input', _quickManualUpdateSubmitState);
        });
        overlay.dataset.listenersAttached = '1';
    }
}

function closeQuickManualEntry() {
    const overlay = document.getElementById('quick-manual-entry-overlay');
    if (overlay) overlay.style.display = 'none';
}

function selectQuickManualMealType(type, el) {
    selectedMealType = type;
    const overlay = document.getElementById('quick-manual-entry-overlay');
    if (!overlay) return;
    overlay.querySelectorAll('.quick-manual-type-pill').forEach(btn => {
        const isActive = btn === el;
        btn.classList.toggle('active', isActive);
        btn.style.background = isActive ? 'rgba(123,168,131,0.3)' : 'transparent';
        btn.style.color = isActive ? '#fff' : '#9ca3af';
    });
}

function _quickManualReadNum(id) {
    const el = document.getElementById(id);
    if (!el) return 0;
    const v = parseFloat(el.value);
    return isFinite(v) && v >= 0 ? v : 0;
}

function _quickManualUpdateSubmitState() {
    const btn = document.getElementById('quick-manual-submit-btn');
    if (!btn) return;
    const anyValue = _quickManualReadNum('quick-manual-calories') > 0
        || _quickManualReadNum('quick-manual-protein') > 0
        || _quickManualReadNum('quick-manual-carbs') > 0
        || _quickManualReadNum('quick-manual-fat') > 0;
    btn.disabled = !anyValue;
    btn.style.opacity = anyValue ? '1' : '0.5';
}

async function submitQuickManualEntry() {
    const btn = document.getElementById('quick-manual-submit-btn');
    if (btn && btn.disabled) return;

    const nameEl = document.getElementById('quick-manual-name');
    const name = (nameEl && nameEl.value.trim()) || 'Quick log';

    const calories = _quickManualReadNum('quick-manual-calories');
    const protein_g = _quickManualReadNum('quick-manual-protein');
    const carbs_g = _quickManualReadNum('quick-manual-carbs');
    const fat_g = _quickManualReadNum('quick-manual-fat');
    const fiber_g = _quickManualReadNum('quick-manual-fiber');

    if (calories === 0 && protein_g === 0 && carbs_g === 0 && fat_g === 0) {
        showToast('Enter at least calories or a macro.', 'error');
        return;
    }

    if (btn) {
        btn.disabled = true;
        btn.style.opacity = '0.6';
        btn.textContent = 'Saving...';
    }

    try {
        const mealType = selectedMealType || autoDetectMealType();
        const savedMeal = await saveMealLogWithType({
            foodItems: [{
                name: name,
                calories: calories,
                protein_g: protein_g,
                carbs_g: carbs_g,
                fat_g: fat_g,
                fiber_g: fiber_g
            }],
            totals: { calories, protein_g, carbs_g, fat_g, fiber_g },
            micronutrients: {},
            confidence: 'high',
            notes: name,
            mealType: mealType,
            inputMethod: 'manual',
            mealDescription: name
        });

        if (savedMeal && savedMeal[0]?.id) {
            try {
                if (typeof awardPointsForMeal === 'function') {
                    await awardPointsForMeal(savedMeal[0].id, new Date().toISOString(), 'high', null, mealType);
                }
            } catch (e) { console.warn('awardPointsForMeal failed:', e); }
        }

        try { await recalculateDailyNutrition(); } catch (e) {}
        try { await loadTodayNutrition(); } catch (e) {}
        try { await loadMicronutrientInsights(); } catch (e) {}
        try { if (typeof checkMealBadges === 'function') checkMealBadges(); } catch (e) {}

        closeQuickManualEntry();
        showToast('Logged ' + Math.round(calories) + ' kcal!', 'success');
    } catch (err) {
        console.error('Quick manual entry save failed:', err);
        showToast('Failed to log meal. Please try again.', 'error');
    } finally {
        if (btn) {
            btn.textContent = 'Log Meal';
            _quickManualUpdateSubmitState();
        }
    }
}

// Shortcut from the Quick Log overlay → jump straight to the saved meals
// list so the user can re-log a previously built meal in one tap. Matches
// the fork/knife icon in the native Android QuickMealActivity card.
function openSavedMealsFromQuickLog() {
    closeQuickMealTextInput();
    if (typeof openRecentMealsModal === 'function') {
        // Open the modal then switch to the Saved tab once it has rendered.
        Promise.resolve(openRecentMealsModal()).then(function() {
            if (typeof switchRecentMealsTab === 'function') {
                switchRecentMealsTab('saved');
            }
        }).catch(function() {
            if (typeof switchRecentMealsTab === 'function') {
                switchRecentMealsTab('saved');
            }
        });
    }
}
window.openSavedMealsFromQuickLog = openSavedMealsFromQuickLog;

function selectQuickMealType(type, btn) {
    selectedMealType = type;
    const overlay = document.getElementById('quick-meal-text-overlay');
    if (!overlay) return;
    overlay.querySelectorAll('.quick-meal-type-pill').forEach(b => {
        const isActive = b.dataset.type === type;
        b.classList.toggle('active', isActive);
        b.style.background = isActive ? 'rgba(123,168,131,0.3)' : 'transparent';
        b.style.color = isActive ? '#fff' : '#9ca3af';
    });
}

async function submitQuickMealText() {
    const input = document.getElementById('quick-meal-text-input');
    const description = input ? input.value.trim() : '';
    const capturedPhotoFile = quickMealAttachedPhotoFile;
    const hasPhoto = !!capturedPhotoFile;

    // Android parity: allow submit with text (>=3 chars) OR a photo.
    if (!hasPhoto && description.length < 3) return;

    const capturedMealType = selectedMealType;

    // Clear the photo refs on the module-level vars BEFORE closing so that
    // closeQuickMealTextInput() doesn't revoke the blob URL we still need
    // for the background analysis pipeline.
    if (hasPhoto) {
        quickMealAttachedPhotoFile = null;
        // Keep the preview URL alive — it'll be released when the File is
        // no longer referenced. Null out our handle so the close routine
        // doesn't revoke it.
        quickMealAttachedPhotoPreviewUrl = null;
    }

    closeQuickMealTextInput();

    // Minimize app immediately — analysis runs in background
    _minimizeAppIfQuickMode();

    if (hasPhoto) {
        // Photo flow: compress → base64 → queue → processMealQueueItem.
        // This is the same pipeline handleMealPhotoSelect uses, which
        // calls /analyze-food with both the image and the description,
        // matches Android's QuickMealActivity → callAnalyzeFood path, and
        // saves the meal as input_method='photo' with the uploaded photo.
        showToast('📸 Analysing your photo in the background...', 'info');
        try {
            const compressedFile = await compressMealImage(capturedPhotoFile);
            const base64 = await fileToBase64(compressedFile);
            const base64Data = base64.split(',')[1];

            const mealId = 'meal_' + Date.now();
            const queueData = {
                base64: base64,
                base64Data: base64Data,
                description: description,
                pendingRecentMeal: null,
                timestamp: Date.now()
            };
            // processMealQueueItem reads the global `selectedMealType` at
            // save time — lock it in to the one captured when the user
            // tapped Log Meal so it doesn't drift if they navigate.
            selectedMealType = capturedMealType;
            savePendingMealToQueue(mealId, queueData);
            processMealQueueItem(mealId, queueData, capturedPhotoFile, compressedFile);
        } catch (e) {
            console.error('Quick Log photo submission failed', e);
            showMealAnalysisError('Could not prepare your photo. Please try again.');
        }
        return;
    }

    analyzeMealInBackground({
        description: description,
        mealType: capturedMealType,
        inputMethod: 'text',
        saveFn: async (nutritionData) => {
            await saveMealLogWithType({
                meal_insight: nutritionData.meal_insight,
                foodItems: nutritionData.foodItems,
                totals: nutritionData.totals,
                micronutrients: nutritionData.micronutrients,
                confidence: nutritionData.confidence,
                notes: nutritionData.notes || description,
                mealType: capturedMealType,
                inputMethod: 'text',
                mealDescription: description
            });
            // No XP for text-only meals — photo is required as evidence
            _fireQuickMealNotification(nutritionData);
        }
    });
}

// Enable/disable quick meal submit button as user types. A photo attached
// via openQuickMealWithPhoto is also enough to submit on its own — matches
// the Android QuickMealActivity canSubmit() rule.
_runWhenDomReady(function() {
    var qi = document.getElementById('quick-meal-text-input');
    if (qi) {
        qi.addEventListener('input', function() {
            var btn = document.getElementById('quick-meal-submit-btn');
            if (btn) {
                var hasText = qi.value.trim().length >= 3;
                var hasPhoto = !!quickMealAttachedPhotoFile;
                var enabled = hasText || hasPhoto;
                btn.disabled = !enabled;
                btn.style.opacity = enabled ? '1' : '0.5';
            }
        });
    }
});

/** Minimize the app if we're in quick-meal-mode (shortcut flow). */
function _minimizeAppIfQuickMode() {
    if (!window._quickMealMode) return;
    try {
        if (window.NativePermissions && typeof window.NativePermissions.minimizeApp === 'function') {
            window.NativePermissions.minimizeApp();
        }
    } catch (e) {
        console.warn('Could not minimize app:', e);
    }
}

/**
 * Fire a local notification summarising the meal that was just logged
 * and how many calories the user has remaining for the day.
 */
async function _fireQuickMealNotification(nutritionData) {
    try {
        // Build meal name
        const foodItems = Array.isArray(nutritionData.foodItems) ? nutritionData.foodItems : [];
        const mealName = (nutritionData.notes && nutritionData.notes.trim())
            ? nutritionData.notes.trim()
            : foodItems.map(i => i.name).filter(Boolean).join(', ') || 'Meal';
        const calories = Math.round(nutritionData.totals?.calories || 0);

        // Calculate remaining calories for today
        let remaining = '';
        try {
            const userId = window.currentUser?.id;
            if (userId && window.supabaseClient) {
                const today = typeof getLocalDateString === 'function' ? getLocalDateString() : new Date().toISOString().slice(0, 10);
                const { data: dn } = await window.supabaseClient
                    .from('daily_nutrition')
                    .select('total_calories, calorie_goal')
                    .eq('user_id', userId)
                    .eq('nutrition_date', today)
                    .maybeSingle();
                if (dn) {
                    const goal = dn.calorie_goal || 2000;
                    const eaten = Math.round(dn.total_calories || 0);
                    const left = Math.max(0, goal - eaten);
                    remaining = ` | ${left} cal remaining today`;
                }
            }
        } catch (e) {
            console.warn('Quick meal notification: could not fetch remaining calories', e);
        }

        const title = 'Meal Logged';
        const body = `${mealName} — ${calories} cal${remaining}`;

        // Use Capacitor LocalNotifications plugin
        var LocalNotifications = null;
        if (window.Capacitor && window.Capacitor.registerPlugin) {
            try { LocalNotifications = window.Capacitor.registerPlugin('LocalNotifications'); } catch(e) {}
        }
        if (!LocalNotifications && window.Capacitor && window.Capacitor.Plugins) {
            LocalNotifications = window.Capacitor.Plugins.LocalNotifications;
        }

        if (LocalNotifications) {
            await LocalNotifications.schedule({
                notifications: [{
                    id: 9000 + (Date.now() % 1000),
                    title: title,
                    body: body,
                    sound: 'default',
                    smallIcon: 'ic_stat_notification',
                    largeIcon: 'ic_launcher',
                    channelId: 'meal-reminders',
                    autoCancel: true
                }]
            });
            console.log('Quick meal notification fired:', body);
        }
    } catch (e) {
        console.error('Failed to fire quick meal notification:', e);
    } finally {
        // Reset quick mode
        window._quickMealMode = false;
    }
}

/**
 * Called on app startup / resume to check if QuickMealActivity left
 * pre-analysed meals in SharedPreferences. Processes ALL queued meals
 * so multiple barcode scans or text logs accumulate correctly.
 * The notification was already fired by QuickMealActivity for each item.
 */
let _processingQuickMeals = false;
async function _processQuickMealFromNative() {
    // Prevent concurrent runs (e.g. visibilitychange + onResume both firing)
    if (_processingQuickMeals) return;
    _processingQuickMeals = true;

    try {
        let meals = [];

        // Try the new queue-based method first (returns JSON array)
        if (window.NativePermissions && typeof window.NativePermissions.getPendingQuickMeals === 'function') {
            const queueJson = window.NativePermissions.getPendingQuickMeals();
            if (queueJson) {
                meals = JSON.parse(queueJson);
            }
        }

        // Fallback to legacy single-item method
        if (meals.length === 0 && window.NativePermissions && typeof window.NativePermissions.getPendingQuickMeal === 'function') {
            const singleJson = window.NativePermissions.getPendingQuickMeal();
            if (singleJson) {
                meals = [JSON.parse(singleJson)];
            }
        }

        if (meals.length === 0) return;

        console.log('Processing ' + meals.length + ' quick meal(s) from native');

        const processedDates = new Set();
        for (const data of meals) {
            try {
                const savedDate = await _processSingleQuickMeal(data);
                if (savedDate) processedDates.add(savedDate);
            } catch (e) {
                console.error('Error processing quick meal item:', e, data);
            }
        }

        // Recalculate each touched day once after all meals are processed.
        const today = getLocalDateString();
        processedDates.add(today);
        for (const date of processedDates) {
            await recalculateDailyNutrition(date);
        }
        try { await loadTodayNutrition(); } catch(e) {}
        try { await loadMicronutrientInsights(); } catch(e) {}
        try { if (typeof checkMealBadges === 'function') checkMealBadges(); } catch(e) {}

        console.log('All ' + meals.length + ' quick meal(s) persisted to Supabase');
    } catch (e) {
        console.error('Error persisting quick meals:', e);
    } finally {
        _processingQuickMeals = false;
    }
}

function getNativeQuickMealPhotoDataUrl(data) {
    if (!data) return '';

    const directUrl = String(data.photoDataUrl || data.photo_data_url || '').trim();
    if (/^data:image\//i.test(directUrl)) return directUrl;

    const rawBase64 = String(data.photoBase64 || data.photo_base64 || data.imageBase64 || data.base64 || '').trim();
    if (!rawBase64) return '';
    if (/^data:image\//i.test(rawBase64)) return rawBase64;

    const mimeType = String(data.photoMimeType || data.mimeType || 'image/jpeg').trim() || 'image/jpeg';
    return `data:${mimeType};base64,${rawBase64}`;
}

function getNativeQuickMealPhotoMimeType(data, dataUrl) {
    const direct = data ? String(data.photoMimeType || data.mimeType || '').trim() : '';
    if (direct) return direct;

    const match = String(dataUrl || '').match(/^data:([^;,]+)[;,]/i);
    return match && match[1] ? match[1] : 'image/jpeg';
}

function getNativeQuickMealPhotoExtension(mimeType) {
    const clean = String(mimeType || '').toLowerCase();
    if (clean.includes('png')) return 'png';
    if (clean.includes('webp')) return 'webp';
    if (clean.includes('heic')) return 'heic';
    if (clean.includes('heif')) return 'heif';
    return 'jpg';
}

async function nativeQuickMealPhotoDataUrlToFile(dataUrl, timestamp) {
    const mimeType = getNativeQuickMealPhotoMimeType(null, dataUrl);
    const response = await fetch(dataUrl);
    const blob = await response.blob();
    const extension = getNativeQuickMealPhotoExtension(blob.type || mimeType);
    return new File([blob], `quick-meal-${Date.now()}.${extension}`, {
        type: blob.type || mimeType,
        lastModified: Number(timestamp) || Date.now()
    });
}

async function uploadNativeQuickMealPhoto(data) {
    const existingUrl = getMealSharePhotoUrl(data);
    if (existingUrl) return existingUrl;

    const dataUrl = getNativeQuickMealPhotoDataUrl(data);
    if (!dataUrl) return '';

    const file = await nativeQuickMealPhotoDataUrlToFile(dataUrl, data && data.timestamp);
    return uploadMealPhoto(file);
}

/** Process a single quick meal entry from the native queue. */
async function _processSingleQuickMeal(data) {
    const mealType = data.mealType || autoDetectMealType();

    // Meal Builder intercept: if the builder is open and was the one
    // that launched this camera (via openBuilderCamera in meal-builder.js),
    // divert the analysed result straight into the builder as a new
    // ingredient instead of logging it as a standalone meal. The flag
    // is one-shot and cleared on first hit.
    if (window._builderInterceptNextQuickMeal
        && typeof window._isBuilderOpenForIntercept === 'function'
        && window._isBuilderOpenForIntercept()
        && data.analysisResult) {
        window._builderInterceptNextQuickMeal = false;
        try {
            const nutritionData = typeof data.analysisResult === 'string'
                ? JSON.parse(data.analysisResult) : data.analysisResult;
            if (typeof window._handleBuilderNativeQuickMeal === 'function') {
                window._handleBuilderNativeQuickMeal(nutritionData);
            }
        } catch (e) {
            console.error('Builder intercept failed, meal dropped:', e);
        }
        return;
    }

    // If the native analysis timed out, re-analyse in the WebView
    if (data.needsReanalysis && !data.analysisResult) {
        console.log('Quick meal needs re-analysis, calling API...');
        const photoDataUrl = getNativeQuickMealPhotoDataUrl(data);
        const photoBase64 = photoDataUrl ? photoDataUrl.split(',')[1] : '';
        const response = photoBase64
            ? await fetch('/.netlify/functions/analyze-food', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    imageBase64: photoBase64,
                    mimeType: getNativeQuickMealPhotoMimeType(data, photoDataUrl),
                    description: data.description || '',
                    only_verify: false
                })
            })
            : await fetch('/.netlify/functions/analyze-meal-text', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ description: data.description, mealType: mealType, userId: window.currentUser?.id || null })
            });
        if (response.ok) {
            const result = await response.json();
            if (result.success && result.data) {
                data.analysisResult = result.data;
                console.log('Re-analysis succeeded');
            } else {
                console.error('Re-analysis returned unsuccessful:', result);
                return;
            }
        } else {
            console.error('Re-analysis failed with status:', response.status);
            return;
        }
    }

    if (data.analysisResult) {
        const nutritionData = typeof data.analysisResult === 'string'
            ? JSON.parse(data.analysisResult) : data.analysisResult;
        const loggedAtMs = Number(data.timestamp || 0);
        const loggedAt = Number.isFinite(loggedAtMs) && loggedAtMs > 0
            ? new Date(loggedAtMs)
            : null;
        let nativePhotoUrl = '';
        if (data.hasPhoto || getNativeQuickMealPhotoDataUrl(data) || getMealSharePhotoUrl(data)) {
            try {
                nativePhotoUrl = await uploadNativeQuickMealPhoto(data);
            } catch (photoError) {
                console.error('Quick meal photo upload failed; saving nutrition without photo URL:', photoError);
            }
        }

        const savedMeal = await saveMealLogWithType({
            photoUrl: nativePhotoUrl || undefined,
            meal_insight: nutritionData.meal_insight,
            foodItems: nutritionData.foodItems || [],
            totals: nutritionData.totals || {},
            micronutrients: nutritionData.micronutrients || {},
            confidence: nutritionData.confidence || 'medium',
            notes: nutritionData.notes || data.description || '',
            mealType: mealType,
            inputMethod: data.inputMethod || (data.hasPhoto ? 'photo' : 'text'),
            mealDescription: data.description || '',
            clientDate: data.clientDate || (loggedAt ? getLocalDateString(loggedAt) : null),
            mealTime: data.mealTime || (loggedAt ? loggedAt.toTimeString().split(' ')[0] : null),
            analysisTimestamp: loggedAt ? loggedAt.toISOString() : null
        });

        if (!nativePhotoUrl && savedMeal && savedMeal[0]?.id) {
            const photoDataUrl = getNativeQuickMealPhotoDataUrl(data);
            if (photoDataUrl) {
                try {
                    const originalPhotoFile = await nativeQuickMealPhotoDataUrlToFile(photoDataUrl, data.timestamp);
                    rememberMealCapturedPhotoFallback(savedMeal[0], originalPhotoFile);
                } catch (fallbackError) {
                    console.warn('Could not retain native meal photo for Feed retry:', fallbackError);
                }
            }
        }

        // Award XP — quick meals deserve points just like regular meals
        if (savedMeal && savedMeal[0]?.id) {
            try {
                if (typeof awardPointsForMeal === 'function') {
                    await awardPointsForMeal(
                        savedMeal[0].id,
                        data.timestamp ? new Date(data.timestamp).toISOString() : null,
                        nutritionData.confidence || 'medium',
                        null,
                        mealType
                    );
                }
            } catch (pointsErr) {
                console.error('Error awarding points for quick meal (meal still saved):', pointsErr);
            }
        }

        // If this came from a "saved meal" tap in the QuickMealActivity overlay,
        // bump the saved meal's usage counter so the most-used ordering updates.
        if (data.inputMethod === 'saved' && data.savedMealId) {
            try {
                const { data: row } = await window.supabaseClient
                    .from('user_saved_meals')
                    .select('times_logged')
                    .eq('id', data.savedMealId)
                    .maybeSingle();
                const next = ((row && row.times_logged) || 0) + 1;
                await window.supabaseClient
                    .from('user_saved_meals')
                    .update({ times_logged: next, last_logged_at: new Date().toISOString() })
                    .eq('id', data.savedMealId);
                if (typeof window.refreshNativeSavedMealsCache === 'function') {
                    window.refreshNativeSavedMealsCache();
                }
            } catch (e) {
                console.warn('Could not bump saved meal usage:', e);
            }
        }

        console.log('Quick meal persisted:', data.description);
        return savedMeal?.[0]?.meal_date || null;
    }
}

// Re-check for pending quick meals when the app returns to the foreground.
// This handles the case where the user quick-logs a meal while the app is
// already open in the background — visibilitychange fires on app resume.
document.addEventListener('visibilitychange', function() {
    if (!document.hidden && typeof _processQuickMealFromNative === 'function') {
        _processQuickMealFromNative();
    }
});

// Open the meal input modal (primary entry point)
function openMealInputModal(source) {
    mealCameraSource = source || 'widget';
    selectedMealType = autoDetectMealType();
    selectedInputMethod = null;

    // Check if modal exists
    const modal = document.getElementById('meal-input-modal');
    if (!modal) {
        console.error('meal-input-modal not found');
        showToast('Meal input is not available. Please try again.', 'error');
        return;
    }

    // Reset UI state
    const methodsSection = document.getElementById('meal-input-methods');
    const textSection = document.getElementById('meal-text-section');
    const voiceSection = document.getElementById('meal-voice-section');
    const submitSection = document.getElementById('meal-submit-section');

    if (methodsSection) methodsSection.style.display = 'block';
    if (textSection) textSection.classList.remove('visible');
    if (voiceSection) voiceSection.classList.remove('visible');
    if (submitSection) submitSection.classList.remove('visible');

    // Reset text input
    const textInput = document.getElementById('meal-text-input');
    if (textInput) textInput.value = '';

    // Reset voice transcript
    const voiceTranscript = document.getElementById('voice-transcript');
    if (voiceTranscript) {
        voiceTranscript.textContent = 'Your spoken words will appear here...';
        voiceTranscript.dataset.final = '';
        voiceTranscript.classList.add('empty');
    }

    // Hide delete button
    const deleteBtn = document.getElementById('voice-transcript-delete');
    if (deleteBtn) deleteBtn.style.display = 'none';

    // Update meal type selection UI
    document.querySelectorAll('.meal-type-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.type === selectedMealType);
    });

    // Update submit button state
    updateSubmitButtonState();

    // Hide Spotify mini player during meal flow
    const spotifyMini = document.getElementById('spotify-now-playing');
    if (spotifyMini) spotifyMini.style.display = 'none';

    // Show modal
    if (modal) modal.classList.add('visible');
}

// Close meal input modal
function closeMealInputModal() {
    const modal = document.getElementById('meal-input-modal');
    if (modal) modal.classList.remove('visible');

    // Stop voice recording if active
    if (isRecordingVoice && speechRecognition) {
        speechRecognition.stop();
        isRecordingVoice = false;
    }

    // Restore Spotify mini player if music is playing and no other meal flow is active
    if (window._snpPlaying && !isMealFlowActive()) {
        const spotifyMini = document.getElementById('spotify-now-playing');
        if (spotifyMini) spotifyMini.style.display = 'block';
    }
}

// Select meal type
function selectMealType(type) {
    selectedMealType = type;
    document.querySelectorAll('.meal-type-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.type === type);
    });
}

// Select input method
function selectInputMethod(method) {
    selectedInputMethod = method;

    const methodsSection = document.getElementById('meal-input-methods');
    const textSection = document.getElementById('meal-text-section');
    const voiceSection = document.getElementById('meal-voice-section');
    const submitSection = document.getElementById('meal-submit-section');

    if (method === 'photo') {
        // Close modal and open camera
        closeMealInputModal();
        openMealCameraDirect(mealCameraSource);
    } else if (method === 'text') {
        // Show text input
        if (methodsSection) methodsSection.style.display = 'none';
        if (textSection) textSection.classList.add('visible');
        if (voiceSection) voiceSection.classList.remove('visible');
        if (submitSection) submitSection.classList.add('visible');

        // Focus text input
        setTimeout(() => {
            const textInput = document.getElementById('meal-text-input');
            if (textInput) textInput.focus();
        }, 100);
    } else if (method === 'voice') {
        // Show voice input
        if (methodsSection) methodsSection.style.display = 'none';
        if (textSection) textSection.classList.remove('visible');
        if (voiceSection) voiceSection.classList.add('visible');
        if (submitSection) submitSection.classList.add('visible');

        // Check for speech recognition support
        if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
            alert('Voice input is not supported in your browser. Please use Chrome or Safari.');
            selectInputMethod('text');
        }
    }

    updateSubmitButtonState();
}

// Update submit button state
function updateSubmitButtonState() {
    const submitBtn = document.getElementById('meal-submit-btn');
    if (!submitBtn) return;

    let hasContent = false;

    if (selectedInputMethod === 'text') {
        const textInput = document.getElementById('meal-text-input');
        hasContent = textInput && textInput.value.trim().length >= 3;
    } else if (selectedInputMethod === 'voice') {
        const voiceTranscript = document.getElementById('voice-transcript');
        hasContent = voiceTranscript && !voiceTranscript.classList.contains('empty') && voiceTranscript.textContent.trim().length >= 3;
    }

    submitBtn.disabled = !hasContent;
}

// Toggle voice recording
function toggleVoiceRecording() {
    if (isRecordingVoice) {
        stopVoiceRecording();
    } else {
        startVoiceRecording();
    }
}

// Start voice recording — prefers native Android SpeechRecognizer (much more
// accurate in a WebView) and falls back to the Web Speech API for browsers.
function startVoiceRecording() {
    // On native Android, request microphone permission before starting speech recognition
    // so the native "Allow microphone?" dialog appears instead of a silent denial.
    if (window.NativePermissions && typeof window.NativePermissions.hasMicrophonePermission === 'function') {
        if (!window.NativePermissions.hasMicrophonePermission()) {
            const statusText = document.getElementById('voice-status');
            if (statusText) statusText.textContent = 'Requesting microphone access...';
            window._onNativeMicrophonePermission = function(granted) {
                window._onNativeMicrophonePermission = null;
                if (granted) {
                    startVoiceRecording();
                } else {
                    if (statusText) statusText.textContent = 'Tap the microphone to try again';
                    showPermissionRecoveryDialog('microphone');
                }
            };
            window.NativePermissions.requestMicrophonePermission();
            return;
        }
    }

    // Use native Android SpeechRecognizer when available (far more accurate than Web Speech API in WebViews)
    if (window.NativePermissions && typeof window.NativePermissions.startNativeSpeechRecognition === 'function') {
        _startNativeVoiceRecording();
        return;
    }

    // Fallback: Web Speech API for desktop browsers
    _startWebSpeechRecording();
}

// Native Android speech recognition via the MainActivity bridge
function _startNativeVoiceRecording() {
    const recordBtn = document.getElementById('voice-record-btn');
    const statusText = document.getElementById('voice-status');
    const transcript = document.getElementById('voice-transcript');

    // Set up callbacks from native side
    window._onNativeSpeechStart = function() {
        isRecordingVoice = true;
        if (recordBtn) recordBtn.classList.add('recording');
        if (statusText) statusText.textContent = 'Listening... Tap to stop';
        if (transcript) {
            transcript.textContent = '';
            transcript.dataset.final = '';
            transcript.classList.remove('empty');
        }
    };

    window._onNativeSpeechResult = function(text, isFinal) {
        if (!transcript) return;
        if (isFinal) {
            const currentFinal = transcript.dataset.final || '';
            const separator = currentFinal.length > 0 ? ' ' : '';
            transcript.dataset.final = currentFinal + separator + text;
            transcript.textContent = transcript.dataset.final;
        } else {
            // Show interim results
            transcript.textContent = (transcript.dataset.final || '') + ' ' + text;
        }
        if (transcript.textContent.trim().length > 0) {
            transcript.classList.remove('empty');
            const deleteBtn = document.getElementById('voice-transcript-delete');
            if (deleteBtn) deleteBtn.style.display = 'block';
        }
        updateSubmitButtonState();
    };

    window._onNativeSpeechError = function(error) {
        console.error('Native speech recognition error:', error);
        if (error === 'permission-denied') {
            if (statusText) statusText.textContent = 'Tap the microphone to try again';
            stopVoiceRecording();
            showPermissionRecoveryDialog('microphone');
        }
        // Other errors (no-match, timeout) are handled by auto-restart on the native side
    };

    window.NativePermissions.startNativeSpeechRecognition();
}

// Web Speech API fallback for desktop browsers
function _startWebSpeechRecording() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        alert('Voice input is not supported in your browser.');
        return;
    }

    speechRecognition = new SpeechRecognition();
    speechRecognition.continuous = true;
    speechRecognition.interimResults = true;
    speechRecognition.lang = 'en-US';

    const recordBtn = document.getElementById('voice-record-btn');
    const statusText = document.getElementById('voice-status');
    const transcript = document.getElementById('voice-transcript');

    speechRecognition.onstart = function() {
        isRecordingVoice = true;
        if (recordBtn) recordBtn.classList.add('recording');
        if (statusText) statusText.textContent = 'Listening... Tap to stop';
        if (transcript) {
            transcript.textContent = '';
            transcript.dataset.final = '';
            transcript.classList.remove('empty');
        }
    };

    speechRecognition.onresult = function(event) {
        let finalTranscript = '';
        let interimTranscript = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i];
            if (result.isFinal) {
                finalTranscript += result[0].transcript;
            } else {
                interimTranscript += result[0].transcript;
            }
        }

        if (transcript) {
            const currentFinal = transcript.dataset.final || '';
            transcript.dataset.final = currentFinal + finalTranscript;
            transcript.textContent = transcript.dataset.final + interimTranscript;

            if (transcript.textContent.trim().length > 0) {
                transcript.classList.remove('empty');
                const deleteBtn = document.getElementById('voice-transcript-delete');
                if (deleteBtn) deleteBtn.style.display = 'block';
            }
        }

        updateSubmitButtonState();
    };

    speechRecognition.onerror = function(event) {
        console.error('Speech recognition error:', event.error);
        if (statusText) {
            if (event.error === 'not-allowed') {
                statusText.textContent = 'Microphone access denied. Please enable it in settings.';
            } else {
                statusText.textContent = 'Error: ' + event.error + '. Tap to try again.';
            }
        }
        stopVoiceRecording();
    };

    speechRecognition.onend = function() {
        stopVoiceRecording();
    };

    try {
        speechRecognition.start();
    } catch (e) {
        console.error('Failed to start speech recognition:', e);
        alert('Failed to start voice input. Please check microphone permissions.');
    }
}

// Stop voice recording
function stopVoiceRecording() {
    // Stop native Android speech recognizer if active
    if (window.NativePermissions && typeof window.NativePermissions.stopNativeSpeechRecognition === 'function') {
        try { window.NativePermissions.stopNativeSpeechRecognition(); } catch (e) {}
    }
    // Stop Web Speech API if active
    if (speechRecognition) {
        try {
            speechRecognition.stop();
        } catch (e) {
            console.log('Speech recognition already stopped');
        }
    }

    isRecordingVoice = false;

    const recordBtn = document.getElementById('voice-record-btn');
    const statusText = document.getElementById('voice-status');
    const transcript = document.getElementById('voice-transcript');

    if (recordBtn) recordBtn.classList.remove('recording');
    if (statusText) statusText.textContent = 'Tap the microphone to record again';

    // Check if we got any content
    if (transcript && (!transcript.textContent || transcript.textContent.trim().length === 0)) {
        transcript.textContent = 'Your spoken words will appear here...';
        transcript.classList.add('empty');
    }

    updateSubmitButtonState();
}

// Clear voice transcript
function clearVoiceTranscript() {
    const transcript = document.getElementById('voice-transcript');
    const deleteBtn = document.getElementById('voice-transcript-delete');
    const statusText = document.getElementById('voice-status');

    if (transcript) {
        transcript.textContent = 'Your spoken words will appear here...';
        transcript.dataset.final = '';
        transcript.classList.add('empty');
    }

    if (deleteBtn) {
        deleteBtn.style.display = 'none';
    }

    if (statusText) {
        statusText.textContent = 'Tap the microphone and describe your meal';
    }

    updateSubmitButtonState();
}

// Submit meal description (text or voice)
async function submitMealDescription() {
    let description = '';

    if (selectedInputMethod === 'text') {
        const textInput = document.getElementById('meal-text-input');
        description = textInput ? textInput.value.trim() : '';
    } else if (selectedInputMethod === 'voice') {
        const voiceTranscript = document.getElementById('voice-transcript');
        description = voiceTranscript ? voiceTranscript.textContent.trim() : '';
    }

    if (description.length < 3) {
        alert('Please describe what you ate.');
        return;
    }

    // Capture values before closing (modal resets them)
    const capturedMealType = selectedMealType;
    const capturedInputMethod = selectedInputMethod;

    // Close modal immediately so user can continue using the app
    closeMealInputModal();
    showToast('📝 Analysing your meal in the background...', 'info');

    // Run analysis in background
    analyzeMealInBackground({
        description: description,
        mealType: capturedMealType,
        inputMethod: capturedInputMethod,
        saveFn: async (nutritionData) => {
            await saveMealLogWithType({
                meal_insight: nutritionData.meal_insight,
                foodItems: nutritionData.foodItems,
                totals: nutritionData.totals,
                micronutrients: nutritionData.micronutrients,
                confidence: nutritionData.confidence,
                notes: nutritionData.notes,
                mealType: capturedMealType,
                inputMethod: capturedInputMethod,
                mealDescription: description
            });
        }
    });
}

// ========== Recent Meals Feature ==========

// Track which recent meal is currently selected for confirm step
let _selectedRecentMealIndex = null;
let _pendingRecentMeal = null; // Store meal data during photo verification flow
let _nativeRecentMealsCacheLastRefresh = 0;

function pushRecentMealsToNative(meals) {
    try {
        if (!window.NativePermissions || typeof window.NativePermissions.setRecentMealsCache !== 'function') return;
        var slim = (meals || []).slice(0, 50).map(function(meal) {
            return {
                name: getRecentMealName(meal),
                food_items: meal.food_items || [],
                calories: parseFloat(meal.calories) || 0,
                protein_g: parseFloat(meal.protein_g) || 0,
                carbs_g: parseFloat(meal.carbs_g) || 0,
                fat_g: parseFloat(meal.fat_g) || 0,
                fiber_g: parseFloat(meal.fiber_g) || 0,
                micronutrients: meal.micronutrients || {},
                meal_description: meal.meal_description || '',
                meal_type: meal.meal_type || '',
                notes: meal.notes || ''
            };
        });
        window.NativePermissions.setRecentMealsCache(JSON.stringify(slim));
    } catch (e) {
        console.warn('pushRecentMealsToNative failed:', e);
    }
}

async function refreshNativeRecentMealsCache(force) {
    try {
        if (!window.NativePermissions || typeof window.NativePermissions.setRecentMealsCache !== 'function') return;
        var now = Date.now();
        if (!force && now - _nativeRecentMealsCacheLastRefresh < 5 * 60 * 1000) return;
        if (!window.supabaseClient) return;
        var userId = window.currentUser?.id;
        if (!userId) return;

        _nativeRecentMealsCacheLastRefresh = now;
        var thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        var sinceDate = getLocalDateString(thirtyDaysAgo);

        var { data: meals, error } = await window.supabaseClient
            .from('meal_logs')
            .select('food_items, calories, protein_g, carbs_g, fat_g, fiber_g, micronutrients, meal_description, meal_type, notes')
            .eq('user_id', userId)
            .gte('meal_date', sinceDate)
            .order('created_at', { ascending: false })
            .limit(100);

        if (error) return;
        pushRecentMealsToNative(deduplicateRecentMeals(meals || []));
    } catch (e) {
        console.warn('refreshNativeRecentMealsCache failed:', e);
    }
}

// Open the recent meals modal and load data
async function openRecentMealsModal() {
    const modal = document.getElementById('recent-meals-modal');
    if (modal) modal.classList.add('visible');
    // Reset the Recent / Saved tab toggle back to "Recent" each open
    const tabs = document.querySelectorAll('.recent-meals-tab');
    tabs.forEach(function(t) { t.classList.toggle('active', t.getAttribute('data-tab') === 'recent'); });
    showRecentMealsList();
    await loadRecentMeals();
}

// Close the recent meals modal
function closeRecentMealsModal() {
    const modal = document.getElementById('recent-meals-modal');
    if (modal) modal.classList.remove('visible');
    _selectedRecentMealIndex = null;
}

// Toggle between the list view and the confirm view
function showRecentMealsList() {
    const list = document.getElementById('recent-meals-list');
    const confirm = document.getElementById('recent-meal-confirm');
    const title = document.getElementById('recent-meals-title');
    if (list) list.style.display = '';
    if (confirm) confirm.classList.remove('active');
    if (title) title.textContent = 'Your Meals';
    _selectedRecentMealIndex = null;
}

function showRecentMealConfirm(index) {
    const meal = window._recentMealsData && window._recentMealsData[index];
    if (!meal) return;

    _selectedRecentMealIndex = index;

    const foodNames = getRecentMealName(meal);
    const cal = Math.round(meal.calories || 0);
    const protein = Math.round(meal.protein_g || 0);
    const carbs = Math.round(meal.carbs_g || 0);
    const fat = Math.round(meal.fat_g || 0);

    const nameEl = document.getElementById('recent-meal-confirm-name');
    const macrosEl = document.getElementById('recent-meal-confirm-macros');
    if (nameEl) nameEl.textContent = foodNames;
    if (macrosEl) macrosEl.textContent = cal + ' cal \u00B7 P: ' + protein + 'g \u00B7 C: ' + carbs + 'g \u00B7 F: ' + fat + 'g';

    const list = document.getElementById('recent-meals-list');
    const confirm = document.getElementById('recent-meal-confirm');
    const title = document.getElementById('recent-meals-title');
    if (list) list.style.display = 'none';
    if (confirm) confirm.classList.add('active');
    if (title) title.textContent = 'Add Meal';
}

// Helper to get display name for a meal
function getRecentMealName(meal) {
    if (Array.isArray(meal.food_items) && meal.food_items.length > 0) {
        return meal.food_items.map(function(item) { return item.name; }).join(', ');
    }
    return meal.meal_description || 'Meal';
}

// Load recent meals from the database (unique meals from last 30 days)
async function loadRecentMeals() {
    var listEl = document.getElementById('recent-meals-list');
    if (!listEl) return;

    listEl.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-muted);">Loading recent meals...</div>';

    try {
        if (!window.supabaseClient) return;
        var userId = window.currentUser?.id;
        if (!userId) return;

        var thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        var sinceDate = getLocalDateString(thirtyDaysAgo);

        var { data: meals, error } = await window.supabaseClient
            .from('meal_logs')
            .select('food_items, calories, protein_g, carbs_g, fat_g, fiber_g, micronutrients, meal_description, photo_url, meal_type, notes')
            .eq('user_id', userId)
            .gte('meal_date', sinceDate)
            .order('created_at', { ascending: false })
            .limit(100);

        if (error) {
            console.error('Error loading recent meals:', error);
            listEl.innerHTML = '<div class="recent-meals-empty"><p>Could not load recent meals.</p></div>';
            return;
        }

        if (!meals || meals.length === 0) {
            listEl.innerHTML = '<div class="recent-meals-empty"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg><p>No recent meals yet.<br><span style="font-size:0.85rem;">Your logged meals will appear here.</span></p></div>';
            pushRecentMealsToNative([]);
            return;
        }

        var uniqueMeals = deduplicateRecentMeals(meals);
        pushRecentMealsToNative(uniqueMeals);
        renderRecentMealsList(listEl, uniqueMeals);

    } catch (err) {
        console.error('Error in loadRecentMeals:', err);
        listEl.innerHTML = '<div class="recent-meals-empty"><p>Something went wrong.</p></div>';
    }
}

// Deduplicate by sorted food item names
function deduplicateRecentMeals(meals) {
    var seen = new Map();
    for (var i = 0; i < meals.length; i++) {
        var key = getMealKey(meals[i]);
        if (!seen.has(key)) seen.set(key, meals[i]);
    }
    return Array.from(seen.values());
}

function getMealKey(meal) {
    if (Array.isArray(meal.food_items) && meal.food_items.length > 0) {
        return meal.food_items.map(function(item) { return (item.name || '').toLowerCase().trim(); }).sort().join('|');
    }
    if (meal.meal_description) return meal.meal_description.toLowerCase().trim();
    return 'meal-' + meal.calories + '-' + meal.protein_g;
}

// Render the list of recent meals
function renderRecentMealsList(container, meals) {
    if (!meals || meals.length === 0) {
        container.innerHTML = '<div class="recent-meals-empty"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg><p>No recent meals yet.<br><span style="font-size:0.85rem;">Your logged meals will appear here.</span></p></div>';
        return;
    }

    var html = '';
    for (var i = 0; i < meals.length; i++) {
        var meal = meals[i];
        var foodNames = getRecentMealName(meal);
        var cal = Math.round(meal.calories || 0);
        var protein = Math.round(meal.protein_g || 0);
        var carbs = Math.round(meal.carbs_g || 0);
        var fat = Math.round(meal.fat_g || 0);

        var hasPhoto = meal.photo_url && meal.photo_url.trim() !== '' && meal.photo_url !== 'text-input';
        var iconHtml = hasPhoto
            ? '<div class="recent-meal-icon"><img src="' + meal.photo_url + '" alt="" referrerpolicy="no-referrer" onerror="this.parentElement.innerHTML=\'&#127869;\'"></div>'
            : '<div class="recent-meal-icon">&#127869;</div>';

        html += '<div class="recent-meal-item" onclick="showRecentMealConfirm(' + i + ')">'
            + iconHtml
            + '<div class="recent-meal-info">'
            + '<div class="recent-meal-name">' + foodNames + '</div>'
            + '<div class="recent-meal-macros">' + cal + ' cal &middot; P: ' + protein + 'g &middot; C: ' + carbs + 'g &middot; F: ' + fat + 'g</div>'
            + '</div>'
            + '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2" style="flex-shrink:0;"><polyline points="9 18 15 12 9 6"></polyline></svg>'
            + '</div>';
    }

    container.innerHTML = html;
    window._recentMealsData = meals;
}

function openCameraWithCallback(callback) {
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.capture = 'environment';
    fileInput.style.display = 'none';
    let hasProcessedFile = false;
    fileInput.onchange = function(e) {
        if (hasProcessedFile) return;
        hasProcessedFile = true;
        const file = e.target.files[0];
        callback(file);
    };
    // For iOS Safari compatibility
    document.body.appendChild(fileInput);
    fileInput.click();
    setTimeout(() => { document.body.removeChild(fileInput); }, 100);
}

// "Add with Photo" — opens camera, uploads photo, saves meal + awards XP
function recentMealAddWithPhoto() {
    var meal = window._recentMealsData && window._recentMealsData[_selectedRecentMealIndex];
    if (!meal) return;

    // Close modal
    closeRecentMealsModal();

    // Open the unified camera instead of the system camera
    _pendingRecentMeal = meal;
    openMealCameraDirect('recent');
}

// Legacy function - kept for reference, but recentMealAddWithPhoto now uses openMealCameraDirect
function _legacyRecentMealAddWithPhoto() {
    var meal = window._recentMealsData && window._recentMealsData[_selectedRecentMealIndex];
    if (!meal) return;

    // Close modal
    closeRecentMealsModal();

    // Open getUserMedia camera instead of file input (which opens gallery in Capacitor WebView)
    openCameraWithCallback(async function(file) {
        if (!file || !file.type.startsWith('image/')) {
            showToast('No valid photo taken. Meal not added.', 'error');
            return;
        }

        showToast('Uploading photo and saving meal...', 'info');

        try {
            // Compress the photo before uploading (phone photos can be 5-15MB)
            var compressedFile = await compressMealImage(file);

            // Upload the photo
            var photoUrl = await uploadMealPhoto(compressedFile);

            // Save the meal with the photo URL
            var mealType = typeof autoDetectMealType === 'function' ? autoDetectMealType() : 'snack';
            if (typeof selectedMealType !== 'undefined') {
                selectedMealType = mealType;
            }

            var savedMeal = await saveMealLogWithType({
                photoUrl: photoUrl,
                foodItems: meal.food_items || [],
                totals: {
                    calories: parseFloat(meal.calories) || 0,
                    protein_g: parseFloat(meal.protein_g) || 0,
                    carbs_g: parseFloat(meal.carbs_g) || 0,
                    fat_g: parseFloat(meal.fat_g) || 0,
                    fiber_g: parseFloat(meal.fiber_g) || 0
                },
                micronutrients: meal.micronutrients || {},
                confidence: 'high',
                notes: meal.notes || getRecentMealName(meal),
                mealType: mealType,
                inputMethod: 'photo',
                mealDescription: getRecentMealName(meal)
            });

            // Award XP points since there's a photo
            if (savedMeal && savedMeal[0]?.id) {
                try {
                    var photoTimestamp = file.lastModified ? new Date(file.lastModified).toISOString() : new Date().toISOString();
                    var base64ForHash = null;
                    if (typeof fileToBase64 === 'function') {
                        base64ForHash = await fileToBase64(file);
                    }
                    var photoHash = null;
                    if (window.db?.points?.generatePhotoHash && base64ForHash) {
                        photoHash = await window.db.points.generatePhotoHash(base64ForHash);
                    }
                    if (typeof awardPointsForMeal === 'function') {
                        await awardPointsForMeal(savedMeal[0].id, photoTimestamp, 'high', photoHash);
                    }
                } catch (pointsErr) {
                    console.error('Error awarding points (meal still saved):', pointsErr);
                }
            }

            if (typeof recalculateDailyNutrition === 'function') await recalculateDailyNutrition();
            if (typeof loadTodayNutrition === 'function') await loadTodayNutrition();
            try { if (typeof loadMicronutrientInsights === 'function') await loadMicronutrientInsights(); } catch(e) {}
            try { if (typeof checkMealBadges === 'function') checkMealBadges(); } catch(e) {}

            showToast('Meal added with photo! +1 XP', 'success');

        } catch (err) {
            console.error('Error adding recent meal with photo:', err);
            showToast('Failed to add meal: ' + (err.message || 'Please try again.'), 'error');
        }
    });
}

// "Quick Add" — saves meal without photo (no XP)
async function recentMealQuickAdd() {
    var meal = window._recentMealsData && window._recentMealsData[_selectedRecentMealIndex];
    if (!meal) return;

    var foodNames = getRecentMealName(meal);

    closeRecentMealsModal();
    showToast('Adding "' + foodNames.substring(0, 40) + '"...', 'info');

    try {
        var mealType = autoDetectMealType();
        selectedMealType = mealType;

        var savedMeal = await saveMealLogWithType({
            foodItems: meal.food_items || [],
            totals: {
                calories: parseFloat(meal.calories) || 0,
                protein_g: parseFloat(meal.protein_g) || 0,
                carbs_g: parseFloat(meal.carbs_g) || 0,
                fat_g: parseFloat(meal.fat_g) || 0,
                fiber_g: parseFloat(meal.fiber_g) || 0
            },
            micronutrients: meal.micronutrients || {},
            confidence: 'high',
            notes: meal.notes || foodNames,
            mealType: mealType,
            inputMethod: 'recent',
            mealDescription: foodNames
        });

        await recalculateDailyNutrition();
        await loadTodayNutrition();
        try { await loadMicronutrientInsights(); } catch(e) {}
        try { if (typeof checkMealBadges === 'function') checkMealBadges(); } catch(e) {}

        showToast('"' + foodNames.substring(0, 30) + '" added!', 'success');

    } catch (err) {
        console.error('Error quick-adding recent meal:', err);
        showToast('Failed to add meal. Please try again.', 'error');
    }
}

// ========== End Recent Meals Feature ==========

// Background meal analysis — fires off the API call and saves results without blocking the UI
async function analyzeMealInBackground({ description, mealType, inputMethod, saveFn }) {
    try {
        const response = await fetch('/.netlify/functions/analyze-meal-text', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ description, mealType, userId: window.currentUser?.id || null })
        });

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
            throw new Error(errorData.error || 'Failed to analyze meal. Server returned error.');
        }

        const result = await response.json();

        if (!result.success || !result.data) {
            throw new Error('Invalid response from analysis. Please try again.');
        }

        const nutritionData = result.data;

        // Save using the provided save function
        await saveFn(nutritionData);

        // Refresh the UI with new data
        await recalculateDailyNutrition();
        await loadTodayNutrition();

        // Refresh micronutrient bars
        await loadMicronutrientInsights();

        // Check meal badges
        try { if (typeof checkMealBadges === 'function') checkMealBadges(); } catch(e) {}

        // In quick mode the notification was already fired inside saveFn — skip the popup
        if (!window._quickMealMode) {
            showMealAnalysisSuccess(nutritionData);
        }

    } catch (error) {
        console.error('Background meal analysis error:', error);
        showMealAnalysisError(error.message || 'Failed to analyze meal. Please try again.');
    }
}

function normalizeMealDateForSave(value) {
    const date = String(value || '').trim().slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

function normalizeMealTimeForSave(value) {
    const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    const second = Number(match[3] || 0);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`;
}

function getMealFeedSharedSet() {
    if (!window._pbbMealFeedSharedIds) window._pbbMealFeedSharedIds = new Set();
    return window._pbbMealFeedSharedIds;
}

const MEAL_FEED_SHARE_XP = 15;

function getMealFeedShareButtonText() {
    return isMealFeedShareUsedToday()
        ? 'Share meal to Feed'
        : `Share meal to Feed (+${MEAL_FEED_SHARE_XP} XP)`;
}

function getMealFeedShareDayKey(date = new Date()) {
    try {
        const parts = new Intl.DateTimeFormat('en-AU', {
            timeZone: 'Australia/Brisbane',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).formatToParts(date);
        const byType = {};
        parts.forEach(part => { byType[part.type] = part.value; });
        if (byType.year && byType.month && byType.day) {
            return `${byType.year}-${byType.month}-${byType.day}`;
        }
    } catch (_) {}
    return (typeof getLocalDateString === 'function') ? getLocalDateString(date) : new Date(date).toISOString().slice(0, 10);
}

function isMealFeedShareUsedToday() {
    const dayKey = getMealFeedShareDayKey();
    try {
        return localStorage.getItem('pbbMealSharedToFeedDay_' + dayKey) === '1';
    } catch (_) {
        return false;
    }
}

function markMealFeedShareUsedToday() {
    const dayKey = getMealFeedShareDayKey();
    try {
        localStorage.setItem('pbbMealSharedToFeedDay_' + dayKey, '1');
    } catch (_) {}
}
window.markMealFeedShareUsedToday = markMealFeedShareUsedToday;

function isMealInstagramShareUsedToday() {
    const dayKey = getMealFeedShareDayKey();
    try {
        return localStorage.getItem('pbbMealSharedToInstagramDay_' + dayKey) === '1';
    } catch (_) {
        return false;
    }
}

function markMealInstagramShareUsedToday() {
    const dayKey = getMealFeedShareDayKey();
    try {
        localStorage.setItem('pbbMealSharedToInstagramDay_' + dayKey, '1');
    } catch (_) {}
}
window.markMealInstagramShareUsedToday = markMealInstagramShareUsedToday;

function getMealInstagramShareButtonText() {
    return isMealInstagramShareUsedToday() ? 'IG Story' : `IG Story (+${MEAL_FEED_SHARE_XP} XP)`;
}

const PBB_PENDING_MEAL_INSTAGRAM_SHARE_KEY = 'pbbPendingMealInstagramShare';
let pbbMealInstagramReturnFinalizing = false;

function readPendingMealInstagramShare() {
    try {
        const raw = localStorage.getItem(PBB_PENDING_MEAL_INSTAGRAM_SHARE_KEY);
        if (!raw) return null;
        const receipt = JSON.parse(raw);
        if (!receipt || !receipt.mealId || !receipt.startedAt) return null;
        if ((Date.now() - Number(receipt.startedAt)) > (30 * 60 * 1000)) {
            localStorage.removeItem(PBB_PENDING_MEAL_INSTAGRAM_SHARE_KEY);
            return null;
        }
        return receipt;
    } catch (_) {
        return null;
    }
}

function writePendingMealInstagramShare(receipt) {
    try {
        localStorage.setItem(PBB_PENDING_MEAL_INSTAGRAM_SHARE_KEY, JSON.stringify(receipt));
    } catch (_) {}
}

function queuePendingMealInstagramShare(mealId, target) {
    writePendingMealInstagramShare({
        mealId: String(mealId),
        target: target === 'feed' ? 'feed' : 'story',
        userId: String(window.currentUser?.id || ''),
        startedAt: Date.now(),
        leftBalance: false
    });
}

function clearPendingMealInstagramShare() {
    try {
        localStorage.removeItem(PBB_PENDING_MEAL_INSTAGRAM_SHARE_KEY);
    } catch (_) {}
}

function markPendingMealInstagramShareLeftBalance() {
    const receipt = readPendingMealInstagramShare();
    if (!receipt) return;
    receipt.leftBalance = true;
    writePendingMealInstagramShare(receipt);
}

function refreshMealInstagramShareButtons() {
    document.querySelectorAll(
        '#mealDetailIgStoryBtn,#mealBreakdownIgBtn,#meal-feed-share-prompt button[onclick*="sharePendingMealToInstagram"]'
    ).forEach(button => {
        if (!button) return;
        const prompt = button.closest('#meal-feed-share-prompt');
        if (prompt) {
            const alreadyOpened = prompt.dataset.instagramShared === 'true';
            button.disabled = alreadyOpened;
            button.style.opacity = alreadyOpened ? '0.65' : '1';
            button.style.cursor = alreadyOpened ? 'default' : 'pointer';
            button.textContent = alreadyOpened ? 'IG Story shared' : getMealInstagramShareButtonText();
            return;
        }
        button.disabled = false;
        button.style.opacity = '1';
        button.textContent = getMealInstagramShareButtonText();
    });
}

async function finalizePendingMealInstagramShare(options = {}) {
    const receipt = readPendingMealInstagramShare();
    if (!receipt || pbbMealInstagramReturnFinalizing || document.visibilityState === 'hidden') return null;
    if (!options.force && !receipt.leftBalance) return null;
    if (!window.currentUser?.id || !window.db?.points?.awardPoints) return null;
    if (receipt.userId && String(window.currentUser.id) !== String(receipt.userId)) {
        clearPendingMealInstagramShare();
        return null;
    }

    pbbMealInstagramReturnFinalizing = true;
    try {
        let xpResult = null;
        if (receipt.target === 'feed' && typeof window.awardBalanceSocialShareXP === 'function') {
            xpResult = await window.awardBalanceSocialShareXP('meal', 'instagram_feed', receipt.mealId);
            if (xpResult == null) return null;
            if (xpResult?.success) markMealInstagramShareUsedToday();
        }

        clearPendingMealInstagramShare();
        refreshMealInstagramShareButtons();
        if (receipt.target === 'feed') {
            showToast(
                xpResult?.success
                    ? `Meal shared to Instagram! +${MEAL_FEED_SHARE_XP} XP`
                    : `Meal shared to Instagram. Today's +${MEAL_FEED_SHARE_XP} XP is already claimed.`,
                'success'
            );
        } else {
            showToast('Meal shared to Instagram Story!', 'success');
        }
        return xpResult || { success: true };
    } catch (error) {
        console.warn('Could not finish the Instagram meal-share receipt yet:', error);
        return null;
    } finally {
        pbbMealInstagramReturnFinalizing = false;
    }
}

document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'hidden') {
        markPendingMealInstagramShareLeftBalance();
        return;
    }
    setTimeout(() => finalizePendingMealInstagramShare(), 180);
});

window.addEventListener('focus', function() {
    const receipt = readPendingMealInstagramShare();
    if (!receipt) return;
    const shareSheetHadTimeToOpen = (Date.now() - Number(receipt.startedAt)) > 500;
    setTimeout(() => finalizePendingMealInstagramShare({
        force: receipt.leftBalance || shareSheetHadTimeToOpen
    }), 180);
});

window.finalizePendingMealInstagramShare = finalizePendingMealInstagramShare;

function isMealSharedToFeed(mealId) {
    if (!mealId) return false;
    if (getMealFeedSharedSet().has(String(mealId))) return true;
    try {
        return localStorage.getItem('pbbMealSharedToFeed_' + mealId) === '1';
    } catch (_) {
        return false;
    }
}

function markMealSharedToFeed(mealId) {
    if (!mealId) return;
    getMealFeedSharedSet().add(String(mealId));
    try {
        localStorage.setItem('pbbMealSharedToFeed_' + mealId, '1');
    } catch (_) {}
}

function formatMealFeedAmountValue(value, unit) {
    if (value === null || value === undefined || value === '') return '';
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric <= 0) return '';
    const amount = Number.isFinite(numeric)
        ? (Number.isInteger(numeric) ? String(numeric) : String(Math.round(numeric * 10) / 10))
        : String(value).trim();
    if (!amount) return '';
    return unit ? amount + unit : amount;
}

function getMealFeedItemAmount(item) {
    if (!item) return '';
    const directFields = ['portion', 'serving', 'amount', 'quantity', 'serving_size', 'servingSize'];
    for (const field of directFields) {
        const value = item[field];
        if (value === null || value === undefined || value === '') continue;
        const trimmed = String(value).trim();
        if (!trimmed) continue;
        if (/^0+(\.0+)?$/.test(trimmed)) continue;
        if (/^\d+(\.\d+)?$/.test(trimmed) && (item.unit || item.amount_unit || item.measurement_unit)) {
            return formatMealFeedAmountValue(trimmed, String(item.unit || item.amount_unit || item.measurement_unit).trim());
        }
        return trimmed;
    }

    const gramFields = ['grams', 'gram_amount', 'amount_g', 'weight_g', 'weightG', 'servingWeightG', 'serving_weight_g'];
    for (const field of gramFields) {
        const amount = formatMealFeedAmountValue(item[field], 'g');
        if (amount) return amount;
    }

    const mlFields = ['ml', 'milliliters', 'amount_ml', 'volume_ml'];
    for (const field of mlFields) {
        const amount = formatMealFeedAmountValue(item[field], 'ml');
        if (amount) return amount;
    }

    return '';
}

function buildMealRecordShareCaption(cardPayload) {
    if (!cardPayload) return '';
    const ingredients = Array.isArray(cardPayload.ingredients) ? cardPayload.ingredients : [];
    const ingredientText = ingredients.length
        ? ingredients.map(item => {
            const name = String(item && item.name ? item.name : '').trim();
            const portion = String(item && item.portion ? item.portion : '').trim();
            if (!name) return '';
            return portion ? `${name} (${portion})` : name;
        }).filter(Boolean).join(', ')
        : String(cardPayload.foods || '').trim();

    const lines = [];
    if (cardPayload.meal_type) lines.push(String(cardPayload.meal_type));
    if (ingredientText) lines.push('Ingredients: ' + ingredientText);
    if (Number(cardPayload.calories) > 0) lines.push(Math.round(Number(cardPayload.calories)) + ' kcal');
    lines.push(`Protein ${Math.round(Number(cardPayload.protein || 0))}g | Carbs ${Math.round(Number(cardPayload.carbs || 0))}g | Fat ${Math.round(Number(cardPayload.fat || 0))}g`);
    return lines.filter(Boolean).join('\n');
}

function normalizeMealSharePhotoUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';

    const markerMatch = raw.match(/\[(?:photo|image):\s*(https?:\/\/[^\s\]]+)\]/i);
    if (markerMatch && markerMatch[1]) return markerMatch[1].trim();

    const lower = raw.toLowerCase();
    if (['text-input', 'photo_captured', 'null', 'undefined', 'none'].includes(lower)) return '';
    if (/^(https?:\/\/|data:image\/|blob:)/i.test(raw)) return raw;

    // Older rows can contain the B2 object key rather than the complete URL.
    // Resolve it here so every meal-photo surface uses the same saved image.
    if (/^meals\/[a-z0-9-]+\/[a-z0-9._-]+$/i.test(raw)) {
        return `https://f005.backblazeb2.com/file/plantbasedbalancestories/${raw}`;
    }

    return '';
}

function getMealSharePhotoUrl(meal) {
    if (!meal) return '';

    const directFields = [
        'photo_url',
        'photoUrl',
        'image_url',
        'imageUrl',
        'media_url',
        'mediaUrl',
        'thumbnail_url',
        'thumbnailUrl',
        'storage_path',
        'storagePath',
        'original_photo_url',
        'uploaded_photo_url'
    ];

    for (const field of directFields) {
        const url = normalizeMealSharePhotoUrl(meal[field]);
        if (url) return url;
    }

    const nestedObjects = [meal.metadata, meal.data, meal.raw_data, meal.analysis].filter(Boolean);
    for (const obj of nestedObjects) {
        for (const field of directFields) {
            const url = normalizeMealSharePhotoUrl(obj[field]);
            if (url) return url;
        }
    }

    const textFields = [meal.notes, meal.meal_description, meal.description].filter(Boolean);
    for (const text of textFields) {
        const url = normalizeMealSharePhotoUrl(text);
        if (url) return url;
    }

    return typeof mealCapturedPhotoPreviewUrls !== 'undefined' && meal.id
        ? mealCapturedPhotoPreviewUrls.get(String(meal.id)) || '' : '';
}

function rememberMealCapturedPhotoFallback(meal, file) {
    if (!meal || !meal.id || !file) return;
    mealCapturedPhotoFallbacks.set(String(meal.id), file);
    if (!mealCapturedPhotoPreviewUrls.has(String(meal.id))) {
        mealCapturedPhotoPreviewUrls.set(String(meal.id), URL.createObjectURL(file));
    }
    persistMealPhotoRecovery(meal.id, file).catch(() => {});

    // Keep this short-lived recovery cache bounded on long-running sessions.
    while (mealCapturedPhotoFallbacks.size > 8) {
        const oldestKey = mealCapturedPhotoFallbacks.keys().next().value;
        mealCapturedPhotoFallbacks.delete(oldestKey);
        URL.revokeObjectURL(mealCapturedPhotoPreviewUrls.get(oldestKey));
        mealCapturedPhotoPreviewUrls.delete(oldestKey);
    }
}

function getMealCapturedPhotoFallback(meal) {
    if (!meal || !meal.id) return null;
    return mealCapturedPhotoFallbacks.get(String(meal.id)) || null;
}

function clearMealCapturedPhotoFallback(meal) {
    if (!meal || !meal.id) return;
    mealCapturedPhotoFallbacks.delete(String(meal.id));
    URL.revokeObjectURL(mealCapturedPhotoPreviewUrls.get(String(meal.id)));
    mealCapturedPhotoPreviewUrls.delete(String(meal.id));
    persistMealPhotoRecovery(meal.id, null).catch(() => {});
}

// Keep upload failures on this device, scoped to the signed-in member.
async function persistMealPhotoRecovery(mealId, file, readOnly = false) {
    const userId = window.currentUser?.id;
    if (!userId || typeof indexedDB === 'undefined') return null;
    const key = userId + ':' + mealId;
    const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('balance-meal-photo-recovery', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('photos');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction('photos', readOnly ? 'readonly' : 'readwrite');
            const store = tx.objectStore('photos');
            const request = readOnly ? store.get(key) : file ? store.put(file, key) : store.delete(key);
            tx.oncomplete = () => resolve(readOnly ? request.result : null);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
    } finally { db.close(); }
}

async function recoverMealPhotoForDetail(meal) {
    const owner = window.currentUser?.id;
    if (!owner || !meal?.id || mealPhotoRecoveryInFlight.has(meal.id)) return;
    const savedUrl = getMealSharePhotoUrl(meal);
    if (savedUrl && !savedUrl.startsWith('blob:')) return;
    mealPhotoRecoveryInFlight.add(meal.id);
    try {
        const file = getMealCapturedPhotoFallback(meal) || await persistMealPhotoRecovery(meal.id, null, true);
        if (!file || window.currentUser?.id !== owner) return;
        rememberMealCapturedPhotoFallback(meal, file);
        // Show the captured photo immediately while retrying its permanent upload.
        if (currentMealsList[currentEditingMealIndex]?.id === meal.id) openMealDetailPopup(currentEditingMealIndex);
        const attached = await attachPhotoToMealForFeedShare(meal, file);
        if (window.currentUser?.id !== owner) return;
        Object.assign(meal, attached);
        clearMealCapturedPhotoFallback(meal);
        if (currentMealsList[currentEditingMealIndex]?.id === meal.id) openMealDetailPopup(currentEditingMealIndex);
    } catch (error) {
        console.warn('Meal photo retained on this device; upload retry failed:', error);
    } finally { mealPhotoRecoveryInFlight.delete(meal.id); }
}

function getMealPhotoUrlForSave(mealData) {
    if (!mealData) return '';
    return getMealSharePhotoUrl({
        photo_url: mealData.photo_url,
        photoUrl: mealData.photoUrl,
        image_url: mealData.image_url,
        imageUrl: mealData.imageUrl,
        media_url: mealData.media_url,
        mediaUrl: mealData.mediaUrl,
        thumbnail_url: mealData.thumbnail_url,
        thumbnailUrl: mealData.thumbnailUrl,
        storage_path: mealData.storage_path,
        storagePath: mealData.storagePath,
        original_photo_url: mealData.original_photo_url,
        uploaded_photo_url: mealData.uploaded_photo_url,
        notes: mealData.notes,
        meal_description: mealData.mealDescription || mealData.meal_description,
        description: mealData.description
    });
}

function hydrateMealRecordWithPhotoFallback(meal, mealData) {
    if (!meal) return meal;

    const existingPhotoUrl = getMealSharePhotoUrl(meal);
    const fallbackPhotoUrl = getMealPhotoUrlForSave(mealData);
    const photoUrl = existingPhotoUrl || fallbackPhotoUrl;
    if (!photoUrl) return meal;

    return Object.assign({}, meal, {
        photo_url: existingPhotoUrl || photoUrl,
        photoUrl: meal.photoUrl || photoUrl,
        storage_path: getMealSharePhotoUrl({ storage_path: meal.storage_path }) ? meal.storage_path : photoUrl,
        media_url: meal.media_url || photoUrl,
        mediaUrl: meal.mediaUrl || photoUrl,
        thumbnail_url: meal.thumbnail_url || photoUrl,
        thumbnailUrl: meal.thumbnailUrl || photoUrl
    });
}

function getMealInputMethodForSave(mealData, photoUrl) {
    const raw = String((mealData && mealData.inputMethod) || '').trim();
    const lower = raw.toLowerCase();

    if (lower === 'photo' && !photoUrl) {
        console.warn('saveMealLogWithType: photo input requested but no uploaded photo URL was available; saving as text input.');
        return 'text';
    }

    if (raw) return raw;
    return photoUrl ? 'photo' : 'text';
}

function buildMealFeedCardPayload(meal) {
    const foodItemsText = Array.isArray(meal && meal.food_items) && meal.food_items.length
        ? meal.food_items.map(item => item && item.name ? item.name : 'Food').join(', ')
        : ((meal && (meal.meal_description || meal.notes)) || 'Meal');
    const rawMealType = meal && meal.meal_type ? String(meal.meal_type) : 'meal';
    const mealType = rawMealType.charAt(0).toUpperCase() + rawMealType.slice(1);
    const photoUrl = getMealSharePhotoUrl(meal);
    const hasPhoto = !!photoUrl;
    const ingredients = Array.isArray(meal && meal.food_items)
        ? meal.food_items
            .map(item => ({
                name: String(item?.name || item?.food_name || '').trim(),
                portion: getMealFeedItemAmount(item),
                calories: Math.round(Number(item?.calories || 0)),
                protein: Math.round(Number(item?.protein_g || item?.protein || 0)),
                carbs: Math.round(Number(item?.carbs_g || item?.carbs || 0)),
                fat: Math.round(Number(item?.fat_g || item?.fat || 0))
            }))
            .filter(item => item.name !== '')
        : [];

    const cardPayload = {
        card_type: 'meal',
        share_overlay_style: typeof window.getBalanceShareOverlayStyle === 'function'
            ? window.getBalanceShareOverlayStyle('nutrition')
            : 'classic',
        share_text_style: typeof window.getBalanceShareTextStyle === 'function'
            ? window.getBalanceShareTextStyle('nutrition')
            : 'bold',
        meal_id: (meal && meal.id) || null,
        meal_type: mealType,
        foods: foodItemsText,
        ingredients,
        ingredient_count: ingredients.length,
        calories: Math.round(Number((meal && meal.calories) || 0)),
        protein: Math.round(Number((meal && meal.protein_g) || 0)),
        carbs: Math.round(Number((meal && meal.carbs_g) || 0)),
        fat: Math.round(Number((meal && meal.fat_g) || 0)),
        photo_url: hasPhoto ? photoUrl : null,
        photoUrl: hasPhoto ? photoUrl : null,
        background_photo_url: hasPhoto ? photoUrl : null,
        media_url: hasPhoto ? photoUrl : null,
        thumbnail_url: hasPhoto ? photoUrl : null
    };

    cardPayload.share_caption = buildMealRecordShareCaption(cardPayload);
    return cardPayload;
}

function mealShareFileFromDataUrl(dataUrl, fileName) {
    const parts = String(dataUrl || '').split(',');
    const mimeMatch = parts[0].match(/data:(.*?);base64/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const binary = atob(parts[1] || '');
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return new File([bytes], fileName, { type: mimeType });
}

async function getFreshMealRecordForFeedShare(meal) {
    if (!meal || !meal.id || getMealSharePhotoUrl(meal)) return meal;
    if (!window.supabaseClient || !window.currentUser?.id) return meal;

    try {
        const { data, error } = await window.supabaseClient
            .from('meal_logs')
            .select('id, meal_date, meal_time, meal_type, food_items, calories, protein_g, carbs_g, fat_g, fiber_g, micronutrients, meal_description, photo_url, storage_path, notes, input_method, ai_confidence')
            .eq('id', meal.id)
            .eq('user_id', window.currentUser.id)
            .maybeSingle();

        if (error || !data) {
            if (error) console.warn('Could not refresh meal before feed share:', error);
            return meal;
        }

        return Object.assign({}, meal, data);
    } catch (error) {
        console.warn('Could not refresh meal before feed share:', error);
        return meal;
    }
}

function pickMealFeedSharePhotoFile() {
    return new Promise(resolve => {
        const input = document.createElement('input');
        let settled = false;
        let focusTimer = null;

        function finish(file) {
            if (settled) return;
            settled = true;
            if (focusTimer) clearTimeout(focusTimer);
            window.removeEventListener('focus', handleWindowFocus);
            if (input.parentNode) input.parentNode.removeChild(input);
            resolve(file || null);
        }

        function handleWindowFocus() {
            focusTimer = setTimeout(() => {
                if (!input.files || input.files.length === 0) finish(null);
            }, 700);
        }

        input.type = 'file';
        input.accept = 'image/*';
        input.setAttribute('aria-label', 'Choose food photo for meal share');
        input.style.position = 'fixed';
        input.style.left = '-9999px';
        input.style.width = '1px';
        input.style.height = '1px';
        input.addEventListener('change', () => finish(input.files && input.files[0]));
        input.addEventListener('cancel', () => finish(null));
        window.addEventListener('focus', handleWindowFocus);
        document.body.appendChild(input);
        input.click();
    });
}

async function attachPhotoToMealForFeedShare(meal, file) {
    if (!meal || !meal.id || !file) throw new Error('Meal photo is required');
    if (!String(file.type || '').toLowerCase().startsWith('image/')) {
        throw new Error('Please choose an image file');
    }
    if (!window.supabaseClient || !window.currentUser?.id) {
        throw new Error('You must be logged in to add a meal photo');
    }

    const preparedFile = await compressMealImage(file);
    const photoUrl = await uploadMealPhoto(preparedFile || file);
    const { data, error } = await window.supabaseClient
        .from('meal_logs')
        .update({
            photo_url: photoUrl,
            storage_path: photoUrl
        })
        .eq('id', meal.id)
        .eq('user_id', window.currentUser.id)
        .select('id, photo_url, storage_path')
        .maybeSingle();

    if (error || !data) {
        throw error || new Error('Meal photo could not be attached');
    }

    return Object.assign({}, meal, data, {
        photo_url: photoUrl,
        photoUrl,
        media_url: photoUrl,
        mediaUrl: photoUrl,
        thumbnail_url: photoUrl,
        thumbnailUrl: photoUrl
    });
}

async function shareMealRecordToFeed(meal, btn, options = {}) {
    if (!meal || !meal.id) {
        showToast('Meal is not ready to share yet', 'info');
        return null;
    }
    if (!window.currentUser) {
        showToast('You must be logged in to share', 'error');
        return null;
    }
    if (String(meal.meal_type || '').toLowerCase() === 'water') {
        showToast('Water logs do not need a Feed post', 'info');
        return null;
    }
    if (isMealSharedToFeed(meal.id)) {
        showToast('This meal is already shared to Feed', 'info');
        return null;
    }
    const shouldEnforceVeganFeed = typeof window.isVeganFeedViewer === 'function'
        && window.isVeganFeedViewer();
    const initialVeganIssue = shouldEnforceVeganFeed && typeof window.getVeganMealSafetyIssue === 'function'
        ? window.getVeganMealSafetyIssue(meal)
        : null;
    if (initialVeganIssue) {
        showToast(`Balance is a vegan community, so meals with ${initialVeganIssue.label} cannot be shared to Feed.`, 'info');
        return null;
    }
    const helpers = window.dbHelpers || (typeof dbHelpers !== 'undefined' ? dbHelpers : null);
    if (!helpers || !helpers.stories || typeof helpers.stories.create !== 'function') {
        showToast('Feed is still loading. Try again in a moment.', 'info');
        return null;
    }

    if (btn) {
        btn.disabled = true;
        btn.dataset.originalText = btn.textContent || btn.dataset.originalText || '';
        btn.textContent = getMealSharePhotoUrl(meal) ? 'Sharing...' : 'Choose photo...';
        btn.style.opacity = '0.75';
    }

    try {
        // The native quick-meal flow uploads the captured photo while the
        // rendered meal list can still hold its pre-upload copy. Refresh
        // before deciding a photo is missing so Feed uses the photo the user
        // just took instead of unnecessarily opening the device gallery.
        let mealForShare = await getFreshMealRecordForFeedShare(meal);
        if (!getMealSharePhotoUrl(mealForShare)) {
            const capturedPhoto = getMealCapturedPhotoFallback(mealForShare);
            if (capturedPhoto) {
                if (btn) btn.textContent = 'Uploading meal photo...';
                try {
                    mealForShare = await attachPhotoToMealForFeedShare(mealForShare, capturedPhoto);
                    clearMealCapturedPhotoFallback(mealForShare);
                } catch (capturedPhotoError) {
                    throw new Error('MEAL_CAPTURED_PHOTO_UPLOAD_FAILED', { cause: capturedPhotoError });
                }
            }
        }

        if (!getMealSharePhotoUrl(mealForShare)) {
            showToast('Choose the food photo to use behind your meal details', 'info');
            const selectedPhoto = await pickMealFeedSharePhotoFile();
            if (!selectedPhoto) {
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = btn.dataset.originalText || getMealFeedShareButtonText();
                    btn.style.opacity = '1';
                }
                return null;
            }

            if (btn) btn.textContent = 'Uploading photo...';
            mealForShare = await attachPhotoToMealForFeedShare(mealForShare, selectedPhoto);
        }

        mealForShare = await getFreshMealRecordForFeedShare(mealForShare);
        const veganIssue = shouldEnforceVeganFeed && typeof window.getVeganMealSafetyIssue === 'function'
            ? window.getVeganMealSafetyIssue(mealForShare)
            : null;
        if (veganIssue) {
            throw new Error(`VEGAN_FEED_BLOCKED:${veganIssue.label}`);
        }
        const cardPayload = buildMealFeedCardPayload(mealForShare);
        const hasPhoto = !!cardPayload.photo_url;
        if (!hasPhoto) throw new Error('Meal photo was not available after upload');
        if (!options.skipPrivateStudio && window.BalancePrivateShareStudio?.isEnabled?.()) {
            if (btn) {
                btn.disabled = false;
                btn.textContent = btn.dataset.originalText || getMealFeedShareButtonText();
                btn.style.opacity = '1';
            }
            await openPrivateMealShareStudio(mealForShare);
            return null;
        }
        if (typeof window.renderBalanceShareCardImage !== 'function' || typeof window.pbbShareImageUrlToDataUrl !== 'function') {
            throw new Error('Meal share overlay is still loading');
        }
        const photoDataUrl = await window.pbbShareImageUrlToDataUrl(cardPayload.photo_url);
        const compositeDataUrl = options.preparedDataUrl || await window.renderBalanceShareCardImage(cardPayload, {
            target: 'feed',
            photoDataUrl,
            overlayStyle: cardPayload.share_overlay_style,
            textStyle: cardPayload.share_text_style
        });
        const compositeFile = mealShareFileFromDataUrl(compositeDataUrl, `balance-meal-overlay-${Date.now()}.jpg`);
        if (typeof uploadStoryMediaToBackblaze !== 'function') {
            throw new Error('Feed uploader is still loading. Please try again.');
        }
        const uploadData = await uploadStoryMediaToBackblaze(compositeFile, {
            userId: window.currentUser.id,
            storyId: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(),
            source: 'meal_share_photo_overlay',
            preferDirectUpload: true
        });
        if (!uploadData?.url) throw new Error('The meal overlay upload was not confirmed.');
        const overlayUrl = uploadData.url;
        cardPayload.share_style = 'photo_overlay';
        const storyData = {
            media_type: 'meal_card',
            media_url: overlayUrl,
            thumbnail_url: overlayUrl,
            caption: JSON.stringify(cardPayload),
            duration: 5
        };

        let story;
        try {
            story = await helpers.stories.create(window.currentUser.id, storyData);
        } catch (storyError) {
            const message = String(storyError && (storyError.message || storyError.details || storyError.code) || '');
            if (!/media_type|meal_card|check constraint|violates/i.test(message)) throw storyError;
            story = await helpers.stories.create(window.currentUser.id, Object.assign({}, storyData, {
                media_type: 'nutrition_card'
            }));
        }

        markMealSharedToFeed(meal.id);
        markMealFeedShareUsedToday();
        if (typeof loadPhotoFeed === 'function') {
            loadPhotoFeed('friends-photo-feed', 'friends-feed-empty');
        }
        if (typeof window.refreshWeeklyGoalsCard === 'function') {
            window.refreshWeeklyGoalsCard();
        }
        if (btn) {
            btn.textContent = 'Shared to Feed';
            btn.style.opacity = '1';
        }
        const pointsAwarded = Number(story?.points_awarded || 0);
        showToast(pointsAwarded > 0 ? `Meal shared to Feed! +${pointsAwarded} XP` : 'Meal shared to Feed. Daily meal-share XP already used.', 'success');
        return story;
    } catch (error) {
        console.error('Error sharing meal to feed:', error);
        const errorMessage = String(error && error.message || '');
        const blockedLabel = errorMessage.match(/^VEGAN_FEED_BLOCKED:(.+)$/);
        const capturedPhotoUploadFailed = errorMessage === 'MEAL_CAPTURED_PHOTO_UPLOAD_FAILED';
        showToast(
            blockedLabel
                ? `Balance is a vegan community, so meals with ${blockedLabel[1]} cannot be shared to Feed.`
                : capturedPhotoUploadFailed
                    ? 'That meal photo is still uploading. Tap Share again in a moment.'
                    : 'Failed to share meal. Please try again.',
            blockedLabel ? 'info' : 'error'
        );
        if (btn) {
            btn.disabled = false;
            btn.textContent = btn.dataset.originalText || getMealFeedShareButtonText();
            btn.style.opacity = '1';
        }
        return null;
    }
}

function getLatestMealFromRenderedListForFeedShare() {
    const meals = Array.isArray(currentMealsList) ? currentMealsList : [];
    return meals
        .filter(meal => meal && meal.id && String(meal.meal_type || '').toLowerCase() !== 'water')
        .sort((a, b) => {
            const aTime = new Date(a.created_at || `${a.meal_date || ''}T${a.meal_time || '00:00:00'}`).getTime();
            const bTime = new Date(b.created_at || `${b.meal_date || ''}T${b.meal_time || '00:00:00'}`).getTime();
            return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
        })[0] || null;
}

async function getLatestMealForFeedShare() {
    const renderedMeal = getLatestMealFromRenderedListForFeedShare();
    if (renderedMeal) return renderedMeal;

    if (!window.supabaseClient || !window.currentUser?.id) return null;

    const { data, error } = await window.supabaseClient
        .from('meal_logs')
        .select('id, meal_date, meal_time, meal_type, food_items, calories, protein_g, carbs_g, fat_g, fiber_g, micronutrients, meal_description, photo_url, storage_path, notes, input_method, ai_confidence, created_at')
        .eq('user_id', window.currentUser.id)
        .neq('meal_type', 'water')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

    if (error) throw error;
    return data || null;
}

async function shareLatestMealToFeed(btn) {
    if (!window.currentUser) {
        showToast('You must be logged in to share', 'error');
        return null;
    }

    try {
        const meal = await getLatestMealForFeedShare();
        if (!meal) {
            showToast('Log a meal first, then share it to Feed', 'info');
            return null;
        }
        return await shareMealRecordToFeed(meal, btn || null);
    } catch (error) {
        console.error('Error sharing latest meal to feed:', error);
        showToast('Failed to share latest meal. Please try again.', 'error');
        return null;
    }
}

window.shareMealRecordToFeed = shareMealRecordToFeed;
window.shareLatestMealToFeed = shareLatestMealToFeed;
window.buildMealFeedCardPayload = buildMealFeedCardPayload;

async function getMealInstagramPhotoDataUrl(cardPayload) {
    const photoUrl = cardPayload && (cardPayload.photo_url || cardPayload.photoUrl);
    if (!photoUrl) return '';

    try {
        if (typeof window.pbbShareImageUrlToDataUrl === 'function') {
            return await window.pbbShareImageUrlToDataUrl(photoUrl);
        }
    } catch (error) {
        console.warn('Could not prepare meal photo for Instagram card:', error);
    }

    return photoUrl;
}

async function shareMealRecordToInstagram(meal, btn, target = 'story', options = {}) {
    if (!meal || !meal.id) {
        showToast('Meal is not ready to share yet', 'info');
        return false;
    }
    if (!window.currentUser) {
        showToast('You must be logged in to share', 'error');
        return false;
    }
    if (String(meal.meal_type || '').toLowerCase() === 'water') {
        showToast('Water logs do not need an Instagram card', 'info');
        return false;
    }
    if (typeof window.shareBalanceCardToInstagram !== 'function') {
        showToast('Instagram sharing is still loading. Try again in a moment.', 'info');
        return false;
    }

    if (btn) {
        btn.disabled = true;
        btn.dataset.originalText = btn.textContent || btn.dataset.originalText || '';
        btn.textContent = 'Preparing...';
        btn.style.opacity = '0.75';
    }

    try {
        let mealForShare = await getFreshMealRecordForFeedShare(meal);

        // Instagram meal shares are designed as a full-bleed photo with the
        // meal name, ingredients, calories and macros layered over it. Builder
        // meals often start from exact barcode/text items and therefore have no
        // photo yet, so collect one here before rendering instead of falling
        // back to the generic no-photo card.
        if (!getMealSharePhotoUrl(mealForShare)) {
            const capturedPhoto = getMealCapturedPhotoFallback(mealForShare);
            if (capturedPhoto) {
                if (btn) btn.textContent = 'Uploading meal photo...';
                mealForShare = await attachPhotoToMealForFeedShare(mealForShare, capturedPhoto);
                clearMealCapturedPhotoFallback(mealForShare);
            }
        }

        if (!getMealSharePhotoUrl(mealForShare)) {
            showToast('Choose the meal photo for your Instagram layout', 'info');
            const selectedPhoto = await pickMealFeedSharePhotoFile();
            if (!selectedPhoto) {
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = btn.dataset.originalText || getMealInstagramShareButtonText();
                    btn.style.opacity = '1';
                }
                return false;
            }

            if (btn) btn.textContent = 'Uploading photo...';
            mealForShare = await attachPhotoToMealForFeedShare(mealForShare, selectedPhoto);
        }

        mealForShare = await getFreshMealRecordForFeedShare(mealForShare);
        const cardPayload = buildMealFeedCardPayload(mealForShare);
        const photoDataUrl = await getMealInstagramPhotoDataUrl(cardPayload);
        if (!photoDataUrl) throw new Error('Meal photo was not available for the Instagram layout');
        if (!options.skipPrivateStudio && window.BalancePrivateShareStudio?.isEnabled?.()) {
            if (btn) {
                btn.disabled = false;
                btn.textContent = btn.dataset.originalText || getMealInstagramShareButtonText();
                btn.style.opacity = '1';
            }
            await openPrivateMealShareStudio(mealForShare);
            return false;
        }
        const safeTarget = target === 'feed' ? 'feed' : 'story';
        const opened = await window.shareBalanceCardToInstagram(cardPayload, safeTarget, {
            photoDataUrl,
            overlayStyle: cardPayload.share_overlay_style,
            textStyle: cardPayload.share_text_style,
            preparedDataUrl: options.preparedDataUrl || null,
            animate: false,
            onSharePrepared: () => {
                if (typeof queuePendingMealInstagramShare === 'function') {
                    queuePendingMealInstagramShare(mealForShare.id, safeTarget);
                }
            }
        });
        if (!opened) {
            if (typeof clearPendingMealInstagramShare === 'function') clearPendingMealInstagramShare();
            return false;
        }

        let xpResult = null;
        const nativeInstagramHandoff = typeof isBalanceNativeInstagramSurface === 'function'
            && isBalanceNativeInstagramSurface();
        const pendingReceipt = typeof readPendingMealInstagramShare === 'function'
            ? readPendingMealInstagramShare()
            : null;
        if (!nativeInstagramHandoff || pendingReceipt?.leftBalance) {
            if (typeof finalizePendingMealInstagramShare === 'function') {
                xpResult = await finalizePendingMealInstagramShare({ force: true });
            } else if (safeTarget === 'feed' && typeof window.awardBalanceSocialShareXP === 'function') {
                xpResult = await window.awardBalanceSocialShareXP('meal', 'instagram_feed', mealForShare.id);
                if (xpResult?.success) markMealInstagramShareUsedToday();
            }
        }
        if (btn) {
            btn.textContent = safeTarget === 'feed'
                ? (xpResult?.success ? 'IG Feed +15 XP' : 'Return to Balance for XP')
                : 'Opening IG Story';
            btn.style.opacity = '1';
        }
        return true;
    } catch (error) {
        console.error('Error sharing meal to Instagram:', error);
        showToast(`Could not open Instagram ${target === 'feed' ? 'Feed' : 'Story'}. Please try again.`, 'error');
        if (btn) {
            btn.disabled = false;
            btn.textContent = btn.dataset.originalText || getMealInstagramShareButtonText();
            btn.style.opacity = '1';
        }
        return false;
    }
}

function setMealFeedSharePromptBusy(isBusy, statusText) {
    const prompt = document.getElementById('meal-feed-share-prompt');
    if (!prompt) return;

    prompt.dataset.busy = isBusy ? 'true' : 'false';
    prompt.setAttribute('aria-busy', isBusy ? 'true' : 'false');
    prompt.querySelectorAll('button').forEach(button => {
        button.disabled = !!isBusy;
        button.style.cursor = isBusy ? 'wait' : 'pointer';
        button.style.opacity = isBusy ? '0.55' : '1';
    });

    const progress = prompt.querySelector('[data-meal-share-progress]');
    const progressLabel = prompt.querySelector('[data-meal-share-progress-label]');
    if (progress) progress.style.display = isBusy ? 'block' : 'none';
    if (progressLabel && statusText) progressLabel.textContent = statusText;

    if (isBusy && prompt._dismissTimer) {
        clearTimeout(prompt._dismissTimer);
        prompt._dismissTimer = null;
    }
}

function closeMealFeedSharePrompt(force) {
    const prompt = document.getElementById('meal-feed-share-prompt');
    if (prompt && prompt.dataset.busy === 'true' && force !== true) return;
    if (prompt && prompt._dismissTimer) clearTimeout(prompt._dismissTimer);
    if (prompt) prompt.remove();
}

window.closeMealFeedSharePrompt = closeMealFeedSharePrompt;

function completeMealFeedSharePromptDestination(destination) {
    const prompt = document.getElementById('meal-feed-share-prompt');
    if (!prompt) return true;

    if (destination === 'feed') prompt.dataset.feedShared = 'true';
    if (destination === 'instagram') prompt.dataset.instagramShared = 'true';

    prompt.dataset.busy = 'false';
    prompt.setAttribute('aria-busy', 'false');
    const feedShared = prompt.dataset.feedShared === 'true';
    const instagramShared = prompt.dataset.instagramShared === 'true';

    prompt.querySelectorAll('[data-meal-share-destination]').forEach(button => {
        const buttonDestination = button.dataset.mealShareDestination;
        const completed = buttonDestination === 'feed' ? feedShared : instagramShared;
        button.disabled = completed;
        button.style.cursor = completed ? 'default' : 'pointer';
        button.style.opacity = completed ? '0.65' : '1';
        if (completed) {
            button.textContent = buttonDestination === 'feed' ? 'Balance Feed shared' : 'IG Story shared';
        } else {
            button.textContent = button.dataset.defaultLabel || (buttonDestination === 'feed' ? 'Balance Feed' : 'IG Story');
        }
    });
    const dismissButton = prompt.querySelector('[aria-label="Dismiss meal share prompt"]');
    if (dismissButton) {
        dismissButton.disabled = false;
        dismissButton.style.cursor = 'pointer';
        dismissButton.style.opacity = '1';
    }

    const progress = prompt.querySelector('[data-meal-share-progress]');
    if (progress) progress.style.display = 'none';
    const hint = prompt.querySelector('[data-meal-share-hint]');
    if (hint) {
        hint.textContent = feedShared && instagramShared
            ? 'Shared to both'
            : feedShared
                ? 'Balance Feed shared. IG Story is still ready.'
                : 'IG Story shared. Balance Feed is still ready.';
    }

    return feedShared && instagramShared;
}

window.sharePendingMealToFeed = async function(btn) {
    const meal = window._pbbPendingMealFeedShare;
    let sharedSuccessfully = false;
    setMealFeedSharePromptBusy(true, 'Uploading photo and preparing your Feed post...');
    try {
        const story = await shareMealRecordToFeed(meal, btn);
        if (story) {
            sharedSuccessfully = true;
            const sharedToBoth = completeMealFeedSharePromptDestination('feed');
            if (sharedToBoth) setTimeout(() => closeMealFeedSharePrompt(true), 900);
        }
        return story;
    } finally {
        const prompt = document.getElementById('meal-feed-share-prompt');
        if (!sharedSuccessfully && prompt && prompt.parentNode) {
            setMealFeedSharePromptBusy(false, 'Upload paused. Tap Feed to try again.');
        }
    }
};

window.sharePendingMealToInstagram = async function(btn) {
    const meal = window._pbbPendingMealFeedShare;
    let sharedSuccessfully = false;
    setMealFeedSharePromptBusy(true, 'Uploading photo and preparing your IG Story...');
    try {
        const shared = await shareMealRecordToInstagram(meal, btn, 'story');
        if (shared) {
            sharedSuccessfully = true;
            const sharedToBoth = completeMealFeedSharePromptDestination('instagram');
            if (sharedToBoth) setTimeout(() => closeMealFeedSharePrompt(true), 900);
        }
        return shared;
    } finally {
        const prompt = document.getElementById('meal-feed-share-prompt');
        if (!sharedSuccessfully && prompt && prompt.parentNode) {
            setMealFeedSharePromptBusy(false, 'Upload paused. Choose where to share again.');
        }
    }
};

function refreshMealSharePromptStyleButtons() {
    const prompt = document.getElementById('meal-feed-share-prompt');
    if (!prompt) return;
    const overlayStyle = typeof window.getBalanceShareOverlayStyle === 'function'
        ? window.getBalanceShareOverlayStyle('nutrition')
        : 'classic';
    const textStyle = typeof window.getBalanceShareTextStyle === 'function'
        ? window.getBalanceShareTextStyle('nutrition')
        : 'bold';
    prompt.querySelectorAll('[data-meal-share-overlay-style]').forEach(button => {
        const selected = button.dataset.mealShareOverlayStyle === overlayStyle;
        button.style.background = selected ? '#f5c45c' : '#f1f5f9';
        button.style.color = selected ? '#111827' : '#475569';
        button.style.borderColor = selected ? '#d97706' : '#cbd5e1';
        button.setAttribute('aria-pressed', String(selected));
    });
    prompt.querySelectorAll('[data-meal-share-text-style]').forEach(button => {
        const selected = button.dataset.mealShareTextStyle === textStyle;
        button.style.background = selected ? '#f5c45c' : '#f1f5f9';
        button.style.color = selected ? '#111827' : '#475569';
        button.style.borderColor = selected ? '#d97706' : '#cbd5e1';
        button.setAttribute('aria-pressed', String(selected));
    });
}

window.selectPendingMealShareStyle = function(kind, style) {
    let result;
    if (kind === 'text' && typeof window.selectBalanceShareTextStyle === 'function') {
        result = window.selectBalanceShareTextStyle('nutrition', style);
    } else if (kind === 'colour' && typeof window.selectBalanceShareOverlayStyle === 'function') {
        result = window.selectBalanceShareOverlayStyle('nutrition', style);
    }
    Promise.resolve(result).finally(refreshMealSharePromptStyleButtons);
};

function showMealFeedSharePrompt(meal) {
    if (!meal || !meal.id) return;
    if (String(meal.meal_type || '').toLowerCase() === 'water') return;
    if (isMealSharedToFeed(meal.id)) return;
    const feedEarnsXp = !isMealFeedShareUsedToday();
    const instagramEarnsXp = !isMealInstagramShareUsedToday();

    window._pbbPendingMealFeedShare = meal;
    closeMealFeedSharePrompt();

    const foodLabel = buildMealFeedCardPayload(meal).foods;
    const shortLabel = foodLabel.length > 72 ? foodLabel.slice(0, 69) + '...' : foodLabel;
    const prompt = document.createElement('div');
    prompt.id = 'meal-feed-share-prompt';
    prompt.dataset.busy = 'false';
    prompt.dataset.feedShared = 'false';
    prompt.dataset.instagramShared = 'false';
    prompt.setAttribute('role', 'status');
    prompt.setAttribute('aria-live', 'polite');
    prompt.style.cssText = 'position:fixed;left:14px;right:14px;bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:10030;background:#ffffff;border:1px solid #dbeafe;border-radius:16px;box-shadow:0 18px 42px rgba(15,23,42,0.22);padding:14px;font-family:inherit;';
    const feedButtonLabel = feedEarnsXp ? `Balance Feed +${MEAL_FEED_SHARE_XP} XP` : 'Balance Feed';
    const instagramButtonLabel = instagramEarnsXp ? `IG Story +${MEAL_FEED_SHARE_XP} XP` : 'IG Story';
    const feedButtonHtml = `<button type="button" data-meal-share-destination="feed" data-default-label="${feedButtonLabel}" onclick="sharePendingMealToFeed(this)" style="border:none;background:#046a38;color:white;border-radius:999px;padding:11px 12px;font-size:0.78rem;font-weight:900;cursor:pointer;white-space:nowrap;">${feedButtonLabel}</button>`;
    prompt.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px;">
            <div style="width:42px;height:42px;border-radius:12px;background:linear-gradient(135deg,#0f766e,#2563eb);display:flex;align-items:center;justify-content:center;color:white;flex-shrink:0;">
                <svg viewBox="0 0 24 24" style="width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v14"/></svg>
            </div>
            <div style="flex:1;min-width:0;">
                <div style="font-size:0.86rem;font-weight:900;color:#0f172a;line-height:1.25;">Share this meal?</div>
                <div style="font-size:0.74rem;font-weight:700;color:#64748b;line-height:1.25;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(shortLabel)}</div>
            </div>
            <button type="button" onclick="closeMealFeedSharePrompt()" aria-label="Dismiss meal share prompt" style="border:none;background:#f1f5f9;color:#64748b;border-radius:999px;width:32px;height:32px;font-size:1.1rem;line-height:1;cursor:pointer;flex-shrink:0;">&times;</button>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px;">
            <span style="font-size:0.68rem;font-weight:900;color:#475569;">Colour</span>
            <div style="display:flex;gap:5px;min-width:0;">
                ${[['classic','Clean'],['gold','Gold'],['midnight','Dark'],['fresh','Fresh']].map(option => `<button type="button" data-meal-share-overlay-style="${option[0]}" onclick="selectPendingMealShareStyle('colour','${option[0]}')" style="border:1px solid #cbd5e1;background:#f1f5f9;color:#475569;border-radius:999px;padding:5px 8px;font-size:0.62rem;font-weight:900;cursor:pointer;">${option[1]}</button>`).join('')}
            </div>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;">
            <span style="font-size:0.68rem;font-weight:900;color:#475569;">Text</span>
            <div style="display:flex;gap:5px;min-width:0;">
                ${[['bold','Bold'],['scorecard','Scorecard'],['simple','Simple']].map(option => `<button type="button" data-meal-share-text-style="${option[0]}" onclick="selectPendingMealShareStyle('text','${option[0]}')" style="border:1px solid #cbd5e1;background:#f1f5f9;color:#475569;border-radius:999px;padding:5px 10px;font-size:0.62rem;font-weight:900;cursor:pointer;">${option[1]}</button>`).join('')}
            </div>
        </div>
        <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;margin-top:12px;">
            ${feedButtonHtml}
            <button type="button" data-meal-share-destination="instagram" data-default-label="${instagramButtonLabel}" onclick="sharePendingMealToInstagram(this)" style="border:none;background:#be185d;color:white;border-radius:999px;padding:11px 12px;font-size:0.78rem;font-weight:900;cursor:pointer;white-space:nowrap;">${instagramButtonLabel}</button>
        </div>
        <div data-meal-share-hint style="font-size:0.72rem;font-weight:800;color:#475569;margin-top:8px;text-align:center;">Share to one, then the other.</div>
        <div data-meal-share-progress style="display:none;margin-top:11px;">
            <div data-meal-share-progress-label style="font-size:0.72rem;font-weight:800;color:#475569;margin-bottom:6px;">Uploading photo...</div>
            <div style="height:6px;background:#e2e8f0;border-radius:999px;overflow:hidden;">
                <div style="height:100%;width:42%;border-radius:999px;background:linear-gradient(90deg,#046a38,#22c55e,#046a38);background-size:200% 100%;animation:pbbMealShareProgress 1.15s linear infinite;"></div>
            </div>
        </div>
        <style>@keyframes pbbMealShareProgress{0%{transform:translateX(-105%);background-position:100% 0}100%{transform:translateX(245%);background-position:-100% 0}}@media (prefers-reduced-motion:reduce){#meal-feed-share-prompt [data-meal-share-progress] div div{animation-duration:2.4s}}</style>
    `;
    document.body.appendChild(prompt);
    refreshMealSharePromptStyleButtons();
    prompt._dismissTimer = setTimeout(function() {
        prompt._dismissTimer = null;
        if (document.getElementById('meal-feed-share-prompt') === prompt) closeMealFeedSharePrompt();
    }, 30000);
}

function scheduleMealFeedSharePrompt(meal, mealData) {
    if (!meal || !meal.id || !document.body) return;
    if (mealData && mealData.suppressSharePrompt) return;
    if (String((meal && meal.meal_type) || (mealData && mealData.mealType) || '').toLowerCase() === 'water') return;
    if (window.BalancePrivateShareStudio?.isEnabled?.()) {
        if (mealData && mealData.meal_insight) meal.meal_insight = mealData.meal_insight;
        window._pbbPrivateMealCompleteMeal = meal;
        window.BalancePrivateShareStudio.renderMealCompletePage?.(meal);
        return;
    }
    setTimeout(function() {
        const popup = document.getElementById('mealBreakdownPopup');
        const activeMeal = window._pbbMealBreakdownShareMeal;
        const popupHasShareActions = popup && popup.classList.contains('visible')
            && activeMeal && String(activeMeal.id) === String(meal.id);
        if (popupHasShareActions) return;
        showMealFeedSharePrompt(meal);
    }, 2200);
}

// Save meal log with meal type and input method
async function saveMealLogWithType(mealData) {
    // Meal Builder intercept: if the builder is open and set the
    // one-shot intercept flag before opening the camera, the next
    // meal that would normally be saved as a standalone entry is
    // diverted into the builder as a new ingredient instead. This
    // covers the iOS / web Quick Log overlay path and any other
    // saveMealLogWithType caller that bypasses _processSingleQuickMeal.
    if (!mealData.nativeEntry
        && window._builderInterceptNextQuickMeal
        && typeof window._isBuilderOpenForIntercept === 'function'
        && window._isBuilderOpenForIntercept()) {
        window._builderInterceptNextQuickMeal = false;
        try {
            if (typeof window._handleBuilderNativeQuickMeal === 'function') {
                window._handleBuilderNativeQuickMeal({
                    foodItems: mealData.foodItems || [],
                    totals: mealData.totals || {},
                    micronutrients: mealData.micronutrients || {},
                    confidence: mealData.confidence || 'medium'
                });
            }
        } catch (e) {
            console.error('Builder intercept in saveMealLogWithType failed:', e);
        }
        // Return an empty array so callers that unwrap `savedMeal[0].id`
        // don't NPE — there's simply no standalone meal row to reference.
        return [];
    }

    let userId = window.currentUser?.id;

    if (!userId) {
        // window.currentUser can be missing if auth-guard's getUser() failed on page load
        // (e.g. network error or expired token on app resume). Try to recover from session.
        try {
            const { data } = await window.supabaseClient.auth.getSession();
            const sessionUser = data?.session?.user;
            if (sessionUser) {
                window.currentUser = sessionUser;
                userId = sessionUser.id;
            }
        } catch (e) {
            console.error('saveMealLogWithType: failed to recover user from session:', e);
        }
    }

    if (!userId || (mealData.nativeEntry && mealData.nativeEntry.userId !== userId)) {
        throw new Error('User not authenticated');
    }

    const now = new Date();
    const mealDate = normalizeMealDateForSave(mealData.clientDate) || getLocalDateString(now);
    const mealTime = normalizeMealTimeForSave(mealData.mealTime) || now.toTimeString().split(' ')[0];
    const photoUrlForSave = getMealPhotoUrlForSave(mealData);
    const inputMethodForSave = getMealInputMethodForSave(mealData, photoUrlForSave);

    const insertData = {
            user_id: userId,
            meal_date: mealDate,
            meal_time: mealTime,
            meal_type: mealData.mealType || selectedMealType,
            food_items: mealData.foodItems,
            calories: mealData.totals.calories,
            protein_g: mealData.totals.protein_g,
            carbs_g: mealData.totals.carbs_g,
            fat_g: mealData.totals.fat_g,
            fiber_g: mealData.totals.fiber_g,
            micronutrients: mealData.micronutrients,
            notes: mealData.notes,
            ai_confidence: mealData.confidence,
            input_method: inputMethodForSave,
            meal_description: mealData.mealDescription || null,
            analysis_timestamp: mealData.analysisTimestamp || new Date().toISOString()
    };

    if (mealData.nativeEntry) insertData.id = mealData.nativeEntry.id;

    // Always include photo fields — use 'text-input' sentinel when no photo
    // to satisfy any NOT NULL constraint and match existing UI checks
    insertData.photo_url = photoUrlForSave || 'text-input';
    insertData.storage_path = photoUrlForSave || 'text-input';

    const { data, error } = await window.supabaseClient
        .from('meal_logs')
        .insert(insertData)
        .select();

    if (error) {
        console.error('Error saving meal log:', error);
        throw error;
    }

    if (insertData.meal_type !== 'water' && typeof window.refreshWeeklyGoalsCard === 'function') {
        Promise.resolve(window.refreshWeeklyGoalsCard()).catch(function(refreshError) {
            console.warn('Meal saved, but weekly goals could not refresh:', refreshError);
        });
    }

    // Update calorie challenge progress for this meal (fire-and-forget)
    if (insertData.meal_type !== 'water') {
        try {
            if (typeof refreshChallengeProgress === 'function') refreshChallengeProgress();
        } catch(e) {}
    }

    const mealRows = Array.isArray(data)
        ? data.map((meal, index) => index === 0 ? hydrateMealRecordWithPhotoFallback(meal, mealData) : meal)
        : data;

    try {
        scheduleMealFeedSharePrompt(mealRows && mealRows[0], mealData);
    } catch (promptError) {
        console.warn('Meal feed share prompt skipped:', promptError);
    }

    return mealRows;
}

// Add event listener for text input
_runWhenDomReady(function() {
    const textInput = document.getElementById('meal-text-input');
    if (textInput) {
        textInput.addEventListener('input', updateSubmitButtonState);
    }

    // Retire any reminder state left by older app versions.
    retireMealReminderSettings();

    // Update the Push Notifications settings row status
    if (typeof updatePushNotifSettingsUI === 'function') updatePushNotifSettingsUI();

    // Check for URL parameters to open meal input modal
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('action') === 'log') {
        const mealType = urlParams.get('type') || autoDetectMealType();
        const method = urlParams.get('method') || 'photo';

        // Clean up URL
        window.history.replaceState({}, document.title, window.location.pathname);

        // Open meal input modal after a short delay for page load
        setTimeout(() => {
            openMealInputModal('notification');
            selectMealType(mealType);
            if (method !== 'photo') {
                selectInputMethod(method);
            }
        }, 500);
    }
});

// Listen for messages from service worker (meal reminder clicks)
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function(event) {
        if (event.data && event.data.type === 'open_meal_input') {
            const mealType = event.data.mealType || autoDetectMealType();
            const action = event.data.action;

            // Open meal input modal
            openMealInputModal('notification');
            selectMealType(mealType);

            // If user clicked the text/describe button, go to text input
            if (action === 'log_text') {
                selectInputMethod('text');
            }
        }
    });
}

// ==========================================
// MEAL REMINDER SETTINGS FUNCTIONS
// ==========================================

async function retireMealReminderSettings() {
    let existingSettings = {};
    try {
        existingSettings = JSON.parse(localStorage.getItem('meal_reminder_settings') || '{}');
    } catch (_) {}

    const retiredSettings = {
        ...existingSettings,
        reminders_enabled: false,
        breakfast_reminder: false,
        lunch_reminder: false,
        dinner_reminder: false,
        breakfast_time: existingSettings.breakfast_time || '08:00:00',
        lunch_time: existingSettings.lunch_time || '12:30:00',
        dinner_time: existingSettings.dinner_time || '18:30:00',
        timezone: existingSettings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone,
        updated_at: new Date().toISOString()
    };

    try {
        localStorage.setItem('meal_reminder_settings', JSON.stringify(retiredSettings));
    } catch (_) {}

    if (window.NativePush && typeof window.NativePush.scheduleMealReminders === 'function') {
        await window.NativePush.scheduleMealReminders(retiredSettings);
    }

    try {
        const user = await window.supabaseClient?.auth?.getUser();
        const userId = user?.data?.user?.id;
        if (!userId) return;
        const { error } = await window.supabaseClient
            .from('meal_reminder_preferences')
            .update({
                reminders_enabled: false,
                breakfast_reminder: false,
                lunch_reminder: false,
                dinner_reminder: false,
                updated_at: retiredSettings.updated_at
            })
            .eq('user_id', userId);
        if (error && error.code !== 'PGRST205' && error.code !== '42P01') {
            console.warn('Could not retire saved meal reminders:', error);
        }
    } catch (error) {
        console.warn('Could not retire saved meal reminders:', error);
    }
}

// Handle tapping the meal reminders header row to expand/collapse
function toggleMealReminderSection(event) {
    // If the click was on the toggle switch itself, let onchange handle it
    if (event.target.closest('.toggle-switch')) return;
    const toggle = document.getElementById('meal-reminders-toggle');
    const timesContainer = document.getElementById('meal-reminder-times');
    if (!toggle || !timesContainer) return;
    if (toggle.checked) {
        // Reminders are on: toggle the section visibility
        const isVisible = timesContainer.style.display !== 'none';
        timesContainer.style.display = isVisible ? 'none' : 'block';
        timesContainer.dataset.expanded = isVisible ? 'false' : 'true';
    } else {
        // Reminders are off: activate the toggle (which will show the section)
        toggle.checked = true;
        toggleMealReminders(true);
    }
}

// Toggle meal reminders on/off
async function toggleMealReminders(enabled) {
    const timesContainer = document.getElementById('meal-reminder-times');
    if (timesContainer) {
        timesContainer.style.display = enabled ? 'block' : 'none';
        timesContainer.dataset.expanded = enabled ? 'true' : 'false';
    }

    // Request notification permission if enabling
    if (enabled) {
        let permissionGranted = false;

        if (window.NativePush && window.NativePush.isNativeApp()) {
            // Native app: use the Java bridge for reliable permission request
            const result = await window.NativePush.requestPermission();
            permissionGranted = (result === 'granted');
            if (!permissionGranted) {
                // Show a nicer dialog with a button to open Settings
                showNotificationBlockedDialog();
                const toggle = document.getElementById('meal-reminders-toggle');
                if (toggle) toggle.checked = false;
                if (timesContainer) {
                    timesContainer.style.display = 'none';
                    timesContainer.dataset.expanded = 'false';
                }
                return;
            }
        } else if ('Notification' in window) {
            // Web: use browser Notification API
            const permission = await Notification.requestPermission();
            permissionGranted = (permission === 'granted');
            if (!permissionGranted) {
                alert('Please enable notifications to receive meal reminders.');
                const toggle = document.getElementById('meal-reminders-toggle');
                if (toggle) toggle.checked = false;
                if (timesContainer) {
                    timesContainer.style.display = 'none';
                    timesContainer.dataset.expanded = 'false';
                }
                return;
            }
        }

        // Show notification status feedback
        updateNotificationStatusUI(permissionGranted);
    } else {
        // Hiding status when disabled
        updateNotificationStatusUI(false);
    }

    await saveMealReminderSettings();
    updateActiveRemindersStatus();
}

// Update the notification status banner in the meal reminders UI
function updateNotificationStatusUI(granted) {
    const banner = document.getElementById('notification-status-banner');
    if (!banner) return;
    banner.style.display = 'none';
    banner.innerHTML = '';
}

// Check and display notification status on settings load
async function checkAndShowNotificationStatus() {
    const toggle = document.getElementById('meal-reminders-toggle');
    if (!toggle || !toggle.checked) return;

    if (window.NativePermissions && typeof window.NativePermissions.hasNotificationPermission === 'function') {
        // Use the Java bridge for most accurate Android permission state
        updateNotificationStatusUI(window.NativePermissions.hasNotificationPermission());
    } else if (window.NativePush && window.NativePush.isNativeApp()) {
        const status = await window.NativePush.checkPermission();
        updateNotificationStatusUI(status === 'granted');
    } else if ('Notification' in window) {
        updateNotificationStatusUI(Notification.permission === 'granted');
    }
}

// Show a dialog when notifications are blocked, with a button to open Settings
function showNotificationBlockedDialog() {
    showPermissionRecoveryDialog('notifications');
}

// Listen for notification permission changes when the app resumes from Settings.
// The Java bridge calls window._onPermissionRecheck(bool) in onResume().
window._onPermissionRecheck = function(notifEnabled) {
    // Update the meal reminder UI if the toggle is on
    var toggle = document.getElementById('meal-reminders-toggle');
    if (toggle && toggle.checked) {
        updateNotificationStatusUI(notifEnabled);
        if (notifEnabled) {
            updateActiveRemindersStatus();
        }
    }

    // Update permissions modal buttons if visible
    var permModal = document.getElementById('native-permissions-modal');
    if (permModal && permModal.style.display !== 'none') {
        updatePermBtn('notif', notifEnabled ? 'granted' : 'denied');

        // Also recheck camera and microphone when returning from app settings,
        // since the user may have toggled those in device settings too.
        // Use getUserMedia probes that resolve quickly without showing OS dialogs
        // (permission is already decided at this point).
        navigator.mediaDevices.getUserMedia({ video: true })
            .then(function(s) { s.getTracks().forEach(function(t){t.stop();}); updatePermBtn('camera', 'granted'); })
            .catch(function() {
                var camBtn = document.getElementById('perm-btn-camera');
                if (camBtn && (camBtn.classList.contains('requesting-btn') || camBtn.classList.contains('denied-btn'))) {
                    updatePermBtn('camera', 'denied');
                }
            });
        navigator.mediaDevices.getUserMedia({ audio: true })
            .then(function(s) { s.getTracks().forEach(function(t){t.stop();}); updatePermBtn('mic', 'granted'); })
            .catch(function() {
                var micBtn = document.getElementById('perm-btn-mic');
                if (micBtn && (micBtn.classList.contains('requesting-btn') || micBtn.classList.contains('denied-btn'))) {
                    updatePermBtn('mic', 'denied');
                }
            });
    }
};

// Recheck health permission when the app resumes (e.g. after returning from
// Health Connect). Called by the Java bridge in onResume().
window._recheckHealthPermission = async function() {
    var permModal = document.getElementById('native-permissions-modal');
    if (!permModal || permModal.style.display === 'none') return;

    // Use the lightweight probe (queries steps) instead of init() which
    // calls requestAuthorization() and may re-open the Health Connect UI
    try {
        if (window.NativeHealth) {
            var ok = typeof window.NativeHealth.checkPermission === 'function'
                ? await window.NativeHealth.checkPermission()
                : await window.NativeHealth.init();
            if (ok) {
                updatePermBtn('health', 'granted');
                return;
            }
        }
    } catch (e) {
        console.log('[Permissions] Health recheck:', e);
    }
    // User returned without granting — reset from "requesting" to allow retry
    var btn = document.getElementById('perm-btn-health');
    if (btn && btn.classList.contains('requesting-btn')) {
        updatePermBtn('health', 'denied');
    }
};

// Recheck location permission when the app resumes (e.g. after returning
// from device Settings). Called by the Java bridge in onResume().
window._recheckLocationPermission = function(locationEnabled) {
    var permModal = document.getElementById('native-permissions-modal');
    if (permModal && permModal.style.display !== 'none') {
        updatePermBtn('location', locationEnabled ? 'granted' : 'denied');
    }
};

// Comprehensive recheck of all permissions when returning from app settings.
// Called by the Java bridge in onResume() alongside the individual rechecks.
window._recheckAllPermissions = function() {
    var permModal = document.getElementById('native-permissions-modal');
    if (!permModal || permModal.style.display === 'none') return;

    // Notification
    if (window.NativePermissions && typeof window.NativePermissions.hasNotificationPermission === 'function') {
        updatePermBtn('notif', window.NativePermissions.hasNotificationPermission() ? 'granted' : 'denied');
    }
    // Location
    if (window.NativePermissions && typeof window.NativePermissions.hasLocationPermission === 'function') {
        updatePermBtn('location', window.NativePermissions.hasLocationPermission() ? 'granted' : 'denied');
    }
    // Camera probe
    navigator.mediaDevices.getUserMedia({ video: true })
        .then(function(s) { s.getTracks().forEach(function(t){t.stop();}); updatePermBtn('camera', 'granted'); })
        .catch(function() {
            var camBtn = document.getElementById('perm-btn-camera');
            if (camBtn && !camBtn.classList.contains('granted-btn')) updatePermBtn('camera', 'denied');
        });
    // Microphone probe
    navigator.mediaDevices.getUserMedia({ audio: true })
        .then(function(s) { s.getTracks().forEach(function(t){t.stop();}); updatePermBtn('mic', 'granted'); })
        .catch(function() {
            var micBtn = document.getElementById('perm-btn-mic');
            if (micBtn && !micBtn.classList.contains('granted-btn')) updatePermBtn('mic', 'denied');
        });
    // Health — delegate to the existing recheck
    if (typeof window._recheckHealthPermission === 'function') {
        window._recheckHealthPermission();
    }
};

// Check if error indicates missing table (table not created yet)
function isMealReminderTableMissing(error) {
    if (!error) return false;
    // PGRST116 = no rows found (not a missing table error)
    // PGRST205 = relation not found in schema cache (PostgREST error)
    // 42P01 = relation does not exist (PostgreSQL error)
    return error.code === 'PGRST205' || error.code === '42P01' ||
           error.message?.includes('relation') ||
           error.message?.includes('does not exist') ||
           error.message?.includes('Could not find the table');
}

// Apply meal reminder settings to UI
function applyMealReminderSettingsToUI(data) {
    const toggle = document.getElementById('meal-reminders-toggle');
    const timesContainer = document.getElementById('meal-reminder-times');

    if (toggle) toggle.checked = data.reminders_enabled;
    if (timesContainer) {
        timesContainer.style.display = 'none';
        timesContainer.dataset.expanded = 'false';
    }

    // Set checkbox states
    const breakfastCheck = document.getElementById('breakfast-reminder-check');
    const lunchCheck = document.getElementById('lunch-reminder-check');
    const dinnerCheck = document.getElementById('dinner-reminder-check');

    if (breakfastCheck) breakfastCheck.checked = data.breakfast_reminder;
    if (lunchCheck) lunchCheck.checked = data.lunch_reminder;
    if (dinnerCheck) dinnerCheck.checked = data.dinner_reminder;

    // Set time inputs (convert from time to HH:MM format)
    const breakfastTime = document.getElementById('breakfast-reminder-time');
    const lunchTime = document.getElementById('lunch-reminder-time');
    const dinnerTime = document.getElementById('dinner-reminder-time');

    if (breakfastTime && data.breakfast_time) {
        breakfastTime.value = data.breakfast_time.substring(0, 5);
    }
    if (lunchTime && data.lunch_time) {
        lunchTime.value = data.lunch_time.substring(0, 5);
    }
    if (dinnerTime && data.dinner_time) {
        dinnerTime.value = data.dinner_time.substring(0, 5);
    }
}

// Load meal reminder settings from localStorage (fallback)
function loadMealReminderSettingsFromLocalStorage() {
    const saved = localStorage.getItem('meal_reminder_settings');
    if (saved) {
        try {
            const data = JSON.parse(saved);
            applyMealReminderSettingsToUI(data);
            return true;
        } catch (e) {
            console.error('Error parsing localStorage meal reminder settings:', e);
        }
    }
    return false;
}

// Save meal reminder settings to localStorage (fallback)
function saveMealReminderSettingsToLocalStorage(settings) {
    try {
        localStorage.setItem('meal_reminder_settings', JSON.stringify(settings));
        console.log('Meal reminder settings saved to localStorage');
        return true;
    } catch (e) {
        console.error('Error saving meal reminder settings to localStorage:', e);
        return false;
    }
}

// Load meal reminder settings from database
async function loadMealReminderSettings() {
    try {
        const user = await window.supabaseClient?.auth?.getUser();
        const userId = user?.data?.user?.id;
        if (!userId) {
            // Not logged in, try localStorage
            loadMealReminderSettingsFromLocalStorage();
            return;
        }

        const { data, error } = await window.supabaseClient
            .from('meal_reminder_preferences')
            .select('*')
            .eq('user_id', userId)
            .single();

        // If table doesn't exist, fall back to localStorage
        if (isMealReminderTableMissing(error)) {
            console.log('Meal reminder table not found, using localStorage fallback');
            loadMealReminderSettingsFromLocalStorage();
            return;
        }

        // PGRST116 = no rows found (expected for new users)
        if (error && error.code !== 'PGRST116') {
            console.error('Error loading meal reminder settings:', error);
            // Try localStorage as fallback
            loadMealReminderSettingsFromLocalStorage();
            return;
        }

        if (data) {
            applyMealReminderSettingsToUI(data);
            // Schedule local notifications on native app
            if (window.NativePush && typeof window.NativePush.scheduleMealReminders === 'function') {
                window.NativePush.scheduleMealReminders(data);
            }
        } else {
            // No DB data, try localStorage
            loadMealReminderSettingsFromLocalStorage();
        }
    } catch (e) {
        console.error('Error loading meal reminder settings:', e);
        // Try localStorage as fallback
        loadMealReminderSettingsFromLocalStorage();
    }
}

// Save meal reminder settings to database
async function saveMealReminderSettings() {
    // Get current UI values
    const remindersEnabled = document.getElementById('meal-reminders-toggle')?.checked || false;
    const breakfastEnabled = document.getElementById('breakfast-reminder-check')?.checked || false;
    const lunchEnabled = document.getElementById('lunch-reminder-check')?.checked || false;
    const dinnerEnabled = document.getElementById('dinner-reminder-check')?.checked || false;

    const breakfastTime = document.getElementById('breakfast-reminder-time')?.value || '08:00';
    const lunchTime = document.getElementById('lunch-reminder-time')?.value || '12:30';
    const dinnerTime = document.getElementById('dinner-reminder-time')?.value || '18:30';

    // Get user's timezone
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    const settings = {
        reminders_enabled: remindersEnabled,
        breakfast_reminder: breakfastEnabled,
        lunch_reminder: lunchEnabled,
        dinner_reminder: dinnerEnabled,
        breakfast_time: breakfastTime + ':00',
        lunch_time: lunchTime + ':00',
        dinner_time: dinnerTime + ':00',
        timezone: timezone,
        updated_at: new Date().toISOString()
    };

    // Always save to localStorage as backup
    saveMealReminderSettingsToLocalStorage(settings);

    try {
        const user = await window.supabaseClient?.auth?.getUser();
        const userId = user?.data?.user?.id;
        if (!userId) {
            // Not logged in, localStorage save is sufficient
            return;
        }

        // Add user_id for database save
        const dbSettings = { ...settings, user_id: userId };

        const { error } = await window.supabaseClient
            .from('meal_reminder_preferences')
            .upsert(dbSettings, { onConflict: 'user_id' });

        // If table doesn't exist, localStorage fallback is already done
        if (isMealReminderTableMissing(error)) {
            console.log('Meal reminder table not found, settings saved to localStorage only');
            return;
        }

        if (error) {
            console.error('Error saving meal reminder settings to database:', error);
        } else {
            console.log('Meal reminder settings saved to database');
        }
    } catch (e) {
        console.error('Error saving meal reminder settings:', e);
        // localStorage save already done above
    }

    // Schedule local notifications on native app
    if (window.NativePush && typeof window.NativePush.scheduleMealReminders === 'function') {
        window.NativePush.scheduleMealReminders(settings);
    }
}

// Save meal reminders with confirmation popup
async function saveAndConfirmMealReminders() {
    const btn = document.getElementById('save-meal-reminders-btn');
    if (btn) {
        btn.disabled = true;
        btn.style.opacity = '0.7';
        btn.innerHTML = '<svg viewBox="0 0 24 24" style="width:16px; height:16px; fill:white; animation:spin 1s linear infinite;"><path d="M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z"/></svg> Saving...';
    }

    await saveMealReminderSettings();

    // Build confirmation message based on enabled meals
    const breakfastOn = document.getElementById('breakfast-reminder-check')?.checked;
    const lunchOn = document.getElementById('lunch-reminder-check')?.checked;
    const dinnerOn = document.getElementById('dinner-reminder-check')?.checked;

    const breakfastTime = document.getElementById('breakfast-reminder-time')?.value || '08:00';
    const lunchTime = document.getElementById('lunch-reminder-time')?.value || '12:30';
    const dinnerTime = document.getElementById('dinner-reminder-time')?.value || '18:30';

    function formatTime(t) {
        const [h, m] = t.split(':');
        const hour = parseInt(h);
        const ampm = hour >= 12 ? 'PM' : 'AM';
        const h12 = hour % 12 || 12;
        return h12 + ':' + m + ' ' + ampm;
    }

    const meals = [];
    if (breakfastOn) meals.push('Breakfast at ' + formatTime(breakfastTime));
    if (lunchOn) meals.push('Lunch at ' + formatTime(lunchTime));
    if (dinnerOn) meals.push('Dinner at ' + formatTime(dinnerTime));

    // Restore button
    if (btn) {
        btn.disabled = false;
        btn.style.opacity = '1';
        btn.innerHTML = '<svg viewBox="0 0 24 24" style="width:16px; height:16px; fill:white;"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg> Save Reminders';
    }

    // Show confirmation popup
    const overlay = document.createElement('div');
    overlay.id = 'meal-reminder-confirmation';
    overlay.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.5); z-index:10020; display:flex; align-items:center; justify-content:center; animation:fadeIn 0.2s ease-out;';

    const mealListHTML = meals.length > 0
        ? meals.map(function(m) { return '<div style="display:flex; align-items:center; gap:8px; padding:6px 0; font-size:0.88rem; color:#333;"><svg viewBox="0 0 24 24" style="width:18px; height:18px; fill:#22c55e; flex-shrink:0;"><path d="M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2zm6-6v-5c0-3.07-1.63-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.64 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z"/></svg>' + m + '</div>'; }).join('')
        : '<div style="padding:6px 0; font-size:0.88rem; color:#666;">No meals selected for reminders</div>';

    overlay.innerHTML = '<div style="background:white; border-radius:16px; padding:24px; margin:20px; max-width:320px; width:100%; text-align:center; box-shadow:0 8px 32px rgba(0,0,0,0.2); animation:fadeInUp 0.3s ease-out;">'
        + '<div style="width:56px; height:56px; background:linear-gradient(135deg, #e8f5e9, #c8e6c9); border-radius:50%; display:flex; align-items:center; justify-content:center; margin:0 auto 12px;">'
        + '<svg viewBox="0 0 24 24" style="width:28px; height:28px; fill:#22c55e;"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>'
        + '</div>'
        + '<h3 style="margin:0 0 6px; font-size:1.1rem; color:#1a1a1a;">Reminders Saved!</h3>'
        + '<p style="margin:0 0 16px; font-size:0.85rem; color:#666;">You\'ll be reminded for your meals:</p>'
        + '<div style="text-align:left; background:#f8faf8; border-radius:10px; padding:10px 14px; margin-bottom:16px;">'
        + mealListHTML
        + '</div>'
        + '<button onclick="document.getElementById(\'meal-reminder-confirmation\').remove()" style="width:100%; padding:10px 16px; border-radius:8px; border:none; background:var(--primary); color:white; font-weight:600; font-size:0.9rem; cursor:pointer;">Got it!</button>'
        + '</div>';

    document.body.appendChild(overlay);

    // Also dismiss if tapping outside the popup
    overlay.addEventListener('click', function(e) {
        if (e.target === overlay) overlay.remove();
    });

    // Collapse the reminder settings back after saving
    const timesContainer = document.getElementById('meal-reminder-times');
    if (timesContainer) {
        timesContainer.style.display = 'none';
    }

    // Update the persistent status indicator
    updateActiveRemindersStatus();
}

// Keep meal reminders collapsed unless the user opens the dropdown.
function updateActiveRemindersStatus() {
    const statusDiv = document.getElementById('active-reminders-status');
    if (statusDiv) statusDiv.style.display = 'none';
}

// Open camera for meal photos + barcode scanning
function openMealCameraDirect(source) {
    console.log('openMealCameraDirect called from:', source);
    mealCameraSource = source || 'widget';
    var isBuilder = source === 'builder';

    // When called from the Meal Builder, route photo / barcode results
    // back to the builder as a new ingredient instead of logging a
    // standalone meal. The flag is read by captureUnifiedPhoto() and
    // onBarcodeDetected() below, and cleared by closeUnifiedCamera().
    window._unifiedCameraBuilderMode = isBuilder;

    // Native Android: launch QuickMealActivity. Use the builder-mode
    // bridge when available so the captured photo / scanned barcode
    // is added to the pending-builder-items queue instead of being
    // logged as a standalone meal.
    if (window.NativePermissions) {
        if (isBuilder && typeof window.NativePermissions.openQuickMealCameraForBuilder === 'function') {
            try {
                window.NativePermissions.openQuickMealCameraForBuilder();
                return;
            } catch (e) {
                console.warn('openQuickMealCameraForBuilder threw, falling back', e);
            }
        }
        if (!isBuilder && typeof window.NativePermissions.openQuickMealCamera === 'function') {
            window.NativePermissions.openQuickMealCamera();
            return;
        }
    }

    // iOS: trigger the native iOS camera via a hidden file input and
    // then route the captured photo into the Quick Log overlay with the
    // photo pre-attached — matches Android's QuickMealActivity flow
    // (capture → card with photo preview → type description → Log Meal).
    //
    // The in-WebView `openUnifiedCamera()` WebRTC flow is unreliable on
    // iOS WKWebView (often opens the front-facing camera regardless of
    // `facingMode: environment`, and some iOS builds silently drop the
    // stream). Routing through `<input type="file" capture="environment">`
    // opens iOS's native rear camera reliably.
    //
    // We spawn a FRESH input each time (rather than reusing the static
    // #meal-camera-input) so the one-shot onchange handler can't be
    // confused with any other file-input flow and doesn't need global
    // state flags to disambiguate.
    var isIOSNative = (window._fitgotchiNativePlatform === 'ios') ||
        (typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent || '') && !window.MSStream);

    // iOS Meal Builder — use the in-WebView unified camera for both
    // the Photo and Barcode builder buttons. The native file-input
    // flow used by the tracker can't scan barcodes, so keeping both
    // builder buttons on a single camera (the unified one) is the
    // only way to give users a consistent experience where either
    // button opens the same camera. We fall through to
    // openUnifiedCamera() below for this case.
    if (isIOSNative && !isBuilder) {
        // Auto-detect meal type so the log lands in the right slot —
        // the user can still override it via the pills on the Quick Log
        // card before tapping Log Meal.
        try { selectedMealType = autoDetectMealType(); } catch (e) {}

        var tmpInput = document.createElement('input');
        tmpInput.type = 'file';
        tmpInput.accept = 'image/*';
        tmpInput.capture = 'environment';
        tmpInput.style.display = 'none';
        tmpInput.addEventListener('change', function(e) {
            var f = e.target && e.target.files && e.target.files[0];
            if (f) {
                try {
                    openQuickMealWithPhoto(f);
                } catch (err) {
                    console.error('openQuickMealWithPhoto failed', err);
                }
            }
            try { tmpInput.remove(); } catch (err) {}
        });
        document.body.appendChild(tmpInput);
        tmpInput.click();
        return;
    }

    // Fallback to the in-WebView unified camera on desktop web / builder
    // flows, or when the native file input isn't available.
    openUnifiedCamera();
}

function openMealBarcodeScanner(source) {
    console.log('openMealBarcodeScanner called from:', source);
    mealCameraSource = source || 'widget';
    window._unifiedCameraBuilderMode = false;
    window._unifiedCameraBarcodeMode = true;

    // Android native quick meal camera already supports photo and barcode
    // capture, so keep that fast path for the APK.
    if (window.NativePermissions && typeof window.NativePermissions.openQuickMealCamera === 'function') {
        try {
            window.NativePermissions.openQuickMealCamera();
            window._unifiedCameraBarcodeMode = false;
            return;
        } catch (e) {
            console.warn('openQuickMealCamera threw, falling back to WebView scanner', e);
        }
    }

    openUnifiedCamera();
}

// Open the device photo gallery so the user can pick an existing meal photo
// (e.g. one taken earlier that day) and log it. The key difference from
// openMealCameraDirect() is that we omit the `capture` attribute, which
// causes the OS to open the photo library instead of the live camera.
function openMealFromGallery(source) {
    console.log('openMealFromGallery called from:', source);
    mealCameraSource = source || 'widget';

    // Auto-detect meal type so the log lands in the right slot
    try { selectedMealType = autoDetectMealType(); } catch (e) {}

    var tmpInput = document.createElement('input');
    tmpInput.type = 'file';
    tmpInput.accept = 'image/*';
    // No `capture` attribute — this opens the photo picker / gallery
    tmpInput.style.display = 'none';
    tmpInput.addEventListener('change', function(e) {
        var f = e.target && e.target.files && e.target.files[0];
        if (f) {
            try {
                openQuickMealWithPhoto(f);
            } catch (err) {
                console.error('openMealFromGallery: openQuickMealWithPhoto failed', err);
            }
        }
        try { tmpInput.remove(); } catch (err) {}
    });
    document.body.appendChild(tmpInput);
    tmpInput.click();
}

// Keep original function name for backwards compatibility but redirect to new modal
function openMealCamera(source) {
    console.log('openMealCamera called - opening input modal');
    // Now opens the new meal input modal instead of directly opening camera
    openMealInputModal(source);
}

// Legacy camera function - kept for compatibility but no longer used directly
function _legacyOpenMealCamera(source) {
    console.log('_legacyOpenMealCamera called from:', source);
    mealCameraSource = source || 'widget';

    // Create file input to trigger native camera
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.capture = 'environment'; // Opens native camera app
    fileInput.style.display = 'none';

    let hasProcessedFile = false;

    fileInput.onchange = function(e) {
        if (hasProcessedFile) return; // Prevent double-processing
        hasProcessedFile = true;

        const file = e.target.files[0];
        if (!file) {
            console.log('No photo selected from camera');
            cleanup();
            return;
        }

        console.log('Meal photo captured:', file.name, file.type, 'Size:', (file.size / 1024 / 1024).toFixed(2), 'MB');

        // Validate it's an image
        if (!file.type.startsWith('image/')) {
            alert('Invalid file type. Please take a photo.');
            cleanup();
            return;
        }

        // Set as captured meal file
        capturedMealFile = file;

        // Show preview in modal
        const reader = new FileReader();
        reader.onload = function(e) {
            showMealPhotoPreview(e.target.result);
        };
        reader.onerror = function(error) {
            console.error('FileReader error:', error);
            alert('Failed to load photo. Please try again.');
            cleanup();
        };
        reader.readAsDataURL(file);

        // Clean up after processing
        setTimeout(cleanup, 500);
    };

    function cleanup() {
        try {
            if (fileInput && fileInput.parentNode) {
                fileInput.parentNode.removeChild(fileInput);
            }
        } catch (e) {
            console.log('Cleanup error (non-critical):', e);
        }
    }

    // Handle cancel
    fileInput.addEventListener('cancel', function() {
        console.log('Camera cancelled by user');
        cleanup();
    });

    // Fallback cleanup after 2 minutes
    setTimeout(() => {
        if (!hasProcessedFile) {
            console.log('Camera timeout - cleaning up');
            cleanup();
        }
    }, 120000);

    // Add to DOM and trigger
    document.body.appendChild(fileInput);

    // Small delay to ensure proper triggering on all devices
    setTimeout(() => {
        try {
            fileInput.click();
        } catch (error) {
            console.error('Failed to trigger camera:', error);
            alert('Camera unavailable. Please check your browser permissions.');
            cleanup();
        }
    }, 100);
}

// Show meal photo preview in modal
function showMealPhotoPreview(dataUrl) {
    const previewModal = document.getElementById('meal-preview-modal');
    const previewPhoto = document.getElementById('meal-preview-photo');

    if (!previewModal || !previewPhoto) {
        console.error('Preview modal elements not found');
        return;
    }

    // Auto-detect meal type and highlight the correct pill
    selectedMealType = autoDetectMealType();
    document.querySelectorAll('.meal-photo-type-pill').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.type === selectedMealType);
    });

    // Hide Spotify mini player during meal flow
    const spotifyMini = document.getElementById('spotify-now-playing');
    if (spotifyMini) spotifyMini.style.display = 'none';

    // Show modal with preview
    previewPhoto.src = dataUrl;
    previewModal.style.display = 'flex';
}

// Close meal preview modal
function closeMealPreviewModal() {
    const previewModal = document.getElementById('meal-preview-modal');
    if (previewModal) {
        previewModal.style.display = 'none';
    }

    // Clear the food description input
    const descInput = document.getElementById('meal-photo-description');
    if (descInput) descInput.value = '';

    capturedMealFile = null;
    _pendingRecentMeal = null; // Clear pending recent meal

    // Restore Spotify mini player if music is playing and no other meal flow is active
    if (window._snpPlaying && !isMealFlowActive()) {
        const spotifyMini = document.getElementById('spotify-now-playing');
        if (spotifyMini) spotifyMini.style.display = 'block';
    }
}

// Retake meal photo from preview
function retakeMealPhotoFromPreview() {
    closeMealPreviewModal();
    // Reopen camera with same source
    openMealCamera(mealCameraSource);
}

// Legacy functions - no longer needed with native camera

// Store pending meal uploads offline so they resume if the app closes
function savePendingMealToQueue(id, data) {
    try {
        let queue = JSON.parse(localStorage.getItem('pending_meal_queue') || '{}');
        queue[id] = { ...data, timestamp: Date.now() }; 
        localStorage.setItem('pending_meal_queue', JSON.stringify(queue));
    } catch(e) { console.error('Limit likely reached: ', e); }
}

function removePendingMealFromQueue(id) {
    try {
        let queue = JSON.parse(localStorage.getItem('pending_meal_queue') || '{}');
        delete queue[id];
        localStorage.setItem('pending_meal_queue', JSON.stringify(queue));
    } catch(e) {}
}

async function runPendingMealQueue() {
    if (window._isProcessingPendingMeals) return;
    window._isProcessingPendingMeals = true;

    try {
        let queue = JSON.parse(localStorage.getItem('pending_meal_queue') || '{}');
        for (let id in queue) {
            const data = queue[id];
            // If it's too old (e.g. > 24 hours), discard
            if (Date.now() - data.timestamp > 86400000) {
                removePendingMealFromQueue(id);
                continue;
            }

            // Convert base64 back to file for `uploadMealPhoto`
            const res = await fetch(data.base64);
            const blob = await res.blob();
            const file = new File([blob], 'recovered-meal.jpg', { type: 'image/jpeg', lastModified: data.timestamp });

            console.log('🔄 Process recovering a pending meal upload...');
            await processMealQueueItem(id, data, file, file);
        }
    } catch(e) { console.error('Queue error:', e); }
    finally { window._isProcessingPendingMeals = false; }
}

// Ensure the queue runs on startup and is unblocked globally
_runWhenDomReady(() => { setTimeout(runPendingMealQueue, 2000); });

// Use captured meal photo for analysis
async function useMealPhoto() {
    if (!capturedMealFile) {
        alert('No photo captured. Please try again.');
        return;
    }

    const fileToAnalyze = capturedMealFile;
    const descInput = document.getElementById('meal-photo-description');
    let mealDescription = descInput ? descInput.value.trim() : '';

    // Save before closeMealPreviewModal() clears it
    const savedPendingRecentMeal = _pendingRecentMeal;

    // 1. Close modal immediately and show optimistic toast
    closeMealPreviewModal();
    let msg = '📸 Analysing your meal in the background...';
    if (typeof mealCameraSource !== 'undefined') {
        if (mealCameraSource === 'water') msg = '💧 Verifying your hydration evidence...';
        else if (mealCameraSource === 'recent') msg = '📸 Verifying your recent meal photo...';
    }
    showToast(msg, 'info');

    try {
        // Compress image first
        const compressedFile = await compressMealImage(fileToAnalyze);
        const base64 = await fileToBase64(compressedFile);
        const base64Data = base64.split(',')[1]; // Remove data:image/jpeg;base64, prefix

        const mealId = (typeof mealCameraSource !== 'undefined' && mealCameraSource === 'water' ? 'water_' : 'meal_') + Date.now();
        const queueData = {
            base64: base64,
            base64Data: base64Data,
            description: mealDescription,
            pendingRecentMeal: savedPendingRecentMeal,
            timestamp: Date.now()
        };

        // Track whether this is a quick-mode submission (app shortcut)
        const isQuickMode = !!window._quickMealMode;
        if (isQuickMode) queueData._quickMealMode = true;

        // 2. Safely cache the background task so it survives app closure
        savePendingMealToQueue(mealId, queueData);

        // Clear local memory pointer
        _pendingRecentMeal = null;

        // 3. Kick off async without blocking UI
        processMealQueueItem(mealId, queueData, fileToAnalyze, compressedFile);

        // 4. In quick mode, minimize the app — notification fires when analysis completes
        if (isQuickMode) _minimizeAppIfQuickMode();
    } catch(e) {
        console.error('Meal photo error:', e);
        showToast('Error analyzing photo', 'error');
    }
}

// Handle meal photo selection (from standard file input, if used)
async function handleMealPhotoSelect(event) {
    const file = event.target.files[0];
    if (!file) return;

    let msg = '📸 Analysing your photo in the background...';
    if (typeof mealCameraSource !== 'undefined') {
        if (mealCameraSource === 'water') msg = '💧 Verifying your hydration evidence...';
        else if (mealCameraSource === 'recent') msg = '📸 Verifying your recent meal photo...';
    }
    showToast(msg, 'info');
    event.target.value = '';

    try {
        const compressedFile = await compressMealImage(file);
        const base64 = await fileToBase64(compressedFile);
        const base64Data = base64.split(',')[1];

        const mealId = (typeof mealCameraSource !== 'undefined' && mealCameraSource === 'water' ? 'water_' : 'meal_') + Date.now();
        const queueData = {
            base64: base64,
            base64Data: base64Data,
            description: '',
            pendingRecentMeal: _pendingRecentMeal,
            timestamp: Date.now()
        };
        savePendingMealToQueue(mealId, queueData);

        if (typeof closeUnifiedCamera === 'function') closeUnifiedCamera();
        if (typeof closeMealPreviewModal === 'function') closeMealPreviewModal();

        _pendingRecentMeal = null; // Clear

        processMealQueueItem(mealId, queueData, file, compressedFile);
    } catch(e) {
        console.error('File input meal photo error', e);
    }
}

window.saveBalanceNativeMealPhoto = async function(id, imageBase64, description) {
    const userId = window.currentUser?.id;
    if (!userId) return 'sign-in';
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return 'failed';

    // The logger retains this id across retries, including a lost response after insert.
    const { data: existing, error } = await window.supabaseClient.from('meal_logs')
        .select('id').eq('id', id).eq('user_id', userId).maybeSingle();
    if (error) return 'failed';
    if (existing) return 'saved';

    const base64 = 'data:image/jpeg;base64,' + imageBase64;
    const blob = await (await fetch(base64)).blob();
    const file = new File([blob], 'meal-photo.jpg', { type: 'image/jpeg' });
    const entry = {
        base64,
        base64Data: imageBase64,
        description,
        nativeEntry: { id, userId, mealType: autoDetectMealType() }
    };
    const saved = await processMealQueueItem(id, entry, file, file);
    return saved ? 'saved' : 'failed';
};

// Background photo analysis with retry logic.
async function processMealQueueItem(id, data, originalFile, compressedFile) {
    const nativeEntry = data.nativeEntry;
    const maxAttempts = nativeEntry ? 1 : 5;
    let attempt = 1;
    let success = false;
    let nutritionData = null;
    let lastError = null;

    let descriptionToUse = data.description || (data.pendingRecentMeal ? getRecentMealName(data.pendingRecentMeal) : '');

    while (!success && attempt <= maxAttempts) {
        try {
            console.log(`Analyzing food photo (attempt ${attempt})...`);
            const response = await fetch('/.netlify/functions/analyze-food', {
                method: 'POST',
                ...(nativeEntry && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(60_000) } : {}),
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    imageBase64: data.base64Data,
                    mimeType: originalFile.type,
                    description: descriptionToUse,
                    only_verify: !!data.pendingRecentMeal,
                    verify_water: !nativeEntry && (id.startsWith('water_') || mealCameraSource === 'water')
                })
            });

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({ error: 'Unknown error occurred' }));
                const details = errorData.details ? ` | ${errorData.details}` : '';
                throw new Error(`${errorData.error || 'Unknown error'} (HTTP ${response.status})${details}`);
            }

            const result = await response.json();

            if (!result.success || !result.data) {
                throw new Error(`Invalid response from analysis: ${JSON.stringify(result)}`);
            }

            nutritionData = result.data;
            success = true;
            console.log('Food analysis complete:', nutritionData);

        } catch (error) {
            console.error(`Error analyzing meal (attempt ${attempt}):`, error);
            lastError = error;

            if (attempt < maxAttempts) {
                const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
                console.log(`Retrying in ${delay}ms...`);
                await new Promise(resolve => setTimeout(resolve, delay));
            }
            attempt++;
        }
    }

    if (!success) {
        const errorDetails = lastError?.message || "Unknown error";
        console.error(`Meal photo analysis failed after ${maxAttempts} attempt(s): ${errorDetails}`);
        if (nativeEntry) return false;
        removePendingMealFromQueue(id);
        showMealAnalysisError(`Could not analyse your photo (${errorDetails}). Please try again.`);
        return;
    }

    // Success - save meal to database
    let nativeMealSaved = false;
    try {
        if (nativeEntry && window.currentUser?.id !== nativeEntry.userId) return false;
        let photoUrl = '';
        const uploadFile = compressedFile || originalFile;
        try {
            photoUrl = await uploadMealPhoto(uploadFile);
        } catch (photoError) {
            console.warn('Compressed meal photo upload failed:', photoError);
            if (uploadFile !== originalFile && originalFile) {
                try {
                    photoUrl = await uploadMealPhoto(originalFile);
                } catch (fallbackPhotoError) {
                    console.warn('Original meal photo upload failed; saving nutrition without stored photo:', fallbackPhotoError);
                }
            } else {
                console.warn('Meal photo upload failed; saving nutrition without stored photo:', photoError);
            }
        }

        // If this was a recent meal verification, use the original macros
        const finalFoodItems = data.pendingRecentMeal ? (data.pendingRecentMeal.food_items || []) : nutritionData.foodItems;
        const finalTotals = data.pendingRecentMeal ? {
            calories: parseFloat(data.pendingRecentMeal.calories) || 0,
            protein_g: parseFloat(data.pendingRecentMeal.protein_g) || 0,
            carbs_g: parseFloat(data.pendingRecentMeal.carbs_g) || 0,
            fat_g: parseFloat(data.pendingRecentMeal.fat_g) || 0,
            fiber_g: parseFloat(data.pendingRecentMeal.fiber_g) || 0
        } : nutritionData.totals;
        const finalMicronutrients = data.pendingRecentMeal ? (data.pendingRecentMeal.micronutrients || {}) : nutritionData.micronutrients;

        const mealType = nativeEntry?.mealType || ((id.startsWith('water_') || mealCameraSource === 'water') ? 'water' : selectedMealType);
        const savedMeal = await saveMealLogWithType({
            photoUrl,
            meal_insight: data.pendingRecentMeal ? null : nutritionData.meal_insight,
            foodItems: finalFoodItems,
            totals: finalTotals,
            micronutrients: finalMicronutrients,
            confidence: data.pendingRecentMeal ? 'high' : nutritionData.confidence,
            notes: data.pendingRecentMeal ? (data.pendingRecentMeal.notes || getRecentMealName(data.pendingRecentMeal)) : nutritionData.notes,
            inputMethod: 'photo',
            mealType,
            nativeEntry,
            mealDescription: descriptionToUse
        });

        nativeMealSaved = !!(nativeEntry && savedMeal?.[0]?.id === id);

        if (!photoUrl && savedMeal && savedMeal[0]?.id && (compressedFile || originalFile)) {
            rememberMealCapturedPhotoFallback(savedMeal[0], compressedFile || originalFile);
        }

        // Award points
        if (photoUrl && savedMeal && savedMeal[0]?.id) {
            try {
                const photoTimestamp = originalFile.lastModified ? new Date(originalFile.lastModified).toISOString() : null;
                const photoHash = await window.db?.points?.generatePhotoHash(data.base64);
                if (typeof awardPointsForMeal === 'function') {
                    await awardPointsForMeal(savedMeal[0].id, photoTimestamp, nutritionData.confidence, photoHash, mealType);
                }
            } catch (pointsError) {
                console.error('Error awarding points (meal still saved):', pointsError);
            }
        }

        await recalculateDailyNutrition();
        await loadTodayNutrition();
        try { await loadMicronutrientInsights(); } catch(e){}
        try { if (typeof checkMealBadges === 'function') checkMealBadges(); } catch(e){}

        if (nativeEntry) return nativeMealSaved;

        // In quick mode, fire a local notification instead of showing the in-app popup
        if (data._quickMealMode) {
            _fireQuickMealNotification(nutritionData);
        } else {
            showMealAnalysisSuccess(nutritionData, photoUrl, savedMeal && savedMeal[0]);
        }

        // Final success cleanup
        removePendingMealFromQueue(id);

    } catch (error) {
        console.error('Error saving meal:', error);
        if (nativeEntry) return nativeMealSaved;
        removePendingMealFromQueue(id);
        showMealAnalysisError(error.message || 'Failed to save meal. Please try again.');
    }
}

// Convert file to base64
function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

// Compress image for meal analysis (reduces large phone photos to reasonable size)
// Max 1280px dimension, 70% JPEG quality - plenty for food recognition
function getMealPhotoFileNameAsJpeg(file) {
    const rawName = String(file && file.name ? file.name : '').trim();
    const baseName = rawName
        ? rawName.replace(/\.[A-Za-z0-9]{1,8}$/, '')
        : 'meal-photo';
    return (baseName || 'meal-photo') + '.jpg';
}

function isMealPhotoAlreadyWebSafe(file) {
    const type = String(file && file.type ? file.type : '').toLowerCase();
    const name = String(file && file.name ? file.name : '').toLowerCase();

    if (type.includes('heic') || type.includes('heif') || /\.(heic|heif)$/i.test(name)) {
        return false;
    }

    return type === 'image/jpeg' || type === 'image/jpg' || type === 'image/png' || type === 'image/webp';
}

async function compressMealImage(file) {
    return new Promise((resolve) => {
        // Skip small photos only when they are already browser-safe. iPhone
        // HEIC/HEIF can upload successfully but fail inside feed <img> cards.
        const fileSizeMB = file.size / (1024 * 1024);
        if (fileSizeMB < 1 && isMealPhotoAlreadyWebSafe(file)) {
            console.log(`Meal image already small (${fileSizeMB.toFixed(1)}MB), skipping compression`);
            resolve(file);
            return;
        }

        console.log(`Compressing meal image: ${fileSizeMB.toFixed(1)}MB`);

        const img = new Image();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');

        img.onload = () => {
            // Calculate new dimensions (max 1280px on longest side)
            const maxDim = 1280;
            let width = img.width;
            let height = img.height;

            if (width > maxDim || height > maxDim) {
                if (width > height) {
                    height = Math.round((height * maxDim) / width);
                    width = maxDim;
                } else {
                    width = Math.round((width * maxDim) / height);
                    height = maxDim;
                }
            }

            canvas.width = width;
            canvas.height = height;
            ctx.drawImage(img, 0, 0, width, height);

            // Convert to blob with reduced quality
            canvas.toBlob((blob) => {
                if (blob) {
                    const newSizeMB = blob.size / (1024 * 1024);
                    console.log(`Meal image compressed: ${fileSizeMB.toFixed(1)}MB → ${newSizeMB.toFixed(1)}MB`);
                    const compressedFile = new File([blob], getMealPhotoFileNameAsJpeg(file), {
                        type: 'image/jpeg',
                        lastModified: Date.now()
                    });
                    resolve(compressedFile);
                } else {
                    console.warn('Meal image compression failed, using original');
                    resolve(file);
                }
            }, 'image/jpeg', 0.7);
        };

        img.onerror = () => {
            console.warn('Failed to load image for compression, using original');
            resolve(file);
        };

        // Load the image
        const reader = new FileReader();
        reader.onload = (e) => { img.src = e.target.result; };
        reader.onerror = () => resolve(file);
        reader.readAsDataURL(file);
    });
}

// Upload meal photo to Backblaze B2
async function uploadMealPhoto(file) {
    let userId = window.currentUser?.id;

    if (!userId) {
        try {
            const { data } = await window.supabaseClient.auth.getSession();
            const sessionUser = data?.session?.user;
            if (sessionUser) {
                window.currentUser = sessionUser;
                userId = sessionUser.id;
            }
        } catch (e) {
            console.error('uploadMealPhoto: failed to recover user from session:', e);
        }
    }

    if (!userId) {
        throw new Error('User not authenticated');
    }

    // Create form data
    const formData = new FormData();
    formData.append('file', file);
    formData.append('userId', userId);

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
        ? setTimeout(() => controller.abort(), 45000)
        : null;

    let response;
    try {
        // Upload to B2 via edge function
        response = await fetch('/api/upload-meal-photo', {
            method: 'POST',
            body: formData,
            signal: controller ? controller.signal : undefined
        });
    } catch (error) {
        if (error && error.name === 'AbortError') {
            throw new Error('Photo upload timed out');
        }
        throw error;
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }

    if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to upload photo');
    }

    const data = await response.json();
    const photoUrl = normalizeMealSharePhotoUrl(data.url || data.publicUrl || data.photoUrl || data.secure_url);
    if (!photoUrl) {
        throw new Error('Photo upload did not return a usable URL');
    }
    return photoUrl;
}

// Helper function to get local date in YYYY-MM-DD format
// This ensures the date is based on user's local timezone, not UTC
// Get user's dietary preference from storage
function getUserDietaryPreference() {
    // Check localStorage first (fastest)
    const stored = localStorage.getItem('dietaryPreference');
    if (stored) return stored;
    // Fallback to sessionStorage userProfile
    try {
        const profile = JSON.parse(sessionStorage.getItem('userProfile') || '{}');
        if (profile.dietary_preference) {
            localStorage.setItem('dietaryPreference', profile.dietary_preference);
            return profile.dietary_preference;
        }
    } catch (e) {}
    return null; // Not set
}

function getLocalDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

// Save meal log to database
async function saveMealLog(mealData) {
    const userId = window.currentUser?.id;

    if (!userId) {
        throw new Error('User not authenticated');
    }

    const now = new Date();
    const mealDate = getLocalDateString(now);
    const mealTime = now.toTimeString().split(' ')[0];
    const photoUrlForSave = getMealPhotoUrlForSave(mealData);
    const inputMethodForSave = getMealInputMethodForSave(mealData, photoUrlForSave);

    const insertData = {
            user_id: userId,
            meal_date: mealDate,
            meal_time: mealTime,
            meal_type: mealData.mealType || selectedMealType,
            food_items: mealData.foodItems,
            calories: mealData.totals.calories,
            protein_g: mealData.totals.protein_g,
            carbs_g: mealData.totals.carbs_g,
            fat_g: mealData.totals.fat_g,
            fiber_g: mealData.totals.fiber_g,
            micronutrients: mealData.micronutrients,
            notes: mealData.notes,
            ai_confidence: mealData.confidence,
            input_method: inputMethodForSave,
            analysis_timestamp: new Date().toISOString()
    };

    // Always include photo fields — use 'text-input' sentinel when no photo
    // to satisfy any NOT NULL constraint and match existing UI checks
    insertData.photo_url = photoUrlForSave || 'text-input';
    insertData.storage_path = photoUrlForSave || 'text-input';

    const { data, error } = await window.supabaseClient
        .from('meal_logs')
        .insert(insertData)
        .select();

    if (error) {
        console.error('Error saving meal log:', error);
        throw error;
    }

    if (insertData.meal_type !== 'water' && typeof window.refreshWeeklyGoalsCard === 'function') {
        Promise.resolve(window.refreshWeeklyGoalsCard()).catch(function(refreshError) {
            console.warn('Meal saved, but weekly goals could not refresh:', refreshError);
        });
    }

    return data;
}

// Manually recalculate and update daily nutrition totals
async function recalculateDailyNutrition(targetDate) {
    try {
        if (!window.supabaseClient) { console.log('Supabase not initialized'); return; }
        const userId = window.currentUser?.id;

        if (!userId) {
            console.log('User not authenticated');
            return;
        }

        const today = normalizeMealDateForSave(targetDate) || getLocalDateString();

        console.log('Recalculating nutrition for user:', userId, 'date:', today);

        // Get all meals for today
        const { data: meals, error: mealsError } = await window.supabaseClient
            .from('meal_logs')
            .select('*')
            .eq('user_id', userId)
            .eq('meal_date', today)
            .neq('meal_type', 'water');

        if (mealsError) {
            console.error('Error fetching meals for recalculation:', mealsError);
            return;
        }

        console.log('Found meals:', meals?.length || 0, meals);

        // Calculate totals
        const totals = {
            total_calories: 0,
            total_protein_g: 0,
            total_carbs_g: 0,
            total_fat_g: 0,
            total_fiber_g: 0,
            meal_count: 0
        };

        if (meals && meals.length > 0) {
            meals.forEach(meal => {
                totals.total_calories += parseFloat(meal.calories) || 0;
                totals.total_protein_g += parseFloat(meal.protein_g) || 0;
                totals.total_carbs_g += parseFloat(meal.carbs_g) || 0;
                totals.total_fat_g += parseFloat(meal.fat_g) || 0;
                totals.total_fiber_g += parseFloat(meal.fiber_g) || 0;
            });
            totals.meal_count = meals.length;
        }

        console.log('Calculated totals:', totals);

        // Get existing goals or use defaults
        const { data: existingData } = await window.supabaseClient
            .from('daily_nutrition')
            .select('calorie_goal, protein_goal_g, carbs_goal_g, fat_goal_g')
            .eq('user_id', userId)
            .eq('nutrition_date', today)
            .maybeSingle();

        console.log('Existing goals:', existingData);

        // Prepare upsert data
        const upsertData = {
            user_id: userId,
            nutrition_date: today,
            total_calories: totals.total_calories,
            total_protein_g: totals.total_protein_g,
            total_carbs_g: totals.total_carbs_g,
            total_fat_g: totals.total_fat_g,
            total_fiber_g: totals.total_fiber_g,
            meal_count: totals.meal_count,
            // Preserve existing goals or use defaults
            calorie_goal: existingData?.calorie_goal || 2000,
            protein_goal_g: existingData?.protein_goal_g || 50,
            carbs_goal_g: existingData?.carbs_goal_g || 250,
            fat_goal_g: existingData?.fat_goal_g || 70
        };

        console.log('Upserting data:', upsertData);

        // Upsert into daily_nutrition
        const { data: upsertResult, error: upsertError } = await window.supabaseClient
            .from('daily_nutrition')
            .upsert(upsertData, { onConflict: 'user_id,nutrition_date' })
            .select();

        if (upsertError) {
            console.error('Error updating daily nutrition:', upsertError);
            if (typeof showToast === 'function') showToast('Could not update your daily totals. Please refresh.', 'error');
        } else {
            console.log('Daily nutrition updated successfully:', upsertResult);
            if (typeof window.refreshWeeklyGoalsCard === 'function') {
                window.refreshWeeklyGoalsCard();
            }
        }

    } catch (error) {
        console.error('Error in recalculateDailyNutrition:', error);
    }
}

// Check if it's a new day and reset if needed
function checkAndResetNewDay() {
    const today = getLocalDateString();
    const lastDate = localStorage.getItem('lastCalorieTrackerDate');

    if (lastDate !== today) {
        console.log('New day detected, resetting calorie tracker data');
        localStorage.setItem('lastCalorieTrackerDate', today);
        // Clear cached nutrition since it's a new day
        localStorage.removeItem('cachedNutritionData');
        return true;
    }
    return false;
}

// Save today's nutrition data to localStorage cache
function cacheNutritionData(nutritionData, mealsData) {
    try {
        const cachePayload = {
            date: getLocalDateString(),
            nutrition: nutritionData,
            meals: mealsData || [],
            ranges: _nutritionRangeSummaries,
            timestamp: Date.now()
        };
        localStorage.setItem('cachedNutritionData', JSON.stringify(cachePayload));
    } catch (e) {
        console.warn('Failed to cache nutrition data:', e);
    }
}

// Load cached nutrition data from localStorage (returns null if stale or missing)
function getCachedNutritionData() {
    try {
        const raw = localStorage.getItem('cachedNutritionData');
        if (!raw) return null;
        const cached = JSON.parse(raw);
        // If it's a past date, use the goals but reset totals for an instant empty state
        if (cached.date !== getLocalDateString()) {
            console.log('Rolling over yesterday cache goals for instant empty state');
            if (cached.nutrition) {
                cached.nutrition.total_calories = 0;
                cached.nutrition.total_protein_g = 0;
                cached.nutrition.total_carbs_g = 0;
                cached.nutrition.total_fat_g = 0;
                cached.nutrition.total_fiber_g = 0;
            }
            cached.meals = [];
            cached.ranges = null;
            _nutritionRangeSummaries = null;
            // Update cache to today with 0s
            cached.date = getLocalDateString();
            localStorage.setItem('cachedNutritionData', JSON.stringify(cached));
            return cached;
        }
        return cached;
    } catch (e) {
        localStorage.removeItem('cachedNutritionData');
        return null;
    }
}

// Render cached nutrition data instantly on page load (before network calls)
function renderCachedNutrition() {
    const cached = getCachedNutritionData();
    if (cached && cached.nutrition) {
        console.log('Rendering cached nutrition data for instant load');
        if (cached.ranges && cached.date === getLocalDateString()) {
            _nutritionRangeSummaries = cached.ranges;
        }
        updateNutritionUI(cached.nutrition, cached.meals);
        return true;
    }
    return false;
}

function normalizeNutritionSummaryRange(range) {
    return NUTRITION_SUMMARY_RANGES.includes(range) ? range : 'day';
}

function setNutritionSummaryRange(range) {
    activeNutritionSummaryRange = normalizeNutritionSummaryRange(range);
    try {
        localStorage.setItem('nutritionSummaryRange', activeNutritionSummaryRange);
    } catch (e) {}

    syncNutritionRangeControls();

    if (_lastNutritionDailyData) {
        updateNutritionUI(_lastNutritionDailyData, _lastNutritionMealsData || []);
    }

    const userId = window.currentUser?.id;
    if (userId && window.supabaseClient) {
        loadNutritionRangeSummaries(userId, _lastNutritionDailyData, _lastNutritionMealsData || [], true)
            .then(() => {
                if (_lastNutritionDailyData) {
                    updateNutritionUI(_lastNutritionDailyData, _lastNutritionMealsData || []);
                    cacheNutritionData(_lastNutritionDailyData, _lastNutritionMealsData || []);
                }
            })
            .catch(err => console.warn('Could not refresh nutrition summary range:', err));
    }
}

function syncNutritionRangeControls() {
    const active = normalizeNutritionSummaryRange(activeNutritionSummaryRange);
    document.querySelectorAll('[data-nutrition-range]').forEach(btn => {
        const isActive = btn.getAttribute('data-nutrition-range') === active;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
}

function parseLocalDateString(dateString) {
    if (!dateString) return new Date();
    const parts = String(dateString).split('-').map(part => parseInt(part, 10));
    if (parts.length !== 3 || parts.some(Number.isNaN)) return new Date(dateString);
    return new Date(parts[0], parts[1] - 1, parts[2]);
}

function daysBetweenInclusive(startDate, endDate) {
    const start = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    const end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
    const days = Math.round((end - start) / 86400000);
    return Math.max(1, days + 1);
}

function listDatesInRange(startDate, endDate) {
    const dates = [];
    const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    const end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
    while (cursor <= end) {
        dates.push(getLocalDateString(cursor));
        cursor.setDate(cursor.getDate() + 1);
    }
    return dates;
}

function formatNutritionDateRange(startDate, endDate, key) {
    if (key === 'day') return 'Today';
    const sameMonth = startDate.getMonth() === endDate.getMonth() && startDate.getFullYear() === endDate.getFullYear();
    if (key === 'month') {
        return startDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }
    const startText = startDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const endText = endDate.toLocaleDateString('en-US', sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' });
    return `${startText} - ${endText}`;
}

function getNutritionPeriodRanges(referenceDate = new Date()) {
    const today = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
    const mondayOffset = (today.getDay() + 6) % 7;
    const weekStart = new Date(today);
    weekStart.setDate(today.getDate() - mondayOffset);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);

    return {
        day: {
            key: 'day',
            shortLabel: 'Day',
            title: 'Today',
            trackerTitle: 'Daily Nutrition Tracker',
            start: today,
            end: today
        },
        week: {
            key: 'week',
            shortLabel: 'Week',
            title: 'This week',
            trackerTitle: 'Weekly Nutrition Tracker',
            start: weekStart,
            end: weekEnd
        },
        month: {
            key: 'month',
            shortLabel: 'Month',
            title: today.toLocaleDateString('en-US', { month: 'long' }),
            trackerTitle: 'Monthly Nutrition Tracker',
            start: monthStart,
            end: monthEnd
        }
    };
}

function getNutritionDailyGoals(dailyData) {
    const data = dailyData || {};
    return {
        calorieGoal: Math.max(1, parseFloat(data.calorie_goal) || 2000),
        proteinGoal: Math.max(1, parseFloat(data.protein_goal_g) || 50),
        carbsGoal: Math.max(1, parseFloat(data.carbs_goal_g) || 250),
        fatGoal: Math.max(1, parseFloat(data.fat_goal_g) || 70),
        fiberGoal: Math.max(1, parseFloat(localStorage.getItem('customFiberGoal')) || 25)
    };
}

function hasNutritionLogged(row) {
    if (!row) return false;
    return (parseFloat(row.total_calories) || 0) > 0
        || (parseFloat(row.total_protein_g) || 0) > 0
        || (parseFloat(row.total_carbs_g) || 0) > 0
        || (parseFloat(row.total_fat_g) || 0) > 0;
}

function rowGoal(row, field, fallback) {
    const value = parseFloat(row && row[field]);
    return value > 0 ? value : fallback;
}

function periodSubtitle(summary) {
    if (!summary || summary.key === 'day') return `${summary ? summary.mealCount : 0} meals`;
    const left = summary.daysRemaining;
    return left > 0 ? `${left} day${left === 1 ? '' : 's'} left` : 'Period ends today';
}

function periodCountLabel(summary) {
    if (!summary) return '0 meals';
    if (summary.key === 'day') {
        return `${summary.mealCount} meal${summary.mealCount === 1 ? '' : 's'}`;
    }
    return `${summary.daysLogged}/${summary.periodDays} days logged`;
}

function buildNutritionPeriodSummary(key, period, rows, dailyGoals, todayData, mealsData) {
    const todayStr = getLocalDateString();
    const rowByDate = {};
    (rows || []).forEach(row => {
        if (row && row.nutrition_date) rowByDate[row.nutrition_date] = row;
    });
    if (todayData && todayStr >= getLocalDateString(period.start) && todayStr <= getLocalDateString(period.end)) {
        rowByDate[todayStr] = Object.assign({}, rowByDate[todayStr] || {}, todayData);
    }

    const dates = listDatesInRange(period.start, period.end);
    let calories = 0;
    let protein = 0;
    let carbs = 0;
    let fat = 0;
    let fiber = 0;
    let calorieGoal = 0;
    let proteinGoal = 0;
    let carbsGoal = 0;
    let fatGoal = 0;
    let fiberGoal = 0;
    let daysLogged = 0;
    let mealCount = 0;

    dates.forEach(dateStr => {
        const row = rowByDate[dateStr] || {};
        calories += parseFloat(row.total_calories) || 0;
        protein += parseFloat(row.total_protein_g) || 0;
        carbs += parseFloat(row.total_carbs_g) || 0;
        fat += parseFloat(row.total_fat_g) || 0;
        fiber += parseFloat(row.total_fiber_g) || 0;
        calorieGoal += rowGoal(row, 'calorie_goal', dailyGoals.calorieGoal);
        proteinGoal += rowGoal(row, 'protein_goal_g', dailyGoals.proteinGoal);
        carbsGoal += rowGoal(row, 'carbs_goal_g', dailyGoals.carbsGoal);
        fatGoal += rowGoal(row, 'fat_goal_g', dailyGoals.fatGoal);
        fiberGoal += dailyGoals.fiberGoal;
        if (hasNutritionLogged(row)) daysLogged++;
        if (dateStr === todayStr && Array.isArray(mealsData)) {
            mealCount += mealsData.length;
        } else {
            mealCount += parseInt(row.meal_count, 10) || 0;
        }
    });

    const today = parseLocalDateString(todayStr);
    const elapsedDays = today < period.start ? 0 : Math.min(daysBetweenInclusive(period.start, today), dates.length);
    const daysRemaining = Math.max(0, dates.length - elapsedDays);

    const summary = {
        key,
        shortLabel: period.shortLabel,
        title: period.title,
        trackerTitle: period.trackerTitle,
        dateLabel: formatNutritionDateRange(period.start, period.end, key),
        calories: Math.round(calories),
        calorieGoal: Math.round(calorieGoal),
        protein: Math.round(protein),
        proteinGoal: Math.round(proteinGoal),
        carbs: Math.round(carbs),
        carbsGoal: Math.round(carbsGoal),
        fat: Math.round(fat),
        fatGoal: Math.round(fatGoal),
        fiber: Math.round(fiber),
        fiberGoal: Math.round(fiberGoal),
        mealCount,
        daysLogged,
        periodDays: dates.length,
        daysRemaining,
        updatedAt: Date.now()
    };
    summary.remainingCalories = Math.round(summary.calorieGoal - summary.calories);
    summary.subtitle = periodSubtitle(summary);
    summary.countLabel = periodCountLabel(summary);
    return summary;
}

function buildFallbackNutritionSummaries(dailyData, mealsData) {
    const periods = getNutritionPeriodRanges();
    const dailyGoals = getNutritionDailyGoals(dailyData);
    const daySummary = buildNutritionPeriodSummary('day', periods.day, [], dailyGoals, dailyData || {}, mealsData || []);
    const summaries = { day: daySummary };
    if (_nutritionRangeSummaries) {
        if (_nutritionRangeSummaries.week) summaries.week = _nutritionRangeSummaries.week;
        if (_nutritionRangeSummaries.month) summaries.month = _nutritionRangeSummaries.month;
    }
    return summaries;
}

function getActiveNutritionSummary(dailyData, mealsData) {
    const summaries = buildFallbackNutritionSummaries(dailyData, mealsData);
    return summaries[normalizeNutritionSummaryRange(activeNutritionSummaryRange)] || summaries.day;
}

function toNativeNutritionPeriod(summary) {
    if (!summary) return null;
    return {
        key: summary.key,
        shortLabel: summary.shortLabel,
        title: summary.title,
        dateLabel: summary.dateLabel,
        calories: summary.calories,
        calorieGoal: summary.calorieGoal,
        protein: summary.protein,
        proteinGoal: summary.proteinGoal,
        carbs: summary.carbs,
        carbsGoal: summary.carbsGoal,
        fat: summary.fat,
        fatGoal: summary.fatGoal,
        mealCount: summary.mealCount,
        daysLogged: summary.daysLogged,
        periodDays: summary.periodDays,
        daysRemaining: summary.daysRemaining,
        updatedAt: summary.updatedAt || Date.now()
    };
}

function getNativeNutritionRanges(dailyData, mealsData) {
    const summaries = buildFallbackNutritionSummaries(dailyData, mealsData);
    const nativeRanges = {};
    NUTRITION_SUMMARY_RANGES.forEach(key => {
        nativeRanges[key] = toNativeNutritionPeriod(summaries[key] || summaries.day);
    });
    return nativeRanges;
}

async function loadNutritionRangeSummaries(userId, dailyData, mealsData, force) {
    if (!userId || !window.supabaseClient) return _nutritionRangeSummaries;
    if (_nutritionRangeSummaryPromise && !force) return _nutritionRangeSummaryPromise;

    _nutritionRangeSummaryPromise = (async function() {
        const periods = getNutritionPeriodRanges();
        const starts = NUTRITION_SUMMARY_RANGES.map(key => periods[key].start);
        const ends = NUTRITION_SUMMARY_RANGES.map(key => periods[key].end);
        const startDate = new Date(Math.min.apply(null, starts.map(date => date.getTime())));
        const endDate = new Date(Math.max.apply(null, ends.map(date => date.getTime())));

        const { data, error } = await window.supabaseClient
            .from('daily_nutrition')
            .select('*')
            .eq('user_id', userId)
            .gte('nutrition_date', getLocalDateString(startDate))
            .lte('nutrition_date', getLocalDateString(endDate))
            .order('nutrition_date', { ascending: true });

        if (error) throw error;

        const goals = getNutritionDailyGoals(dailyData);
        const summaries = {};
        NUTRITION_SUMMARY_RANGES.forEach(key => {
            summaries[key] = buildNutritionPeriodSummary(key, periods[key], data || [], goals, dailyData || {}, mealsData || []);
        });
        _nutritionRangeSummaries = summaries;
        return summaries;
    })();

    try {
        return await _nutritionRangeSummaryPromise;
    } finally {
        _nutritionRangeSummaryPromise = null;
    }
}

// Load weekly metrics (last 7 days)
async function loadWeeklyMetrics(userId) {
    try {
        if (!userId) {
            console.log('User not authenticated');
            return;
        }

        const today = new Date();
        const sevenDaysAgo = new Date(today);
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6); // Last 7 days including today

        const startDate = getLocalDateString(sevenDaysAgo);
        const endDate = getLocalDateString(today);

        console.log('Loading weekly metrics from', startDate, 'to', endDate);

        // Fetch last 7 days of nutrition data
        const { data: weeklyData, error: weeklyError } = await window.supabaseClient
            .from('daily_nutrition')
            .select('*')
            .eq('user_id', userId)
            .gte('nutrition_date', startDate)
            .lte('nutrition_date', endDate)
            .order('nutrition_date', { ascending: true });

        if (weeklyError) {
            console.error('Error loading weekly metrics:', weeklyError);
            return;
        }

        console.log('Weekly data loaded:', weeklyData);

        // Calculate weekly totals and averages
        let totalCalories = 0;
        let totalProtein = 0;
        let totalCarbs = 0;
        let totalFat = 0;
        let daysWithData = 0;

        if (weeklyData && weeklyData.length > 0) {
            weeklyData.forEach(day => {
                if (day.total_calories > 0) {
                    totalCalories += day.total_calories || 0;
                    totalProtein += day.total_protein_g || 0;
                    totalCarbs += day.total_carbs_g || 0;
                    totalFat += day.total_fat_g || 0;
                    daysWithData++;
                }
            });
        }

        const weeklyMetrics = {
            totalCalories: Math.round(totalCalories),
            avgCalories: daysWithData > 0 ? Math.round(totalCalories / daysWithData) : 0,
            totalProtein: Math.round(totalProtein),
            totalCarbs: Math.round(totalCarbs),
            totalFat: Math.round(totalFat),
            daysWithData,
            dailyData: weeklyData || []
        };

        console.log('Weekly metrics calculated:', weeklyMetrics);

        // Update weekly metrics UI
        updateWeeklyMetricsUI(weeklyMetrics);

    } catch (error) {
        console.error('Error in loadWeeklyMetrics:', error);
    }
}

// Load today's nutrition data
async function loadTodayNutrition() {
    try {
        // Check if it's a new day
        checkAndResetNewDay();

        if (!window.supabaseClient) { console.log('Supabase not initialized'); return; }
        const userId = window.currentUser?.id;

        if (!userId) {
            console.log('User not authenticated');
            return;
        }

        const today = getLocalDateString();

        // Load daily nutrition summary. Using maybeSingle() so "no row for today"
        // returns data:null with no error (vs single()'s PGRST116), and to avoid
        // hard-failing on transient edge cases.
        const { data: dailyData, error: dailyError } = await window.supabaseClient
            .from('daily_nutrition')
            .select('*')
            .eq('user_id', userId)
            .eq('nutrition_date', today)
            .maybeSingle();

        if (dailyError && dailyError.code !== 'PGRST116') {
            console.error('Error loading daily nutrition:', dailyError);
            // Don't surface a scary toast if cached data is already on screen —
            // a transient refresh failure shouldn't look like a hard failure.
            const cached = typeof getCachedNutritionData === 'function' ? getCachedNutritionData() : null;
            if (!(cached && cached.nutrition) && typeof showToast === 'function') {
                showToast('Could not load your nutrition data. Please refresh.', 'error');
            }
        }

        // Check if we need to fetch personalized goals
        // This handles the case where daily_nutrition doesn't exist for today
        // or has default goals instead of personalized ones
        let nutritionDataWithGoals = dailyData;
        const hasPersonalizedGoals = dailyData && dailyData.calorie_goal && dailyData.calorie_goal !== 2000;

        if (!hasPersonalizedGoals) {
            console.log('No personalized goals in daily_nutrition, looking for goals to carry forward...');

            let goalSource = null;

            // First try: carry forward goals from the most recent daily_nutrition entry.
            // This preserves any manual goal changes the user made (e.g. via AI chat)
            // without requiring quiz_results to exist.
            const { data: recentDaily, error: recentError } = await window.supabaseClient
                .from('daily_nutrition')
                .select('calorie_goal, protein_goal_g, carbs_goal_g, fat_goal_g')
                .eq('user_id', userId)
                .neq('nutrition_date', today)
                .gt('calorie_goal', 0)
                .order('nutrition_date', { ascending: false })
                .limit(1)
                .single();

            if (!recentError && recentDaily && recentDaily.calorie_goal && recentDaily.calorie_goal !== 2000) {
                console.log('Carrying forward goals from most recent daily_nutrition:', recentDaily);
                goalSource = recentDaily;
            }

            // Fallback: fetch from quiz_results if no recent daily_nutrition with goals
            if (!goalSource) {
                const { data: quizData, error: quizError } = await window.supabaseClient
                    .from('quiz_results')
                    .select('calorie_goal, protein_goal_g, carbs_goal_g, fat_goal_g')
                    .eq('user_id', userId)
                    .order('taken_at', { ascending: false })
                    .limit(1)
                    .single();

                if (quizError && quizError.code !== 'PGRST116') {
                    console.error('Error loading quiz results:', quizError);
                }

                if (quizData && quizData.calorie_goal) {
                    console.log('Found personalized goals in quiz_results:', quizData);
                    goalSource = quizData;
                }
            }

            if (goalSource) {
                // Merge goals with daily data (or create new object)
                nutritionDataWithGoals = {
                    ...(dailyData || {}),
                    calorie_goal: goalSource.calorie_goal,
                    protein_goal_g: goalSource.protein_goal_g,
                    carbs_goal_g: goalSource.carbs_goal_g,
                    fat_goal_g: goalSource.fat_goal_g
                };

                // Save the goals to daily_nutrition for today so they persist
                try {
                    await window.supabaseClient
                        .from('daily_nutrition')
                        .upsert({
                            user_id: userId,
                            nutrition_date: today,
                            calorie_goal: goalSource.calorie_goal,
                            protein_goal_g: goalSource.protein_goal_g,
                            carbs_goal_g: goalSource.carbs_goal_g,
                            fat_goal_g: goalSource.fat_goal_g,
                            total_calories: dailyData?.total_calories || 0,
                            total_protein_g: dailyData?.total_protein_g || 0,
                            total_carbs_g: dailyData?.total_carbs_g || 0,
                            total_fat_g: dailyData?.total_fat_g || 0,
                            total_fiber_g: dailyData?.total_fiber_g || 0
                        }, {
                            onConflict: 'user_id,nutrition_date'
                        });
                    console.log('Saved personalized goals to daily_nutrition for today');
                } catch (saveError) {
                    console.error('Error saving goals to daily_nutrition:', saveError);
                }
            }
        }

        // Load individual meals
        const { data: mealsData, error: mealsError } = await window.supabaseClient
            .from('meal_logs')
            .select('*')
            .eq('user_id', userId)
            .eq('meal_date', today)
            .order('meal_time', { ascending: true });

        if (mealsError) {
            console.error('Error loading meals:', mealsError);
            const cached = typeof getCachedNutritionData === 'function' ? getCachedNutritionData() : null;
            if (!(cached && cached.nutrition) && typeof showToast === 'function') {
                showToast('Could not load your meals. Please refresh.', 'error');
            }
        }

        // Update UI with personalized goals first
        updateNutritionUI(nutritionDataWithGoals, mealsData);
        
        // Cache the loaded data for instant rendering next time
        cacheNutritionData(nutritionDataWithGoals, mealsData);
        refreshNativeRecentMealsCache(false);

        loadNutritionRangeSummaries(userId, nutritionDataWithGoals, mealsData || [], true)
            .then(() => {
                updateNutritionUI(nutritionDataWithGoals, mealsData || []);
                cacheNutritionData(nutritionDataWithGoals, mealsData || []);
            })
            .catch(err => console.warn('Could not load period nutrition summaries:', err));

        // Load weekly metrics in background
        loadWeeklyMetrics(userId);

        // Check if daily log bonus already claimed today
        checkDailyLogBonusStatus();

    } catch (error) {
        console.error('Error in loadTodayNutrition:', error);
        // Suppress the error toast if we already have cached data for today.
        // The user is already seeing valid data (rendered from cache on page load),
        // so surfacing a scary "Could not load" toast over visible data is misleading —
        // a transient refresh failure shouldn't look like a hard failure.
        const cached = typeof getCachedNutritionData === 'function' ? getCachedNutritionData() : null;
        const hasVisibleData = !!(cached && cached.nutrition);
        if (!hasVisibleData && typeof showToast === 'function') {
            showToast('Could not load nutrition data. Please refresh.', 'error');
        }
    }
}

// Update weekly metrics UI
function updateWeeklyMetricsUI(metrics) {
    // Update total weekly calories
    updateElement('weekly-total-calories', metrics.totalCalories);
    updateElement('weekly-avg-calories', metrics.avgCalories);
    updateElement('weekly-days-logged', metrics.daysWithData);

    // Update daily breakdown if elements exist
    const dailyBreakdownContainer = document.getElementById('weekly-daily-breakdown');
    if (dailyBreakdownContainer && metrics.dailyData.length > 0) {
        let html = '';
        metrics.dailyData.forEach(day => {
            const date = new Date(day.nutrition_date);
            const dayName = date.toLocaleDateString('en-US', { weekday: 'short' });
            const calories = Math.round(day.total_calories || 0);
            const percentage = day.calorie_goal > 0 ? Math.min((calories / day.calorie_goal) * 100, 100) : 0;

            html += `
                <div class="weekly-day-item">
                    <div class="weekly-day-header">
                        <span class="weekly-day-name">${dayName}</span>
                        <span class="weekly-day-calories">${calories} cal</span>
                    </div>
                    <div class="progress-bar-small">
                        <div class="progress-fill" style="width: ${percentage}%; background: var(--primary);"></div>
                    </div>
                </div>
            `;
        });
        dailyBreakdownContainer.innerHTML = html;
    }
}

// ============================================================
// ENHANCED NUTRITION TAB FEATURES
// ============================================================

// --- 1. Daily Nutrition Score (0-100) ---
function calculateNutritionScore(dailyData) {
    if (!dailyData || !dailyData.calorie_goal) return null;

    const calorieGoal = dailyData.calorie_goal || 2000;
    const proteinGoal = dailyData.protein_goal_g || 50;
    const carbsGoal = dailyData.carbs_goal_g || 250;
    const fatGoal = dailyData.fat_goal_g || 70;

    const calories = dailyData.total_calories || 0;
    const protein = dailyData.total_protein_g || 0;
    const carbs = dailyData.total_carbs_g || 0;
    const fat = dailyData.total_fat_g || 0;

    if (calories === 0) return null;

    // Score each macro: 100 if on target, decreases as you deviate
    function macroScore(actual, goal) {
        if (goal === 0) return 100;
        const ratio = actual / goal;
        // Perfect = 1.0, penalize for over or under
        const deviation = Math.abs(1 - ratio);
        return Math.max(0, Math.round(100 - (deviation * 120)));
    }

    const calScore = macroScore(calories, calorieGoal);
    const proScore = macroScore(protein, proteinGoal);
    const carbScore = macroScore(carbs, carbsGoal);
    const fatScore = macroScore(fat, fatGoal);

    // Weighted average: calories 40%, protein 25%, carbs 20%, fat 15%
    const total = Math.round(calScore * 0.4 + proScore * 0.25 + carbScore * 0.2 + fatScore * 0.15);

    return { total, calScore, proScore, carbScore, fatScore };
}

// --- Calorie Projection ("If every day were like today...") ---
async function updateCalorieProjection(dailyData) {
    const projectionEl = document.getElementById('popup-calorie-projection');
    if (!projectionEl) return;

    const todayCalories = dailyData?.total_calories || 0;
    if (todayCalories === 0) {
        projectionEl.style.display = 'none';
        return;
    }

    try {
        const session = await window.authHelpers?.getSession();
        if (!session?.user) { projectionEl.style.display = 'none'; return; }

        const userId = window.currentUser.id;

        // Get user's quiz data (weight, goal_weight, tdee)
        const quiz = await window.dbHelpers?.quizResults?.getLatest(userId);
        if (!quiz || !quiz.tdee) { projectionEl.style.display = 'none'; return; }

        const tdee = parseFloat(quiz.tdee);
        if (!tdee || tdee <= 0) { projectionEl.style.display = 'none'; return; }

        // Get current weight: prefer latest weigh-in, fallback to quiz weight
        let currentWeightKg = parseFloat(quiz.weight) || 70;
        try {
            const latestWeighIn = await window.dbHelpers?.weighIns?.getLatest(userId);
            if (latestWeighIn?.weight_kg) {
                currentWeightKg = parseFloat(latestWeighIn.weight_kg);
            }
        } catch (e) {
            // Use quiz weight as fallback
        }

        const goalWeightKg = parseFloat(quiz.goal_weight) || currentWeightKg;

        // Calculate projection: 1 kg of body fat ≈ 7,700 calories
        const dailySurplus = todayCalories - tdee;
        const CALORIES_PER_KG = 7700;
        const PROJECTION_DAYS = 35; // 5 weeks
        const projectedChangeKg = (dailySurplus * PROJECTION_DAYS) / CALORIES_PER_KG;
        const projectedWeightKg = currentWeightKg + projectedChangeKg;

        // Clamp to reasonable bounds (don't show negative weight or extreme projections)
        const clampedProjectedKg = Math.max(30, Math.min(300, projectedWeightKg));

        // Check unit preference
        const preferLbs = localStorage.getItem('weightUnitPreference') === 'lbs';
        const projectedDisplay = preferLbs
            ? (clampedProjectedKg * 2.20462).toFixed(1)
            : clampedProjectedKg.toFixed(1);
        const unitDisplay = preferLbs ? 'lbs' : 'kg';

        // Determine direction relative to goal
        const isLosingTowardGoal = goalWeightKg < currentWeightKg && projectedChangeKg < -0.1;
        const isGainingTowardGoal = goalWeightKg > currentWeightKg && projectedChangeKg > 0.1;
        const isMaintaining = Math.abs(projectedChangeKg) <= 0.1;

        // Set visual style based on direction
        projectionEl.className = 'calorie-projection-section';
        if (isLosingTowardGoal || isGainingTowardGoal) {
            projectionEl.classList.add('projection-losing'); // green = on track
        } else if (isMaintaining) {
            projectionEl.classList.add('projection-maintaining');
        } else {
            projectionEl.classList.add('projection-gaining'); // amber = moving away from goal
        }

        // Update text
        const textEl = document.getElementById('projection-text');
        const valueEl = document.getElementById('projection-weight-value');
        const unitEl = document.getElementById('projection-weight-unit');

        if (textEl) textEl.textContent = 'If every day were like today, you\'d weigh';
        if (valueEl) valueEl.textContent = projectedDisplay;
        if (unitEl) unitEl.textContent = unitDisplay;

        projectionEl.style.display = 'block';
    } catch (err) {
        console.error('Error calculating calorie projection:', err);
        projectionEl.style.display = 'none';
    }
}

function generateDailyNutritionInsights(dailyData, microTotals) {
    if (!dailyData || !dailyData.total_calories) return [];

    const cals      = dailyData.total_calories || 0;
    const calGoal   = dailyData.calorie_goal || 2000;
    const protein   = dailyData.total_protein_g || 0;
    const proGoal   = dailyData.protein_goal_g || 50;
    const fiber     = dailyData.total_fiber_g || 0;
    const fat       = dailyData.total_fat_g || 0;
    const carbs     = dailyData.total_carbs_g || 0;
    const calPct    = cals / calGoal;
    const insights  = [];

    // --- Calorie insight ---
    if (calPct < 0.6) {
        insights.push({ icon: '⚡', text: `You're at ${Math.round(calPct * 100)}% of your calorie goal. Eating too little can slow your metabolism and make it harder to train — try a nutrient-dense snack like nuts, nut butter, or hummus with veggies.` });
    } else if (calPct > 1.2) {
        insights.push({ icon: '📊', text: `You're ${Math.round((calPct - 1) * 100)}% over your calorie goal today. One day over won't derail your progress, but check in on portion sizes for dinner or evening snacks.` });
    }

    // --- Protein insight ---
    const proPct = protein / proGoal;
    if (proPct < 0.6) {
        insights.push({ icon: '💪', text: `Protein is at ${Math.round(protein)}g — ${Math.round(proGoal - protein)}g short of your goal. Protein supports muscle repair and keeps you full. Great plant sources include lentils, tofu, tempeh, edamame, and chickpeas.` });
    } else if (proPct >= 1.0) {
        insights.push({ icon: '💪', text: `Solid protein intake at ${Math.round(protein)}g! Getting enough protein on a plant-based diet supports muscle maintenance and satiety throughout the day.` });
    }

    // --- Fibre insight ---
    if (fiber >= 28) {
        insights.push({ icon: '🌱', text: `Excellent fibre at ${Math.round(fiber)}g! A high-fibre diet feeds your gut microbiome, reduces cholesterol absorption, and is linked to lower risk of type 2 diabetes and heart disease.` });
    } else if (fiber > 0 && fiber < 15) {
        insights.push({ icon: '🌱', text: `Fibre is low at ${Math.round(fiber)}g today (aim for 25–35g). Fibre feeds beneficial gut bacteria and stabilises blood sugar. Swap refined grains for wholegrains and add more legumes or vegetables.` });
    }

    // --- Fat quality insight ---
    const fatCalPct = (fat * 9) / (cals || 1);
    if (fatCalPct > 0.40) {
        insights.push({ icon: '🥑', text: `Fat makes up ${Math.round(fatCalPct * 100)}% of today's calories. Focus on unsaturated sources like avocado, olive oil, nuts, and seeds, which support heart health and hormone production.` });
    }

    // --- Micronutrient insights ---
    if (microTotals) {
        const microAdvice = {
            b12:       { label: 'B12',       tip: 'B12 is essential for nerve function and only found in animal products or fortified foods — a daily supplement is highly recommended on a plant-based diet.' },
            vitamin_d: { label: 'Vitamin D',  tip: 'Vitamin D is made by your skin in sunlight and found in few foods. A supplement is often needed, especially outside summer.' },
            iron:      { label: 'Iron',       tip: 'Plant-based iron (non-heme) is absorbed better when paired with vitamin C — combine iron-rich foods like lentils or spinach with citrus, tomatoes, or peppers.' },
            calcium:   { label: 'Calcium',    tip: 'Calcium supports bone density. Great plant sources include fortified plant milks, tofu set with calcium, kale, and almonds.' },
            omega3:    { label: 'Omega-3',    tip: 'Omega-3 fats support brain and heart health. Flaxseeds, chia seeds, hemp seeds, and walnuts are excellent plant sources.' },
            iodine:    { label: 'Iodine',     tip: 'Iodine is crucial for thyroid function. Use iodised salt or eat small amounts of seaweed (nori), as most plant foods are low in iodine.' },
        };
        const rdaThresholds = { b12: 1.5, vitamin_d: 8, iron: 10, calcium: 500, omega3: 0.8, iodine: 75 };

        const lowKeys = Object.keys(rdaThresholds).filter(k => (microTotals[k] || 0) < rdaThresholds[k]);
        if (lowKeys.length > 0) {
            const key = lowKeys[0];
            const { label, tip } = microAdvice[key];
            insights.push({ icon: '🔬', text: `${label} looks low today. ${tip}` });
        }

        // Shout-out a standout nutrient
        const stars = [
            { key: 'vitamin_c', threshold: 70,   icon: '🍊', label: 'Vitamin C',  fact: 'boosts iron absorption and supports immune function' },
            { key: 'folate',    threshold: 300,  icon: '🥬', label: 'Folate',     fact: 'is crucial for DNA synthesis and is especially important during pregnancy' },
            { key: 'potassium', threshold: 2000, icon: '🍌', label: 'Potassium',  fact: 'helps regulate blood pressure and supports heart and muscle function' },
            { key: 'magnesium', threshold: 300,  icon: '🌰', label: 'Magnesium',  fact: 'supports muscle recovery, sleep quality, and energy metabolism' },
        ];
        const star = stars.find(s => (microTotals[s.key] || 0) >= s.threshold);
        if (star) {
            insights.push({ icon: star.icon, text: `Great ${star.label} intake today — it ${star.fact}!` });
        }
    }

    return insights.slice(0, 3);
}

function renderDailyInsightPopup(dailyData) {
    const el = document.getElementById('popup-daily-insight');
    if (!el) return;
    const microTotals = window._latestMicroTotals || null;
    const insights = generateDailyNutritionInsights(dailyData, microTotals);
    if (!insights.length) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    el.innerHTML = `<div class="daily-insight-list">${
        insights.map(i => `<div class="daily-insight-item"><span class="daily-insight-item-icon">${i.icon}</span><span>${i.text}</span></div>`).join('')
    }</div>`;
}

function updateNutritionScoreUI(dailyData) {
    const scoreData = calculateNutritionScore(dailyData);
    const valueEl = document.getElementById('nutrition-score-value');
    const gradeEl = document.getElementById('nutrition-score-grade');
    const circleEl = document.getElementById('nutrition-score-circle');

    if (!scoreData || !valueEl) return;

    valueEl.textContent = scoreData.total;

    // Update grade text
    let grade = 'Keep going!';
    if (scoreData.total >= 90) grade = 'Excellent!';
    else if (scoreData.total >= 75) grade = 'Great job!';
    else if (scoreData.total >= 60) grade = 'Good progress';
    else if (scoreData.total >= 40) grade = 'Getting there';
    if (gradeEl) gradeEl.textContent = grade;

    // Update ring
    if (circleEl) {
        const circumference = 2 * Math.PI * 42;
        const offset = circumference * (1 - scoreData.total / 100);
        circleEl.style.strokeDashoffset = offset;

        // Color based on score
        if (scoreData.total >= 75) circleEl.style.stroke = 'var(--primary)';
        else if (scoreData.total >= 50) circleEl.style.stroke = '#f59e0b';
        else circleEl.style.stroke = '#ef4444';
    }

    // Update breakdown
    const breakdownEl = document.getElementById('score-breakdown');
    if (breakdownEl) {
        breakdownEl.innerHTML = `
            <div class="score-breakdown-item"><span class="score-dot" style="background: var(--primary);"></span> Cal ${scoreData.calScore}%</div>
            <div class="score-breakdown-item"><span class="score-dot" style="background: #3b82f6;"></span> Pro ${scoreData.proScore}%</div>
            <div class="score-breakdown-item"><span class="score-dot" style="background: #f59e0b;"></span> Carb ${scoreData.carbScore}%</div>
            <div class="score-breakdown-item"><span class="score-dot" style="background: #ef4444;"></span> Fat ${scoreData.fatScore}%</div>
        `;
    }

    // Also update popup score elements
    const popupValueEl = document.getElementById('popup-score-value');
    const popupGradeEl = document.getElementById('popup-score-grade');
    const popupCircleEl = document.getElementById('popup-score-circle');
    const popupBreakdownEl = document.getElementById('popup-score-breakdown');

    if (popupValueEl) popupValueEl.textContent = scoreData.total;
    if (popupGradeEl) popupGradeEl.textContent = grade;
    if (popupCircleEl) {
        const circumference = 2 * Math.PI * 42;
        const offset = circumference * (1 - scoreData.total / 100);
        popupCircleEl.style.strokeDashoffset = offset;
        if (scoreData.total >= 75) popupCircleEl.style.stroke = 'var(--primary)';
        else if (scoreData.total >= 50) popupCircleEl.style.stroke = '#f59e0b';
        else popupCircleEl.style.stroke = '#ef4444';
    }
    if (popupBreakdownEl) {
        popupBreakdownEl.innerHTML = `
            <div class="score-breakdown-item"><span class="score-dot" style="background: var(--primary);"></span> Cal ${scoreData.calScore}%</div>
            <div class="score-breakdown-item"><span class="score-dot" style="background: #3b82f6;"></span> Pro ${scoreData.proScore}%</div>
            <div class="score-breakdown-item"><span class="score-dot" style="background: #f59e0b;"></span> Carb ${scoreData.carbScore}%</div>
            <div class="score-breakdown-item"><span class="score-dot" style="background: #ef4444;"></span> Fat ${scoreData.fatScore}%</div>
        `;
    }

    // Update calorie projection in popup
    updateCalorieProjection(dailyData);

    // Update daily nutrition insights in popup
    renderDailyInsightPopup(dailyData);
}

// --- Daily Score Popup ---
function openDailyScorePopup() {
    // Don't open popup if already claimed/completed for the day
    const mainBtn = document.getElementById('daily-log-btn');
    if (mainBtn && mainBtn.disabled) return;

    // Reset the finish-day button state in case it was stuck from a previous attempt
    const finishBtn = document.getElementById('popup-finish-day-btn');
    if (finishBtn) {
        finishBtn.disabled = false;
        finishBtn.style.opacity = '1';
        finishBtn.style.display = 'none';
        finishBtn.innerHTML = '<span>Log Your Meals for the Day Anyway</span>';
    }
    const finishHint = document.getElementById('popup-finish-hint');
    if (finishHint) finishHint.style.display = 'none';

    const overlay = document.getElementById('score-popup-overlay');
    if (overlay) {
        overlay.style.display = 'flex';
        document.body.style.overflow = 'hidden';
    }

    // If in an active Calories challenge, check that all meals have verified photos
    // and update the claim button state accordingly (non-blocking async)
    checkCaloriesChallengePhotoState();
}

async function checkCaloriesChallengePhotoState() {
    try {
        if (!window.currentUser || !window.supabaseClient) return;
        const inChallenge = typeof checkInActiveChallengeType === 'function'
            ? await checkInActiveChallengeType('calories')
            : false;
        if (!inChallenge) return;

        const today = typeof getLocalDateString === 'function' ? getLocalDateString() : new Date().toISOString().split('T')[0];
        const { data: meals } = await window.supabaseClient
            .from('meal_logs')
            .select('id, photo_url, ai_confidence')
            .eq('user_id', window.currentUser.id)
            .eq('meal_date', today)
            .neq('meal_type', 'water');

        const unverified = (meals || []).filter(m =>
            !m.photo_url || m.photo_url === 'text-input' || m.ai_confidence === 'low'
        );

        const claimBtn = document.getElementById('popup-claim-btn');
        const hint = document.getElementById('popup-claim-hint');
        if (!claimBtn) return;

        if (unverified.length > 0) {
            claimBtn.disabled = true;
            claimBtn.style.opacity = '0.5';
            claimBtn.style.cursor = 'not-allowed';
            if (hint) hint.textContent = `📷 ${unverified.length} meal${unverified.length > 1 ? 's need' : ' needs'} a verified photo — required for the Calories challenge.`;
        } else if (meals && meals.length > 0) {
            // All meals have verified photos — show positive note
            if (hint && hint.textContent.startsWith('📷')) {
                hint.textContent = 'All meals verified with photos ✓ — eligible for the Calories challenge.';
            }
        }
    } catch (e) {
        // Non-fatal: don't block the popup
    }
}

function closeDailyScorePopup(event) {
    if (event && event.target !== event.currentTarget) return;
    const overlay = document.getElementById('score-popup-overlay');
    if (overlay) {
        overlay.style.display = 'none';
        document.body.style.overflow = '';
    }
}

// --- 2. Streak Tracker ---
async function loadStreakData() {
    // Immediately show cached streak so UI doesn't flash 0 while loading
    const cachedStreak = localStorage.getItem('cachedNutritionStreak');
    if (cachedStreak) {
        const cached = parseInt(cachedStreak) || 0;
        const countEl = document.getElementById('streak-count');
        if (countEl) countEl.textContent = cached;
        const inlineCountEl = document.getElementById('streak-inline-count');
        if (inlineCountEl) inlineCountEl.textContent = cached;
    }

    try {
        const session = await window.authHelpers?.getSession();
        if (!session?.user) return;

        const userId = window.currentUser.id;
        const today = new Date();
        const thirtyDaysAgo = new Date(today);
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        // Check point_transactions for daily_log claims to determine streak
        const { data: claims, error } = await window.supabaseClient
            .from('point_transactions')
            .select('created_at')
            .eq('user_id', userId)
            .eq('transaction_type', 'earn_daily_log')
            .gte('created_at', getLocalDateString(thirtyDaysAgo))
            .order('created_at', { ascending: false });

        if (error) {
            console.error('Error loading streak:', error);
            // Fallback: use daily_nutrition table
            await loadStreakFromNutrition(userId);
            return;
        }

        // Calculate streak from daily log claims
        const claimedDates = new Set();
        (claims || []).forEach(c => {
            const d = c.created_at.split('T')[0];
            claimedDates.add(d);
        });

        // Also check daily_nutrition for days with data (broader definition of streak)
        const { data: nutritionDays } = await window.supabaseClient
            .from('daily_nutrition')
            .select('nutrition_date, total_calories')
            .eq('user_id', userId)
            .gte('nutrition_date', getLocalDateString(thirtyDaysAgo))
            .order('nutrition_date', { ascending: false });

        const loggedDates = new Set();
        (nutritionDays || []).forEach(d => {
            if (d.total_calories > 0) loggedDates.add(d.nutrition_date);
        });

        // Calculate streak (consecutive days with logged nutrition)
        // If today has no data yet, start from yesterday so the streak doesn't
        // appear as 0 at the beginning of each day before any meals are logged
        let streak = 0;
        const checkDate = new Date(today);
        const todayStr = getLocalDateString(today);
        if (!loggedDates.has(todayStr) && !claimedDates.has(todayStr)) {
            checkDate.setDate(checkDate.getDate() - 1);
        }
        for (let i = 0; i < 100; i++) {
            const ds = getLocalDateString(checkDate);
            if (loggedDates.has(ds) || claimedDates.has(ds)) {
                streak++;
                checkDate.setDate(checkDate.getDate() - 1);
            } else {
                break;
            }
        }

        // Cache streak in localStorage for instant display on next load
        localStorage.setItem('cachedNutritionStreak', String(streak));

        renderStreakUI(streak, loggedDates);
    } catch (err) {
        console.error('Error in loadStreakData:', err);
    }
}

async function loadStreakFromNutrition(userId) {
    const today = new Date();
    const thirtyDaysAgo = new Date(today);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const { data: nutritionDays } = await window.supabaseClient
        .from('daily_nutrition')
        .select('nutrition_date, total_calories')
        .eq('user_id', userId)
        .gte('nutrition_date', getLocalDateString(thirtyDaysAgo))
        .order('nutrition_date', { ascending: false });

    const loggedDates = new Set();
    (nutritionDays || []).forEach(d => {
        if (d.total_calories > 0) loggedDates.add(d.nutrition_date);
    });

    // If today has no data yet, start from yesterday so streak doesn't reset to 0
    let streak = 0;
    const checkDate = new Date(today);
    const todayStr = getLocalDateString(today);
    if (!loggedDates.has(todayStr)) {
        checkDate.setDate(checkDate.getDate() - 1);
    }
    for (let i = 0; i < 100; i++) {
        if (loggedDates.has(getLocalDateString(checkDate))) {
            streak++;
            checkDate.setDate(checkDate.getDate() - 1);
        } else {
            break;
        }
    }

    // Cache streak in localStorage for instant display on next load
    localStorage.setItem('cachedNutritionStreak', String(streak));

    renderStreakUI(streak, loggedDates);
}

function renderStreakUI(streak, loggedDates) {
    const countEl = document.getElementById('streak-count');
    if (countEl) countEl.textContent = streak;

    // Update inline streak badge in Daily Nutrition Tracker header
    const inlineCountEl = document.getElementById('streak-inline-count');
    if (inlineCountEl) inlineCountEl.textContent = streak;

    // Streak bonuses from config
    const bonuses = [
        { days: 7, points: 5 },
        { days: 14, points: 10 },
        { days: 30, points: 25 },
        { days: 60, points: 50 },
        { days: 100, points: 100 }
    ];

    // Find next bonus
    const nextBonus = bonuses.find(b => b.days > streak) || bonuses[bonuses.length - 1];
    const nextBonusEl = document.getElementById('streak-next-bonus');
    if (nextBonusEl) {
        if (streak >= 100) {
            nextBonusEl.textContent = '+100 pts earned!';
        } else {
            nextBonusEl.textContent = `+${nextBonus.points} pts at ${nextBonus.days}d`;
        }
    }

    const targetLabel = document.getElementById('streak-target-label');
    if (targetLabel) {
        if (streak >= 100) {
            targetLabel.textContent = 'Max streak bonus reached!';
        } else {
            targetLabel.textContent = `Next: ${nextBonus.days}-day (${nextBonus.points} pts)`;
        }
    }

    // Progress bar toward next bonus
    const progressEl = document.getElementById('streak-progress-fill');
    if (progressEl && nextBonus) {
        const prevBonus = bonuses.filter(b => b.days <= streak).pop();
        const start = prevBonus ? prevBonus.days : 0;
        const pct = Math.min(100, ((streak - start) / (nextBonus.days - start)) * 100);
        progressEl.style.width = pct + '%';
    }

    // Render 7-day dots
    const gridEl = document.getElementById('streak-days-grid');
    if (gridEl) {
        const today = new Date();
        let html = '';
        for (let i = 6; i >= 0; i--) {
            const d = new Date(today);
            d.setDate(d.getDate() - i);
            const ds = getLocalDateString(d);
            const dayName = d.toLocaleDateString('en-US', { weekday: 'narrow' });
            const isFilled = loggedDates && loggedDates.has(ds);
            const isToday = i === 0;
            html += `<div class="streak-day-dot${isFilled ? ' filled' : ''}${isToday ? ' today' : ''}">${dayName}</div>`;
        }
        gridEl.innerHTML = html;
    }
}

// --- 3. Multi-Week History ---
async function loadMultiWeekData(numWeeks = 4) {
    try {
        const session = await window.authHelpers?.getSession();
        if (!session?.user) return;

        // Update nav buttons
        document.querySelectorAll('#multi-week-nav button').forEach(btn => {
            btn.classList.remove('active');
            if (btn.textContent.includes(numWeeks)) btn.classList.add('active');
        });

        const userId = window.currentUser.id;
        const today = new Date();
        const startDate = new Date(today);
        startDate.setDate(startDate.getDate() - (numWeeks * 7));
        const startDateStr = getLocalDateString(startDate);

        // Fetch nutrition and weigh-ins in parallel
        const [nutritionResult, weighInResult] = await Promise.allSettled([
            window.supabaseClient
                .from('daily_nutrition')
                .select('*')
                .eq('user_id', userId)
                .gte('nutrition_date', startDateStr)
                .order('nutrition_date', { ascending: true }),
            window.supabaseClient
                .from('daily_weigh_ins')
                .select('*')
                .eq('user_id', userId)
                .gte('weigh_in_date', startDateStr)
                .order('weigh_in_date', { ascending: true })
        ]);

        const nutritionData = nutritionResult.status === 'fulfilled' ? (nutritionResult.value.data || []) : [];
        const weighInData = weighInResult.status === 'fulfilled' ? (weighInResult.value.data || []) : [];

        // Group into weeks
        const weeks = [];
        for (let i = 0; i < numWeeks; i++) {
            const weekStart = new Date(startDate);
            weekStart.setDate(weekStart.getDate() + (i * 7));
            const weekEnd = new Date(weekStart);
            weekEnd.setDate(weekEnd.getDate() + 7);

            // Filter data for this week
            const weekNutrition = nutritionData.filter(d => {
                const date = new Date(d.nutrition_date + 'T12:00:00');
                return date >= weekStart && date < weekEnd;
            });

            const weekWeights = weighInData.filter(d => {
                const date = new Date(d.weigh_in_date + 'T12:00:00');
                return date >= weekStart && date < weekEnd;
            });

            // Calculate weekly aggregates
            const daysLogged = weekNutrition.length;
            const totalCal = weekNutrition.reduce((sum, d) => sum + (d.total_calories || 0), 0);
            const totalPro = weekNutrition.reduce((sum, d) => sum + (d.total_protein_g || 0), 0);
            const totalCarb = weekNutrition.reduce((sum, d) => sum + (d.total_carbs_g || 0), 0);
            const totalFat = weekNutrition.reduce((sum, d) => sum + (d.total_fat_g || 0), 0);

            const avgCal = daysLogged > 0 ? totalCal / daysLogged : 0;
            const avgPro = daysLogged > 0 ? totalPro / daysLogged : 0;
            const avgCarb = daysLogged > 0 ? totalCarb / daysLogged : 0;
            const avgFat = daysLogged > 0 ? totalFat / daysLogged : 0;

            // Calculate average weight for the week
            const avgWeight = weekWeights.length > 0
                ? weekWeights.reduce((sum, w) => sum + (parseFloat(w.weight_kg) || 0), 0) / weekWeights.length
                : 0;

            weeks.push({
                start: getLocalDateString(weekStart),
                totalCal: Math.round(totalCal),
                avgCal: Math.round(avgCal),
                avgPro: Math.round(avgPro),
                avgCarb: Math.round(avgCarb),
                avgFat: Math.round(avgFat),
                avgWeight: avgWeight > 0 ? parseFloat(avgWeight.toFixed(1)) : 0,
                daysLogged: daysLogged
            });
        }

        renderMultiWeekUI(weeks);
    } catch (err) {
        console.error('Error in loadMultiWeekData:', err);
    }
}

function renderMultiWeekUI(weeks) {
    const container = document.getElementById('multi-week-sparklines');
    const compareGrid = document.getElementById('week-compare-grid');
    if (!container) return;

    if (!weeks || weeks.length === 0 || weeks.every(w => w.avgCal === 0)) {
        container.innerHTML = '<p style="text-align: center; color: var(--text-muted); padding: 20px 0; font-size: 0.85rem;">Log meals for at least 2 weeks to see trends</p>';
        if (compareGrid) compareGrid.innerHTML = '';
        return;
    }

    const preferLbs = localStorage.getItem('weightUnitPreference') === 'lbs';
    const weightSuffix = preferLbs ? ' lbs' : ' kg';

    // Prepare data for rendering
    weeks.forEach(w => {
        if (w.avgWeight > 0) {
            w.avgWeightDisplay = preferLbs ? parseFloat((w.avgWeight * 2.20462).toFixed(1)) : w.avgWeight;
        } else {
            w.avgWeightDisplay = 0;
        }
    });

    // Build sparklines for calories, protein, carbs, fat + NEW Total Intake and Weight
    const metrics = [
        { key: 'totalCal', label: 'Total Intake', color: '#8b5cf6', suffix: ' kcal' },
        { key: 'avgWeightDisplay', label: 'Weight', color: '#7BA883', suffix: weightSuffix },
        { key: 'avgCal', label: 'Avg Calories', color: 'var(--primary)', suffix: ' kcal' },
        { key: 'avgPro', label: 'Protein', color: '#3b82f6', suffix: ' g' },
        { key: 'avgCarb', label: 'Carbs', color: '#f59e0b', suffix: ' g' },
        { key: 'avgFat', label: 'Fat', color: '#ef4444', suffix: ' g' }
    ];

    let html = '';
    metrics.forEach(metric => {
        const values = weeks.map(w => w[metric.key]);
        const max = Math.max(...values, 1);
        const min = Math.min(...values.filter(v => v > 0));
        const current = values[values.length - 1];
        const previous = values.length >= 2 ? values[values.length - 2] : current;

        // Trend
        let trendClass = 'neutral';
        let trendText = '--';
        if (previous > 0 && current > 0) {
            const pctChange = Math.round(((current - previous) / previous) * 100);
            if (pctChange > 2) { trendClass = 'up'; trendText = '+' + pctChange + '%'; }
            else if (pctChange < -2) { trendClass = 'down'; trendText = pctChange + '%'; }
            else { trendText = '~0%'; }
        }

        // Build SVG sparkline
        const svgWidth = 120;
        const svgHeight = 30;
        const padding = 4;
        const points = values.map((v, i) => {
            const x = padding + (i / (values.length - 1 || 1)) * (svgWidth - padding * 2);
            const y = max > min ? svgHeight - padding - ((v - min) / (max - min)) * (svgHeight - padding * 2) : svgHeight / 2;
            return `${x},${y}`;
        }).join(' ');

        html += `
            <div class="sparkline-row">
                <div class="sparkline-label">${metric.label}</div>
                <svg class="sparkline-svg" viewBox="0 0 ${svgWidth} ${svgHeight}">
                    <polyline points="${points}" fill="none" stroke="${metric.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                    ${values.map((v, i) => {
                        const x = padding + (i / (values.length - 1 || 1)) * (svgWidth - padding * 2);
                        const y = max > min ? svgHeight - padding - ((v - min) / (max - min)) * (svgHeight - padding * 2) : svgHeight / 2;
                        return `<circle cx="${x}" cy="${y}" r="3" fill="${metric.color}" opacity="${i === values.length - 1 ? 1 : 0.4}"/>`;
                    }).join('')}
                </svg>
                <div class="sparkline-value">${current.toLocaleString()}${metric.suffix}</div>
                <div class="sparkline-trend ${trendClass}">${trendText}</div>
            </div>
        `;
    });

    container.innerHTML = html;

    // Comparison stats: this week vs last week
    if (compareGrid && weeks.length >= 2) {
        const thisWeek = weeks[weeks.length - 1];
        const lastWeek = weeks[weeks.length - 2];

        compareGrid.innerHTML = `
            <div class="week-compare-stat">
                <div class="stat-value">${thisWeek.avgCal}</div>
                <div class="stat-label">Avg Cal/Day (This Week)</div>
            </div>
            <div class="week-compare-stat">
                <div class="stat-value">${lastWeek.avgCal}</div>
                <div class="stat-label">Avg Cal/Day (Last Week)</div>
            </div>
            <div class="week-compare-stat">
                <div class="stat-value">${thisWeek.daysLogged}/7</div>
                <div class="stat-label">Days Logged (This Week)</div>
            </div>
            <div class="week-compare-stat">
                <div class="stat-value">${lastWeek.daysLogged}/7</div>
                <div class="stat-label">Days Logged (Last Week)</div>
            </div>
        `;
    }
}

// --- 4. Micronutrient Insights ---
const MICRONUTRIENT_KEY_MAP = {
    iron: ['iron_mg', 'iron'],
    vitamin_c: ['vitamin_c_mg', 'vitamin_c'],
    calcium: ['calcium_mg', 'calcium'],
    b12: ['b12_mcg', 'b12'],
    omega3: ['omega3_g', 'omega3'],
    zinc: ['zinc_mg', 'zinc'],
    vitamin_d: ['vitamin_d_mcg', 'vitamin_d'],
    iodine: ['iodine_mcg', 'iodine'],
    selenium: ['selenium_mcg', 'selenium'],
    folate: ['folate_mcg', 'folate'],
    potassium: ['potassium_mg', 'potassium'],
    magnesium: ['magnesium_mg', 'magnesium'],
    vitamin_a: ['vitamin_a_mcg', 'vitamin_a'],
    vitamin_e: ['vitamin_e_mg', 'vitamin_e'],
    vitamin_k: ['vitamin_k_mcg', 'vitamin_k']
};

const MICRONUTRIENT_SOURCE_GUIDES = {
    iron: {
        sourcePatterns: [
            ['lentil', 'dahl', 'dal'], ['tofu', 'tempeh'], ['chickpea', 'hummus'],
            ['bean', 'edamame'], ['spinach', 'kale'], ['quinoa', 'oat'],
            ['pumpkin seed', 'sesame', 'tahini', 'hemp'], ['fortified cereal', 'weet']
        ],
        recommendations: ['lentils or dal', 'tofu or tempeh', 'beans or chickpeas', 'pumpkin seeds or tahini', 'oats or fortified cereal'],
        tip: 'Pair plant iron with vitamin C foods like citrus, capsicum, berries, kiwi, or tomato.'
    },
    vitamin_c: {
        sourcePatterns: [['orange', 'citrus'], ['kiwi'], ['strawberr'], ['capsicum', 'pepper'], ['broccoli'], ['tomato']],
        recommendations: ['kiwi', 'orange or mandarin', 'capsicum', 'strawberries', 'broccoli'],
        tip: 'Vitamin C also helps absorb non-heme iron from plant foods.'
    },
    calcium: {
        sourcePatterns: [['calcium-set tofu', 'tofu'], ['fortified soy', 'fortified almond', 'plant milk'], ['tahini', 'sesame'], ['chia'], ['kale', 'bok choy'], ['almond']],
        recommendations: ['calcium-set tofu', 'fortified soy milk', 'tahini or sesame', 'chia pudding', 'kale or bok choy'],
        tip: 'Fortified plant milks and calcium-set tofu are usually the easiest plant-based wins.'
    },
    b12: {
        sourcePatterns: [['b12'], ['nutritional yeast'], ['fortified'], ['plant milk'], ['cereal']],
        recommendations: ['B12 supplement', 'fortified nutritional yeast', 'fortified plant milk', 'fortified cereal'],
        tip: 'Plant-based diets usually need fortified foods or a B12 supplement.'
    },
    omega3: {
        sourcePatterns: [['chia'], ['flax', 'linseed'], ['hemp'], ['walnut'], ['edamame'], ['algae']],
        recommendations: ['chia seeds', 'ground flaxseed', 'hemp seeds', 'walnuts', 'algae oil'],
        tip: 'Ground flax or chia is the simplest daily ALA omega-3 habit.'
    },
    zinc: {
        sourcePatterns: [['pumpkin seed'], ['hemp'], ['lentil'], ['chickpea', 'hummus'], ['bean'], ['tofu', 'tempeh'], ['cashew'], ['oat'], ['quinoa']],
        recommendations: ['pumpkin seeds', 'hemp seeds', 'lentils', 'chickpeas', 'cashews'],
        tip: 'Soaking, sprouting, and fermenting legumes/grains can improve zinc absorption.'
    },
    vitamin_d: {
        sourcePatterns: [['fortified'], ['mushroom'], ['plant milk'], ['vitamin d']],
        recommendations: ['fortified plant milk', 'UV-exposed mushrooms', 'vitamin D supplement', 'safe sun exposure'],
        tip: 'Vitamin D is hard to cover from food alone, especially in winter or low-sun routines.'
    },
    iodine: {
        sourcePatterns: [['iodised salt', 'iodized salt'], ['nori', 'seaweed'], ['kelp']],
        recommendations: ['iodised salt', 'nori sheets', 'small regular seaweed serves', 'iodine supplement if advised'],
        tip: 'Seaweed iodine varies a lot, so small consistent amounts are better than big random hits.'
    },
    selenium: {
        sourcePatterns: [['brazil nut'], ['sunflower seed'], ['mushroom'], ['wholegrain', 'whole grain']],
        recommendations: ['1 brazil nut', 'sunflower seeds', 'mushrooms', 'whole grains'],
        tip: 'Brazil nuts are powerful, one nut can cover a lot of the day.'
    },
    folate: {
        sourcePatterns: [['lentil'], ['chickpea'], ['bean'], ['spinach'], ['asparagus'], ['broccoli'], ['avocado']],
        recommendations: ['lentils', 'chickpeas', 'spinach', 'asparagus', 'avocado'],
        tip: 'Legumes and leafy greens do a lot of the heavy lifting for folate.'
    },
    potassium: {
        sourcePatterns: [['potato'], ['sweet potato'], ['banana'], ['bean'], ['lentil'], ['tomato'], ['spinach'], ['coconut water']],
        recommendations: ['potato or sweet potato', 'banana', 'beans or lentils', 'tomato', 'spinach'],
        tip: 'Potassium is easiest when meals include legumes, potatoes, fruit, and greens.'
    },
    magnesium: {
        sourcePatterns: [['pumpkin seed'], ['chia'], ['almond'], ['cashew'], ['spinach'], ['black bean'], ['dark chocolate'], ['oat']],
        recommendations: ['pumpkin seeds', 'chia seeds', 'almonds or cashews', 'black beans', 'oats'],
        tip: 'Seeds, nuts, oats, legumes, and greens stack magnesium quickly.'
    },
    vitamin_a: {
        sourcePatterns: [['sweet potato'], ['carrot'], ['pumpkin'], ['spinach'], ['kale'], ['mango'], ['capsicum']],
        recommendations: ['sweet potato', 'carrot', 'pumpkin', 'spinach', 'kale'],
        tip: 'Orange veg and dark leafy greens are the main plant-based vitamin A precursors.'
    },
    vitamin_e: {
        sourcePatterns: [['sunflower seed'], ['almond'], ['peanut butter'], ['avocado'], ['olive oil'], ['spinach']],
        recommendations: ['sunflower seeds', 'almonds', 'peanut butter', 'avocado', 'olive oil'],
        tip: 'A small handful of nuts or seeds can make a big difference here.'
    },
    vitamin_k: {
        sourcePatterns: [['kale'], ['spinach'], ['broccoli'], ['brussels'], ['cabbage'], ['lettuce']],
        recommendations: ['kale', 'spinach', 'broccoli', 'brussels sprouts', 'cabbage'],
        tip: 'Leafy greens are the clearest vitamin K signal.'
    }
};

function getMicronutrientDefinitions(userDiet) {
    const ironRda = (userDiet === 'vegan' || userDiet === 'vegetarian') ? 32 : 18;
    const b12Rda = 2.4;

    return [
        { key: 'iron', name: 'Iron', rda: ironRda, unit: 'mg', icon: '&#x1FA78;', barColor: '#ef4444' },
        { key: 'vitamin_c', name: 'Vitamin C', rda: 90, unit: 'mg', icon: '&#x1F34A;', barColor: '#f97316' },
        { key: 'calcium', name: 'Calcium', rda: 1000, unit: 'mg', icon: '&#x1F9B4;', barColor: '#22c55e' },
        { key: 'b12', name: 'B12', rda: b12Rda, unit: 'mcg', icon: '&#x1F9EC;', barColor: '#6366f1' },
        { key: 'omega3', name: 'Omega-3', rda: 1.6, unit: 'g', icon: '&#x1F41F;', barColor: '#0ea5e9' },
        { key: 'zinc', name: 'Zinc', rda: 11, unit: 'mg', icon: '&#x1F6E1;', barColor: '#a855f7' },
        { key: 'vitamin_d', name: 'Vitamin D', rda: 15, unit: 'mcg', icon: '&#x2600;', barColor: '#eab308' },
        { key: 'iodine', name: 'Iodine', rda: 150, unit: 'mcg', icon: '&#x1F30A;', barColor: '#14b8a6' },
        { key: 'selenium', name: 'Selenium', rda: 55, unit: 'mcg', icon: '&#x1FAA8;', barColor: '#78716c' },
        { key: 'folate', name: 'Folate', rda: 400, unit: 'mcg', icon: '&#x1F96C;', barColor: '#16a34a' },
        { key: 'potassium', name: 'Potassium', rda: 2600, unit: 'mg', icon: '&#x1F34C;', barColor: '#d97706' },
        { key: 'magnesium', name: 'Magnesium', rda: 400, unit: 'mg', icon: '&#x1FAB6;', barColor: '#8b5cf6' },
        { key: 'vitamin_a', name: 'Vitamin A', rda: 900, unit: 'mcg', icon: '&#x1F955;', barColor: '#ea580c' },
        { key: 'vitamin_e', name: 'Vitamin E', rda: 15, unit: 'mg', icon: '&#x1F331;', barColor: '#65a30d' },
        { key: 'vitamin_k', name: 'Vitamin K', rda: 120, unit: 'mcg', icon: '&#x1F343;', barColor: '#059669' }
    ];
}

function getMicronutrientValue(micronutrients, key) {
    if (!micronutrients || typeof micronutrients !== 'object') return 0;
    const aliases = MICRONUTRIENT_KEY_MAP[key] || [key];
    for (const alias of aliases) {
        const value = parseFloat(micronutrients[alias]);
        if (!Number.isNaN(value) && value > 0) return value;
    }
    return 0;
}

function roundMicronutrientTotal(key, value) {
    const safeValue = parseFloat(value) || 0;
    if (key === 'b12' || key === 'omega3' || safeValue < 10) {
        return Math.round(safeValue * 10) / 10;
    }
    return Math.round(safeValue);
}

function formatMicronutrientAmount(value, nutrient) {
    const safeValue = parseFloat(value) || 0;
    const rounded = roundMicronutrientTotal(nutrient.key, safeValue);
    const display = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    return `${display}${nutrient.unit}`;
}

function getMicronutrientFoodNames(meal) {
    const names = [];
    if (Array.isArray(meal?.food_items)) {
        meal.food_items.forEach(item => {
            const name = (item?.name || '').trim();
            if (name) names.push(name);
        });
    }

    if (names.length === 0) {
        const fallback = (meal?.meal_description || meal?.notes || '').trim();
        if (fallback) names.push(fallback);
    }

    return [...new Set(names)];
}

function getMicronutrientMealLabel(meal) {
    const type = meal?.meal_type ? meal.meal_type.charAt(0).toUpperCase() + meal.meal_type.slice(1) : 'Meal';
    if (!meal?.meal_time) return type;
    const time = new Date(`2000-01-01T${meal.meal_time}`).toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
    });
    return `${type} ${time}`;
}

function findMicronutrientSourceMatches(foodNames, guide) {
    const patterns = guide?.sourcePatterns || [];
    return foodNames.filter(name => {
        const normalized = String(name).toLowerCase();
        return patterns.some(group => group.some(term => normalized.includes(term)));
    });
}

function getMicronutrientFallbackThreshold(nutrient) {
    if (nutrient.key === 'b12' || nutrient.key === 'omega3') return nutrient.rda * 0.08;
    return Math.max(nutrient.rda * 0.08, nutrient.unit === 'mg' ? 0.5 : 5);
}

function buildMicronutrientContext(meals, nutrients) {
    const context = {};
    nutrients.forEach(nutrient => {
        context[nutrient.key] = {
            sources: [],
            guide: MICRONUTRIENT_SOURCE_GUIDES[nutrient.key] || { recommendations: [], tip: '' }
        };
    });

    (meals || []).forEach(meal => {
        const foodNames = getMicronutrientFoodNames(meal);
        if (foodNames.length === 0) return;

        nutrients.forEach(nutrient => {
            const guide = context[nutrient.key].guide;
            const amount = getMicronutrientValue(meal.micronutrients, nutrient.key);
            const matchedFoods = findMicronutrientSourceMatches(foodNames, guide);

            if (matchedFoods.length > 0) {
                context[nutrient.key].sources.push({
                    foods: matchedFoods.slice(0, 3),
                    amount,
                    mealLabel: getMicronutrientMealLabel(meal),
                    inferred: false
                });
            } else if (amount >= getMicronutrientFallbackThreshold(nutrient)) {
                context[nutrient.key].sources.push({
                    foods: foodNames.slice(0, 3),
                    amount,
                    mealLabel: getMicronutrientMealLabel(meal),
                    inferred: true
                });
            }
        });
    });

    Object.keys(context).forEach(key => {
        const seen = new Set();
        context[key].sources = context[key].sources
            .sort((a, b) => (b.amount || 0) - (a.amount || 0))
            .filter(source => {
                const id = `${source.mealLabel}:${source.foods.join('|')}`.toLowerCase();
                if (seen.has(id)) return false;
                seen.add(id);
                return true;
            });
    });

    return context;
}

function toggleMicronutrientDetail(key) {
    window._expandedMicronutrientKey = window._expandedMicronutrientKey === key ? null : key;
    renderMicronutrientUI(window._latestMicroTotals || {}, window._latestMicroMealCount || 0);
}

async function loadMicronutrientInsights() {
    try {
        const session = await window.authHelpers?.getSession();
        if (!session?.user) return;

        const today = getLocalDateString();

        const { data: meals, error } = await window.supabaseClient
            .from('meal_logs')
            .select('micronutrients, food_items, meal_description, notes, meal_time, meal_type, calories, protein_g')
            .eq('user_id', window.currentUser.id)
            .eq('meal_date', today);

        if (error) {
            console.error('Error loading micronutrients:', error);
            return;
        }

        // Aggregate micronutrients from meal data.
        const totals = { iron: 0, vitamin_c: 0, calcium: 0, b12: 0, omega3: 0, zinc: 0, vitamin_d: 0, iodine: 0, selenium: 0, folate: 0, potassium: 0, magnesium: 0, vitamin_a: 0, vitamin_e: 0, vitamin_k: 0 };
        let mealCount = 0;

        (meals || []).forEach(meal => {
            mealCount++;
            if (meal.micronutrients && typeof meal.micronutrients === 'object') {
                Object.keys(totals).forEach(k => {
                    totals[k] += getMicronutrientValue(meal.micronutrients, k);
                });
            }
        });

        // Daily totals for today
        const dailyTotals = {};
        Object.keys(totals).forEach(k => { dailyTotals[k] = roundMicronutrientTotal(k, totals[k]); });

        window._latestMicroTotals = dailyTotals;
        window._latestMicroMeals = meals || [];
        window._latestMicroMealCount = mealCount;
        renderMicronutrientUI(dailyTotals, mealCount);
    } catch (err) {
        console.error('Error in loadMicronutrientInsights:', err);
    }
}

function renderMicronutrientUILegacy(dailyAvg, mealCount) {
    const grid = document.getElementById('tracker-micro-grid');
    if (!grid) return;

    const userDiet = getUserDietaryPreference();

    // Adjust RDAs based on diet — vegans/vegetarians need more iron (non-heme absorption is lower)
    const ironRda = (userDiet === 'vegan' || userDiet === 'vegetarian') ? 32 : 18;
    // B12 is critical for vegans (no natural dietary source)
    const b12Rda = 2.4;

    // RDA values (daily recommended for adults), adjusted per diet
    const nutrients = [
        { key: 'iron', name: 'Iron', rda: ironRda, unit: 'mg', icon: '&#x1FA78;', barColor: '#ef4444' },
        { key: 'vitamin_c', name: 'Vitamin C', rda: 90, unit: 'mg', icon: '&#x1F34A;', barColor: '#f97316' },
        { key: 'calcium', name: 'Calcium', rda: 1000, unit: 'mg', icon: '&#x1F9B4;', barColor: '#22c55e' },
        { key: 'b12', name: 'B12', rda: b12Rda, unit: 'mcg', icon: '&#x1F9EC;', barColor: '#6366f1' },
        { key: 'omega3', name: 'Omega-3', rda: 1.6, unit: 'g', icon: '&#x1F41F;', barColor: '#0ea5e9' },
        { key: 'zinc', name: 'Zinc', rda: 11, unit: 'mg', icon: '&#x1F6E1;', barColor: '#a855f7' },
        { key: 'vitamin_d', name: 'Vitamin D', rda: 15, unit: 'mcg', icon: '&#x2600;', barColor: '#eab308' },
        { key: 'iodine', name: 'Iodine', rda: 150, unit: 'mcg', icon: '&#x1F30A;', barColor: '#14b8a6' },
        { key: 'selenium', name: 'Selenium', rda: 55, unit: 'mcg', icon: '&#x1FAA8;', barColor: '#78716c' },
        { key: 'folate', name: 'Folate', rda: 400, unit: 'mcg', icon: '&#x1F96C;', barColor: '#16a34a' },
        { key: 'potassium', name: 'Potassium', rda: 2600, unit: 'mg', icon: '&#x1F34C;', barColor: '#d97706' },
        { key: 'magnesium', name: 'Magnesium', rda: 400, unit: 'mg', icon: '&#x1FAB6;', barColor: '#8b5cf6' },
        { key: 'vitamin_a', name: 'Vitamin A', rda: 900, unit: 'mcg', icon: '&#x1F955;', barColor: '#ea580c' },
        { key: 'vitamin_e', name: 'Vitamin E', rda: 15, unit: 'mg', icon: '&#x1F331;', barColor: '#65a30d' },
        { key: 'vitamin_k', name: 'Vitamin K', rda: 120, unit: 'mcg', icon: '&#x1F343;', barColor: '#059669' }
    ];

    if (mealCount === 0) {
        grid.innerHTML = nutrients.map(n => `
            <div class="micro-tracker-item">
                <div class="micro-tracker-header">
                    <span class="micro-tracker-name"><span class="micro-tracker-icon">${n.icon}</span> ${n.name}</span>
                    <span class="micro-tracker-status" style="color: #9ca3af;">--</span>
                </div>
                <div class="progress-bar-micro">
                    <div class="progress-fill-micro" style="width: 0%; background: ${n.barColor};"></div>
                </div>
            </div>
        `).join('');
        return;
    }

    grid.innerHTML = nutrients.map(n => {
        const val = dailyAvg[n.key] || 0;
        const pct = Math.min(100, (val / n.rda) * 100);
        let status = 'Low';
        let statusColor = '#ef4444';
        if (pct >= 80) { status = 'Good'; statusColor = '#22c55e'; }
        else if (pct >= 50) { status = 'Fair'; statusColor = '#f59e0b'; }

        return `
            <div class="micro-tracker-item">
                <div class="micro-tracker-header">
                    <span class="micro-tracker-name"><span class="micro-tracker-icon">${n.icon}</span> ${n.name}</span>
                    <span class="micro-tracker-status" style="color: ${statusColor};">${status}</span>
                </div>
                <div class="progress-bar-micro">
                    <div class="progress-fill-micro" style="width: ${pct}%; background: ${n.barColor};"></div>
                </div>
            </div>
        `;
    }).join('');
}

function renderMicronutrientUI(dailyAvg, mealCount) {
    const grid = document.getElementById('tracker-micro-grid');
    if (!grid) return;

    const userDiet = getUserDietaryPreference();
    const nutrients = getMicronutrientDefinitions(userDiet);
    const context = buildMicronutrientContext(window._latestMicroMeals || [], nutrients);

    grid.innerHTML = nutrients.map(n => renderMicronutrientItem(n, dailyAvg[n.key] || 0, mealCount, context[n.key])).join('');
}

function renderMicronutrientItem(nutrient, value, mealCount, context) {
    const isOpen = window._expandedMicronutrientKey === nutrient.key;
    const pct = mealCount > 0 ? Math.min(100, (value / nutrient.rda) * 100) : 0;
    let status = '--';
    let statusColor = '#9ca3af';

    if (mealCount > 0) {
        status = 'Low';
        statusColor = '#ef4444';
        if (pct >= 80) { status = 'Good'; statusColor = '#22c55e'; }
        else if (pct >= 50) { status = 'Fair'; statusColor = '#f59e0b'; }
    }

    const amountLabel = mealCount > 0 ? `${formatMicronutrientAmount(value, nutrient)} / ${formatMicronutrientAmount(nutrient.rda, nutrient)}` : '';
    const detailHtml = isOpen ? renderMicronutrientDetail(nutrient, context, mealCount) : '';

    return `
        <div class="micro-tracker-item ${isOpen ? 'is-open' : ''}" role="button" tabindex="0" aria-expanded="${isOpen ? 'true' : 'false'}" aria-label="${escapeHtml(`View ${nutrient.name} foods and recommendations`)}" onclick="toggleMicronutrientDetail('${nutrient.key}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleMicronutrientDetail('${nutrient.key}');}">
            <div class="micro-tracker-header">
                <span class="micro-tracker-name"><span class="micro-tracker-icon">${nutrient.icon}</span> ${nutrient.name}</span>
                <span class="micro-tracker-status-group">
                    ${amountLabel ? `<span class="micro-tracker-value">${amountLabel}</span>` : ''}
                    <span class="micro-tracker-status" style="color: ${statusColor};">${status}</span>
                    <span class="micro-tracker-chevron" aria-hidden="true">v</span>
                </span>
            </div>
            <div class="progress-bar-micro">
                <div class="progress-fill-micro" style="width: ${pct}%; background: ${nutrient.barColor};"></div>
            </div>
            ${detailHtml}
        </div>
    `;
}

function renderMicronutrientDetail(nutrient, context, mealCount) {
    const guide = context?.guide || MICRONUTRIENT_SOURCE_GUIDES[nutrient.key] || { recommendations: [], tip: '' };
    const sources = context?.sources || [];
    const recs = guide.recommendations || [];
    const recHtml = recs.slice(0, 5).map(item => `<span class="micro-recommendation-chip">${escapeHtml(item)}</span>`).join('');
    const optionsHtml = recHtml
        ? `
            <div class="micro-options-block">
                <div class="micro-options-title">More ${escapeHtml(nutrient.name)} options</div>
                <div class="micro-recommendation-list">${recHtml}</div>
            </div>
        `
        : '';
    const tipHtml = guide.tip ? `<div class="micro-detail-tip">${escapeHtml(guide.tip)}</div>` : '';

    if (sources.length > 0) {
        const sourceHtml = sources.slice(0, 4).map(source => {
            const amountHtml = source.amount > 0
                ? `<span class="micro-source-amount">${formatMicronutrientAmount(source.amount, nutrient)}</span>`
                : '';
            const inferred = source.inferred ? '<span class="micro-source-note">meal estimate</span>' : '';
            return `
                <div class="micro-source-row">
                    <div class="micro-source-main">
                        <span class="micro-source-foods">${escapeHtml(source.foods.join(', '))}</span>
                        <span class="micro-source-meal">${escapeHtml(source.mealLabel)}</span>
                    </div>
                    <div class="micro-source-meta">
                        ${amountHtml}
                        ${inferred}
                    </div>
                </div>
            `;
        }).join('');
        const moreHtml = sources.length > 4 ? `<div class="micro-detail-more">+${sources.length - 4} more logged source${sources.length - 4 === 1 ? '' : 's'}</div>` : '';

        return `
            <div class="micro-tracker-detail" onclick="event.stopPropagation();">
                <div class="micro-detail-title">Today's ${escapeHtml(nutrient.name)} sources</div>
                ${sourceHtml}
                ${moreHtml}
                ${optionsHtml}
                ${tipHtml}
            </div>
        `;
    }

    const title = mealCount > 0
        ? `More ${nutrient.name} options`
        : `${nutrient.name} options for today`;
    const emptyText = mealCount > 0
        ? `No obvious ${nutrient.name.toLowerCase()}-rich foods logged yet today.`
        : `No meals logged yet today.`;

    return `
        <div class="micro-tracker-detail" onclick="event.stopPropagation();">
            <div class="micro-detail-title">${escapeHtml(title)}</div>
            <div class="micro-detail-empty">${escapeHtml(emptyText)}</div>
            ${recHtml ? `<div class="micro-recommendation-list">${recHtml}</div>` : ''}
            ${tipHtml}
        </div>
    `;
}

// --- 5. Meal Pattern Analysis ---
async function loadMealPatterns() {
    try {
        const session = await window.authHelpers?.getSession();
        if (!session?.user) return;

        const today = new Date();
        const sevenDaysAgo = new Date(today);
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

        const { data: meals, error } = await window.supabaseClient
            .from('meal_logs')
            .select('meal_date, meal_time, meal_type, calories, protein_g, carbs_g, fat_g, fiber_g, micronutrients')
            .eq('user_id', window.currentUser.id)
            .gte('meal_date', getLocalDateString(sevenDaysAgo))
            .order('meal_date', { ascending: true });

        if (error) {
            console.error('Error loading meal patterns:', error);
            return;
        }

        if (!meals || meals.length < 3) {
            return; // Not enough data for patterns
        }

        const insights = analyzeMealPatterns(meals);
        renderMealPatterns(insights);
    } catch (err) {
        console.error('Error in loadMealPatterns:', err);
    }
}

function analyzeMealPatterns(meals) {
    const insights = [];

    // 1. Meal frequency by day of week
    const dayMealCounts = {};
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    meals.forEach(m => {
        const d = new Date(m.meal_date);
        const day = dayNames[d.getDay()];
        dayMealCounts[day] = (dayMealCounts[day] || 0) + 1;
    });

    // Find day with least meals
    const dayEntries = Object.entries(dayMealCounts);
    if (dayEntries.length >= 3) {
        dayEntries.sort((a, b) => a[1] - b[1]);
        const lowestDay = dayEntries[0];
        const highestDay = dayEntries[dayEntries.length - 1];
        if (lowestDay[1] < highestDay[1] * 0.5) {
            insights.push({
                icon: '&#x1F4C5;',
                text: `You log fewer meals on <strong>${lowestDay[0]}</strong> (${lowestDay[1]} meals) vs <strong>${highestDay[0]}</strong> (${highestDay[1]} meals). Try to stay consistent!`
            });
        }
    }

    // 2. Meal type distribution
    const typeCount = { breakfast: 0, lunch: 0, dinner: 0, snack: 0 };
    meals.forEach(m => {
        const t = (m.meal_type || '').toLowerCase();
        if (typeCount[t] !== undefined) typeCount[t]++;
    });

    const totalMeals = meals.length;
    if (typeCount.breakfast < totalMeals * 0.05 && totalMeals >= 5) {
        insights.push({
            icon: '&#x1F305;',
            text: `You rarely log <strong>breakfast</strong>. Starting the day with protein helps stabilize energy and blood sugar.`
        });
    }

    // 3. Protein distribution across meals
    const mealTypeProtein = { breakfast: [], lunch: [], dinner: [], snack: [] };
    meals.forEach(m => {
        const t = (m.meal_type || '').toLowerCase();
        if (mealTypeProtein[t]) mealTypeProtein[t].push(m.protein_g || 0);
    });

    const avgProtein = {};
    Object.entries(mealTypeProtein).forEach(([type, values]) => {
        if (values.length > 0) {
            avgProtein[type] = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
        }
    });

    const proteinEntries = Object.entries(avgProtein).filter(e => e[1] > 0);
    if (proteinEntries.length >= 2) {
        proteinEntries.sort((a, b) => a[1] - b[1]);
        const lowest = proteinEntries[0];
        const highest = proteinEntries[proteinEntries.length - 1];
        if (lowest[1] < highest[1] * 0.4) {
            insights.push({
                icon: '&#x1F4AA;',
                text: `Your <strong>${lowest[0]}</strong> averages only ${lowest[1]}g protein vs ${highest[1]}g at <strong>${highest[0]}</strong>. Spreading protein evenly aids muscle synthesis.`
            });
        }
    }

    // 4. Eating timing
    const mealHours = meals.filter(m => m.meal_time).map(m => parseInt(m.meal_time.split(':')[0]));
    if (mealHours.length >= 5) {
        const lateCount = mealHours.filter(h => h >= 21).length;
        if (lateCount >= 3) {
            insights.push({
                icon: '&#x1F319;',
                text: `You've had <strong>${lateCount} late-night meals</strong> (after 9pm) this week. Earlier dinners may improve sleep and digestion.`
            });
        }

        const earlyFirst = Math.min(...mealHours);
        const lateLast = Math.max(...mealHours);
        const window = lateLast - earlyFirst;
        if (window <= 8) {
            insights.push({
                icon: '&#x23F0;',
                text: `Your eating window is <strong>${window} hours</strong> - a naturally tight window that supports metabolic health.`
            });
        }
    }

    // 5. Calorie consistency
    const dailyCals = {};
    meals.forEach(m => {
        dailyCals[m.meal_date] = (dailyCals[m.meal_date] || 0) + (m.calories || 0);
    });
    const calValues = Object.values(dailyCals);
    if (calValues.length >= 3) {
        const avg = calValues.reduce((a, b) => a + b, 0) / calValues.length;
        const variance = calValues.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / calValues.length;
        const stdDev = Math.sqrt(variance);
        const cv = avg > 0 ? (stdDev / avg) * 100 : 0;
        if (cv < 15) {
            insights.push({
                icon: '&#x2705;',
                text: `Your daily calories are <strong>very consistent</strong> (only ${Math.round(cv)}% variation). Great discipline!`
            });
        } else if (cv > 35) {
            insights.push({
                icon: '&#x1F4C9;',
                text: `Your calorie intake varies a lot (${Math.round(cv)}% variation). More consistency can help with steady progress.`
            });
        }
    }

    // --- 6. Macro Balance Analysis ---
    const totalProtein = meals.reduce((s, m) => s + (parseFloat(m.protein_g) || 0), 0);
    const totalCarbs = meals.reduce((s, m) => s + (parseFloat(m.carbs_g) || 0), 0);
    const totalFat = meals.reduce((s, m) => s + (parseFloat(m.fat_g) || 0), 0);
    const totalCals = meals.reduce((s, m) => s + (parseFloat(m.calories) || 0), 0);

    if (totalCals > 0) {
        const proteinPct = Math.round((totalProtein * 4 / totalCals) * 100);
        const carbsPct = Math.round((totalCarbs * 4 / totalCals) * 100);
        const fatPct = Math.round((totalFat * 9 / totalCals) * 100);

        if (proteinPct < 12) {
            insights.push({
                icon: '&#x1F4AA;',
                text: `Only <strong>${proteinPct}%</strong> of your calories come from protein this week. Aim for 15-25% to support muscle recovery and satiety.`
            });
        }
        if (fatPct > 40) {
            insights.push({
                icon: '&#x1F95C;',
                text: `<strong>${fatPct}%</strong> of your calories come from fat. Try shifting some towards whole carbs for sustained energy.`
            });
        } else if (fatPct < 15) {
            insights.push({
                icon: '&#x1F95C;',
                text: `Only <strong>${fatPct}%</strong> of your calories come from fat. Healthy fats (avocado, nuts, seeds) support hormone production.`
            });
        }
    }

    // --- 7. Fiber check ---
    const totalFiber = meals.reduce((s, m) => s + (parseFloat(m.fiber_g) || 0), 0);
    const daysWithData = Object.keys(dailyCals).length;
    if (daysWithData >= 3 && totalFiber > 0) {
        const avgFiber = totalFiber / daysWithData;
        if (avgFiber < 20) {
            insights.push({
                icon: '&#x1F33E;',
                text: `Your fiber averages <strong>${Math.round(avgFiber)}g/day</strong>. Aim for 25-35g via beans, oats, and veggies for gut health and satiety.`
            });
        } else if (avgFiber >= 35) {
            insights.push({
                icon: '&#x2705;',
                text: `Great fiber intake at <strong>${Math.round(avgFiber)}g/day</strong>! This supports digestion, gut bacteria, and blood sugar control.`
            });
        }
    }

    // --- 8. Micronutrient Analysis with Supplement Recommendations ---
    const userDiet = (typeof getUserDietaryPreference === 'function') ? getUserDietaryPreference() : null;
    const isPlantBased = userDiet === 'vegan' || userDiet === 'vegetarian';
    const ironRda = isPlantBased ? 32 : 18;

    const microRdas = {
        iron: { rda: ironRda, unit: 'mg', name: 'Iron', keys: ['iron_mg', 'iron'] },
        vitamin_c: { rda: 90, unit: 'mg', name: 'Vitamin C', keys: ['vitamin_c_mg', 'vitamin_c'] },
        calcium: { rda: 1000, unit: 'mg', name: 'Calcium', keys: ['calcium_mg', 'calcium'] },
        b12: { rda: 2.4, unit: 'mcg', name: 'B12', keys: ['b12_mcg', 'b12'] },
        omega3: { rda: 1.6, unit: 'g', name: 'Omega-3', keys: ['omega3_g', 'omega3'] },
        zinc: { rda: 11, unit: 'mg', name: 'Zinc', keys: ['zinc_mg', 'zinc'] },
        vitamin_d: { rda: 15, unit: 'mcg', name: 'Vitamin D', keys: ['vitamin_d_mcg', 'vitamin_d'] },
        iodine: { rda: 150, unit: 'mcg', name: 'Iodine', keys: ['iodine_mcg', 'iodine'] },
        selenium: { rda: 55, unit: 'mcg', name: 'Selenium', keys: ['selenium_mcg', 'selenium'] },
        folate: { rda: 400, unit: 'mcg', name: 'Folate', keys: ['folate_mcg', 'folate'] },
        potassium: { rda: 2600, unit: 'mg', name: 'Potassium', keys: ['potassium_mg', 'potassium'] },
        magnesium: { rda: 400, unit: 'mg', name: 'Magnesium', keys: ['magnesium_mg', 'magnesium'] },
        vitamin_a: { rda: 900, unit: 'mcg', name: 'Vitamin A', keys: ['vitamin_a_mcg', 'vitamin_a'] },
        vitamin_e: { rda: 15, unit: 'mg', name: 'Vitamin E', keys: ['vitamin_e_mg', 'vitamin_e'] },
        vitamin_k: { rda: 120, unit: 'mcg', name: 'Vitamin K', keys: ['vitamin_k_mcg', 'vitamin_k'] }
    };

    // Aggregate weekly micronutrient totals
    const microDailyTotals = {}; // { nutrient: { date: amount } }
    Object.keys(microRdas).forEach(k => { microDailyTotals[k] = {}; });

    meals.forEach(meal => {
        if (!meal.micronutrients || typeof meal.micronutrients !== 'object') return;
        const mDate = meal.meal_date;
        Object.keys(microRdas).forEach(k => {
            const aliases = microRdas[k].keys;
            let val = 0;
            for (const alias of aliases) {
                if (meal.micronutrients[alias]) {
                    val = parseFloat(meal.micronutrients[alias]) || 0;
                    break;
                }
            }
            if (val > 0) {
                microDailyTotals[k][mDate] = (microDailyTotals[k][mDate] || 0) + val;
            }
        });
    });

    // Check each micronutrient: if consistently below 50% RDA across logged days, flag it
    const supplementRecs = {
        omega3: 'Consider an <strong>algae-based Omega-3</strong> supplement (300-600mg DHA/EPA daily) for brain health and inflammation.',
        b12: 'Consider a <strong>B12 supplement</strong> (1,000mcg 3x weekly). Essential for energy and nerve function, especially on a plant-based diet.',
        iron: 'Your iron is low \u2014 consider <strong>Iron Bisglycinate</strong> (18-25mg every other day) paired with Vitamin C for absorption.',
        calcium: 'Consider a <strong>Calcium Citrate + D3</strong> supplement (500mg Ca + 2000IU D3) for bone density protection.',
        zinc: 'Your zinc intake is low \u2014 consider a <strong>Zinc supplement</strong> (15mg every other day). Supports immunity and thyroid function.',
        vitamin_c: 'Your Vitamin C is low. Add citrus fruits, bell peppers, or strawberries \u2014 also boosts iron absorption.',
        vitamin_d: 'Your Vitamin D is low \u2014 consider a <strong>Vitamin D3 supplement</strong> (2000 IU daily). Critical for calcium absorption and immune function, especially with limited sun exposure.',
        iodine: 'Your iodine is low \u2014 consider using <strong>iodized salt</strong> or a <strong>kelp supplement</strong> (150mcg daily). Supports thyroid function and metabolism.',
        selenium: 'Your selenium is low \u2014 try eating <strong>1-2 Brazil nuts daily</strong> (the richest plant source). Supports antioxidant defense and thyroid health.',
        folate: 'Your folate is low \u2014 add more <strong>leafy greens, lentils, and chickpeas</strong>. Essential for cell division and DNA synthesis.',
        potassium: 'Your potassium is low \u2014 add more <strong>bananas, sweet potatoes, and beans</strong>. Important for blood pressure regulation and muscle function.',
        magnesium: 'Your magnesium is low \u2014 consider a <strong>Magnesium Glycinate</strong> supplement (200-400mg daily) or add more pumpkin seeds, spinach, and dark chocolate.',
        vitamin_a: 'Your Vitamin A is low \u2014 add more <strong>sweet potatoes, carrots, and spinach</strong>. Essential for vision, immune function, and skin health.',
        vitamin_e: 'Your Vitamin E is low \u2014 add more <strong>almonds, sunflower seeds, and avocado</strong>. A key antioxidant that protects cells from oxidative damage.',
        vitamin_k: 'Your Vitamin K is low \u2014 add more <strong>kale, broccoli, and Brussels sprouts</strong>. Critical for blood clotting and bone mineralization.'
    };

    const microIcons = {
        omega3: '&#x1F41F;', b12: '&#x1F9EC;', iron: '&#x1FA78;',
        calcium: '&#x1F9B4;', zinc: '&#x1F6E1;', vitamin_c: '&#x1F34A;',
        vitamin_d: '&#x2600;', iodine: '&#x1F30A;', selenium: '&#x1FAA8;',
        folate: '&#x1F96C;', potassium: '&#x1F34C;', magnesium: '&#x1FAB6;',
        vitamin_a: '&#x1F955;', vitamin_e: '&#x1F331;', vitamin_k: '&#x1F343;'
    };

    Object.keys(microRdas).forEach(k => {
        const dailyEntries = Object.values(microDailyTotals[k]);
        if (dailyEntries.length < 3) return; // Not enough data days

        const avgDaily = dailyEntries.reduce((a, b) => a + b, 0) / dailyEntries.length;
        const pctOfRda = (avgDaily / microRdas[k].rda) * 100;

        // If below 50% RDA consistently, recommend supplement
        if (pctOfRda < 50) {
            const rec = supplementRecs[k];
            if (rec) {
                insights.push({
                    icon: microIcons[k] || '&#x1F48A;',
                    text: `Your <strong>${microRdas[k].name}</strong> averages ${Math.round(pctOfRda)}% of daily needs this week. ${rec}`
                });
            }
        } else if (pctOfRda >= 90) {
            // Positive reinforcement for good nutrient levels
            insights.push({
                icon: '&#x2705;',
                text: `Your <strong>${microRdas[k].name}</strong> intake is strong at ${Math.round(pctOfRda)}% of daily needs. Keep it up!`
            });
        }
    });

    return insights.slice(0, 12); // Max 12 insights (expanded for additional micronutrients)
}

function renderMealPatterns(insights) {
    const container = document.getElementById('meal-pattern-insights');
    if (!container) return;

    if (!insights || insights.length === 0) {
        container.innerHTML = '<p style="text-align: center; color: var(--text-muted); padding: 12px 0; font-size: 0.85rem;">Log more meals to see patterns</p>';
        return;
    }

    container.innerHTML = insights.map(i => `
        <div class="pattern-insight">
            <span class="pattern-icon">${i.icon}</span>
            <div class="pattern-text">${i.text}</div>
        </div>
    `).join('');
}

// --- Adaptive Calorie Adjustment ---

// Store current adjustment data so the modal can reference it
let _pendingAdaptiveAdjustment = null;

/**
 * Load and check adaptive calorie adjustment eligibility.
 * Called when the Home page (dashboard) loads.
 * Injects a proactive message into the FITGotchi AI card if adjustment is needed.
 */
async function loadAdaptiveAdjustment() {
    try {
        // A brand-new guided setup must never inherit a coaching adjustment
        // from older account history. The onboarding plan is the source of
        // truth until the member has completed a real week of tracking.
        if (window.metaAdTrialMode === true || window.__balanceGuidedTourActive === true || window.__balancePendingClientActivation === true) return;
        const session = await window.authHelpers?.getSession();
        if (!session?.user) return;
        const userId = window.currentUser.id;

        // Only show the adaptive check-in once per week on Monday mornings
        const now = new Date();
        const dayOfWeek = now.getDay(); // 0=Sunday, 1=Monday, ...
        if (dayOfWeek !== 1) return; // Only run on Mondays

        // Check if user snoozed adaptive checks
        const snoozeUntil = localStorage.getItem('adaptiveAdjustmentSnoozeUntil');
        if (snoozeUntil) {
            const snoozeDate = new Date(snoozeUntil);
            if (now < snoozeDate) return;
            // Snooze expired, clear it
            localStorage.removeItem('adaptiveAdjustmentSnoozeUntil');
        }
        // Legacy: check old single-day dismiss key
        const dismissedDate = localStorage.getItem('adaptiveAdjustmentDismissedDate');
        const today = getLocalDateString();
        if (dismissedDate === today) return;

        // Calculate date range: last 14 days
        const fourteenDaysAgo = new Date(now);
        fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 13);
        const startDate = getLocalDateString(fourteenDaysAgo);
        const endDate = getLocalDateString(now);

        // Fetch nutrition data, weigh-ins, and user goals in parallel
        const [nutritionResult, weighInResult, quizResult] = await Promise.allSettled([
            window.supabaseClient
                .from('daily_nutrition')
                .select('*')
                .eq('user_id', userId)
                .gte('nutrition_date', startDate)
                .lte('nutrition_date', endDate)
                .order('nutrition_date', { ascending: true }),
            window.supabaseClient
                .from('daily_weigh_ins')
                .select('*')
                .eq('user_id', userId)
                .gte('weigh_in_date', startDate)
                .lte('weigh_in_date', endDate)
                .order('weigh_in_date', { ascending: true }),
            window.supabaseClient
                .from('quiz_results')
                .select('calorie_goal, protein_goal_g, carbs_goal_g, fat_goal_g, goal_weight, goal_body_type, sex, weight')
                .eq('user_id', userId)
                .order('taken_at', { ascending: false })
                .limit(1)
                .single()
        ]);

        const nutritionDays = nutritionResult.status === 'fulfilled' ? (nutritionResult.value.data || []) : [];
        const weighIns = weighInResult.status === 'fulfilled' ? (weighInResult.value.data || []) : [];
        const quizData = quizResult.status === 'fulfilled' ? quizResult.value.data : null;

        if (!quizData || !quizData.calorie_goal) return;

        const currentCalorieGoal = quizData.calorie_goal;
        const goalWeight = quizData.goal_weight || quizData.weight;

        // Run the analysis
        const result = analyzeAdaptiveAdjustment(nutritionDays, weighIns, currentCalorieGoal, goalWeight);

        if (!result || !result.eligible) return;

        // Only show proactive message when there's an actual suggestion
        renderAdaptiveInAiCard(result, quizData);

        // Auto-snooze until next Monday so the message only appears once this week
        const nextMonday = new Date();
        nextMonday.setDate(nextMonday.getDate() + 7);
        nextMonday.setHours(0, 0, 0, 0);
        localStorage.setItem('adaptiveAdjustmentSnoozeUntil', nextMonday.toISOString());

    } catch (err) {
        console.error('Error loading adaptive adjustment:', err);
    }
}

/**
 * Render the adaptive adjustment as a proactive FITGotchi AI message.
 * Injects directly into the AI assistant chat card.
 */
function renderAdaptiveInAiCard(result, quizData) {
    const suggestion = result.suggestion;
    if (!suggestion) return;

    // Use the exposed addAiMessage to inject a bot message
    if (typeof window._aiAddMessage === 'function') {
        window._aiAddMessage(suggestion.reason, 'bot');
    }

    if (suggestion.direction === 'none') {
        // On track - just the positive message, no actions needed
        return;
    }

    // Show the follow-up question and action options in the AI actions area
    const actionsContainer = document.getElementById('ai-assistant-actions');
    if (!actionsContainer) return;
    actionsContainer.style.display = 'block';

    const directionWord = suggestion.direction === 'increase' ? 'Increase' : 'Reduce';
    const newCal = result.newCalorieGoal;

    actionsContainer.innerHTML = `
        ${suggestion.question ? `<div style="font-size: 0.84rem; color: var(--text-muted); line-height: 1.45; margin-bottom: 10px;">${suggestion.question}</div>` : ''}
        <div class="adaptive-snooze-options">
            <button class="adaptive-snooze-btn" onclick="openAdaptiveModal()" style="background: linear-gradient(135deg, rgba(99,102,241,0.08), rgba(139,92,246,0.08)); border-color: rgba(99,102,241,0.2);">
                <span class="snooze-label">${directionWord} my calories to ${newCal} kcal/day</span>
                <span class="snooze-desc">Update my target now and check in again in 2 weeks</span>
            </button>
            <button class="adaptive-snooze-btn" onclick="snoozeAdaptiveAdjustment(7)">
                <span class="snooze-label">Give me another week</span>
                <span class="snooze-desc">Keep my current calories and I'll focus on tracking accurately</span>
            </button>
            <button class="adaptive-snooze-btn" onclick="snoozeAdaptiveAdjustment(14)">
                <span class="snooze-label">Check again in 2 weeks</span>
                <span class="snooze-desc">I'll keep going at my current level for now</span>
            </button>
        </div>
    `;

    // Store pending adjustment data for the modal
    _pendingAdaptiveAdjustment = {
        currentCalorieGoal: result.currentCalorieGoal,
        newCalorieGoal: result.newCalorieGoal,
        direction: suggestion.direction,
        quizData: quizData
    };
}

/**
 * Open the confirmation modal for calorie adjustment.
 */
function openAdaptiveModal() {
    if (!_pendingAdaptiveAdjustment) return;

    const overlay = document.getElementById('adaptive-modal-overlay');
    const { currentCalorieGoal, newCalorieGoal, direction } = _pendingAdaptiveAdjustment;

    document.getElementById('adaptive-modal-icon').innerHTML = direction === 'increase' ? '&#x1F4C8;' : '&#x1F4C9;';
    document.getElementById('adaptive-modal-title').textContent =
        direction === 'increase' ? 'Increase Your Calories?' : 'Reduce Your Calories?';

    const diff = Math.abs(newCalorieGoal - currentCalorieGoal);
    document.getElementById('adaptive-modal-body').textContent =
        direction === 'increase'
            ? `Based on your last 2 weeks, I'd suggest adding ${diff} calories per day to help with your goals.`
            : `Based on your last 2 weeks, I'd suggest reducing by ${diff} calories per day to help get things moving.`;

    document.getElementById('adaptive-modal-old').textContent = currentCalorieGoal + ' kcal';
    document.getElementById('adaptive-modal-new').textContent = newCalorieGoal + ' kcal';

    overlay.classList.add('active');
}

/**
 * Close the adjustment modal without applying.
 */
function closeAdaptiveModal() {
    const overlay = document.getElementById('adaptive-modal-overlay');
    overlay.classList.remove('active');
}

/**
 * Confirm and apply the adaptive calorie adjustment.
 * Updates quiz_results, daily_nutrition, and reloads the UI.
 */
async function confirmAdaptiveAdjustment() {
    if (!_pendingAdaptiveAdjustment) return;

    const confirmBtn = document.querySelector('.adaptive-modal-confirm');
    confirmBtn.textContent = 'Updating...';
    confirmBtn.disabled = true;

    try {
        const userId = window.currentUser?.id;
        if (!userId) throw new Error('Not authenticated');

        const { newCalorieGoal, quizData } = _pendingAdaptiveAdjustment;

        // Recalculate macros proportionally based on new calorie goal
        const goalBodyType = quizData.goal_body_type || 'Athletic';
        const currentWeight = quizData.weight || 70;
        const macros = calculateMacros(newCalorieGoal, goalBodyType, currentWeight);

        const newGoals = {
            calorie_goal: newCalorieGoal,
            protein_goal_g: macros.protein_g,
            carbs_goal_g: macros.carbs_g,
            fat_goal_g: macros.fat_g
        };

        // Update quiz_results
        await window.supabaseClient.from('quiz_results')
            .update({
                calorie_goal: newGoals.calorie_goal,
                protein_goal_g: newGoals.protein_goal_g,
                carbs_goal_g: newGoals.carbs_goal_g,
                fat_goal_g: newGoals.fat_goal_g
            })
            .eq('user_id', userId);

        // Update today's daily_nutrition goals
        const today = getLocalDateString();
        await window.supabaseClient.from('daily_nutrition')
            .upsert({
                user_id: userId,
                nutrition_date: today,
                calorie_goal: newGoals.calorie_goal,
                protein_goal_g: newGoals.protein_goal_g,
                carbs_goal_g: newGoals.carbs_goal_g,
                fat_goal_g: newGoals.fat_goal_g
            }, {
                onConflict: 'user_id,nutrition_date'
            });

        // Close modal
        closeAdaptiveModal();

        // Clear the action buttons from the AI card
        const actionsContainer = document.getElementById('ai-assistant-actions');
        if (actionsContainer) {
            actionsContainer.style.display = 'none';
            actionsContainer.innerHTML = '';
        }

        // Show success message in the AI chat
        if (typeof window._aiAddMessage === 'function') {
            window._aiAddMessage(
                `**Done!** Your new daily target is **${newGoals.calorie_goal} kcal** (${newGoals.protein_goal_g}g protein, ${newGoals.carbs_goal_g}g carbs, ${newGoals.fat_goal_g}g fat). I'll check in again in 2 weeks to see how you're going.`,
                'bot'
            );
        }

        // Snooze for 14 days after applying adjustment
        const snoozeUntil = new Date();
        snoozeUntil.setDate(snoozeUntil.getDate() + 14);
        localStorage.setItem('adaptiveAdjustmentSnoozeUntil', snoozeUntil.toISOString());

        // Reload nutrition UI to reflect new goals
        _pendingAdaptiveAdjustment = null;
        if (typeof loadTodayNutrition === 'function') {
            loadTodayNutrition();
        }

    } catch (err) {
        console.error('Error applying adaptive adjustment:', err);
        alert('Failed to update goals. Please try again.');
    } finally {
        confirmBtn.textContent = 'Yes, update my goals';
        confirmBtn.disabled = false;
    }
}

/**
 * Snooze the adaptive adjustment for a specified number of days.
 * @param {number} days - Number of days to snooze (7 = one week, 14 = two weeks)
 */
function snoozeAdaptiveAdjustment(days) {
    const snoozeUntil = new Date();
    snoozeUntil.setDate(snoozeUntil.getDate() + days);
    localStorage.setItem('adaptiveAdjustmentSnoozeUntil', snoozeUntil.toISOString());

    // Clear the action buttons from the AI card
    const actionsContainer = document.getElementById('ai-assistant-actions');
    if (actionsContainer) {
        actionsContainer.style.display = 'none';
        actionsContainer.innerHTML = '';
    }

    // Add a confirmation reply in the AI chat
    const label = days === 7 ? 'one week' : '2 weeks';
    if (typeof window._aiAddMessage === 'function') {
        window._aiAddMessage(`No worries! I'll check in again in ${label}. Keep tracking and we'll see how things go.`, 'bot');
    }
}

/**
 * Dismiss the adaptive adjustment suggestion for today (legacy compat).
 */
function dismissAdaptiveAdjustment() {
    snoozeAdaptiveAdjustment(1);
}

// --- 6. Photo Meal Journal ---
async function loadMealJournal() {
    try {
        const session = await window.authHelpers?.getSession();
        if (!session?.user) return;

        const today = new Date();
        const sevenDaysAgo = new Date(today);
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

        const { data: meals, error } = await window.supabaseClient
            .from('meal_logs')
            .select('meal_date, meal_time, photo_url, calories, food_items')
            .eq('user_id', window.currentUser.id)
            .gte('meal_date', getLocalDateString(sevenDaysAgo))
            .order('meal_date', { ascending: false });

        if (error) {
            console.error('Error loading meal journal:', error);
            return;
        }

        renderMealJournal(meals || []);
    } catch (err) {
        console.error('Error in loadMealJournal:', err);
    }
}

function renderMealJournal(meals) {
    const container = document.getElementById('journal-timeline');
    if (!container) return;

    if (!meals || meals.length === 0) {
        container.innerHTML = '<p style="text-align: center; color: var(--text-muted); padding: 12px 0; font-size: 0.85rem;">No meals logged yet this week</p>';
        return;
    }

    // Group by date
    const grouped = {};
    meals.forEach(m => {
        if (!grouped[m.meal_date]) grouped[m.meal_date] = [];
        grouped[m.meal_date].push(m);
    });

    const dates = Object.keys(grouped).sort().reverse().slice(0, 7);

    let html = '';
    dates.forEach(dateStr => {
        const d = new Date(dateStr + 'T12:00:00');
        const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
        const dayNum = d.getDate();
        const dayMeals = grouped[dateStr];
        const totalCal = dayMeals.reduce((s, m) => s + (m.calories || 0), 0);

        html += `
            <div class="journal-day">
                <div class="journal-date-col">
                    <div class="journal-date-day">${dayName}</div>
                    <div class="journal-date-num">${dayNum}</div>
                    <div class="journal-day-cals">${Math.round(totalCal)} cal</div>
                </div>
                <div class="journal-photos">
        `;

        dayMeals.forEach(meal => {
            const hasPhoto = meal.photo_url && meal.photo_url.trim() !== '' && meal.photo_url !== 'text-input';
            if (hasPhoto) {
                html += `<div class="journal-photo"><img src="${meal.photo_url}" alt="Meal" referrerpolicy="no-referrer" onerror="this.parentElement.innerHTML='<span class=\\'placeholder\\'>&#x1F37D;</span>';"></div>`;
            } else {
                const foodName = Array.isArray(meal.food_items) && meal.food_items.length > 0
                    ? meal.food_items[0].name || 'Meal'
                    : 'Meal';
                html += `<div class="journal-photo" style="font-size: 0.65rem; color: var(--text-muted); padding: 4px; text-align: center; word-break: break-word;">${foodName.substring(0, 20)}</div>`;
            }
        });

        html += `
                </div>
            </div>
        `;
    });

    container.innerHTML = html;
}

// --- All-time Meal History ---
function setMealHistoryState(state) {
    ['loading', 'empty', 'error'].forEach(name => {
        const element = document.getElementById(`meal-history-${name}`);
        if (element) element.style.display = state === name ? 'flex' : 'none';
    });
    const list = document.getElementById('meal-history-list');
    if (list) list.style.display = state === 'ready' ? 'grid' : 'none';
}

function getMealHistoryDateKey(meal) {
    if (meal?.meal_date) return meal.meal_date;
    const createdAt = meal?.created_at ? new Date(meal.created_at) : null;
    if (!createdAt || Number.isNaN(createdAt.getTime())) return 'unknown';
    return getLocalDateString(createdAt);
}

function formatMealHistoryDate(dateKey) {
    if (!dateKey || dateKey === 'unknown') return 'Date not recorded';
    const date = new Date(`${dateKey}T12:00:00`);
    if (Number.isNaN(date.getTime())) return 'Date not recorded';
    return date.toLocaleDateString('en-AU', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    });
}

function formatMealHistoryTime(meal) {
    if (meal?.meal_time) {
        const time = new Date(`2000-01-01T${meal.meal_time}`);
        if (!Number.isNaN(time.getTime())) {
            return time.toLocaleTimeString('en-AU', {
                hour: 'numeric', minute: '2-digit', hour12: true
            });
        }
    }
    if (meal?.created_at) {
        const createdAt = new Date(meal.created_at);
        if (!Number.isNaN(createdAt.getTime())) {
            return createdAt.toLocaleTimeString('en-AU', {
                hour: 'numeric', minute: '2-digit', hour12: true
            });
        }
    }
    return 'Time not recorded';
}

function getMealHistoryLabel(meal) {
    const foodNames = Array.isArray(meal?.food_items)
        ? meal.food_items.map(item => String(item?.name || '').trim()).filter(Boolean)
        : [];
    if (foodNames.length) return foodNames.join(', ');
    if (meal?.meal_description && !/^https?:\/\//i.test(meal.meal_description)) {
        return String(meal.meal_description).trim();
    }
    const mealType = String(meal?.meal_type || '').trim();
    return mealType ? mealType.charAt(0).toUpperCase() + mealType.slice(1) : 'Meal';
}

function openMealHistoryPhoto(photoUrl, caption) {
    const lightbox = document.getElementById('meal-history-lightbox');
    const image = document.getElementById('meal-history-lightbox-image');
    const captionElement = document.getElementById('meal-history-lightbox-caption');
    if (!lightbox || !image || !captionElement || !photoUrl) return;
    image.src = photoUrl;
    captionElement.textContent = caption || '';
    lightbox.style.display = 'flex';
}

function closeMealHistoryPhoto() {
    const lightbox = document.getElementById('meal-history-lightbox');
    const image = document.getElementById('meal-history-lightbox-image');
    if (lightbox) lightbox.style.display = 'none';
    if (image) image.removeAttribute('src');
}

function renderMealHistory(meals) {
    const container = document.getElementById('meal-history-list');
    const summary = document.getElementById('meal-history-summary');
    if (!container || !summary) return;

    container.innerHTML = '';
    const visibleMeals = (Array.isArray(meals) ? meals : []).filter(meal => {
        return String(meal?.meal_type || '').toLowerCase() !== 'water';
    });
    if (!visibleMeals.length) {
        summary.textContent = 'Every meal you log will be kept here by date and time.';
        setMealHistoryState('empty');
        return;
    }

    summary.textContent = `${visibleMeals.length} meal${visibleMeals.length === 1 ? '' : 's'}, newest first.`;
    const grouped = new Map();
    visibleMeals.forEach(meal => {
        const dateKey = getMealHistoryDateKey(meal);
        if (!grouped.has(dateKey)) grouped.set(dateKey, []);
        grouped.get(dateKey).push(meal);
    });

    grouped.forEach((dayMeals, dateKey) => {
        const section = document.createElement('section');
        section.className = 'meal-history-day';
        const heading = document.createElement('h2');
        heading.textContent = formatMealHistoryDate(dateKey);
        section.appendChild(heading);

        const grid = document.createElement('div');
        grid.className = 'meal-history-grid';
        dayMeals.forEach(meal => {
            const card = document.createElement('article');
            card.className = 'meal-history-card';
            const photoUrl = getMealSharePhotoUrl(meal);
            const timeLabel = formatMealHistoryTime(meal);
            const mealLabel = getMealHistoryLabel(meal);

            if (photoUrl) {
                const photoButton = document.createElement('button');
                photoButton.type = 'button';
                photoButton.className = 'meal-history-photo';
                photoButton.setAttribute('aria-label', `Open ${mealLabel} photo from ${timeLabel}`);
                photoButton.addEventListener('click', () => {
                    openMealHistoryPhoto(photoUrl, `${mealLabel}, ${formatMealHistoryDate(dateKey)} at ${timeLabel}`);
                });
                const image = document.createElement('img');
                image.src = photoUrl;
                image.alt = `${mealLabel}, logged at ${timeLabel}`;
                image.loading = 'lazy';
                image.referrerPolicy = 'no-referrer';
                image.addEventListener('error', () => {
                    photoButton.classList.add('meal-history-photo--missing');
                    photoButton.textContent = 'Photo unavailable';
                    photoButton.disabled = true;
                });
                photoButton.appendChild(image);
                card.appendChild(photoButton);
            } else {
                const placeholder = document.createElement('div');
                placeholder.className = 'meal-history-photo meal-history-photo--missing';
                placeholder.innerHTML = '<span aria-hidden="true">🍽️</span><small>No photo saved</small>';
                card.appendChild(placeholder);
            }

            const details = document.createElement('div');
            details.className = 'meal-history-details';
            const time = document.createElement('strong');
            time.textContent = timeLabel;
            const label = document.createElement('span');
            label.textContent = mealLabel;
            label.title = mealLabel;
            details.append(time, label);
            card.appendChild(details);
            grid.appendChild(card);
        });

        section.appendChild(grid);
        container.appendChild(section);
    });
    setMealHistoryState('ready');
}

async function loadMealHistory() {
    if (!window.currentUser?.id || !window.supabaseClient) {
        setMealHistoryState('error');
        return;
    }

    setMealHistoryState('loading');
    const pageSize = 500;
    let offset = 0;
    const meals = [];
    try {
        while (true) {
            const { data, error } = await window.supabaseClient
                .from('meal_logs')
                .select('id, meal_date, meal_time, meal_type, food_items, meal_description, notes, photo_url, storage_path, created_at')
                .eq('user_id', window.currentUser.id)
                .order('meal_date', { ascending: false, nullsFirst: false })
                .order('meal_time', { ascending: false, nullsFirst: false })
                .order('created_at', { ascending: false, nullsFirst: false })
                .range(offset, offset + pageSize - 1);
            if (error) throw error;
            const page = data || [];
            meals.push(...page);
            if (page.length < pageSize) break;
            offset += pageSize;
        }
        renderMealHistory(meals);
    } catch (error) {
        console.error('Error loading meal history:', error);
        setMealHistoryState('error');
    }
}

window.loadMealHistory = loadMealHistory;
window.openMealHistoryPhoto = openMealHistoryPhoto;
window.closeMealHistoryPhoto = closeMealHistoryPhoto;

// ============================================================
// ENHANCED NUTRITION TAB FEATURES - PHASE 2
// ============================================================

// --- 8. Weekly Score History ---
async function loadScoreHistory() {
    try {
        const session = await window.authHelpers?.getSession();
        if (!session?.user) return;

        const today = new Date();
        const sevenDaysAgo = new Date(today);
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

        const { data: days, error } = await window.supabaseClient
            .from('daily_nutrition')
            .select('nutrition_date, total_calories, total_protein_g, total_carbs_g, total_fat_g, calorie_goal, protein_goal_g, carbs_goal_g, fat_goal_g')
            .eq('user_id', window.currentUser.id)
            .gte('nutrition_date', getLocalDateString(sevenDaysAgo))
            .lte('nutrition_date', getLocalDateString(today))
            .order('nutrition_date', { ascending: true });

        if (error) { console.error('Error loading score history:', error); return; }

        renderScoreHistory(days || []);
    } catch (err) {
        console.error('Error in loadScoreHistory:', err);
    }
}

function renderScoreHistory(days) {
    const container = document.getElementById('score-history-bars');
    if (!container) return;

    const today = new Date();
    const dayMap = {};
    (days || []).forEach(d => { dayMap[d.nutrition_date] = d; });

    let html = '';
    for (let i = 6; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        const ds = getLocalDateString(d);
        const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
        const dayData = dayMap[ds];
        const score = dayData ? calculateNutritionScore(dayData) : null;
        const value = score ? score.total : 0;
        const height = Math.max(4, value); // percentage of container height

        let barColor = '#e5e7eb';
        if (value >= 75) barColor = 'var(--primary)';
        else if (value >= 50) barColor = '#f59e0b';
        else if (value > 0) barColor = '#ef4444';

        const isToday = i === 0;
        html += `
            <div class="score-bar-col">
                <div class="score-bar-value">${value > 0 ? value : ''}</div>
                <div class="score-bar" style="height: ${height}%; background: ${barColor};${isToday ? ' box-shadow: 0 0 0 2px rgba(72,134,75,0.3);' : ''}"></div>
                <div class="score-bar-label" style="${isToday ? 'color: var(--primary); font-weight: 700;' : ''}">${dayName}</div>
            </div>
        `;
    }

    container.innerHTML = html;
}

// --- 9. Smart Meal Suggestions (on-the-fly) ---
function generateSmartSuggestions(dailyData) {
    const section = document.getElementById('smart-suggestions-section');
    const listEl = document.getElementById('suggestion-list');
    const subtitleEl = document.getElementById('smart-suggestions-subtitle');
    if (!section || !listEl) return;

    if (!dailyData || !dailyData.calorie_goal) { section.style.display = 'none'; return; }

    const calLeft = (dailyData.calorie_goal || 2000) - (dailyData.total_calories || 0);
    const proLeft = (dailyData.protein_goal_g || 50) - (dailyData.total_protein_g || 0);
    const carbLeft = (dailyData.carbs_goal_g || 250) - (dailyData.total_carbs_g || 0);
    const fatLeft = (dailyData.fat_goal_g || 70) - (dailyData.total_fat_g || 0);

    // Only show if there's meaningful gap
    if (calLeft < 100 && proLeft < 5) { section.style.display = 'none'; return; }

    // Get user's dietary preference
    const userDiet = getUserDietaryPreference();

    // Diet-aware food database
    // diet field: which diets can eat this ('all' = everyone, or specific diet keys)
    const allFoods = [
        // === Universal foods (all diets) ===
        { name: 'Oatmeal with Banana', emoji: '&#x1F35A;', cal: 300, pro: 8, carb: 55, fat: 6, diet: 'all' },
        { name: 'Sweet Potato (large)', emoji: '&#x1F360;', cal: 180, pro: 4, carb: 41, fat: 0, diet: 'all' },
        { name: 'Quinoa Bowl', emoji: '&#x1F35B;', cal: 320, pro: 12, carb: 50, fat: 8, diet: 'all' },
        { name: 'Brown Rice + Beans', emoji: '&#x1F35A;', cal: 350, pro: 14, carb: 60, fat: 4, diet: 'all' },
        { name: 'Banana + PB Toast', emoji: '&#x1F34C;', cal: 280, pro: 8, carb: 38, fat: 12, diet: 'all' },
        { name: 'Avocado Toast', emoji: '&#x1F951;', cal: 280, pro: 7, carb: 25, fat: 18, diet: 'all' },
        { name: 'Trail Mix (1/3 cup)', emoji: '&#x1F95C;', cal: 200, pro: 6, carb: 18, fat: 14, diet: 'all' },
        { name: 'Green Salad + Tahini', emoji: '&#x1F957;', cal: 150, pro: 5, carb: 12, fat: 10, diet: 'all' },
        { name: 'Veggie Soup', emoji: '&#x1F963;', cal: 120, pro: 4, carb: 18, fat: 3, diet: 'all' },
        { name: 'Fruit Bowl', emoji: '&#x1F353;', cal: 140, pro: 2, carb: 34, fat: 1, diet: 'all' },
        { name: 'Hummus + Veggies', emoji: '&#x1FAD8;', cal: 160, pro: 6, carb: 16, fat: 8, diet: 'all' },
        { name: 'Lentil Soup (1 bowl)', emoji: '&#x1F963;', cal: 230, pro: 18, carb: 40, fat: 1, diet: 'all' },
        { name: 'Chickpea Salad', emoji: '&#x1F957;', cal: 280, pro: 14, carb: 35, fat: 10, diet: 'all' },
        { name: 'Edamame (1 cup)', emoji: '&#x1FAD8;', cal: 190, pro: 17, carb: 14, fat: 8, diet: 'all' },
        { name: 'Black Bean Tacos (2)', emoji: '&#x1F32E;', cal: 340, pro: 16, carb: 42, fat: 12, diet: 'all' },

        // === Vegan / plant-based only ===
        { name: 'Tofu Scramble', emoji: '&#x1F95A;', cal: 220, pro: 18, carb: 8, fat: 14, diet: 'vegan,vegetarian,flexitarian,pescatarian' },
        { name: 'Tempeh Stir-Fry', emoji: '&#x1F372;', cal: 320, pro: 22, carb: 25, fat: 14, diet: 'vegan,vegetarian,flexitarian,pescatarian' },
        { name: 'Chia Pudding', emoji: '&#x1F366;', cal: 220, pro: 6, carb: 22, fat: 12, diet: 'vegan,vegetarian,flexitarian,pescatarian' },
        { name: 'Hemp Seed Bowl', emoji: '&#x1F331;', cal: 250, pro: 15, carb: 20, fat: 14, diet: 'vegan,vegetarian,flexitarian,pescatarian' },
        { name: 'Vegan Protein Smoothie', emoji: '&#x1F964;', cal: 280, pro: 25, carb: 35, fat: 6, diet: 'vegan,vegetarian,flexitarian' },

        // === Vegetarian (includes dairy/eggs) ===
        { name: 'Greek Yogurt + Granola', emoji: '&#x1F95B;', cal: 280, pro: 18, carb: 35, fat: 8, diet: 'vegetarian,flexitarian,pescatarian,omnivore' },
        { name: 'Scrambled Eggs (3)', emoji: '&#x1F373;', cal: 240, pro: 18, carb: 2, fat: 18, diet: 'vegetarian,flexitarian,pescatarian,omnivore' },
        { name: 'Cottage Cheese + Fruit', emoji: '&#x1F9C0;', cal: 200, pro: 20, carb: 16, fat: 5, diet: 'vegetarian,flexitarian,pescatarian,omnivore' },
        { name: 'Cheese Omelette', emoji: '&#x1F95A;', cal: 310, pro: 22, carb: 3, fat: 24, diet: 'vegetarian,flexitarian,pescatarian,omnivore' },
        { name: 'Whey Protein Shake', emoji: '&#x1F964;', cal: 250, pro: 30, carb: 15, fat: 4, diet: 'vegetarian,flexitarian,pescatarian,omnivore' },

        // === Pescatarian (fish + vegetarian) ===
        { name: 'Salmon Fillet (150g)', emoji: '&#x1F41F;', cal: 310, pro: 34, carb: 0, fat: 18, diet: 'pescatarian,flexitarian,omnivore' },
        { name: 'Tuna Salad', emoji: '&#x1F957;', cal: 260, pro: 28, carb: 8, fat: 12, diet: 'pescatarian,flexitarian,omnivore' },
        { name: 'Shrimp Stir-Fry', emoji: '&#x1F364;', cal: 280, pro: 26, carb: 18, fat: 10, diet: 'pescatarian,flexitarian,omnivore' },
        { name: 'Smoked Salmon Toast', emoji: '&#x1F363;', cal: 250, pro: 20, carb: 22, fat: 10, diet: 'pescatarian,flexitarian,omnivore' },

        // === Omnivore (everything) ===
        { name: 'Grilled Chicken Breast', emoji: '&#x1F357;', cal: 280, pro: 38, carb: 0, fat: 12, diet: 'omnivore,flexitarian' },
        { name: 'Turkey Mince Bowl', emoji: '&#x1F35B;', cal: 320, pro: 30, carb: 25, fat: 12, diet: 'omnivore,flexitarian' },
        { name: 'Steak + Sweet Potato', emoji: '&#x1F969;', cal: 450, pro: 40, carb: 35, fat: 16, diet: 'omnivore,flexitarian' },
        { name: 'Chicken Wrap', emoji: '&#x1F32F;', cal: 380, pro: 28, carb: 35, fat: 14, diet: 'omnivore,flexitarian' },
        { name: 'Beef Meatballs (5)', emoji: '&#x1F356;', cal: 350, pro: 28, carb: 12, fat: 22, diet: 'omnivore,flexitarian' },
        { name: 'Chicken + Rice Bowl', emoji: '&#x1F35B;', cal: 420, pro: 35, carb: 45, fat: 10, diet: 'omnivore,flexitarian' }
    ];

    // Filter foods based on user's dietary preference
    const foods = allFoods.filter(f => {
        if (f.diet === 'all') return true;
        if (!userDiet) return true; // No preference set, show everything
        return f.diet.split(',').includes(userDiet);
    });

    // Score each food by how well it fills gaps
    const scored = foods.map(f => {
        let score = 0;
        // Reward filling calorie gap without overshooting
        if (f.cal <= calLeft + 50) score += 20;
        else if (f.cal <= calLeft + 150) score += 5;
        else score -= 10;

        // Reward filling the biggest macro gap
        if (proLeft > 10 && f.pro >= 12) score += 30;
        if (proLeft > 5 && f.pro >= 8) score += 15;
        if (carbLeft > 20 && f.carb >= 25) score += 15;
        if (fatLeft > 10 && f.fat >= 10) score += 10;

        // Penalize if we'd overshoot a macro that's already met
        if (proLeft <= 0 && f.pro > 10) score -= 10;
        if (carbLeft <= 0 && f.carb > 20) score -= 10;
        if (fatLeft <= 0 && f.fat > 10) score -= 10;

        return { ...f, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const top3 = scored.slice(0, 3);

    // Determine what's most needed
    let gapText = '';
    if (proLeft > 10 && calLeft > 200) gapText = `You need ~${Math.round(proLeft)}g protein and ${Math.round(calLeft)} cal`;
    else if (proLeft > 10) gapText = `Focus on protein — ${Math.round(proLeft)}g left to hit your goal`;
    else if (calLeft > 200) gapText = `${Math.round(calLeft)} calories left to reach your target`;
    else gapText = 'Fine-tune your macros with one of these';

    if (subtitleEl) subtitleEl.textContent = gapText;

    section.style.display = 'block';
    listEl.innerHTML = top3.map(f => {
        // Tag for the main benefit
        let tagText = 'Balanced';
        let tagBg = '#dbeafe';
        let tagColor = '#1e40af';
        if (f.pro >= 15) { tagText = 'High Protein'; tagBg = '#dcfce7'; tagColor = '#166534'; }
        else if (f.carb >= 35) { tagText = 'Carb Rich'; tagBg = '#fef3c7'; tagColor = '#92400e'; }
        else if (f.fat >= 12) { tagText = 'Healthy Fats'; tagBg = '#fce7f3'; tagColor = '#9d174d'; }

        return `
            <div class="suggestion-item">
                <div class="suggestion-emoji">${f.emoji}</div>
                <div class="suggestion-info">
                    <div class="suggestion-name">${f.name}</div>
                    <div class="suggestion-macros">${f.cal} cal | P: ${f.pro}g | C: ${f.carb}g | F: ${f.fat}g</div>
                </div>
                <span class="suggestion-tag" style="background: ${tagBg}; color: ${tagColor};">${tagText}</span>
            </div>
        `;
    }).join('');
}

// --- Water Goal Calculation (Onboarding Wizard) ---
let wizardWaterGoalMl = 2100;
let wizardGlassSize = 250;

function calculateWaterGoal(weightKg, activityLevel) {
    // Base: 33ml per kg body weight (standard hydration guideline)
    let baseWater = Math.round(weightKg * 33);

    // Activity level adjustment
    const activityBonus = {
        'sedentary': 0,
        'light': 250,
        'moderate': 500,
        'very': 750
    };
    baseWater += (activityBonus[activityLevel] || 0);

    // Round to nearest 50ml for cleaner numbers
    return Math.round(baseWater / 50) * 50;
}

function calculateAndDisplayWaterGoal() {
    // Pull user data from sessionStorage (already saved from slide 2)
    let userData = {};
    try { userData = JSON.parse(sessionStorage.getItem('userProfile') || '{}'); } catch(e) {}

    const weight = parseFloat(userData.weight) || 70;
    const activityLevel = userData.activity_level || 'sedentary';

    const recommended = calculateWaterGoal(weight, activityLevel);
    wizardWaterGoalMl = recommended;

    // Update display
    const recEl = document.getElementById('wizard-water-recommended');
    if (recEl) recEl.textContent = recommended.toLocaleString() + ' ml';

    const goalEl = document.getElementById('wizard-water-goal');
    if (goalEl) goalEl.textContent = recommended.toLocaleString();

    const hiddenEl = document.getElementById('wizard-water-goal-ml');
    if (hiddenEl) hiddenEl.value = recommended;

    // Update formula note
    const noteEl = document.getElementById('wizard-water-formula-note');
    if (noteEl) {
        const base = Math.round(weight * 33);
        const bonus = {'sedentary': 0, 'light': 250, 'moderate': 500, 'very': 750}[activityLevel] || 0;
        let note = `${weight}kg × 33ml = ${base.toLocaleString()}ml`;
        if (bonus > 0) note += ` + ${bonus}ml activity`;
        noteEl.textContent = note;
    }

    updateWizardGlassCount();
}

function adjustWaterGoal(delta) {
    wizardWaterGoalMl = Math.max(500, Math.min(5000, wizardWaterGoalMl + delta));

    const goalEl = document.getElementById('wizard-water-goal');
    if (goalEl) goalEl.textContent = wizardWaterGoalMl.toLocaleString();

    const hiddenEl = document.getElementById('wizard-water-goal-ml');
    if (hiddenEl) hiddenEl.value = wizardWaterGoalMl;

    updateWizardGlassCount();
}

function selectGlassSize(size) {
    wizardGlassSize = size;

    const hiddenEl = document.getElementById('wizard-glass-size');
    if (hiddenEl) hiddenEl.value = size;

    // Update button styles
    document.querySelectorAll('.glass-size-btn').forEach(btn => {
        const btnSize = parseInt(btn.dataset.size);
        if (btnSize === size) {
            btn.style.borderColor = '#0284c7';
            btn.style.background = '#e0f2fe';
            btn.style.color = '#0c4a6e';
            btn.classList.add('active');
        } else {
            btn.style.borderColor = '#e2e8f0';
            btn.style.background = 'white';
            btn.style.color = '#334155';
            btn.classList.remove('active');
        }
    });

    updateWizardGlassCount();
}

function updateWizardGlassCount() {
    const glasses = Math.ceil(wizardWaterGoalMl / wizardGlassSize);
    const countEl = document.getElementById('wizard-glass-count');
    if (countEl) countEl.textContent = glasses;
}

// --- 10. Hydration Tracker (Bar Design - Photo + Amount Entry) ---
function getHydrationSettings() {
    const goalMl = parseInt(localStorage.getItem('pbb_water_goal_ml')) || 2000;
    const glassSize = parseInt(localStorage.getItem('pbb_water_glass_size')) || 250;
    const totalGlasses = Math.ceil(goalMl / glassSize);
    return { goalMl, glassSize, totalGlasses };
}

function getHydrationMl() {
    const today = getLocalDateString();
    return parseInt(localStorage.getItem(`pbb_hydration_ml_${today}`) || '0');
}

function initHydrationTracker() {
    if (!document.getElementById('hydration-bar')) return;
    updateHydrationBar();
    loadHydrationFromDb();
}

// Load hydration data from DB (for cross-device sync)
async function loadHydrationFromDb() {
    try {
        if (!window.currentUser?.id || !window.supabaseClient) return;
        const today = getLocalDateString();
        const storageKey = `pbb_hydration_ml_${today}`;

        const { data } = await window.supabaseClient
            .from('daily_checkins')
            .select('water_intake')
            .eq('user_id', window.currentUser.id)
            .eq('checkin_date', today)
            .maybeSingle();

        if (data?.water_intake != null) {
            const localMl = parseInt(localStorage.getItem(storageKey) || '0');
            // DB stores ml; use whichever is higher to avoid losing data
            if (data.water_intake > localMl) {
                localStorage.setItem(storageKey, data.water_intake.toString());
                updateHydrationBar();
            }
        }
    } catch (err) {
        console.error('Error loading hydration from DB:', err);
    }
}

function updateHydrationBar() {
    const { goalMl } = getHydrationSettings();
    const ml = getHydrationMl();
    const progress = Math.min(ml / goalMl, 1);

    const barEl = document.getElementById('hydration-bar');
    if (barEl) {
        barEl.style.width = (progress * 100).toFixed(1) + '%';
        barEl.style.background = ml >= goalMl
            ? 'linear-gradient(90deg, #4ade80, #16a34a)'
            : 'linear-gradient(90deg, #7dd3fc, #0284c7)';
    }

    const mlDisplay = document.getElementById('hydration-ml-display');
    if (mlDisplay) mlDisplay.textContent = ml.toLocaleString();

    const goalDisplay = document.getElementById('hydration-goal-display');
    if (goalDisplay) goalDisplay.textContent = goalMl.toLocaleString();
}

// Kept for backward compatibility (e.g. AI water verification path)
function addHydrationGlass() {
    const { glassSize } = getHydrationSettings();
    addWaterMl(glassSize);
}

function addWaterMl(ml) {
    const today = getLocalDateString();
    const storageKey = `pbb_hydration_ml_${today}`;
    const current = parseInt(localStorage.getItem(storageKey) || '0');
    const newTotal = current + ml;
    localStorage.setItem(storageKey, newTotal.toString());
    updateHydrationBar();
    saveHydrationToDb(newTotal);
}

function logWaterWithPhoto() {
    openWaterEntrySheet();
}

// --- Water Entry Sheet ---
function openWaterEntrySheet() {
    const input = document.getElementById('water-amount-input');
    if (input) input.value = '';
    document.querySelectorAll('.water-amount-btn').forEach(btn => btn.classList.remove('selected'));

    const sheet = document.getElementById('water-entry-sheet');
    const overlay = document.getElementById('water-entry-overlay');
    if (sheet) sheet.style.display = 'block';
    if (overlay) overlay.style.display = 'block';
}

function closeWaterEntrySheet() {
    const sheet = document.getElementById('water-entry-sheet');
    const overlay = document.getElementById('water-entry-overlay');
    if (sheet) sheet.style.display = 'none';
    if (overlay) overlay.style.display = 'none';
}

function setWaterAmount(ml) {
    const input = document.getElementById('water-amount-input');
    if (input) input.value = ml;
    document.querySelectorAll('.water-amount-btn').forEach(btn => {
        btn.classList.toggle('selected', parseInt(btn.textContent) === ml);
    });
}

function clearWaterAmountBtnSelection() {
    document.querySelectorAll('.water-amount-btn').forEach(btn => btn.classList.remove('selected'));
}

async function confirmWaterEntry() {
    const input = document.getElementById('water-amount-input');
    const ml = parseInt(input?.value);
    if (!ml || ml < 1 || ml > 5000) {
        if (typeof showToast === 'function') showToast('Please enter an amount between 1 and 5000ml', 'error');
        return;
    }

    closeWaterEntrySheet();
    addWaterMl(ml);
    if (typeof showToast === 'function') showToast(`\u{1F4A7} ${ml}ml water logged!`, 'success');
}

// Save hydration to daily_checkins table (stores total ml for the day)
async function saveHydrationToDb(ml) {
    try {
        if (!window.currentUser?.id || !window.supabaseClient) return;
        const today = getLocalDateString();

        await window.supabaseClient
            .from('daily_checkins')
            .upsert({
                user_id: window.currentUser.id,
                checkin_date: today,
                water_intake: ml
            }, {
                onConflict: 'user_id,checkin_date'
            });

        if (typeof refreshChallengeProgress === 'function') {
            refreshChallengeProgress();
        }
        if (typeof window.refreshWeeklyGoalsCard === 'function') {
            window.refreshWeeklyGoalsCard();
        }
    } catch (err) {
        console.error('Error saving hydration to DB:', err);
    }
}

// --- Weekly Trends Page ---
function openWeeklyTrendsPage(source) {
    const page = document.getElementById('weekly-trends-page');
    if (!page) return;

    window._weeklyTrendsReturnView = source === 'insights' ? 'insights' : 'meals';

    // Move to body so it stacks above all app views
    if (page.parentElement !== document.body) {
        document.body.appendChild(page);
    }

    page.classList.add('active');
    page.style.transform = 'translateX(100%)';
    page.style.transition = 'transform 0.3s ease-out';
    requestAnimationFrame(() => {
        page.style.transform = 'translateX(0)';
    });

    pushNavigationState('weekly-trends-page', () => closeWeeklyTrendsPage());

    loadMealHistory();

}


function closeWeeklyTrendsPage() {
    const page = document.getElementById('weekly-trends-page');
    if (!page) return;

    closeMealHistoryPhoto();

    if (window._weeklyTrendsReturnView !== 'insights') {
        const mealsBtn = document.querySelector('.bottom-nav .nav-item[onclick*="meals"]');
        if (mealsBtn) switchAppTab('meals', mealsBtn);
    }
    window._weeklyTrendsReturnView = null;

    page.style.transition = 'transform 0.3s ease-out';
    page.style.transform = 'translateX(100%)';
    setTimeout(() => {
        page.classList.remove('active');
        page.style.transform = '';
        page.style.transition = '';
    }, 300);
}

// --- Movement Weekly Trends Page ---

function openMovementWeeklyTrendsPage() {
    const page = document.getElementById('movement-weekly-trends-page');
    if (!page) return;

    // Ensure overlay is a direct child of body so it's never hidden by a parent container
    if (page.parentElement !== document.body) {
        document.body.appendChild(page);
    }

    page.classList.add('active');
    page.style.transform = 'translateX(100%)';
    page.style.transition = 'transform 0.3s ease-out';
    requestAnimationFrame(() => {
        page.style.transform = 'translateX(0)';
    });

    // Push navigation state for Android back button
    pushNavigationState('movement-weekly-trends-page', () => closeMovementWeeklyTrendsPage());

    // Load data for the page
    Promise.allSettled([
        loadMovementWeeklyMetrics(),
        loadMovementMultiWeekData(4),
        loadMovementWorkoutJournal(),
        loadMovementWorkoutPatterns(),
        loadWorkoutInsights(),
        loadCaloriesBurnedGraph(window._calBurnedDays || 30)
    ]);
}

function closeMovementWeeklyTrendsPage() {
    const page = document.getElementById('movement-weekly-trends-page');
    if (!page) return;

    const movementBtn = document.querySelector('.bottom-nav .nav-item[onclick*="movement"]');
    if (movementBtn) {
        switchAppTab('movement-tab', movementBtn);
    }

    page.style.transition = 'transform 0.3s ease-out';
    page.style.transform = 'translateX(100%)';
    setTimeout(() => {
        page.classList.remove('active');
        page.style.transform = '';
        page.style.transition = '';
    }, 300);
}

// --- Recovery Trends Page ---

function openRecoveryTrendsPage() {
    const page = document.getElementById('recovery-trends-page');
    if (!page) return;

    // Move to body so it stacks above all app views
    if (page.parentElement !== document.body) {
        document.body.appendChild(page);
    }

    page.classList.add('active');
    page.style.transform = 'translateX(100%)';
    page.style.transition = 'transform 0.3s ease-out';
    requestAnimationFrame(() => {
        page.style.transform = 'translateX(0)';
    });

    pushNavigationState('recovery-trends-page', () => closeRecoveryTrendsPage());
    loadRecoveryPageData();
}

function closeRecoveryTrendsPage() {
    const page = document.getElementById('recovery-trends-page');
    if (!page) return;

    page.style.transition = 'transform 0.3s ease-out';
    page.style.transform = 'translateX(100%)';
    setTimeout(() => {
        page.classList.remove('active');
        page.style.transform = '';
        page.style.transition = '';
    }, 300);
}

async function loadRecoveryPageData() {
    const loadingEl = document.getElementById('recovery-page-loading');
    const mainEl = document.getElementById('recovery-page-main');
    if (loadingEl) loadingEl.style.display = 'block';
    if (mainEl) mainEl.style.display = 'none';

    if (!window.currentUser) return;
    const userId = window.currentUser.id;

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const sevenDaysAgoStr = sevenDaysAgo.toISOString().split('T')[0];

    const [sleepResult, moodResult, exerciseResult, weighInsResult] = await Promise.allSettled([
        _loadWearableSleepForInsights(userId),
        supabaseClient.from('mood_logs').select('*').eq('user_id', userId).gte('log_date', sevenDaysAgoStr).order('log_date', { ascending: true }),
        supabaseClient.from('workouts').select('workout_date, exercise_name, weight_kg, reps').eq('user_id', userId).eq('workout_type', 'history').order('workout_date', { ascending: true }),
        db.weighIns.getRecent(userId, 30)
    ]);

    const sleepData = sleepResult.status === 'fulfilled' ? sleepResult.value : null;
    const moodLogs = (moodResult.status === 'fulfilled' && !moodResult.value.error) ? (moodResult.value.data || []) : [];
    const exerciseHistory = (exerciseResult.status === 'fulfilled' && !exerciseResult.value.error) ? (exerciseResult.value.data || []) : [];
    const weighIns = weighInsResult.status === 'fulfilled' ? (weighInsResult.value || []) : [];

    window._cachedSleepData = sleepData;
    _renderRecoverySleep(sleepData);
    _renderRecoveryMood(moodLogs);
    _renderRecoveryHighlights(sleepData, weighIns, moodLogs);

    if (loadingEl) loadingEl.style.display = 'none';
    if (mainEl) mainEl.style.display = 'block';
}

function _renderRecoverySleep(sleepData, days) {
    const container = document.getElementById('recovery-sleep-container');
    const connectSection = document.getElementById('recovery-connect-section');
    if (!container) return;

    if (!sleepData || !sleepData.records || sleepData.records.length === 0) {
        container.innerHTML = '<div style="text-align: center; padding: 16px 0;"><div style="font-size: 2rem; margin-bottom: 8px; opacity: 0.4;">😴</div><div style="font-size: 0.85rem; color: var(--text-muted);">No sleep data yet. Connect a fitness tracker below to start seeing your sleep trends.</div></div>';
        if (connectSection) connectSection.style.display = 'block';
        return;
    }
    if (connectSection) connectSection.style.display = 'none';

    const numDays = days || 14;

    // 30-day average
    const last30 = sleepData.records.slice(0, 30);
    const avgMins30 = last30.reduce((sum, r) => sum + (r.duration_minutes || r.total_sleep_minutes || 0), 0) / (last30.length || 1);
    const avgHrs30 = Math.floor(avgMins30 / 60);
    const avgMinsRem30 = Math.round(avgMins30 % 60);

    // Use up to numDays nights for the trend line
    const rawRecords = sleepData.records.slice(0, numDays).reverse();

    // Build chart data points
    const chartData = rawRecords.map(r => {
        const totalMins = r.duration_minutes || r.total_sleep_minutes || 0;
        let dayLabel = '';
        if (r.date) {
            const d = new Date(r.date + 'T12:00:00');
            d.setDate(d.getDate() - 1);
            dayLabel = d.toLocaleDateString('en-US', { weekday: 'short' });
        }
        return {
            dayLabel,
            totalHrs: totalMins / 60,
            deepHrs: (r.deep_minutes || 0) / 60,
            remHrs: (r.rem_minutes || 0) / 60,
            lightHrs: (r.light_minutes || 0) / 60,
        };
    });

    const hasStages = chartData.some(d => d.deepHrs > 0 || d.remHrs > 0);

    // SVG dimensions
    const svgW = 400;
    const svgH = 270;
    const pad = { top: 28, right: 20, bottom: 36, left: 40 };
    const cW = svgW - pad.left - pad.right;
    const cH = svgH - pad.top - pad.bottom;
    const n = chartData.length;
    const xStep = n > 1 ? cW / (n - 1) : 0;

    // Y-axis range: 0 → nearest even hour above max total
    const maxTotal = Math.max(...chartData.map(d => d.totalHrs), 6);
    const yMax = Math.ceil(maxTotal / 2) * 2;

    const toX = i => pad.left + xStep * i;
    const toY = hrs => pad.top + cH - (hrs / yMax) * cH;

    const linePath = (vals) => vals.map((v, i) => (i === 0 ? 'M' : 'L') + ' ' + toX(i) + ',' + toY(v)).join(' ');
    const areaPath = (vals) => {
        const bottom = pad.top + cH;
        let d = 'M ' + toX(0) + ',' + bottom + ' L ' + toX(0) + ',' + toY(vals[0]);
        for (let i = 1; i < vals.length; i++) d += ' L ' + toX(i) + ',' + toY(vals[i]);
        return d + ' L ' + toX(vals.length - 1) + ',' + bottom + ' Z';
    };

    const totalVals = chartData.map(d => d.totalHrs);
    const deepVals  = chartData.map(d => d.deepHrs);
    const remVals   = chartData.map(d => d.remHrs);

    let svg = '<svg viewBox="0 0 ' + svgW + ' ' + svgH + '" style="width: 100%; display: block; overflow: visible;">';

    // Gradient fill under total sleep line
    svg += '<defs>'
        + '<linearGradient id="slpTotalGrad" x1="0" y1="0" x2="0" y2="1">'
        + '<stop offset="0%" stop-color="#6366f1" stop-opacity="0.22"/>'
        + '<stop offset="100%" stop-color="#6366f1" stop-opacity="0.02"/>'
        + '</linearGradient>'
        + '</defs>';

    // Horizontal grid lines at every 2h
    for (let h = 0; h <= yMax; h += 2) {
        const y = toY(h);
        svg += '<line x1="' + pad.left + '" y1="' + y + '" x2="' + (svgW - pad.right) + '" y2="' + y + '" stroke="#f1f5f9" stroke-width="1"/>';
        svg += '<text x="' + (pad.left - 6) + '" y="' + (y + 4) + '" text-anchor="end" font-size="10" fill="#94a3b8">' + h + 'h</text>';
    }

    // 8h goal dashed reference line
    if (yMax >= 8) {
        const y8 = toY(8);
        svg += '<line x1="' + pad.left + '" y1="' + y8 + '" x2="' + (svgW - pad.right) + '" y2="' + y8 + '" stroke="#10b981" stroke-width="1.2" stroke-dasharray="5,4" opacity="0.55"/>';
        svg += '<text x="' + (svgW - pad.right + 3) + '" y="' + (y8 + 4) + '" text-anchor="start" font-size="9" fill="#10b981" opacity="0.75">goal</text>';
    }

    // Area fill + total sleep line
    svg += '<path d="' + areaPath(totalVals) + '" fill="url(#slpTotalGrad)"/>';
    svg += '<path d="' + linePath(totalVals) + '" fill="none" stroke="#6366f1" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>';

    // Stage lines (if available)
    if (hasStages) {
        svg += '<path d="' + linePath(deepVals) + '" fill="none" stroke="#312e81" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>';
        svg += '<path d="' + linePath(remVals)  + '" fill="none" stroke="#06b6d4" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>';
    }

    // Evenly distributed tick indices always including first and last
    const sleepTargetTicks = n <= 7 ? n : 7;
    const sleepTickIndices = new Set(
        sleepTargetTicks <= 1
            ? [0]
            : Array.from({length: sleepTargetTicks}, (_, k) => Math.round(k * (n - 1) / (sleepTargetTicks - 1)))
    );

    // Data points + hour labels on total line
    chartData.forEach((d, i) => {
        const x = toX(i);
        const yT = toY(d.totalHrs);
        const isLast = i === n - 1;

        svg += '<circle cx="' + x + '" cy="' + yT + '" r="' + (isLast ? 5 : 3.5) + '" fill="' + (isLast ? '#6366f1' : 'white') + '" stroke="#6366f1" stroke-width="2"/>';
        if (sleepTickIndices.has(i)) {
            svg += '<text x="' + x + '" y="' + (yT - 9) + '" text-anchor="middle" font-size="9.5" font-weight="700" fill="#6366f1">' + d.totalHrs.toFixed(1) + 'h</text>';
        }

        if (hasStages) {
            svg += '<circle cx="' + x + '" cy="' + toY(d.deepHrs) + '" r="2.5" fill="#312e81" opacity="0.85"/>';
            svg += '<circle cx="' + x + '" cy="' + toY(d.remHrs)  + '" r="2.5" fill="#06b6d4" opacity="0.85"/>';
        }
    });

    // X-axis day labels
    chartData.forEach((d, i) => {
        if (!sleepTickIndices.has(i)) return;
        const x = toX(i);
        const anchor = (i === 0 && n > 1) ? 'start' : (i === n - 1 && n > 1) ? 'end' : 'middle';
        svg += '<text x="' + x + '" y="' + (svgH - 6) + '" text-anchor="' + anchor + '" font-size="10" fill="#94a3b8">' + d.dayLabel + '</text>';
    });

    svg += '</svg>';

    // Legend
    let legend = '<div style="display: flex; gap: 14px; font-size: 0.68rem; color: var(--text-muted); font-weight: 600; margin-bottom: 12px; flex-wrap: wrap;">'
        + '<div style="display: flex; align-items: center; gap: 5px;"><div style="width: 14px; height: 3px; border-radius: 2px; background: #6366f1;"></div> Total</div>';
    if (hasStages) {
        legend += '<div style="display: flex; align-items: center; gap: 5px;"><div style="width: 14px; height: 3px; border-radius: 2px; background: #312e81;"></div> Deep</div>'
            + '<div style="display: flex; align-items: center; gap: 5px;"><div style="width: 14px; height: 3px; border-radius: 2px; background: #06b6d4;"></div> REM</div>';
    }
    legend += '<div style="display: flex; align-items: center; gap: 5px;"><div style="width: 14px; height: 2px; border-radius: 1px; background: #10b981; opacity: 0.6;"></div> 8h goal</div>';
    legend += '</div>';

    // Summary stats cards
    const avgTotal = totalVals.reduce((s, v) => s + v, 0) / totalVals.length;
    const fmt = hrs => Math.floor(hrs) + 'h ' + Math.round((hrs % 1) * 60) + 'm';

    let statsGrid;
    if (hasStages) {
        const avgDeep = deepVals.reduce((s, v) => s + v, 0) / deepVals.length;
        const avgRem  = remVals.reduce((s, v) => s + v, 0) / remVals.length;
        statsGrid = '<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 16px;">'
            + '<div style="background: #eef2ff; padding: 12px 8px; border-radius: 12px; text-align: center;">'
            +   '<div style="font-size: 1.05rem; font-weight: 800; color: #6366f1;">' + fmt(avgTotal) + '</div>'
            +   '<div style="font-size: 0.62rem; color: var(--text-muted); margin-top: 3px; font-weight: 700; letter-spacing: 0.5px;">AVG TOTAL</div>'
            + '</div>'
            + '<div style="background: #ede9fe; padding: 12px 8px; border-radius: 12px; text-align: center;">'
            +   '<div style="font-size: 1.05rem; font-weight: 800; color: #312e81;">' + fmt(avgDeep) + '</div>'
            +   '<div style="font-size: 0.62rem; color: var(--text-muted); margin-top: 3px; font-weight: 700; letter-spacing: 0.5px;">AVG DEEP</div>'
            + '</div>'
            + '<div style="background: #e0f7fa; padding: 12px 8px; border-radius: 12px; text-align: center;">'
            +   '<div style="font-size: 1.05rem; font-weight: 800; color: #0891b2;">' + fmt(avgRem) + '</div>'
            +   '<div style="font-size: 0.62rem; color: var(--text-muted); margin-top: 3px; font-weight: 700; letter-spacing: 0.5px;">AVG REM</div>'
            + '</div>'
            + '</div>';
    } else {
        statsGrid = '<div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-top: 16px;">'
            + '<div style="background: #eef2ff; padding: 12px 8px; border-radius: 12px; text-align: center;">'
            +   '<div style="font-size: 1.05rem; font-weight: 800; color: #6366f1;">' + fmt(avgTotal) + '</div>'
            +   '<div style="font-size: 0.62rem; color: var(--text-muted); margin-top: 3px; font-weight: 700; letter-spacing: 0.5px;">AVG (THIS PERIOD)</div>'
            + '</div>'
            + '<div style="background: #eef2ff; padding: 12px 8px; border-radius: 12px; text-align: center;">'
            +   '<div style="font-size: 1.05rem; font-weight: 800; color: #6366f1;">' + avgHrs30 + 'h ' + avgMinsRem30 + 'm</div>'
            +   '<div style="font-size: 0.62rem; color: var(--text-muted); margin-top: 3px; font-weight: 700; letter-spacing: 0.5px;">30-DAY AVG</div>'
            + '</div>'
            + '</div>';
    }

    // Header
    const header = '<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">'
        + '<div style="font-size: 0.75rem; color: var(--text-muted); font-weight: 600;">Last ' + rawRecords.length + ' nights via ' + sleepData.source + '</div>'
        + (last30.length > 0 ? '<div style="font-size: 0.65rem; color: var(--text-main); font-weight: 700; background: #f1f5f9; padding: 3px 8px; border-radius: 12px;">30-Day Avg: ' + avgHrs30 + 'h ' + avgMinsRem30 + 'm</div>' : '')
        + '</div>';

    container.innerHTML = header + legend + svg + statsGrid;
}

// Update the sleep graph timeframe and re-render
function updateSleepGraphTimeframe(days) {
    const nav = document.getElementById('sleep-timeframe-nav');
    if (nav) {
        nav.querySelectorAll('button').forEach(btn => {
            const btnDays = parseInt(btn.innerText);
            btn.classList.toggle('active', btnDays === days);
        });
    }

    if (!window._cachedSleepData) return;
    _renderRecoverySleep(window._cachedSleepData, days);
}

function _renderRecoveryMood(moodLogs) {
    const container = document.getElementById('recovery-mood-container');
    if (!container) return;

    if (!moodLogs || moodLogs.length === 0) {
        container.innerHTML = '<div style="text-align: center; padding: 16px; color: var(--text-muted); font-size: 0.85rem;">Start logging mood check-ins to see trends here.</div>';
        return;
    }

    const byDate = {};
    moodLogs.forEach(log => {
        const d = log.log_date;
        if (!byDate[d]) byDate[d] = { mood: [], energy: [], stress: [] };
        if (log.mood_score) byDate[d].mood.push(log.mood_score);
        if (log.energy_score) byDate[d].energy.push(log.energy_score);
        if (log.stress_score) byDate[d].stress.push(log.stress_score);
    });

    const dates = Object.keys(byDate).sort();
    const avg = arr => arr.length > 0 ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length * 10) / 10 : null;
    const dayData = dates.map(d => ({
        dayLabel: new Date(d + 'T12:00:00').toLocaleDateString('en', { weekday: 'short' }),
        mood: avg(byDate[d].mood),
        energy: avg(byDate[d].energy),
        stress: avg(byDate[d].stress)
    }));

    let html = '<div style="display: flex; gap: 16px; margin-bottom: 12px; font-size: 0.72rem;">'
        + '<span style="display: flex; align-items: center; gap: 4px;"><span style="width: 10px; height: 10px; border-radius: 3px; background: #ec4899;"></span> Mood</span>'
        + '<span style="display: flex; align-items: center; gap: 4px;"><span style="width: 10px; height: 10px; border-radius: 3px; background: #f59e0b;"></span> Energy</span>'
        + '<span style="display: flex; align-items: center; gap: 4px;"><span style="width: 10px; height: 10px; border-radius: 3px; background: #6366f1;"></span> Stress</span>'
        + '</div>';

    html += '<div style="display: flex; gap: 6px; align-items: flex-end; height: 120px;">';
    dayData.forEach(day => {
        const barH = val => val ? Math.round((val / 10) * 90) : 0;
        html += '<div style="flex: 1; display: flex; flex-direction: column; align-items: center; gap: 2px; height: 100%;">'
            + '<div style="flex: 1; display: flex; align-items: flex-end; gap: 2px; width: 100%;">'
            + '<div style="flex: 1; height: ' + barH(day.mood) + '%; background: #ec4899; border-radius: 3px 3px 0 0; min-height: ' + (day.mood ? '4px' : '0') + ';"></div>'
            + '<div style="flex: 1; height: ' + barH(day.energy) + '%; background: #f59e0b; border-radius: 3px 3px 0 0; min-height: ' + (day.energy ? '4px' : '0') + ';"></div>'
            + '<div style="flex: 1; height: ' + barH(day.stress) + '%; background: #6366f1; border-radius: 3px 3px 0 0; min-height: ' + (day.stress ? '4px' : '0') + ';"></div>'
            + '</div>'
            + '<div style="font-size: 0.65rem; color: var(--text-muted); font-weight: 600;">' + day.dayLabel + '</div>'
            + '</div>';
    });
    html += '</div>';

    const allMoods = moodLogs.filter(l => l.mood_score).map(l => l.mood_score);
    const allEnergy = moodLogs.filter(l => l.energy_score).map(l => l.energy_score);
    const allStress = moodLogs.filter(l => l.stress_score).map(l => l.stress_score);
    const avgMood = avg(allMoods);
    const avgEnergy = avg(allEnergy);
    const avgStress = avg(allStress);

    const buildAvgCard = (label, value, color) => {
        if (!value) return '<div></div>';
        return '<div style="text-align: center; background: #f8fafc; border-radius: 10px; padding: 10px 6px;">'
            + '<div style="font-size: 0.68rem; color: var(--text-muted); font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 2px;">' + label + '</div>'
            + '<div style="font-size: 1.2rem; font-weight: 800; color: ' + color + ';">' + value + '<span style="font-size: 0.7rem; font-weight: 600; opacity: 0.6;">/10</span></div>'
            + '</div>';
    };

    html += '<div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; margin-top: 14px;">'
        + buildAvgCard('Mood', avgMood, '#ec4899')
        + buildAvgCard('Energy', avgEnergy, '#f59e0b')
        + buildAvgCard('Stress', avgStress, '#6366f1')
        + '</div>';

    container.innerHTML = html;
}

function _renderRecoveryHighlights(sleepData, weighIns, moodLogs) {
    const container = document.getElementById('recovery-highlights-container');
    if (!container) return;

    const rows = [];
    const preferLbs = localStorage.getItem('weightUnitPreference') === 'lbs';

    // Sleep average
    if (sleepData && sleepData.records && sleepData.records.length > 0) {
        const avgMins = sleepData.records.reduce((s, r) => s + (r.duration_minutes || r.total_sleep_minutes || 0), 0) / sleepData.records.length;
        const hrs = Math.floor(avgMins / 60);
        const mins = Math.round(avgMins % 60);
        rows.push({ icon: '😴', label: 'Avg Sleep', value: hrs + 'h ' + mins + 'm', sub: 'via ' + sleepData.source + ' · ' + sleepData.records.length + ' nights', subColor: '#6366f1' });
    }

    // Weight trend
    if (weighIns && weighIns.length >= 2) {
        const latest = weighIns[0];
        const oldest = weighIns[weighIns.length - 1];
        const diff = latest.weight_kg - oldest.weight_kg;
        const displayDiff = preferLbs ? (Math.abs(diff) * 2.20462).toFixed(1) + ' lbs' : Math.abs(diff).toFixed(1) + ' kg';
        const sign = diff < 0 ? '-' : diff > 0 ? '+' : '';
        const weightColor = diff < 0 ? '#10b981' : diff > 0 ? '#ef4444' : '#8b5cf6';
        rows.push({ icon: '⚖️', label: 'Weight Trend', value: sign + displayDiff, sub: 'over ' + weighIns.length + ' check-ins', subColor: weightColor });
    }

    // Mood average
    const moodScores = (moodLogs || []).filter(l => l.mood_score).map(l => l.mood_score);
    if (moodScores.length > 0) {
        const avgMoodScore = Math.round(moodScores.reduce((a, b) => a + b, 0) / moodScores.length * 10) / 10;
        const moodEmoji = avgMoodScore >= 8 ? '😊' : avgMoodScore >= 6 ? '🙂' : avgMoodScore >= 4 ? '😐' : '😔';
        rows.push({ icon: moodEmoji, label: 'Avg Mood', value: avgMoodScore + '/10', sub: moodScores.length + ' check-ins this week', subColor: '#ec4899' });
    }

    if (rows.length === 0) {
        container.innerHTML = '<div style="text-align: center; padding: 20px; color: var(--text-muted); font-size: 0.85rem;">Connect a tracker and log mood check-ins to see your recovery highlights here.</div>';
        return;
    }

    container.innerHTML = rows.map((r, i) =>
        '<div style="display: flex; align-items: center; gap: 14px; padding: 12px 0;' + (i < rows.length - 1 ? ' border-bottom: 1px solid #f1f5f9;' : '') + '">'
        + '<div style="width: 40px; height: 40px; background: #f8fafc; border-radius: 12px; display: flex; align-items: center; justify-content: center; font-size: 1.2rem; flex-shrink: 0;">' + r.icon + '</div>'
        + '<div style="flex: 1; min-width: 0;">'
        + '<div style="font-size: 0.8rem; color: var(--text-muted); font-weight: 600;">' + r.label + '</div>'
        + '<div style="font-size: 1.05rem; font-weight: 800; color: var(--text-main);">' + r.value + '</div>'
        + '</div>'
        + '<div style="font-size: 0.75rem; font-weight: 700; color: ' + r.subColor + '; text-align: right; max-width: 120px;">' + r.sub + '</div>'
        + '</div>'
    ).join('');
}

async function loadMovementWeeklyMetrics() {
    try {
        if (!window.currentUser) return;
        const userId = window.currentUser.id;

        const today = new Date();
        const sevenDaysAgo = new Date(today);
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

        const startDate = getLocalDateString(sevenDaysAgo);
        const endDate = getLocalDateString(today);

        // Fetch workouts for last 7 days (include created_at for session grouping)
        const [workoutsResult, activitiesResult] = await Promise.allSettled([
            window.supabaseClient
                .from('workouts')
                .select('workout_date, exercise_name, set_number, reps, weight_kg, created_at')
                .eq('user_id', userId)
                .eq('workout_type', 'history')
                .gte('workout_date', startDate)
                .lte('workout_date', endDate)
                .order('created_at', { ascending: true }),
            window.supabaseClient
                .from('activity_logs')
                .select('activity_date, activity_type, activity_label, duration_minutes, estimated_calories')
                .eq('user_id', userId)
                .gte('activity_date', startDate)
                .lte('activity_date', endDate)
                .order('activity_date', { ascending: true })
        ]);

        const workouts = workoutsResult.status === 'fulfilled' && !workoutsResult.value.error ? workoutsResult.value.data || [] : [];
        const activities = activitiesResult.status === 'fulfilled' && !activitiesResult.value.error ? activitiesResult.value.data || [] : [];

        // Calculate metrics - count individual workout sessions, not just unique dates
        // Group sets into sessions: sets created within 5 minutes of each other = 1 session
        const exerciseNames = new Set();
        const allActiveDates = new Set();
        const workoutDates = new Set();
        let totalSessions = 0;

        if (workouts.length > 0) {
            // Sort by created_at and group into sessions
            const sorted = [...workouts].sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
            let sessionCount = 1;
            let lastCreatedAt = new Date(sorted[0].created_at || 0);

            sorted.forEach((w, idx) => {
                if (w.workout_date) {
                    workoutDates.add(w.workout_date);
                    allActiveDates.add(w.workout_date);
                }
                if (w.exercise_name) exerciseNames.add(w.exercise_name);

                if (idx > 0 && w.created_at) {
                    const current = new Date(w.created_at);
                    const diffMinutes = (current - lastCreatedAt) / (1000 * 60);
                    // If more than 30 minutes gap between sets, it's a new session
                    if (diffMinutes > 30) {
                        sessionCount++;
                    }
                    lastCreatedAt = current;
                }
            });

            totalSessions = sessionCount;
        }

        // Fallback: if created_at wasn't available, use unique dates
        if (totalSessions === 0 && workoutDates.size > 0) {
            totalSessions = workoutDates.size;
        }

        activities.forEach(a => {
            if (a.activity_date) allActiveDates.add(a.activity_date);
        });

        const totalExercises = exerciseNames.size;
        const activeDays = allActiveDates.size;

        updateElement('mvmt-weekly-workouts', totalSessions);
        updateElement('mvmt-weekly-exercises', totalExercises);
        updateElement('mvmt-weekly-active-days', activeDays);

        // Build daily breakdown
        const breakdownContainer = document.getElementById('mvmt-weekly-daily-breakdown');
        if (breakdownContainer) {
            let html = '';
            for (let i = 6; i >= 0; i--) {
                const day = new Date(today);
                day.setDate(day.getDate() - i);
                const dateStr = getLocalDateString(day);
                const dayName = day.toLocaleDateString('en-US', { weekday: 'short' });

                const dayWorkouts = workouts.filter(w => w.workout_date === dateStr);
                const dayActivities = activities.filter(a => a.activity_date === dateStr);

                const dayExercises = [...new Set(dayWorkouts.map(w => w.exercise_name).filter(Boolean))];
                const dayActivityLabels = dayActivities.map(a => a.activity_label || a.activity_type).filter(Boolean);

                const hasActivity = dayWorkouts.length > 0 || dayActivities.length > 0;
                const totalSets = dayWorkouts.length;

                let rightLabel = 'Rest';
                if (totalSets > 0 && dayActivityLabels.length > 0) {
                    rightLabel = totalSets + ' sets + ' + dayActivityLabels[0];
                } else if (totalSets > 0) {
                    rightLabel = totalSets + ' sets';
                } else if (dayActivityLabels.length > 0) {
                    rightLabel = dayActivityLabels[0];
                }

                html += `
                    <div class="weekly-day-item">
                        <div class="weekly-day-header">
                            <span class="weekly-day-name">${dayName}</span>
                            <span class="weekly-day-calories">${rightLabel}</span>
                        </div>
                        <div class="progress-bar-small">
                            <div class="progress-fill" style="width: ${hasActivity ? '100' : '0'}%; background: ${hasActivity ? '#6366f1' : '#e5e7eb'};"></div>
                        </div>
                    </div>
                `;
            }
            breakdownContainer.innerHTML = html;
        }
    } catch (error) {
        console.error('Error in loadMovementWeeklyMetrics:', error);
    }
}

async function loadMovementMultiWeekData(numWeeks) {
    numWeeks = numWeeks || 4;
    try {
        if (!window.currentUser) return;
        const userId = window.currentUser.id;

        // Update nav buttons
        document.querySelectorAll('#mvmt-multi-week-nav button').forEach(btn => {
            btn.classList.remove('active');
            if (btn.textContent.includes(numWeeks)) btn.classList.add('active');
        });

        const today = new Date();
        const startDate = new Date(today);
        startDate.setDate(startDate.getDate() - (numWeeks * 7));
        const startDateStr = getLocalDateString(startDate);

        const [workoutsResult, activitiesResult] = await Promise.allSettled([
            window.supabaseClient
                .from('workouts')
                .select('workout_date, exercise_name, set_number, reps, weight_kg, created_at')
                .eq('user_id', userId)
                .eq('workout_type', 'history')
                .gte('workout_date', startDateStr)
                .order('created_at', { ascending: true }),
            window.supabaseClient
                .from('activity_logs')
                .select('activity_date, duration_minutes, estimated_calories')
                .eq('user_id', userId)
                .gte('activity_date', startDateStr)
                .order('activity_date', { ascending: true })
        ]);

        const workouts = workoutsResult.status === 'fulfilled' && !workoutsResult.value.error ? workoutsResult.value.data || [] : [];
        const activities = activitiesResult.status === 'fulfilled' && !activitiesResult.value.error ? activitiesResult.value.data || [] : [];

        // Helper: count workout sessions by grouping sets with created_at within 30 min
        function countWorkoutSessions(workoutRows) {
            if (workoutRows.length === 0) return 0;
            const sorted = [...workoutRows].sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
            let sessions = 1;
            let lastTime = new Date(sorted[0].created_at || 0);
            for (let i = 1; i < sorted.length; i++) {
                if (sorted[i].created_at) {
                    const current = new Date(sorted[i].created_at);
                    if ((current - lastTime) / (1000 * 60) > 30) sessions++;
                    lastTime = current;
                }
            }
            return sessions;
        }

        // Group by week
        const weeks = [];
        for (let w = 0; w < numWeeks; w++) {
            const weekStart = new Date(today);
            weekStart.setDate(weekStart.getDate() - ((numWeeks - 1 - w) * 7 + 6));
            const weekEnd = new Date(weekStart);
            weekEnd.setDate(weekEnd.getDate() + 6);

            const weekStartStr = getLocalDateString(weekStart);
            const weekEndStr = getLocalDateString(weekEnd);

            const weekWorkouts = workouts.filter(d => d.workout_date >= weekStartStr && d.workout_date <= weekEndStr);
            const weekActivities = activities.filter(a => a.activity_date >= weekStartStr && a.activity_date <= weekEndStr);

            const workoutDateSet = new Set(weekWorkouts.map(r => r.workout_date).filter(Boolean));
            const activityDateSet = new Set(weekActivities.map(a => a.activity_date).filter(Boolean));
            const allDates = new Set([...workoutDateSet, ...activityDateSet]);

            // Count actual workout sessions (not just unique dates)
            const weekSessions = countWorkoutSessions(weekWorkouts);

            const totalSets = weekWorkouts.length;
            const totalVolume = weekWorkouts.reduce((sum, r) => {
                return sum + ((parseFloat(r.weight_kg) || 0) * (parseInt(r.reps) || 0));
            }, 0);

            const activityMinutes = weekActivities.reduce((sum, a) => sum + (a.duration_minutes || 0), 0);
            const workoutMinutes = totalSets * 2;

            weeks.push({
                label: 'Wk ' + (w + 1),
                sessions: weekSessions || workoutDateSet.size,
                totalSets: totalSets,
                totalVolume: Math.round(totalVolume),
                activeMinutes: activityMinutes + workoutMinutes,
                activeDays: allDates.size
            });
        }

        renderMovementMultiWeekUI(weeks);
    } catch (err) {
        console.error('Error in loadMovementMultiWeekData:', err);
    }
}

function renderMovementMultiWeekUI(weeks) {
    const container = document.getElementById('mvmt-multi-week-sparklines');
    const compareGrid = document.getElementById('mvmt-week-compare-grid');
    if (!container) return;

    if (!weeks || weeks.length === 0 || weeks.every(w => w.sessions === 0)) {
        container.innerHTML = '<p style="text-align: center; color: var(--text-muted); padding: 20px 0; font-size: 0.85rem;">Log workouts for at least 2 weeks to see trends</p>';
        if (compareGrid) compareGrid.innerHTML = '';
        return;
    }

    const metrics = [
        { key: 'sessions', label: 'Sessions', color: '#6366f1', suffix: '' },
        { key: 'totalSets', label: 'Sets', color: '#3b82f6', suffix: '' },
        { key: 'totalVolume', label: 'Volume', color: '#f59e0b', suffix: 'kg' },
        { key: 'activeMinutes', label: 'Minutes', color: '#ef4444', suffix: '' }
    ];

    let html = '';
    metrics.forEach(metric => {
        const values = weeks.map(w => w[metric.key]);
        const max = Math.max(...values, 1);
        const minPositive = values.filter(v => v > 0);
        const min = minPositive.length > 0 ? Math.min(...minPositive) : 0;
        const current = values[values.length - 1];
        const previous = values.length >= 2 ? values[values.length - 2] : current;

        let trendClass = 'neutral';
        let trendText = '--';
        if (previous > 0 && current > 0) {
            const pctChange = Math.round(((current - previous) / previous) * 100);
            if (pctChange > 2) { trendClass = 'up'; trendText = '+' + pctChange + '%'; }
            else if (pctChange < -2) { trendClass = 'down'; trendText = pctChange + '%'; }
            else { trendText = '~0%'; }
        }

        const svgWidth = 120;
        const svgHeight = 30;
        const padding = 4;
        const points = values.map((v, i) => {
            const x = padding + (i / (values.length - 1 || 1)) * (svgWidth - padding * 2);
            const y = max > min ? svgHeight - padding - ((v - min) / (max - min)) * (svgHeight - padding * 2) : svgHeight / 2;
            return x + ',' + y;
        }).join(' ');

        const displayValue = metric.key === 'totalVolume' && current >= 1000
            ? (Math.round(current / 100) / 10) + 'k'
            : current;

        html += '<div class="sparkline-row">';
        html += '<div class="sparkline-label">' + metric.label + '</div>';
        html += '<svg class="sparkline-svg" viewBox="0 0 ' + svgWidth + ' ' + svgHeight + '">';
        html += '<polyline points="' + points + '" fill="none" stroke="' + metric.color + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
        values.forEach((v, i) => {
            const x = padding + (i / (values.length - 1 || 1)) * (svgWidth - padding * 2);
            const y = max > min ? svgHeight - padding - ((v - min) / (max - min)) * (svgHeight - padding * 2) : svgHeight / 2;
            html += '<circle cx="' + x + '" cy="' + y + '" r="3" fill="' + metric.color + '" opacity="' + (i === values.length - 1 ? 1 : 0.4) + '"/>';
        });
        html += '</svg>';
        html += '<div class="sparkline-value">' + displayValue + metric.suffix + '</div>';
        html += '<div class="sparkline-trend ' + trendClass + '">' + trendText + '</div>';
        html += '</div>';
    });

    container.innerHTML = html;

    if (compareGrid && weeks.length >= 2) {
        const thisWeek = weeks[weeks.length - 1];
        const lastWeek = weeks[weeks.length - 2];

        compareGrid.innerHTML = ''
            + '<div class="week-compare-stat">'
            + '    <div class="stat-value">' + thisWeek.sessions + '</div>'
            + '    <div class="stat-label">Sessions (This Week)</div>'
            + '</div>'
            + '<div class="week-compare-stat">'
            + '    <div class="stat-value">' + lastWeek.sessions + '</div>'
            + '    <div class="stat-label">Sessions (Last Week)</div>'
            + '</div>'
            + '<div class="week-compare-stat">'
            + '    <div class="stat-value">' + thisWeek.activeDays + '/7</div>'
            + '    <div class="stat-label">Active Days (This Week)</div>'
            + '</div>'
            + '<div class="week-compare-stat">'
            + '    <div class="stat-value">' + lastWeek.activeDays + '/7</div>'
            + '    <div class="stat-label">Active Days (Last Week)</div>'
            + '</div>';
    }
}

async function loadMovementWorkoutJournal() {
    try {
        if (!window.currentUser) return;
        const userId = window.currentUser.id;

        const today = new Date();
        const sevenDaysAgo = new Date(today);
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
        const startDate = getLocalDateString(sevenDaysAgo);
        const endDate = getLocalDateString(today);

        const [workoutsResult, activitiesResult] = await Promise.allSettled([
            window.supabaseClient
                .from('workouts')
                .select('workout_date, exercise_name, set_number, reps, weight_kg, created_at')
                .eq('user_id', userId)
                .eq('workout_type', 'history')
                .gte('workout_date', startDate)
                .lte('workout_date', endDate)
                .order('created_at', { ascending: false }),
            window.supabaseClient
                .from('activity_logs')
                .select('activity_date, activity_type, activity_label, duration_minutes, estimated_calories')
                .eq('user_id', userId)
                .gte('activity_date', startDate)
                .lte('activity_date', endDate)
                .order('activity_date', { ascending: false })
        ]);

        const workouts = workoutsResult.status === 'fulfilled' && !workoutsResult.value.error ? workoutsResult.value.data || [] : [];
        const activities = activitiesResult.status === 'fulfilled' && !activitiesResult.value.error ? activitiesResult.value.data || [] : [];

        const container = document.getElementById('mvmt-workout-journal-timeline');
        if (!container) return;

        // Group by session: sets within 30 min of each other = 1 session
        const sessions = [];
        if (workouts.length > 0) {
            const sorted = [...workouts].sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
            let currentSession = { date: sorted[0].workout_date, created_at: sorted[0].created_at, sets: [sorted[0]] };

            for (let i = 1; i < sorted.length; i++) {
                const w = sorted[i];
                const prevTime = new Date(currentSession.sets[currentSession.sets.length - 1].created_at || 0);
                const currTime = new Date(w.created_at || 0);
                const diffMin = (currTime - prevTime) / (1000 * 60);

                if (diffMin > 30 || w.workout_date !== currentSession.date) {
                    sessions.push(currentSession);
                    currentSession = { date: w.workout_date, created_at: w.created_at, sets: [w] };
                } else {
                    currentSession.sets.push(w);
                }
            }
            sessions.push(currentSession);
        }

        // Also group activities by date
        const activitiesByDate = {};
        activities.forEach(a => {
            if (!a.activity_date) return;
            if (!activitiesByDate[a.activity_date]) activitiesByDate[a.activity_date] = [];
            activitiesByDate[a.activity_date].push(a);
        });

        // Build journal entries: each session is a separate entry, plus activity-only dates
        const journalEntries = [];

        // Add workout sessions
        sessions.forEach(session => {
            const exercises = {};
            session.sets.forEach(w => {
                if (!exercises[w.exercise_name]) {
                    exercises[w.exercise_name] = { name: w.exercise_name, sets: 0, bestWeight: 0, bestReps: 0, setList: [] };
                }
                var ex = exercises[w.exercise_name];
                ex.sets++;
                var weight = parseFloat(w.weight_kg) || 0;
                var reps = parseInt(w.reps) || 0;
                ex.setList.push({ set_number: w.set_number, reps: reps, weight_kg: weight, created_at: w.created_at });
                if (weight > ex.bestWeight) { ex.bestWeight = weight; ex.bestReps = reps; }
                else if (weight === ex.bestWeight && reps > ex.bestReps) { ex.bestReps = reps; }
            });
            journalEntries.push({
                date: session.date,
                created_at: session.created_at,
                sets: session.sets,
                exercises: Object.values(exercises),
                activities: activitiesByDate[session.date] || []
            });
            // Mark this date's activities as used
            delete activitiesByDate[session.date];
        });

        // Add activity-only dates (dates with activities but no workouts)
        Object.keys(activitiesByDate).forEach(dateStr => {
            journalEntries.push({
                date: dateStr,
                created_at: dateStr,
                exercises: [],
                activities: activitiesByDate[dateStr]
            });
        });

        // Sort by date descending, then by created_at descending
        journalEntries.sort((a, b) => {
            if (a.date !== b.date) return new Date(b.date) - new Date(a.date);
            return new Date(b.created_at || 0) - new Date(a.created_at || 0);
        });

        if (journalEntries.length === 0) {
            container.innerHTML = '<p style="text-align: center; color: var(--text-muted); padding: 12px 0; font-size: 0.85rem;">No workouts logged this week</p>';
            return;
        }

        // Expose journal entries so the detail view can look up a tapped card's
        // full set-by-set data without re-querying Supabase.
        window._journalWorkoutSessions = journalEntries;

        var html = '';
        journalEntries.forEach(function(entry, idx) {
            var date = new Date(entry.date + 'T12:00:00');
            var dayName = date.toLocaleDateString('en-US', { weekday: 'short' });
            var dayNum = date.getDate();
            var exercises = entry.exercises;
            var acts = entry.activities;
            var hasWorkout = exercises.length > 0;

            var detailsHtml = '';
            exercises.forEach(function(ex) {
                var weightInfo = ex.bestWeight > 0 ? ex.bestWeight + 'kg x ' + ex.bestReps : ex.bestReps + ' reps';
                detailsHtml += '<div style="background: #ededff; color: #4338ca; padding: 6px 12px; border-radius: 10px; font-size: 0.8rem; font-weight: 600;">'
                    + ex.name + ' <span style="opacity:0.6; font-weight: 500;">(' + ex.sets + 's · ' + weightInfo + ')</span></div>';
            });

            acts.forEach(function(a) {
                var label = a.activity_label || a.activity_type;
                var mins = a.duration_minutes ? a.duration_minutes + 'min' : '';
                detailsHtml += '<div style="background: #ecfdf5; color: #16a34a; padding: 6px 12px; border-radius: 10px; font-size: 0.8rem; font-weight: 600;">'
                    + label + ' <span style="opacity:0.6; font-weight: 500;">' + mins + '</span></div>';
            });

            var totalSets = exercises.reduce(function(s, e) { return s + e.sets; }, 0);
            var totalExercises = exercises.length;
            var summaryParts = [];
            if (totalExercises > 0) summaryParts.push(totalExercises + ' exercise' + (totalExercises !== 1 ? 's' : '') + ' · ' + totalSets + ' sets');
            if (acts.length > 0) summaryParts.push(acts.length + ' activit' + (acts.length !== 1 ? 'ies' : 'y'));

            var clickAttrs = hasWorkout
                ? ' role="button" tabindex="0" onclick="openWorkoutJournalDetail(' + idx + ')" style="cursor: pointer; background: #fafafa; border-radius: 12px; padding: 14px 16px; border: 1px solid #f0f0f0; transition: transform 0.08s ease, box-shadow 0.12s ease;" ontouchstart="this.style.transform=\'scale(0.985)\'" ontouchend="this.style.transform=\'\'"'
                : ' style="background: #fafafa; border-radius: 12px; padding: 14px 16px; border: 1px solid #f0f0f0;"';

            var chevronHtml = hasWorkout
                ? '<div style="color: #cbd5e1; font-size: 1.3rem; font-weight: 700; line-height: 1; margin-left: 4px;">›</div>'
                : '';

            html += '<div' + clickAttrs + '>'
                + '<div style="display: flex; align-items: center; gap: 10px; margin-bottom: 10px;">'
                + '    <div style="background: #6366f1; color: white; width: 42px; height: 42px; border-radius: 10px; display: flex; flex-direction: column; align-items: center; justify-content: center; flex-shrink: 0;">'
                + '        <div style="font-size: 0.65rem; font-weight: 700; text-transform: uppercase; line-height: 1; opacity: 0.9;">' + dayName + '</div>'
                + '        <div style="font-size: 1.1rem; font-weight: 800; line-height: 1.1;">' + dayNum + '</div>'
                + '    </div>'
                + '    <div style="flex: 1; font-size: 0.82rem; color: var(--text-muted); font-weight: 600;">' + summaryParts.join(' · ') + '</div>'
                + chevronHtml
                + '</div>'
                + '<div style="display: flex; flex-wrap: wrap; gap: 6px;">'
                + detailsHtml
                + '</div>'
                + '</div>';
        });

        container.innerHTML = html;
    } catch (error) {
        console.error('Error in loadMovementWorkoutJournal:', error);
    }
}

function openWorkoutJournalDetail(idx) {
    try {
        var entry = (window._journalWorkoutSessions || [])[idx];
        if (!entry) return;

        var view = document.getElementById('view-workout-journal-detail');
        var titleEl = document.getElementById('journal-detail-title');
        var body = document.getElementById('journal-detail-body');
        if (!view || !body) return;

        var date = new Date(entry.date + 'T12:00:00');
        var dateLabel = date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
        if (titleEl) titleEl.innerText = dateLabel;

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

        var html = ''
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
                var repsStr = reps > 0 ? reps : '—';
                var volStr = vol > 0 ? Math.round(vol) : '—';
                return '<div style="display: grid; grid-template-columns: 40px 1fr 1fr 1fr; gap: 8px; padding: 8px 0; border-top: 1px solid #f1f5f9; font-size: 0.85rem;">'
                    +   '<div style="color: #94a3b8; font-weight: 700; text-align: center;">' + (s.set_number || '') + '</div>'
                    +   '<div style="text-align: center; color: var(--text-main); font-weight: 600;">' + repsStr + '</div>'
                    +   '<div style="text-align: center; color: var(--text-main); font-weight: 600;">' + kgStr + '</div>'
                    +   '<div style="text-align: center; color: #64748b; font-weight: 600;">' + volStr + '</div>'
                    + '</div>';
            }).join('');

            var metaBits = [ex.sets + ' set' + (ex.sets !== 1 ? 's' : '')];
            if (exMax > 0) metaBits.push('max ' + exMax + ' kg');
            if (exVolume > 0) metaBits.push('volume ' + Math.round(exVolume).toLocaleString() + ' kg');

            html += '<div style="background: white; border-radius: 16px; padding: 16px; margin-bottom: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.04); border: 1px solid #f1f5f9;">'
                +   '<div style="font-weight: 800; color: var(--text-main); font-size: 1rem;">' + ex.name + '</div>'
                +   '<div style="display: flex; gap: 10px; flex-wrap: wrap; font-size: 0.75rem; color: var(--text-muted); margin-top: 3px;">'
                +     metaBits.map(function(b) { return '<span>' + b + '</span>'; }).join('')
                +   '</div>'
                +   '<div style="display: grid; grid-template-columns: 40px 1fr 1fr 1fr; gap: 8px; margin-top: 12px; padding-bottom: 4px; font-size: 0.65rem; color: #94a3b8; font-weight: 800; text-transform: uppercase; text-align: center;">'
                +     '<div>Set</div><div>Reps</div><div>Weight</div><div>Vol</div>'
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
                    +   '<div style="color: var(--text-main); font-weight: 600;">' + label + '</div>'
                    +   '<div style="color: #64748b; font-weight: 600; font-size: 0.8rem;">' + meta + '</div>'
                    + '</div>';
            });
            html += '</div>';
        }

        body.innerHTML = html;
        body.scrollTop = 0;
        view.style.display = 'block';
        var bottomNav = document.querySelector('.bottom-nav');
        if (bottomNav) bottomNav.style.display = 'none';

        if (typeof pushNavigationState === 'function') {
            try { pushNavigationState('view-workout-journal-detail', function() { closeWorkoutJournalDetail(); }); } catch(e) {}
        }
    } catch (err) {
        console.error('Error opening workout journal detail:', err);
    }
}

function closeWorkoutJournalDetail() {
    var view = document.getElementById('view-workout-journal-detail');
    if (view) view.style.display = 'none';
    var bottomNav = document.querySelector('.bottom-nav');
    if (bottomNav) bottomNav.style.display = '';
}

async function loadMovementWorkoutPatterns() {
    try {
        if (!window.currentUser) return;
        var userId = window.currentUser.id;

        var today = new Date();
        var sevenDaysAgo = new Date(today);
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
        var startDate = getLocalDateString(sevenDaysAgo);
        var endDate = getLocalDateString(today);

        var [workoutsResult, activitiesResult] = await Promise.allSettled([
            window.supabaseClient
                .from('workouts')
                .select('workout_date, exercise_name, reps, weight_kg, set_number')
                .eq('user_id', userId)
                .eq('workout_type', 'history')
                .gte('workout_date', startDate)
                .lte('workout_date', endDate)
                .order('workout_date', { ascending: true }),
            window.supabaseClient
                .from('activity_logs')
                .select('activity_date, activity_type, duration_minutes')
                .eq('user_id', userId)
                .gte('activity_date', startDate)
                .lte('activity_date', endDate)
                .order('activity_date', { ascending: true })
        ]);

        var workouts = workoutsResult.status === 'fulfilled' && !workoutsResult.value.error ? workoutsResult.value.data || [] : [];
        var activities = activitiesResult.status === 'fulfilled' && !activitiesResult.value.error ? activitiesResult.value.data || [] : [];

        var insights = analyzeMovementPatterns(workouts, activities, today);
        renderMovementPatternInsights(insights);
    } catch (error) {
        console.error('Error in loadMovementWorkoutPatterns:', error);
    }
}

function analyzeMovementPatterns(workouts, activities, today) {
    var insights = [];

    var workoutDates = new Set(workouts.map(function(w) { return w.workout_date; }).filter(Boolean));
    var activityDates = new Set(activities.map(function(a) { return a.activity_date; }).filter(Boolean));
    var allDates = new Set([...workoutDates, ...activityDates]);

    if (allDates.size === 0) return insights;

    // 1. Training frequency
    var activeDays = allDates.size;
    var restDays = 7 - activeDays;
    if (activeDays >= 6) {
        insights.push({ icon: '⚡', text: 'You trained <strong>' + activeDays + ' out of 7 days</strong> this week. Consider adding a rest day for recovery.' });
    } else if (activeDays >= 4) {
        insights.push({ icon: '💪', text: '<strong>' + activeDays + ' active days</strong> this week with <strong>' + restDays + ' rest days</strong>. Great balance of training and recovery!' });
    } else if (activeDays >= 1) {
        insights.push({ icon: '📈', text: '<strong>' + activeDays + ' active day' + (activeDays !== 1 ? 's' : '') + '</strong> this week. Try to aim for 3-4 sessions for consistent progress.' });
    }

    // 2. Exercise variety
    var uniqueExercises = new Set(workouts.map(function(w) { return w.exercise_name; }).filter(Boolean));
    if (uniqueExercises.size >= 8) {
        insights.push({ icon: '🎯', text: '<strong>' + uniqueExercises.size + ' different exercises</strong> this week. Excellent variety across muscle groups!' });
    } else if (uniqueExercises.size >= 4) {
        insights.push({ icon: '🔄', text: '<strong>' + uniqueExercises.size + ' exercises</strong> in your rotation. Consider mixing in new movements for balanced development.' });
    } else if (uniqueExercises.size >= 1) {
        insights.push({ icon: '🎯', text: 'Only <strong>' + uniqueExercises.size + ' exercise' + (uniqueExercises.size !== 1 ? 's' : '') + '</strong> this week. Adding variety can help prevent plateaus.' });
    }

    // 3. Volume check
    var totalSets = workouts.length;
    var totalVolume = workouts.reduce(function(sum, w) {
        return sum + ((parseFloat(w.weight_kg) || 0) * (parseInt(w.reps) || 0));
    }, 0);
    if (totalVolume > 0) {
        var avgVolumePerSession = workoutDates.size > 0 ? Math.round(totalVolume / workoutDates.size) : 0;
        var volDisplay = totalVolume >= 1000 ? (Math.round(totalVolume / 100) / 10) + 'k' : totalVolume;
        insights.push({ icon: '🏋️', text: 'Total volume: <strong>' + volDisplay + ' kg</strong> across <strong>' + totalSets + ' sets</strong>.' + (avgVolumePerSession > 0 ? ' Averaging ' + avgVolumePerSession + ' kg per session.' : '') });
    }

    // 4. Consecutive rest days warning
    var maxConsecutiveRest = 0;
    var currentRestStreak = 0;
    for (var i = 6; i >= 0; i--) {
        var day = new Date(today);
        day.setDate(day.getDate() - i);
        var dateStr = getLocalDateString(day);
        if (allDates.has(dateStr)) {
            currentRestStreak = 0;
        } else {
            currentRestStreak++;
            maxConsecutiveRest = Math.max(maxConsecutiveRest, currentRestStreak);
        }
    }
    if (maxConsecutiveRest >= 3) {
        insights.push({ icon: '⏰', text: '<strong>' + maxConsecutiveRest + ' consecutive rest days</strong> detected. A short walk or stretch session can help maintain momentum.' });
    }

    // 5. Activity mix
    if (activities.length > 0 && workoutDates.size > 0) {
        insights.push({ icon: '🌟', text: 'Nice mix of <strong>structured workouts</strong> and <strong>activities</strong> this week. Cross-training supports overall fitness.' });
    }

    return insights.slice(0, 4);
}

function renderMovementPatternInsights(insights) {
    var container = document.getElementById('mvmt-workout-pattern-insights');
    if (!container) return;

    if (!insights || insights.length === 0) {
        container.innerHTML = '<p style="text-align: center; color: var(--text-muted); padding: 12px 0; font-size: 0.85rem;">Log more workouts to see patterns</p>';
        return;
    }

    var html = '';
    insights.forEach(function(insight) {
        html += '<div class="pattern-insight">'
            + '<div class="pattern-icon">' + insight.icon + '</div>'
            + '<div class="pattern-text">' + insight.text + '</div>'
            + '</div>';
    });
    container.innerHTML = html;
}

// --- 11. Macro Ratio Pie Chart ---
function updateMacroPieChart(dailyData) {
    const svg = document.getElementById('macro-pie-svg');
    const legend = document.getElementById('macro-pie-legend');
    if (!svg) return;

    const protein = dailyData?.total_protein_g || 0;
    const carbs = dailyData?.total_carbs_g || 0;
    const fat = dailyData?.total_fat_g || 0;

    // Convert to calories for ratio
    const proCal = protein * 4;
    const carbCal = carbs * 4;
    const fatCal = fat * 9;
    const totalCal = proCal + carbCal + fatCal;

    if (totalCal === 0) {
        svg.innerHTML = '<circle cx="60" cy="60" r="50" fill="#f3f4f6" stroke="none"/><text x="60" y="63" text-anchor="middle" font-size="10" fill="#9ca3af">No data</text>';
        return;
    }

    const proPct = Math.round((proCal / totalCal) * 100);
    const carbPct = Math.round((carbCal / totalCal) * 100);
    const fatPct = 100 - proPct - carbPct;

    // Build donut segments
    const segments = [
        { pct: proPct, color: '#3b82f6' },
        { pct: carbPct, color: '#f59e0b' },
        { pct: fatPct, color: '#ef4444' }
    ];

    const radius = 50;
    const cx = 60, cy = 60;
    const circumference = 2 * Math.PI * radius;
    let accumulatedOffset = 0;
    let svgContent = '';

    segments.forEach(seg => {
        const dashLen = (seg.pct / 100) * circumference;
        const dashGap = circumference - dashLen;
        const rotation = (accumulatedOffset / 100) * 360 - 90;
        svgContent += `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${seg.color}" stroke-width="20"
            stroke-dasharray="${dashLen} ${dashGap}"
            transform="rotate(${rotation} ${cx} ${cy})"/>`;
        accumulatedOffset += seg.pct;
    });

    // Inner white circle for donut hole
    svgContent += `<circle cx="${cx}" cy="${cy}" r="32" fill="white"/>`;
    // Center text
    svgContent += `<text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="10" font-weight="700" fill="var(--text-main)">${Math.round(totalCal)}</text>`;
    svgContent += `<text x="${cx}" y="${cy + 8}" text-anchor="middle" font-size="7" fill="var(--text-muted)">cal</text>`;

    svg.innerHTML = svgContent;

    // Update legend with target comparison
    if (legend) {
        const goalPro = dailyData?.protein_goal_g || 50;
        const goalCarb = dailyData?.carbs_goal_g || 250;
        const goalFat = dailyData?.fat_goal_g || 70;
        const goalProCal = goalPro * 4;
        const goalCarbCal = goalCarb * 4;
        const goalFatCal = goalFat * 9;
        const goalTotal = goalProCal + goalCarbCal + goalFatCal;
        const goalProPct = goalTotal > 0 ? Math.round((goalProCal / goalTotal) * 100) : 0;
        const goalCarbPct = goalTotal > 0 ? Math.round((goalCarbCal / goalTotal) * 100) : 0;
        const goalFatPct = goalTotal > 0 ? 100 - goalProPct - goalCarbPct : 0;

        legend.innerHTML = `
            <div class="macro-pie-legend-item"><span class="macro-legend-dot" style="background: #3b82f6;"></span><span class="macro-legend-label">Protein</span><span class="macro-legend-value">${proPct}% <span style="font-weight:400;color:var(--text-muted);font-size:0.72rem;">(goal ${goalProPct}%)</span></span></div>
            <div class="macro-pie-legend-item"><span class="macro-legend-dot" style="background: #f59e0b;"></span><span class="macro-legend-label">Carbs</span><span class="macro-legend-value">${carbPct}% <span style="font-weight:400;color:var(--text-muted);font-size:0.72rem;">(goal ${goalCarbPct}%)</span></span></div>
            <div class="macro-pie-legend-item"><span class="macro-legend-dot" style="background: #ef4444;"></span><span class="macro-legend-label">Fat</span><span class="macro-legend-value">${fatPct}% <span style="font-weight:400;color:var(--text-muted);font-size:0.72rem;">(goal ${goalFatPct}%)</span></span></div>
        `;
    }
}

// --- 12. Meal Prep Score ---
async function loadMealPrepScore() {
    try {
        const session = await window.authHelpers?.getSession();
        if (!session?.user) return;

        const today = new Date();
        const sevenDaysAgo = new Date(today);
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

        const { data: meals, error } = await window.supabaseClient
            .from('meal_logs')
            .select('meal_date, meal_type, photo_url, food_items, ai_confidence')
            .eq('user_id', window.currentUser.id)
            .gte('meal_date', getLocalDateString(sevenDaysAgo))
            .order('meal_date', { ascending: true });

        if (error) { console.error('Error loading meal prep data:', error); return; }
        renderMealPrepScore(meals || []);
    } catch (err) {
        console.error('Error in loadMealPrepScore:', err);
    }
}

function renderMealPrepScore(meals) {
    const circleEl = document.getElementById('prep-score-circle');
    const valueEl = document.getElementById('prep-score-value');
    const labelEl = document.getElementById('prep-score-label');
    const statsEl = document.getElementById('prep-stats');

    if (!meals || meals.length === 0) {
        if (valueEl) valueEl.textContent = '--';
        if (statsEl) statsEl.innerHTML = '<div class="prep-stat"><div class="prep-stat-value">0</div><div class="prep-stat-label">Total Meals</div></div>';
        return;
    }

    // Classify meals as home-cooked vs dining out
    // Home-cooked: has photo with high/medium confidence, or text-input meals
    // Dining out: meal type contains "dining" or food_items suggest restaurant
    let homeMeals = 0;
    let diningMeals = 0;

    meals.forEach(m => {
        const items = Array.isArray(m.food_items) ? m.food_items : [];
        const isDining = items.some(i =>
            (i.name || '').toLowerCase().match(/restaurant|takeout|take-out|delivery|uber|doordash|fast food|mcdonald|burger king|subway|starbucks|pizza hut|chipotle|panda express/)
        );
        if (isDining) diningMeals++;
        else homeMeals++;
    });

    const total = meals.length;
    const score = total > 0 ? Math.round((homeMeals / total) * 100) : 0;

    if (valueEl) valueEl.textContent = score;
    if (circleEl) {
        const circumference = 2 * Math.PI * 38;
        const offset = circumference * (1 - score / 100);
        circleEl.style.strokeDashoffset = offset;
    }
    if (labelEl) {
        if (score >= 80) labelEl.textContent = 'Amazing prep consistency!';
        else if (score >= 60) labelEl.textContent = 'Solid home cooking habit';
        else if (score >= 40) labelEl.textContent = 'Room to cook more at home';
        else labelEl.textContent = 'Try prepping a few meals this week';
    }

    // Group by day
    const daySet = new Set(meals.map(m => m.meal_date));

    if (statsEl) {
        statsEl.innerHTML = `
            <div class="prep-stat"><div class="prep-stat-value">${homeMeals}</div><div class="prep-stat-label">Home Meals</div></div>
            <div class="prep-stat"><div class="prep-stat-value">${diningMeals}</div><div class="prep-stat-label">Dining Out</div></div>
            <div class="prep-stat"><div class="prep-stat-value">${daySet.size}/7</div><div class="prep-stat-label">Days Active</div></div>
        `;
    }
}

// --- 13. Nutrition Badges ---
async function loadNutritionBadges() {
    try {
        const session = await window.authHelpers?.getSession();
        if (!session?.user) return;

        const userId = window.currentUser.id;
        const today = new Date();
        const thirtyDaysAgo = new Date(today);
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        // Get daily nutrition for last 30 days
        const { data: days, error } = await window.supabaseClient
            .from('daily_nutrition')
            .select('nutrition_date, total_calories, total_protein_g, total_carbs_g, total_fat_g, calorie_goal, protein_goal_g, carbs_goal_g, fat_goal_g')
            .eq('user_id', userId)
            .gte('nutrition_date', getLocalDateString(thirtyDaysAgo))
            .order('nutrition_date', { ascending: true });

        if (error) { console.error('Error loading badge data:', error); return; }

        // Get meal count
        const { count: mealCount } = await window.supabaseClient
            .from('meal_logs')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId);

        // Get micronutrient data
        const { data: mealMicros } = await window.supabaseClient
            .from('meal_logs')
            .select('meal_date, micronutrients')
            .eq('user_id', userId)
            .gte('meal_date', getLocalDateString(thirtyDaysAgo));

        renderNutritionBadges(days || [], mealCount || 0, mealMicros || []);
    } catch (err) {
        console.error('Error in loadNutritionBadges:', err);
    }
}

function renderNutritionBadges(days, mealCount, mealMicros) {
    const grid = document.getElementById('badges-grid');
    if (!grid) return;

    // Calculate streaks and achievements
    let proteinStreak = 0;
    let maxProteinStreak = 0;
    let balancedStreak = 0;
    let maxBalancedStreak = 0;
    let loggingStreak = 0;
    let maxLoggingStreak = 0;

    // Iron tracking
    let ironDays = 0;
    const ironByDate = {};
    (mealMicros || []).forEach(m => {
        if (m.micronutrients && m.micronutrients.iron) {
            ironByDate[m.meal_date] = (ironByDate[m.meal_date] || 0) + m.micronutrients.iron;
        }
    });
    Object.values(ironByDate).forEach(v => { if (v >= 14) ironDays++; }); // ~80% RDA

    const sortedDays = [...days].sort((a, b) => a.nutrition_date.localeCompare(b.nutrition_date));

    sortedDays.forEach(d => {
        if (d.total_calories > 0) {
            loggingStreak++;
            maxLoggingStreak = Math.max(maxLoggingStreak, loggingStreak);
        } else {
            loggingStreak = 0;
        }

        const proGoal = d.protein_goal_g || 50;
        if (d.total_protein_g >= proGoal * 0.9) {
            proteinStreak++;
            maxProteinStreak = Math.max(maxProteinStreak, proteinStreak);
        } else {
            proteinStreak = 0;
        }

        // Balanced = all macros within 15%
        const calOk = d.calorie_goal > 0 && Math.abs(d.total_calories - d.calorie_goal) / d.calorie_goal < 0.15;
        const proOk = proGoal > 0 && Math.abs(d.total_protein_g - proGoal) / proGoal < 0.15;
        const carbGoal = d.carbs_goal_g || 250;
        const carbOk = carbGoal > 0 && Math.abs(d.total_carbs_g - carbGoal) / carbGoal < 0.15;
        if (calOk && proOk && carbOk) {
            balancedStreak++;
            maxBalancedStreak = Math.max(maxBalancedStreak, balancedStreak);
        } else {
            balancedStreak = 0;
        }
    });

    // Define badges
    const badges = [
        { icon: '&#x1F525;', name: 'First Flame', desc: 'Log meals 3 days in a row', target: 3, current: maxLoggingStreak, earned: maxLoggingStreak >= 3 },
        { icon: '&#x1F4AA;', name: 'Protein Pro', desc: 'Hit protein goal 7 days', target: 7, current: maxProteinStreak, earned: maxProteinStreak >= 7 },
        { icon: '&#x2696;&#xFE0F;', name: 'Balanced Week', desc: 'All macros within 15% for 7 days', target: 7, current: maxBalancedStreak, earned: maxBalancedStreak >= 7 },
        { icon: '&#x1FA78;', name: 'Iron Warrior', desc: 'Hit iron RDA 7 days', target: 7, current: ironDays, earned: ironDays >= 7 },
        { icon: '&#x1F4F8;', name: 'Snap Happy', desc: 'Log 50 meals', target: 50, current: Math.min(mealCount, 50), earned: mealCount >= 50 },
        { icon: '&#x1F451;', name: 'Legend', desc: 'Log meals 30 days straight', target: 30, current: maxLoggingStreak, earned: maxLoggingStreak >= 30 }
    ];

    grid.innerHTML = badges.map(b => {
        const progress = b.target > 0 ? Math.min(100, Math.round((b.current / b.target) * 100)) : 0;
        const stateClass = b.earned ? 'earned' : (b.current > 0 ? '' : 'locked');
        return `
            <div class="badge-item ${stateClass}">
                <div class="badge-icon">${b.earned ? b.icon : '&#x1F512;'}</div>
                <div class="badge-name">${b.name}</div>
                <div class="badge-progress">${b.earned ? 'Earned!' : `${b.current}/${b.target}`}</div>
            </div>
        `;
    }).join('');
}

// --- 14. Social Meal Comparison ---
async function loadSocialComparison() {
    try {
        const session = await window.authHelpers?.getSession();
        if (!session?.user) return;

        const today = new Date();
        const sevenDaysAgo = new Date(today);
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

        // Get this user's averages
        const { data: myDays, error } = await window.supabaseClient
            .from('daily_nutrition')
            .select('total_calories, total_protein_g, total_carbs_g, total_fat_g, calorie_goal')
            .eq('user_id', window.currentUser.id)
            .gte('nutrition_date', getLocalDateString(sevenDaysAgo));

        if (error) { console.error('Error loading social comparison:', error); return; }

        const myData = (myDays || []).filter(d => d.total_calories > 0);
        if (myData.length < 2) {
            const container = document.getElementById('social-compare-content');
            if (container) container.innerHTML = '<p style="text-align: center; color: var(--text-muted); padding: 12px 0; font-size: 0.85rem;">Log at least 2 days to see how you compare</p>';
            return;
        }

        const myAvgCal = Math.round(myData.reduce((s, d) => s + d.total_calories, 0) / myData.length);
        const myAvgPro = Math.round(myData.reduce((s, d) => s + d.total_protein_g, 0) / myData.length);
        const myGoal = myData[0]?.calorie_goal || 2000;
        const myConsistency = myData.length; // Days logged out of 7

        // Get anonymized community averages (all users, last 7 days)
        const { data: communityData, error: commError } = await window.supabaseClient
            .from('daily_nutrition')
            .select('total_calories, total_protein_g')
            .gte('nutrition_date', getLocalDateString(sevenDaysAgo))
            .gt('total_calories', 0);

        if (commError) {
            console.error('Error loading community data:', commError);
            renderSocialFallback(myAvgCal, myAvgPro, myConsistency);
            return;
        }

        const community = communityData || [];
        if (community.length < 5) {
            renderSocialFallback(myAvgCal, myAvgPro, myConsistency);
            return;
        }

        // Calculate percentiles
        const allCals = community.map(d => d.total_calories).sort((a, b) => a - b);
        const allPro = community.map(d => d.total_protein_g).sort((a, b) => a - b);

        const calPercentile = Math.round((allCals.filter(c => c <= myAvgCal).length / allCals.length) * 100);
        const proPercentile = Math.round((allPro.filter(p => p <= myAvgPro).length / allPro.length) * 100);
        const consistencyPercentile = Math.min(100, Math.round((myConsistency / 7) * 100));

        // Goal adherence
        const goalAdherence = myGoal > 0 ? Math.round((1 - Math.abs(myAvgCal - myGoal) / myGoal) * 100) : 50;

        renderSocialComparison(proPercentile, consistencyPercentile, goalAdherence);
    } catch (err) {
        console.error('Error in loadSocialComparison:', err);
    }
}

function renderSocialFallback(avgCal, avgPro, consistency) {
    // Fallback when not enough community data — show personal stats as percentile estimates
    const proPercentile = Math.min(95, Math.max(20, Math.round(avgPro / 0.8)));
    const consistencyPercentile = Math.round((consistency / 7) * 100);
    const goalPercentile = 50;
    renderSocialComparison(proPercentile, consistencyPercentile, goalPercentile);
}

function renderSocialComparison(proteinPct, consistencyPct, goalPct) {
    const container = document.getElementById('social-compare-content');
    if (!container) return;

    const stats = [
        { label: 'Protein', pct: Math.min(99, Math.max(1, proteinPct)), desc: 'intake vs community' },
        { label: 'Logging', pct: Math.min(99, Math.max(1, consistencyPct)), desc: 'consistency' },
        { label: 'On Goal', pct: Math.min(99, Math.max(1, goalPct)), desc: 'adherence' }
    ];

    container.innerHTML = stats.map(s => `
        <div class="social-stat-row">
            <div class="social-stat-label">${s.label}</div>
            <div class="social-bar-bg"><div class="social-bar-fill" style="width: ${s.pct}%;"></div></div>
            <div class="social-percentile">Top ${100 - s.pct}%</div>
        </div>
    `).join('') + '<p style="text-align: center; font-size: 0.68rem; color: #9333ea; margin: 10px 0 0 0;">Based on anonymous, aggregated data from all users</p>';
}

// --- Master function to load all enhanced nutrition features ---
async function loadEnhancedNutritionFeatures() {
    try {
        // Load features in parallel for speed
        // Weekly trends, meal patterns, meal journal are now loaded on-demand from Weekly Trends page
        await Promise.allSettled([
            loadStreakData(),
            loadMicronutrientInsights()
        ]);
        // Synchronous features (use already-loaded data)
        initHydrationTracker();
    } catch (err) {
        console.error('Error loading enhanced nutrition features:', err);
    }
}

function syncNativeNutritionWidget(dailyData, mealsData) {
    try {
        const data = dailyData || {};
        const nativeRanges = getNativeNutritionRanges(data, mealsData || []);
        const dayRange = nativeRanges.day || {};
        const snapshot = {
            date: typeof getLocalDateString === 'function' ? getLocalDateString() : new Date().toISOString().slice(0, 10),
            selectedRange: normalizeNutritionSummaryRange(activeNutritionSummaryRange),
            calories: dayRange.calories || parseFloat(data.total_calories) || 0,
            calorieGoal: dayRange.calorieGoal || parseFloat(data.calorie_goal) || 2000,
            protein: dayRange.protein || parseFloat(data.total_protein_g) || 0,
            proteinGoal: dayRange.proteinGoal || parseFloat(data.protein_goal_g) || 50,
            carbs: dayRange.carbs || parseFloat(data.total_carbs_g) || 0,
            carbsGoal: dayRange.carbsGoal || parseFloat(data.carbs_goal_g) || 250,
            fat: dayRange.fat || parseFloat(data.total_fat_g) || 0,
            fatGoal: dayRange.fatGoal || parseFloat(data.fat_goal_g) || 70,
            mealCount: Array.isArray(mealsData) ? mealsData.length : (parseInt(data.meal_count, 10) || 0),
            ranges: nativeRanges,
            rangesJson: JSON.stringify(nativeRanges),
            updatedAt: Date.now()
        };

        if (window.NativePermissions && typeof window.NativePermissions.setNutritionWidgetData === 'function') {
            window.NativePermissions.setNutritionWidgetData(JSON.stringify(snapshot));
        }

        const capPlugin = window.Capacitor
            && window.Capacitor.Plugins
            && window.Capacitor.Plugins.BalanceNutritionWidget;
        if (capPlugin && typeof capPlugin.saveSnapshot === 'function') {
            const result = capPlugin.saveSnapshot(snapshot);
            if (result && typeof result.catch === 'function') {
                result.catch(function(err) { console.warn('iOS nutrition widget sync failed:', err); });
            }
        }
    } catch (err) {
        console.warn('Native nutrition widget sync failed:', err);
    }
}

// Update nutrition UI with data
function updateNutritionUI(dailyData, mealsData) {
    const defaults = {
        total_calories: 0,
        total_protein_g: 0,
        total_carbs_g: 0,
        total_fat_g: 0,
        total_fiber_g: 0,
        calorie_goal: 2000,
        protein_goal_g: 50,
        carbs_goal_g: 250,
        fat_goal_g: 70
    };

    const data = dailyData || defaults;
    _lastNutritionDailyData = data;
    _lastNutritionMealsData = mealsData || [];
    const activeSummary = getActiveNutritionSummary(data, mealsData || []);
    const caloriesForRange = parseFloat(activeSummary.calories) || 0;
    const calorieGoal = parseFloat(activeSummary.calorieGoal) || defaults.calorie_goal;
    const remainingCalories = Math.round(calorieGoal - caloriesForRange);
    const mealCount = Array.isArray(mealsData)
        ? mealsData.length
        : (parseInt(data.meal_count, 10) || 0);

    syncNutritionRangeControls();

    // Update period labels
    updateElement('widget-nutrition-title', activeSummary.title || 'Today');
    updateElement('widget-period-date', activeSummary.dateLabel || 'Today');
    updateElement('tracker-nutrition-title', activeSummary.trackerTitle || 'Daily Nutrition Tracker');
    updateElement('tracker-period-date', activeSummary.dateLabel || 'Today');
    updateElement('tracker-period-remaining', `${Math.abs(remainingCalories).toLocaleString()} kcal ${remainingCalories >= 0 ? 'left' : 'over'}${activeSummary.key === 'day' ? '' : `, ${activeSummary.subtitle}`}`);

    // Update widget (dashboard)
    updateElement('widget-calories-current', Math.round(caloriesForRange).toLocaleString());
    updateElement('widget-calories-goal', Math.round(calorieGoal || 2000).toLocaleString());
    updateElement('widget-calories-remaining', Math.abs(remainingCalories).toLocaleString());
    updateElement('widget-calories-status-label', remainingCalories >= 0 ? 'kcal left' : 'kcal over');
    updateElement('widget-meal-count', activeSummary.countLabel || (mealCount + ' meal' + (mealCount === 1 ? '' : 's')));
    updateElement('widget-protein', Math.round(activeSummary.protein || 0).toLocaleString());
    updateElement('widget-protein-goal', Math.round(activeSummary.proteinGoal || 50).toLocaleString());
    updateElement('widget-carbs', Math.round(activeSummary.carbs || 0).toLocaleString());
    updateElement('widget-carbs-goal', Math.round(activeSummary.carbsGoal || 250).toLocaleString());
    updateElement('widget-fat', Math.round(activeSummary.fat || 0).toLocaleString());
    updateElement('widget-fat-goal', Math.round(activeSummary.fatGoal || 70).toLocaleString());

    // Update progress bars (widget)
    updateProgressBar('widget-calories-bar', activeSummary.calories, activeSummary.calorieGoal || 2000);
    updateProgressBar('widget-protein-bar', activeSummary.protein, activeSummary.proteinGoal || 50);
    updateProgressBar('widget-carbs-bar', activeSummary.carbs, activeSummary.carbsGoal || 250);
    updateProgressBar('widget-fat-bar', activeSummary.fat, activeSummary.fatGoal || 70);

    // Update tracker (full view)
    updateElement('tracker-calories-current', Math.round(activeSummary.calories || 0).toLocaleString());
    updateElement('tracker-calories-goal', Math.round(activeSummary.calorieGoal || 2000).toLocaleString());
    updateElement('tracker-protein', Math.round(activeSummary.protein || 0).toLocaleString());
    updateElement('tracker-protein-goal', Math.round(activeSummary.proteinGoal || 50).toLocaleString());
    updateElement('tracker-carbs', Math.round(activeSummary.carbs || 0).toLocaleString());
    updateElement('tracker-carbs-goal', Math.round(activeSummary.carbsGoal || 250).toLocaleString());
    updateElement('tracker-fat', Math.round(activeSummary.fat || 0).toLocaleString());
    updateElement('tracker-fat-goal', Math.round(activeSummary.fatGoal || 70).toLocaleString());
    updateElement('tracker-fiber', Math.round(activeSummary.fiber || 0).toLocaleString());
    const fiberGoal = parseFloat(localStorage.getItem('customFiberGoal')) || 25;
    updateElement('tracker-fiber-goal', Math.round(activeSummary.fiberGoal || fiberGoal).toLocaleString());

    // Update progress bars (tracker)
    updateProgressBar('tracker-protein-bar', activeSummary.protein, activeSummary.proteinGoal || 50);
    updateProgressBar('tracker-carbs-bar', activeSummary.carbs, activeSummary.carbsGoal || 250);
    updateProgressBar('tracker-fat-bar', activeSummary.fat, activeSummary.fatGoal || 70);
    updateProgressBar('tracker-fiber-bar', activeSummary.fiber, activeSummary.fiberGoal || fiberGoal);

    // Update circular progress (tri-color macro ring)
    updateCircularProgress(
        activeSummary.calories,
        activeSummary.calorieGoal || 2000,
        activeSummary.protein,
        activeSummary.carbs,
        activeSummary.fat
    );

    // Update meals list
    renderMealsList(mealsData || []);

    // Update daily nutrition score
    updateNutritionScoreUI(data);

    syncNativeNutritionWidget(data, mealsData || []);
}

// Helper function to update element text
function updateElement(id, value) {
    const el = document.getElementById(id);
    if (el) {
        el.textContent = value;
    }
}

// Helper function to update progress bar
function updateProgressBar(id, current, goal) {
    const el = document.getElementById(id);
    if (el && goal > 0) {
        const percent = Math.min((current / goal) * 100, 100);
        el.style.width = percent + '%';
    }
}

// Update circular progress (tri-color macro ring)
function updateCircularProgress(current, goal, proteinG, carbsG, fatG) {
    const svg = document.getElementById('calorie-circle-svg');
    if (!svg || !goal || goal <= 0) return;

    const radius = 90;
    const circumference = 2 * Math.PI * radius;
    const totalPercent = Math.min(current / goal, 1);
    const totalFill = totalPercent * circumference;

    // Convert macros to calories
    const proCal = (proteinG || 0) * 4;
    const carbCal = (carbsG || 0) * 4;
    const fatCal = (fatG || 0) * 9;
    const macroCal = proCal + carbCal + fatCal;

    // Calculate each segment's share of the filled arc
    let proFill = 0, carbFill = 0, fatFill = 0;
    if (macroCal > 0) {
        proFill = (proCal / macroCal) * totalFill;
        carbFill = (carbCal / macroCal) * totalFill;
        fatFill = (fatCal / macroCal) * totalFill;
    }

    // Clear existing progress circles (keep bg circle)
    const existingProgress = svg.querySelectorAll('.macro-ring-segment');
    existingProgress.forEach(el => el.remove());

    const segments = [
        { fill: proFill, color: '#3b82f6' },   // Protein - blue
        { fill: carbFill, color: '#f59e0b' },   // Carbs - amber
        { fill: fatFill, color: '#ef4444' }      // Fat - red
    ];

    let accumulatedAngle = -90; // Start from top
    segments.forEach(seg => {
        if (seg.fill <= 0) return;
        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('class', 'macro-ring-segment');
        circle.setAttribute('cx', '100');
        circle.setAttribute('cy', '100');
        circle.setAttribute('r', String(radius));
        circle.setAttribute('fill', 'none');
        circle.setAttribute('stroke', seg.color);
        circle.setAttribute('stroke-width', '12');
        circle.setAttribute('stroke-linecap', 'butt');
        circle.setAttribute('stroke-dasharray', `${seg.fill} ${circumference - seg.fill}`);
        circle.setAttribute('transform', `rotate(${accumulatedAngle} 100 100)`);
        circle.style.transition = 'stroke-dasharray 0.5s ease, transform 0.5s ease';
        svg.appendChild(circle);
        // Calculate rotation for next segment
        accumulatedAngle += (seg.fill / circumference) * 360;
    });

    // Update macro ring legend percentages
    if (macroCal > 0) {
        const proPct = Math.round((proCal / macroCal) * 100);
        const carbPct = Math.round((carbCal / macroCal) * 100);
        const fatPct = 100 - proPct - carbPct;
        updateElement('macro-ring-protein-pct', proPct + '%');
        updateElement('macro-ring-carbs-pct', carbPct + '%');
        updateElement('macro-ring-fat-pct', fatPct + '%');
    }
}

// Store meals data for popup access
let currentMealsList = [];

// Check if image URL is accessible (for debugging)
async function checkImageUrl(url) {
    if (!url || url === 'text-input') return { accessible: false, reason: 'no-url' };
    try {
        const response = await fetch(url, { method: 'HEAD', mode: 'no-cors' });
        // Note: no-cors mode always returns opaque response, so we can't check status
        // But if it throws, the URL is definitely not accessible
        return { accessible: true, status: 'opaque' };
    } catch (error) {
        console.log('Image URL check failed:', url, error.message);
        return { accessible: false, reason: error.message };
    }
}

// Render meals list
function renderMealsList(meals) {
    const container = document.getElementById('meals-log-list');
    if (!container) return;

    // Store meals for popup access
    currentMealsList = meals || [];

    // Debug: Log resolved meal photo URLs and check accessibility
    console.log('Meals data received:', meals?.map(m => ({
        time: m.meal_time,
        photo_url: getMealSharePhotoUrl(m),
        hasValidPhoto: !!getMealSharePhotoUrl(m)
    })));

    // Check first meal photo URL for debugging
    if (meals && meals.length > 0) {
        const firstMealWithPhoto = meals.find(m => getMealSharePhotoUrl(m));
        if (firstMealWithPhoto) {
            checkImageUrl(getMealSharePhotoUrl(firstMealWithPhoto)).then(result => {
                console.log('Image URL accessibility check:', result);
            });
        }
    }

    if (!meals || meals.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <p style="text-align: center; color: var(--text-muted); padding: 40px 20px;">
                    📸 No meals logged yet today.<br>
                    <span style="font-size: 0.9rem;">Take a photo of your meal to get started!</span>
                </p>
            </div>
        `;
        return;
    }

    let html = '';
    meals.forEach((meal, index) => {
        const time = new Date(`2000-01-01T${meal.meal_time}`).toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true
        });

        const foodItemsText = Array.isArray(meal.food_items)
            ? meal.food_items.map(item => item.name).join(', ')
            : 'Food';

        // Resolve every supported meal-photo field rather than only the legacy
        // photo_url column, which leaves a blank label when storage_path holds it.
        const photoUrl = getMealSharePhotoUrl(meal);
        const hasPhoto = !!photoUrl;
        const imageHtml = hasPhoto
            ? `<div class="meal-log-image" style="overflow: hidden;"><img src="${photoUrl}" alt="Meal photo" loading="lazy" style="display:block;width:100%;height:100%;object-fit:cover;" referrerpolicy="no-referrer" onerror="try{console.log('Meal card image failed to load:', this.src);var p=this.parentElement;if(p){p.innerHTML='🍽️';p.style.display='flex';p.style.alignItems='center';p.style.justifyContent='center';p.style.fontSize='2rem';}}catch(e){}"></div>`
            : `<div class="meal-log-image" style="display: flex; align-items: center; justify-content: center; font-size: 2rem;">🍽️</div>`;

        // Check if any item in this meal is verified
        const isVerified = Array.isArray(meal.food_items) && meal.food_items.some(item => item.verified);
        const verifiedTag = isVerified ? `<span class="verified-badge">✓ Verified</span>` : '';

        const mealTypeLabel = meal.meal_type ? meal.meal_type.charAt(0).toUpperCase() + meal.meal_type.slice(1) : '';

        html += `
            <div class="meal-log-card" onclick="openMealDetailPopup(${index})">
                ${imageHtml}
                <div class="meal-log-content">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 2px;">
                        <div class="meal-log-time">${mealTypeLabel ? `<span class="meal-type-tag">${mealTypeLabel}</span> ` : ''}${time}</div>
                        ${verifiedTag}
                    </div>
                    <div class="meal-log-foods">${foodItemsText}</div>
                    <div class="meal-log-macros">
                        <span>${Math.round(meal.calories)} cal</span>
                        <span>P: ${Math.round(meal.protein_g)}g</span>
                        <span>C: ${Math.round(meal.carbs_g)}g</span>
                        <span>F: ${Math.round(meal.fat_g)}g</span>
                    </div>
                </div>
                <button class="meal-log-delete" onclick="event.stopPropagation(); deleteMealLog('${meal.id}')" title="Delete meal">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="3 6 5 6 21 6"></polyline>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    </svg>
                </button>
            </div>
        `;
    });

    container.innerHTML = html;
}

// Open meal detail popup
function openMealDetailPopup(index) {
    const meal = currentMealsList[index];
    if (!meal) return;
    recoverMealPhotoForDetail(meal);

    // Track which meal is being viewed for edit functionality
    currentEditingMealIndex = index;

    const popup = document.getElementById('mealDetailPopup');
    const photoSection = document.getElementById('mealDetailPhotoSection');
    const timeEl = document.getElementById('mealDetailTime');
    const foodsEl = document.getElementById('mealDetailFoods');
    const caloriesEl = document.getElementById('mealDetailCalories');
    const proteinEl = document.getElementById('mealDetailProtein');
    const carbsEl = document.getElementById('mealDetailCarbs');
    const fatEl = document.getElementById('mealDetailFat');
    const itemsEl = document.getElementById('mealDetailItems');
    const shareBtn = document.getElementById('mealDetailShareBtn');
    const igShareBtn = document.getElementById('mealDetailIgStoryBtn');
    if (shareBtn) {
        const alreadyShared = isMealSharedToFeed(meal.id);
        shareBtn.disabled = alreadyShared;
        shareBtn.textContent = alreadyShared ? 'Shared to Feed' : getMealFeedShareButtonText();
        shareBtn.style.opacity = alreadyShared ? '0.85' : '1';
    }
    if (igShareBtn) {
        const isWater = String(meal.meal_type || '').toLowerCase() === 'water';
        igShareBtn.disabled = isWater;
        igShareBtn.textContent = isWater ? 'IG Story unavailable' : getMealInstagramShareButtonText();
        igShareBtn.style.opacity = isWater ? '0.85' : '1';
    }

    // Format time
    const time = new Date(`2000-01-01T${meal.meal_time}`).toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
    });

    // Get food items text
    const foodItemsText = Array.isArray(meal.food_items)
        ? meal.food_items.map(item => item.name).join(', ')
        : 'Food';

    // Use the same resolver as the meal card so its detail view cannot lose a
    // photo that was saved in storage_path or another supported photo field.
    const photoUrl = getMealSharePhotoUrl(meal);
    const hasPhoto = !!photoUrl;
    console.log('Popup photo URL:', photoUrl);
    if (hasPhoto) {
        photoSection.innerHTML = `
            <div class="meal-detail-photo" style="position: relative; overflow: hidden;">
                <img src="${photoUrl}" alt="Meal photo"
                     style="width: 100%; height: 100%; object-fit: cover;"
                     referrerpolicy="no-referrer"
                     onerror="try{console.log('Popup image failed to load:', this.src);this.style.display='none';var p=this.nextElementSibling;if(p)p.style.display='flex';}catch(e){}"
                     onload="console.log('Image loaded successfully');">
                <div style="display:none; width:100%; height:100%; align-items:center; justify-content:center; font-size:1rem; color:#999; position:absolute; top:0; left:0; background:#f5f5f5;">Photo unavailable</div>
                <button class="meal-detail-close" onclick="closeMealDetailPopup()">&times;</button>
            </div>
        `;
    } else {
        photoSection.innerHTML = `
            <div class="meal-detail-photo-placeholder">
                <button class="meal-detail-close" onclick="closeMealDetailPopup()" style="position: absolute; top: 12px; right: 12px;">&times;</button>
                🍽️
            </div>
        `;
    }

    // Populate data
    timeEl.textContent = time;
    foodsEl.textContent = foodItemsText;
    caloriesEl.textContent = Math.round(meal.calories || 0);
    proteinEl.textContent = `${Math.round(meal.protein_g || 0)}g`;
    carbsEl.textContent = `${Math.round(meal.carbs_g || 0)}g`;
    fatEl.textContent = `${Math.round(meal.fat_g || 0)}g`;

    // Populate food items breakdown
    if (Array.isArray(meal.food_items) && meal.food_items.length > 0) {
        let itemsHtml = '<div class="meal-detail-items-title">Food Items</div>';
        meal.food_items.forEach(item => {
            const itemCals = item.calories ? Math.round(item.calories) : 0;
            const verifiedHtml = item.verified 
                ? `<span class="verified-badge-pill" title="Verified by ${item.db_source || 'Database'}"><svg viewBox="0 0 20 20"><path d="M7.629 14.571L3.125 10.067a.642.642 0 010-.909l.909-.909a.642.642 0 01.909 0l2.677 2.677 6.152-6.152a.642.642 0 01.909 0l.909.909a.642.642 0 010 .909l-7.962 7.962a.642.642 0 01-.909 0z"/></svg>Verified</span>`
                : '';
            
            itemsHtml += `
                <div class="meal-detail-item">
                    <div style="display: flex; flex-direction: column; flex: 1;">
                        <span class="meal-detail-item-name">${item.name}</span>
                        ${verifiedHtml}
                    </div>
                    <span class="meal-detail-item-cals">${itemCals} cal</span>
                </div>
            `;
        });
        itemsEl.innerHTML = itemsHtml;
        itemsEl.style.display = 'block';
    } else {
        itemsEl.style.display = 'none';
    }

    // Show popup
    popup.classList.add('visible');
    document.body.style.overflow = 'hidden';
}

// Close meal detail popup
function closeMealDetailPopup() {
    const popup = document.getElementById('mealDetailPopup');
    popup.classList.remove('visible');
    document.body.style.overflow = '';
    currentEditingMealIndex = null;
}

// Share the currently-open meal detail as a Feed card.
async function openPrivateMealShareStudio(meal) {
    if (!window.BalancePrivateShareStudio?.isEnabled?.() || !meal) return false;
    const freshMeal = await getFreshMealRecordForFeedShare(meal);
    const cardPayload = buildMealFeedCardPayload(freshMeal);
    if (!cardPayload.photo_url) return false;
    const photoDataUrl = await getMealInstagramPhotoDataUrl(cardPayload);
    if (!photoDataUrl) return false;

    await window.BalancePrivateShareStudio.open({
        context: 'meal',
        photoDataUrl,
        cardPayload,
        previewTarget: 'story',
        overlayStyle: cardPayload.share_overlay_style,
        textStyle: cardPayload.share_text_style,
        onFeed: async studioShare => shareMealRecordToFeed(freshMeal, document.getElementById('mealDetailShareBtn'), { skipPrivateStudio: true, preparedDataUrl: studioShare.renderedDataUrl }),
        onInstagram: async studioShare => shareMealRecordToInstagram(freshMeal, document.getElementById('mealDetailIgStoryBtn'), 'story', { skipPrivateStudio: true, preparedDataUrl: studioShare.renderedDataUrl }),
        onDone: () => window.BalancePrivateShareStudio?.closeMealCompletePage?.()
    });
    return true;
}

async function beginPrivateMealPhotoShare() {
    const meal = window._pbbPrivateMealCompleteMeal;
    if (!meal || !window.BalancePrivateShareStudio?.choosePhoto) return;
    let freshMeal = await getFreshMealRecordForFeedShare(meal);
    const existingPhoto = getMealSharePhotoUrl(freshMeal);
    const useSelectedPhoto = async file => {
        if (!file) return;
        try {
            showToast('Adding your meal photo...', 'info');
            freshMeal = await attachPhotoToMealForFeedShare(freshMeal, file);
            window._pbbPrivateMealCompleteMeal = freshMeal;
            await openPrivateMealShareStudio(freshMeal);
        } catch (error) {
            console.error('Could not attach meal share photo:', error);
            showToast('Could not use that photo. Please try another one.', 'error');
        }
    };
    window.BalancePrivateShareStudio.choosePhoto({
        existingPhotoLabel: 'Use meal photo',
        onExisting: existingPhoto ? () => openPrivateMealShareStudio(freshMeal) : null,
        onCamera: async () => {
            if (typeof openWorkoutCamera === 'function') openWorkoutCamera(useSelectedPhoto, 'Take a meal photo');
            else useSelectedPhoto(await pickMealFeedSharePhotoFile('camera'));
        },
        onGallery: async () => useSelectedPhoto(await pickMealFeedSharePhotoFile())
    });
}
window.beginPrivateMealPhotoShare = beginPrivateMealPhotoShare;

async function shareCurrentMealToFeed() {
    if (currentEditingMealIndex === null || !currentMealsList[currentEditingMealIndex]) {
        showToast('Open a meal first', 'info');
        return;
    }
    if (!window.currentUser) {
        showToast('You must be logged in to share', 'error');
        return;
    }

    const meal = currentMealsList[currentEditingMealIndex];
    const btn = document.getElementById('mealDetailShareBtn');
    if (await openPrivateMealShareStudio(meal)) return;
    await shareMealRecordToFeed(meal, btn);
}
window.shareCurrentMealToFeed = shareCurrentMealToFeed;

async function shareCurrentMealToInstagram() {
    if (currentEditingMealIndex === null || !currentMealsList[currentEditingMealIndex]) {
        showToast('Open a meal first', 'info');
        return;
    }
    if (!window.currentUser) {
        showToast('You must be logged in to share', 'error');
        return;
    }

    const meal = currentMealsList[currentEditingMealIndex];
    const btn = document.getElementById('mealDetailIgStoryBtn');
    if (await openPrivateMealShareStudio(meal)) return;
    await shareMealRecordToInstagram(meal, btn, 'story');
}
window.shareCurrentMealToInstagram = shareCurrentMealToInstagram;

// Close popup on escape key
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        const popup = document.getElementById('mealDetailPopup');
        if (popup && popup.classList.contains('visible')) {
            closeMealDetailPopup();
        }
        const editModal = document.getElementById('editItemsModal');
        if (editModal && editModal.classList.contains('visible')) {
            closeEditItemsModal();
        }
    }
});

// Food Items Modal State
let currentEditingMealIndex = null;
let editingFoodItems = [];
let foodItemsModalMode = 'edit'; // 'edit' or 'add'
let addedFoodItemsForPhoto = []; // Items added before photo analysis

// Open edit items modal (from meal detail popup)
function openEditItemsModal() {
    if (currentEditingMealIndex === null) {
        console.error('No meal selected for editing');
        return;
    }

    const meal = currentMealsList[currentEditingMealIndex];
    if (!meal || !Array.isArray(meal.food_items)) {
        console.error('No food items to edit');
        return;
    }

    // Set mode to edit
    foodItemsModalMode = 'edit';

    // Clone the food items for editing
    editingFoodItems = meal.food_items.map(item => ({ ...item }));

    // Update modal title and button text
    document.getElementById('foodItemsModalTitle').textContent = 'Edit Food';
    document.getElementById('foodItemsSubmitText').textContent = '🔄 Recalculate';

    // Render the editable list
    renderEditItemsList();

    // Show the modal
    const modal = document.getElementById('editItemsModal');
    modal.classList.add('visible');
}

// Open add items modal (from meal photo preview)
function openAddItemsModal() {
    // Set mode to add
    foodItemsModalMode = 'add';

    // Load any previously added items
    editingFoodItems = [...addedFoodItemsForPhoto];

    // Update modal title and button text
    document.getElementById('foodItemsModalTitle').textContent = 'Add Food';
    document.getElementById('foodItemsSubmitText').textContent = '✓ Done';

    // Render the editable list
    renderEditItemsList();

    // Show the modal
    const modal = document.getElementById('editItemsModal');
    modal.classList.add('visible');
}

// Close food items modal (unified function)
function closeFoodItemsModal() {
    const modal = document.getElementById('editItemsModal');
    modal.classList.remove('visible');
    editingFoodItems = [];
    document.getElementById('newItemInput').value = '';
    const portionInput = document.getElementById('newItemPortionInput');
    if (portionInput) portionInput.value = '';
}

// Legacy alias for backwards compatibility
function closeEditItemsModal() {
    closeFoodItemsModal();
}

// Render editable items list
function renderEditItemsList() {
    const listEl = document.getElementById('editItemsList');

    if (editingFoodItems.length === 0) {
        listEl.innerHTML = '<div class="edit-items-empty">No items. Add some items below.</div>';
        return;
    }

    let html = '';
    editingFoodItems.forEach((item, index) => {
        const portion = item.portion || '';
        html += `
            <div class="edit-item-row" data-index="${index}">
                <div class="edit-item-inputs">
                    <input type="text" class="edit-item-input edit-item-name" value="${escapeHtml(item.name)}"
                           oninput="updateItemName(${index}, this.value)"
                           placeholder="Food item">
                    <input type="text" class="edit-item-input edit-item-portion" value="${escapeHtml(portion)}"
                           oninput="updateItemPortion(${index}, this.value)"
                           placeholder="Amount (e.g., 200g)">
                </div>
                <button class="edit-item-delete" onclick="deleteEditItem(${index})" title="Remove item">🗑️</button>
            </div>
        `;
    });

    listEl.innerHTML = html;
}

// Escape HTML for safe display
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// Update item name
function updateItemName(index, newName) {
    if (editingFoodItems[index]) {
        editingFoodItems[index].name = newName.trim();
    }
}

// Update item portion
function updateItemPortion(index, newPortion) {
    if (editingFoodItems[index]) {
        editingFoodItems[index].portion = newPortion.trim();
    }
}

// Delete item from edit list
function deleteEditItem(index) {
    editingFoodItems.splice(index, 1);
    renderEditItemsList();
}

// Add new item to edit list
function addNewItem() {
    const nameInput = document.getElementById('newItemInput');
    const portionInput = document.getElementById('newItemPortionInput');
    const newItemName = nameInput.value.trim();
    const newItemPortion = portionInput ? portionInput.value.trim() : '';

    if (!newItemName) return;

    // Add the item with portion
    editingFoodItems.push({
        name: newItemName,
        portion: newItemPortion || '',
        calories: 0,
        protein_g: 0,
        carbs_g: 0,
        fat_g: 0,
        fiber_g: 0
    });

    nameInput.value = '';
    if (portionInput) portionInput.value = '';
    renderEditItemsList();
}

// Handle submit button based on mode
function handleFoodItemsSubmit() {
    if (foodItemsModalMode === 'add') {
        // Save items for photo analysis and close modal
        addedFoodItemsForPhoto = editingFoodItems.filter(item => item.name.trim().length > 0);
        updateAddItemsButton();
        closeFoodItemsModal();
    } else {
        // Edit mode - recalculate with Gemini
        recalculateWithGemini();
    }
}

// Update the add items button text to show count
function updateAddItemsButton() {
    const btnText = document.getElementById('add-items-btn-text');
    if (btnText) {
        if (addedFoodItemsForPhoto.length > 0) {
            btnText.textContent = `${addedFoodItemsForPhoto.length} item${addedFoodItemsForPhoto.length > 1 ? 's' : ''} added ✓`;
        } else {
            btnText.textContent = 'Add Food Items (optional)';
        }
    }
}

// Recalculate nutrition with Gemini
async function recalculateWithGemini() {
    if (editingFoodItems.length === 0) {
        showToast('Please add at least one food item', 'error');
        return;
    }

    // Get all current items with portions (filter out empty names)
    const itemDescriptions = editingFoodItems
        .filter(item => item.name.trim().length > 0)
        .map(item => {
            const name = item.name.trim();
            const portion = item.portion ? item.portion.trim() : '';
            // Include portion if specified (e.g., "200g oats" or "oats 200g")
            return portion ? `${portion} ${name}` : name;
        });

    if (itemDescriptions.length === 0) {
        showToast('Please enter at least one food item name', 'error');
        return;
    }

    // Create description for Gemini with portions
    const description = itemDescriptions.join(', ');

    // Show loading state
    const btn = document.getElementById('recalculateBtn');
    const textSpan = btn.querySelector('.recalc-text');
    const loadingSpan = btn.querySelector('.recalc-loading');
    btn.disabled = true;
    textSpan.style.display = 'none';
    loadingSpan.style.display = 'inline';

    try {
        // Call Gemini text analysis endpoint with timeout
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);

        const response = await fetch('/.netlify/functions/analyze-meal-text', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                description: description,
                mealType: null
            }),
            signal: controller.signal
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
            let errorMsg = 'Failed to analyze meal';
            try {
                const errorData = await response.json();
                errorMsg = errorData.error || errorMsg;
            } catch (e) {
                // Response wasn't JSON
            }
            throw new Error(errorMsg);
        }

        const result = await response.json();

        if (!result.success || !result.data) {
            throw new Error('Invalid response from analysis');
        }

        const nutritionData = result.data;

        // Update the meal in the database
        await updateMealWithNewNutrition(nutritionData);

        // Show success
        showToast('Meal updated successfully!', 'success');

        // Close modal and refresh
        closeEditItemsModal();
        closeMealDetailPopup();
        await loadTodayNutrition();

    } catch (error) {
        console.error('Error recalculating nutrition:', error);
        const msg = error.name === 'AbortError'
            ? 'Request timed out. Please try again.'
            : (error.message || 'Failed to recalculate. Please try again.');
        showToast(msg, 'error');
    } finally {
        // Reset button state
        btn.disabled = false;
        textSpan.style.display = 'inline';
        loadingSpan.style.display = 'none';
    }
}

// Update meal in database with new nutrition data
async function updateMealWithNewNutrition(nutritionData) {
    if (currentEditingMealIndex === null) {
        throw new Error('No meal selected for update');
    }

    const meal = currentMealsList[currentEditingMealIndex];
    if (!meal || !meal.id) {
        throw new Error('Invalid meal data');
    }

    if (!window.currentUser?.id) {
        throw new Error('User not authenticated');
    }

    // Prepare updated meal data
    const updateData = {
        food_items: nutritionData.foodItems,
        calories: nutritionData.totals.calories,
        protein_g: nutritionData.totals.protein_g,
        carbs_g: nutritionData.totals.carbs_g,
        fat_g: nutritionData.totals.fat_g,
        fiber_g: nutritionData.totals.fiber_g || 0,
        micronutrients: nutritionData.micronutrients || {},
        ai_confidence: nutritionData.confidence || 'medium',
        analysis_timestamp: new Date().toISOString(),
        updated_at: new Date().toISOString()
    };

    const { error } = await window.supabaseClient
        .from('meal_logs')
        .update(updateData)
        .eq('id', meal.id)
        .eq('user_id', window.currentUser.id);

    if (error) {
        console.error('Database update error:', error);
        throw new Error('Failed to save changes');
    }

    // Trigger recalculation of daily nutrition
    await recalculateDailyNutrition();
    await loadMicronutrientInsights();
}

// Delete meal log
async function deleteMealLog(mealId) {
    if (!confirm('Are you sure you want to delete this meal?')) {
        return;
    }

    try {
        if (!window.currentUser?.id) {
            alert('Please log in to delete meals.');
            return;
        }

        const { data: deletedMeal, error } = await window.supabaseClient
            .from('meal_logs')
            .delete()
            .eq('id', mealId)
            .eq('user_id', window.currentUser.id)
            .select('id')
            .maybeSingle();

        if (error) {
            console.error('Error deleting meal:', error);
            alert('Failed to delete meal. Please try again.');
            return;
        }

        if (!deletedMeal) {
            alert('Could not find that meal to delete.');
            return;
        }

        let pointsDeducted = 0;
        let pointsDeductionFailed = false;
        if (typeof deductPointsForDeletedMeal === 'function') {
            const pointsResult = await deductPointsForDeletedMeal(mealId);
            pointsDeducted = Number(pointsResult?.pointsDeducted || 0);
            if (!pointsResult?.success) {
                pointsDeductionFailed = true;
                console.warn('Meal deleted, but XP deduction failed:', pointsResult?.error || pointsResult?.reason);
                if (typeof showToast === 'function') {
                    showToast('Meal deleted, but XP could not be updated. Please refresh and try again.', 'warning');
                }
            }
        }

        // Recalculate daily nutrition totals
        await recalculateDailyNutrition();

        // Reload data
        await loadTodayNutrition();
        await loadMicronutrientInsights();

        if (!pointsDeductionFailed && typeof showToast === 'function') {
            showToast(pointsDeducted > 0 ? `Meal deleted. -${pointsDeducted} XP` : 'Meal deleted.', 'success');
        }
    } catch (error) {
        console.error('Error deleting meal:', error);
        alert('Failed to delete meal. Please try again.');
    }
}

// Show loading state
function showMealAnalysisLoading(message = 'Analyzing meal...') {
    // Could add a modal or toast here
    console.log(message);
    if (typeof showToast === 'function') {
        showToast(message, 'info');
    }
}

// Hide loading state (toast auto-hides, but this allows explicit dismissal)
function hideMealAnalysisLoading() {
    // Toast notifications auto-hide, so this is a no-op
    // Kept for compatibility with code that calls it
}

function setMealBreakdownShareMeal(meal) {
    window._pbbMealBreakdownShareMeal = meal || null;

    const actions = document.getElementById('mealBreakdownShareActions');
    const feedBtn = document.getElementById('mealBreakdownFeedBtn');
    const igBtn = document.getElementById('mealBreakdownIgBtn');
    if (!actions || !feedBtn || !igBtn) return;

    const isWater = String(meal && meal.meal_type || '').toLowerCase() === 'water';
    if (!meal || !meal.id || isWater) {
        actions.style.display = 'none';
        return;
    }

    const alreadyShared = isMealSharedToFeed(meal.id);
    const earnsXp = !isMealFeedShareUsedToday();

    actions.style.display = 'grid';
    feedBtn.disabled = alreadyShared;
    feedBtn.textContent = alreadyShared ? 'Shared' : (earnsXp ? `Feed +${MEAL_FEED_SHARE_XP} XP` : 'Feed');
    feedBtn.style.opacity = alreadyShared ? '0.65' : '1';

    igBtn.disabled = false;
    igBtn.textContent = getMealInstagramShareButtonText();
    igBtn.style.opacity = '1';
}

async function shareMealBreakdownToFeed(btn) {
    const meal = window._pbbMealBreakdownShareMeal;
    if (!meal || !meal.id) {
        showToast('Meal is still saving. Try the meal card in a moment.', 'info');
        return null;
    }

    const story = await shareMealRecordToFeed(meal, btn || null);
    if (story) {
        setMealBreakdownShareMeal(meal);
    }
    return story;
}
window.shareMealBreakdownToFeed = shareMealBreakdownToFeed;

async function shareMealBreakdownToInstagram(btn) {
    const meal = window._pbbMealBreakdownShareMeal;
    if (!meal || !meal.id) {
        showToast('Meal is still saving. Try the meal card in a moment.', 'info');
        return false;
    }

    return await shareMealRecordToInstagram(meal, btn || null, 'story');
}
window.shareMealBreakdownToInstagram = shareMealBreakdownToInstagram;

// Show success message
function showMealAnalysisSuccess(data, photoUrl, savedMeal) {
    if (data.is_water) {
        if (typeof showToast === 'function') {
            showToast('💧 Hydration verified! Point awarded.', 'success');
        }
        // Increment hydration UI and DB
        if (typeof addHydrationGlass === 'function') {
            addHydrationGlass();
        }
        return;
    }

    const privateMeal = savedMeal || window._pbbPrivateMealCompleteMeal;
    if (privateMeal && data.meal_insight) privateMeal.meal_insight = data.meal_insight;
    if (privateMeal && window.BalancePrivateShareStudio?.renderMealCompletePage?.(privateMeal)) return;
    showMealBreakdownPopup(data, photoUrl, savedMeal);
}

function showMealBreakdownPopup(data, photoUrl, savedMeal) {
    const popup = document.getElementById('mealBreakdownPopup');
    if (!popup) return;

    // Meal name: use notes, or join food item names
    const foodItems = Array.isArray(data.foodItems) ? data.foodItems : [];
    const mealName = (data.notes && data.notes.trim())
        ? data.notes.trim()
        : foodItems.map(i => i.name).filter(Boolean).join(', ') || 'Meal';

    document.getElementById('mealBreakdownName').textContent = mealName;

    // Totals
    const totals = data.totals || {};
    document.getElementById('mealBreakdownTotalCals').textContent = Math.round(totals.calories || 0);
    document.getElementById('mealBreakdownTotalProtein').textContent = Math.round(totals.protein_g || 0) + 'g';
    document.getElementById('mealBreakdownTotalCarbs').textContent = Math.round(totals.carbs_g || 0) + 'g';
    document.getElementById('mealBreakdownTotalFat').textContent = Math.round(totals.fat_g || 0) + 'g';

    // Photo
    const photoEl = document.getElementById('mealBreakdownPhoto');
    const hasPhoto = photoUrl && photoUrl.trim() !== '' && photoUrl !== 'text-input';
    if (hasPhoto) {
        photoEl.src = photoUrl;
        photoEl.style.display = 'block';
    } else {
        photoEl.style.display = 'none';
    }

    // Ingredients
    const ingredientsEl = document.getElementById('mealBreakdownIngredients');
    if (foodItems.length > 0) {
        ingredientsEl.innerHTML = foodItems.map(item => {
            const cals = Math.round(item.calories || 0);
            const protein = Math.round(item.protein_g || 0);
            const carbs = Math.round(item.carbs_g || 0);
            const fat = Math.round(item.fat_g || 0);
            const fiber = Math.round(item.fiber_g || 0);
            const portion = item.portion ? `<span class="meal-breakdown-ingredient-portion">${item.portion}</span>` : '';
            const fiberPill = fiber > 0 ? `<span class="meal-breakdown-macro-pill fi">Fibre ${fiber}g</span>` : '';
            return `
                <div class="meal-breakdown-ingredient">
                    <div class="meal-breakdown-ingredient-row1">
                        <span class="meal-breakdown-ingredient-name">${item.name || 'Unknown'}${portion ? ' ' : ''}${portion}</span>
                        <span class="meal-breakdown-ingredient-cals">${cals} cal</span>
                    </div>
                    <div class="meal-breakdown-ingredient-macros">
                        <span class="meal-breakdown-macro-pill p">P ${protein}g</span>
                        <span class="meal-breakdown-macro-pill c">C ${carbs}g</span>
                        <span class="meal-breakdown-macro-pill f">F ${fat}g</span>
                        ${fiberPill}
                    </div>
                </div>`;
        }).join('');
    } else {
        ingredientsEl.innerHTML = '<div style="padding:8px 0;color:#9ca3af;font-size:0.85rem;">No ingredient breakdown available.</div>';
    }

    // Meal insight
    const insightEl = document.getElementById('mealBreakdownInsight');
    const insightTextEl = document.getElementById('mealBreakdownInsightText');
    if (insightEl && insightTextEl) {
        if (data.meal_insight && data.meal_insight.trim()) {
            insightTextEl.textContent = data.meal_insight.trim();
            insightEl.style.display = 'block';
        } else {
            insightEl.style.display = 'none';
        }
    }

    setMealBreakdownShareMeal(savedMeal || null);

    // Show popup
    popup.classList.add('visible');
}

function dismissMealBreakdownPopup() {
    const popup = document.getElementById('mealBreakdownPopup');
    if (popup) popup.classList.remove('visible');
}

// Show error message
function showMealAnalysisError(message) {
    const errorMsg = `Failed to analyze meal: ${message}`;

    // Simple alert for now - could be replaced with a toast notification
    if (typeof showToast === 'function') {
        showToast(errorMsg, 'error');
    } else {
        alert(errorMsg);
    }
}

// ==========================================
// UNIFIED CAMERA (Photo + Barcode Scanner)
// ==========================================

let unifiedCameraStream = null;
let unifiedFacingMode = 'environment';
let barcodeScanInterval = null;
let lastBarcodeDetected = null;
let barcodeProductData = null;

let barcodeServings = 1;
let barcodeAmountMode = 'servings'; // 'servings' or 'custom'
let barcodeCustomAmount = '';

async function openUnifiedCamera(callback) {
    const modal = document.getElementById('unified-camera-modal');
    if (!modal) return;

    // Store callback for recent meal photo flow
    window._unifiedCameraCallback = callback;

    // Enter immersive mode to hide status bar (Spotify controls, etc.)
    if (window.NativePermissions && window.NativePermissions.enterImmersiveMode) {
        try { window.NativePermissions.enterImmersiveMode(); } catch(e) {}
    }

    // Hide Spotify mini player so it doesn't overlap camera controls
    const spotifyMini = document.getElementById('spotify-now-playing');
    if (spotifyMini) spotifyMini.style.display = 'none';

    // Reset state
    lastBarcodeDetected = null;
    document.getElementById('barcode-detected-banner').style.display = 'none';
    const descEl = document.getElementById('unified-camera-description');
    descEl.value = '';
    document.getElementById('manual-barcode-row').style.display = 'none';
    const scanStatusEl = document.getElementById('barcode-scan-status');

    // Meal Builder mode: simplify the camera chrome so it looks like the
    // lightweight camera users see from the nutrition tracker's camera
    // button. Both the Photo and Barcode builder buttons funnel into
    // this single camera flow — the builder handles naming separately,
    // so hide the "What is this? (optional)" description input, keep
    // the manual-barcode icon visible in case the user wants to toggle
    // it, and auto-start the barcode scan loop so scanning works
    // without extra taps. Photo capture still works via the shutter.
    const isBuilderFlow = !!window._unifiedCameraBuilderMode;
    const isBarcodeFlow = !!window._unifiedCameraBarcodeMode;
    const isScannerFlow = isBuilderFlow || isBarcodeFlow;
    const descWrap = descEl ? descEl.parentElement : null;
    const manualBarcodeBtn = document.getElementById('manual-barcode-btn');
    const titlePill = ensureUnifiedCameraTitlePill();

    if (descWrap) descWrap.style.display = isScannerFlow ? 'none' : '';
    if (manualBarcodeBtn) manualBarcodeBtn.style.display = '';
    if (titlePill) {
        if (isScannerFlow) {
            titlePill.textContent = isBarcodeFlow ? 'Scan barcode' : 'Photo or barcode';
            titlePill.style.display = 'block';
        } else {
            titlePill.style.display = 'none';
        }
    }

    if (scanStatusEl) {
        if (isScannerFlow) {
            scanStatusEl.textContent = 'Point at a barcode or tap the shutter';
            scanStatusEl.style.display = '';
        } else {
            scanStatusEl.textContent = 'Tap the barcode icon to scan';
            scanStatusEl.style.display = '';
        }
    }

    modal.style.display = 'flex';
    // Don't await — let the modal show instantly while camera initializes
    startUnifiedCamera();
}

// Lazily create (and cache) the centered title pill used in Meal Builder
// mode so the in-WebView unified camera matches the native QuickMealActivity
// camera's "Take a photo of your meal" header. Returns the <div> element.
function ensureUnifiedCameraTitlePill() {
    let pill = document.getElementById('unified-camera-title-pill');
    if (pill) return pill;
    const modal = document.getElementById('unified-camera-modal');
    if (!modal) return null;
    pill = document.createElement('div');
    pill.id = 'unified-camera-title-pill';
    pill.style.cssText = 'position:absolute; top:52px; left:50%; transform:translateX(-50%); ' +
        'background:rgba(0,0,0,0.55); color:#fff; padding:10px 18px; border-radius:22px; ' +
        'font-size:0.95rem; font-weight:600; z-index:5; backdrop-filter:blur(10px); ' +
        'display:none; white-space:nowrap; max-width:70%; text-align:center;';
    modal.appendChild(pill);
    return pill;
}

function closeUnifiedCamera() {
    stopUnifiedCamera();
    const modal = document.getElementById('unified-camera-modal');
    if (modal) modal.style.display = 'none';
    const video = document.getElementById('unified-camera-video');
    if (video) video.style.opacity = '0';

    // Restore Spotify mini player if music is playing and no other meal flow is active
    if (window._snpPlaying && !isMealFlowActive()) {
        const spotifyMini = document.getElementById('spotify-now-playing');
        if (spotifyMini) spotifyMini.style.display = 'block';
    }

    // If the meal builder dropped itself down to make room for this
    // camera, slide it back up now that the camera is gone. This
    // covers the cancel case — successful capture / scan paths call
    // it earlier, but it's idempotent so calling twice is fine.
    if (typeof window._showBuilderAfterCamera === 'function') {
        try { window._showBuilderAfterCamera(); } catch (e) {}
    }

    _pendingRecentMeal = null; // Clear pending recent meal
    window._unifiedCameraBuilderMode = false; // Clear meal-builder routing flag
    window._unifiedCameraBuilderBarcodeMode = false; // Clear builder barcode auto-scan flag
    window._unifiedCameraBarcodeMode = false; // Clear standalone barcode scanner flag

    // Exit immersive mode to restore status bar
    if (window.NativePermissions && window.NativePermissions.exitImmersiveMode) {
        try { window.NativePermissions.exitImmersiveMode(); } catch(e) {}
    }
}

async function startUnifiedCamera() {
    stopUnifiedCamera();

    // If running inside the native Android APK, request camera permission
    // via the native bridge BEFORE calling getUserMedia(). The bridge shows
    // the standard Android "Allow Balance to use your camera?" dialog.
    if (window.NativePermissions) {
        try {
            // Check if permission is permanently denied (user tapped "Don't ask again")
            if (window.NativePermissions.isPermissionPermanentlyDenied &&
                window.NativePermissions.isPermissionPermanentlyDenied()) {
                showCameraPermissionSettingsDialog();
                return;
            }

            if (!window.NativePermissions.hasCameraPermission()) {
                const granted = await new Promise((resolve) => {
                    window._onNativeCameraPermission = function(result) {
                        delete window._onNativeCameraPermission;
                        resolve(result);
                    };
                    window.NativePermissions.requestCameraPermission();
                    // Safety timeout so we don't hang forever
                    setTimeout(() => {
                        if (window._onNativeCameraPermission) {
                            delete window._onNativeCameraPermission;
                            resolve(false);
                        }
                    }, 60000);
                });
                if (!granted) {
                    showCameraPermissionSettingsDialog();
                    return;
                }
            }
        } catch (bridgeErr) {
            console.warn('NativePermissions bridge error:', bridgeErr);
            // Fall through to getUserMedia — the onPermissionRequest handler
            // on the Java side will show the native dialog as a fallback
        }
    }

    try {
        unifiedCameraStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: unifiedFacingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false
        });
        const video = document.getElementById('unified-camera-video');
        video.srcObject = unifiedCameraStream;
        video.style.opacity = '0';
        await video.play();
        video.style.opacity = '1';

        // Setup video feed without automatic barcode scanning to improve performance
        // Barcode scanning is triggered manually via showManualBarcodeEntry()
        //
        // Exception: Meal Builder mode. Both the Photo and Barcode
        // builder buttons share this single camera, so auto-start the
        // scan loop — that way users can point at a barcode without
        // tapping anything extra, and photo capture still works via
        // the shutter button.
        if (window._unifiedCameraBuilderMode || window._unifiedCameraBarcodeMode) {
            startBarcodeScanLoop(video);
        }
    } catch (err) {
        console.error('Failed to access camera:', err);
        if (err.name === 'NotAllowedError') {
            // Permission was denied — show a dialog with option to open Settings
            showCameraPermissionSettingsDialog();
        } else {
            showToast('Could not access camera. Check permissions.', 'error');
            closeUnifiedCamera();
        }
    }
}

/**
 * Shows a modal dialog explaining that camera permission is needed,
 * with a button to open the device Settings app (native) or instructions
 * for enabling it manually.
 */
function showCameraPermissionSettingsDialog() {
    closeUnifiedCamera();
    showPermissionRecoveryDialog('camera');
}

/**
 * Shared denied-permission recovery for every feature that relies on device
 * access. The OS permission prompt cannot always be shown a second time, so
 * the fallback must be an explicit, readable route to the app's Settings.
 */
function showPermissionRecoveryDialog(feature) {
    const permissionContent = {
        camera: {
            title: 'Connect camera?',
            body: 'Balance needs camera access to take photos, film sets, and scan barcodes.',
            setting: 'Camera'
        },
        microphone: {
            title: 'Connect microphone?',
            body: 'Balance needs microphone access for voice meal logging and audio recording.',
            setting: 'Microphone'
        },
        location: {
            title: 'Connect location?',
            body: 'Balance needs location access for features that use your local conditions.',
            setting: 'Location'
        },
        notifications: {
            title: 'Connect notifications?',
            body: 'Balance needs notification access for coach replies, reminders, and updates.',
            setting: 'Notifications'
        }
    };
    const content = permissionContent[feature] || {
        title: 'Connect this feature?',
        body: 'Balance needs device access to use this feature.',
        setting: 'Permissions'
    };
    const existing = document.getElementById('permission-recovery-dialog-overlay');
    if (existing) existing.remove();

    const canOpenSettings = window.NativePermissions &&
        typeof window.NativePermissions.openAppSettings === 'function';
    const overlay = document.createElement('div');
    overlay.id = 'permission-recovery-dialog-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'permission-recovery-dialog-title');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.58);z-index:12050;display:flex;align-items:center;justify-content:center;padding:calc(20px + env(safe-area-inset-top, 0px)) 20px calc(20px + env(safe-area-inset-bottom, 0px));box-sizing:border-box;';
    overlay.innerHTML = `
        <div style="background:#fff;border-radius:18px;padding:26px 22px;max-width:360px;width:100%;max-height:100%;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;box-sizing:border-box;text-align:center;color:#172033;-webkit-text-fill-color:#172033;box-shadow:0 18px 50px rgba(15,23,42,0.28);">
            <div style="width:54px;height:54px;border-radius:16px;background:#edf7ef;color:#2f7d46;display:flex;align-items:center;justify-content:center;margin:0 auto 15px;font-size:1.55rem;" aria-hidden="true">&#9881;</div>
            <h3 id="permission-recovery-dialog-title" style="margin:0 0 8px;font-size:1.18rem;font-weight:800;color:#172033;-webkit-text-fill-color:#172033;">${content.title}</h3>
            <p style="margin:0 0 20px;font-size:0.9rem;color:#475569;-webkit-text-fill-color:#475569;line-height:1.5;">
                ${content.body} ${canOpenSettings
                    ? `Open Settings, then turn on <b>${content.setting}</b>.`
                    : `Turn on <b>${content.setting}</b> in your browser or device settings, then try again.`}
            </p>
            <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
                ${canOpenSettings ? '<button type="button" data-permission-open-settings style="flex:1 1 140px;padding:12px 18px;border:none;border-radius:10px;background:#2f7d46;color:#fff;-webkit-text-fill-color:#fff;font-weight:800;font-size:0.93rem;cursor:pointer;">Open Settings</button>' : ''}
                <button type="button" data-permission-dismiss style="flex:1 1 110px;padding:12px 18px;border:1px solid #dbe5dd;border-radius:10px;background:#fff;color:#475569;-webkit-text-fill-color:#475569;font-weight:700;font-size:0.93rem;cursor:pointer;">${canOpenSettings ? 'Not now' : 'OK'}</button>
            </div>
        </div>`;

    const dismiss = () => overlay.remove();
    const settingsBtn = overlay.querySelector('[data-permission-open-settings]');
    if (settingsBtn) {
        settingsBtn.addEventListener('click', function() {
            window.NativePermissions.openAppSettings();
            dismiss();
        });
    }
    overlay.querySelector('[data-permission-dismiss]').addEventListener('click', dismiss);
    overlay.addEventListener('click', function(event) {
        if (event.target === overlay) dismiss();
    });
    document.body.appendChild(overlay);
}

window.showPermissionRecoveryDialog = showPermissionRecoveryDialog;

function stopUnifiedCamera() {
    stopBarcodeScanLoop();
    if (unifiedCameraStream) {
        unifiedCameraStream.getTracks().forEach(t => t.stop());
        unifiedCameraStream = null;
    }
    const video = document.getElementById('unified-camera-video');
    if (video) video.srcObject = null;
}

async function flipUnifiedCamera() {
    unifiedFacingMode = unifiedFacingMode === 'environment' ? 'user' : 'environment';
    await startUnifiedCamera();
}

// --- Barcode scanning on video frames ---
function startBarcodeScanLoop(videoEl) {
    stopBarcodeScanLoop();

    // Use BarcodeDetector API if available (Chrome, Edge, Android WebView)
    if ('BarcodeDetector' in window) {
        const detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'] });
        barcodeScanInterval = setInterval(async () => {
            if (videoEl.readyState < 2) return;
            try {
                const barcodes = await detector.detect(videoEl);
                if (barcodes.length > 0) {
                    const code = barcodes[0].rawValue;
                    if (code && code !== lastBarcodeDetected) {
                        lastBarcodeDetected = code;
                        onBarcodeDetected(code);
                    }
                }
            } catch (e) {}
        }, 400);
        return;
    }

    // Fallback: use html5-qrcode scanning on downscaled canvas snapshots
    if (typeof Html5Qrcode !== 'undefined') {
        const scanCanvas = document.createElement('canvas');
        const scanCtx = scanCanvas.getContext('2d');
        const qr = new Html5Qrcode('barcode-reader', /* verbose= */ false);
        let scanBusy = false; // prevent overlapping scans

        barcodeScanInterval = setInterval(async () => {
            if (videoEl.readyState < 2 || scanBusy) return;
            scanBusy = true;
            try {
                // Downscale to 640px wide for faster processing
                const scale = Math.min(1, 640 / videoEl.videoWidth);
                scanCanvas.width = Math.round(videoEl.videoWidth * scale);
                scanCanvas.height = Math.round(videoEl.videoHeight * scale);
                scanCtx.drawImage(videoEl, 0, 0, scanCanvas.width, scanCanvas.height);
                scanCanvas.toBlob(async (blob) => {
                    if (!blob) { scanBusy = false; return; }
                    try {
                        const imageFile = new File([blob], 'frame.jpg', { type: 'image/jpeg' });
                        const result = await qr.scanFileV2(imageFile, /* showImage= */ false);
                        if (result && result.decodedText && result.decodedText !== lastBarcodeDetected) {
                            lastBarcodeDetected = result.decodedText;
                            onBarcodeDetected(result.decodedText);
                        }
                    } catch (e) {
                        // No barcode found in this frame — expected
                    }
                    scanBusy = false;
                }, 'image/jpeg', 0.6);
            } catch (e) { scanBusy = false; }
        }, 800);
        return;
    }

    // No barcode scanning available
    document.getElementById('barcode-scan-status').textContent = 'Barcode scanning unavailable — use manual entry';
}

function stopBarcodeScanLoop() {
    if (barcodeScanInterval) {
        clearInterval(barcodeScanInterval);
        barcodeScanInterval = null;
    }
}

async function onBarcodeDetected(code) {
    document.getElementById('barcode-scan-status').textContent = 'Barcode found! Looking up...';

    try {
        const response = await fetch(`/.netlify/functions/barcode-lookup?code=${encodeURIComponent(code)}`);
        const data = await response.json().catch(() => ({}));

        if (!response.ok || !data.success || !data.product) {
            document.getElementById('barcode-scan-status').textContent = `Barcode ${code} not found in database. Keep scanning or snap a photo.`;
            // Allow re-detection of same barcode after a delay
            setTimeout(() => { lastBarcodeDetected = null; }, 5000);
            return;
        }

        if (!data.product.hasUsableNutrition) {
            document.getElementById('barcode-scan-status').textContent = 'Product found, but no nutrition data yet. Use Quick Log or snap the nutrition label.';
            setTimeout(() => { lastBarcodeDetected = null; }, 5000);
            return;
        }

        barcodeProductData = data.product;

        barcodeServings = 1;
        barcodeAmountMode = 'servings'; // reset to servings mode
        barcodeCustomAmount = '';

        // Meal Builder mode: skip the "View & Log" banner / result modal
        // entirely — the scanned product becomes a new ingredient in
        // the open meal builder, at the default (1 serving) amount.
        if (window._unifiedCameraBuilderMode) {
            const product = barcodeProductData;
            closeUnifiedCamera();
            if (typeof window.handleBuilderBarcodeProduct === 'function') {
                window.handleBuilderBarcodeProduct(product, 1, 'servings', 0);
            } else {
                showToast('Meal builder not available.', 'error');
            }
            return;
        }

        // Show the detected banner on the camera view
        const banner = document.getElementById('barcode-detected-banner');
        document.getElementById('barcode-detected-name').textContent = barcodeProductData.name;
        document.getElementById('barcode-detected-detail').textContent =
            (barcodeProductData.brand ? barcodeProductData.brand + ' - ' : '') +
            Math.round(barcodeProductData.perServing.calories) + ' kcal per serving';
        banner.style.display = 'block';
        document.getElementById('barcode-scan-status').textContent = 'Product found! Tap banner to log, or snap a photo instead.';

    } catch (error) {
        console.error('Barcode lookup error:', error);
        document.getElementById('barcode-scan-status').textContent = 'Lookup failed. Keep scanning or snap a photo.';
        setTimeout(() => { lastBarcodeDetected = null; }, 3000);
    }
}

// --- Photo capture from live video ---
function captureUnifiedPhoto() {
    const video = document.getElementById('unified-camera-video');
    const canvas = document.getElementById('unified-camera-canvas');
    if (!video || !canvas || video.readyState < 2) {
        showToast('Camera not ready. Please wait a moment.', 'warning');
        return;
    }

    // Animate the capture button
    const btn = document.getElementById('unified-capture-btn');
    if (btn) { btn.style.transform = 'scale(0.9)'; setTimeout(() => { btn.style.transform = ''; }, 150); }

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);

    canvas.toBlob((blob) => {
        if (!blob) {
            showToast('Failed to capture photo.', 'error');
            return;
        }

        const file = new File([blob], `meal-${Date.now()}.jpg`, { type: 'image/jpeg' });
        capturedMealFile = file;

        // Get description from the unified camera input
        const desc = document.getElementById('unified-camera-description');
        const description = desc ? desc.value.trim() : '';

        // Meal Builder mode: close the camera and hand the captured
        // photo straight to the builder so it's merged in as a new
        // ingredient instead of going through the standalone-meal
        // preview / tracking flow.
        if (window._unifiedCameraBuilderMode) {
            closeUnifiedCamera();
            if (typeof window.handleBuilderPhotoFile === 'function') {
                window.handleBuilderPhotoFile(file);
            } else {
                showToast('Meal builder not available.', 'error');
            }
            return;
        }

        // If a callback was provided, use it instead of the default preview flow
        if (window._unifiedCameraCallback) {
            const cb = window._unifiedCameraCallback;
            window._unifiedCameraCallback = null;
            cb(file);
            return;
        }

        // Default: If source is water or recent meal, go straight to analysis
        if (typeof mealCameraSource !== 'undefined' && (mealCameraSource === 'water' || mealCameraSource === 'recent')) {
            const savedRecentMeal = _pendingRecentMeal;
            closeUnifiedCamera();
            _pendingRecentMeal = savedRecentMeal; // Restore it
            useMealPhoto();
            return;
        }

        // Close camera and show the existing meal preview flow
        const savedRecentMealPreview = _pendingRecentMeal;
        closeUnifiedCamera();
        _pendingRecentMeal = savedRecentMealPreview; // Restore it for preview

        const reader = new FileReader();
        reader.onload = function(e) {
            showMealPhotoPreview(e.target.result);
            // Pre-fill the description field in the preview modal
            if (description) {
                const previewDesc = document.getElementById('meal-photo-description');
                if (previewDesc) previewDesc.value = description;
            }
        };
        reader.readAsDataURL(file);
    }, 'image/jpeg', 0.85);
}

// --- Manual barcode entry toggle ---
function showManualBarcodeEntry() {
    const row = document.getElementById('manual-barcode-row');
    const statusEl = document.getElementById('barcode-scan-status');
    const video = document.getElementById('unified-camera-video');

    if (row) {
        const isVisible = row.style.display === 'flex';
        row.style.display = isVisible ? 'none' : 'flex';
        
        if (!isVisible) {
            document.getElementById('barcode-manual-input').focus();
            if (video && unifiedCameraStream && !barcodeScanInterval) {
                statusEl.textContent = 'Scanning for barcodes...';
                startBarcodeScanLoop(video);
            }
        } else {
            stopBarcodeScanLoop();
            statusEl.textContent = 'Tap the barcode icon to scan';
        }
    }
}

function lookupManualBarcode() {
    const input = document.getElementById('barcode-manual-input');
    const code = input ? input.value.trim() : '';
    if (!code) {
        showToast('Please enter a barcode number.', 'warning');
        return;
    }
    showToast('Looking up product...', 'info');
    onBarcodeDetected(code);
}

// --- Barcode lookup (called from result modal "View & Log") ---
async function lookupBarcode(barcode) {
    // This function is kept for any external callers; main flow uses onBarcodeDetected
    await onBarcodeDetected(barcode);
}

function showBarcodeResult() {
    if (!barcodeProductData) return;

    // Close the unified camera — user is moving to the result modal
    closeUnifiedCamera();

    const modal = document.getElementById('barcode-result-modal');
    if (!modal) return;

    // Product info
    document.getElementById('barcode-product-name').textContent = barcodeProductData.name;
    document.getElementById('barcode-product-brand').textContent = barcodeProductData.brand;
    document.getElementById('barcode-product-quantity').textContent = barcodeProductData.quantity;

    const img = document.getElementById('barcode-product-image');
    if (barcodeProductData.image) {
        img.src = barcodeProductData.image;
        img.style.display = 'block';
    } else {
        img.style.display = 'none';
    }

    // Serving label
    const servingLabel = document.getElementById('barcode-serving-size-label');
    if (barcodeProductData.isPerServing && barcodeProductData.servingSize) {
        servingLabel.textContent = `(${barcodeProductData.servingSize} each)`;
    } else {
        servingLabel.textContent = '(per 100g)';
    }

    // Determine unit hint for custom mode (g or ml)
    const unitEl = document.getElementById('barcode-custom-unit');
    const isLiquid = /ml|litr/i.test(barcodeProductData.quantity || '') || /ml|litr/i.test(barcodeProductData.servingSize || '');
    if (unitEl) unitEl.textContent = isLiquid ? 'ml' : 'g';

    // Show hint with serving weight if known
    const hintEl = document.getElementById('barcode-custom-hint');
    if (hintEl && barcodeProductData.servingWeightG) {
        hintEl.textContent = `1 serving = ${barcodeProductData.servingWeightG}${isLiquid ? 'ml' : 'g'}`;
    } else if (hintEl) {
        hintEl.textContent = '';
    }

    // Reset to servings mode
    barcodeAmountMode = 'servings';
    barcodeServings = 1;
    barcodeCustomAmount = '';
    setBarcodeAmountMode('servings');

    updateBarcodeNutritionDisplay();
    modal.style.display = 'flex';
}

function setBarcodeAmountMode(mode) {
    barcodeAmountMode = mode;
    const servingsBtn = document.getElementById('barcode-mode-servings');
    const customBtn = document.getElementById('barcode-mode-custom');
    const servingsRow = document.getElementById('barcode-servings-row');
    const customRow = document.getElementById('barcode-custom-row');

    if (mode === 'servings') {
        servingsBtn.style.background = 'var(--primary)';
        servingsBtn.style.color = '#fff';
        customBtn.style.background = 'transparent';
        customBtn.style.color = 'var(--text-muted, #888)';
        servingsRow.style.display = 'flex';
        customRow.style.display = 'none';
    } else {
        customBtn.style.background = 'var(--primary)';
        customBtn.style.color = '#fff';
        servingsBtn.style.background = 'transparent';
        servingsBtn.style.color = 'var(--text-muted, #888)';
        servingsRow.style.display = 'none';
        customRow.style.display = 'flex';
        // Pre-fill with serving weight if available
        const input = document.getElementById('barcode-custom-amount');
        if (input && !input.value && barcodeProductData && barcodeProductData.servingWeightG) {
            input.value = barcodeProductData.servingWeightG;
            barcodeCustomAmount = String(barcodeProductData.servingWeightG);
        }
        if (input) input.focus();
    }
    updateBarcodeNutritionDisplay();
}

function adjustBarcodeServings(delta) {
    barcodeServings = Math.max(0.5, barcodeServings + delta);
    document.getElementById('barcode-servings-display').textContent = barcodeServings % 1 === 0 ? barcodeServings : barcodeServings.toFixed(1);
    updateBarcodeNutritionDisplay();
}

function onBarcodeCustomAmountChange() {
    const input = document.getElementById('barcode-custom-amount');
    barcodeCustomAmount = input ? input.value : '';
    updateBarcodeNutritionDisplay();
}

// Returns { multiplier, per } based on current mode
function getBarcodeMultiplier() {
    if (!barcodeProductData) return { multiplier: 0, per: barcodeProductData?.perServing || {} };
    if (barcodeAmountMode === 'custom') {
        const grams = parseFloat(barcodeCustomAmount) || 0;
        // per100g values × (grams / 100)
        return { multiplier: grams / 100, per: barcodeProductData.per100g };
    }
    return { multiplier: barcodeServings, per: barcodeProductData.perServing };
}

function updateBarcodeNutritionDisplay() {
    if (!barcodeProductData) return;
    const { multiplier, per } = getBarcodeMultiplier();

    document.getElementById('barcode-calories').textContent = Math.round(per.calories * multiplier);
    document.getElementById('barcode-protein').textContent = Math.round(per.protein_g * multiplier) + 'g';
    document.getElementById('barcode-carbs').textContent = Math.round(per.carbs_g * multiplier) + 'g';
    document.getElementById('barcode-fat').textContent = Math.round(per.fat_g * multiplier) + 'g';

    // Extra nutrients
    const extras = document.getElementById('barcode-extra-nutrients');
    const extraItems = [
        { label: 'Fiber', value: per.fiber_g * multiplier, unit: 'g' },
        { label: 'Sugar', value: per.sugars_g * multiplier, unit: 'g' },
        { label: 'Sodium', value: per.sodium_mg * multiplier, unit: 'mg' }
    ].filter(item => item.value > 0);

    extras.innerHTML = extraItems.map(item =>
        `<div style="background:rgba(255,255,255,0.05); border-radius:10px; padding:10px; text-align:center;">
            <div style="font-size:1rem; font-weight:600; color:var(--text-main, #fff);">${Math.round(item.value)}${item.unit}</div>
            <div style="font-size:0.7rem; color:var(--text-muted, #888); margin-top:2px;">${item.label}</div>
        </div>`
    ).join('');
}

function closeBarcodeResult() {
    const modal = document.getElementById('barcode-result-modal');
    if (modal) modal.style.display = 'none';
    barcodeProductData = null;
    barcodeServings = 1;
    barcodeAmountMode = 'servings';
    barcodeCustomAmount = '';
}

async function logBarcodeAsMeal() {
    if (!barcodeProductData) return;

    // Capture all data before closeBarcodeResult() nulls barcodeProductData
    const { multiplier, per } = getBarcodeMultiplier();
    const barcode = barcodeProductData.barcode;
    const isLiquid = /ml|litr/i.test(barcodeProductData.quantity || '') || /ml|litr/i.test(barcodeProductData.servingSize || '');
    const unit = isLiquid ? 'ml' : 'g';
    const microSrc = barcodeAmountMode === 'custom' ? barcodeProductData.micro100g : barcodeProductData.micronutrients;
    const microScale = barcodeAmountMode === 'custom' ? multiplier : barcodeServings;

    // Build portion description based on mode
    let portion;
    if (barcodeAmountMode === 'custom') {
        const amt = parseFloat(barcodeCustomAmount) || 0;
        portion = `${amt}${unit}`;
    } else {
        const s = barcodeServings;
        if (barcodeProductData.isPerServing) {
            portion = `${s} serving${s !== 1 ? 's' : ''}${barcodeProductData.servingSize ? ' (' + barcodeProductData.servingSize + ')' : ''}`;
        } else {
            portion = `${Math.round(100 * s)}${unit}`;
        }
    }

    const foodItems = [{
        name: barcodeProductData.name + (barcodeProductData.brand ? ` (${barcodeProductData.brand})` : ''),
        portion: portion,
        calories: Math.round(per.calories * multiplier),
        protein_g: Math.round(per.protein_g * multiplier * 10) / 10,
        carbs_g: Math.round(per.carbs_g * multiplier * 10) / 10,
        fat_g: Math.round(per.fat_g * multiplier * 10) / 10,
        fiber_g: Math.round(per.fiber_g * multiplier * 10) / 10
    }];

    const totals = {
        calories: Math.round(per.calories * multiplier),
        protein_g: Math.round(per.protein_g * multiplier * 10) / 10,
        carbs_g: Math.round(per.carbs_g * multiplier * 10) / 10,
        fat_g: Math.round(per.fat_g * multiplier * 10) / 10,
        fiber_g: Math.round(per.fiber_g * multiplier * 10) / 10
    };

    const micronutrients = {
        vitamin_c_mg: Math.round((microSrc.vitamin_c_mg || 0) * microScale * 10) / 10,
        iron_mg: Math.round((microSrc.iron_mg || 0) * microScale * 10) / 10,
        calcium_mg: Math.round((microSrc.calcium_mg || 0) * microScale * 10) / 10,
        potassium_mg: Math.round((microSrc.potassium_mg || 0) * microScale * 10) / 10,
        vitamin_a_mcg: Math.round((microSrc.vitamin_a_mcg || 0) * microScale * 10) / 10,
        vitamin_d_mcg: Math.round((microSrc.vitamin_d_mcg || 0) * microScale * 10) / 10,
        b12_mcg: 0, omega3_g: 0, zinc_mg: 0, iodine_mcg: 0,
        selenium_mcg: 0, folate_mcg: 0, magnesium_mg: 0,
        vitamin_e_mg: 0, vitamin_k_mcg: 0
    };

    closeBarcodeResult();
    showToast('Logging barcode meal...', 'info');

    try {
        const mealType = typeof autoDetectMealType === 'function' ? autoDetectMealType() : selectedMealType;
        selectedMealType = mealType;

        const savedMeal = await saveMealLogWithType({
            foodItems,
            totals,
            micronutrients,
            confidence: 'high',
            mealType: mealType,
            inputMethod: 'barcode',
            notes: `Barcode scan: ${barcode}`
        });

        // Award points
        if (savedMeal && savedMeal[0]?.id) {
            try {
                await awardPointsForMeal(savedMeal[0].id, new Date().toISOString(), 'high', null);
            } catch (pointsError) {
                console.error('Error awarding points (meal still saved):', pointsError);
            }
        }

        await recalculateDailyNutrition();
        await loadTodayNutrition();
        try { await loadMicronutrientInsights(); } catch(e) {}
        try { if (typeof checkMealBadges === 'function') checkMealBadges(); } catch(e) {}

        showMealAnalysisSuccess({ totals }, null, savedMeal && savedMeal[0]);
    } catch (error) {
        console.error('Error logging barcode meal:', error);
        showToast('Failed to log meal. Please try again.', 'error');
    }

    barcodeProductData = null;
    barcodeServings = 1;
    barcodeAmountMode = 'servings';
    barcodeCustomAmount = '';
}

// Initialize calorie tracker when page loads
_runWhenDomReady(() => {
    // Initialize the last date tracker
    const today = getLocalDateString();
    if (!localStorage.getItem('lastCalorieTrackerDate')) {
        localStorage.setItem('lastCalorieTrackerDate', today);
    }
    syncNutritionRangeControls();

    // Instantly render cached nutrition data (no network delay)
    checkAndResetNewDay();
    renderCachedNutrition();

    // Then fetch fresh data in the background after auth is ready
    const waitForAuth = setInterval(async () => {
        if (window.currentUser?.id) {
            clearInterval(waitForAuth);
            // Load fresh data instantly to show to user
            await loadTodayNutrition();
            // Recalculate to ensure data is in sync (background process)
            await recalculateDailyNutrition();
            // Load again if recalculation changed anything
            loadTodayNutrition();
        }
    }, 50);
    
    // Fallback if auth never resolves within 5 seconds
    setTimeout(() => clearInterval(waitForAuth), 5000);
});
