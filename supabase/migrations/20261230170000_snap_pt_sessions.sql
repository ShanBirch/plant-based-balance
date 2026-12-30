-- A cancelled visit keeps its own seat until Sunday night in NSW.
-- Existing overlap and signed allowance triggers still arbitrate concurrent bookings.
create or replace function public.snap_pt_sessions(p_user uuid)
returns table(id uuid, starts_at timestamptz, minutes int, credit boolean, syncing boolean, week_end timestamptz)
language sql stable security definer set search_path='' as $$
 select b.id,b.starts_at,(extract(epoch from (b.ends_at-b.starts_at))/60)::int-15,
   b.status='cancelled', b.metadata ? 'snap_sync', w.stop
 from public.balance_bookings b
 join auth.users u on u.id=p_user and u.email_confirmed_at is not null and lower(u.email)=lower(b.email)
 cross join lateral (select (date_trunc('week',b.starts_at at time zone 'Australia/Sydney')+interval '7 days') at time zone 'Australia/Sydney' as stop) w
 where (b.metadata->>'source' in ('member_local_pt','member_local_first') or
   (b.metadata->>'source'='tweed_south_pt' and b.metadata->>'tweed_state'='paid'))
 and ((b.status='confirmed' and b.ends_at>now()-interval '1 day')
   or (b.status='cancelled' and b.metadata->>'snap_credit'='true' and w.stop>now()))
 order by b.starts_at
$$;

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
 return target;
end $$;

create or replace function public.snap_pt_synced(p_id uuid,p_job uuid,p_event text)
returns void language sql security definer set search_path='' as $$
 update public.balance_bookings set metadata=metadata-'snap_sync'-'snap_previous',
 calendar_event_id=coalesce(p_event,calendar_event_id)
 where id=p_id and metadata->>'snap_sync'=p_job::text
$$;
revoke all on function public.snap_pt_sessions(uuid), public.snap_pt_change(uuid,uuid,timestamptz,boolean,timestamptz), public.snap_pt_synced(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.snap_pt_sessions(uuid), public.snap_pt_change(uuid,uuid,timestamptz,boolean,timestamptz), public.snap_pt_synced(uuid,uuid,text) to service_role;
