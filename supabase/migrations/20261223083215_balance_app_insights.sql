-- App Stats only receives labelled totals. Never project historic free-form action
-- strings, device details, session IDs or member IDs into the report.
create or replace function public.balance_app_insights(p_since timestamptz)
returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  viewer uuid := auth.uid();
  report jsonb;
begin
  if viewer is null or not exists (select 1 from public.admin_users where user_id = viewer) then
    raise exception 'Administrator required' using errcode = '42501';
  end if;

  with features(key, label) as (values
      ('view-dashboard', 'Home'),
      ('movement-tab', 'Training'),
      ('view-meals', 'Meals'),
      ('view-cycle', 'Calendar'),
      ('view-learning', 'Learn'),
      ('view-friends', 'Feed'),
      ('view-profile', 'Settings'),
      ('view-active-workout', 'Workout logger'),
      ('view-workout-overview', 'Workout overview'),
      ('view-workout-success', 'Workout summary'),
      ('view-workout-journal-detail', 'Workout journal'),
      ('view-your-workouts', 'Workout history'),
      ('view-week-workouts', 'Weekly workouts'),
      ('view-week-session', 'Planned session'),
      ('view-log-activity', 'Activity logger'),
      ('view-activity-success', 'Activity summary'),
      ('view-interval-timer', 'Interval timer'),
      ('view-workout-library', 'Workout library'),
      ('view-prebuilt-programs', 'Programs'),
      ('view-workout-subcategories', 'Workout categories'),
      ('view-workout-list', 'Workout list'),
      ('view-ask-balance', 'Ask Balance'),
      ('view-user-profile', 'Member profiles'),
      ('view-insights', 'Activity Insights'),
      ('view-insights-metric-detail', 'Insight charts'),
      ('view-checkin-photo-history', 'Progress photos'),
      ('view-progress', 'Progress'),
      ('view-workout-builder', 'Workout builder'),
      ('view-program-builder', 'Program builder'),
      ('view-coach-dashboard', 'Coach dashboard'),
      ('view-calendar', 'Calendar'),
      ('onboarding_wizard', 'Onboarding'),
      ('guided_tour', 'Guided tour'),
      ('direct_message', 'Messages'),
      ('foundations_journey', 'Course journey'),
      ('native_permissions', 'Phone permissions'),
      ('login-loading-overlay', 'Opening screen'),
      ('feed-messages-panel', 'Inbox'),
      ('group-chat-modal', 'Group chat'),
      ('coach-chat-modal', 'Coach chat'),
      ('create-group-chat-modal', 'New group chat'),
      ('add-friend-modal', 'Add friends'),
      ('story-viewer-modal', 'Stories'),
      ('story-camera-modal', 'Story camera'),
      ('story-upload-modal', 'Story uploads'),
      ('story-preview-modal', 'Story preview'),
      ('share-win-modal', 'Share a win'),
      ('meal-builder-modal', 'Meal builder'),
      ('meal-builder-barcode-modal', 'Barcode scanner'),
      ('meal-builder-custom-food-modal', 'Custom food'),
      ('meal-builder-my-foods-modal', 'Saved foods'),
      ('meal-builder-portion-modal', 'Portions'),
      ('meal-builder-serving-modal', 'Servings'),
      ('meal-builder-text-modal', 'Meal description'),
      ('meal-input-modal', 'Meal input'),
      ('meal-preview-modal', 'Meal preview'),
      ('meal-text-modal', 'Text meal entry'),
      ('recent-meals-modal', 'Recent meals'),
      ('quick-meal-text-overlay', 'Quick meal entry'),
      ('quick-manual-entry-overlay', 'Manual entry'),
      ('macro-settings-modal-overlay', 'Macro settings'),
      ('barcode-result-modal', 'Barcode results'),
      ('calendar-workout-action-modal', 'Calendar workout'),
      ('calendar-activity-modal', 'Calendar activity'),
      ('add-exercise-modal', 'Add exercise'),
      ('create-custom-exercise-modal', 'Custom exercise'),
      ('exercise-chart-modal', 'Exercise charts'),
      ('exercise-video-modal', 'Exercise demos'),
      ('rest-timer-overlay', 'Rest timer'),
      ('replacement-picker-modal', 'Workout replacements'),
      ('check-in-modal', 'Check-ins'),
      ('checkin-modal', 'Check-ins'),
      ('cycle-tracking-modal', 'Cycle tracking'),
      ('manual-steps-modal', 'Steps'),
      ('health-connect-modal', 'Health connection'),
      ('create-challenge-modal', 'New challenge'),
      ('challenge-leaderboard-modal', 'Leaderboard'),
      ('challenge-results-modal', 'Challenge results'),
      ('coin-shop-modal', 'Coin shop'),
      ('badge-collection-modal', 'Badges'),
      ('monthly-raffle-popup', 'Monthly raffle'),
      ('pref-wizard-overlay', 'Preferences'),
      ('share-referral-modal', 'Referrals'),
      ('score-popup-overlay', 'Daily score'),
      ('day-completion-modal', 'Day summary'),
      ('app-suggestion-panel', 'Suggestions')
  ), actions(key, label) as (values
      ('workout-swipe-next', 'Next exercise'),
      ('workout-swipe-prev', 'Previous exercise'),
      ('set_options', 'Set options'),
      ('stopresttimer', 'Stop rest timer'),
      ('movement', 'Open Training'),
      ('nutrition', 'Open Meals'),
      ('adddroprow', 'Add drop set'),
      ('workout-focus-menu-button', 'Workout options'),
      ('home', 'Open Home'),
      ('nav-cycle-btn', 'Open Calendar'),
      ('story-next-btn', 'Next story'),
      ('workout-focus-complete-button', 'Complete exercise'),
      ('start_exercise_timer', 'Start exercise timer'),
      ('action-modal-start-btn', 'Start workout'),
      ('switchaiplanday', 'Change meal plan day'),
      ('openmealtextinput', 'Enter meal by text'),
      ('openmealcameradirect', 'Add meal by photo'),
      ('quick-meal-submit-btn', 'Submit meal'),
      ('closesuccessscreen', 'Close summary'),
      ('workout-cancel-action', 'Cancel workout'),
      ('toggletapalloption', 'Toggle all sets'),
      ('mealdetaileditbtn', 'Edit meal'),
      ('save-rating-btn', 'Save rating'),
      ('selectintensitypref', 'Select intensity'),
      ('closedirectmessagemodal', 'Close messages'),
      ('course', 'Open Learn'),
      ('feed', 'Open Feed'),
      ('next_meal', 'Next meal'),
      ('recalculatebtn', 'Recalculate'),
      ('closemealdetailpopup', 'Close meal details'),
      ('dm-send-btn', 'Send message'),
      ('answerswipe', 'Answer quiz'),
      ('view_balance_learn', 'View lessons'),
      ('startlessongames', 'Start lesson games'),
      ('openfeedmessagespanel', 'Open inbox'),
      ('finishworkout', 'Finish workout'),
      ('openexercisemodal', 'Open exercise'),
      ('openmealbuilder', 'Build meal'),
      ('openbarcodescanner', 'Scan barcode'),
      ('openactivityinsights', 'Open Activity Insights'),
      ('openworkouthistory', 'Open workout history'),
      ('openworkoutbuilder', 'Build workout'),
      ('openprogrambuilder', 'Build program'),
      ('startworkout', 'Start workout'),
      ('saveset', 'Save set'),
      ('saveworkout', 'Save workout'),
      ('openstoryviewer', 'View story'),
      ('logactivity', 'Log activity'),
      ('startup_quiz', 'Play opening quiz')
  ), events as materialized (
    select a.user_id, a.activity_type as kind, a.activity_data->>'surface' as surface,
      a.activity_data->>'action' as action,
      case when a.activity_type = 'app_ready' and a.activity_data->>'ready_ms' ~ '^[1-9][0-9]{0,6}$'
        then (a.activity_data->>'ready_ms')::integer end as ready,
      case when a.activity_type = 'app_ready' and a.activity_data->>'paint_ms' ~ '^[1-9][0-9]{0,6}$'
        then (a.activity_data->>'paint_ms')::integer end as paint
    from public.user_activity a
    where a.occurred_at between greatest(p_since, now() - interval '31 days') and now()
      and a.activity_type in ('app_surface_opened','app_tab_opened','ui_action','telemetry_ready','app_ready')
  ), members as materialized (
    -- Evaluate the role check once per active account. admin_users RLS shows
    -- only the requesting admin's row, so explicitly exclude other operators.
    select u.id from (select distinct user_id from events) e
    join public.users u on u.id = e.user_id
    where u.is_test_account is not true and u.id <> viewer and not public.is_super_admin(u.id)
  ), eligible as materialized (
    select e.* from events e join members m on m.id = e.user_id
  ), usage as materialized (
    select f.label as feature, e.user_id, e.kind, e.action
    from eligible e join features f on f.key = e.surface
    where e.kind in ('ui_action','app_surface_opened','app_tab_opened')
  ), by_feature as (
    select feature, count(distinct user_id) as people,
      count(*) filter (where kind <> 'ui_action') as opens,
      count(*) filter (where kind = 'ui_action') as taps
    from usage group by feature
  ), by_action as (
    select u.feature, a.label as action, count(distinct u.user_id) as people, count(*) as taps
    from usage u join actions a on a.key = u.action
    where u.kind = 'ui_action' group by u.feature, a.label
  ), speed as (
    select count(*) filter (where kind = 'telemetry_ready') as starts,
      count(ready) as ready, count(paint) as paint_count,
      round(percentile_cont(0.5) within group (order by paint)) as paint_p50,
      round(percentile_cont(0.9) within group (order by paint)) as paint_p90,
      round(percentile_cont(0.5) within group (order by ready)) as ready_p50,
      round(percentile_cont(0.9) within group (order by ready)) as ready_p90
    from eligible where kind in ('telemetry_ready','app_ready')
  )
  select jsonb_build_object(
    'features', coalesce((select jsonb_agg(f order by people desc, taps desc, feature) from by_feature f), '[]'::jsonb),
    'actions', coalesce((select jsonb_agg(a order by taps desc, people desc, action) from by_action a), '[]'::jsonb),
    'speed', (select to_jsonb(s) from speed s)
  ) into report;
  return report;
end;
$$;

revoke all on function public.balance_app_insights(timestamptz) from public, anon;
grant execute on function public.balance_app_insights(timestamptz) to authenticated;
