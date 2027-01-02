-- Preserve purchase and signed coaching checks. Remove the legacy account-age grant.
do $migration$
declare
 definition text := pg_get_functiondef('public.my_balance_courses_locked()'::regprocedure);
 old_rule text := $rule$return exists(select 1 from auth.users where id=uid and created_at>='2026-11-01T00:00:00Z');$rule$;
begin
 if strpos(definition,old_rule)=0 then raise exception 'Unexpected course policy'; end if;
 definition:=replace(definition,old_rule,'return true;');
 definition:=replace(definition,'if exists(select 1 from public.admin_users where user_id=uid) then return false; end if;',
 $rule$if uid in ('00a6605e-8edb-4917-85ba-24a23f179059','2f67ca67-7566-48d6-b29f-b2d73caa24d4') then return false; end if;$rule$);
 if strpos(definition,'public.admin_users')>0 or strpos(definition,'2f67ca67')=0 then raise exception 'Unexpected course reviewers'; end if;
 execute definition;
end $migration$;
