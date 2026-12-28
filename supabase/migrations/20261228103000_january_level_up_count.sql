CREATE OR REPLACE FUNCTION public.january_level_up(p_join boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  member uuid := auth.uid();
  event public.challenges%rowtype;
  today date := (now() at time zone 'Australia/Brisbane')::date;
  joined boolean;
  registrations integer;
begin
  if member is null then raise exception 'Sign in to join'; end if;
  select * into event from public.challenges
  where id='02b4c10f-9974-4d42-bdfd-831dbc6af733' and challenge_type='xp'
    and xp_scoring_version=2 and entry_fee=0 and status in ('pending','active')
    and start_date=date '2027-01-18' and end_date=date '2027-02-07'
    and today<=end_date for share;
  if not found then return jsonb_build_object('open',false); end if;
  if p_join then
    insert into public.challenge_participants(challenge_id,user_id,status,accepted_at,
      starting_points,current_points,challenge_points,xp_multiplier)
    values(event.id,member,'accepted',now(),0,0,0,1)
    on conflict(challenge_id,user_id) do update set status='accepted',accepted_at=now(),
      left_at=null,starting_points=0,current_points=0,challenge_points=0,xp_multiplier=1
      where challenge_participants.status<>'accepted';
  end if;
  -- One snapshot after the upsert, with no participant details in the response.
  select count(*), coalesce(bool_or(user_id=member),false)
    into registrations,joined from public.challenge_participants
    where challenge_id=event.id and status='accepted' and accepted_at is not null;
  return jsonb_build_object('open',true,'id',event.id,'joined',joined,'participants',registrations,
    'started',today>=event.start_date and event.status='active');
end $function$;
