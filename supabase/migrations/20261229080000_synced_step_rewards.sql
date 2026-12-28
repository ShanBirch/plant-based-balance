-- The existing native bridge stores phone totals in oura_daily_activity.
-- Retain the phone maximum when Oura later writes a smaller count.
alter table public.oura_daily_activity add column phone_steps integer;

create or replace function public.upsert_native_daily_steps(p_user_id uuid,p_date date,p_steps integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or auth.uid()<>p_user_id then raise exception 'Sign in as the step owner'; end if;
  if p_steps is null or p_steps<1 or p_date is null then raise exception 'Invalid step sample'; end if;
  perform set_config('balance.phone_sync','on',true);
  insert into public.oura_daily_activity(user_id,date,steps,phone_steps,synced_at)
    values(p_user_id,p_date,p_steps,p_steps,now())
    on conflict(user_id,date) do update set
      phone_steps=greatest(oura_daily_activity.phone_steps,excluded.phone_steps),
      steps=greatest(oura_daily_activity.steps,excluded.steps), synced_at=now();
  perform set_config('balance.phone_sync','off',true);
end $$;
revoke all on function public.upsert_native_daily_steps(uuid,date,integer) from public,anon;
grant execute on function public.upsert_native_daily_steps(uuid,date,integer) to authenticated;

-- Preserve manual Insights totals and lifetime rewards, without certifying them as a sync.
create function public.upsert_manual_daily_steps(p_user_id uuid,p_date date,p_steps integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or auth.uid()<>p_user_id then raise exception 'Sign in as the step owner'; end if;
  if p_steps is null or p_steps not between 1 and 200000 or p_date is null then raise exception 'Invalid steps'; end if;
  perform set_config('balance.manual_steps','on',true);
  insert into public.oura_daily_activity(user_id,date,steps,synced_at)
    values(p_user_id,p_date,p_steps,now())
    on conflict(user_id,date) do update set
      steps=greatest(oura_daily_activity.steps,excluded.steps), synced_at=now();
  perform set_config('balance.manual_steps','off',true);
end $$;
revoke all on function public.upsert_manual_daily_steps(uuid,date,integer) from public,anon;
grant execute on function public.upsert_manual_daily_steps(uuid,date,integer) to authenticated;

create or replace function public.record_level_up_steps() returns trigger language plpgsql set search_path='' as $$
declare
  eligible integer := new.steps;
  previous timestamptz;
begin
  if tg_op='UPDATE' and old.date=new.date and old.user_id=new.user_id then
    previous:=old.level_up_reached_at;
  end if;
  if tg_table_name='oura_daily_activity' then
    if current_setting('balance.manual_steps',true)='on' then
      new.level_up_reached_at:=previous;
      return new;
    end if;
    -- A phone import below the goal must not turn an existing manual total into evidence.
    if current_setting('balance.phone_sync',true)='on' and previous is null then
      eligible:=new.phone_steps;
    else
      eligible:=greatest(new.steps,new.phone_steps);
    end if;
    new.steps:=greatest(new.steps,new.phone_steps);
  end if;
  new.level_up_reached_at:=case when eligible>=10000
    and new.date<=(now() at time zone 'Australia/Brisbane')::date
    then coalesce(previous,now()) end;
  return new;
end $$;

-- One account award per member and Brisbane day, even across concurrent imports.
-- No catch-up rewards for historical syncs. No spendable points or boost changes.
create table public.daily_step_xp (
  user_id uuid references public.users(id) on delete cascade,
  activity_date date,
  primary key (user_id,activity_date)
);
alter table public.daily_step_xp enable row level security;
revoke all on public.daily_step_xp from public,anon,authenticated;
create function public.award_daily_step_xp() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.steps>=10000 and new.date=(now() at time zone 'Australia/Brisbane')::date then
    insert into public.daily_step_xp values(new.user_id,new.date) on conflict do nothing;
    if found then
      insert into public.user_points(user_id,current_points,lifetime_points)
        values(new.user_id,0,2)
        on conflict(user_id) do update set lifetime_points=coalesce(user_points.lifetime_points,0)+2;
    end if;
  end if;
  return null;
end $$;
revoke all on function public.award_daily_step_xp() from public,anon,authenticated;
create trigger award_daily_step_xp after insert or update of steps on public.oura_daily_activity
  for each row execute function public.award_daily_step_xp();
create trigger award_daily_step_xp after insert or update of steps on public.fitbit_daily_activity
  for each row execute function public.award_daily_step_xp();
