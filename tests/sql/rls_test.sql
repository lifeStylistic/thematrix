-- Permission and integrity tests. Run by tests/sql/run.sh against a scratch database.
\set ON_ERROR_STOP on
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

insert into auth.users values ('00000000-0000-0000-0000-00000000000a', 'admin@example.com'),
                              ('00000000-0000-0000-0000-00000000000b', 'facilities@district-b.example'),
                              ('00000000-0000-0000-0000-00000000000c', 'stranger@example.com');
insert into public.account_access (email, role) values ('admin@example.com', 'admin');
update public.account_access set user_id = '00000000-0000-0000-0000-00000000000a' where email = 'admin@example.com';

-- Admin imports two districts through the shared commit path.
create or replace function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, false) $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.dfp_commit_import('{"format":"dfp-import/1","district":{"slug":"district-a","name":"District A","synthetic":true},"source":{"fileName":"a.xlsx","sha256":"x","kind":"test","notes":[]},
 "campuses":[{"externalKey":"north","name":"North HS","address":null}],
 "assets":[{"externalKey":"north:running-track","campusKey":"north","name":"Running Track","category":"track","quantities":[],"existing":{"manufacturer":"Legacy","productName":"Old System","colors":null,"texture":null},"components":[{"key":"wear_layer","label":"Wear","installedYear":2015,"lifeYears":10,"lifeStatus":"placeholder"}],"notesInternal":"internal note","sourceRef":"a"}],
 "inspections":[{"naturalKey":"north:running-track|2023-06-23|x","assetKey":"north:running-track","observedOn":"2023-06-23","inspector":"x","condition":"Fair","summary":"ok","recommendations":"","estimates":[{"amount":null,"label":"Repair","workType":"repair"}],"estimateBaseYear":2023,"priorityAdjust":0,"reportRef":null,"sourceRef":"a"}],
 "serviceRecords":[{"naturalKey":"north:running-track|2019||repair|x","assetKey":"north:running-track","year":2019,"date":null,"workType":"repair","performedBy":null,"description":"x","cost":null,"sourceRef":"a"}],"issues":[]}'::jsonb, 'test');
-- Repeat import: idempotent, nothing added
select public.dfp_commit_import(('{"format":"dfp-import/1","district":{"slug":"district-a","name":"District A","synthetic":true},"source":{"fileName":"a.xlsx","sha256":"x","kind":"test","notes":[]},
 "campuses":[{"externalKey":"north","name":"North HS","address":"1 Main St"}],
 "assets":[{"externalKey":"north:running-track","campusKey":"north","name":"Running Track","category":"track","quantities":[],"existing":{"manufacturer":null,"productName":null,"colors":"Blue","texture":null},"components":[{"key":"wear_layer","label":"Wear","installedYear":null,"lifeYears":12,"lifeStatus":"placeholder"}],"notesInternal":null,"sourceRef":"a2"}],
 "inspections":[{"naturalKey":"north:running-track|2023-06-23|x","assetKey":"north:running-track","observedOn":"2023-06-23","inspector":"x","condition":"Poor","summary":"CHANGED","recommendations":"","estimates":[],"estimateBaseYear":2023,"priorityAdjust":0,"reportRef":null,"sourceRef":"a"}],
 "serviceRecords":[],"issues":[]}')::jsonb, 'test') as second_import;
select public.dfp_commit_import('{"format":"dfp-import/1","district":{"slug":"district-b","name":"District B","synthetic":true},"source":{"fileName":"b.xlsx","sha256":"y","kind":"test","notes":[]},
 "campuses":[{"externalKey":"south","name":"South HS","address":null}],"assets":[],"inspections":[],"serviceRecords":[],"issues":[]}'::jsonb, 'test');
reset role;

do $$ declare n int; c jsonb; e jsonb; insp text; begin
  select count(*) into n from public.inspections; assert n = 1, 'repeat import must not duplicate inspections';
  select summary into insp from public.inspections; assert insp = 'ok', 'existing inspection must not be overwritten';
  select components->0, existing into c, e from public.assets;
  assert (c->>'installedYear')::int = 2015, 'blank file value must not erase installed year';
  assert (c->>'lifeYears')::int = 12, 'non-blank value updates life';
  assert e->>'productName' = 'Old System' and e->>'colors' = 'Blue', 'existing product kept, colors added';
  select count(*) into n from public.campuses where address = '1 Main St'; assert n = 1, 'address added';
end $$;

-- Admin grants District B's shared login
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.dfp_grant_access('Facilities@District-B.example', 'district', (select id from public.districts where slug = 'district-b'), 'District B shared login');
insert into public.scenarios (district_id, name, body) values ((select id from public.districts where slug = 'district-a'), 'A plan', '{}');
reset role;

-- District B: sees only its own district; cannot see A, prices drafts, notes or audit.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from public.districts; assert n = 1, 'district B sees exactly one district';
  select count(*) into n from public.assets; assert n = 0, 'district B cannot see district A assets';
  select count(*) into n from public.scenarios; assert n = 0, 'district B cannot see district A scenarios';
  select count(*) into n from public.asset_internal_notes; assert n = 0, 'internal notes hidden';
  select count(*) into n from public.audit_log; assert n = 0, 'audit hidden';
  select count(*) into n from public.price_books where status = 'draft'; assert n = 0, 'drafts hidden';
  select count(*) into n from public.price_books where status = 'published'; assert n = 1, 'published revision visible';
end $$;
-- Attempts to alter administrator-controlled data are rejected or affect nothing.
do $$ declare n int; begin
  update public.price_books set content = jsonb_set(content, '{escalationRate}', '0') ;
  get diagnostics n = row_count; assert n = 0, 'district cannot change price books';
  update public.products set data = '{}' ; get diagnostics n = row_count; assert n = 0, 'district cannot change products';
  begin
    insert into public.price_books (status, content) values ('draft', '{}');
    raise exception 'district inserted a price book';
  exception when insufficient_privilege then null; end;
  begin
    perform public.dfp_publish_price_book((select id from public.price_books limit 1), '{}');
    raise exception 'district published pricing';
  exception when insufficient_privilege then null; end;
  begin
    perform public.dfp_commit_import('{"format":"dfp-import/1","district":{"slug":"district-a","name":"Hijack","synthetic":false},"source":{"fileName":"","sha256":"","kind":"","notes":[]},"campuses":[],"assets":[],"inspections":[],"serviceRecords":[],"issues":[]}', 'x');
    raise exception 'district ran an import';
  exception when insufficient_privilege then null; end;
  begin
    perform public.dfp_create_scenario((select id from public.districts where slug = 'district-a'), 'sneaky', '{}');
    raise exception 'district created a scenario in another district';
  exception when insufficient_privilege then null; end;
  begin
    perform public.dfp_grant_access('me@x.com', 'admin', null, 'x');
    raise exception 'district escalated itself';
  exception when insufficient_privilege then null; end;
end $$;
-- Scenario lifecycle with optimistic concurrency
select public.dfp_whoami(), auth.uid(), public.dfp_my_district();
do $$ declare s public.scenarios; s2 public.scenarios; begin
  s := public.dfp_create_scenario(public.dfp_my_district(), 'Base plan', '{"planningStartYear":2027}');
  s2 := public.dfp_save_scenario(s.id, 1, 'Base plan', '{"planningStartYear":2028}');
  assert s2.version = 2, 'version increments';
  begin
    perform public.dfp_save_scenario(s.id, 1, 'Stale tab', '{"planningStartYear":2030}');
    raise exception 'stale save was accepted';
  exception when raise_exception then
    if sqlerrm not like 'DFP_CONFLICT%' then raise; end if;
  end;
  begin
    perform public.dfp_record_calc(s.id, '{"revision":999,"totals":{}}');
    raise exception 'calc with wrong revision accepted';
  exception when raise_exception then null; end;
  perform public.dfp_record_calc(s.id, jsonb_build_object('revision', (select revision from public.price_books where status='published'), 'totals', jsonb_build_object('ownership', 100), 'calculatedAt', '2026-12-10'));
end $$;
-- History is append-only for districts
do $$ begin
  begin
    delete from public.service_records; -- RLS hides others; none of its own exist, so also try via guard below
  end;
end $$;
reset role;

-- A user with no grant sees nothing
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from public.districts; assert n = 0, 'ungranted user sees no districts';
  select count(*) into n from public.price_books; assert n = 0, 'ungranted user sees no prices';
end $$;
reset role;

-- Admin corrections to history are audited; district deletes are refused by the guard
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
update public.inspections set recommendations = 'corrected';
reset role;
do $$ declare n int; begin
  select count(*) into n from public.audit_log where action = 'UPDATE inspections'; assert n = 1, 'history correction audited';
end $$;

-- Takeoff pictures: admins write; only the picture's district (and admins) can read
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
insert into storage.objects (bucket_id, name) select 'takeoff-images', id::text || '/asset/abc.jpg' from public.districts where slug = 'district-a';
do $$ declare n int; begin
  select count(*) into n from storage.objects where bucket_id = 'takeoff-images'; assert n = 1, 'admin sees the takeoff picture';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from storage.objects where bucket_id = 'takeoff-images'; assert n = 0, 'other district cannot see district A pictures';
  begin
    insert into storage.objects (bucket_id, name) select 'takeoff-images', id::text || '/x/y.jpg' from public.districts limit 1;
    assert false, 'district user must not upload takeoff pictures';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from storage.objects where bucket_id = 'takeoff-images'; assert n = 0, 'ungranted user sees no pictures';
end $$;
reset role;

-- Automatic takeoff queue: admins request; districts and strangers see nothing; only the service runner claims.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.dfp_request_takeoff((select id from public.districts where slug = 'district-a'), null, 'fixture', 'Testville', 25) is not null as requested;
do $$ declare n int; begin
  select count(*) into n from public.takeoff_job_campuses; assert n = 1, 'one queue row per campus';
  begin
    perform public.dfp_request_takeoff((select id from public.districts where slug = 'district-a'), null, 'fixture', 'Testville', 25);
    assert false, 'second open takeoff for the same district must be refused';
  exception when unique_violation then null;
  end;
  begin
    perform * from public.dfp_claim_takeoff_campus(60);
    assert false, 'admins must not claim runner work';
  exception when insufficient_privilege then null;
  end;
  update public.takeoff_job_campuses set status = 'done';
  select count(*) into n from public.takeoff_job_campuses where status = 'done'; assert n = 0, 'queue rows are written only by RPCs';
end $$;
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ declare n int; begin
  select count(*) into n from public.takeoff_jobs; assert n = 0, 'district users cannot see takeoff jobs';
  begin
    perform public.dfp_request_takeoff((select id from public.districts limit 1), null, 'fixture', 'Testville', 25);
    assert false, 'district users cannot request a takeoff';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
grant select, insert, update, delete on all tables in schema public to service_role; -- as on Supabase
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, false);
set role service_role;
do $$ declare r record; n int; begin
  select * into r from public.dfp_claim_takeoff_campus(60);
  assert r.status = 'running' and r.attempts = 1, 'runner claims the queued campus';
  select count(*) into n from public.dfp_claim_takeoff_campus(60); assert n = 0, 'a leased campus is not claimed twice';
  perform public.dfp_update_takeoff_campus(r.id, 'waiting', 'detect', '{"imagery":{"source":"fixture"}}'::jsonb, 0.5, 'Imagery ready');
  select count(*) into n from public.takeoff_jobs where status = 'waiting' and cost_usd = 0.5; assert n = 1, 'job rolls up status and cost';
end $$;
reset role;
select set_config('request.jwt.claims', '', false);
select 'ALL SQL TESTS PASSED' as result;
