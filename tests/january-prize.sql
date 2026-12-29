-- Isolated scoring fixture only. Move the finalizer cutoff into the past locally.
do $test$
declare
  c uuid:='02b4c10f-9974-4d42-bdfd-831dbc6af733';
  a uuid:='00000000-0000-0000-0000-000000000001';
  b uuid:=gen_random_uuid();
  z uuid:=gen_random_uuid();
  d date:=date_trunc('week',now() at time zone 'Australia/Brisbane')::date-42;
  t timestamptz:=d::timestamp at time zone 'Australia/Brisbane';
  r record;
begin
  insert into users(id,name) values(b,'B'),(z,'Z');
  insert into challenges(id,creator_id,challenge_type,status,start_date,end_date,xp_scoring_version)
    values(c,a,'xp','active',d,d+20,2);
  insert into challenge_participants(user_id,challenge_id,status,accepted_at,challenge_points)
    values(a,c,'accepted',t+interval '1 hour',900),(b,c,'accepted',t,100),(z,c,'left',t,999);
  insert into workouts(user_id,workout_type,workout_date,created_at)
    values(a,'history',d,t),(a,'history',d,t+interval '1 hour'),(a,'history',d,t+interval '2 hours'),
      (b,'history',d-1,t-interval '1 second'),(b,'history',d+21,t+interval '21 days');
  insert into weekly_progress_photos(user_id,photo_url,photo_week,created_at)
    values(b,'photo',d,t+interval '1 day');
  insert into lesson_completions(user_id,completed_at,xp_earned) values(b,t+interval '23 hours 59 minutes',100);
  insert into point_transactions(user_id,transaction_type,points_amount,created_at,reference_id)
    values(a,'earn_streak',900,t+interval '4 days',gen_random_uuid());
  select * into r from get_challenge_leaderboard_v2(c,a) where user_id=b;
  assert r.rank=1 and r.challenge_points=4 and r.milestone_progress->>'active_days'='2';
  assert (select rank=2 from get_challenge_leaderboard(c) where user_id=a);
  assert (select user_rank=2 and leader_name='B' from get_user_challenges(a) where challenge_id=c);
  assert (select user_rank=2 from get_user_challenges_v2(a) where challenge_id=c);
  assert get_challenge_participant_point_breakdown(c,a)->>'challenge_points'='4';
  assert complete_challenge(c)->>'error'='server_managed';
  assert not has_function_privilege('authenticated','public.finish_january_2027()','execute');
  assert not has_table_privilege('authenticated','public.january_2027_results','select');
  begin
    perform finish_january_2027();
    perform finish_january_2027();
    assert (select winner_id=b and winner_points=4 and winner_rewarded is not true from challenges where id=c);
    assert (select milestone_progress->>'winner'='true' from get_challenge_leaderboard_v2(c,a) where user_id=b);
    raise exception 'reset' using errcode='P7777';
  exception when sqlstate 'P7777' then null; end;
  insert into lesson_completions(user_id,completed_at,xp_earned) values(a,t+interval '20 days 23 hours 59 minutes',2);
  assert (select rank=1 from get_challenge_leaderboard(c) where user_id=a);
  insert into lesson_completions(user_id,completed_at,xp_earned) values(b,t+interval '15 days',2);
  assert (select rank=1 from get_challenge_leaderboard(c) where user_id=b);
  insert into daily_weigh_ins(user_id,weigh_in_date,created_at) values(a,d+2,t+interval '2 days'),(b,d+1,t+interval '1 day');
  assert (select count(*)=2 from get_challenge_leaderboard(c) where rank=1);
  assert (select leader_name is null from get_user_challenges(a) where challenge_id=c);
  perform finish_january_2027();
  assert (select winner_id is null and winner_points=7 from challenges where id=c);
  delete from workouts where user_id=a;
  assert (select count(*)=2 from get_challenge_leaderboard_v2(c,a) where rank=1 and milestone_progress->>'review_required'='true');
  assert get_challenge_participant_point_breakdown(c,a)->>'challenge_points'='7';
  assert (select count(*)=1 from get_challenge_leaderboard('00000000-0000-0000-0000-000000000003'));
end $test$;
