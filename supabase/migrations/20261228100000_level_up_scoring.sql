-- Existing rows retain version 1, including scheduled and pending events.
alter table public.challenges add column xp_scoring_version smallint not null default 1;
alter table public.challenges alter column xp_scoring_version set default 2;

-- Wearables overwrite synced_at on every historical resync. Keep the first
-- threshold crossing, so refreshing yesterday cannot erase or re-award it.
alter table public.fitbit_daily_activity add column level_up_reached_at timestamptz;
alter table public.oura_daily_activity add column level_up_reached_at timestamptz;
create function public.record_level_up_steps() returns trigger
language plpgsql set search_path='' as $$
begin
  new.level_up_reached_at := case
    when new.steps>=10000 and new.date<=(now() at time zone 'Australia/Brisbane')::date then
      case when tg_op='UPDATE' and old.steps>=10000 and old.date=new.date and old.user_id=new.user_id
           then coalesce(old.level_up_reached_at,old.synced_at) else now() end
    end;
  return new;
end $$;
create trigger level_up_steps before insert or update on public.fitbit_daily_activity
  for each row execute function public.record_level_up_steps();
create trigger level_up_steps before insert or update on public.oura_daily_activity
  for each row execute function public.record_level_up_steps();

-- A private lesson can be reviewed indefinitely. Preserve its first completion.
alter table public.private_learning_progress add column level_up_completed_at timestamptz;
create function public.record_level_up_lesson() returns trigger
language plpgsql set search_path='' as $body$
begin
  new.level_up_completed_at := case
    when tg_op='UPDATE' and old.completed then coalesce(old.level_up_completed_at,old.updated_at)
    when new.completed and new.score=100 then now() end;
  return new;
end $body$;
create trigger level_up_lesson before insert or update on public.private_learning_progress
  for each row execute function public.record_level_up_lesson();

-- Copy the live legacy implementation because some deployments have local fixes.
do $$
begin
  execute replace(pg_get_functiondef('public.get_xp_challenge_source_breakdown(uuid,uuid)'::regprocedure),
    'FUNCTION public.get_xp_challenge_source_breakdown(', 'FUNCTION public.level_up_legacy_breakdown(');
end $$;
revoke all on function public.level_up_legacy_breakdown(uuid,uuid) from public, anon, authenticated;

create or replace function public.get_xp_challenge_source_breakdown(p_challenge_id uuid,p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  lo timestamptz;
  hi timestamptz;
  result jsonb;
  zone_name constant text := 'Australia/Brisbane';
begin
  if not exists (select from public.challenges where id=p_challenge_id
                 and challenge_type='xp' and xp_scoring_version=2) then
    return public.level_up_legacy_breakdown(p_challenge_id,p_user_id);
  end if;

  select greatest(c.start_date::timestamp at time zone zone_name, cp.accepted_at),
         (c.end_date+1)::timestamp at time zone zone_name
    into lo,hi
    from public.challenges c join public.challenge_participants cp on cp.challenge_id=c.id
    where c.id=p_challenge_id and cp.user_id=p_user_id and cp.status='accepted'
      and cp.accepted_at is not null and c.start_date is not null
      and c.status in ('active','completed');
  if lo is null or hi is null or lo>=hi or lo>now() then
    return '{"total_points":0,"categories":[],"recent":[]}'::jsonb;
  end if;

  -- Only dated evidence is eligible. No account delta, award amount or multiplier.
  with meals as (
    select meal_date d, max(created_at) t,
      least(3,count(distinct (lower(trim(coalesce(meal_description,''))),
        calories,protein_g,carbs_g,fat_g)))::int n,
      sum(calories) kcal,sum(protein_g) protein,sum(carbs_g) carbs,sum(fat_g) fat
    from public.meal_logs where user_id=p_user_id and calories>0
      and meal_type is distinct from 'water' and created_at>=lo and created_at<hi and created_at<=now()
      and meal_date=(created_at at time zone zone_name)::date
    group by meal_date
  ), events(k,label,t,pts,cap) as (
    select 'workouts','Workouts',created_at,4,4 from public.workouts
      where user_id=p_user_id and workout_type='history'
        and workout_date=(created_at at time zone zone_name)::date
    union all select 'meals','Meals',t,n,3 from meals
    union all select 'nutrition','Nutrition target',m.t,2,2 from meals m
      join public.daily_nutrition d on d.user_id=p_user_id and d.nutrition_date=m.d
      where least(calorie_goal,protein_goal_g,carbs_goal_g,fat_goal_g)>0
        and m.kcal between calorie_goal*.8 and calorie_goal*1.2
        and m.protein between protein_goal_g*.8 and protein_goal_g*1.2
        and m.carbs between carbs_goal_g*.8 and carbs_goal_g*1.2
        and m.fat between fat_goal_g*.8 and fat_goal_g*1.2
    union all select 'weigh_ins','Weigh-ins',created_at,1,1 from public.daily_weigh_ins
      where user_id=p_user_id and weigh_in_date=(created_at at time zone zone_name)::date
    union all select 'diary','Fitness diary',created_at,1,1 from public.daily_checkins
      where user_id=p_user_id and additional_data->>'type'='fitness_diary'
        and checkin_date=(created_at at time zone zone_name)::date
    union all select 'mood','Three mood check-ins',max(created_at),1,1 from public.mood_logs
      where user_id=p_user_id and context in ('morning','afternoon','evening')
        and created_at>=lo and created_at<hi and created_at<=now()
        and log_date=(created_at at time zone zone_name)::date
      group by log_date having count(distinct context)=3
    union all select 'learning','Courses and quizzes',completed_at,2,2
      from public.lesson_completions where user_id=p_user_id and xp_earned>0
    union all select 'learning','Courses and quizzes',submitted_at,2,2
      from public.balance_master_submissions where user_id=p_user_id
    union all select 'learning','Courses and quizzes',first_perfect_completed_at,2,2
      from public.foundations_verified_lesson_completions where user_id=p_user_id
    union all select 'learning','Courses and quizzes',level_up_completed_at,2,2
      from public.private_learning_progress where user_id=p_user_id and completed and score=100
    union all select 'learning','Courses and quizzes',achieved_at,2,2
      from public.learning_milestones where user_id=p_user_id and milestone_type='daily_quiz'
        and milestone_id=(achieved_at at time zone zone_name)::date::text
    union all select 'wearables','10,000 steps',
      least(level_up_reached_at,((date+1)::timestamp at time zone zone_name) - interval '1 microsecond'),2,2
      from public.fitbit_daily_activity where user_id=p_user_id and steps>=10000
        and level_up_reached_at>=lo and level_up_reached_at<hi and level_up_reached_at<=now()
    union all select 'wearables','10,000 steps',
      least(level_up_reached_at,((date+1)::timestamp at time zone zone_name) - interval '1 microsecond'),2,2
      from public.oura_daily_activity where user_id=p_user_id and steps>=10000
        and level_up_reached_at>=lo and level_up_reached_at<hi and level_up_reached_at<=now()
    -- The private save is one upsert per user and Monday. No story required.
    union all select 'progress_photos','Weekly check-in photos',created_at,2,2
      from public.weekly_progress_photos where user_id=p_user_id and nullif(trim(photo_url),'') is not null
        and photo_week=date_trunc('week',created_at at time zone zone_name)::date
    -- One best social action per day. A photo replaces a one-point action.
    -- Card shares use award receipts. Images use the original Feed media only.
    union all select 'social','Community',min(created_at),2,2 from public.stories
      where user_id=p_user_id and media_type in ('image','progress_photo')
        and nullif(trim(media_url),'') is not null
      group by split_part(media_url,'?',1)
    union all select 'social','Community',min(created_at),1,2 from public.point_transactions
      where user_id=p_user_id and points_amount>0 and reference_id is not null
        and transaction_type in ('earn_feed_comment','earn_feed_reaction','earn_feed_check_in',
          'earn_workout_feed_share','earn_meal_feed_share','earn_activity_feed_share',
          'earn_milestone_feed_share','earn_friday_weigh_share',
          'earn_meal_instagram_share','earn_workout_instagram_share','earn_activity_instagram_share')
        and not exists (select from public.stories s where s.id=reference_id
          and s.user_id=p_user_id and s.media_type in ('image','progress_photo'))
      group by reference_id
  ), daily as (
    select k,label,case when k='progress_photos' then date_trunc('week',t at time zone zone_name)::date
      else (t at time zone zone_name)::date end d,
      least(max(pts),max(cap)) points,max(t) last_earned_at
    from events where t>=lo and t<hi and t<=now() group by 1,2,3
  ), categories as (
    select k category_key,label,sum(points)::int points,
      case when k='meals' then sum(points) else count(*) end count,max(last_earned_at) last_earned_at
    from daily group by k,label
  )
  select jsonb_build_object('total_points',coalesce(sum(points),0),
    'categories',coalesce(jsonb_agg(to_jsonb(c) order by points desc,label),'[]'),
    'recent',coalesce(jsonb_agg(jsonb_build_object('transaction_type','challenge_'||category_key,
      'points',points,'label',label,'description',label,'created_at',last_earned_at)
      order by last_earned_at desc,label),'[]')) into result from categories c;
  return result;
end $$;

-- The two existing SECURITY DEFINER callers handle refresh and viewer access.
revoke execute on function public.get_xp_challenge_source_breakdown(uuid,uuid) from public, anon, authenticated;

-- Goal rows may follow meals. Course submissions also need refresh. Refresh only version 2 XP entries.
create function public.refresh_level_up_source() returns trigger
language plpgsql security definer set search_path='' as $$
declare uid uuid := coalesce(new.user_id,old.user_id);
begin
  with scores as materialized (
    select cp.challenge_id,(public.get_xp_challenge_source_breakdown(c.id,uid)->>'total_points')::int score
    from public.challenge_participants cp join public.challenges c on cp.challenge_id=c.id
    where cp.user_id=uid and cp.status='accepted' and c.status='active'
      and c.challenge_type='xp' and c.xp_scoring_version=2
  )
  update public.challenge_participants cp set challenge_points=s.score,
    current_points=coalesce(cp.starting_points,0)+s.score from scores s
    where cp.challenge_id=s.challenge_id and cp.user_id=uid and cp.challenge_points is distinct from s.score;
  return null;
end $$;
create trigger refresh_level_up_source after insert or update or delete on public.daily_nutrition
  for each row execute function public.refresh_level_up_source();
create trigger refresh_level_up_source after insert or update or delete on public.balance_master_submissions
  for each row execute function public.refresh_level_up_source();
create trigger refresh_level_up_source after insert or update or delete on public.foundations_verified_lesson_completions
  for each row execute function public.refresh_level_up_source();
create trigger refresh_level_up_source after insert or update or delete on public.private_learning_progress
  for each row execute function public.refresh_level_up_source();
