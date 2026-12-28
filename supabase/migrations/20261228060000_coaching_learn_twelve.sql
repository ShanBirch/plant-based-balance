-- Only a verified paid link and its matching immutable signed agreement grant Learn.
create or replace function public.attach_signed_coaching_learn() returns trigger language plpgsql security definer set search_path='' as $$
declare target text;
begin
 if new.user_id is not null and new.subscription_status='active' and new.current_period_end>now()
 and exists(select 1 from public.balance_signed_coaching d where d.user_id=new.user_id and d.id::text=new.raw_summary->>'agreement_id'
 and new.subscription_plan='standard_'||(d.document->>'tier')||'_coaching_weekly'
 and d.document->>'learn' in ('weekly','upfront','call')) then
  select case when d.document->>'learnWeeks'='12' then 'twelve_v1' else 'ten_v2' end into target
   from public.balance_signed_coaching d where d.user_id=new.user_id and d.id::text=new.raw_summary->>'agreement_id';
  insert into public.social_journey_progress(user_id,settings) values(new.user_id,jsonb_build_object('learn_curriculum',target))
  on conflict(user_id) do update set settings=public.social_journey_progress.settings||excluded.settings
  where public.social_journey_progress.settings->>'learn_curriculum' is distinct from target;
 end if;
 return new;
end $$;
revoke all on function public.attach_signed_coaching_learn() from public,anon,authenticated;

create function public.my_coaching_twelve() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.stripe_subscription_links s join public.balance_signed_coaching d
 on d.user_id=s.user_id and d.id::text=s.raw_summary->>'agreement_id'
 where s.user_id=auth.uid() and s.subscription_status='active' and s.current_period_end>now()
 and s.subscription_plan='standard_'||(d.document->>'tier')||'_coaching_weekly'
 and d.document->>'learn' in ('weekly','upfront','call') and d.document->>'learnWeeks'='12');
$$;
revoke all on function public.my_coaching_twelve() from public,anon;
grant execute on function public.my_coaching_twelve() to authenticated;

-- The short-lived return screen can fill each initial seat once, even across a Sunday.
create unique index coaching_initial_seat on public.balance_bookings ((metadata->>'initial_seat'))
 where metadata ? 'initial_seat';
