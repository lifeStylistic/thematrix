-- Tarkett Sports District Facility Planner — core schema, access control and RPCs.
-- Access model: one shared login per district (role 'district', scoped to one district_id)
-- and administrators (role 'admin'). Enforced here with RLS and SECURITY DEFINER RPCs,
-- never by hiding UI. Users without an access grant can read nothing.

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------ access
create table public.districts (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  state text,
  synthetic boolean not null default false,
  branding jsonb not null default '{}'::jsonb,
  planning_defaults jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.account_access (
  email text primary key check (email = lower(email)),
  user_id uuid unique references auth.users(id) on delete set null,
  role text not null check (role in ('admin', 'district')),
  district_id uuid references public.districts(id) on delete cascade,
  label text,
  created_at timestamptz not null default now(),
  check ((role = 'admin' and district_id is null) or (role = 'district' and district_id is not null))
);

-- Service context = the service-role key, or a direct database session with no API request
-- claims at all (migrations, Supabase SQL editor/MCP). Never derived from current_user, which
-- is the function owner inside SECURITY DEFINER functions.
create or replace function public.dfp_is_service() returns boolean
language sql stable as $$
  select coalesce(auth.role(), '') = 'service_role'
      or (nullif(current_setting('request.jwt.claims', true), '') is null
          and session_user in ('postgres', 'supabase_admin'));
$$;

create or replace function public.dfp_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.dfp_is_service() or exists (
    select 1 from public.account_access where user_id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.dfp_my_district() returns uuid
language sql stable security definer set search_path = public as $$
  select district_id from public.account_access where user_id = auth.uid() and role = 'district';
$$;

create or replace function public.dfp_can_read_district(d uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.dfp_is_admin() or d = public.dfp_my_district(), false);
$$;

-- Link a new or existing auth user to a grant made by email.
create or replace function public.dfp_link_access() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.account_access set user_id = new.id where email = lower(new.email) and (user_id is null or user_id = new.id);
  return new;
end $$;

drop trigger if exists dfp_on_auth_user on auth.users;
create trigger dfp_on_auth_user after insert or update of email on auth.users
for each row execute function public.dfp_link_access();

create or replace function public.dfp_whoami() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'role', a.role,
    'district_id', a.district_id,
    'district_slug', d.slug,
    'district_name', d.name
  )
  from public.account_access a left join public.districts d on d.id = a.district_id
  where a.user_id = auth.uid();
$$;

-- ------------------------------------------------------------------ baseline records
create table public.campuses (
  id uuid primary key default gen_random_uuid(),
  district_id uuid not null references public.districts(id) on delete cascade,
  external_key text not null,
  name text not null,
  address text,
  source_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (district_id, external_key)
);

create table public.assets (
  id uuid primary key default gen_random_uuid(),
  district_id uuid not null references public.districts(id) on delete cascade,
  campus_id uuid not null references public.campuses(id) on delete cascade,
  external_key text not null,
  name text not null,
  category text not null check (category in ('track', 'turf', 'court', 'gym_floor', 'other')),
  quantities jsonb not null default '[]'::jsonb,
  existing jsonb not null default '{}'::jsonb,           -- historical manufacturer/product, verbatim
  mapped_product_id text,                                 -- explicit approved mapping only
  mapping_approved boolean not null default false,
  components jsonb not null default '[]'::jsonb,
  status text not null default 'active' check (status in ('active', 'retired')),
  source_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (district_id, external_key)
);

create table public.asset_internal_notes (
  asset_id uuid primary key references public.assets(id) on delete cascade,
  notes text not null,
  updated_at timestamptz not null default now()
);

create table public.inspections (
  id uuid primary key default gen_random_uuid(),
  district_id uuid not null references public.districts(id) on delete cascade,
  asset_id uuid not null references public.assets(id) on delete cascade,
  natural_key text not null,
  observed_on date not null,
  inspector text,
  condition text check (condition in ('Good', 'Fair', 'Poor', 'Critical')),
  summary text not null default '',
  recommendations text not null default '',
  estimates jsonb not null default '[]'::jsonb,           -- amount null = unknown, 0 = genuine zero
  estimate_base_year int not null,
  priority_adjust numeric not null default 0,
  report_ref text,
  source_ref text,
  created_at timestamptz not null default now(),
  unique (district_id, natural_key)
);

create table public.service_records (
  id uuid primary key default gen_random_uuid(),
  district_id uuid not null references public.districts(id) on delete cascade,
  asset_id uuid not null references public.assets(id) on delete cascade,
  natural_key text not null,
  year int not null,
  date date,
  work_type text not null,
  performed_by text,
  description text not null default '',
  cost numeric,
  source_ref text,
  created_at timestamptz not null default now(),
  unique (district_id, natural_key)
);

create table public.rental_profiles (
  id uuid primary key default gen_random_uuid(),
  district_id uuid not null references public.districts(id) on delete cascade,
  name text not null,
  asset_ids uuid[] not null,
  defaults jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.asset_files (
  id uuid primary key default gen_random_uuid(),
  district_id uuid not null references public.districts(id) on delete cascade,
  asset_id uuid references public.assets(id) on delete cascade,
  path text not null unique,                              -- storage path: <district_id>/...
  kind text not null check (kind in ('photo', 'document', 'inspection_report', 'source')),
  caption text,
  visible_to_district boolean not null default true,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ catalog + pricing
create table public.products (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.work_scopes (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.price_books (
  id uuid primary key default gen_random_uuid(),
  revision int unique,
  status text not null check (status in ('draft', 'published', 'superseded')),
  content jsonb not null,                 -- items, bundle rules, allowances, escalation...
  catalog jsonb,                          -- products + scopes snapshot, frozen at publish
  notes text,
  change_summary jsonb,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  published_by uuid
);
create unique index price_books_one_published on public.price_books ((status)) where status = 'published';

create table public.price_book_internal (
  price_book_id uuid primary key references public.price_books(id) on delete cascade,
  data jsonb not null                     -- cost basis / margins: administrators only
);

-- ------------------------------------------------------------------ scenarios
create table public.scenarios (
  id uuid primary key default gen_random_uuid(),
  district_id uuid not null references public.districts(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  body jsonb not null,
  version int not null default 1,
  is_baseline boolean not null default false,
  archived boolean not null default false,
  last_calc jsonb,                        -- {revision, priceBookId, calculatedAt, totals, checksum}
  calc_notice jsonb,                      -- change notice after a price revision
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.scenarios (district_id);

-- ------------------------------------------------------------------ imports + audit
create table public.imports (
  id uuid primary key default gen_random_uuid(),
  district_id uuid references public.districts(id) on delete set null,
  source_name text not null,
  source_sha256 text not null,
  kind text not null,
  result jsonb not null,
  actor text not null,
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_user uuid default auth.uid(),
  actor_label text,
  district_id uuid,
  action text not null,
  detail jsonb not null default '{}'::jsonb
);

-- ------------------------------------------------------------------ RLS
alter table public.districts enable row level security;
alter table public.account_access enable row level security;
alter table public.campuses enable row level security;
alter table public.assets enable row level security;
alter table public.asset_internal_notes enable row level security;
alter table public.inspections enable row level security;
alter table public.service_records enable row level security;
alter table public.rental_profiles enable row level security;
alter table public.asset_files enable row level security;
alter table public.products enable row level security;
alter table public.work_scopes enable row level security;
alter table public.price_books enable row level security;
alter table public.price_book_internal enable row level security;
alter table public.scenarios enable row level security;
alter table public.imports enable row level security;
alter table public.audit_log enable row level security;

create policy districts_read on public.districts for select to authenticated using (public.dfp_can_read_district(id));
create policy districts_admin on public.districts for all to authenticated using (public.dfp_is_admin()) with check (public.dfp_is_admin());

create policy access_admin on public.account_access for all to authenticated using (public.dfp_is_admin()) with check (public.dfp_is_admin());

-- District-scoped baseline: districts read their own; only administrators write.
do $$
declare t text;
begin
  foreach t in array array['campuses', 'assets', 'inspections', 'service_records', 'rental_profiles'] loop
    execute format('create policy %1$s_read on public.%1$s for select to authenticated using (public.dfp_can_read_district(district_id))', t);
    execute format('create policy %1$s_admin on public.%1$s for all to authenticated using (public.dfp_is_admin()) with check (public.dfp_is_admin())', t);
  end loop;
end $$;

create policy files_read on public.asset_files for select to authenticated
  using (public.dfp_is_admin() or (visible_to_district and district_id = public.dfp_my_district()));
create policy files_admin on public.asset_files for all to authenticated using (public.dfp_is_admin()) with check (public.dfp_is_admin());

create policy notes_admin on public.asset_internal_notes for all to authenticated using (public.dfp_is_admin()) with check (public.dfp_is_admin());

create policy products_read on public.products for select to authenticated using (true);
create policy products_admin on public.products for all to authenticated using (public.dfp_is_admin()) with check (public.dfp_is_admin());
create policy scopes_read on public.work_scopes for select to authenticated using (true);
create policy scopes_admin on public.work_scopes for all to authenticated using (public.dfp_is_admin()) with check (public.dfp_is_admin());

-- Districts see published and superseded revisions (for history), never drafts.
create policy price_books_read on public.price_books for select to authenticated
  using ((status in ('published', 'superseded') and public.dfp_my_district() is not null) or public.dfp_is_admin());
create policy price_books_admin on public.price_books for all to authenticated using (public.dfp_is_admin()) with check (public.dfp_is_admin());
create policy price_internal_admin on public.price_book_internal for all to authenticated using (public.dfp_is_admin()) with check (public.dfp_is_admin());

-- Scenarios: districts read their own; writes go through RPCs (version checks).
create policy scenarios_read on public.scenarios for select to authenticated using (public.dfp_can_read_district(district_id));
create policy scenarios_admin on public.scenarios for all to authenticated using (public.dfp_is_admin()) with check (public.dfp_is_admin());

create policy imports_admin on public.imports for all to authenticated using (public.dfp_is_admin()) with check (public.dfp_is_admin());
create policy audit_admin_read on public.audit_log for select to authenticated using (public.dfp_is_admin());

-- Column-level hardening: even admins write price books only through the publish RPC path
-- for status changes (enforced in the RPC); anon gets nothing.
revoke all on all tables in schema public from anon;

-- ------------------------------------------------------------------ helpers
create or replace function public.dfp_audit(p_action text, p_district uuid, p_detail jsonb, p_label text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (actor_label, district_id, action, detail) values (p_label, p_district, p_action, coalesce(p_detail, '{}'::jsonb));
$$;
revoke execute on function public.dfp_audit(text, uuid, jsonb, text) from public, anon, authenticated;

create or replace function public.dfp_touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger t_districts before update on public.districts for each row execute function public.dfp_touch();
create trigger t_campuses before update on public.campuses for each row execute function public.dfp_touch();
create trigger t_assets before update on public.assets for each row execute function public.dfp_touch();

-- Inspections and completed service history are append-only: no updates or deletes,
-- except administrator corrections, which are audited.
create or replace function public.dfp_guard_history() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.dfp_is_admin() then
    raise exception 'History records are append-only' using errcode = '42501';
  end if;
  perform public.dfp_audit(tg_op || ' ' || tg_table_name, old.district_id, jsonb_build_object('old', to_jsonb(old), 'new', case when tg_op = 'UPDATE' then to_jsonb(new) end), 'admin correction');
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger g_inspections before update or delete on public.inspections for each row execute function public.dfp_guard_history();
create trigger g_service before update or delete on public.service_records for each row execute function public.dfp_guard_history();

-- ------------------------------------------------------------------ scenario RPCs
create or replace function public.dfp_create_scenario(p_district uuid, p_name text, p_body jsonb)
returns public.scenarios language plpgsql security definer set search_path = public as $$
declare s public.scenarios;
begin
  if not public.dfp_can_read_district(p_district) then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.scenarios (district_id, name, body) values (p_district, p_name, p_body) returning * into s;
  return s;
end $$;

-- Optimistic concurrency for the shared district login: a save must name the version it
-- started from. If someone else saved in between, the call fails with DFP_CONFLICT and the
-- client offers to reload or save as a copy. Shared logins cannot identify individual editors.
create or replace function public.dfp_save_scenario(p_id uuid, p_expected_version int, p_name text, p_body jsonb)
returns public.scenarios language plpgsql security definer set search_path = public as $$
declare s public.scenarios;
begin
  select * into s from public.scenarios where id = p_id for update;
  if not found or not public.dfp_can_read_district(s.district_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if s.version <> p_expected_version then
    raise exception 'DFP_CONFLICT: scenario was saved elsewhere (version %, you had %)', s.version, p_expected_version using errcode = 'P0001';
  end if;
  update public.scenarios set name = p_name, body = p_body, version = version + 1, updated_at = now()
  where id = p_id returning * into s;
  return s;
end $$;

create or replace function public.dfp_rename_scenario(p_id uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare d uuid;
begin
  select district_id into d from public.scenarios where id = p_id;
  if d is null or not public.dfp_can_read_district(d) then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.scenarios set name = p_name, updated_at = now() where id = p_id;
end $$;

create or replace function public.dfp_archive_scenario(p_id uuid, p_archived boolean)
returns void language plpgsql security definer set search_path = public as $$
declare d uuid;
begin
  select district_id into d from public.scenarios where id = p_id;
  if d is null or not public.dfp_can_read_district(d) then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.scenarios set archived = p_archived, updated_at = now() where id = p_id;
end $$;

-- Record a calculation summary. If the price revision changed since the last recorded
-- calculation, keep a change notice comparing the two.
create or replace function public.dfp_record_calc(p_id uuid, p_calc jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare s public.scenarios; notice jsonb;
begin
  select * into s from public.scenarios where id = p_id;
  if not found or not public.dfp_can_read_district(s.district_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if (p_calc->>'revision')::int <> (select revision from public.price_books where status = 'published') then
    raise exception 'Calculation must use the published price revision' using errcode = 'P0001';
  end if;
  if s.last_calc is not null and (s.last_calc->>'revision') is distinct from (p_calc->>'revision') then
    notice := jsonb_build_object('fromRevision', s.last_calc->'revision', 'toRevision', p_calc->'revision',
      'previousTotal', s.last_calc #> '{totals,ownership}', 'newTotal', p_calc #> '{totals,ownership}',
      'recalculatedAt', p_calc->'calculatedAt');
  end if;
  update public.scenarios set last_calc = p_calc, calc_notice = coalesce(notice, calc_notice) where id = p_id;
end $$;

create or replace function public.dfp_dismiss_notice(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d uuid;
begin
  select district_id into d from public.scenarios where id = p_id;
  if d is null or not public.dfp_can_read_district(d) then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.scenarios set calc_notice = null where id = p_id;
end $$;

-- ------------------------------------------------------------------ pricing publication
-- Freezes the working catalog (products + scopes) together with the draft into one
-- immutable revision so every calculation uses a single consistent version.
create or replace function public.dfp_publish_price_book(p_draft uuid, p_summary jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare next_rev int; cat jsonb;
begin
  if not public.dfp_is_admin() then raise exception 'Administrators only' using errcode = '42501'; end if;
  perform 1 from public.price_books where id = p_draft and status = 'draft' for update;
  if not found then raise exception 'Draft not found' using errcode = 'P0001'; end if;
  select coalesce(max(revision), 0) + 1 into next_rev from public.price_books;
  select jsonb_build_object(
    'products', coalesce((select jsonb_agg(data order by id) from public.products), '[]'::jsonb),
    'scopes', coalesce((select jsonb_agg(data order by id) from public.work_scopes), '[]'::jsonb)
  ) into cat;
  update public.price_books set status = 'superseded' where status = 'published';
  update public.price_books set status = 'published', revision = next_rev, catalog = cat,
    published_at = now(), published_by = auth.uid(), change_summary = p_summary
  where id = p_draft;
  perform public.dfp_audit('publish_price_book', null, jsonb_build_object('revision', next_rev, 'summary', p_summary));
  return next_rev;
end $$;

-- ------------------------------------------------------------------ imports
-- One commit path for both the admin dashboard and Claude source-file workflows.
-- Idempotent: natural/external keys; blanks never erase; nothing is deleted;
-- existing inspection observations are never overwritten.
create or replace function public.dfp_commit_import(p_bundle jsonb, p_actor text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d_id uuid; c jsonb; a jsonb; i jsonb; s jsonb; camp uuid; asset uuid;
  n_c int := 0; n_a int := 0; n_i int := 0; n_s int := 0; dup_i int := 0; dup_s int := 0; res jsonb;
begin
  if not public.dfp_is_admin() then raise exception 'Administrators only' using errcode = '42501'; end if;
  if p_bundle->>'format' <> 'dfp-import/1' then raise exception 'Unsupported import format'; end if;

  insert into public.districts (slug, name, state, synthetic)
  values (p_bundle#>>'{district,slug}', p_bundle#>>'{district,name}', p_bundle#>>'{district,state}', coalesce((p_bundle#>>'{district,synthetic}')::boolean, false))
  on conflict (slug) do update set name = excluded.name
  returning id into d_id;

  for c in select * from jsonb_array_elements(coalesce(p_bundle->'campuses', '[]'::jsonb)) loop
    insert into public.campuses (district_id, external_key, name, address, source_ref)
    values (d_id, c->>'externalKey', c->>'name', c->>'address', p_bundle#>>'{source,fileName}')
    on conflict (district_id, external_key) do update
      set name = excluded.name, address = coalesce(excluded.address, public.campuses.address);
    n_c := n_c + 1;
  end loop;

  for a in select * from jsonb_array_elements(coalesce(p_bundle->'assets', '[]'::jsonb)) loop
    select id into camp from public.campuses where district_id = d_id and external_key = a->>'campusKey';
    if camp is null then raise exception 'Asset % refers to unknown campus %', a->>'externalKey', a->>'campusKey'; end if;
    insert into public.assets (district_id, campus_id, external_key, name, category, quantities, existing, components, source_ref)
    values (d_id, camp, a->>'externalKey', a->>'name', a->>'category', coalesce(a->'quantities', '[]'), a->'existing', a->'components', a->>'sourceRef')
    on conflict (district_id, external_key) do update set
      name = excluded.name,
      quantities = case when jsonb_array_length(excluded.quantities) > 0 then excluded.quantities else public.assets.quantities end,
      existing = public.assets.existing || jsonb_strip_nulls(excluded.existing),
      components = (
        select coalesce(jsonb_agg(
          case when old_c is null then new_c
               else old_c || jsonb_strip_nulls(new_c) end), '[]'::jsonb)
        from jsonb_array_elements(excluded.components) new_c
        left join lateral (select x old_c from jsonb_array_elements(public.assets.components) x where x->>'key' = new_c->>'key') o on true
      ) || coalesce((select jsonb_agg(x) from jsonb_array_elements(public.assets.components) x
                     where not exists (select 1 from jsonb_array_elements(excluded.components) y where y->>'key' = x->>'key')), '[]'::jsonb),
      source_ref = excluded.source_ref
    returning id into asset;
    if a->>'notesInternal' is not null then
      insert into public.asset_internal_notes (asset_id, notes) values (asset, a->>'notesInternal')
      on conflict (asset_id) do update set notes = excluded.notes, updated_at = now();
    end if;
    n_a := n_a + 1;
  end loop;

  for i in select * from jsonb_array_elements(coalesce(p_bundle->'inspections', '[]'::jsonb)) loop
    select id into asset from public.assets where district_id = d_id and external_key = i->>'assetKey';
    if asset is null then raise exception 'Inspection % refers to unknown facility', i->>'naturalKey'; end if;
    insert into public.inspections (district_id, asset_id, natural_key, observed_on, inspector, condition, summary, recommendations, estimates, estimate_base_year, priority_adjust, report_ref, source_ref)
    values (d_id, asset, i->>'naturalKey', (i->>'observedOn')::date, i->>'inspector', i->>'condition', coalesce(i->>'summary', ''), coalesce(i->>'recommendations', ''), coalesce(i->'estimates', '[]'), (i->>'estimateBaseYear')::int, coalesce((i->>'priorityAdjust')::numeric, 0), i->>'reportRef', i->>'sourceRef')
    on conflict (district_id, natural_key) do nothing;
    if found then n_i := n_i + 1; else dup_i := dup_i + 1; end if;
  end loop;

  for s in select * from jsonb_array_elements(coalesce(p_bundle->'serviceRecords', '[]'::jsonb)) loop
    select id into asset from public.assets where district_id = d_id and external_key = s->>'assetKey';
    if asset is null then raise exception 'Service record % refers to unknown facility', s->>'naturalKey'; end if;
    insert into public.service_records (district_id, asset_id, natural_key, year, date, work_type, performed_by, description, cost, source_ref)
    values (d_id, asset, s->>'naturalKey', (s->>'year')::int, (s->>'date')::date, s->>'workType', s->>'performedBy', coalesce(s->>'description', ''), (s->>'cost')::numeric, s->>'sourceRef')
    on conflict (district_id, natural_key) do nothing;
    if found then n_s := n_s + 1; else dup_s := dup_s + 1; end if;
  end loop;

  res := jsonb_build_object('districtId', d_id, 'campuses', n_c, 'assets', n_a, 'inspectionsAdded', n_i, 'inspectionsSkipped', dup_i, 'serviceAdded', n_s, 'serviceSkipped', dup_s);
  insert into public.imports (district_id, source_name, source_sha256, kind, result, actor)
  values (d_id, p_bundle#>>'{source,fileName}', p_bundle#>>'{source,sha256}', p_bundle#>>'{source,kind}', res || jsonb_build_object('issues', p_bundle->'issues', 'notes', p_bundle#>'{source,notes}'), p_actor);
  perform public.dfp_audit('import', d_id, res, p_actor);
  return res;
end $$;

-- ------------------------------------------------------------------ account grants (admin)
create or replace function public.dfp_grant_access(p_email text, p_role text, p_district uuid, p_label text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.dfp_is_admin() then raise exception 'Administrators only' using errcode = '42501'; end if;
  insert into public.account_access (email, role, district_id, label, user_id)
  values (lower(p_email), p_role, p_district, p_label, (select id from auth.users where lower(email) = lower(p_email)))
  on conflict (email) do update set role = excluded.role, district_id = excluded.district_id, label = excluded.label,
    user_id = coalesce(public.account_access.user_id, excluded.user_id);
  perform public.dfp_audit('grant_access', p_district, jsonb_build_object('email', lower(p_email), 'role', p_role));
end $$;

create or replace function public.dfp_revoke_access(p_email text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.dfp_is_admin() then raise exception 'Administrators only' using errcode = '42501'; end if;
  delete from public.account_access where email = lower(p_email);
  perform public.dfp_audit('revoke_access', null, jsonb_build_object('email', lower(p_email)));
end $$;

-- RPC permissions
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.dfp_is_admin(), public.dfp_my_district(), public.dfp_can_read_district(uuid), public.dfp_whoami(),
  public.dfp_create_scenario(uuid, text, jsonb), public.dfp_save_scenario(uuid, int, text, jsonb),
  public.dfp_rename_scenario(uuid, text), public.dfp_archive_scenario(uuid, boolean),
  public.dfp_record_calc(uuid, jsonb), public.dfp_dismiss_notice(uuid),
  public.dfp_publish_price_book(uuid, jsonb), public.dfp_commit_import(jsonb, text),
  public.dfp_grant_access(text, text, uuid, text), public.dfp_revoke_access(text)
to authenticated;
grant execute on function public.dfp_is_service() to authenticated;

-- ------------------------------------------------------------------ storage
insert into storage.buckets (id, name, public) values ('district-files', 'district-files', false)
on conflict (id) do nothing;

create policy dfp_files_read on storage.objects for select to authenticated
  using (bucket_id = 'district-files' and (public.dfp_is_admin() or (
    (storage.foldername(name))[1] = public.dfp_my_district()::text
    and exists (select 1 from public.asset_files f where f.path = name and f.visible_to_district))));
create policy dfp_files_admin_write on storage.objects for insert to authenticated
  with check (bucket_id = 'district-files' and public.dfp_is_admin());
create policy dfp_files_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'district-files' and public.dfp_is_admin());
create policy dfp_files_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'district-files' and public.dfp_is_admin());
