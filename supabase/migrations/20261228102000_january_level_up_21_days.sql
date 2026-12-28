-- Amend the existing launch in place. Its public signup, withdrawal and
-- completion guard must change atomically with the event and final scoring job.
do $migration$
declare
  target constant uuid := '02b4c10f-9974-4d42-bdfd-831dbc6af733';
  fn regprocedure;
  definition text;
  job_id bigint;
  job_sql text;
begin
  update public.challenges
     set end_date=date '2027-02-07', duration_days=21, updated_at=now()
   where id=target and challenge_type='xp' and start_date=date '2027-01-18'
     and status='pending' and end_date=date '2027-02-14';

  foreach fn in array array['public.january_level_up(boolean)'::regprocedure,
                           'public.leave_january_level_up()'::regprocedure,
                           'public.guard_january_level_up()'::regprocedure]
  loop
    definition := pg_get_functiondef(fn);
    if definition !~ '2027-02-1[45]' then raise exception 'Unexpected January function %',fn; end if;
    execute replace(replace(definition,'2027-02-14','2027-02-07'),'2027-02-15','2027-02-08');
  end loop;

  select jobid, command into strict job_id,job_sql from cron.job
    where jobname='balance-level-up-jan-2027' and command like '%'||target::text||'%'
      and command like '%2027-02-14%' and command like '%2027-02-15%';
  perform cron.alter_job(job_id,command:=replace(replace(job_sql,
    '2027-02-14','2027-02-07'),'2027-02-15','2027-02-08'));
end $migration$;
