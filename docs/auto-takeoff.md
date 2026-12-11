# Automatic takeoff (server-side)

Scope and decision: [Fully automatic district takeoffs: scope](https://claude.ai/artifact/87eUxJvTYDPNC6KwzQJ93v).
The site measures a district by itself: an administrator requests a takeoff, a background runner
works through the campuses, and results arrive as **proposed** quantities. A person approves every
surface; nothing here approves anything.

## Status (phase 1 of 4)
- Built: queue, Request takeoff (Admin > Takeoffs > Automatic takeoff), background runner, watchdog,
  imagery sources (uploaded orthophoto, synthetic test image), campus finding through OpenStreetMap.
- A request finds each campus and stores its imagery, then the campus waits at "Finding surfaces".
- Phase 2: measuring (Claude detect, geometry fit, checks, Claude verify), validated against the
  Clovis hand takeoff (`/mnt/project-files/takeoff/clovis/clovis-takeoff.csv`, track and turf within 2%,
  field-event pieces within 5%, court counts exact). Phase 3: live proposed lines + pictures. Phase 4: audit.
- Provider APIs (Nearmap, Vexcel) stay switched off: their standard terms forbid automated
  measurement. Google imagery is forbidden for this outright.

## How it runs
1. `POST /api/takeoff-request` (`kind: request`, admin JWT) calls `dfp_request_takeoff`: one
   `takeoff_jobs` row, one `takeoff_job_campuses` row per campus, one open job per district.
2. It starts `takeoff-run-background` (Netlify background function, 15-minute limit) with the
   shared secret. The runner claims one campus at a time (`dfp_claim_takeoff_campus`, 14-minute
   lease, `for update skip locked`), runs its steps, saves after each (`dfp_update_takeoff_campus`),
   and after about 12 minutes hands unfinished work back and starts a fresh run.
3. `takeoff-watchdog` (scheduled every 5 minutes, 30-second limit) restarts the runner when a
   campus is queued or its lease ran out. A campus that fails 3 runs is marked failed.
4. Statuses: `waiting` means it needs something (imagery not licensed or not uploaded, the
   spending cap, or the next build phase), never an error.

Code: `src/takeoff/auto/` (pure: imagery math and sources, runner steps), `src/server/takeoffRunner.ts`
(service client, deps), `netlify/functions/takeoff-*.mts`, migration `20261211000005_takeoff_jobs.sql`.
Tests: `tests/autoTakeoff.test.ts`, `tests/sql/rls_test.sql`.

## Setup (Netlify, production scope, server only)
- `SUPABASE_SERVICE_ROLE_KEY`: the runner works without a user session. Never a `VITE_` variable.
- `TAKEOFF_RUNNER_SECRET`: any long random string; only our functions can start the runner.
- Apply the migration to the live project.

## Imagery
- **Uploaded**: a north-up PNG or JPEG in Web Mercator (EPSG:3857) up to 25 MB, with its outer
  edges in lon/lat, capture date and owner, stored in the private `takeoff-imagery` bucket
  (`<district>/uploads/`, index in `index.json`). The newest image that covers a campus is used.
  Only imagery the district or county lets us measure from.
- **Synthetic test image**: a made-up campus with a standard 400 m track (lanes 4,185 m²); for tests only.
- Every stored image keeps its source, capture date, ground resolution and attribution.
