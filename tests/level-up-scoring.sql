-- Isolated PostgreSQL fixture only. Use empty tables without messaging triggers,
-- auth.uid() returning ...001, and legacy ...099 seeded before migration.
do $test$
declare
  u uuid := '00000000-0000-0000-0000-000000000001';
  c uuid := '00000000-0000-0000-0000-000000000002';
  other_id uuid := '00000000-0000-0000-0000-000000000003';
  d date := date_trunc('week',now() at time zone 'Australia/Brisbane')::date-8;
  t timestamptz := (d+time '23:45') at time zone 'Australia/Brisbane';
  b jsonb;
begin
  assert (select xp_scoring_version=1 from challenges where id='00000000-0000-0000-0000-000000000099');
  insert into users(id,name) values(u,'Test');
  insert into user_points(user_id,current_points) values(u,9999);
  insert into challenges(id,challenge_type,status,start_date,end_date) values(c,'xp','active',d,d+2),(other_id,'workouts','active',d,d+2);
  insert into challenge_participants(user_id,challenge_id,status,accepted_at,starting_points,xp_multiplier)
    values(u,c,'accepted',t,5,2),(u,other_id,'accepted',t,5,1);
  insert into workouts(user_id,workout_type,workout_date,created_at)
    values(u,'history',d,t-interval '1 second'),(u,'history',d+3,t+interval '3 days');
  insert into point_transactions(user_id,transaction_type,points_amount,created_at,reference_id)
    select u,x,200,t,gen_random_uuid() from unnest(array['earn_personal_best','earn_weekly_goals','bonus_streak',
      'bonus_milestone','earn_walkthrough','challenge_win','unknown','earn_meal','earn_progress_photo','earn_story']) x;
  assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=0;
  insert into workouts(user_id,workout_type,workout_date,created_at)
    select u,'history',d,t from generate_series(1,20);
  assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=4;
  insert into weekly_progress_photos(user_id,photo_week,photo_url,created_at)
    values(u,d-6,'private',t),(u,d-6,'second',t),(u,d+1,'next',t+interval '15 minutes');
  assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=8;
  update weekly_progress_photos set photo_url='replacement';
  insert into stories(id,user_id,media_type,media_url,created_at)
    values(c,u,'progress_photo','photo',t),(other_id,u,'image','photo?again',t+interval '1 day');
  insert into point_transactions(user_id,transaction_type,points_amount,created_at,reference_id)
    select u,x,15,t,c from unnest(array['earn_progress_photo_share','earn_feed_check_in','earn_feed_reaction','earn_feed_comment']) x;
  assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=10;
  insert into point_transactions(user_id,transaction_type,points_amount,created_at,reference_id)
    select u,'earn_activity_feed_share',15,t+interval '1 day',gen_random_uuid() from generate_series(1,20);
  assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=11;
  insert into stories(user_id,media_type,media_url,created_at) values(u,'image','new',t+interval '1 day');
  insert into meal_logs(user_id,meal_date,meal_description,calories,protein_g,carbs_g,fat_g,created_at)
    select u,d,i::text,400,20,40,10,t from generate_series(1,4) i;
  insert into daily_nutrition(user_id,nutrition_date,calorie_goal,protein_goal_g,carbs_goal_g,fat_goal_g,day_completed)
    values(u,d,1600,80,160,100,true);
  assert (select challenge_points=15 from challenge_participants where challenge_id=c);
  update daily_nutrition set fat_goal_g=40 where user_id=u;
  assert (select challenge_points=17 from challenge_participants where challenge_id=c);
  insert into balance_master_submissions values(u,t);
  assert (select challenge_points=19 from challenge_participants where challenge_id=c);
  insert into foundations_verified_lesson_completions values(u,t);
  assert (select challenge_points=19 from challenge_participants where challenge_id=c);
  insert into lesson_completions(user_id,completed_at,xp_earned) values(u,t,10),(u,t,20);
  insert into learning_milestones(user_id,achieved_at,milestone_type,milestone_id) values(u,t,'daily_quiz',d::text);
  insert into mood_logs(user_id,log_date,context,created_at) select u,d,x,t from unnest(array['morning','afternoon','evening']) x;
  insert into daily_checkins(user_id,checkin_date,additional_data,created_at) values(u,d,'{"type":"fitness_diary"}',t);
  insert into daily_weigh_ins(user_id,weigh_in_date,created_at) values(u,d,t);
  insert into fitbit_daily_activity(user_id,date,steps,synced_at) values(u,d,11000,t);
  insert into oura_daily_activity(user_id,date,steps,synced_at) values(u,d,10000,t);
  -- Late historical sync after the end is ineligible.
  assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=22;
  update challenges set end_date=current_date+1 where id=c;
  update workouts set workout_type='template' where workout_date=d+3;
  update fitbit_daily_activity set synced_at=now();
  assert (select challenge_points=24 from get_challenge_leaderboard_v2(c,u));
  assert (select challenge_points=1 from challenge_participants where challenge_id=other_id);
  b:=get_challenge_participant_point_breakdown(c,u);
  assert (b->>'activity_points')::int=24 and (b->>'challenge_points')::int=24;
  assert (select sum((x->>'points')::int)=24 from jsonb_array_elements(b->'categories') x);
  assert (select current_points=9999 from user_points where user_id=u);
  update challenge_participants set status='pending' where challenge_id=c;
  assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=0;
end $test$;
