begin;
do $$ declare
 u uuid; mail text; k uuid; k2 uuid; busy uuid; d timestamptz:=(date_trunc('week',now() at time zone 'Australia/Sydney')+interval '15 days 12 hours') at time zone 'Australia/Sydney'; m jsonb:='{"source":"tweed_south_pt","tweed_state":"paid"}';
begin
 select id,email into strict u,mail from auth.users where email_confirmed_at is not null and email is not null limit 1;
 insert into public.balance_bookings(starts_at,ends_at,name,email,metadata,call_type) values(d,d+interval '1 hour','Fixture',mail,m,'phone') returning id into k;
 assert exists(select from public.snap_pt_sessions(u) where id=k);
 assert not exists(select from public.snap_pt_sessions(gen_random_uuid()) where id=k);
 begin perform public.snap_pt_change(u,k,d,false,d+interval '7 days'); raise exception 'invalid' using errcode='22000'; exception when raise_exception then null; end;
 insert into public.balance_bookings(starts_at,ends_at,name,email,metadata,call_type) values(d+interval '3 hours',d+interval '4 hours','Fixture',mail,m,'phone') returning id into busy;
 begin perform public.snap_pt_change(u,k,d,false,d+interval '150 minutes'); raise exception 'invalid' using errcode='22000'; exception when unique_violation then null; end;
 assert exists(select from public.snap_pt_sessions(u) where id=k and starts_at=d);
 perform public.snap_pt_change(u,k,d,false,null);
 assert exists(select from public.snap_pt_sessions(u) where id=k and credit and syncing);
 perform public.snap_pt_synced(k,(select (metadata->>'snap_sync')::uuid from public.balance_bookings where id=k),null);
 perform public.snap_pt_change(u,k,d,true,d+interval '1 day');
 assert exists(select from public.snap_pt_sessions(u) where id=k and not credit and starts_at=d+interval '1 day');
 insert into public.balance_bookings(starts_at,ends_at,name,email,metadata,call_type) values(d+interval '6 hours',d+interval '7 hours','Fixture',mail,jsonb_build_object('source','member_local_pt','signed_pt',gen_random_uuid()),'phone') returning id into k;
 k2:=public.snap_pt_change(u,k,d+interval '6 hours',false,d+interval '8 hours');
 assert k<>k2 and exists(select from public.snap_pt_sessions(u) where id=k2);
 assert not has_function_privilege('authenticated','public.snap_pt_sessions(uuid)','execute');
end $$; select 'passed' as result;
rollback;
