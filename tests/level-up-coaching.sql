-- Run inside the isolated January checkout fixture with a newly joined paid user.
do $test$
declare
  u uuid:=auth.uid(); coach uuid:=(select manager from january_level_up_capacity);
  payload jsonb:='{"days":["tuesday"],"times":{"tuesday":"10:00"},"goal":"Consistency","equipment":"Gym","limits":"None","meals":"Plant based","allergies":"None","confirm":true}';
  b jsonb;
begin
  assert not has_table_privilege('authenticated','public.level_up_coaching_setup','select');
  assert not has_function_privilege('authenticated','public.level_up_notice_delivery(uuid)','execute');
  insert into user_facts(user_id,personal_details) values(u,'{"training_days":"tuesday","workout_calendar_times":{"tuesday":"10:00"}}');
  insert into user_food_preferences(user_id,allergies) values(u,array['demo']);
  assert not (my_level_up_coaching(u)?'prefill');
  b:=my_level_up_coaching(u,details=>true);
  assert b->'prefill'->>'days'='tuesday' and b#>>'{prefill,allergies,0}'='demo';
  begin perform my_level_up_coaching(coach); raise exception 'leak' using errcode='P7766';
    exception when raise_exception then null; end;
  begin perform level_up_coach_queue(); raise exception 'leak' using errcode='P7766';
    exception when raise_exception then null; end;
  begin perform my_level_up_coaching(u,payload-'allergies'); raise exception 'invalid' using errcode='P7766';
    exception when raise_exception then null; end;
  begin perform my_level_up_coaching(u,payload||'{"times":{"tuesday":"24:00"}}'); raise exception 'invalid' using errcode='P7766';
    exception when raise_exception then null; end;
  b:=my_level_up_coaching(u,payload);
  assert b->>'version'='1';
  assert my_level_up_coaching(u,payload)=b;
  assert (select count(*)=2 from coach_alerts where client_id=u);
  perform set_config('app.uid',coach::text,false);
  assert exists(select from jsonb_array_elements(level_up_coach_queue()) r where r->'answers'=payload);
  perform level_up_coach_queue(u,1,'workout',true);
  perform level_up_coach_queue(u,1,'meals',true);
  perform set_config('app.uid',u::text,false);
  assert not (my_level_up_coaching(u)?'answers');
  assert my_level_up_coaching(u,details=>true)->>'workout'='true' and my_level_up_coaching(u,details=>true)->>'nutrition'='true';
  b:=my_level_up_coaching(u,payload||'{"goal":"Improve"}',1);
  assert b->>'version'='2' and b->>'workout'='false' and b->>'nutrition'='false';
  assert (select count(*)=2 from coach_alerts where client_id=u);
  b:=level_up_notice_delivery();
  assert jsonb_array_length(b)=2 and level_up_notice_delivery()='[]'::jsonb;
  perform level_up_notice_delivery((b->0->>'alert')::uuid);
  assert (select count(*)=1 from level_up_coach_notices where delivered_at is not null);
end $test$;
