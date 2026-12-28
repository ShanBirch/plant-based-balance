-- Isolated fixture after level-up-scoring.sql. Account auth.uid() = ...001.
do $test$
declare
  u uuid := auth.uid();
  c uuid := '00000000-0000-0000-0000-000000000091';
  d date := (now() at time zone 'Australia/Brisbane')::date;
  monday date := date_trunc('week',d)::date;
  report jsonb;
begin
  insert into challenges(id,challenge_type,status,start_date,end_date)
    values(c,'xp','pending',d+1,d+21);
  assert my_level_up_today(c) @> '{"state":"preview","joined":false}';
  update challenges set status='active',start_date=d-10 where id=c;
  assert my_level_up_today(c)->>'state'='unjoined';
  insert into challenge_participants(user_id,challenge_id,status,accepted_at)
    values(u,c,'accepted',(monday-1)::timestamp at time zone 'Australia/Brisbane');
  insert into weekly_progress_photos(user_id,photo_week,photo_url,created_at)
    values(u,monday-7,'old',(monday-1)::timestamp at time zone 'Australia/Brisbane');
  insert into workouts(user_id,workout_type,workout_date,created_at)
    values(u,'history',d-1,(d-1)::timestamp at time zone 'Australia/Brisbane');
  assert my_level_up_today(c)->'earned'='{}'::jsonb;
  insert into weekly_progress_photos(user_id,photo_week,photo_url,created_at)
    values(u,monday,'private',monday::timestamp at time zone 'Australia/Brisbane');
  insert into meal_logs(user_id,meal_date,meal_description,calories,created_at)
    values(u,d,'one',200,now()),(u,d,'two',400,now());
  insert into mood_logs(user_id,log_date,context,created_at)
    values(u,d,'morning',now()),(u,d,'morning',now()),(u,d,'afternoon',now());
  insert into point_transactions(user_id,transaction_type,points_amount,created_at,reference_id)
    values(u,'earn_feed_comment',2,now(),gen_random_uuid());
  report:=my_level_up_today(c);
  assert report @> '{"state":"active","joined":true,"moods":2}';
  assert report->'earned'='{"meals":2,"progress_photos":2,"social":1}'::jsonb;
  insert into stories(user_id,media_type,media_url,created_at) values(u,'image','new-today',now());
  insert into mood_logs(user_id,log_date,context,created_at) values(u,d,'evening',now());
  assert my_level_up_today(c) @> '{"moods":3,"earned":{"mood":1,"social":2}}';
  update challenges set end_date=d-1 where id=c;
  assert my_level_up_today(c)->>'state'='ended';
end $test$;
