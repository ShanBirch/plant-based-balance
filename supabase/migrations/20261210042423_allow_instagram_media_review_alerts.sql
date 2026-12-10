set local lock_timeout = '3s';

do $$
declare
    prior_rule text;
begin
    select pg_get_expr(conbin, conrelid) into strict prior_rule
    from pg_constraint
    where conrelid = 'public.coach_alerts'::regclass
      and conname = 'coach_alerts_alert_type_check'
      and contype = 'c';

    if position('ig_media_review_needed' in prior_rule) = 0 then
        alter table public.coach_alerts drop constraint coach_alerts_alert_type_check;
        execute format(
            'alter table public.coach_alerts add constraint coach_alerts_alert_type_check check ((%s) or alert_type = %L) not valid',
            prior_rule,
            'ig_media_review_needed'
        );
    end if;
end;
$$;
