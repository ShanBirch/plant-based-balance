-- Existing credits keep the original booking window. New terms are fixed at signup.
create or replace function public.tweed_weekly_book(p_member uuid, p_slots jsonb)
returns table(booking_id uuid, starts_at timestamptz, funded boolean)
language plpgsql set search_path = pg_catalog, public as $$
declare
    v_new_terms boolean;
    v_member public.tweed_weekly_members%rowtype;
    v_slot record;
    v_booking uuid;
    v_week integer;
    v_credit_week integer;
    v_seat integer;
    v_funded boolean;
    v_id uuid;
begin
    select * into v_member from public.tweed_weekly_members where id = p_member and status <> 'review' for update;
    if not found or jsonb_array_length(p_slots) not between 1 and 5 then raise exception 'Booking unavailable'; end if;
    select exists (
        select 1 from public.balance_bookings b
        where b.metadata->>'tweed_batch' = p_member::text
          and b.metadata->>'tweed_weekly_signup' = 'true'
          and b.metadata->>'pt_terms' = 'pt45_check20'
    ) into v_new_terms;
    for v_slot in select * from jsonb_to_recordset(p_slots) as s(start_at timestamptz, end_at timestamptz, kind text) order by start_at loop
      if v_slot.kind not in ('full','followup') or v_slot.start_at <= now() or v_slot.start_at > now() + interval '35 days'
        or v_slot.end_at <> v_slot.start_at + (case when v_slot.kind = 'full' and not v_new_terms then interval '75 minutes' else interval '60 minutes' end) then
        raise exception 'Invalid slot';
      end if;
      v_week := ((v_slot.start_at at time zone 'Australia/Sydney')::date - v_member.first_visit_date) / 7;
      if (v_slot.start_at at time zone 'Australia/Sydney')::date < v_member.first_visit_date then raise exception 'Before membership'; end if;
      if (select count(*) from public.tweed_weekly_reservations r join public.balance_bookings b on b.id = r.booking_id
          where r.member_id = p_member and b.status = 'confirmed'
            and (b.starts_at at time zone 'Australia/Sydney')::date >= v_member.first_visit_date + v_week * 7
            and (b.starts_at at time zone 'Australia/Sydney')::date < v_member.first_visit_date + (v_week + 1) * 7) >= 5 then
          raise exception using errcode='P0002',message='Five sessions already booked this week';
      end if;

      select c.week_no, c.seat into v_credit_week, v_seat from public.tweed_weekly_credits c
        where c.member_id = p_member and c.week_no <= v_week and not c.revoked
          and (c.seat = 1) = (v_slot.kind = 'full')
          and not exists (select 1 from public.tweed_weekly_reservations r where (r.member_id,r.week_no,r.seat) = (c.member_id,c.week_no,c.seat))
        order by c.week_no,c.seat limit 1;
      v_funded := found;
      if not v_funded then
        if v_member.status <> 'active' or v_week < 1 or v_member.first_visit_date + v_week * 7 <= (now() at time zone 'Australia/Sydney')::date
          or (v_member.cancel_after is not null and (v_member.first_visit_date + v_week * 7)::timestamp at time zone 'Australia/Sydney' >= v_member.cancel_after)
          or exists (select 1 from public.tweed_weekly_credits c where c.member_id = p_member and c.week_no = v_week) then
          raise exception using errcode='P0002',message='No matching session credit';
        end if;
        v_credit_week := v_week;
        select n into v_seat from generate_series(1,v_member.sessions_per_week) n where (n = 1) = (v_slot.kind = 'full')
          and not exists (select 1 from public.tweed_weekly_reservations r where (r.member_id,r.week_no,r.seat) = (p_member,v_week,n))
          order by n limit 1;
        if not found then raise exception using errcode='P0002',message='No matching session credit'; end if;
      end if;
      v_id := gen_random_uuid();
      insert into public.balance_bookings(id,starts_at,ends_at,status,name,email,timezone,call_type,metadata)
        values (v_id,v_slot.start_at,v_slot.end_at,'confirmed',v_member.name,v_member.email,'Australia/Sydney','phone',
          jsonb_build_object('source','tweed_south_pt','tweed_batch',v_id,'tweed_offer',v_slot.kind,
            'pt_terms',case when v_new_terms then 'pt45_check20' else 'legacy' end,'tweed_count',1,
            'tweed_state',case when v_funded then 'paid' else 'weekly_held' end,'tweed_paid_at',case when v_funded then now() else null end));
      insert into public.tweed_weekly_reservations(member_id,week_no,seat,booking_id) values(p_member,v_credit_week,v_seat,v_id);
      booking_id := v_id;
      starts_at := v_slot.start_at;
      funded := v_funded;
      return next;
    end loop;
end;
$$;
