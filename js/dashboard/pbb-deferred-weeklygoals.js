(function(){
  'use strict';

  if (window.__pbbWeeklyGoalsModuleLoaded) {
    if (window.weeklyGoals && typeof window.weeklyGoals.refresh === 'function') {
      setTimeout(function(){ window.weeklyGoals.refresh(); }, 0);
    }
    return;
  }
  window.__pbbWeeklyGoalsModuleLoaded = true;

  const MAX_GOALS = 3;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const TABLE_NAME = 'weekly_goals';
  const XP_PER_COMPLETED_GOAL = 10;
  const XP_ALL_GOALS_BONUS = 20;
  const XP_WEEKLY_GOAL_CAP = 50;

  const GOAL_CATALOG = [
    {
      category: 'Body',
      blurb: 'Scale trend or weigh-in rhythm',
      short: 'B',
      accent: '#e11d48',
      soft: '#fff1f2',
      border: '#fecdd3',
      gradient: 'linear-gradient(135deg,#fb7185,#f97316)',
      goals: [
        { id: 'weight_loss', label: 'Lose weight', target: 0.5, unit: 'kg', min: 0.1, max: 2, step: 0.1 },
        { id: 'weight_gain', label: 'Gain weight', target: 0.5, unit: 'kg', min: 0.1, max: 2, step: 0.1 },
        { id: 'weigh_in_days', label: 'Sunday weigh-in', target: 1, unit: 'weigh-in', min: 1, max: 1, step: 1 }
      ]
    },
    {
      category: 'Training',
      blurb: 'Sessions and independence',
      short: 'T',
      accent: '#2563eb',
      soft: '#eff6ff',
      border: '#bfdbfe',
      gradient: 'linear-gradient(135deg,#2563eb,#06b6d4)',
      goals: [
        { id: 'complete_workouts', label: 'Complete workouts', target: 3, unit: 'workouts', min: 1, max: 7, step: 1 },
        { id: 'build_workouts', label: 'Build your own workout', target: 1, unit: 'workouts', min: 1, max: 3, step: 1 }
      ]
    },
    {
      category: 'Food',
      blurb: 'Protein, calories, and logging',
      short: 'F',
      accent: '#16a34a',
      soft: '#f0fdf4',
      border: '#bbf7d0',
      gradient: 'linear-gradient(135deg,#16a34a,#84cc16)',
      goals: [
        { id: 'protein_days', label: 'Hit protein', target: 5, unit: 'days', min: 1, max: 7, step: 1 },
        { id: 'calorie_range_days', label: 'Stay in calorie range', target: 5, unit: 'days', min: 1, max: 7, step: 1 },
        { id: 'meal_log_days', label: 'Log meals', target: 5, unit: 'days', min: 1, max: 7, step: 1 }
      ]
    },
    {
      category: 'Recovery',
      blurb: 'Sleep, steps, water, check-ins',
      short: 'R',
      accent: '#7c3aed',
      soft: '#f5f3ff',
      border: '#ddd6fe',
      gradient: 'linear-gradient(135deg,#7c3aed,#ec4899)',
      goals: [
        { id: 'sleep_7h_nights', label: 'Sleep 7+ hours', target: 4, unit: 'nights', min: 1, max: 7, step: 1 },
        { id: 'steps_10k_days', label: 'Reach 10k steps', target: 4, unit: 'days', min: 1, max: 7, step: 1 },
        { id: 'water_goal_days', label: 'Hit water goal', target: 5, unit: 'days', min: 1, max: 7, step: 1 },
        { id: 'mood_checkin_days', label: 'Mood check-in', target: 5, unit: 'days', min: 1, max: 7, step: 1 }
      ]
    },
    {
      category: 'Community',
      blurb: 'Feed, friends, challenges, and games',
      short: 'C',
      accent: '#0891b2',
      soft: '#ecfeff',
      border: '#a5f3fc',
      gradient: 'linear-gradient(135deg,#0891b2,#14b8a6)',
      goals: [
        { id: 'share_workout_feed', label: 'Share workout to Feed', target: 1, unit: 'posts', min: 1, max: 3, step: 1 },
        { id: 'share_meal_feed', label: 'Share meal to Feed', target: 1, unit: 'posts', min: 1, max: 3, step: 1 },
        { id: 'feed_actions', label: 'Take actions in the Feed', target: 10, unit: 'actions', min: 5, max: 50, step: 5 },
        { id: 'challenge_friend', label: 'Challenge a friend', target: 1, unit: 'challenges', min: 1, max: 3, step: 1 },
        { id: 'invite_friend', label: 'Invite a friend', target: 1, unit: 'friends', min: 1, max: 3, step: 1 },
        { id: 'complete_game', label: 'Complete a game', target: 1, unit: 'games', min: 1, max: 5, step: 1 }
      ]
    }
  ];

  const GOAL_BY_ID = {};
  // Keep past check-ins recalculable without offering retired goals for new weeks.
  const RETIRED_GOALS = {
    daily_quiz_days: { id: 'daily_quiz_days', label: 'Complete Daily Quiz', category: 'Health IQ', target: 3, unit: 'days', min: 1, max: 7, step: 1 },
    questions_answered: { id: 'questions_answered', label: 'Answer Health IQ questions', category: 'Health IQ', target: 20, unit: 'questions', min: 5, max: 80, step: 5 },
    perfect_lessons: { id: 'perfect_lessons', label: 'Score 100% on lessons', category: 'Health IQ', target: 1, unit: 'lessons', min: 1, max: 5, step: 1 },
    message_coach: { id: 'message_coach', label: 'Message your coach', category: 'Community', target: 1, unit: 'messages', min: 1, max: 3, step: 1 }
  };
  GOAL_CATALOG.forEach(group => {
    group.goals.forEach(goal => {
      GOAL_BY_ID[goal.id] = Object.assign({ category: group.category }, goal);
    });
  });

  const ONBOARDING_INTENT_TO_WEEKLY_GOALS = {
    lose_weight: ['weight_loss', 'weigh_in_days', 'calorie_range_days'],
    learn_fitness: ['complete_workouts', 'build_workouts', 'mood_checkin_days'],
    improve_nutrition: ['protein_days', 'meal_log_days', 'calorie_range_days'],
    consistent_workouts: ['complete_workouts', 'build_workouts', 'mood_checkin_days'],
    build_strength: ['complete_workouts', 'protein_days', 'build_workouts'],
    more_energy: ['sleep_7h_nights', 'water_goal_days', 'complete_workouts']
  };

  let state = {
    week: null,
    row: null,
    selected: [],
    draftSelected: [],
    progress: null,
    arc: null,
    tableAvailable: true,
    loading: false,
    saving: false,
    refreshQueued: false,
    lastSavedAt: 0,
    lastSaveWasLocalOnly: false,
    modalSource: ''
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatTarget(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return String(value == null ? '' : value);
    return number % 1 === 0 ? String(number) : number.toFixed(1);
  }

  function clampCount(value) {
    const number = Math.floor(Number(value) || 0);
    return Math.max(0, Math.min(MAX_GOALS, number));
  }

  function calculateWeeklyGoalReward(completed, total) {
    const completedCount = clampCount(completed);
    const totalCount = clampCount(total);
    const maxPoints = Math.min(
      XP_WEEKLY_GOAL_CAP,
      (totalCount * XP_PER_COMPLETED_GOAL) + (totalCount >= MAX_GOALS ? XP_ALL_GOALS_BONUS : 0)
    );
    const earnedPoints = Math.min(
      XP_WEEKLY_GOAL_CAP,
      (completedCount * XP_PER_COMPLETED_GOAL) + (completedCount >= MAX_GOALS && totalCount >= MAX_GOALS ? XP_ALL_GOALS_BONUS : 0)
    );
    return {
      earned: Math.min(earnedPoints, maxPoints),
      max: maxPoints,
      completed: completedCount,
      total: totalCount
    };
  }

  function getCategoryMeta(category) {
    return GOAL_CATALOG.find(group => group.category === category) || {
      short: 'G',
      accent: '#0f766e',
      soft: '#f8fafc',
      border: '#cbd5e1',
      gradient: 'linear-gradient(135deg,#0f766e,#2563eb)'
    };
  }

  function styleVarsForMeta(meta) {
    return '--goal-accent:#765410;--goal-soft:#fff8e7;--goal-border:#d8b25e;--goal-gradient:linear-gradient(135deg,#b8892f,#d8b25e);';
  }

  function goalChoiceHint(goal, selected) {
    if (selected) {
      const picked = state.draftSelected.find(item => item.id === goal.id);
      const target = picked ? picked.target : goal.target;
      return 'Chosen: ' + formatTarget(target) + ' ' + goal.unit;
    }
    if (goal.id === 'feed_actions') return '10 posts, comments or reactions';
    if (goal.unit === 'days') return 'Pick your days after choosing';
    if (goal.unit === 'nights') return 'Pick your nights after choosing';
    if (goal.unit === 'workouts') return 'Pick your workout count';
    if (goal.unit === 'kg') return 'Pick your body target';
    if (goal.unit === 'questions') return 'Pick your question goal';
    return 'Pick your target after choosing';
  }

  function getDateKey(date) {
    if (typeof window.getLocalDateString === 'function') {
      try { return window.getLocalDateString(date || new Date()); } catch (_) {}
    }
    const d = date instanceof Date ? new Date(date) : new Date(date || Date.now());
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  }

  function dateFromKey(key) {
    return new Date(String(key) + 'T00:00:00');
  }

  function addDaysKey(key, days) {
    const d = dateFromKey(key);
    d.setDate(d.getDate() + days);
    return getDateKey(d);
  }

  function getMondayKey(date) {
    const d = new Date(date || Date.now());
    d.setHours(0, 0, 0, 0);
    const day = d.getDay();
    const diff = day === 0 ? 6 : day - 1;
    d.setDate(d.getDate() - diff);
    return getDateKey(d);
  }

  function buildWeekFromStart(start) {
    return {
      start,
      end: addDaysKey(start, 6),
      endExclusive: addDaysKey(start, 7),
      arcStart: addDaysKey(start, -21)
    };
  }

  function getNextWeek(date) {
    return buildWeekFromStart(addDaysKey(getMondayKey(date), 7));
  }

  function getPlanningWeek(date) {
    const now = new Date(date || Date.now());
    let start = getMondayKey(now);
    if (now.getDay() === 0 && now.getHours() >= 12) {
      start = addDaysKey(start, 7);
    }
    return buildWeekFromStart(start);
  }

  function isFutureWeek(week) {
    return !!(week && week.start > getDateKey(new Date()));
  }

  function localStorageKey(userId, weekStart) {
    return 'pbb_weekly_goals_' + userId + '_' + weekStart;
  }

  function lastSavedLocalStorageKey(userId) {
    return 'pbb_weekly_goals_last_' + userId;
  }

  function getWeekStartCandidates(weekStart) {
    const candidates = [weekStart, addDaysKey(weekStart, -1), addDaysKey(weekStart, 1)];
    return candidates.filter((key, index) => key && candidates.indexOf(key) === index);
  }

  function rowHasGoals(row) {
    return normalizeSelected(row && row.selected_goals).length > 0;
  }

  function pickBestWeeklyRow(rows, weekStart) {
    const candidates = getWeekStartCandidates(weekStart);
    return (rows || [])
      .filter(rowHasGoals)
      .sort((a, b) => {
        const aIndex = candidates.indexOf(String(a.week_start || ''));
        const bIndex = candidates.indexOf(String(b.week_start || ''));
        return (aIndex === -1 ? 99 : aIndex) - (bIndex === -1 ? 99 : bIndex);
      })[0] || null;
  }

  function showToastSafe(message, type) {
    if (typeof window.showToast === 'function') {
      window.showToast(message, type || 'info');
    }
  }

  function emitWeeklyGoalsSaved(week, selected, source, meta) {
    meta = meta || {};
    try {
      window.dispatchEvent(new CustomEvent('pbbWeeklyGoalsSaved', {
        detail: {
          source: source || '',
          weekStart: week && week.start,
          weekEnd: week && week.end,
          selectedCount: Array.isArray(selected) ? selected.length : 0,
          localOnly: !!meta.localOnly
        }
      }));
    } catch (_) {}
  }

  function resolveGoalDefinition(raw, includeRetired) {
    const goalId = typeof raw === 'string'
      ? raw
      : raw && (raw.id || raw.goal_id || raw.goalId);
    return goalId ? (GOAL_BY_ID[goalId] || (includeRetired && RETIRED_GOALS[goalId]) || null) : null;
  }

  function isMealEntryGoal(raw, target) {
    return Boolean(
      raw
      && typeof raw === 'object'
      && (raw.id || raw.goal_id || raw.goalId) === 'meal_log_days'
      && (String(raw.unit || '').toLowerCase() === 'meals' || Number(target) > 7)
    );
  }

  function getGoalTargetDefinition(goal) {
    const def = resolveGoalDefinition(goal);
    if (!def) return null;
    if (!isMealEntryGoal(goal, goal && goal.target)) return def;
    return Object.assign({}, def, { max: 21, unit: 'meals' });
  }

  function normalizeGoal(raw, includeRetired) {
    const def = resolveGoalDefinition(raw, includeRetired);
    if (!def) return null;
    let target = Number(raw && typeof raw === 'object' ? raw.target : null);
    if (!Number.isFinite(target) || target <= 0) target = def.target;
    const isMealEntry = isMealEntryGoal(raw, target);
    const targetDef = isMealEntry ? getGoalTargetDefinition(raw) : def;
    target = Math.min(targetDef.max, Math.max(targetDef.min, target));
    if (targetDef.step >= 1) target = Math.round(target);
    else target = Math.round(target * 10) / 10;
    return {
      id: def.id,
      label: isMealEntry ? String(raw.label || 'Take 3 meal photos a day') : def.label,
      category: def.category,
      target,
      unit: isMealEntry ? 'meals' : def.unit
    };
  }

  function normalizeSelected(list, includeRetired) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const result = [];
    list.forEach(item => {
      const goal = normalizeGoal(item, includeRetired);
      if (!goal || seen.has(goal.id) || result.length >= MAX_GOALS) return;
      seen.add(goal.id);
      result.push(goal);
    });
    return result;
  }

  function parseJsonSafe(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function readProfileSources() {
    const sources = [];
    if (window.userProfile && typeof window.userProfile === 'object') sources.push(window.userProfile);
    sources.push(parseJsonSafe(localStorage.getItem('userProfile'), {}));
    sources.push(parseJsonSafe(sessionStorage.getItem('userProfile'), {}));
    return sources.filter(source => source && typeof source === 'object');
  }

  function readOnboardingGoalIntentIds() {
    const ids = [];
    readProfileSources().forEach(profile => {
      const lists = [profile.goal_intents, profile.onboarding_goal_intents];
      lists.forEach(list => {
        if (!Array.isArray(list)) return;
        list.forEach(item => {
          const id = typeof item === 'string' ? item : item && item.id;
          if (id && !ids.includes(id)) ids.push(id);
        });
      });
    });

    [
      parseJsonSafe(localStorage.getItem('onboardingGoalIntentIds'), []),
      parseJsonSafe(localStorage.getItem('onboardingGoalIntents'), [])
    ].forEach(list => {
      if (!Array.isArray(list)) return;
      list.forEach(item => {
        const id = typeof item === 'string' ? item : item && item.id;
        if (id && !ids.includes(id)) ids.push(id);
      });
    });

    return ids;
  }

  function readOnboardingWeeklyGoalFocusIds() {
    const ids = [];
    const addItems = list => {
      if (!Array.isArray(list)) return;
      list.forEach(item => {
        const id = typeof item === 'string' ? item : item && item.id;
        if (id && GOAL_BY_ID[id] && !ids.includes(id)) ids.push(id);
      });
    };

    readProfileSources().forEach(profile => {
      addItems(profile.weekly_goal_focus);
      addItems(profile.onboarding_weekly_goal_focus);
    });
    addItems(parseJsonSafe(localStorage.getItem('onboardingWeeklyGoalFocusIds'), []));
    addItems(parseJsonSafe(localStorage.getItem('onboardingWeeklyGoalFocus'), []));
    return ids;
  }

  function isTransferredWeeklyGoalsClient() {
    const sources = readProfileSources();
    if (window.currentUser && typeof window.currentUser === 'object') sources.push(window.currentUser);
    return sources.some(profile => profile.is_transferred_client === true || profile.is_transferred_client === 'true');
  }

  function suggestWeeklyGoalsFromOnboarding() {
    const suggested = [];
    const addGoal = goalId => {
      if (suggested.length >= MAX_GOALS || suggested.some(goal => goal.id === goalId)) return;
      const goal = normalizeGoal(GOAL_BY_ID[goalId]);
      if (goal) suggested.push(goal);
    };

    // Explicitly chosen onboarding anchors come first. Broader goal intent only
    // fills any slots the person left open.
    readOnboardingWeeklyGoalFocusIds().forEach(addGoal);

    readOnboardingGoalIntentIds().forEach(intentId => {
      (ONBOARDING_INTENT_TO_WEEKLY_GOALS[intentId] || []).forEach(addGoal);
    });

    if (suggested.length < MAX_GOALS) {
      readProfileSources().forEach(profile => {
        if (suggested.length >= MAX_GOALS) return;
        if (profile.goalBodyType === 'Flat' || profile.goal_body_type === 'Flat') addGoal('weight_loss');
        if (profile.goalBodyType === 'Body Builder' || profile.goal_body_type === 'Body Builder') addGoal('complete_workouts');
      });
    }

    return suggested.slice(0, MAX_GOALS);
  }

  async function fetchWeeklyRow(userId, weekStart) {
    const fallback = readLocalRow(userId, weekStart) || findLocalRow(userId, weekStart);
    if (!window.supabaseClient || !state.tableAvailable) return fallback;
    try {
      const { data, error } = await window.supabaseClient
        .from(TABLE_NAME)
        .select('*')
        .eq('user_id', userId)
        .eq('week_start', weekStart)
        .maybeSingle();
      if (error) {
        state.tableAvailable = !isMissingTableError(error);
        return fallback;
      }
      if (rowHasGoals(data)) return data;
      if (rowHasGoals(fallback)) return fallback;

      const candidates = getWeekStartCandidates(weekStart).filter(key => key !== weekStart);
      const nearby = candidates.length
        ? await window.supabaseClient
          .from(TABLE_NAME)
          .select('*')
          .eq('user_id', userId)
          .in('week_start', candidates)
        : null;
      if (nearby && nearby.error) {
        state.tableAvailable = !isMissingTableError(nearby.error);
        return fallback;
      }
      return pickBestWeeklyRow(nearby && nearby.data, weekStart) || data || fallback;
    } catch (error) {
      state.tableAvailable = !isMissingTableError(error);
      return fallback;
    }
  }

  function readLocalRow(userId, weekStart) {
    try {
      const raw = localStorage.getItem(localStorageKey(userId, weekStart));
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function findLocalRow(userId, weekStart) {
    const candidates = getWeekStartCandidates(weekStart);
    for (const candidate of candidates) {
      const row = readLocalRow(userId, candidate);
      if (rowHasGoals(row)) return row;
    }
    try {
      const raw = localStorage.getItem(lastSavedLocalStorageKey(userId));
      const parsed = raw ? JSON.parse(raw) : null;
      const row = parsed && parsed.row ? parsed.row : parsed;
      if (row && candidates.includes(String(row.week_start || '')) && rowHasGoals(row)) {
        return row;
      }
    } catch (_) {}
    return null;
  }

  function isMissingTableError(error) {
    const msg = String((error && (error.message || error.details || error.code)) || '');
    return /weekly_goals|does not exist|schema cache|42P01/i.test(msg);
  }

  function buildWeeklyPayload(userId, week, selected, progress, arc) {
    const progressGoals = progress && Array.isArray(progress.goals) ? progress.goals : [];
    const completedCount = progressGoals.filter(g => g.complete).length;
    return {
      user_id: userId,
      week_start: week.start,
      week_end: week.end,
      selected_goals: selected,
      progress_snapshot: progress || {},
      arc_snapshot: arc || {},
      total_count: selected.length,
      completed_count: progress && Array.isArray(progress.goals) ? completedCount : 0,
      completion_rate: progress && selected.length
        ? Math.round((completedCount / selected.length) * 100)
        : 0,
      status: 'active'
    };
  }

  function saveWeeklyRowLocal(userId, week, selected, progress, arc) {
    const payload = buildWeeklyPayload(userId, week, selected, progress, arc);
    try {
      localStorage.setItem(localStorageKey(userId, week.start), JSON.stringify(payload));
      localStorage.setItem(lastSavedLocalStorageKey(userId), JSON.stringify({
        saved_at: new Date().toISOString(),
        row: payload
      }));
    } catch (_) {}
    return payload;
  }

  async function saveWeeklyRow(userId, week, selected, progress, arc) {
    const payload = saveWeeklyRowLocal(userId, week, selected, progress, arc);
    state.lastSaveWasLocalOnly = false;

    if (!window.supabaseClient || !state.tableAvailable) {
      state.lastSaveWasLocalOnly = true;
      return payload;
    }

    try {
      const { data, error } = await window.supabaseClient
        .from(TABLE_NAME)
        .upsert(payload, { onConflict: 'user_id,week_start' })
        .select()
        .single();
      if (error) {
        state.tableAvailable = !isMissingTableError(error);
        if (!state.tableAvailable) {
          state.lastSaveWasLocalOnly = true;
          return payload;
        }
        throw error;
      }
      return data || payload;
    } catch (error) {
      console.warn('[weekly-goals] save failed, local fallback kept', error);
      state.lastSaveWasLocalOnly = true;
      return payload;
    }
  }

  async function safeQuery(label, queryFactory) {
    try {
      const result = await queryFactory();
      if (result && result.error) {
        console.warn('[weekly-goals] query failed:', label, result.error.message || result.error);
        return [];
      }
      return (result && Array.isArray(result.data)) ? result.data : [];
    } catch (error) {
      console.warn('[weekly-goals] query crashed:', label, error);
      return [];
    }
  }

  async function safePagedQuery(label, queryFactory, pageSize) {
    const limit = pageSize || 1000;
    const maxPages = 20;
    const rows = [];

    for (let page = 0; page < maxPages; page += 1) {
      const from = page * limit;
      const to = from + limit - 1;
      const pageRows = await safeQuery(page === 0 ? label : label + ' page ' + (page + 1), function() {
        return queryFactory(from, to);
      });

      rows.push.apply(rows, pageRows);
      if (pageRows.length < limit) break;
    }

    if (rows.length >= limit * maxPages) {
      console.warn('[weekly-goals] paged query hit the safety cap:', label);
    }

    return rows;
  }

  async function loadProgressData(userId, week, selected) {
    const supabase = window.supabaseClient;
    if (!supabase) return {};

    const startIso = dateFromKey(week.arcStart).toISOString();
    const endIso = dateFromKey(week.endExclusive).toISOString();
    let coachMessages = [];
    if ((selected || []).some(goal => goal.id === 'message_coach')) {
      let coachId = window._coachUserId || null;
      if (!coachId && typeof window.getCoachUserId === 'function') {
        try { coachId = await window.getCoachUserId(); } catch (_) {}
      }
      if (coachId) coachMessages = await safeQuery('historical coach messages', () => supabase.from('nudges')
        .select('id,created_at').eq('sender_id', userId).eq('receiver_id', coachId)
        .gte('created_at', startIso).lt('created_at', endIso));
    }

    const queries = [
      safeQuery('daily_nutrition', () => supabase.from('daily_nutrition')
        .select('nutrition_date,total_calories,total_protein_g,calorie_goal,protein_goal_g,meal_count')
        .eq('user_id', userId)
        .gte('nutrition_date', week.arcStart)
        .lt('nutrition_date', week.endExclusive)
        .order('nutrition_date', { ascending: true })),
      safeQuery('meal_logs', () => supabase.from('meal_logs')
        .select('meal_date,meal_type,created_at')
        .eq('user_id', userId)
        .neq('meal_type', 'water')
        .gte('meal_date', week.arcStart)
        .lt('meal_date', week.endExclusive)
        .order('meal_date', { ascending: true })),
      safePagedQuery('workouts history', (from, to) => supabase.from('workouts')
        .select('workout_date')
        .eq('user_id', userId)
        .eq('workout_type', 'history')
        .gte('workout_date', week.arcStart)
        .lt('workout_date', week.endExclusive)
        .order('workout_date', { ascending: true })
        .range(from, to)),
      safeQuery('custom workouts', () => supabase.from('workouts')
        .select('id,template_name,created_at,workout_type')
        .eq('user_id', userId)
        .eq('workout_type', 'custom_template')
        .gte('created_at', startIso)
        .lt('created_at', endIso)),
      safeQuery('daily_weigh_ins', () => supabase.from('daily_weigh_ins')
        .select('weigh_in_date,weight_kg,created_at')
        .eq('user_id', userId)
        .gte('weigh_in_date', week.arcStart)
        .lt('weigh_in_date', week.endExclusive)
        .order('weigh_in_date', { ascending: true })),
      safeQuery('stories', () => supabase.from('stories')
        .select('id,media_type,created_at')
        .eq('user_id', userId)
        .gte('created_at', startIso)
        .lt('created_at', endIso)),
      safePagedQuery('feed comments', (from, to) => supabase.from('feed_comments')
        .select('id,story_id,created_at')
        .eq('user_id', userId)
        .gte('created_at', startIso)
        .lt('created_at', endIso)
        .order('id', { ascending: true })
        .range(from, to)),
      safePagedQuery('feed reactions', (from, to) => supabase.from('feed_reactions')
        .select('id,story_id,created_at')
        .eq('user_id', userId)
        .gte('created_at', startIso)
        .lt('created_at', endIso)
        .order('id', { ascending: true })
        .range(from, to)),
      safeQuery('lesson_completions', () => supabase.from('lesson_completions')
        .select('games_played,score_percentage,completed_at')
        .eq('user_id', userId)
        .gte('completed_at', startIso)
        .lt('completed_at', endIso)),
      safeQuery('learning_milestones', () => supabase.from('learning_milestones')
        .select('milestone_type,milestone_id,achieved_at')
        .eq('user_id', userId)
        .gte('achieved_at', startIso)
        .lt('achieved_at', endIso)),
      safeQuery('daily_checkins', () => supabase.from('daily_checkins')
        .select('checkin_date,water_intake,sleep')
        .eq('user_id', userId)
        .gte('checkin_date', week.arcStart)
        .lt('checkin_date', week.endExclusive)),
      safeQuery('mood_logs', () => supabase.from('mood_logs')
        .select('log_date,context,logged_at,created_at')
        .eq('user_id', userId)
        .gte('log_date', week.arcStart)
        .lt('log_date', week.endExclusive)),
      safeQuery('oura_daily_activity', () => supabase.from('oura_daily_activity')
        .select('date,steps')
        .eq('user_id', userId)
        .gte('date', week.arcStart)
        .lt('date', week.endExclusive)),
      safeQuery('fitbit_daily_activity', () => supabase.from('fitbit_daily_activity')
        .select('date,steps')
        .eq('user_id', userId)
        .gte('date', week.arcStart)
        .lt('date', week.endExclusive)),
      safeQuery('whoop_sleep', () => supabase.from('whoop_sleep')
        .select('date,duration_minutes')
        .eq('user_id', userId)
        .gte('date', week.arcStart)
        .lt('date', week.endExclusive)),
      safeQuery('oura_sleep', () => supabase.from('oura_sleep')
        .select('date,total_sleep_minutes')
        .eq('user_id', userId)
        .gte('date', week.arcStart)
        .lt('date', week.endExclusive)),
      safeQuery('fitbit_sleep', () => supabase.from('fitbit_sleep')
        .select('date,duration_minutes')
        .eq('user_id', userId)
        .gte('date', week.arcStart)
        .lt('date', week.endExclusive)),
      safeQuery('game_matches', () => supabase.from('game_matches')
        .select('id,status,winner_id,challenger_id,opponent_id,created_at')
        .or('challenger_id.eq.' + userId + ',opponent_id.eq.' + userId)
        .gte('created_at', startIso)
        .lt('created_at', endIso)),
      safeQuery('quiz_battles', () => supabase.from('quiz_battles')
        .select('id,status,winner_id,challenger_id,opponent_id,created_at')
        .or('challenger_id.eq.' + userId + ',opponent_id.eq.' + userId)
        .gte('created_at', startIso)
        .lt('created_at', endIso)),
      safeQuery('friend challenge invitations', () => supabase.from('challenge_participants')
        .select('challenge_id,user_id,invited_at,challenges!inner(creator_id)')
        .eq('challenges.creator_id', userId)
        .neq('user_id', userId)
        .gte('invited_at', startIso)
        .lt('invited_at', endIso)),
      safeQuery('referrals', () => supabase.from('referrals')
        .select('id,created_at,status')
        .eq('referrer_user_id', userId)
        .gte('created_at', startIso)
        .lt('created_at', endIso))
    ];

    const [
      nutrition, mealLogs, workouts, customWorkouts, weighIns, stories, feedComments, feedReactions,
      lessons, milestones, checkins, moodLogs, ouraActivity,
      fitbitActivity, whoopSleep, ouraSleep, fitbitSleep,
      gameMatches, quizBattles, challengeInvites, referrals
    ] = await Promise.all(queries);

    return {
      nutrition,
      mealLogs,
      workouts,
      customWorkouts,
      weighIns,
      stories,
      feedComments,
      feedReactions,
      lessons,
      milestones,
      checkins,
      moodLogs,
      ouraActivity,
      fitbitActivity,
      whoopSleep,
      ouraSleep,
      fitbitSleep,
      gameMatches,
      quizBattles,
      challengeInvites,
      coachMessages,
      referrals
    };
  }

  function isDateInWeek(dateKey, week) {
    return dateKey >= week.start && dateKey < week.endExclusive;
  }

  function createdDateKey(row) {
    return row && row.created_at ? getDateKey(new Date(row.created_at)) : null;
  }

  function countDistinctDates(rows, getKey) {
    const set = new Set();
    (rows || []).forEach(row => {
      const key = getKey(row);
      if (key) set.add(key);
    });
    return set.size;
  }

  function mergeDailyMax(rows, dateField, valueField, week) {
    const maxByDate = {};
    (rows || []).forEach(row => {
      const date = row && row[dateField];
      if (!date || !isDateInWeek(date, week)) return;
      const value = Number(row[valueField] || 0);
      maxByDate[date] = Math.max(maxByDate[date] || 0, value);
    });
    return maxByDate;
  }

  function completionStatuses(rows) {
    return (rows || []).filter(row => /^(complete|completed|draw|finished)$/i.test(String(row.status || '')));
  }

  function getWaterGoalMl() {
    const raw = localStorage.getItem('pbb_water_goal_ml');
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 2000;
  }

  function normalizeWaterMl(value) {
    const n = Number(value || 0);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n <= 40 ? n * 250 : n;
  }

  function weightValue(row) {
    const n = Number(row && (row.weight_kg != null ? row.weight_kg : row.weight));
    return Number.isFinite(n) ? n : null;
  }

  function isSundayDateKey(value) {
    if (!value) return false;
    const key = String(value).slice(0, 10);
    const date = dateFromKey(key);
    return Number.isFinite(date.getTime()) && date.getDay() === 0;
  }

  function weekRows(rows, week, dateGetter) {
    return (rows || []).filter(row => {
      const key = dateGetter(row);
      return key && isDateInWeek(key, week);
    });
  }

  function calculateGoal(goal, data, week) {
    const target = Number(goal.target || 1);
    let current = 0;
    let helper = '';
    let precision = 0;

    switch (goal.id) {
      case 'complete_workouts':
        current = countDistinctDates(data.workouts, row => row.workout_date && isDateInWeek(row.workout_date, week) ? row.workout_date : null);
        break;
      case 'build_workouts':
        current = weekRows(data.customWorkouts, week, createdDateKey).length;
        break;
      case 'protein_days':
        current = weekRows(data.nutrition, week, row => row.nutrition_date)
          .filter(row => Number(row.protein_goal_g || 0) > 0 && Number(row.total_protein_g || 0) >= Number(row.protein_goal_g || 0) * 0.9).length;
        break;
      case 'calorie_range_days':
        current = weekRows(data.nutrition, week, row => row.nutrition_date)
          .filter(row => {
            const goalCals = Number(row.calorie_goal || 0);
            const actual = Number(row.total_calories || 0);
            return goalCals > 0 && actual > 0 && Math.abs(actual - goalCals) <= goalCals * 0.2;
          }).length;
        break;
      case 'meal_log_days':
        if (goal.unit === 'meals' || Number(goal.target || 0) > 7) {
          current = weekRows(data.mealLogs, week, row => row.meal_date).length;
        } else {
          current = countDistinctDates(data.mealLogs, row => row.meal_date && isDateInWeek(row.meal_date, week) ? row.meal_date : null);
        }
        break;
      case 'weight_loss':
      case 'weight_gain': {
        precision = 1;
        const rows = (data.weighIns || []).filter(row => {
          return weightValue(row) != null
            && isSundayDateKey(row.weigh_in_date)
            && row.weigh_in_date < week.endExclusive;
        });
        if (rows.length >= 2) {
          const first = weightValue(rows[rows.length - 2]);
          const latest = weightValue(rows[rows.length - 1]);
          current = goal.id === 'weight_loss'
            ? Math.max(0, first - latest)
            : Math.max(0, latest - first);
        } else {
          helper = 'Your Sunday-to-Sunday trend starts after 2 weekly weigh-ins.';
        }
        break;
      }
      case 'weigh_in_days':
        current = countDistinctDates(data.weighIns, row => row.weigh_in_date && isDateInWeek(row.weigh_in_date, week) && isSundayDateKey(row.weigh_in_date) ? row.weigh_in_date : null);
        break;
      case 'sleep_7h_nights': {
        const sleepByDate = {};
        [
          mergeDailyMax(data.whoopSleep, 'date', 'duration_minutes', week),
          mergeDailyMax(data.ouraSleep, 'date', 'total_sleep_minutes', week),
          mergeDailyMax(data.fitbitSleep, 'date', 'duration_minutes', week)
        ].forEach(map => {
          Object.keys(map).forEach(date => {
            sleepByDate[date] = Math.max(sleepByDate[date] || 0, Number(map[date] || 0));
          });
        });
        current = Object.values(sleepByDate).filter(mins => Number(mins) >= 420).length;
        break;
      }
      case 'steps_10k_days': {
        const byDate = {};
        [data.ouraActivity, data.fitbitActivity].forEach(rows => {
          (rows || []).forEach(row => {
            if (!row.date || !isDateInWeek(row.date, week)) return;
            byDate[row.date] = Math.max(byDate[row.date] || 0, Number(row.steps || 0));
          });
        });
        current = Object.values(byDate).filter(steps => Number(steps) >= 10000).length;
        break;
      }
      case 'water_goal_days': {
        const goalMl = getWaterGoalMl();
        current = weekRows(data.checkins, week, row => row.checkin_date)
          .filter(row => normalizeWaterMl(row.water_intake) >= goalMl).length;
        break;
      }
      case 'mood_checkin_days':
        current = countDistinctDates(data.moodLogs, row => row.log_date && isDateInWeek(row.log_date, week) ? row.log_date : null);
        break;
      case 'daily_quiz_days':
        current = weekRows(data.milestones, week, row => row.achieved_at ? getDateKey(new Date(row.achieved_at)) : null)
          .filter(row => row.milestone_type === 'daily_quiz').length;
        break;
      case 'questions_answered':
        current = weekRows(data.lessons, week, row => row.completed_at ? getDateKey(new Date(row.completed_at)) : null)
          .reduce((sum, row) => sum + Number(row.games_played || 0), 0);
        break;
      case 'perfect_lessons':
        current = weekRows(data.lessons, week, row => row.completed_at ? getDateKey(new Date(row.completed_at)) : null)
          .filter(row => Number(row.score_percentage || 0) >= 100).length;
        break;
      case 'share_workout_feed':
        current = weekRows(data.stories, week, createdDateKey)
          .filter(row => row.media_type === 'workout_card').length;
        break;
      case 'share_meal_feed':
        current = weekRows(data.stories, week, createdDateKey)
          .filter(row => row.media_type === 'nutrition_card' || row.media_type === 'meal_card').length;
        break;
      case 'feed_actions': {
        const count = rows => new Set(weekRows(rows, week, createdDateKey).map(row => row.id).filter(Boolean)).size;
        const posts = count(data.stories);
        const comments = count(data.feedComments);
        const reactions = count(data.feedReactions);
        current = posts + comments + reactions;
        helper = posts + ' posts, ' + comments + ' comments, ' + reactions + ' reactions';
        break;
      }
      case 'challenge_friend':
        // Count each sent challenge once, even when it invites several friends.
        current = new Set(weekRows(data.challengeInvites, week,
          row => row.invited_at ? getDateKey(new Date(row.invited_at)) : null)
          .map(row => row.challenge_id).filter(Boolean)).size;
        helper = 'Invite a friend to a challenge from Community.';
        break;
      case 'message_coach':
        current = weekRows(data.coachMessages, week, createdDateKey).length;
        break;
      case 'invite_friend':
        current = weekRows(data.referrals, week, createdDateKey).length;
        break;
      case 'complete_game':
        current = completionStatuses(weekRows(data.gameMatches, week, createdDateKey)).length
          + completionStatuses(weekRows(data.quizBattles, week, createdDateKey)).length;
        break;
      default:
        current = 0;
    }

    const complete = current >= target;
    const percent = Math.max(0, Math.min(100, target > 0 ? (current / target) * 100 : 0));
    return Object.assign({}, goal, {
      current: precision ? Math.round(current * 10) / 10 : Math.floor(current),
      target,
      percent,
      complete,
      helper
    });
  }

  function buildArcSnapshot(data, week) {
    const arcNutrition = (data.nutrition || []).filter(row => row.nutrition_date >= week.arcStart && row.nutrition_date < week.endExclusive);
    const proteinDays = arcNutrition.filter(row => Number(row.protein_goal_g || 0) > 0 && Number(row.total_protein_g || 0) >= Number(row.protein_goal_g || 0) * 0.9).length;
    const mealDays = countDistinctDates(data.mealLogs, row => row.meal_date && row.meal_date >= week.arcStart && row.meal_date < week.endExclusive ? row.meal_date : null);
    const workoutDays = countDistinctDates(data.workouts, row => row.workout_date && row.workout_date >= week.arcStart && row.workout_date < week.endExclusive ? row.workout_date : null);
    const feedPosts = (data.stories || []).filter(row => row.created_at && getDateKey(new Date(row.created_at)) >= week.arcStart).length;
    const questions = (data.lessons || []).reduce((sum, row) => sum + Number(row.games_played || 0), 0);

    const weights = (data.weighIns || []).filter(row => weightValue(row) != null);
    let weightChange = null;
    if (weights.length >= 2) {
      weightChange = Math.round((weightValue(weights[weights.length - 1]) - weightValue(weights[0])) * 10) / 10;
    }

    let headline = 'Keep stacking weeks to reveal your trend.';
    if (weightChange != null && Math.abs(weightChange) >= 0.2) {
      const sign = weightChange > 0 ? '+' : '';
      headline = '4-week body trend: ' + sign + weightChange + ' kg';
    } else if (workoutDays > 0) {
      headline = '4-week consistency: ' + workoutDays + ' workout day' + (workoutDays === 1 ? '' : 's');
    } else if (proteinDays > 0) {
      headline = '4-week protein rhythm: ' + proteinDays + ' day' + (proteinDays === 1 ? '' : 's');
    } else if (questions > 0) {
      headline = '4-week Health IQ: ' + questions + ' question' + (questions === 1 ? '' : 's');
    }

    return {
      headline,
      weight_change_kg: weightChange,
      workout_days: workoutDays,
      protein_days: proteinDays,
      meal_days: mealDays,
      feed_posts: feedPosts,
      questions_answered: questions
    };
  }

  function buildWaitingProgress(week, selected) {
    return {
      week_start: week.start,
      week_end: week.end,
      updated_at: new Date().toISOString(),
      completed_count: 0,
      total_count: selected.length,
      completion_rate: 0,
      waiting_for_next_week: true,
      goals: selected.map(goal => Object.assign({}, goal, {
        current: 0,
        target: Number(goal.target || 1),
        percent: 0,
        complete: false,
        helper: 'New stats start next week.'
      }))
    };
  }

  function buildPendingProgress(week, selected) {
    return {
      week_start: week.start,
      week_end: week.end,
      updated_at: new Date().toISOString(),
      completed_count: 0,
      total_count: selected.length,
      completion_rate: 0,
      goals: selected.map(goal => Object.assign({}, goal, {
        current: 0,
        target: Number(goal.target || 1),
        percent: 0,
        complete: false,
        helper: 'Stats are updating.'
      }))
    };
  }

  async function calculateProgress(userId, week, selected) {
    if (isFutureWeek(week)) {
      return {
        progress: buildWaitingProgress(week, selected),
        arc: {
          headline: 'New stats coming next week.',
          waiting_for_next_week: true
        }
      };
    }

    const data = await loadProgressData(userId, week, selected);
    const goals = selected.map(goal => calculateGoal(goal, data, week));
    const completed = goals.filter(goal => goal.complete).length;
    const arc = buildArcSnapshot(data, week);
    return {
      progress: {
        week_start: week.start,
        week_end: week.end,
        updated_at: new Date().toISOString(),
        completed_count: completed,
        total_count: selected.length,
        completion_rate: selected.length ? Math.round((completed / selected.length) * 100) : 0,
        goals
      },
      arc
    };
  }

  async function refreshCompletedWeek(userId, weekStart) {
    if (!userId || !weekStart) return null;

    const week = buildWeekFromStart(weekStart);
    if (isFutureWeek(week)) return null;

    const row = await fetchWeeklyRow(userId, week.start);
    const selected = normalizeSelected(row && row.selected_goals, week.endExclusive <= getDateKey(new Date()));
    if (!selected.length) return null;

    const result = await calculateProgress(userId, week, selected);
    const savedRow = await saveWeeklyRow(userId, week, selected, result.progress, result.arc);
    return {
      row: savedRow,
      selected,
      progress: result.progress,
      arc: result.arc
    };
  }

  function renderProgressRows(goals) {
    return (goals || []).map(goal => {
      const meta = getCategoryMeta(goal.category);
      const current = formatTarget(goal.current);
      const target = formatTarget(goal.target);
      const muted = goal.helper ? '<div class="weekly-goal-progress-card__helper" style="font-size:0.7rem;margin-top:4px;font-weight:700;">' + escapeHtml(goal.helper) + '</div>' : '';
      return `
        <div class="weekly-goal-progress-card" style="padding:11px 12px;margin-top:8px;border-radius:14px;">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:8px;">
            <div style="min-width:0;display:flex;gap:9px;align-items:flex-start;">
              <div style="width:30px;height:30px;border-radius:10px;background:${meta.gradient};color:white;font-size:0.72rem;font-weight:950;display:flex;align-items:center;justify-content:center;flex-shrink:0;box-shadow:0 8px 18px ${meta.border};">${escapeHtml(meta.short)}</div>
              <div style="min-width:0;">
                <div class="weekly-goal-progress-card__title" style="font-size:0.84rem;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(goal.label)}</div>
                <div style="font-size:0.68rem;color:${meta.accent};font-weight:800;text-transform:uppercase;letter-spacing:0.04em;">${escapeHtml(goal.category)}</div>
                ${muted}
              </div>
            </div>
            <div class="weekly-goal-progress-card__value${goal.complete ? ' is-complete' : ''}" style="font-size:0.82rem;font-weight:900;white-space:nowrap;">${escapeHtml(current)} / ${escapeHtml(target)}</div>
          </div>
          <div class="weekly-goal-progress-card__track" style="height:8px;border-radius:999px;overflow:hidden;">
            <div style="height:100%;width:${Math.round(goal.percent)}%;background:${goal.complete ? 'linear-gradient(90deg,#059669,#22c55e)' : meta.gradient};border-radius:999px;transition:width 0.35s ease;"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderCard() {
    renderWeeklyCard();
    if (!state.loading) window.pbbNextSteps?.refresh?.();
  }

  function renderWeeklyCard() {
    const card = document.getElementById('weekly-goals-card');
    if (!card) return;

    card.dataset.emptyGoals = String(!state.loading && !state.selected.length);
    card.classList.add('weekly-goals-home-card');
    card.style.display = 'block';
    card.style.removeProperty('background');
    card.style.removeProperty('border');
    card.style.removeProperty('box-shadow');
    if (state.loading) {
      card.innerHTML = '<div class="weekly-goals-home-card__loading" style="padding:18px 20px;font-weight:800;">Loading weekly goals...</div>';
      return;
    }

    if (!state.selected.length) {
      card.innerHTML = `
        <div style="padding:18px 20px;display:flex;gap:14px;align-items:center;position:relative;overflow:hidden;">
          <div class="weekly-goals-home-card__orb" style="position:absolute;right:14px;top:14px;width:62px;height:62px;border-radius:999px;opacity:.9;"></div>
          <div class="weekly-goals-home-card__orb-cutout" style="position:absolute;right:32px;top:5px;width:54px;height:54px;border-radius:999px;"></div>
          <div class="weekly-goals-home-card__ring" style="position:absolute;left:16px;bottom:-46px;width:96px;height:96px;border-radius:999px;"></div>
          <div class="weekly-goals-home-card__count-badge" style="width:52px;height:52px;border-radius:16px;display:flex;align-items:center;justify-content:center;font-weight:950;font-size:1.02rem;flex-shrink:0;position:relative;">1–3</div>
          <div style="flex:1;min-width:0;">
            <div class="weekly-goals-home-card__eyebrow" style="font-size:0.68rem;text-transform:uppercase;letter-spacing:0.08em;font-weight:900;margin-bottom:3px;">Weekly goals</div>
            <div class="weekly-goals-home-card__title" style="font-size:1.08rem;font-weight:900;line-height:1.18;">Choose your Weekly Goals</div>
            <div class="weekly-goals-home-card__copy" style="font-size:0.8rem;margin-top:4px;">Pick up to 3 commitments that feel realistic for this week.</div>
          </div>
          <button type="button" class="weekly-goals-home-card__button" onclick="openWeeklyGoalsModal()" style="font-size:0.78rem;font-weight:900;padding:10px 14px;border-radius:12px;cursor:pointer;position:relative;">Choose</button>
        </div>
      `;
      return;
    }

    const progress = state.progress || { goals: [], completed_count: 0, total_count: state.selected.length };
    const futureWeek = isFutureWeek(state.week);
    const title = futureWeek ? 'Next week is set' : 'This week';
    const completed = progress.completed_count || 0;
    const total = progress.total_count || state.selected.length;
    const arcLine = state.arc && state.arc.headline ? state.arc.headline : 'Your longer arc will build here.';
    const reward = calculateWeeklyGoalReward(completed, total);
    const rewardText = futureWeek ? 'Starts next week' : 'Up to ' + reward.max + ' XP when week ends';
    const hitLabel = futureWeek ? 'waiting for new stats' : 'of ' + total + ' hit';
    const selectedChips = state.selected.map(goal => {
      const meta = getCategoryMeta(goal.category);
      return '<span class="weekly-goals-home-card__chip" style="display:inline-flex;align-items:center;gap:5px;padding:6px 8px;border-radius:999px;font-size:0.68rem;font-weight:900;">' + escapeHtml(meta.short) + ' ' + escapeHtml(formatTarget(goal.target)) + ' ' + escapeHtml(goal.unit) + '</span>';
    }).join('');

    card.innerHTML = `
      <div style="padding:17px 20px 15px;position:relative;overflow:hidden;">
        <div class="weekly-goals-home-card__orb" style="position:absolute;right:18px;top:16px;width:64px;height:64px;border-radius:999px;opacity:.88;"></div>
        <div class="weekly-goals-home-card__orb-cutout" style="position:absolute;right:36px;top:7px;width:56px;height:56px;border-radius:999px;"></div>
        <div class="weekly-goals-home-card__ring" style="position:absolute;left:-36px;bottom:-54px;width:128px;height:128px;border-radius:999px;"></div>
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:14px;margin-bottom:8px;">
          <div style="min-width:0;position:relative;">
            <div class="weekly-goals-home-card__eyebrow" style="font-size:0.68rem;text-transform:uppercase;letter-spacing:0.08em;font-weight:900;margin-bottom:3px;">Weekly goals</div>
            <div class="weekly-goals-home-card__title" style="font-size:1.08rem;font-weight:900;">${escapeHtml(title)}</div>
            <div class="weekly-goals-home-card__copy" style="font-size:0.78rem;margin-top:3px;">${escapeHtml(state.week.start)} to ${escapeHtml(state.week.end)}</div>
          </div>
          <button type="button" class="weekly-goals-home-card__button" onclick="openWeeklyGoalsModal()" style="font-size:0.75rem;font-weight:900;padding:8px 10px;border-radius:10px;cursor:pointer;position:relative;">Edit</button>
        </div>
        <div style="display:flex;align-items:baseline;gap:7px;margin:10px 0 6px;position:relative;">
          <div class="weekly-goals-home-card__title" style="font-size:2.15rem;line-height:1;font-weight:950;">${completed}</div>
          <div class="weekly-goals-home-card__copy" style="font-size:0.95rem;font-weight:800;">${escapeHtml(hitLabel)}</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin:0 0 5px;position:relative;">${selectedChips}</div>
        <div class="weekly-goals-home-card__reward" style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin:10px 0 2px;padding:8px 10px;border-radius:999px;font-size:0.73rem;font-weight:900;position:relative;">
          <span>Weekly goal reward</span>
          <span>${escapeHtml(rewardText)}</span>
        </div>
        ${renderProgressRows(progress.goals)}
        <div class="weekly-goals-home-card__arc" style="margin-top:12px;padding:11px 12px;border-radius:12px;font-size:0.78rem;font-weight:800;position:relative;">
          ${escapeHtml(arcLine)}
        </div>
      </div>
    `;
  }

  function renderTargetSelector(goal) {
    const def = getGoalTargetDefinition(goal);
    if (!def) return '';
    const rangeCount = Math.floor((def.max - def.min) / def.step) + 1;
    if (def.step === 1 && rangeCount <= 7) {
      const chips = [];
      for (let value = def.min; value <= def.max; value += def.step) {
        const selected = Number(goal.target) === value;
        chips.push(`
          <button type="button" class="weekly-goal-target-chip ${selected ? 'selected' : ''}" onclick="setWeeklyGoalTarget('${goal.id}', ${value})">
            ${escapeHtml(value)}
          </button>
        `);
      }
      return `
        <div class="weekly-goal-chip-wrap">
          ${chips.join('')}
          <span>${escapeHtml(goal.unit)}</span>
        </div>
      `;
    }

    return `
      <div class="weekly-goal-stepper">
        <button type="button" onclick="adjustWeeklyGoalTarget('${goal.id}', -1)">-</button>
        <input type="number" min="${def.min}" max="${def.max}" step="${def.step}" value="${escapeHtml(goal.target)}" onchange="changeWeeklyGoalTarget('${goal.id}', this)" oninput="changeWeeklyGoalTarget('${goal.id}', this)">
        <button type="button" onclick="adjustWeeklyGoalTarget('${goal.id}', 1)">+</button>
        <span>${escapeHtml(goal.unit)}</span>
      </div>
    `;
  }

  function ensureModal() {
    if (document.getElementById('weekly-goals-modal')) return;
    const modal = document.createElement('div');
    modal.id = 'weekly-goals-modal';
    modal.style.cssText = 'display:none;position:fixed;inset:0;z-index:10020;background:rgba(26,24,20,0.58);align-items:flex-end;justify-content:center;backdrop-filter:blur(4px);';
    modal.onclick = function(event) {
      const guidedSetup = state.modalSource === 'meta_preview_setup' || state.modalSource === 'client_activation_setup';
      if (event.target === modal && !guidedSetup) closeWeeklyGoalsModal();
    };
    document.body.appendChild(modal);

    const style = document.createElement('style');
    style.textContent = `
      #weekly-goals-modal{--weekly-safe-top:max(42px,env(safe-area-inset-top,0px));--weekly-safe-bottom:max(16px,env(safe-area-inset-bottom,0px));padding:var(--weekly-safe-top) max(0px,env(safe-area-inset-right,0px)) var(--weekly-safe-bottom) max(0px,env(safe-area-inset-left,0px)) !important;box-sizing:border-box;height:100dvh;}
      #weekly-goals-modal .weekly-goal-sheet{box-sizing:border-box;max-height:min(88vh,calc(100dvh - var(--weekly-safe-top) - var(--weekly-safe-bottom))) !important;overscroll-behavior:contain;background:linear-gradient(180deg,#fffdf8 0%,#f6eddb 100%) !important;color:#181713 !important;width:100%;max-width:560px;max-height:88vh;overflow:auto;border:1px solid rgba(154,105,25,.28) !important;border-radius:24px 24px 0 0;box-shadow:0 -22px 56px rgba(60,43,16,.24) !important;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif !important;}
      #weekly-goals-modal .weekly-goal-sheet *{font-family:inherit;color:#181713 !important;-webkit-text-fill-color:#181713 !important;}
      #weekly-goals-modal .weekly-goal-sheet .weekly-goal-footer{background:#fffdf8 !important;}
      #weekly-goals-modal .weekly-goal-sheet .weekly-goal-choice span,#weekly-goals-modal .weekly-goal-sheet .weekly-goal-category-head > div:last-child{color:#5f584c !important;-webkit-text-fill-color:#5f584c !important;}
      #weekly-goals-modal .weekly-goal-hero{position:sticky;top:0;z-index:2;padding:18px 20px 15px;border-bottom:1px solid rgba(154,105,25,.24) !important;background:linear-gradient(135deg,#fffdf8 0%,#f4e6c8 100%) !important;color:#181713 !important;overflow:hidden;}
      .weekly-goal-hero:before{content:"";position:absolute;right:58px;top:15px;width:72px;height:72px;border-radius:999px;background:#f8c55a;box-shadow:0 0 34px rgba(248,197,90,.35);opacity:.95;}
      .weekly-goal-hero:after{content:"";position:absolute;right:77px;top:6px;width:62px;height:62px;border-radius:999px;background:#fffdf8;}
      #weekly-goals-modal .weekly-goal-hero button{background:#fffdf8 !important;color:#181713 !important;-webkit-text-fill-color:#181713 !important;}
      #weekly-goals-modal .weekly-goal-hero [style*="color:white"],#weekly-goals-modal .weekly-goal-hero [style*="color: white"]{color:#181713 !important;-webkit-text-fill-color:#181713 !important;}
      #weekly-goals-modal .weekly-goal-hero [style*="#fde68a"]{color:#765410 !important;-webkit-text-fill-color:#765410 !important;}
      #weekly-goals-modal .weekly-goal-hero > div > div:first-child{max-width:calc(100% - 104px);position:relative;z-index:1;}
      .weekly-goal-choice{border:1px solid rgba(154,105,25,.2) !important;background:#fff !important;color:#181713 !important;border-radius:14px;padding:11px 12px;text-align:left;font-family:inherit;cursor:pointer;min-height:70px;display:flex;flex-direction:column;justify-content:space-between;gap:7px;transition:border-color .16s ease,background .16s ease,box-shadow .16s ease;box-shadow:0 8px 18px rgba(60,43,16,.07) !important;}
      .weekly-goal-choice strong{font-size:.84rem;line-height:1.2;font-weight:950;}
      .weekly-goal-choice span{font-size:.7rem;color:#5f584c !important;font-weight:800;}
      .weekly-goal-choice .weekly-goal-choice-bottom{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;min-width:0;}
      .weekly-goal-choice .weekly-goal-choice-pill{box-sizing:border-box;max-width:100%;background:var(--goal-soft);border:1px solid var(--goal-border);color:var(--goal-accent);border-radius:999px;padding:3px 6px;font-size:.62rem;line-height:1.3;font-weight:950;white-space:normal;overflow-wrap:anywhere;}
      .weekly-goal-choice.selected{border-color:#b8892f !important;background:#fff3cf !important;box-shadow:0 0 0 2px rgba(216,178,94,.12) inset,0 10px 22px rgba(60,43,16,.1) !important;}
      .weekly-goal-choice.selected .weekly-goal-choice-pill{background:#fffdf8 !important;color:#5f430f !important;}
      .weekly-goal-choice.recommended:not(.selected){border-color:var(--goal-accent);box-shadow:0 0 0 1px var(--goal-border) inset,0 10px 22px rgba(15,23,42,.08);}
      .weekly-goal-onboarding-guide{padding:13px 14px;border-radius:16px;background:linear-gradient(135deg,#fff9e8,#ffffff);border:2px solid #d8b25e;box-shadow:0 10px 24px rgba(154,105,25,.12);margin-bottom:12px;color:#172033;}
      .weekly-goal-onboarding-guide strong{display:block;font-size:.92rem;font-weight:950;margin-bottom:4px;}
      .weekly-goal-onboarding-guide span{display:block;font-size:.76rem;line-height:1.45;color:#5f5968;font-weight:800;}
      #weekly-goals-modal .weekly-goal-category{margin-top:14px;padding:13px;border-radius:18px;background:#fff !important;border:1px solid rgba(154,105,25,.2) !important;box-shadow:0 12px 26px rgba(60,43,16,.08) !important;}
      .weekly-goal-category-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:9px;}
      .weekly-goal-category-title{display:flex;align-items:center;gap:8px;font-weight:950;color:#0f172a;font-size:.94rem;}
      .weekly-goal-category-badge{width:28px;height:28px;border-radius:10px;background:var(--goal-gradient);color:#181713 !important;display:flex;align-items:center;justify-content:center;font-size:.68rem;font-weight:950;box-shadow:0 8px 16px rgba(154,105,25,.18);}
      .weekly-goal-selected-row{display:flex;align-items:center;gap:10px;padding:11px 0;border-top:1px solid rgba(15,23,42,.08);}
      .weekly-goal-selected-row:first-of-type{border-top:0;}
      .weekly-goal-selected-badge{width:34px;height:34px;border-radius:12px;background:var(--goal-gradient);color:#181713 !important;display:flex;align-items:center;justify-content:center;font-size:.72rem;font-weight:950;box-shadow:0 8px 16px rgba(154,105,25,.18);flex-shrink:0;}
      .weekly-goal-chip-wrap{display:flex;align-items:center;justify-content:flex-end;gap:5px;flex-wrap:wrap;max-width:210px;}
      .weekly-goal-chip-wrap span,.weekly-goal-stepper span{font-size:.68rem;color:#64748b;font-weight:900;margin-left:2px;}
      .weekly-goal-target-chip{min-width:31px;height:31px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;color:#334155;font-size:.82rem;font-weight:950;cursor:pointer;}
      .weekly-goal-target-chip.selected{border-color:#b8892f;background:var(--goal-gradient);color:#181713 !important;box-shadow:0 8px 16px rgba(154,105,25,.18);}
      .weekly-goal-stepper{display:flex;align-items:center;justify-content:flex-end;gap:5px;flex-wrap:nowrap;}
      .weekly-goal-stepper button{width:31px;height:31px;border-radius:10px;border:1px solid var(--goal-border);background:var(--goal-soft);color:var(--goal-accent);font-size:1rem;font-weight:950;cursor:pointer;}
      #weekly-goals-modal .weekly-goal-stepper input{width:64px;border:1px solid #d8b25e !important;border-radius:10px;padding:7px 8px;font-size:.88rem;font-weight:900;background:#fffdf8 !important;color:#181713 !important;-webkit-text-fill-color:#181713 !important;text-align:center;}
      .weekly-goal-selected-count{white-space:nowrap;flex-shrink:0;color:#5f584c !important;}
      #weekly-goals-modal .weekly-goal-footer{position:sticky;bottom:0;background:#fffdf8 !important;border-top:1px solid rgba(154,105,25,.2) !important;padding:13px 20px calc(13px + env(safe-area-inset-bottom));box-shadow:0 -12px 28px rgba(60,43,16,.1) !important;}
      #weekly-goals-modal .weekly-goal-save-btn{width:100%;min-height:52px;border:1px solid #a97820 !important;border-radius:14px;background:#d8b25e !important;color:#181713 !important;-webkit-text-fill-color:#181713 !important;font-size:.95rem;font-weight:950;font-family:inherit;letter-spacing:0;cursor:pointer;text-align:center;text-shadow:none !important;box-shadow:0 10px 20px rgba(154,105,25,.22) !important;}
      #weekly-goals-modal .weekly-goal-save-btn:disabled{background:#e7dfcf !important;border-color:#d4c9b5 !important;color:#70685b !important;-webkit-text-fill-color:#70685b !important;cursor:not-allowed;text-shadow:none;box-shadow:none !important;}
      @media(max-height:700px){
        #weekly-goals-modal .weekly-goal-hero,#weekly-goals-modal .weekly-goal-footer{position:relative;}
      }
      @media (max-width:420px){
        .weekly-goal-selected-row{align-items:flex-start;flex-wrap:wrap;}
        .weekly-goal-chip-wrap,.weekly-goal-stepper{width:100%;max-width:none;justify-content:flex-start;padding-left:44px;}
        .weekly-goal-sheet{max-height:90vh;border-radius:22px 22px 0 0;}
        .weekly-goal-footer{padding-left:16px;padding-right:16px;}
      }
    `;
    document.head.appendChild(style);
  }

  function renderModal() {
    ensureModal();
    const modal = document.getElementById('weekly-goals-modal');
    if (!modal) return;
    const selectedIds = new Set(state.draftSelected.map(goal => goal.id));
    const guidedSetup = state.modalSource === 'meta_preview_setup' || state.modalSource === 'client_activation_setup';
    const recommendedIds = new Set(suggestWeeklyGoalsFromOnboarding().map(goal => goal.id));
    const weekLabel = state.week ? state.week.start : 'this week';
    const modalTitle = guidedSetup
      ? (state.draftSelected.length ? 'Make your goals realistic' : 'Pick your first goal')
      : (state.selected.length ? 'Edit goals for ' + weekLabel : 'Choose up to 3 for ' + weekLabel);
    const saveLabel = guidedSetup ? 'Save My Weekly Goals' : (state.selected.length ? 'Update goals' : 'Save goals');
    const guidedInstruction = state.draftSelected.length
      ? 'Set the target beside each selected goal. Add another goal if it will help, or save when this feels achievable.'
      : 'Start with one. The cards marked Recommended match your setup answers, but the choice is yours.';
    const groupHtml = GOAL_CATALOG.map(group => {
      const metaStyle = styleVarsForMeta(group);
      const goals = group.goals.map(goal => {
        const selected = selectedIds.has(goal.id);
        const recommended = guidedSetup && recommendedIds.has(goal.id);
        return `
          <button type="button" class="weekly-goal-choice ${selected ? 'selected' : ''} ${recommended ? 'recommended' : ''}" style="${metaStyle}" onclick="toggleWeeklyGoalChoice('${goal.id}')">
            <strong>${escapeHtml(goal.label)}</strong>
            <div class="weekly-goal-choice-bottom">
              <span>${escapeHtml(goalChoiceHint(goal, selected))}</span>
              <span class="weekly-goal-choice-pill">${selected ? 'Picked' : (recommended ? 'Recommended' : 'Choose')}</span>
            </div>
          </button>
        `;
      }).join('');
      return `
        <div class="weekly-goal-category" style="${metaStyle}">
          <div class="weekly-goal-category-head">
            <div class="weekly-goal-category-title">
              <div class="weekly-goal-category-badge">${escapeHtml(group.short)}</div>
              <div>${escapeHtml(group.category)}</div>
            </div>
            <div style="font-size:.68rem;color:#475569;font-weight:800;text-align:right;">${escapeHtml(group.blurb)}</div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">${goals}</div>
        </div>
      `;
    }).join('');

    const selectedHtml = state.draftSelected.length
      ? state.draftSelected.map(goal => {
        const meta = getCategoryMeta(goal.category);
        return `
          <div class="weekly-goal-selected-row" style="${styleVarsForMeta(meta)}">
            <div class="weekly-goal-selected-badge">${escapeHtml(meta.short)}</div>
            <div style="flex:1;min-width:0;">
              <div style="font-size:.82rem;font-weight:900;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(goal.label)}</div>
              <div style="font-size:.68rem;color:#765410;font-weight:900;">${escapeHtml(goal.category)}</div>
            </div>
            ${renderTargetSelector(goal)}
          </div>
        `;
      }).join('')
      : '<div style="font-size:.82rem;color:#64748b;font-weight:800;padding:12px 0;">Choose at least 1 goal to continue.</div>';

    modal.innerHTML = `
      <div class="weekly-goal-sheet" onclick="event.stopPropagation()">
        <div class="weekly-goal-hero">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;position:relative;">
            <div>
              <div style="font-size:.68rem;letter-spacing:.08em;text-transform:uppercase;font-weight:900;color:#fde68a;">Weekly goals</div>
              <div style="font-size:1.25rem;font-weight:950;color:white;margin-top:2px;">${escapeHtml(modalTitle)}</div>
            </div>
            ${guidedSetup ? '' : '<button type="button" onclick="closeWeeklyGoalsModal()" aria-label="Close Weekly Goals" style="width:38px;height:38px;border:none;border-radius:50%;background:white;color:#0f172a;font-size:1.4rem;line-height:1;cursor:pointer;box-shadow:0 8px 18px rgba(15,23,42,.08);">&times;</button>'}
          </div>
        </div>
        <div style="padding:16px 20px 112px;">
          ${guidedSetup ? `
            <div class="weekly-goal-onboarding-guide" role="status" aria-live="polite">
              <strong>${state.draftSelected.length ? 'Now set a target you can actually do' : '1. Tap your first goal'}</strong>
              <span>${escapeHtml(guidedInstruction)}</span>
            </div>
          ` : ''}
          <div style="padding:12px 14px;border-radius:16px;background:linear-gradient(135deg,#ffffff,#f8fafc);border:1px solid rgba(15,23,42,.08);box-shadow:0 8px 22px rgba(15,23,42,.05);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px;">
              <div>
                <div style="font-weight:900;color:#0f172a;font-size:.88rem;">Selected</div>
                <div style="font-size:.68rem;color:#64748b;font-weight:800;margin-top:2px;">${guidedSetup ? 'You choose these. Nothing is saved until you tap the button below.' : 'Set the amount that feels right for your week.'}</div>
              </div>
              <div class="weekly-goal-selected-count" style="font-size:.75rem;font-weight:900;color:${state.draftSelected.length === MAX_GOALS ? '#765410' : '#5f584c'};">${state.draftSelected.length} / ${MAX_GOALS}</div>
            </div>
            ${selectedHtml}
          </div>
          ${groupHtml}
        </div>
        <div class="weekly-goal-footer">
          <button type="button" class="weekly-goal-save-btn" onclick="saveWeeklyGoalsFromModal()" ${state.draftSelected.length ? '' : 'disabled'}>${escapeHtml(saveLabel)}</button>
        </div>
      </div>
    `;
  }

  async function loadWeekState(userId, week, existingRow) {
    const previousWeekStart = state.week && state.week.start;
    const previousSelected = Array.isArray(state.selected) ? state.selected.map(goal => Object.assign({}, goal)) : [];
    state.week = week;
    state.row = existingRow === undefined ? await fetchWeeklyRow(userId, week.start) : existingRow;
    const loadedSelected = normalizeSelected(state.row && state.row.selected_goals);
    const keepRecentSavedSelection = !loadedSelected.length
      && previousSelected.length
      && previousWeekStart === week.start
      && Date.now() - state.lastSavedAt < 60000;

    state.selected = keepRecentSavedSelection ? previousSelected : loadedSelected;

    if (state.selected.length) {
      const result = await calculateProgress(userId, week, state.selected);
      state.progress = result.progress;
      state.arc = result.arc;
      state.row = await saveWeeklyRow(userId, week, state.selected, result.progress, result.arc);
    } else {
      state.progress = null;
      state.arc = null;
    }
  }

  window.openWeeklyGoalsModal = async function(options) {
    state.modalSource = options && options.source ? String(options.source) : '';
    const now = new Date();
    const forceCurrentWeek = options && options.week === 'current';
    const shouldOpenNextWeek = !forceCurrentWeek && ((options && options.week === 'next') || now.getDay() === 0);
    const requestedWeek = shouldOpenNextWeek ? getNextWeek(now) : null;
    const carriedSelection = requestedWeek && state.selected.length
      ? state.selected.map(goal => Object.assign({}, goal))
      : [];
    if (requestedWeek && window.currentUser && window.currentUser.id && (!state.week || state.week.start !== requestedWeek.start)) {
      state.loading = true;
      state.week = requestedWeek;
      renderCard();
      await loadWeekState(window.currentUser.id, requestedWeek);
      state.loading = false;
      renderCard();
    }

    if (state.selected.length) {
      state.draftSelected = state.selected.map(goal => Object.assign({}, goal));
    } else if (carriedSelection.length) {
      state.draftSelected = carriedSelection;
    } else if (state.modalSource === 'meta_preview_setup' || state.modalSource === 'client_activation_setup') {
      state.draftSelected = [];
    } else {
      state.draftSelected = suggestWeeklyGoalsFromOnboarding();
    }
    renderModal();
    const modal = document.getElementById('weekly-goals-modal');
    if (modal) modal.style.display = 'flex';
  };

  window.closeWeeklyGoalsModal = function() {
    const modal = document.getElementById('weekly-goals-modal');
    if (modal) modal.style.display = 'none';
  };

  window.toggleWeeklyGoalChoice = function(goalId) {
    const existing = state.draftSelected.find(goal => goal.id === goalId);
    if (existing) {
      state.draftSelected = state.draftSelected.filter(goal => goal.id !== goalId);
    } else {
      if (state.draftSelected.length >= MAX_GOALS) {
        showToastSafe('Choose up to 3 weekly goals.', 'info');
        return;
      }
      const def = GOAL_BY_ID[goalId];
      if (def) state.draftSelected.push(normalizeGoal(def));
    }
    renderModal();
  };

  function setDraftGoalTarget(goalId, value) {
    const index = state.draftSelected.findIndex(goal => goal.id === goalId);
    if (index === -1) return null;
    const def = getGoalTargetDefinition(state.draftSelected[index]);
    value = Number(value);
    if (!Number.isFinite(value)) value = def.target;
    value = Math.min(def.max, Math.max(def.min, value));
    const rounded = def.step >= 1 ? Math.round(value) : Math.round(value * 10) / 10;
    state.draftSelected[index].target = rounded;
    return rounded;
  }

  window.setWeeklyGoalTarget = function(goalId, value) {
    setDraftGoalTarget(goalId, value);
    renderModal();
  };

  window.adjustWeeklyGoalTarget = function(goalId, direction) {
    const goal = state.draftSelected.find(item => item.id === goalId);
    const def = getGoalTargetDefinition(goal);
    if (!goal || !def) return;
    setDraftGoalTarget(goalId, Number(goal.target) + (Number(direction) || 0) * def.step);
    renderModal();
  };

  window.changeWeeklyGoalTarget = function(goalId, input) {
    const next = setDraftGoalTarget(goalId, input && input.value);
    if (input && next != null) input.value = next;
  };

  window.saveWeeklyGoalsFromModal = async function() {
    if (!window.currentUser || !window.currentUser.id || !state.week || state.saving) return;
    const userId = window.currentUser.id;
    const week = Object.assign({}, state.week);
    const saveSource = state.modalSource || '';
    const selected = normalizeSelected(state.draftSelected);
    if (!selected.length) return;
    const pendingProgress = isFutureWeek(week) ? buildWaitingProgress(week, selected) : buildPendingProgress(week, selected);
    const pendingArc = isFutureWeek(week)
      ? { headline: 'New stats coming next week.', waiting_for_next_week: true }
      : { headline: 'Stats are updating.' };

    state.selected = selected;
    state.progress = pendingProgress;
    state.arc = pendingArc;
    state.row = saveWeeklyRowLocal(userId, week, selected, pendingProgress, pendingArc);
    state.lastSavedAt = Date.now();
    try { localStorage.removeItem('pbb_weekly_goals_selection_required_v1'); } catch (_) {}
    state.lastSaveWasLocalOnly = true;
    state.loading = true;
    state.saving = true;
    renderCard();
    const saveButton = document.querySelector('#weekly-goals-modal .weekly-goal-save-btn');
    if (saveButton) {
      saveButton.disabled = true;
      saveButton.textContent = 'Saving your goals…';
    }

    try {
      const result = await calculateProgress(userId, week, selected);
      if (!state.week || state.week.start === week.start) {
        state.progress = result.progress;
        state.arc = result.arc;
      }
      const savedRow = await saveWeeklyRow(userId, week, selected, result.progress, result.arc);
      if (!state.week || state.week.start === week.start) {
        state.row = savedRow;
      }
      showToastSafe(state.lastSaveWasLocalOnly ? 'Goals saved on this device. We will sync them shortly.' : 'Weekly goals saved.', state.lastSaveWasLocalOnly ? 'info' : 'success');
    } catch (error) {
      console.warn('[weekly-goals] save failed after local fallback', error);
      state.lastSaveWasLocalOnly = true;
      showToastSafe('Goals saved on this device. We will sync them shortly.', 'info');
    } finally {
      state.loading = false;
      state.saving = false;
      emitWeeklyGoalsSaved(week, selected, saveSource, { localOnly: state.lastSaveWasLocalOnly });
      // Let the tour acknowledge completion before removing its current target.
      closeWeeklyGoalsModal();
      state.modalSource = '';
      renderCard();
      if (state.refreshQueued) {
        state.refreshQueued = false;
        setTimeout(loadAndRender, 0);
      }
    }
  };

  async function loadAndRender() {
    const card = document.getElementById('weekly-goals-card');
    if (!card || !window.currentUser || !window.currentUser.id) return;
    if (state.loading || state.saving) {
      state.refreshQueued = true;
      return;
    }

    state.loading = true;
    try {
      const now = new Date();
      let week = getPlanningWeek(now);
      let existingRow;
      if (now.getDay() === 0 && now.getHours() < 12) {
        const nextWeek = getNextWeek(now);
        const nextRow = await fetchWeeklyRow(window.currentUser.id, nextWeek.start);
        if (normalizeSelected(nextRow && nextRow.selected_goals).length) {
          week = nextWeek;
          existingRow = nextRow;
        }
      }
      state.week = week;
      renderCard();

      await loadWeekState(window.currentUser.id, week, existingRow);
      // Retire the old auto-save flag. Suggestions remain available in the
      // picker, but a person must now confirm them with Save goals.
      localStorage.removeItem('pbb_auto_weekly_goals_pending_v1');
    } catch (error) {
      console.warn('[weekly-goals] refresh failed', error);
    } finally {
      state.loading = false;
      renderCard();

      if (state.refreshQueued) {
        state.refreshQueued = false;
        setTimeout(loadAndRender, 0);
      }
    }
  }

  function init() {
    ensureModal();
    loadAndRender();
  }

  window.refreshWeeklyGoalsCard = loadAndRender;
  window.weeklyGoals = {
    refresh: loadAndRender,
    refreshCompletedWeek: function(weekStart) {
      const userId = window.currentUser && window.currentUser.id;
      return refreshCompletedWeek(userId, weekStart);
    },
    getCatalog: function(){ return GOAL_CATALOG; },
    getState: function(){ return state; },
    suggestFromOnboarding: suggestWeeklyGoalsFromOnboarding
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
  document.addEventListener('pbbInitComplete', loadAndRender);
  document.addEventListener('appCriticalContentReady', loadAndRender);
  document.addEventListener('visibilitychange', function(){
    if (!document.hidden) loadAndRender();
  });
})();
