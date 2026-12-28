create or replace function public.hold_coaching_slots(p_id uuid,p_times jsonb,p_until timestamptz) returns boolean language plpgsql security definer set search_path='' as $$
declare item jsonb; t timestamptz; e timestamptz;
begin
 perform pg_advisory_xact_lock(1742138315,375011117);
 if jsonb_array_length(p_times)>7 or p_until>now()+interval '40 minutes' or p_until<=now() then return false;end if;
 delete from public.coaching_slot_holds where expires_at<=now();
 if exists(select from public.coaching_slot_holds where agreement_id=p_id) then return false;end if;
 for item in select * from jsonb_array_elements(p_times) loop
  t:=(item->>'start')::timestamptz;
  e:=t+make_interval(mins=>case item->>'kind' when 'member_local_first' then 80 when 'member_zoom_first' then 65 when 'member_zoom_pt' then 45 when 'member_local_pt' then 60 when 'signed_checkin' then 20 when 'learn_call' then 60 end);
  if t<=now() or e>now()+interval '7 days' or exists(select from public.balance_bookings_busy b where b.starts_at<e and b.ends_at>t) then raise unique_violation;end if;
  insert into public.coaching_slot_holds(agreement_id,starts_at,ends_at,expires_at,kind,seat)
  values(p_id,t,e,p_until,item->>'kind',(item->>'seat')::integer);
 end loop;
 return true;
exception when unique_violation then return false;
end $$;

-- Only new signed packages use these sources. Existing appointments aren't rewritten.
create function public.guard_combined_first_pt() returns trigger language plpgsql security definer set search_path='' as $$
declare
 aid text:=new.metadata->>'signed_agreement_id';
 src text:=new.metadata->>'source';
 wk timestamp:=date_trunc('week',new.starts_at at time zone 'Australia/Sydney');
 main boolean:=src in ('member_local_first','member_zoom_first');
begin
 if new.status<>'confirmed' or new.metadata->>'pt_terms' is distinct from 'first65' or not (new.metadata ? 'signed_pt') then return new; end if;
 perform pg_advisory_xact_lock(1742138315,375011117);
 if aid is null or src is null or src not in ('member_local_first','member_zoom_first','member_local_pt','member_zoom_pt')
 or (new.metadata->>'signed_pt'=aid) is distinct from main
 or new.ends_at-new.starts_at<>make_interval(mins=>case src when 'member_local_first' then 80 when 'member_zoom_first' then 65 when 'member_local_pt' then 60 else 45 end)
 then raise exception using errcode='23505',message='invalid_session_length'; end if;
 if (main and exists(select 1 from public.balance_bookings b
   where b.metadata->>'signed_agreement_id'=aid and b.metadata ? 'signed_pt' and b.id<>new.id
   and b.status='confirmed' and b.starts_at<new.ends_at and date_trunc('week',b.starts_at at time zone 'Australia/Sydney')=wk))
 or (not main and not exists(select 1 from public.balance_bookings b
   where b.metadata->>'signed_pt'=aid and b.metadata->>'pt_terms'='first65' and b.status='confirmed'
   and b.ends_at<=new.starts_at and date_trunc('week',b.starts_at at time zone 'Australia/Sydney')=wk))
 then raise exception using errcode='23505',message='first_session_required'; end if;
 return new;
end $$;
revoke all on function public.guard_combined_first_pt() from public,anon,authenticated;
create trigger guard_combined_first_pt before insert or update of starts_at,ends_at,status on public.balance_bookings
for each row when (new.metadata->>'pt_terms'='first65') execute function public.guard_combined_first_pt();
