-- The launch insert is a separate production operation. Only this free event
-- has scheduled entry. No invitations, automatic cohort enrolment or checkout.
create function public.january_level_up(p_join boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  member uuid := auth.uid();
  event public.challenges%rowtype;
  today date := (now() at time zone 'Australia/Brisbane')::date;
  joined_at timestamptz;
begin
  if member is null then raise exception 'Sign in to join'; end if;
  select * into event from public.challenges
  where id='02b4c10f-9974-4d42-bdfd-831dbc6af733' and challenge_type='xp'
    and xp_scoring_version=2 and entry_fee=0 and status in ('pending','active')
    and start_date=date '2027-01-18' and end_date=date '2027-02-14'
    and today<=end_date for share;
  if not found then return jsonb_build_object('open',false); end if;
  if p_join then
    insert into public.challenge_participants(challenge_id,user_id,status,accepted_at,
      starting_points,current_points,challenge_points,xp_multiplier)
    values(event.id,member,'accepted',now(),0,0,0,1)
    on conflict(challenge_id,user_id) do update set status='accepted',accepted_at=now(),
      left_at=null,starting_points=0,current_points=0,challenge_points=0,xp_multiplier=1
      where challenge_participants.status<>'accepted';
  end if;
  select accepted_at into joined_at from public.challenge_participants
    where user_id=member and challenge_id=event.id and status='accepted';
  return jsonb_build_object('open',true,'id',event.id,'joined',joined_at is not null,
    'started',today>=event.start_date and event.status='active');
end $$;
revoke all on function public.january_level_up(boolean) from public,anon;
grant execute on function public.january_level_up(boolean) to authenticated;

create function public.leave_january_level_up()
returns void language sql security definer set search_path='' as $body$
  update public.challenge_participants set status='left',left_at=now()
    where user_id=auth.uid() and challenge_id='02b4c10f-9974-4d42-bdfd-831dbc6af733'
      and status='accepted' and now()<timestamptz '2027-02-15 00:00+10';
$body$;
revoke all on function public.leave_january_level_up() from public,anon;
grant execute on function public.leave_january_level_up() to authenticated;

-- Do not let the old two-friends auto-start rule activate this event early.
create function public.guard_january_level_up() returns trigger language plpgsql set search_path='' as $$
begin
  if new.status='cancelled' and auth.uid() is not null and auth.uid()<>old.creator_id then
    return null;
  end if;
  if new.status='active' and now()<timestamptz '2027-01-18 00:00+10' then
    new.status:='pending';
  end if;
  if new.status='completed' and now()<timestamptz '2027-02-15 00:00+10' then
    raise exception 'Level Up is still open';
  end if;
  return new;
end $$;
create trigger guard_january_level_up before update on public.challenges
  for each row when (old.id='02b4c10f-9974-4d42-bdfd-831dbc6af733')
  execute function public.guard_january_level_up();

-- Existing member update policies allow editing their participation. Keep
-- competitive scores and join times server-owned, including direct API writes.
create function public.guard_level_up_participation() returns trigger language plpgsql set search_path='' as $$
begin
  if current_user in ('anon','authenticated') and exists(
    select from public.challenges where id in (new.challenge_id,old.challenge_id)
    and challenge_type='xp' and xp_scoring_version=2
  ) then
    if tg_op='INSERT' then
      if new.status='accepted' and new.user_id is distinct from auth.uid() then raise exception 'Self join only'; end if;
      new.accepted_at:=case when new.status='accepted' then now() end;
      new.challenge_points:=0;
      new.current_points:=coalesce(new.starting_points,0);
    elsif (new.user_id,new.challenge_id,new.accepted_at,new.challenge_points,new.current_points,new.starting_points)
       is distinct from (old.user_id,old.challenge_id,old.accepted_at,old.challenge_points,old.current_points,old.starting_points)
       or (new.status='accepted' and old.status<>'accepted') then
      raise exception 'Use the challenge join action';
    end if;
  end if;
  return new;
end $$;
create trigger guard_level_up_participation before insert or update on public.challenge_participants
  for each row execute function public.guard_level_up_participation();

-- Brisbane midnight is 14:00 UTC on the previous date. The job removes itself
-- after final scoring. No legacy win awards, boosts, notifications or purchases.
select cron.schedule('balance-level-up-jan-2027','0 14 * 1,2 *',$job$
do $roll$
declare
  event_id uuid := '02b4c10f-9974-4d42-bdfd-831dbc6af733';
  today date := (now() at time zone 'Australia/Brisbane')::date;
begin
  if today between date '2027-01-18' and date '2027-02-14' then
    update public.challenges set status='active',updated_at=now()
      where id=event_id and status='pending';
  elsif today>=date '2027-02-15' then
    if exists(select from public.challenges where id=event_id and status='active' for update) then
      with scores as materialized (
        select user_id,(public.get_xp_challenge_source_breakdown(event_id,user_id)->>'total_points')::int points
        from public.challenge_participants where challenge_id=event_id and status='accepted'
      )
      update public.challenge_participants p set challenge_points=s.points,
        current_points=coalesce(p.starting_points,0)+s.points
        from scores s where p.challenge_id=event_id and p.user_id=s.user_id;
      update public.challenges set status='completed',completed_at=now(),updated_at=now(),
        winner_points=(select max(challenge_points) from public.challenge_participants
          where challenge_id=event_id and status='accepted')
        where id=event_id;
    end if;
    perform cron.unschedule('balance-level-up-jan-2027');
  end if;
end $roll$;
$job$);
