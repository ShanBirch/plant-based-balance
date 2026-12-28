-- Run only in the isolated level-up-scoring fixture, with auth.uid() = u.
do $$
declare
 u uuid := '00000000-0000-0000-0000-000000000001';
 c uuid := gen_random_uuid();
 d date := (now() at time zone 'Australia/Brisbane')::date;
 b jsonb;
begin
 insert into challenges(id,challenge_type,status,start_date,end_date) values(c,'xp','active',d,d+1);
 insert into challenge_participants(user_id,challenge_id,status,accepted_at,starting_points)
 values(u,c,'accepted',now()-interval '1 minute',0);
 update user_points set lifetime_points=15 where user_id=u;
 begin
   perform upsert_native_daily_steps(gen_random_uuid(),d,10000);
   assert false;
 exception when raise_exception then
   assert sqlerrm='Sign in as the step owner';
 end;
 perform upsert_native_daily_steps(u,d-1,12000);
 perform upsert_native_daily_steps(u,d,6000);
 insert into fitbit_daily_activity(user_id,date,steps,synced_at) values(u,d,6000,now());
 assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=0;
 assert (select lifetime_points=15 from user_points where user_id=u);
 delete from fitbit_daily_activity where user_id=u and date=d;
 perform upsert_native_daily_steps(u,d,10000);
 b:=get_xp_challenge_source_breakdown(c,u);
 assert (b->>'total_points')::int=2 and (b#>>'{checklist,wearables}')::int=2;
 assert (my_level_up_today(c)#>>'{earned,wearables}')::int=2;
 assert (select lifetime_points=17 from user_points where user_id=u);
 perform upsert_native_daily_steps(u,d,10001);
 update oura_daily_activity set steps=20 where user_id=u and date=d;
 assert (select steps=10001 from oura_daily_activity where user_id=u and date=d);
 insert into fitbit_daily_activity(user_id,date,steps,synced_at) values(u,d,13000,now());
 assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=2;
 assert (select challenge_points=2 from get_challenge_leaderboard_v2(c,u));
 assert (select lifetime_points=17 and current_points=9999 from user_points where user_id=u);
 delete from oura_daily_activity where user_id=u and date=d;
 delete from fitbit_daily_activity where user_id=u and date=d;
 perform upsert_manual_daily_steps(u,d,11000);
 perform upsert_native_daily_steps(u,d,4000);
 assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=0;
 update oura_daily_activity set steps=11000 where user_id=u and date=d;
 assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=2;
 assert (select lifetime_points=17 from user_points where user_id=u);
end $$;
