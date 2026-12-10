# Build status — Tarkett Sports District Facility Planner

_Last updated 2026-12-10. Read this first when continuing the build in a new session._

## Done (committed, tested)
- `src/engine/` — canonical, pure calculation engine (units, pricing with size bands and bundles,
  30-year lifecycle, finance with reserves/loans/bonds, rental, priority). The ONLY place calculations live.
  `npm test` → 39 hand-checked tests in `tests/engine.test.ts` (fixtures in `tests/fixtures.ts`).
- `src/schema/` — zod validation for price books, catalog, scenarios, import bundles.
- `src/import/` — workbook reader (fflate) + facility-matrix importer + import preview/diff.
- `src/catalog/productionSeed.ts` — production work scopes and two unapproved Beynon products. No prices.
- `supabase/migrations/` — schema, RLS, RPCs (scenario versioning/conflicts, price publishing,
  idempotent imports, access grants), private storage. `PG_RUNAS=postgres tests/sql/run.sh` → ALL SQL TESTS PASSED.
- `src/demo/demoData.ts` — SYNTHETIC "Northfield Unified" demo district + price book (clearly labeled, never production).
- `src/data/` — `DataAdapter` interface, `DemoAdapter` (localStorage), `SupabaseAdapter` (live).
- `src/server/context.ts` + `netlify/functions/*.mts` — calculate, admin-import, admin-pricing
  (publish → recalculates all saved scenarios), admin-catalog, admin-records, admin-audit.
- `src/audit/checks.ts` — data-quality audit.
- `scripts/dfp.ts` — CLI (`npm run dfp -- parse|import-sql|preview|import|validate-pricing|publish-pricing|audit|seed-sql`).

## Next (in order)
1. UI (React 19 + Vite + Tailwind v4 + Recharts): `index.html`, `src/main.tsx`, `vite.config.ts`;
   landing/login, district overview, facility detail, scenario builder (products, year moves with
   accessible fields + drag, bundles, financing, rental), 30-year timeline with filters and drill-down,
   charts, compare ≥3 scenarios, save/rename/duplicate, conflict + price-revision notices,
   admin dashboard, demo mode at `/demo` (and for Deploy Previews / no DB configured).
2. Exports: board-ready PDF (jspdf) and Excel (exceljs) from the same engine result, with snapshot date,
   price revision and checksum.
3. Skill `.claude/skills/district-facility-planner/SKILL.md` (workflows: build, onboard, update-inspections,
   update-pricing, update, audit, deploy) + references; root `CLAUDE.md`; docs (source inventory,
   import mapping, unresolved inputs).
4. `netlify.toml` (build `npm run build`, publish `dist`, functions `netlify/functions`, SPA redirect),
   `.env.example` with placeholders only; Playwright browser tests (`tests/e2e/run.mjs`).
5. Deploy: create the Netlify project, link to this repo (production branch `main`) in the Netlify UI,
   create the Supabase project (needs owner approval — billable), apply migrations, set
   `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`,
   grant admin access, import Clovis from the private source files. Verify the real URL before claiming success.

## Rules that must hold
- Never invent production pricing, quantities, product specs or demand forecasts. Blank ≠ zero.
- No secrets, internal margins or confidential source files in the repo or frontend bundle.
  Clovis source workbooks stay out of git (`private/`, `source-files/` are ignored).
- Server calculations take only scenario choices; prices always come from the published revision.
- 2023 inspections are historical, not current; inspection costs are not current quotations;
  life spans in the workbook are placeholders, not manufacturer requirements.

## Known source-data gaps (Clovis USD)
No surface areas/quantities, no addresses, no resurfacing prices, placeholder life spans,
all inspections dated 2023-06-23 (stale), unmapped competitor products. See the importer's issue list
(`npm run dfp -- parse <file.xlsx>`).
