-- Empty isolated fixture only, before launch, auth.uid() = ...001.
do $test$
declare
  c uuid := '02b4c10f-9974-4d42-bdfd-831dbc6af733';
  u uuid := auth.uid();
  receipt jsonb;
begin
  insert into challenges(id,status,entry_fee,start_date,end_date,challenge_type)
    values(c,'pending',0,'2027-01-18','2027-02-07','xp');
  assert january_level_up(false) @> '{"open":true,"joined":false,"participants":0,"started":false}';
  assert not exists(select from challenge_participants where challenge_id=c);
  assert january_level_up(true) @> '{"joined":false,"verification_required":true}';
  perform level_up_manage('client',u);
  receipt:=january_level_up(true);
  assert receipt @> '{"open":true,"joined":true,"participants":1,"started":false}';
  assert january_level_up(true)=receipt and january_level_up(false)=receipt;
  assert (select count(*)=1 from challenge_participants where challenge_id=c);
  perform leave_january_level_up();
  assert january_level_up(false) @> '{"joined":false,"participants":0,"open":true}';
  assert january_level_up(true)=receipt;
  update challenges set status='active' where id=c;
  assert (select status='pending' from challenges where id=c);
  assert (get_xp_challenge_source_breakdown(c,u)->>'total_points')::int=0;
  assert (select challenge_points=0 from get_challenge_leaderboard_v2(c,u));
end $test$;
