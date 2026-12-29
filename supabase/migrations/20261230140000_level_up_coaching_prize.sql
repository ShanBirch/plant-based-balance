-- January 2027 only. Freeze verified evidence once, without granting account XP.
create table public.january_2027_results (
  member uuid primary key references public.users(id) on delete cascade,
  evidence jsonb not null,
  place integer not null
);
alter table public.january_2027_results enable row level security;
revoke all on public.january_2027_results from public, anon, authenticated;

-- Keep all scoring gates and caps in the existing authoritative daily CTE.
-- A weekly photo counts on its save date, not the Monday bucket.
do $patch$
declare
  src text := pg_get_functiondef('public.get_xp_challenge_source_breakdown(uuid,uuid)'::regprocedure);
begin
  if position('into result from categories c;' in src)=0 then raise exception 'Unexpected scorer'; end if;
  execute replace(src,'into result from categories c;', $body$
    || case when p_challenge_id='02b4c10f-9974-4d42-bdfd-831dbc6af733' then
      jsonb_build_object('active_days',(select count(distinct (last_earned_at at time zone zone_name)::date)
                                        from daily where points>0))
      else '{}'::jsonb end
    into result from categories c;$body$);
end $patch$;

create function public.january_2027_board()
returns table(member uuid, evidence jsonb, place integer)
language plpgsql security definer set search_path='' as $$
declare
  event constant uuid := '02b4c10f-9974-4d42-bdfd-831dbc6af733';
  state text;
begin
  select status into state from public.challenges where id=event;
  if state='completed' then
    return query select r.* from public.january_2027_results r;
  elsif state='active' then
    return query with scores as materialized (
      select p.user_id, public.get_xp_challenge_source_breakdown(event,p.user_id) b
      from public.challenge_participants p where p.challenge_id=event and p.status='accepted'
    )
    select user_id,b,rank() over(order by (b->>'total_points')::integer desc,
      coalesce((b->>'active_days')::integer,0) desc)::integer from scores;
  end if;
end $$;
revoke all on function public.january_2027_board() from public,anon,authenticated;

create function public.finish_january_2027()
returns void language plpgsql security definer set search_path='' as $$
declare
  event constant uuid := '02b4c10f-9974-4d42-bdfd-831dbc6af733';
  top_count int;
  best int;
  winner uuid;
begin
  if now()<timestamptz '2027-02-08 00:00+10' then raise exception 'Still open'; end if;
  perform 1 from public.challenges where id=event and status='active' for update;
  if not found then return; end if;
  insert into public.january_2027_results select * from public.january_2027_board();
  update public.challenge_participants p set challenge_points=(r.evidence->>'total_points')::int,
    current_points=coalesce(p.starting_points,0)+(r.evidence->>'total_points')::int
    from public.january_2027_results r where p.challenge_id=event and p.user_id=r.member;
  select count(*),max((evidence->>'total_points')::int) into top_count,best
    from public.january_2027_results where place=1;
  if top_count=1 and best>0 then
    select member into winner from public.january_2027_results where place=1;
  end if;
  -- Null winner = manual review. Never pick by row order or issue duplicate rewards.
  update public.challenges set status='completed',completed_at=now(),updated_at=now(),
    winner_id=winner,winner_points=best where id=event;
end $$;
revoke all on function public.finish_january_2027() from public,anon,authenticated;

do $job$
declare
  jid bigint;
begin
  select jobid into strict jid from cron.job where jobname='balance-level-up-jan-2027';
  perform cron.alter_job(jid, command := $command$
    do $roll$
    declare today date := (now() at time zone 'Australia/Brisbane')::date;
    begin
      if today between date '2027-01-18' and date '2027-02-07' then
        update public.challenges set status='active',updated_at=now()
          where id='02b4c10f-9974-4d42-bdfd-831dbc6af733' and status='pending';
      elsif today>=date '2027-02-08' then
        perform public.finish_january_2027();
        perform cron.unschedule('balance-level-up-jan-2027');
      end if;
    end $roll$;
  $command$);
end $job$;

-- Inject narrow branches so all other competitions retain their current code.
do $patch$
declare
  src text;
  fn regprocedure;
  extra text;
  arg text;
begin
  src:=pg_get_functiondef('public.complete_challenge(uuid)'::regprocedure);
  execute replace(src,'BEGIN',$body$BEGIN
    if challenge_uuid='02b4c10f-9974-4d42-bdfd-831dbc6af733' then
      return jsonb_build_object('error','server_managed');
    end if;$body$);

  src:=pg_get_functiondef('public.guard_january_level_up()'::regprocedure);
  execute replace(src,'begin',$body$begin
    if auth.uid() is not null and (new.winner_id,new.winner_points,new.winner_rewarded,new.status='completed')
      is distinct from (old.winner_id,old.winner_points,old.winner_rewarded,old.status='completed')
      then raise exception 'Server managed results'; end if;$body$);

  foreach fn in array array['public.get_challenge_leaderboard(uuid)'::regprocedure,
                            'public.get_challenge_leaderboard_v2(uuid,uuid)'::regprocedure] loop
    src:=pg_get_functiondef(fn);
    arg:='challenge_uuid';
    extra:='';
    if position('p_challenge_id' in src)>0 then
      arg:='p_challenge_id';
      extra:=$cols$, c.milestone_criteria,
        jsonb_build_object('active_days',coalesce((r.evidence->>'active_days')::int,0),
          'finalized',c.status='completed','winner',coalesce(c.winner_id=r.member,false),
          'review_required',c.status='completed' and c.winner_id is null),
        (r.evidence->>'total_points')::int, null::text$cols$;
    end if;
    execute replace(src,'BEGIN',format($body$BEGIN
      if %s='02b4c10f-9974-4d42-bdfd-831dbc6af733' then
        if not exists(select from public.challenge_participants p where p.challenge_id=%s
          and p.user_id=auth.uid() and p.status='accepted') then return; end if;
        return query select r.place,r.member,u.name::text,u.profile_photo::text,
          (r.evidence->>'total_points')::int,r.member=c.creator_id,c.challenge_type::text,
          public.get_challenge_unit(c.challenge_type)%s
          from public.january_2027_board() r join public.users u on u.id=r.member
          join public.challenges c on c.id=%s order by r.place,r.member;
        return;
      end if;$body$,arg,arg,extra,arg));
  end loop;

  src:=pg_get_functiondef('public.get_challenge_participant_point_breakdown(uuid,uuid)'::regprocedure);
  execute replace(src,'v_breakdown := public.get_xp_challenge_source_breakdown(p_challenge_id, p_participant_user_id);',
    $body$if p_challenge_id='02b4c10f-9974-4d42-bdfd-831dbc6af733' then
      if v_challenge.status='completed' then
        select evidence into v_breakdown from public.january_2027_results where member=p_participant_user_id;
      else
        v_breakdown:=public.get_xp_challenge_source_breakdown(p_challenge_id,p_participant_user_id);
      end if;
      v_participant.challenge_points:=coalesce((v_breakdown->>'total_points')::int,0);
      v_participant.current_points:=v_participant.challenge_points;
    else
      v_breakdown := public.get_xp_challenge_source_breakdown(p_challenge_id, p_participant_user_id);
    end if;$body$);

  -- Existing registrants can reopen the frozen results for a week after closing.
  src:=pg_get_functiondef('public.january_level_up(boolean)'::regprocedure);
  execute replace(src,'if not found then return jsonb_build_object(''open'',false); end if;', $body$
    if not found then
      if not p_join and today between date '2027-02-08' and date '2027-02-14'
         and exists(select from public.january_2027_results where member=auth.uid()) then
        return jsonb_build_object('open',false,'results',true,'id','02b4c10f-9974-4d42-bdfd-831dbc6af733',
          'participants',(select count(*) from public.january_2027_results));
      end if;
      return jsonb_build_object('open',false);
    end if;$body$);
end $patch$;

CREATE OR REPLACE FUNCTION public.get_user_challenges(user_uuid uuid)
 RETURNS TABLE(challenge_id uuid, challenge_name text, challenge_type text, creator_id uuid, creator_name text, start_date date, end_date date, duration_days integer, status text, days_remaining integer, participant_count integer, user_status text, user_rank integer, user_points integer, leader_name text, leader_points integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
                                                      BEGIN
                                                        RETURN QUERY
                                                          SELECT
                                                              c.id as challenge_id,
                                                                  c.name as challenge_name,
                                                                      c.challenge_type,
                                                                          c.creator_id,
                                                                              creator.name as creator_name,
                                                                                  c.start_date,
                                                                                      c.end_date,
                                                                                          c.duration_days,
                                                                                              c.status,
                                                                                                  GREATEST(0, c.end_date - CURRENT_DATE)::INT as days_remaining,
                                                                                                      (SELECT COUNT(*)::INT FROM public.challenge_participants cp2
                                                                                                           WHERE cp2.challenge_id = c.id AND cp2.status = 'accepted') as participant_count,
                                                                                                               cp.status as user_status,
        case when c.id='02b4c10f-9974-4d42-bdfd-831dbc6af733' then j.place else (SELECT COUNT(*)::INT + 1 FROM public.challenge_participants cp3
                                                                                                                        WHERE cp3.challenge_id = c.id AND cp3.status = 'accepted'
                                                                                                                             AND cp3.challenge_points > cp.challenge_points) end as user_rank,
        case when c.id='02b4c10f-9974-4d42-bdfd-831dbc6af733' then j.points else cp.challenge_points end as user_points,
        case when c.id='02b4c10f-9974-4d42-bdfd-831dbc6af733' then j.leader else (SELECT u.name FROM public.challenge_participants cp4
                                                                                                                                          JOIN public.users u ON u.id = cp4.user_id
                                                                                                                                               WHERE cp4.challenge_id = c.id AND cp4.status = 'accepted'
                                                                                                                                                    ORDER BY cp4.challenge_points DESC LIMIT 1) end as leader_name,
        case when c.id='02b4c10f-9974-4d42-bdfd-831dbc6af733' then j.best else (SELECT cp5.challenge_points FROM public.challenge_participants cp5
                                                                                                                                                             WHERE cp5.challenge_id = c.id AND cp5.status = 'accepted'
                                                                                                                                                                  ORDER BY cp5.challenge_points DESC LIMIT 1) end as leader_points
                                                                                                                                                                    FROM public.challenges c
                                                                                                                                                                      JOIN public.challenge_participants cp ON cp.challenge_id = c.id AND cp.user_id = user_uuid
                                                                                                                                                                        JOIN public.users creator ON creator.id = c.creator_id
    left join lateral (
      select max(b.place) filter(where b.member=cp.user_id) as place,
        max((b.evidence->>'total_points')::int) filter(where b.member=cp.user_id) as points,
        case when count(*) filter(where b.place=1)=1
          then max(u.name::text) filter(where b.place=1) end as leader,
        max((b.evidence->>'total_points')::int) as best
      from public.january_2027_board() b join public.users u on u.id=b.member
      where c.id='02b4c10f-9974-4d42-bdfd-831dbc6af733' and auth.uid()=cp.user_id and cp.status='accepted'
    ) j on true
                                                                                                                                                                          WHERE c.status IN ('pending', 'active')
                                                                                                                                                                            ORDER BY
                                                                                                                                                                                CASE WHEN cp.status = 'invited' THEN 0 ELSE 1 END,
                                                                                                                                                                                    c.start_date ASC;
                                                                                                                                                                                    END;
                                                                                                                                                                                    $function$;

CREATE OR REPLACE FUNCTION public.get_user_challenges_v2(p_user_id uuid)
 RETURNS TABLE(challenge_id uuid, challenge_name text, creator_id uuid, creator_name text, start_date date, end_date date, duration_days integer, status text, days_remaining integer, participant_count integer, user_status text, user_rank integer, user_points integer, leader_name text, leader_points integer, challenge_type text, unit_label text, rare_reward_id text, entry_fee integer, raw_points integer, weight_goal text)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  PERFORM public.update_challenge_participant_points(p_user_id);

  RETURN QUERY
  SELECT
    c.id as challenge_id,
    c.name as challenge_name,
    c.creator_id,
    creator.name as creator_name,
    c.start_date,
    c.end_date,
    c.duration_days,
    c.status,
    GREATEST(0, c.end_date - CURRENT_DATE)::INT as days_remaining,
    (SELECT COUNT(*)::INT FROM public.challenge_participants cp2
     WHERE cp2.challenge_id = c.id AND cp2.status = 'accepted') as participant_count,
    cp.status as user_status,
        case when c.id='02b4c10f-9974-4d42-bdfd-831dbc6af733' then j.place else (SELECT COUNT(*)::INT + 1 FROM public.challenge_participants cp3
     WHERE cp3.challenge_id = c.id AND cp3.status = 'accepted'
     AND cp3.challenge_points > cp.challenge_points) end as user_rank,
        case when c.id='02b4c10f-9974-4d42-bdfd-831dbc6af733' then j.points else cp.challenge_points end as user_points,
        case when c.id='02b4c10f-9974-4d42-bdfd-831dbc6af733' then j.leader else (SELECT u.name FROM public.challenge_participants cp4
     JOIN public.users u ON u.id = cp4.user_id
     WHERE cp4.challenge_id = c.id AND cp4.status = 'accepted'
     ORDER BY cp4.challenge_points DESC LIMIT 1) end as leader_name,
        case when c.id='02b4c10f-9974-4d42-bdfd-831dbc6af733' then j.best else (SELECT cp5.challenge_points FROM public.challenge_participants cp5
     WHERE cp5.challenge_id = c.id AND cp5.status = 'accepted'
     ORDER BY cp5.challenge_points DESC LIMIT 1) end as leader_points,
    c.challenge_type,
    public.get_challenge_unit(c.challenge_type) as unit_label,
    c.rare_reward_id,
    c.entry_fee,
    cp.current_points as raw_points,
    cp.weight_goal
  FROM public.challenges c
  JOIN public.challenge_participants cp ON cp.challenge_id = c.id AND cp.user_id = p_user_id
  JOIN public.users creator ON creator.id = c.creator_id
    left join lateral (
      select max(b.place) filter(where b.member=cp.user_id) as place,
        max((b.evidence->>'total_points')::int) filter(where b.member=cp.user_id) as points,
        case when count(*) filter(where b.place=1)=1
          then max(u.name::text) filter(where b.place=1) end as leader,
        max((b.evidence->>'total_points')::int) as best
      from public.january_2027_board() b join public.users u on u.id=b.member
      where c.id='02b4c10f-9974-4d42-bdfd-831dbc6af733' and auth.uid()=cp.user_id and cp.status='accepted'
    ) j on true
  WHERE c.status IN ('pending', 'active')
  AND cp.status NOT IN ('left', 'declined')
  ORDER BY
    CASE WHEN cp.status = 'invited' THEN 0 ELSE 1 END,
    c.start_date ASC;
END;
$function$;

-- Fail closed if an upstream function changed shape.
do $verify$
begin
  if position('server_managed' in pg_get_functiondef('public.complete_challenge(uuid)'::regprocedure))=0
    or position('Server managed results' in pg_get_functiondef('public.guard_january_level_up()'::regprocedure))=0
    or position('january_2027_results' in pg_get_functiondef('public.january_level_up(boolean)'::regprocedure))=0
    or position('january_2027_results' in pg_get_functiondef('public.get_challenge_participant_point_breakdown(uuid,uuid)'::regprocedure))=0
    or position('january_2027_board' in pg_get_functiondef('public.get_challenge_leaderboard(uuid)'::regprocedure))=0
    or position('january_2027_board' in pg_get_functiondef('public.get_challenge_leaderboard_v2(uuid,uuid)'::regprocedure))=0
  then raise exception 'Unexpected challenge function version'; end if;
end $verify$;
