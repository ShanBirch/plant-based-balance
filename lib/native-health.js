/**
 * Native Health Bridge
 *
 * Reads health data from Health Connect (Android) and HealthKit (iOS)
 * via the @capgo/capacitor-health plugin when running as a native app.
 *
 * Falls back gracefully to the existing Fitbit, WHOOP and Oura integrations
 * when running as a web app.
 */

// Check if we're running inside Capacitor native shell
function isNativeApp() {
  return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}

// Data types supported by @capgo/capacitor-health (camelCase, NOT Health Connect raw names)
const READ_TYPES = [
  'steps',
  'calories',
  'sleep',
  // Workouts is a separate Health Connect / HealthKit scope. Steps alone
  // cannot tell us that a member completed a walk worth sharing.
  'workouts',
];

const NATIVE_HEALTH_DIAGNOSTIC_VERSION = '20260912-connection-v1';
const _nativeHealthDiagnosticTimes = new Map();

// Use the existing private activity log. Record transport outcomes, never raw
// health samples, sleep durations, credentials, or a second user's account.
async function _logNativeHealthDiagnostic(stage, details = {}, client, userId) {
  const currentId = window.currentUser?.id;
  if (!currentId || (userId && userId !== currentId)) return;
  const db = client || window.supabaseClient;
  if (!db) return;
  const key = `${currentId}:${stage}:${details.status || ''}:${details.error_kind || ''}`;
  const now = Date.now();
  if (now - (_nativeHealthDiagnosticTimes.get(key) || 0) < 60000) return;
  _nativeHealthDiagnosticTimes.set(key, now);
  try {
    const { error } = await db.from('user_activity').insert({
      user_id: currentId,
      activity_type: 'native_health_diagnostic',
      activity_data: {
        version: NATIVE_HEALTH_DIAGNOSTIC_VERSION,
        stage,
        ...details,
        native: isNativeApp(),
        user_agent: String(window.navigator?.userAgent || '').slice(0, 320),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        recorded_at: new Date().toISOString(),
      },
    });
    if (error) _nativeHealthDiagnosticTimes.delete(key);
  } catch (_) {
    _nativeHealthDiagnosticTimes.delete(key);
  }
}

function _nativeHealthErrorKind(error) {
  const message = String(error?.message || error?.errorMessage || error || '');
  if (/permission|authoriz|denied|security/i.test(message)) return 'permission';
  if (/timeout|timed out/i.test(message)) return 'timeout';
  if (/network|fetch|offline|connection/i.test(message)) return 'network';
  if (/rate.?limit|quota|too many/i.test(message)) return 'rate_limit';
  return 'other';
}

async function _nativeHealthReadWithTimeout(read) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(read),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Native health read timed out')), 15000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Initialize native health integration
 * Call this during app startup — it will no-op on web
 */
async function initNativeHealth() {
  if (!isNativeApp()) {
    console.log('[NativeHealth] Not a native app, skipping Health Connect/HealthKit init');
    return false;
  }

  try {
    _logNativeHealthDiagnostic('init', { status: 'started' });
    // Plugin is injected by the Capacitor native shell — must NOT use dynamic
    // import() because dashboard.html is loaded remotely from a CDN with no bundler.
    const CapacitorHealth = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Health;
    if (!CapacitorHealth) {
      window._nativeHealthLastError = 'Capacitor.Plugins.Health not found (plugin not installed in native shell)';
      console.error('[NativeHealth] Capacitor.Plugins.Health is missing');
      _logNativeHealthDiagnostic('init', { status: 'plugin_missing' });
      if (typeof showWearableToast === 'function') showWearableToast('Health plugin missing from native shell');
      return false;
    }

    // Check if Health Connect / HealthKit is available on this device
    const available = await _nativeHealthReadWithTimeout(() => CapacitorHealth.isAvailable());
    console.log('[NativeHealth] isAvailable result:', JSON.stringify(available));
    if (!available || !available.available) {
      const reason = (available && available.reason) ? available.reason : 'unknown';
      window._nativeHealthLastError = 'isAvailable=false (' + reason + ')';
      _logNativeHealthDiagnostic('init', { status: 'unavailable' });
      console.log('[NativeHealth] Health platform not available on this device', available);
      if (typeof showWearableToast === 'function') {
        showWearableToast('Health unavailable: ' + reason);
      }
      return false;
    }

    // Request only the read scopes used by the visible Balance features.
    // On iOS this triggers the per-type HealthKit permission sheet.
    // Reopening a connected app should not launch another authorization flow.
    // Older shells without checkAuthorization retain the original request path.
    let permissions;
    if (typeof CapacitorHealth.checkAuthorization === 'function') {
      permissions = await _nativeHealthReadWithTimeout(() => CapacitorHealth.checkAuthorization({ read: READ_TYPES }));
    }
    if (!READ_TYPES.every(type => (permissions?.readAuthorized || []).includes(type))) {
      permissions = await CapacitorHealth.requestAuthorization({ read: READ_TYPES });
    }

    console.log('[NativeHealth] Authorization result:', JSON.stringify(permissions));

    window._nativeHealthReady = true;
    window._CapacitorHealth = CapacitorHealth;
    _logNativeHealthDiagnostic('init', { status: 'ready', read_authorized: READ_TYPES.filter(type => (permissions?.readAuthorized || []).includes(type)) });

    return true;
  } catch (err) {
    const msg = (err && (err.message || err.errorMessage)) || String(err);
    window._nativeHealthLastError = msg;
    window._nativeHealthReady = false;
    _logNativeHealthDiagnostic('init', { status: 'failed', error_kind: _nativeHealthErrorKind(err) });
    console.error('[NativeHealth] Init failed:', err);
    if (typeof showWearableToast === 'function') {
      showWearableToast('Health init error: ' + msg);
    }
    return false;
  }
}

function _rangeForDaysBack(daysBack) {
  const now = new Date();
  const startDate = new Date();
  startDate.setDate(now.getDate() - daysBack);
  startDate.setHours(0, 0, 0, 0);

  const endDate = daysBack === 0 ? now : new Date(startDate);
  if (daysBack > 0) endDate.setHours(23, 59, 59, 999);

  return { startDate, endDate };
}

function _nativeLocalDateString(date = new Date()) {
  if (typeof getLocalDateString === 'function') return getLocalDateString(date);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function _dateFromNativeSample(sample) {
  const raw = sample?.startDate || sample?.startTime || sample?.date || sample?.endDate || sample?.endTime;
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return _nativeLocalDateString(d);
}

/**
 * Get today's step count from Health Connect / HealthKit
 */
async function getNativeSteps(daysBack = 0) {
  if (!window._nativeHealthReady || !window._CapacitorHealth) return null;

  try {
    const { startDate, endDate } = _rangeForDaysBack(daysBack);
    const result = await _nativeHealthReadWithTimeout(() => window._CapacitorHealth.queryAggregated({
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      dataType: 'steps',
      bucket: 'day',
      aggregation: 'sum',
    }));

    const samples = result?.samples || [];
    _logNativeHealthDiagnostic('steps_read', { status: samples.length ? 'received' : 'empty', sample_count: samples.length });
    // This query returns a daily aggregate. Repeated buckets overlap.
    return samples.reduce((best, s) => Math.max(best, Number(s.value) || 0), 0);
  } catch (err) {
    _logNativeHealthDiagnostic('steps_read', { status: 'failed', error_kind: _nativeHealthErrorKind(err) });
    console.error('[NativeHealth] Error reading steps:', err);
    return null;
  }
}

/**
 * Get daily step counts from Health Connect / HealthKit for a recent range.
 * Uses a daily aggregate query when the native plugin provides bucket dates,
 * with a short day-by-day fallback for older plugin result shapes.
 */
async function getNativeStepsRange(daysBack = 30) {
  if (!window._nativeHealthReady || !window._CapacitorHealth) return [];

  const cappedDaysBack = Math.max(0, Math.min(Number(daysBack) || 0, 365));
  const now = new Date();
  const startDate = new Date();
  startDate.setDate(now.getDate() - cappedDaysBack);
  startDate.setHours(0, 0, 0, 0);

  try {
    const result = await _nativeHealthReadWithTimeout(() => window._CapacitorHealth.queryAggregated({
      startDate: startDate.toISOString(),
      endDate: now.toISOString(),
      dataType: 'steps',
      bucket: 'day',
      aggregation: 'sum',
    }));

    const byDate = {};
    for (const sample of (result?.samples || [])) {
      const date = _dateFromNativeSample(sample);
      const value = Math.round(Number(sample?.value || 0));
      if (!date || value <= 0) continue;
      byDate[date] = Math.max(byDate[date] || 0, value);
    }

    const records = Object.entries(byDate)
      .map(([date, steps]) => ({ date, steps }))
      .sort((a, b) => a.date.localeCompare(b.date));
    if (records.length > 1 || (records.length === 1 && cappedDaysBack <= 1)) return records;
  } catch (err) {
    console.warn('[NativeHealth] Range step aggregate failed, trying daily fallback:', err);
  }

  const fallbackDays = Math.min(cappedDaysBack, 30);
  const records = [];
  for (let days = fallbackDays; days >= 0; days--) {
    const steps = await getNativeSteps(days);
    if (steps == null || steps <= 0) continue;
    const date = new Date();
    date.setDate(date.getDate() - days);
    records.push({ date: _nativeLocalDateString(date), steps: Math.round(steps) });
  }
  return records;
}

/**
 * Get sleep data from Health Connect / HealthKit
 */
async function getNativeSleep(daysBack = 1) {
  if (!window._nativeHealthReady || !window._CapacitorHealth) return null;

  try {
    const now = new Date();
    const startDate = new Date();
    startDate.setDate(now.getDate() - daysBack);
    startDate.setHours(0, 0, 0, 0);

    const result = await _nativeHealthReadWithTimeout(() => window._CapacitorHealth.readSamples({
      startDate: startDate.toISOString(),
      endDate: now.toISOString(),
      dataType: 'sleep',
      limit: 200,
    }));

    const samples = result?.samples || [];
    if (samples.length === 0) return null;

    // Only count actual asleep states (skip 'inBed' / 'awake')
    const ASLEEP_STATES = new Set(['asleep', 'rem', 'deep', 'light']);

    let totalMinutes = 0;
    samples.forEach(s => {
      if (!s.startDate || !s.endDate) return;
      if (s.sleepState && !ASLEEP_STATES.has(s.sleepState)) return;
      totalMinutes += (new Date(s.endDate) - new Date(s.startDate)) / 60000;
    });

    if (totalMinutes <= 0) return null;

    const hours = Math.floor(totalMinutes / 60);
    const mins = Math.round(totalMinutes % 60);

    return {
      totalMinutes: Math.round(totalMinutes),
      formatted: `${hours}h ${mins}m`,
      sessions: samples.length,
    };
  } catch (err) {
    console.error('[NativeHealth] Error reading sleep:', err);
    return null;
  }
}

/**
 * Get active calories from Health Connect / HealthKit
 */
async function getNativeCalories(daysBack = 0) {
  if (!window._nativeHealthReady || !window._CapacitorHealth) return null;

  try {
    const { startDate, endDate } = _rangeForDaysBack(daysBack);
    const result = await _nativeHealthReadWithTimeout(() => window._CapacitorHealth.queryAggregated({
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      dataType: 'calories',
      bucket: 'day',
      aggregation: 'sum',
    }));

    const samples = result?.samples || [];
    _logNativeHealthDiagnostic('calories_read', { status: samples.length ? 'received' : 'empty', sample_count: samples.length });
    const total = samples.reduce((sum, s) => sum + (s.value || 0), 0);
    return Math.round(total);
  } catch (err) {
    _logNativeHealthDiagnostic('calories_read', { status: 'failed', error_kind: _nativeHealthErrorKind(err) });
    console.error('[NativeHealth] Error reading calories:', err);
    return null;
  }
}

const NATIVE_WORKOUT_MINUTES = 8;

function _nativeLocalDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return new Date().toISOString().slice(0, 10);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function _nativeWorkoutActivityType(value) {
  const type = String(value || '').toLowerCase();
  if (type.includes('walk')) return 'walking';
  if (type.includes('hike')) return 'hiking';
  if (type.includes('run') || type.includes('jog')) return 'running';
  if (type.includes('cycl') || type.includes('bike')) return 'cycling';
  if (type.includes('swim')) return 'swimming';
  if (type.includes('yoga')) return 'yoga';
  if (type.includes('pilates')) return 'pilates';
  if (type.includes('dance')) return 'dance';
  if (type.includes('box')) return 'boxing';
  if (type.includes('tennis')) return 'tennis';
  if (type.includes('martial') || type.includes('kickbox')) return 'martial_arts';
  if (type.includes('strength') || type.includes('weight') || type.includes('training')) return 'fitness_class';
  return 'other';
}

function _nativeWorkoutLabel(type) {
  const labels = {
    walking: 'Walk', hiking: 'Hike', running: 'Run', cycling: 'Ride', swimming: 'Swim',
    yoga: 'Yoga', pilates: 'Pilates', dance: 'Dance', boxing: 'Boxing', tennis: 'Tennis',
    martial_arts: 'Martial arts', fitness_class: 'Workout', other: 'Activity'
  };
  return labels[type] || 'Activity';
}

function _nativeHealthPlatform() {
  try {
    const platform = window.Capacitor?.getPlatform?.();
    return platform === 'ios' ? 'ios' : 'android';
  } catch (_) {
    return 'android';
  }
}

function _mapNativeWorkout(workout) {
  const startTime = String(workout?.startDate || '');
  const endTime = String(workout?.endDate || '');
  const start = new Date(startTime);
  const end = new Date(endTime);
  const durationSeconds = Number(workout?.duration || 0);
  const elapsedSeconds = !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())
    ? Math.max(0, (end.getTime() - start.getTime()) / 1000)
    : 0;
  const durationMinutes = Math.max(0, Math.round((durationSeconds || elapsedSeconds) / 60));
  if (!startTime || !durationMinutes || durationMinutes < NATIVE_WORKOUT_MINUTES) return null;

  const nativePlatform = _nativeHealthPlatform();
  const rawId = String(workout?.platformId || `${workout?.sourceId || nativePlatform}:${startTime}:${endTime}:${workout?.workoutType || 'other'}`);
  const activityType = _nativeWorkoutActivityType(workout?.workoutType);
  const distanceMeters = Math.max(0, Number(workout?.totalDistance || 0));
  const calories = Math.max(0, Math.round(Number(workout?.totalEnergyBurned || 0)));

  return {
    activity_type: activityType,
    activity_label: _nativeWorkoutLabel(activityType),
    duration_minutes: durationMinutes,
    intensity: 'moderate',
    estimated_calories: calories || null,
    activity_date: _nativeLocalDate(startTime),
    source: 'native_health',
    external_activity_id: `native:${rawId}`,
    source_metadata: {
      provider: nativePlatform === 'ios' ? 'Apple Health' : 'Health Connect',
      native_platform: nativePlatform,
      platform_id: workout?.platformId || null,
      source_name: workout?.sourceName || null,
      source_id: workout?.sourceId || null,
      workout_type: workout?.workoutType || 'other',
      start_time: startTime,
      end_time: endTime || null,
      distance_meters: distanceMeters || null,
      distance_km: distanceMeters ? Number((distanceMeters / 1000).toFixed(2)) : null
    }
  };
}

function _isSameImportedMovement(candidate, existing) {
  if (!existing || existing.source === 'native_health') return false;
  if (existing.activity_type !== candidate.activity_type || existing.activity_date !== candidate.activity_date) return false;

  const existingStart = new Date(existing.source_metadata?.start_time || '').getTime();
  const candidateStart = new Date(candidate.source_metadata?.start_time || '').getTime();
  if (!Number.isNaN(existingStart) && !Number.isNaN(candidateStart)) {
    const startsTogether = Math.abs(existingStart - candidateStart) <= 15 * 60 * 1000;
    const similarDuration = Math.abs(Number(existing.duration_minutes || 0) - Number(candidate.duration_minutes || 0)) <= 15;
    return startsTogether && similarDuration;
  }
  return false;
}

/**
 * Read workout sessions from Health Connect / HealthKit.  The plugin pages
 * results, so collect all recent sessions rather than dropping a long day.
 */
async function getNativeWorkouts(daysBack = 2) {
  if (!window._nativeHealthReady || !window._CapacitorHealth) return [];

  try {
    const { startDate, endDate } = _rangeForDaysBack(daysBack);
    let anchor = null;
    let pageCount = 0;
    const workouts = [];
    do {
      const result = await window._CapacitorHealth.queryWorkouts({
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
        limit: 100,
        ...(anchor ? { anchor } : {})
      });
      workouts.push(...(result?.workouts || []));
      anchor = result?.anchor || null;
      pageCount += 1;
    } while (anchor && pageCount < 5);
    return workouts;
  } catch (err) {
    console.warn('[NativeHealth] Error reading workouts:', err);
    return [];
  }
}

/**
 * Bring recent phone/watch workout sessions into activity_logs so the same
 * share card works regardless of whether Fitbit or Health Connect detected it.
 */
async function syncNativeWorkoutsForSharing(supabaseClient, userId, daysBack = 2) {
  if (!window._nativeHealthReady || !window._CapacitorHealth) return [];
  if (!supabaseClient || !userId) return [];

  try {
    const mapped = (await getNativeWorkouts(daysBack)).map(_mapNativeWorkout).filter(Boolean);
    if (!mapped.length) return [];

    const dates = [...new Set(mapped.map(activity => activity.activity_date))];
    const { data: existing, error: existingError } = await supabaseClient
      .from('activity_logs')
      .select('id, source, external_activity_id, activity_type, activity_date, duration_minutes, source_metadata')
      .eq('user_id', userId)
      .in('source', ['native_health', 'fitbit'])
      .in('activity_date', dates)
      .limit(250);
    if (existingError) throw existingError;

    const existingRows = existing || [];
    const imported = [];
    for (const activity of mapped) {
      const ownRecord = existingRows.find(row => row.source === 'native_health' && row.external_activity_id === activity.external_activity_id);
      if (ownRecord) {
        const { error } = await supabaseClient
          .from('activity_logs')
          .update({
            activity_type: activity.activity_type,
            activity_label: activity.activity_label,
            duration_minutes: activity.duration_minutes,
            intensity: activity.intensity,
            estimated_calories: activity.estimated_calories,
            activity_date: activity.activity_date,
            source_metadata: activity.source_metadata
          })
          .eq('id', ownRecord.id);
        if (error) throw error;
        continue;
      }

      // A Fitbit auto-detected walk can also arrive through Health Connect.
      // Keep one canonical share opportunity rather than double-counting it.
      if (existingRows.some(row => _isSameImportedMovement(activity, row))) continue;

      const { data, error } = await supabaseClient
        .from('activity_logs')
        .insert({ user_id: userId, ...activity, imported_at: new Date().toISOString(), shared_to_feed: false })
        .select()
        .single();
      if (error) {
        // The unique source/external-id index protects a second foreground
        // resume from inserting the same workout while this request is in flight.
        if (error.code === '23505') continue;
        throw error;
      }
      if (data) {
        imported.push(data);
        existingRows.push(data);
      }
    }
    return imported;
  } catch (err) {
    console.warn('[NativeHealth] Workout share sync failed:', err);
    return [];
  }
}

const _appleHealthActiveEnergySync = new Map();

async function syncAppleHealthActiveEnergy() {
  const userId = window.currentUser?.id;
  const client = window.supabaseClient;
  const health = window._CapacitorHealth;
  const connected = () => {
    try { return window.localStorage?.getItem('healthConnectEnabled') === 'true'; }
    catch (_) { return false; }
  };
  if (!userId || !client || !health || window.guestMode ||
      window.Capacitor?.getPlatform?.() !== 'ios' || !connected()) return;

  const now = Date.now();
  if (now < (_appleHealthActiveEnergySync.get(userId) || 0)) return;
  _appleHealthActiveEnergySync.set(userId, now + 60 * 60 * 1000);

  let stage = 'active_energy_read';
  try {
    // Use completed local days so a partial day never becomes the saved total.
    const end = new Date();
    end.setHours(0, 0, 0, 0);
    const start = new Date(end);
    start.setDate(start.getDate() - 30);
    const { samples = [] } = await _nativeHealthReadWithTimeout(() => health.queryAggregated({
      startDate: start.toISOString(),
      endDate: end.toISOString(),
      dataType: 'calories',
      bucket: 'day',
      aggregation: 'sum',
    }));

    const firstDate = _nativeLocalDateString(start);
    const today = _nativeLocalDateString(end);
    const byDate = new Map();
    for (const sample of samples) {
      const date = _dateFromNativeSample(sample);
      const kcal = Math.round(Number(sample?.value));
      if (!date || date < firstDate || date >= today || sample.unit !== 'kilocalorie' ||
          !Number.isFinite(kcal) || kcal <= 0 || kcal > 30000) continue;
      byDate.set(date, Math.max(kcal, byDate.get(date) || 0));
    }

    if (window.currentUser?.id !== userId || !connected()) {
      _appleHealthActiveEnergySync.delete(userId);
      return;
    }
    if (!byDate.size) {
      _logNativeHealthDiagnostic(stage, { status: 'empty' }, client, userId);
      return;
    }

    stage = 'active_energy_save';
    const { data, error } = await client.rpc('fill_apple_health_active_energy', {
      p_expected_user_id: userId,
      p_days: Array.from(byDate, ([date, active_calories]) => ({ date, active_calories })),
    });
    if (error) throw error;
    _logNativeHealthDiagnostic(stage, { status: 'complete', days_received: byDate.size, days_saved: data }, client, userId);
  } catch (error) {
    _appleHealthActiveEnergySync.set(userId, Date.now() + 60000);
    _logNativeHealthDiagnostic(stage, { status: 'failed', error_kind: _nativeHealthErrorKind(error) }, client, userId);
  }
}

/**
 * Get a full health summary (today's data from all sources)
 * This is the main function your dashboard can call
 */
async function getNativeHealthSummary() {
  if (!window._nativeHealthReady) return null;

  void syncAppleHealthActiveEnergy();
  const [steps, sleep, calories] = await Promise.all([
    getNativeSteps(0),
    getNativeSleep(1),
    getNativeCalories(0),
  ]);

  return {
    steps,
    heartRate: null,
    sleep,
    calories,
    source: 'native',
    timestamp: new Date().toISOString(),
  };
}

/**
 * Sync native sleep data to the DB so the sleep challenge can score it.
 * Reads the past 7 days from HealthKit/Health Connect and saves any days
 * not already covered by a wearable (WHOOP/Oura) into oura_sleep.
 * Safe to call on startup and periodically — skips days that already have data.
 */
async function syncNativeSleepForChallenge(supabaseClient, userId) {
  if (!window._nativeHealthReady || !window._CapacitorHealth) {
    _logNativeHealthDiagnostic('sleep_sync', { status: 'bridge_not_ready' }, supabaseClient, userId);
    return;
  }
  if (!supabaseClient || !userId) return;

  let stage = 'sleep_read';
  try {
    const now = new Date();
    const startDate = new Date();
    startDate.setDate(now.getDate() - 7);
    startDate.setHours(0, 0, 0, 0);
    const startStr = _nativeLocalDateString(startDate);

    const result = await _nativeHealthReadWithTimeout(() => window._CapacitorHealth.readSamples({
      startDate: startDate.toISOString(),
      endDate: now.toISOString(),
      dataType: 'sleep',
      limit: 500,
    }));

    const samples = result?.samples || [];
    _logNativeHealthDiagnostic('sleep_read', { status: samples.length ? 'received' : 'empty', sample_count: samples.length }, supabaseClient, userId);
    if (samples.length === 0) return;

    const ASLEEP_STATES = new Set(['asleep', 'rem', 'deep', 'light']);

    // Group asleep sessions by the date the user woke up
    const byDate = {};
    for (const s of samples) {
      if (!s.startDate || !s.endDate) continue;
      if (s.sleepState && !ASLEEP_STATES.has(s.sleepState)) continue;
      const endDt = new Date(s.endDate);
      const durationMins = Math.round((endDt - new Date(s.startDate)) / 60000);
      if (!Number.isFinite(durationMins) || durationMins <= 0) continue;
      // Weekly Goals and Google Fit use the local waking date. Converting to
      // UTC first moves Australian morning sleep into the preceding day/week.
      const dateStr = _nativeLocalDateString(endDt);
      byDate[dateStr] = (byDate[dateStr] || 0) + durationMins;
    }

    if (Object.keys(byDate).length === 0) {
      _logNativeHealthDiagnostic('sleep_sync', { status: 'no_usable_samples' }, supabaseClient, userId);
      return;
    }

    stage = 'sleep_coverage_read';
    const [ouraRes, whoopRes] = await Promise.all([
      supabaseClient.from('oura_sleep').select('date').eq('user_id', userId).gte('date', startStr),
      supabaseClient.from('whoop_sleep').select('date').eq('user_id', userId).gte('date', startStr),
    ]);

    if (ouraRes.error) throw ouraRes.error;
    if (whoopRes.error) throw whoopRes.error;

    const coveredDates = new Set([
      ...((ouraRes.data || []).map(r => r.date)),
      ...((whoopRes.data || []).map(r => r.date)),
    ]);

    let anyInserted = false;
    let saved = 0;
    let failed = 0;
    stage = 'sleep_save';
    for (const [date, totalMinutes] of Object.entries(byDate)) {
      if (totalMinutes < 60) continue;
      if (coveredDates.has(date)) continue;

      const { error } = await supabaseClient
        .from('oura_sleep')
        .insert({ user_id: userId, date, total_sleep_minutes: totalMinutes, sleep_score: null, deep_minutes: null });

      if (error) {
        failed++;
        _logNativeHealthDiagnostic('sleep_save', { status: 'failed', error_kind: _nativeHealthErrorKind(error), error_code: String(error.code || '').slice(0, 40) }, supabaseClient, userId);
        console.warn('[NativeHealth] Sleep save failed:', date, error);
      } else {
        saved++;
        anyInserted = true;
      }
    }

    _logNativeHealthDiagnostic('sleep_sync', { status: failed ? 'save_failed' : 'complete', days_received: Object.keys(byDate).length, days_saved: saved, days_failed: failed, latest_date: Object.keys(byDate).sort().pop() }, supabaseClient, userId);

    if (anyInserted && typeof refreshChallengeProgress === 'function') {
      refreshChallengeProgress();
    }
  } catch (err) {
    _logNativeHealthDiagnostic(stage, { status: 'failed', error_kind: _nativeHealthErrorKind(err), error_code: String(err?.code || '').slice(0, 40) }, supabaseClient, userId);
    console.warn('[NativeHealth] Sleep-challenge sync failed:', err);
  }
}

/**
 * Sync recent native step rows for Activity Insights, not only step challenges.
 */
async function syncNativeStepsForInsights(supabaseClient, userId, daysBack = 30) {
  if (!window._nativeHealthReady || !window._CapacitorHealth) return [];
  if (!supabaseClient || !userId) return [];

  try {
    const records = await getNativeStepsRange(daysBack);
    // Save today before the backfill, even on a short app session.
    for (const record of [...records].reverse()) {
      if (window.currentUser?.id !== userId) return [];
      if (!record?.date || !record.steps || record.steps <= 0) continue;
      const result = await supabaseClient.rpc('upsert_native_daily_steps', {
        p_user_id: userId,
        p_date: record.date,
        p_steps: Math.round(record.steps),
      });
      if (result?.error) {
        _logNativeHealthDiagnostic('steps_save', { status: 'failed' });
        continue;
      }
      if (record.date === _nativeLocalDateString() && record.steps >= 10000 && window.currentUser?.id === userId) {
        window.checkStepXpReward?.(record.steps);
      }
    }
    return records;
  } catch (err) {
    console.warn('[NativeHealth] Step insights sync failed:', err);
    return [];
  }
}

// Export to window so dashboard.html can use them
let _nativeHealthRecovery = null;
let _nativeHealthRecoveryUser = null;
let _nativeHealthRecoveryAt = 0;

async function recoverNativeHealthConnection() {
  const userId = window.currentUser?.id;
  const client = window.supabaseClient;
  if (!isNativeApp() || !userId || !client) return;
  if (_nativeHealthRecovery && _nativeHealthRecoveryUser === userId) return _nativeHealthRecovery;
  if (_nativeHealthRecoveryUser === userId && Date.now() - _nativeHealthRecoveryAt < 60000) return;
  _nativeHealthRecoveryUser = userId;
  _nativeHealthRecoveryAt = Date.now();
  const job = (async () => {
    // A saved "connected" flag is not a live native bridge. Reattach without
    // opening permissions, including when returning from Android Settings.
    if (!await window.NativeHealth.checkPermission({ force: true })) return;
    if (window.currentUser?.id !== userId) return;
    await Promise.allSettled([
      syncNativeSleepForChallenge(client, userId),
      syncNativeStepsForInsights(client, userId, 1),
      getNativeHealthSummary().then(summary => {
        if (window.currentUser?.id === userId && summary && typeof updateDashboardWithHealthData === 'function') {
          updateDashboardWithHealthData(summary);
        }
      }),
    ]);
  })();
  _nativeHealthRecovery = job;
  try { return await job; }
  finally { if (_nativeHealthRecovery === job) _nativeHealthRecovery = null; }
}

window.NativeHealth = {
  isNativeApp,
  init: initNativeHealth,
  recoverConnection: recoverNativeHealthConnection,
  getSteps: getNativeSteps,
  getStepsRange: getNativeStepsRange,
  getSleep: getNativeSleep,
  getCalories: getNativeCalories,
  getWorkouts: getNativeWorkouts,
  getSummary: getNativeHealthSummary,
  syncSleepForChallenge: syncNativeSleepForChallenge,
  syncStepsForInsights: syncNativeStepsForInsights,
  syncWorkoutsForSharing: syncNativeWorkoutsForSharing,

  /**
   * Lightweight permission check — uses checkAuthorization() which does NOT
   * re-prompt the user. Use this when rechecking after the user returns from
   * the system Health permission UI.
   */
  checkPermission: async function(options = {}) {
    if (window._nativeHealthReady && !options.force) return true;
    if (!isNativeApp()) return false;
    try {
      const CapacitorHealth = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Health;
      if (!CapacitorHealth) return false;
      const available = await _nativeHealthReadWithTimeout(() => CapacitorHealth.isAvailable());
      if (!available || !available.available) return false;

      const status = await _nativeHealthReadWithTimeout(() => CapacitorHealth.checkAuthorization({
        read: READ_TYPES,
      }));

      const granted = (status?.readAuthorized || []).length > 0;
      _logNativeHealthDiagnostic('permission_check', { status: granted ? 'granted' : 'not_granted', read_authorized: READ_TYPES.filter(type => (status?.readAuthorized || []).includes(type)) });
      window._nativeHealthReady = granted;
      if (granted) {
        window._nativeHealthReady = true;
        window._CapacitorHealth = CapacitorHealth;
      }
      return granted;
    } catch (error) {
      window._nativeHealthReady = false;
      _logNativeHealthDiagnostic('permission_check', { status: 'failed', error_kind: _nativeHealthErrorKind(error) });
      return false;
    }
  },
};
