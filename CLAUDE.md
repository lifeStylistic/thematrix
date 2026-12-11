# Tarkett Sports District Facility Planner

A web app where school districts plan 30 years of athletic-surface work (tracks, turf, courts,
gym floors): condition, lifecycle, pricing, bundling, financing, rentals, scenario comparison and
board exports. Administrators (Tarkett Sports) manage prices, products, imports and access.

Read `BUILD_STATUS.md` first for what is done and what is next. The workflow skill is
`.claude/skills/district-facility-planner/SKILL.md`.

## Commands
- `npm run dev` — local app. With no `VITE_SUPABASE_*` set, `/app` points to the demo; `/demo` always works.
- `npm test` — engine + export tests (vitest). `npm run typecheck`. `npm run build`.
- `npm run build && npm run e2e` — Playwright browser tests against the demo build (`E2E_URL=` to test a deployed site, `E2E_SHOTS=dir` for screenshots).
- `PG_RUNAS=postgres tests/sql/run.sh` — SQL/RLS tests against a local Postgres.
- `npm run dfp -- <cmd>` — CLI: parse, preview, import, import-sql, validate-pricing, publish-pricing, audit, seed-sql,
  takeoff-kit, takeoff, osm-query (district-wide Google Earth takeoff, `docs/takeoff-workflow.md`).

## Layout
- `src/engine/` — the ONLY place calculations live (`calculatePlan`). Pure: no I/O, no clock.
- `src/schema/` — zod validation at every trust boundary. `src/import/` — workbook reader + importer + diff.
- `src/data/` — `DataAdapter` with `DemoAdapter` (localStorage, synthetic) and `SupabaseAdapter` (live).
- `src/server/` + `netlify/functions/` — authoritative calculation, imports, price publishing, admin.
- `src/ui/` — React 19 + Tailwind v4 + Recharts. `/demo/*` uses the demo adapter, `/app/*` the live one.
- `src/takeoff/` — district-wide satellite takeoff: KML/KMZ, areas, OSM first pass, kit. Takeoff quantities are `proposed` until approved.
- `src/export/` — board PDF (jspdf) and Excel (exceljs), both built from one `PlanResult`.
- `supabase/migrations/` — schema, RLS, RPCs. `src/demo/demoData.ts` — synthetic Northfield Unified.

## Rules that must hold
- Never invent production prices, quantities, product specs, life spans or demand forecasts. Blank is unknown, never zero.
- No secrets, internal margins or district source files in git or the browser bundle. `private/` and `source-files/` are ignored.
- The UI may calculate locally for speed, but saved results and exports use the server calculation from published prices.
- Inspections are historical; inspection cost estimates are not quotations; workbook life spans are placeholders.
- Deploy Previews run demo-only (`VITE_DFP_DEMO_ONLY=true` in `netlify.toml`).
- Creating the Supabase project is billable and needs James's explicit approval.
