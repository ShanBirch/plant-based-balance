-- Guest agreements never enter the email-based Stripe mirror before ownership is proven.
create table public.balance_guest_coaching (
 id uuid primary key, email text not null, signer text not null, document jsonb not null,
 signature jsonb not null check(jsonb_typeof(signature)='array' and octet_length(signature::text)<=180000),
 signed_at timestamptz not null default now(), session_id text unique,
 expires_at timestamptz not null default now()+interval '35 minutes',
 subscription_id text unique, customer_id text, paid_at timestamptz, notified_at timestamptz,
 claim_token uuid unique default gen_random_uuid(), user_id uuid references auth.users(id),
 review boolean not null default false, closed boolean not null default false
);
alter table public.balance_guest_coaching enable row level security;
revoke all on public.balance_guest_coaching from public,anon,authenticated,service_role;
grant select,update(session_id,subscription_id,customer_id,paid_at,notified_at,closed,review) on public.balance_guest_coaching to service_role;
create unique index one_guest_agreement on public.balance_guest_coaching(email) where not closed;

create function public.erase_expired_guest_signature() returns trigger language plpgsql set search_path='' as $$
begin
 if new.closed and new.paid_at is null and new.user_id is null then
  new.email:=''; new.signer:=''; new.signature:='[]'::jsonb; new.claim_token:=null;
 end if;
 return new;
end $$;
revoke all on function public.erase_expired_guest_signature() from public,anon,authenticated;
create trigger erase_expired_guest before update of closed on public.balance_guest_coaching
for each row execute function public.erase_expired_guest_signature();

create function public.reserve_guest_coaching(p_id uuid,p_email text,p_signer text,p_doc jsonb,p_ink jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.balance_guest_coaching;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_email,0));
 if exists(select 1 from public.users u left join auth.users a on a.id=u.id
     where (lower(u.email)=p_email or lower(a.email)=p_email) and
     (u.is_test_account or u.stripe_customer_id is not null or u.subscription_status in ('active','trialing','paying','paid','past_due','unpaid')
      or exists(select 1 from public.coach_clients c where c.client_id=u.id)
      or exists(select 1 from public.coaching_checkout_intents i where i.user_id=u.id and (i.lease_until>now() or i.session_id is not null))))
    or exists(select 1 from public.stripe_subscription_links where email_key=p_email and subscription_status in ('active','trialing','past_due','incomplete','unpaid','paused'))
    then return null; end if;
 update public.balance_guest_coaching set closed=true,signature='[]'::jsonb,signer=''
 where email=p_email and not closed and session_id is null and paid_at is null and expires_at<now();
 select * into r from public.balance_guest_coaching where email=p_email and not closed for update;
 if found then
   if r.review or r.id<>p_id or r.signer<>p_signer or r.document<>p_doc or r.signature<>p_ink or r.paid_at is not null then return null; end if;
 else
   insert into public.balance_guest_coaching(id,email,signer,document,signature)
   values(p_id,p_email,p_signer,p_doc,p_ink) returning * into r;
 end if;
 return jsonb_build_object('id',r.id,'expires',floor(extract(epoch from r.expires_at)),'session',r.session_id);
end $$;

create function public.claim_paid_guest_coaching(p_user uuid,p_token uuid,p_subscription text,p_price text,p_end timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare r public.balance_guest_coaching; plan text;
begin
 select * into r from public.balance_guest_coaching where claim_token=p_token and not review and not closed
  and paid_at is not null and subscription_id=p_subscription and user_id is null for update;
 if not found or p_end<=now() or r.customer_id is null then return false; end if;
 perform 1 from public.users u join auth.users a on a.id=u.id
  where u.id=p_user and lower(a.email)=r.email and lower(u.email)=r.email and a.email_confirmed_at is not null
    and not coalesce(a.is_anonymous,false) and not coalesce(u.is_test_account,false)
    and u.stripe_customer_id is null and coalesce(u.subscription_status,'') not in ('paid','paying','active','trialing','past_due','unpaid')
  for update of u;
 if not found or exists(select 1 from public.stripe_subscription_links where (user_id=p_user or email_key=r.email)
    and subscription_status in ('active','trialing','past_due','incomplete','unpaid','paused')) then return false; end if;
 plan:='standard_'||(r.document->>'tier')||'_coaching_weekly';
 insert into public.balance_signed_coaching(id,user_id,signed_at,signer,email,document,signature)
 values(r.id,p_user,r.signed_at,r.signer,r.email,r.document,r.signature);
 -- Leave email_key unset. Only the verified owner may inherit this subscription.
 insert into public.stripe_subscription_links(user_id,stripe_customer_id,stripe_subscription_id,stripe_price_id,subscription_status,subscription_plan,current_period_end,raw_summary)
 values(p_user,r.customer_id,p_subscription,p_price,'active',plan,p_end,jsonb_build_object('agreement_id',r.id,'commitment_weeks',12));
 update public.users set stripe_customer_id=r.customer_id,subscription_status='active',subscription_plan=plan where id=p_user;
 insert into public.coach_clients(coach_id,client_id,status,assigned_at)
 values('00a6605e-8edb-4917-85ba-24a23f179059',p_user,'active',now()) on conflict(coach_id,client_id) do nothing;
 update public.balance_guest_coaching set user_id=p_user,claim_token=null,signature='[]'::jsonb,closed=true where id=r.id;
 return true;
end $$;
revoke all on function public.reserve_guest_coaching(uuid,text,text,jsonb,jsonb),public.claim_paid_guest_coaching(uuid,uuid,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.reserve_guest_coaching(uuid,text,text,jsonb,jsonb),public.claim_paid_guest_coaching(uuid,uuid,text,text,timestamptz) to service_role;
