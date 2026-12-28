-- Only a verified paid link and its matching immutable signed agreement grant Learn.
create function public.attach_signed_coaching_learn() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.user_id is not null and new.subscription_status='active' and new.current_period_end>now()
 and exists(select 1 from public.balance_signed_coaching d where d.user_id=new.user_id and d.id::text=new.raw_summary->>'agreement_id'
 and new.subscription_plan='standard_'||(d.document->>'tier')||'_coaching_weekly'
 and d.document->>'learn' in ('weekly','upfront','call')) then
  insert into public.social_journey_progress(user_id,settings) values(new.user_id,'{"learn_curriculum":"ten_v2"}'::jsonb)
  on conflict(user_id) do update set settings=public.social_journey_progress.settings||excluded.settings
  where public.social_journey_progress.settings->>'learn_curriculum' is distinct from 'ten_v2';
 end if;
 return new;
end $$;
revoke all on function public.attach_signed_coaching_learn() from public,anon,authenticated;
create trigger attach_signed_coaching_learn after insert or update of user_id,subscription_status,raw_summary on public.stripe_subscription_links
for each row when (new.raw_summary ? 'agreement_id') execute function public.attach_signed_coaching_learn();
do $$ declare definition text; anchor text:='if uid is null then return true; end if;'; begin
 select pg_get_functiondef('public.my_balance_courses_locked()'::regprocedure) into definition;
 if strpos(definition,anchor)=0 then raise exception 'Unexpected access function'; end if;
 execute replace(definition,anchor,anchor||$guard$
 if exists(select 1 from public.stripe_subscription_links s join public.balance_signed_coaching d
 on d.user_id=s.user_id and d.id::text=s.raw_summary->>'agreement_id'
 where s.user_id=uid and s.subscription_status='active' and s.current_period_end>now()
 and s.subscription_plan='standard_'||(d.document->>'tier')||'_coaching_weekly'
 and d.document->>'learn' in ('weekly','upfront','call')) then return false; end if;
 $guard$);
end $$;
