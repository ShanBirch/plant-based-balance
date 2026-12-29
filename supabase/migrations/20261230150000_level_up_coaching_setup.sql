-- One private coaching intake per January member. No subscription, plan or XP writes.
create table public.level_up_coaching_setup (
  member uuid primary key references auth.users(id) on delete cascade,
  answers jsonb not null, revision integer not null default 1,
  submitted_at timestamptz not null default now(), workout_ready boolean not null default false,
  meals_ready boolean not null default false, reviewed_at timestamptz
);
create table public.level_up_coach_notices (
  member uuid references auth.users(id) on delete cascade,
  stage text check(stage in ('signup','setup','payment_review','refund')),
  alert_id uuid, claimed_at timestamptz, delivered_at timestamptz,
  primary key(member,stage)
);
alter table public.level_up_coaching_setup enable row level security;
alter table public.level_up_coach_notices enable row level security;
revoke all on public.level_up_coaching_setup,public.level_up_coach_notices from public,anon,authenticated;

create function public.level_up_coach_notice(who uuid, kind text)
returns void language plpgsql security definer set search_path='' as $$
declare
  coach uuid;
  aid uuid;
  label text;
  receipt text:='january2027:'||kind||':'||who::text;
begin
  select manager into strict coach from public.january_level_up_capacity;
  if who=coach then return; end if;
  insert into public.level_up_coach_notices(member,stage) values(who,kind) on conflict do nothing;
  if not found then return; end if;
  label:=case kind when 'signup' then 'New challenge signup'
    when 'setup' then 'Coaching details ready for review'
    when 'refund' then 'Entry revoked · check coaching'
    else 'Direct payment check requested' end;
  insert into public.coach_alerts(coach_id,client_id,client_name,alert_type,priority,title,description,
    status,idempotency_key,data)
    values(coach,(select id from public.users where id=who),(select name from public.users where id=who),'coaching_idea','high',
      'Level Up Challenge · '||label,'Open the coaching queue on Home to review this entry.',
      'pending',receipt,jsonb_build_object('source','january_level_up_2027','stage',kind,
        'action_required',true,'needs_you_reason','level_up_coaching','manual_review',true))
    on conflict (idempotency_key) where idempotency_key is not null do nothing returning id into aid;
  update public.level_up_coach_notices set alert_id=aid where member=who and stage=kind;
end $$;
revoke all on function public.level_up_coach_notice(uuid,text) from public,anon,authenticated;

create function public.record_level_up_coaching_event()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='challenge_participants' then
    if new.challenge_id='02b4c10f-9974-4d42-bdfd-831dbc6af733' and new.status='accepted'
        and (tg_op='INSERT' or old.status is distinct from 'accepted') then
      perform public.level_up_coach_notice(new.user_id,'signup');
    end if;
  elsif tg_op='INSERT' or old.state is distinct from new.state then
    if new.state='paid' then perform public.level_up_coach_notice(new.member,'signup');
    elsif new.state='review' then perform public.level_up_coach_notice(new.member,'payment_review');
    elsif new.state='revoked' and old.state='paid' then perform public.level_up_coach_notice(new.member,'refund');
    end if;
  end if;
  return new;
end $$;
revoke all on function public.record_level_up_coaching_event() from public,anon,authenticated;
create trigger level_up_join_notice after insert or update of status on public.challenge_participants
 for each row when (new.challenge_id='02b4c10f-9974-4d42-bdfd-831dbc6af733' and new.status='accepted')
 execute function public.record_level_up_coaching_event();
create trigger level_up_payment_notice after insert or update of state on public.level_up_entry
 for each row execute function public.record_level_up_coaching_event();

-- The existing recovery worker dispatches only new receipts. Never replay an uncertain push.
create function public.level_up_notice_delivery(delivered uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare res jsonb;
begin
  if delivered is not null then
    update public.level_up_coach_notices set delivered_at=now()
      where alert_id=delivered and claimed_at is not null and delivered_at is null;
    return '{}'::jsonb;
  end if;
  with claims as (
    select n.alert_id from public.level_up_coach_notices n
      join public.coach_alerts a on a.id=n.alert_id and a.status='pending'
      join public.january_level_up_capacity c on c.manager=a.coach_id
      where n.claimed_at is null and (n.stage='refund' or exists(
        select from public.level_up_entry e where e.member=n.member and
          (case when n.stage='payment_review' then e.state='review' else e.state in ('paid','client','direct','legacy') end)))
      order by a.created_at limit 50 for update of n skip locked
  ), sent as (
    update public.level_up_coach_notices n set claimed_at=now() from claims
      where n.alert_id=claims.alert_id returning n.alert_id,n.stage
  )
  select coalesce(jsonb_agg(jsonb_build_object('alert',s.alert_id,'stage',s.stage,'coach',c.manager)),'[]')
    into res from sent s cross join public.january_level_up_capacity c;
  return res;
end $$;
revoke all on function public.level_up_notice_delivery(uuid) from public,anon,authenticated;
grant execute on function public.level_up_notice_delivery(uuid) to service_role;

create function public.my_level_up_coaching(expected uuid, changes jsonb default null, version integer default 0, details boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  event constant uuid:='02b4c10f-9974-4d42-bdfd-831dbc6af733';
  enrolled boolean;
  covered boolean;
  manager_access boolean;
  setup public.level_up_coaching_setup%rowtype;
  facts jsonb;
  food jsonb;
  quiz jsonb;
  result jsonb;
  key text;
begin
  if who is null or who is distinct from expected then raise exception 'Account changed'; end if;
  select manager=who into manager_access from public.january_level_up_capacity where event_id=event;
  if now()>=timestamptz '2027-02-08 00:00+10' or not exists(
    select from public.challenges where id=event and status in ('pending','active')) then
    if changes is not null then raise exception 'Closed'; end if;
    return jsonb_build_object('manager',manager_access);
  end if;
  select exists(select from public.challenge_participants where user_id=who and challenge_id=event
      and status='accepted' for share) into enrolled;
  select exists(select from public.level_up_entry where member=who and
      (state in ('paid','direct') or (state='client' and valid_until>now()))) into covered;
  result:=jsonb_build_object('manager',manager_access,'joined',enrolled,'covered',covered or enrolled);
  if not enrolled then
    if changes is not null then raise exception 'Join first'; end if;
    return result;
  end if;
  if changes is null and not coalesce(details,false) then
    return result||jsonb_build_object('version',coalesce((select revision from public.level_up_coaching_setup where member=who),0));
  end if;
  if changes is not null then
    if jsonb_typeof(changes)<>'object' or pg_column_size(changes)>18000 or
       changes-'days'-'times'-'goal'-'equipment'-'limits'-'meals'-'allergies'-'confirm'<>'{}'::jsonb
       or changes->'confirm' is distinct from 'true'::jsonb then raise exception 'Confirmation required'; end if;
    foreach key in array array['goal','equipment','limits','meals','allergies'] loop
      if jsonb_typeof(changes->key) is distinct from 'string' or
        (changes->>key)!~'[^[:space:]]' or length(changes->>key)>600 then raise exception 'Incomplete coaching answers'; end if;
    end loop;
    if jsonb_typeof(changes->'days') is distinct from 'array' or jsonb_typeof(changes->'times') is distinct from 'object'
      or jsonb_array_length(changes->'days') not between 1 and 7
      or jsonb_array_length(changes->'days')<>(select count(distinct d) from jsonb_array_elements_text(changes->'days') d)
      or jsonb_array_length(changes->'days')<>(select count(*) from jsonb_object_keys(changes->'times'))
      then raise exception 'Choose training days'; end if;
    for key in select jsonb_array_elements_text(changes->'days') loop
      if key not in ('monday','tuesday','wednesday','thursday','friday','saturday','sunday')
        or coalesce(changes->'times'->>key,'') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        then raise exception 'Check training times'; end if;
    end loop;
    if version=0 then
      insert into public.level_up_coaching_setup(member,answers) values(who,changes)
        on conflict do nothing;
    else
      update public.level_up_coaching_setup set answers=changes,submitted_at=now(),revision=revision+1,
        workout_ready=false,meals_ready=false,reviewed_at=null
        where member=who and revision=version and answers<>changes;
    end if;
    select * into strict setup from public.level_up_coaching_setup where member=who;
    if setup.answers<>changes then raise exception 'Reload before updating'; end if;
    perform public.level_up_coach_notice(who,'setup');
  else
    select * into setup from public.level_up_coaching_setup where member=who;
  end if;
  if setup.member is not null then
    return result||jsonb_build_object('version',setup.revision,'answers',setup.answers,
      'workout',setup.workout_ready,'nutrition',setup.meals_ready);
  end if;
  -- Read the same account-bound answers as the regular wizard. Never trust device leftovers.
  select personal_details into facts from public.user_facts where user_id=who order by updated_at desc nulls last limit 1;
  select jsonb_build_object('diet',f.diet_type,'requirements',f.dietary_requirements,
    'allergies',f.allergies,'dislikes',f.dislikes,'favorites',f.favorites) into food
    from public.user_food_preferences f where user_id=who order by updated_at desc nulls last limit 1;
  select jsonb_build_object('equipment',q.equipment_access,'diet',q.dietary_preference,'goal',q.goal_body_type)
    into quiz from public.quiz_results q where user_id=who order by created_at desc nulls last limit 1;
  return result||jsonb_build_object('version',0,'prefill',jsonb_build_object(
    'days',facts->'training_days','times',facts->'workout_calendar_times',
    'goal',coalesce(facts->'long_term_goal',facts->'goal_intent_labels',facts->'goalBodyType',quiz->'goal'),
    'equipment',coalesce(facts->'equipment_access',quiz->'equipment'),
    'limits',(select injuries_or_limitations from public.health_screening_records
      where user_id=who order by created_at desc nulls last limit 1),
    'diet',coalesce(food->'diet',facts->'dietary_preference',quiz->'diet'),
    'requirements',coalesce(food->'requirements',facts->'dietary_requirements'),
    'allergies',food->'allergies','dislikes',food->'dislikes','favorites',food->'favorites'));
end $$;
revoke all on function public.my_level_up_coaching(uuid,jsonb,integer,boolean) from public,anon;
grant execute on function public.my_level_up_coaching(uuid,jsonb,integer,boolean) to authenticated;
-- Manager-only, private queue. Ready flags track manual work, never publish a plan.
create function public.level_up_coach_queue(target uuid default null, version integer default null,
  task text default null, done boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  event constant uuid:='02b4c10f-9974-4d42-bdfd-831dbc6af733';
  res jsonb;
begin
  if not exists(select from public.january_level_up_capacity where event_id=event and manager=auth.uid())
    then raise exception 'Private queue'; end if;
  if target is not null then
    if task is null or task not in ('workout','meals') or done is null then raise exception 'Unknown task'; end if;
    perform 1 from public.challenge_participants where challenge_id=event and user_id=target and status='accepted' for share;
    if not found then raise exception 'No longer enrolled'; end if;
    update public.level_up_coaching_setup set
      workout_ready=case when task='workout' then done else workout_ready end,
      meals_ready=case when task='meals' then done else meals_ready end,reviewed_at=now()
      where member=target and revision=version;
    if not found then raise exception 'Review the updated answers'; end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'member',e.member,'name',u.name,'email',a.email,'entry',e.state,
    'joined',p.user_id is not null,'reserved',e.held,'answers',case when p.user_id is not null then s.answers end,
    'version',s.revision,'submitted',s.submitted_at,'workout',s.workout_ready,'meals',s.meals_ready,
    'status',case when p.user_id is null then case e.state when 'review' then 'Payment review'
        when 'paid' then 'Paid · waiting to join' when 'direct' then 'Direct payment · waiting to join'
        else 'Left challenge' end
      when s.member is null then 'Needs coaching setup'
      when s.workout_ready and s.meals_ready then 'Plans prepared'
      when s.workout_ready then 'Meal plan needed' when s.meals_ready then 'Workout needed'
      else 'Both plans needed' end)
    order by (s.member is not null and p.user_id is not null and not (s.workout_ready and s.meals_ready)) desc,e.created_at),'[]')
  into res from public.level_up_entry e
    join auth.users a on a.id=e.member left join public.users u on u.id=e.member
    left join public.challenge_participants p on p.user_id=e.member and p.challenge_id=event and p.status='accepted'
    left join public.level_up_coaching_setup s on s.member=e.member
    where e.state in ('paid','legacy','direct','review') or (e.state='client' and p.user_id is not null);
  return res;
end $$;
revoke all on function public.level_up_coach_queue(uuid,integer,text,boolean) from public,anon;
grant execute on function public.level_up_coach_queue(uuid,integer,text,boolean) to authenticated;
