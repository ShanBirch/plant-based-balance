-- Project the existing daily CTE into the private score result. This leaves
-- all eligibility filters, caps, totals and public leaderboard responses intact.
do $migration$
declare
  definition text := pg_get_functiondef('public.get_xp_challenge_source_breakdown(uuid,uuid)'::regprocedure);
  anchor constant text := $anchor$select jsonb_build_object('total_points',coalesce(sum(points),0),$anchor$;
begin
  if strpos(definition,anchor)=0 then raise exception 'Level Up scorer changed'; end if;
  execute replace(definition,anchor,anchor || $projection$
    'checklist',coalesce((select jsonb_object_agg(k,points) from daily
      where d=case when k='progress_photos' then date_trunc('week',now() at time zone zone_name)::date
                   else (now() at time zone zone_name)::date end),'{}'::jsonb),
  $projection$);
end $migration$;

-- No user argument. A member can only read their own checklist.
create function public.my_level_up_today(p_challenge_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  today date := (now() at time zone 'Australia/Brisbane')::date;
  event public.challenges%rowtype;
  joined timestamptz;
  info jsonb;
  earned jsonb;
  moods integer;
begin
  if uid is null then raise exception 'Sign in to see progress'; end if;
  select * into event from public.challenges where id=p_challenge_id;
  if not found then raise exception 'Challenge unavailable'; end if;
  if event.challenge_type<>'xp' or event.xp_scoring_version<>2 then
    return jsonb_build_object('state','other');
  end if;
  select accepted_at into joined from public.challenge_participants
    where challenge_id=event.id and user_id=uid and status='accepted';
  info := jsonb_build_object('day',today,'starts',event.start_date,'joined',joined is not null);
  if event.status not in ('pending','active') or today>event.end_date then
    return info || '{"state":"ended"}'::jsonb;
  elsif today<event.start_date or event.status='pending' then
    return info || '{"state":"preview"}'::jsonb;
  elsif joined is null or joined>now() then
    return info || '{"state":"unjoined"}'::jsonb;
  end if;

  earned := public.get_xp_challenge_source_breakdown(event.id,uid)->'checklist';
  if earned is null then raise exception 'Daily score unavailable'; end if;
  select count(distinct context) into moods from public.mood_logs
    where user_id=uid and log_date=today and context in ('morning','afternoon','evening')
      and created_at>=joined and created_at>=today::timestamp at time zone 'Australia/Brisbane'
      and created_at<=now();
  return info || jsonb_build_object('state','active','earned',earned,'moods',moods);
end $$;
revoke all on function public.my_level_up_today(uuid) from public,anon;
grant execute on function public.my_level_up_today(uuid) to authenticated;
