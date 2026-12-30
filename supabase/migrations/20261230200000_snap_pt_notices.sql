-- Only a committed client change creates a pending push. No client access.
create table public.snap_pt_notices (
 job uuid primary key,
 booking_id uuid not null,
 client_name text,
 previous_at timestamptz not null,
 next_at timestamptz,
 rebooking boolean not null,
 created_at timestamptz not null default now(),
 available_at timestamptz not null default now()
);
alter table public.snap_pt_notices enable row level security;
revoke all on public.snap_pt_notices from public,anon,authenticated,service_role;
grant select,delete on public.snap_pt_notices to service_role;

create function public.snap_pt_claim(p_booking uuid)
returns setof public.snap_pt_notices language sql security definer set search_path='' as $$
 delete from public.snap_pt_notices where created_at < now()-interval '24 hours';
 with ready as (
   select job from public.snap_pt_notices
   where available_at<=now() and (p_booking is null or booking_id=p_booking)
   order by created_at limit 5 for update skip locked
 )
 update public.snap_pt_notices n set available_at=now()+interval '4 minutes'
 from ready where n.job=ready.job returning n.*
$$;
revoke all on function public.snap_pt_claim(uuid) from public,anon,authenticated;
grant execute on function public.snap_pt_claim(uuid) to service_role;

create or replace function public.snap_pt_change(p_user uuid,p_id uuid,p_expected timestamptz,p_credit boolean,p_new timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare b public.balance_bookings; target uuid; meta jsonb; job uuid:=gen_random_uuid();
begin
 perform pg_advisory_xact_lock(1742138315,375011117);
 select * into strict b from public.balance_bookings where id=p_id for update;
 if not exists(select from public.snap_pt_sessions(p_user) s where s.id=p_id and not s.syncing
   and s.starts_at=p_expected and s.credit=p_credit and s.minutes in (45,60,65))
   or (not p_credit and b.starts_at<clock_timestamp()+interval '24 hours')
   or (p_credit and p_new is null)
   or (p_new is not null and (p_new<=clock_timestamp() or (not p_credit and p_new=b.starts_at)
     or date_trunc('week',p_new at time zone 'Australia/Sydney')<>date_trunc('week',b.starts_at at time zone 'Australia/Sydney')))
 then raise exception 'Visit unavailable'; end if;
 target:=b.id;
 meta:=(b.metadata-'snap_credit')||jsonb_build_object('snap_sync',job,'snap_previous',case when not p_credit then b.calendar_event_id end);
 if p_new is null then
   update public.balance_bookings set status='cancelled',metadata=meta||'{"snap_credit":true}'::jsonb where id=b.id;
 else
   if (meta->>'pt_main_start')::timestamptz=b.starts_at then meta:=meta||jsonb_build_object('pt_main_start',p_new); end if;
   if b.metadata ? 'signed_pt' then
     -- Signed seats are immutable. Release and replace in one transaction.
     update public.balance_bookings set status='cancelled',metadata=metadata-'snap_credit' where id=b.id;
     insert into public.balance_bookings(starts_at,ends_at,name,email,phone,goal,timezone,call_type,metadata)
       values(p_new,p_new+(b.ends_at-b.starts_at),b.name,b.email,b.phone,b.goal,b.timezone,b.call_type,meta)
       returning id into target;
   else
     update public.balance_bookings set status='confirmed',starts_at=p_new,ends_at=p_new+(b.ends_at-b.starts_at),
       sms_reminder_sent_at=null,sms_reminder_claimed_at=null,metadata=meta where id=b.id;
   end if;
 end if;
 insert into public.snap_pt_notices(job,booking_id,client_name,previous_at,next_at,rebooking)
 values(job,target,b.name,b.starts_at,p_new,p_credit);
 return target;
end $$;
