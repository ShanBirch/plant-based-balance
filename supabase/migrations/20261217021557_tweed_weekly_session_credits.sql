-- Stripe-backed weekly PT credits and reservations use the same blackout table as one-off PT.
create table public.tweed_weekly_members (
    id uuid primary key,
    stripe_subscription_id text not null unique,
    stripe_customer_id text not null,
    name text not null,
    email text not null,
    first_visit_date date not null,
    sessions_per_week integer not null check (sessions_per_week between 1 and 5),
    status text not null default 'active' check (status in ('active', 'paused', 'ended', 'review')),
    cancel_after timestamptz,
    created_at timestamptz not null default now()
);

-- A paid or pending signup occupies one place per email until the subscription ends.
create unique index tweed_weekly_active_signup on public.balance_bookings (lower(email))
  where status = 'confirmed' and metadata->>'tweed_weekly_signup' = 'true';

create table public.tweed_weekly_credits (
    member_id uuid not null references public.tweed_weekly_members(id),
    week_no integer not null check (week_no between 0 and 5200),
    seat integer not null check (seat between 1 and 5),
    stripe_invoice_id text not null,
    revoked boolean not null default false,
    primary key (member_id, week_no, seat)
);

create table public.tweed_weekly_reservations (
    member_id uuid not null references public.tweed_weekly_members(id),
    week_no integer not null check (week_no between 0 and 5200),
    seat integer not null check (seat between 1 and 5),
    booking_id uuid not null unique references public.balance_bookings(id),
    primary key (member_id, week_no, seat)
);

alter table public.tweed_weekly_members enable row level security;
alter table public.tweed_weekly_credits enable row level security;
alter table public.tweed_weekly_reservations enable row level security;
revoke all on public.tweed_weekly_members, public.tweed_weekly_credits, public.tweed_weekly_reservations from public, anon, authenticated;
grant select, insert, update, delete on public.tweed_weekly_members, public.tweed_weekly_credits, public.tweed_weekly_reservations to service_role;

-- Atomically add the membership and its first paid credits. Existing checkout rows
-- for selected visits consume those credits. The remaining ones stay available.
create function public.tweed_weekly_activate(
    p_member uuid, p_subscription text, p_customer text, p_invoice text, p_sessions integer
) returns boolean
language plpgsql set search_path = pg_catalog, public as $$
declare
    v_first public.balance_bookings%rowtype;
    v_rows uuid[];
begin
    if p_sessions < 1 or p_sessions > 5 then return false; end if;
    select b.* into v_first from public.balance_bookings b
      where b.metadata->>'tweed_batch' = p_member::text and b.status = 'confirmed'
        and b.metadata->>'tweed_state' = 'paid' and b.metadata->>'tweed_frequency' = 'weekly'
      order by b.starts_at limit 1;
    if not found then return false; end if;
    insert into public.tweed_weekly_members(id, stripe_subscription_id, stripe_customer_id, name, email, first_visit_date, sessions_per_week)
      values (p_member, p_subscription, p_customer, v_first.name, v_first.email,
        (v_first.starts_at at time zone 'Australia/Sydney')::date, p_sessions)
      on conflict (id) do nothing;
    perform 1 from public.tweed_weekly_members where id = p_member and stripe_subscription_id = p_subscription
      and stripe_customer_id = p_customer and sessions_per_week = p_sessions for update;
    if not found then raise exception 'Membership mismatch'; end if;
    select array_agg(b.id order by b.starts_at) into v_rows from public.balance_bookings b
      where b.metadata->>'tweed_batch' = p_member::text and b.status = 'confirmed';
    if cardinality(v_rows) > p_sessions then raise exception 'Initial booking exceeds plan'; end if;
    insert into public.tweed_weekly_credits(member_id, week_no, seat, stripe_invoice_id)
      select p_member, 0, n, p_invoice from generate_series(1, p_sessions) n on conflict do nothing;
    insert into public.tweed_weekly_reservations(member_id, week_no, seat, booking_id)
      select p_member, 0, n, v_rows[n] from generate_subscripts(v_rows, 1) n on conflict do nothing;
    return true;
end;
$$;

-- A renewal can be delivered more than once. One invoice only funds the same
-- numbered cycle, and one credit can have only one booking.
create unique index tweed_weekly_invoice_credit on public.tweed_weekly_credits(stripe_invoice_id, seat);
create function public.tweed_weekly_pay_cycle(p_member uuid, p_week integer, p_invoice text)
returns boolean language plpgsql set search_path = pg_catalog, public as $$
declare v_sessions integer;
begin
    if p_week < 1 or p_week > 5200 then return false; end if;
    select sessions_per_week into v_sessions from public.tweed_weekly_members
      where id = p_member and status <> 'review' for update;
    if not found then return false; end if;
    if exists (select 1 from public.tweed_weekly_credits where member_id = p_member and week_no = p_week and stripe_invoice_id <> p_invoice) then
      raise exception 'Renewal invoice mismatch';
    end if;
    insert into public.tweed_weekly_credits(member_id, week_no, seat, stripe_invoice_id)
      select p_member, p_week, n, p_invoice from generate_series(1, v_sessions) n on conflict do nothing;
    return true;
end;
$$;

create function public.tweed_weekly_book(p_member uuid, p_slots jsonb)
returns table(booking_id uuid, starts_at timestamptz, funded boolean)
language plpgsql set search_path = pg_catalog, public as $$
declare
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
    for v_slot in select * from jsonb_to_recordset(p_slots) as s(start_at timestamptz, end_at timestamptz, kind text) order by start_at loop
      if v_slot.kind not in ('full','followup') or v_slot.start_at <= now() or v_slot.start_at > now() + interval '35 days'
        or v_slot.end_at <> v_slot.start_at + (case when v_slot.kind = 'full' then interval '75 minutes' else interval '60 minutes' end) then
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
          jsonb_build_object('source','tweed_south_pt','tweed_batch',v_id,'tweed_offer',v_slot.kind,'tweed_count',1,
            'tweed_state',case when v_funded then 'paid' else 'weekly_held' end,'tweed_paid_at',case when v_funded then now() else null end));
      insert into public.tweed_weekly_reservations(member_id,week_no,seat,booking_id) values(p_member,v_credit_week,v_seat,v_id);
      booking_id := v_id;
      starts_at := v_slot.start_at;
      funded := v_funded;
      return next;
    end loop;
end;
$$;

create function public.tweed_weekly_reconcile_reservations()
returns integer language plpgsql set search_path = pg_catalog, public as $$
declare v_confirmed integer;
begin
    update public.balance_bookings b set metadata = b.metadata || jsonb_build_object('tweed_state','paid','tweed_paid_at',now())
      from public.tweed_weekly_reservations r join public.tweed_weekly_credits c using (member_id,week_no,seat)
      join public.tweed_weekly_members m on m.id = r.member_id
      where b.id = r.booking_id and b.status = 'confirmed' and b.metadata->>'tweed_state' = 'weekly_held'
        and not c.revoked and m.status <> 'review' and b.starts_at > now();
    get diagnostics v_confirmed = row_count;
    with freed as (
      update public.balance_bookings b set status = 'cancelled'
        from public.tweed_weekly_reservations r join public.tweed_weekly_members m on m.id = r.member_id
        where b.id = r.booking_id and b.status = 'confirmed' and b.metadata->>'tweed_state' = 'weekly_held'
          and (b.starts_at <= now() or m.status = 'ended' or (m.cancel_after is not null and (m.first_visit_date + r.week_no * 7)::timestamp at time zone 'Australia/Sydney' >= m.cancel_after))
        returning b.id
    )
    delete from public.tweed_weekly_reservations r using freed where r.booking_id = freed.id;
    return v_confirmed;
end;
$$;

revoke all on function public.tweed_weekly_activate(uuid,text,text,text,integer), public.tweed_weekly_pay_cycle(uuid,integer,text), public.tweed_weekly_book(uuid,jsonb), public.tweed_weekly_reconcile_reservations() from public, anon, authenticated;
grant execute on function public.tweed_weekly_activate(uuid,text,text,text,integer), public.tweed_weekly_pay_cycle(uuid,integer,text), public.tweed_weekly_book(uuid,jsonb), public.tweed_weekly_reconcile_reservations() to service_role;

create function public.tweed_weekly_patch_signup(p_batch uuid, p_patch jsonb, p_held_only boolean default false)
returns setof public.balance_bookings language sql set search_path = pg_catalog, public as $$
    update public.balance_bookings b set metadata = b.metadata || p_patch
      where b.status = 'confirmed' and b.metadata->>'source' = 'tweed_south_pt'
        and b.metadata->>'tweed_batch' = p_batch::text and b.metadata->>'tweed_frequency' = 'weekly'
        and (not p_held_only or b.metadata->>'tweed_state' = 'held')
      returning b.*
$$;
create function public.tweed_weekly_bind_checkout(p_batch uuid, p_session text)
returns setof public.balance_bookings language sql set search_path = pg_catalog, public as $$
    select * from public.tweed_weekly_patch_signup(p_batch,jsonb_build_object('tweed_checkout',p_session),true)
$$;
revoke all on function public.tweed_weekly_patch_signup(uuid,jsonb,boolean), public.tweed_weekly_bind_checkout(uuid,text) from public, anon, authenticated;
grant execute on function public.tweed_weekly_patch_signup(uuid,jsonb,boolean), public.tweed_weekly_bind_checkout(uuid,text) to service_role;
