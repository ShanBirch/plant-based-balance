-- Private immutable agreement snapshots. Only the authenticated server reads or inserts.
create table public.balance_signed_coaching (
 id uuid primary key,
 user_id uuid not null references auth.users(id),
 signed_at timestamptz not null default now(),
 signer text not null,
 email text not null,
 document jsonb not null,
 signature jsonb not null,
 constraint bounded_signature check (jsonb_typeof(signature)='array' and octet_length(signature::text) <= 180000)
);
create index balance_signed_coaching_owner on public.balance_signed_coaching(user_id,signed_at desc);
alter table public.balance_signed_coaching enable row level security;
revoke all on public.balance_signed_coaching from public,anon,authenticated,service_role;
grant select,insert on public.balance_signed_coaching to service_role;
-- A signed PT allowance is scoped to the session's Sydney week. Never alter
-- legacy, intro, extra or standalone bookings. Only server code sets this key.
create function public.balance_signed_pt_policy() returns trigger
language plpgsql set search_path = '' as $$
begin
 if old.metadata ? 'signed_pt' then
   if new.starts_at is distinct from old.starts_at or new.metadata->>'signed_pt' is distinct from old.metadata->>'signed_pt' then
     raise exception 'Cancel and rebook signed PT instead of moving its allowance';
   end if;
   if old.status='confirmed' and new.status='cancelled' then
     new.metadata := new.metadata || jsonb_build_object('pt_forfeited',
       old.starts_at < now() + interval '24 hours' and coalesce(new.metadata->>'pt_exception','') not in ('coach','approved'));
   elsif old.metadata->>'pt_forfeited'='true' and coalesce(new.metadata->>'pt_exception','') not in ('coach','approved') then
     new.metadata := new.metadata || '{"pt_forfeited":true}'::jsonb;
   end if;
 end if;
 return new;
end $$;
revoke all on function public.balance_signed_pt_policy() from public,anon,authenticated;
create trigger balance_signed_pt_policy before update on public.balance_bookings
 for each row when (old.metadata ? 'signed_pt') execute function public.balance_signed_pt_policy();
create unique index balance_signed_pt_week on public.balance_bookings
 ((metadata->>'signed_pt'), (date_trunc('week',starts_at at time zone 'Australia/Sydney')))
 where metadata ? 'signed_pt' and (status='confirmed' or metadata->>'pt_forfeited'='true');
