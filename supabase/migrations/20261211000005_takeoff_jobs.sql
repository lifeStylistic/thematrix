-- Automatic takeoff queue (docs/auto-takeoff.md). An administrator requests a takeoff for a
-- district; the request becomes one job with one row per campus. A server runner (service role)
-- claims one campus at a time and moves it through its steps. Results are only ever written
-- to assets as 'proposed' quantities: approval stays with a person.

create table public.takeoff_jobs (
  id uuid primary key default gen_random_uuid(),
  district_id uuid not null references public.districts(id) on delete cascade,
  requested_by uuid,
  requested_label text,
  status text not null default 'queued' check (status in ('queued', 'running', 'waiting', 'done', 'failed', 'cancelled')),
  imagery_source text not null,
  search_area text, -- towns or a bbox for the OpenStreetMap pass that finds each campus outline
  spend_cap_usd numeric(10,2) not null default 50 check (spend_cap_usd >= 0),
  cost_usd numeric(10,4) not null default 0,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.takeoff_job_campuses (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.takeoff_jobs(id) on delete cascade,
  district_id uuid not null references public.districts(id) on delete cascade,
  campus_id uuid not null references public.campuses(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'waiting', 'done', 'failed', 'skipped', 'cancelled')),
  step text not null default 'locate' check (step in ('locate', 'imagery', 'detect', 'fit', 'verify', 'save', 'finished')),
  attempts int not null default 0,
  locked_until timestamptz,
  state jsonb not null default '{}'::jsonb,
  cost_usd numeric(10,4) not null default 0,
  message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_id, campus_id)
);
create index takeoff_job_campuses_ready on public.takeoff_job_campuses (status, locked_until);

create trigger t_takeoff_jobs before update on public.takeoff_jobs for each row execute function public.dfp_touch();
create trigger t_takeoff_job_campuses before update on public.takeoff_job_campuses for each row execute function public.dfp_touch();

alter table public.takeoff_jobs enable row level security;
alter table public.takeoff_job_campuses enable row level security;
-- Administrators only while the feature is in trial. Writes go through the RPCs below or the
-- service-role runner (which bypasses RLS).
create policy takeoff_jobs_admin_read on public.takeoff_jobs for select to authenticated using (public.dfp_is_admin());
create policy takeoff_job_campuses_admin_read on public.takeoff_job_campuses for select to authenticated using (public.dfp_is_admin());
revoke insert, update, delete on public.takeoff_jobs, public.takeoff_job_campuses from anon, authenticated;

-- Request a takeoff for a district (all campuses, or the ones listed). One open job per district.
create or replace function public.dfp_request_takeoff(p_district uuid, p_campuses uuid[], p_imagery_source text, p_search_area text, p_spend_cap numeric default 50)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_job uuid; v_label text; n int;
begin
  if not public.dfp_is_admin() then raise exception 'Administrators only' using errcode = '42501'; end if;
  if p_imagery_source is null or length(trim(p_imagery_source)) = 0 then raise exception 'Choose an imagery source'; end if;
  if exists (select 1 from public.takeoff_jobs where district_id = p_district and status in ('queued', 'running')) then
    raise exception 'This district already has a takeoff in progress' using errcode = '23505';
  end if;
  select email into v_label from auth.users where id = auth.uid();
  insert into public.takeoff_jobs (district_id, requested_by, requested_label, imagery_source, search_area, spend_cap_usd)
  values (p_district, auth.uid(), v_label, p_imagery_source, nullif(trim(p_search_area), ''), coalesce(p_spend_cap, 50)) returning id into v_job;
  insert into public.takeoff_job_campuses (job_id, district_id, campus_id)
  select v_job, c.district_id, c.id from public.campuses c
  where c.district_id = p_district and (p_campuses is null or c.id = any(p_campuses));
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No campuses to measure'; end if;
  perform public.dfp_audit('request takeoff', p_district, jsonb_build_object('job', v_job, 'campuses', n, 'imagery', p_imagery_source), v_label);
  return v_job;
end $$;

create or replace function public.dfp_cancel_takeoff(p_job uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_district uuid;
begin
  if not public.dfp_is_admin() then raise exception 'Administrators only' using errcode = '42501'; end if;
  update public.takeoff_jobs set status = 'cancelled' where id = p_job and status in ('queued', 'running', 'waiting') returning district_id into v_district;
  update public.takeoff_job_campuses set status = 'cancelled', locked_until = null where job_id = p_job and status in ('queued', 'running', 'waiting');
  if v_district is not null then perform public.dfp_audit('cancel takeoff', v_district, jsonb_build_object('job', p_job), null); end if;
end $$;

-- Runner: claim the next campus that is ready (queued, or running with an expired lease).
-- Service role only. Gives up after 3 attempts.
create or replace function public.dfp_claim_takeoff_campus(p_lease_seconds int default 840)
returns setof public.takeoff_job_campuses language plpgsql security definer set search_path = public as $$
declare r public.takeoff_job_campuses;
begin
  if not public.dfp_is_service() then raise exception 'Service only' using errcode = '42501'; end if;
  update public.takeoff_job_campuses t set status = 'failed', locked_until = null,
    message = coalesce(t.message, 'Stopped after 3 attempts')
  where t.status = 'running' and t.locked_until < now() and t.attempts >= 3;
  select * into r from public.takeoff_job_campuses t
  where (t.status = 'queued' or (t.status = 'running' and t.locked_until < now()))
    and exists (select 1 from public.takeoff_jobs j where j.id = t.job_id and j.status in ('queued', 'running'))
  order by t.created_at
  limit 1 for update skip locked;
  if not found then return; end if;
  update public.takeoff_job_campuses set status = 'running', attempts = attempts + 1,
    locked_until = now() + make_interval(secs => p_lease_seconds)
  where id = r.id returning * into r;
  update public.takeoff_jobs set status = 'running' where id = r.job_id and status = 'queued';
  return next r;
end $$;

-- Runner: save a campus's progress and roll the job's status and cost up.
create or replace function public.dfp_update_takeoff_campus(p_id uuid, p_status text, p_step text, p_state jsonb, p_cost numeric, p_message text)
returns void language plpgsql security definer set search_path = public as $$
declare v_job uuid;
begin
  if not public.dfp_is_service() then raise exception 'Service only' using errcode = '42501'; end if;
  update public.takeoff_job_campuses set status = p_status, step = p_step, state = coalesce(p_state, state),
    cost_usd = cost_usd + coalesce(p_cost, 0), message = p_message,
    locked_until = case when p_status = 'running' then locked_until else null end
  where id = p_id and status not in ('cancelled') returning job_id into v_job;
  if v_job is null then return; end if;
  update public.takeoff_jobs j set
    cost_usd = (select coalesce(sum(cost_usd), 0) from public.takeoff_job_campuses where job_id = v_job),
    status = case
      when j.status = 'cancelled' then 'cancelled'
      when exists (select 1 from public.takeoff_job_campuses where job_id = v_job and status in ('queued', 'running')) then 'running'
      when exists (select 1 from public.takeoff_job_campuses where job_id = v_job and status = 'waiting') then 'waiting'
      when not exists (select 1 from public.takeoff_job_campuses where job_id = v_job and status = 'done') then 'failed'
      else 'done' end
  where j.id = v_job;
end $$;

revoke execute on function public.dfp_request_takeoff(uuid, uuid[], text, text, numeric) from public, anon;
grant execute on function public.dfp_request_takeoff(uuid, uuid[], text, text, numeric) to authenticated;
revoke execute on function public.dfp_cancel_takeoff(uuid) from public, anon;
grant execute on function public.dfp_cancel_takeoff(uuid) to authenticated;
revoke execute on function public.dfp_claim_takeoff_campus(int) from public, anon, authenticated;
revoke execute on function public.dfp_update_takeoff_campus(uuid, text, text, jsonb, numeric, text) from public, anon, authenticated;
grant execute on function public.dfp_claim_takeoff_campus(int) to service_role;
grant execute on function public.dfp_update_takeoff_campus(uuid, text, text, jsonb, numeric, text) to service_role;

-- Imagery the runner fetches is kept in its own private bucket, admins only, because provider
-- licences limit who may see it and for how long. Path: <district id>/<job id>/<campus id>/<name>.
insert into storage.buckets (id, name, public) values ('takeoff-imagery', 'takeoff-imagery', false)
on conflict (id) do nothing;
drop policy if exists "takeoff imagery: admin read" on storage.objects;
create policy "takeoff imagery: admin read" on storage.objects for select to authenticated
  using (bucket_id = 'takeoff-imagery' and public.dfp_is_admin());
drop policy if exists "takeoff imagery: admin upload" on storage.objects;
create policy "takeoff imagery: admin upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'takeoff-imagery' and public.dfp_is_admin());
drop policy if exists "takeoff imagery: admin update" on storage.objects;
create policy "takeoff imagery: admin update" on storage.objects for update to authenticated
  using (bucket_id = 'takeoff-imagery' and public.dfp_is_admin()) with check (bucket_id = 'takeoff-imagery' and public.dfp_is_admin());
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
    execute $q$update storage.buckets set file_size_limit = 25000000, allowed_mime_types = array['image/jpeg','image/png','application/json'] where id = 'takeoff-imagery'$q$;
  end if;
end $$;
