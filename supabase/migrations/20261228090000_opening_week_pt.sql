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
  if t<=now() or e>(case when item->>'kind' in ('member_local_first','member_local_pt')
      then greatest(now()+interval '7 days',timestamptz '2027-01-11 00:00:00 Australia/Sydney')
      else now()+interval '7 days' end) or exists(select from public.balance_bookings_busy b where b.starts_at<e and b.ends_at>t) then raise unique_violation;end if;
  insert into public.coaching_slot_holds(agreement_id,starts_at,ends_at,expires_at,kind,seat)
  values(p_id,t,e,p_until,item->>'kind',(item->>'seat')::integer);
 end loop;
 return true;
exception when unique_violation then return false;
end $$;
