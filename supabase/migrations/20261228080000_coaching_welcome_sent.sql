create table public.coaching_welcome_sent(
 agreement_id uuid primary key references public.balance_signed_coaching(id) on delete cascade,
 sent_at timestamptz not null default now()
);
alter table public.coaching_welcome_sent enable row level security;
revoke all on public.coaching_welcome_sent from public,anon,authenticated,service_role;
grant select,insert on public.coaching_welcome_sent to service_role;
