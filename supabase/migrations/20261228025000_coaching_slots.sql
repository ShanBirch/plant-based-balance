-- Holds are private, expire without a cleanup job and never send reminders.
create table public.coaching_slot_holds(
 id uuid primary key default gen_random_uuid(), agreement_id uuid not null,
 starts_at timestamptz not null,ends_at timestamptz not null,expires_at timestamptz not null,
 kind text not null,seat int not null,unique(agreement_id,kind,seat)
);
alter table public.coaching_slot_holds enable row level security;
revoke all on public.coaching_slot_holds from public,anon,authenticated,service_role;
grant select,delete on public.coaching_slot_holds to service_role;
create view public.balance_bookings_busy with (security_invoker=true) as
 select starts_at,ends_at,status from public.balance_bookings where status='confirmed'
 union all select starts_at,ends_at,'confirmed' from public.coaching_slot_holds where expires_at>now();
revoke all on public.balance_bookings_busy from public,anon,authenticated;
grant select on public.balance_bookings_busy to service_role;

create function public.guard_coaching_slots() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status<>'confirmed' then return new; end if;
 if tg_op='UPDATE' and old.status=new.status and old.starts_at=new.starts_at and old.ends_at=new.ends_at then return new; end if;
 perform pg_advisory_xact_lock(1742138315,375011117);
 if exists(select 1 from public.coaching_slot_holds h where h.expires_at>now() and h.starts_at<new.ends_at and h.ends_at>new.starts_at and h.id<>new.id)
 or exists(select 1 from public.balance_bookings b where b.status='confirmed' and b.id<>new.id and b.starts_at<new.ends_at and b.ends_at>new.starts_at
 and (new.metadata ? 'signed_pt' or b.metadata ? 'signed_pt' or new.metadata ? 'signed_support' or b.metadata ? 'signed_support')) then
 raise exception using errcode='23505',message='Coaching slot unavailable'; end if;
 return new;
end $$;
create trigger signed_booking_guard before insert or update of starts_at,ends_at,status on public.balance_bookings for each row execute function public.guard_coaching_slots();

create unique index balance_signed_support_week on public.balance_bookings
 ((metadata->>'signed_support'),(date_trunc('week',starts_at at time zone 'Australia/Sydney')))
 where metadata ? 'signed_support' and status='confirmed';

create function public.hold_coaching_slots(p_id uuid,p_times jsonb,p_until timestamptz) returns boolean language plpgsql security definer set search_path='' as $$
declare item jsonb; t timestamptz; e timestamptz;
begin
 perform pg_advisory_xact_lock(1742138315,375011117);
 if jsonb_array_length(p_times)>7 or p_until>now()+interval '40 minutes' or p_until<=now() then return false;end if;
 delete from public.coaching_slot_holds where expires_at<=now();
 if exists(select from public.coaching_slot_holds where agreement_id=p_id) then return false;end if;
 for item in select * from jsonb_array_elements(p_times) loop
  t:=(item->>'start')::timestamptz;
  e:=t+make_interval(mins=>case item->>'kind' when 'member_zoom_pt' then 45 when 'member_local_pt' then 60 when 'signed_checkin' then 20 when 'learn_call' then 60 end);
  if t<=now() or e>now()+interval '7 days' or exists(select from public.balance_bookings_busy b where b.starts_at<e and b.ends_at>t) then raise unique_violation;end if;
  insert into public.coaching_slot_holds(agreement_id,starts_at,ends_at,expires_at,kind,seat)
  values(p_id,t,e,p_until,item->>'kind',(item->>'seat')::integer);
 end loop;
 return true;
exception when unique_violation then return false;
end $$;
revoke all on function public.guard_coaching_slots(),public.hold_coaching_slots(uuid,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.hold_coaching_slots(uuid,jsonb,timestamptz) to service_role;
