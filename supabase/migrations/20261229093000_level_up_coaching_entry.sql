-- The legacy entry_fee is a game-currency field. Only this event uses the AUD ledger.
lock table public.challenge_participants in share row exclusive mode;
create table public.level_up_entry (
 id uuid primary key default gen_random_uuid(),
 member uuid not null,
 state text not null check(state in ('legacy','client','direct','holding','paid','revoked','expired','review','standard')),
 created_at timestamptz not null default now(),
 valid_until timestamptz,
 session_id text unique,
 intent_id text unique,
 held boolean not null default false,
 evidence text,
 check(not held or state in ('holding','paid'))
);
create unique index level_up_one_current on public.level_up_entry(member)
 where state not in ('expired','revoked');
alter table public.level_up_entry enable row level security;
revoke all on public.level_up_entry from public,anon,authenticated;
grant select on public.level_up_entry to service_role;
insert into public.level_up_entry(member,state)
 select user_id,'legacy' from public.challenge_participants
 where challenge_id='02b4c10f-9974-4d42-bdfd-831dbc6af733' and status='accepted';

alter table public.january_level_up_capacity add column reserved integer not null default 0,
 add column manager uuid, add constraint level_up_available check(reserved>=0 and reserved+taken<=50);
update public.january_level_up_capacity set manager=(select creator_id from public.challenges where id=event_id);

-- Serialize reservations, actual joins, refunds and leaves on the same counter.
-- AFTER runs only on actual changes (including upserts and alternate entry paths).
create or replace function public.count_january_level_up_places() returns trigger
 language plpgsql security definer set search_path='' as $$
declare
 target constant uuid:='02b4c10f-9974-4d42-bdfd-831dbc6af733';
 was boolean:=tg_op<>'INSERT' and old.challenge_id=target and old.status='accepted';
 active boolean:=tg_op<>'DELETE' and new.challenge_id=target and new.status='accepted';
 e public.level_up_entry%rowtype;
begin
 was:=coalesce(was,false);
 active:=coalesce(active,false);
 if not was and not active then return null; end if;
 if was and active and old.user_id=new.user_id then return null; end if;
 perform from public.january_level_up_capacity where event_id=target for update;
 if was then
   -- A paid member can rejoin without another charge. Their paid seat stays reserved.
   update public.level_up_entry set held=true where member=old.user_id and state='paid';
   update public.january_level_up_capacity set taken=taken-1,reserved=reserved+found::int where event_id=target;
 end if;
 if active then
   select * into e from public.level_up_entry where member=new.user_id and
     (state in ('legacy','paid','direct') or (state='client' and valid_until>now()));
   if not found or now()>=timestamptz '2027-02-08 00:00+10' then
     raise exception 'Entry verification required' using errcode='P5060';
   end if;
   update public.january_level_up_capacity set taken=taken+1,reserved=reserved-e.held::int
     where event_id=target and (e.held or taken+reserved<50);
   if not found then raise exception 'Level Up is full' using errcode='P5050'; end if;
   update public.level_up_entry set held=false where id=e.id;
 end if;
 return null;
end $$;

-- Private service boundary. Never grant the browser authority to grant access,
-- set a Stripe identifier, set a price, replace a reservation or claim a refund.
create function public.level_up_manage(op text,who uuid,attempt uuid default null,
 sid text default null,pi text default null,proof text default null,actor uuid default null)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare
 cap public.january_level_up_capacity%rowtype;
 e public.level_up_entry%rowtype;
 joined boolean;
begin
 select * into strict cap from public.january_level_up_capacity
 where event_id='02b4c10f-9974-4d42-bdfd-831dbc6af733' for update;
 if op='queue' and who=cap.manager then
   return jsonb_build_object('requests',(select jsonb_agg(u.email) from public.level_up_entry r
      join auth.users u on u.id=r.member where r.state='review'));
 end if;
 if op='admin' then return jsonb_build_object('manager',who=cap.manager); end if;
 if op in ('direct','standard','lookup') then
   if actor is null or actor is distinct from cap.manager then raise exception 'Manager only'; end if;
   select id into strict who from auth.users where lower(email)=lower(trim(proof)) and email_confirmed_at is not null;
   if op='lookup' then return jsonb_build_object('member',who); end if;
 end if;
 select * into e from public.level_up_entry where member=who and state not in ('revoked','expired');
 select exists(select from public.challenge_participants where challenge_id=cap.event_id
    and user_id=who and status='accepted') into joined;
 if op in ('bind','paid','revoke','expire') then
   if attempt is null or e.id is distinct from attempt then
     if exists(select from public.level_up_entry where id=attempt and member=who and state in ('expired','revoked')) then
       return '{"state":"closed"}';
     end if;
     raise exception 'Unmatched attempt';
   end if;
   if e.state not in ('holding','paid') or (e.session_id is not null and e.session_id is distinct from sid)
     or (e.intent_id is not null and pi is not null and e.intent_id<>pi) then raise exception 'Mismatched payment'; end if;
   if op='paid' and (pi is null or sid is null) then raise exception 'Incomplete payment';end if;
   if op='expire' and e.state='paid' then raise exception 'Already paid';end if;
   if op in ('expire','revoke') then
     update public.level_up_entry set state=case when op='expire' then 'expired' else 'revoked' end,
       held=false,session_id=sid,intent_id=coalesce(pi,intent_id) where id=e.id;
     if e.held then update public.january_level_up_capacity set reserved=reserved-1 where event_id=cap.event_id;end if;
     if joined then update public.challenge_participants set status='left',left_at=now()
       where challenge_id=cap.event_id and user_id=who and status='accepted';end if;
     return '{"state":"closed"}';
   end if;
   update public.level_up_entry set session_id=sid,intent_id=coalesce(pi,intent_id),
    state=case when op='paid' then 'paid' else state end where id=e.id returning * into e;
 elsif op in ('direct','standard','client','review','reserve') then
   if now()>=timestamptz '2027-02-08 00:00+10' or not exists(select from public.challenges
     where id=cap.event_id and status in ('pending','active')) then return '{"state":"closed"}';end if;
   if not joined and (e.id is null or e.state in ('standard','review') or
        (e.state='client' and e.valid_until<=now()) or (op='standard' and e.state='direct')) then
     if op='reserve' and e.state='review' then return '{"state":"review"}';end if;
     if op='reserve' and (cap.taken+cap.reserved>=50 or now()>=timestamptz '2027-02-07 23:20+10') then
       return '{"state":"unavailable"}';
     end if;
     update public.level_up_entry set state='expired' where id=e.id;
     insert into public.level_up_entry(member,state,valid_until,evidence,held)
      values(who,case when op='reserve' then 'holding' else op end,
        case when op='reserve' then now()+interval '36 minutes' when op='client' then now()+interval '2 minutes' end,
        case when op in ('standard','direct') then actor::text else proof end,op='reserve') returning * into e;
     if op='reserve' then update public.january_level_up_capacity set reserved=reserved+1 where event_id=cap.event_id;end if;
   end if;
 elsif op<>'read' then raise exception 'Unknown action';end if;
 return jsonb_build_object('entry',e,'joined',joined,'full',cap.taken+cap.reserved>=50,
   'closed',now()>=timestamptz '2027-02-08 00:00+10');
end $$;
revoke all on function public.level_up_manage(text,uuid,uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.level_up_manage(text,uuid,uuid,text,text,text,uuid) to service_role;

drop trigger january_level_up_places on public.challenge_participants;
create trigger january_level_up_places after insert or update of challenge_id,status,user_id or delete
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
  needs_check boolean:=false;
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
    exception when sqlstate 'P5060' then needs_check:=true;
    when sqlstate 'P5050' then
      null; -- The rejected change rolled back. Return the current roster state.
    end;
  end if;
  -- One snapshot after the upsert, with no participant details in the response.
  select count(*), coalesce(bool_or(user_id=member),false)
    into registrations,joined from public.challenge_participants
    where challenge_id=event.id and status='accepted';
  return jsonb_build_object('open',true,'id',event.id,'joined',joined,'participants',registrations,
    'capacity',50,'verification_required',needs_check,
    'full',not joined and (select taken+reserved>=50 from public.january_level_up_capacity where event_id=event.id)
      and not exists(select from public.level_up_entry l where l.member=auth.uid() and l.held),
    'started',today>=event.start_date and event.status='active');
end $function$;
