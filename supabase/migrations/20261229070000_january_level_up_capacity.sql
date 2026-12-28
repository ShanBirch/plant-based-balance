-- Run as one transaction. Seed while writes are excluded, preserving existing entries.
lock table public.challenge_participants in share row exclusive mode;
create table public.january_level_up_capacity (
  event_id uuid primary key references public.challenges(id) on delete cascade,
  taken integer not null check (taken between 0 and 50)
);
alter table public.january_level_up_capacity enable row level security;
revoke all on public.january_level_up_capacity from public, anon, authenticated;
insert into public.january_level_up_capacity
select '02b4c10f-9974-4d42-bdfd-831dbc6af733', count(*)
from public.challenge_participants
where challenge_id='02b4c10f-9974-4d42-bdfd-831dbc6af733' and status='accepted';

-- AFTER sees only the actual change, including ON CONFLICT updates.
-- Concurrent writes serialize on the same row and PostgreSQL rechecks taken.
create function public.count_january_level_up_places() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  target constant uuid := '02b4c10f-9974-4d42-bdfd-831dbc6af733';
  delta integer := 0;
begin
  if tg_op <> 'INSERT' and old.challenge_id=target and old.status='accepted' then delta := -1; end if;
  if tg_op <> 'DELETE' and new.challenge_id=target and new.status='accepted' then delta := delta+1; end if;
  if delta <> 0 then
    update public.january_level_up_capacity set taken=taken+delta
    where event_id=target and (delta<0 or taken<50);
    if not found and delta>0 then
      raise exception 'Level Up is full' using errcode='P5050';
    end if;
  end if;
  return null;
end $$;
revoke all on function public.count_january_level_up_places() from public, anon, authenticated;
create trigger january_level_up_places after insert or update of challenge_id,status or delete
on public.challenge_participants for each row execute function public.count_january_level_up_places();

CREATE OR REPLACE FUNCTION public.january_level_up(p_join boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  member uuid := auth.uid();
  event public.challenges%rowtype;
  today date := (now() at time zone 'Australia/Brisbane')::date;
  joined boolean;
  registrations integer;
begin
  if member is null then raise exception 'Sign in to join'; end if;
  select * into event from public.challenges
  where id='02b4c10f-9974-4d42-bdfd-831dbc6af733' and challenge_type='xp'
    and xp_scoring_version=2 and entry_fee=0 and status in ('pending','active')
    and start_date=date '2027-01-18' and end_date=date '2027-02-07'
    and today<=end_date for share;
  if not found then return jsonb_build_object('open',false); end if;
  if p_join then
    begin
      insert into public.challenge_participants(challenge_id,user_id,status,accepted_at,
      starting_points,current_points,challenge_points,xp_multiplier)
    values(event.id,member,'accepted',now(),0,0,0,1)
    on conflict(challenge_id,user_id) do update set status='accepted',accepted_at=now(),
      left_at=null,starting_points=0,current_points=0,challenge_points=0,xp_multiplier=1
      where challenge_participants.status<>'accepted';
    exception when sqlstate 'P5050' then
      null; -- The rejected change rolled back. Return the current roster state.
    end;
  end if;
  -- One snapshot after the upsert, with no participant details in the response.
  select count(*), coalesce(bool_or(user_id=member),false)
    into registrations,joined from public.challenge_participants
    where challenge_id=event.id and status='accepted';
  return jsonb_build_object('open',true,'id',event.id,'joined',joined,'participants',registrations,
    'capacity',50,'full',registrations>=50,
    'started',today>=event.start_date and event.status='active');
end $function$;
