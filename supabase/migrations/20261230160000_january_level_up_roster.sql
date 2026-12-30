-- Display names only, for accepted entrants awaiting the January start.
create or replace function public.january_level_up_roster()
returns table(display_name text, is_me boolean)
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(trim(u.name), ''), 'Balance member')::text, p.user_id = auth.uid()
  from public.challenge_participants p
  join public.users u on u.id = p.user_id
  join public.challenges c on c.id = p.challenge_id
  where c.id = '02b4c10f-9974-4d42-bdfd-831dbc6af733'
    and c.status = 'pending' and p.status = 'accepted'
    and now() < timestamptz '2027-01-18 00:00:00+10'
    and exists (select 1 from public.challenge_participants viewer
      where viewer.challenge_id = p.challenge_id and viewer.user_id = auth.uid()
        and viewer.status = 'accepted')
  order by 1, 2 desc
$$;
revoke all on function public.january_level_up_roster() from public, anon;
grant execute on function public.january_level_up_roster() to authenticated;
