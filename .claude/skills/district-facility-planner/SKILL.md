---
name: district-facility-planner
description: Build, onboard, update and audit the Tarkett Sports District Facility Planner (repo thematrix). Use for importing a district workbook, refreshing inspections, publishing prices, auditing a district plan, or deploying.
---

# District Facility Planner workflows

Read `CLAUDE.md` and `BUILD_STATUS.md` first. All workflows use the same modules as the app:
the importer (`src/import`), schemas (`src/schema`), engine (`src/engine`) and audit (`src/audit`).
Writes go through the admin API (`npm run dfp -- ...`) or the same SQL RPCs, never ad-hoc SQL.

Ground rules for every workflow:
- Never invent prices, quantities, life spans or product specs. Missing stays missing and shows as unpriced.
- District source files stay in `private/` or `source-files/` (git-ignored). Never commit them.
- Show the preview to James before any commit, publish or production change, and wait for his OK.

## build
Continue the app from `BUILD_STATUS.md` "Next". Run `npm run check` and `npm run build && npm run e2e`
before pushing. Update `BUILD_STATUS.md` when a step is done.

## onboard (new district)
1. Put the workbook in `private/<district-slug>/`. Save `.xls` as `.xlsx` first.
2. `npm run dfp -- parse private/<slug>/<file>.xlsx --district <slug> --name "<District name>" --out private/<slug>/bundle.json`
3. Read every issue the parser reports. List missing quantities, addresses, prices and stale inspections for James
   (template: `references/unresolved-inputs.md`).
4. `npm run dfp -- preview private/<slug>/bundle.json --district <slug>` and show James the counts.
5. After his OK: `npm run dfp -- import private/<slug>/bundle.json --district <slug> --commit`.
6. Grant the district login in Admin → Access (or ask James to). Run the audit workflow.

## update-inspections
Same as onboard steps 2–5 with the new workbook. Inspections and service records are append-only:
duplicates are skipped and conflicts keep the existing record. Report conflicts to James.

## update-pricing
1. Get approved prices from James (source document, date, unit, size bands, low/expected/high).
2. Write the price-book content JSON (format: `references/pricing-format.md`) in `private/pricing/`.
3. `npm run dfp -- validate-pricing <file>`; fix every error.
4. Show James the change summary. After his OK: `npm run dfp -- publish-pricing <file> --summary "<what changed>"`.
   Publishing recalculates every saved scenario and shows districts an old → new notice.

## update (district records)
Small edits (a measured quantity, an install year, one inspection) can be made in the app by an
administrator on the facility page. Batch edits go through an import.

## takeoff (district-wide surface quantities from Google Earth)
Follow `docs/takeoff-workflow.md`. In short: Admin → Takeoffs → (optional) Find in OpenStreetMap →
Download Google Earth kit → James measures in Google Earth Pro and saves KMZ → upload → review the
issues → Save as proposed → James approves. Never approve on James's behalf, never type a quantity that
was not measured, and report imagery dates and anything unmatched. Offline: `npm run dfp -- takeoff-kit`
and `npm run dfp -- takeoff` with the parsed bundle. With each surface, save a 3D (tilted) and the
top-down Google Earth view as `<img>` tags in its folder and pack them in the KMZ, so the approver
sees the surface beside its quantities.

## audit
`npm run dfp -- audit <slug>` (or Admin → Data audit). Report errors first, then warnings, grouped by
quantities, pricing, inspections, products, lifecycle and finance, with the checksum.

## deploy
1. `npm run check` and `npm run build && npm run e2e` pass.
2. Netlify: site linked to `lifestylistic/thematrix`, production branch `main`, settings from `netlify.toml`.
3. Supabase (billable, needs James's approval): create the project, apply `supabase/migrations/` in order,
   set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` in Netlify
   scoped to Production. Auth → URL configuration: site URL and `/app` redirect.
4. Grant the first administrator from the Supabase SQL editor (service context):
   `select public.dfp_grant_access('<email>', 'admin', null, 'Tarkett Sports admin');`
   Seed the catalog (`supabase/migrations/..._catalog_seed.sql`), import the district, run the audit.
5. Open the real production URL, sign in, open a scenario and export a PDF before saying it is live.
