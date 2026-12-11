# Build status — Tarkett Sports District Facility Planner

_Last updated 2026-12-10. Read this first when continuing the build in a new session._

## Done (committed, tested)
- `src/engine/` — canonical, pure calculation engine (units, pricing with size bands and bundles,
  30-year lifecycle, finance with reserves/loans/bonds, rental, priority). The ONLY place calculations live.
  `npm test` → 39 hand-checked engine tests in `tests/engine.test.ts` (fixtures in `tests/fixtures.ts`).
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
- `src/ui/` — React 19 + Vite + Tailwind v4 + Recharts UI: landing, login/magic link/set password,
  district overview (stats, priority list, campus tables, scenario list with rename/duplicate/archive),
  facility detail (components, inspections, service history, planned work; admin edits and record entry),
  scenario builder (products, 30-year timeline with drag + year field + skip + year drill-down, bundles,
  financing, rentals, results charts, save/save-as-copy, conflict and price-revision notices),
  compare 2–5 scenarios, admin (data audit, price revisions draft/validate/publish, products, import with
  preview, access, activity). `/demo/*` = DemoAdapter, `/app/*` = SupabaseAdapter (or a pointer to the demo
  when not configured or `VITE_DFP_DEMO_ONLY=true`).
- `src/export/` — board PDF (jspdf) and Excel (exceljs) from the server's authoritative calculation, stamped with
  date, price revision and checksum. `tests/export.test.ts` reconciles both to the engine.
- `tests/e2e/run.mjs` — Playwright flows on the demo build (14 steps incl. exports, conflict, publish notice).
- `netlify.toml` (demo-only Deploy Previews, SPA rewrite, headers), `.env.example`, root `CLAUDE.md`,
  skill `.claude/skills/district-facility-planner/`, `docs/` (source inventory, import mapping, unresolved inputs).

- Brand (2026-12-10): Tarkett Sports family standards (white pages, logos on white only, Beynon red #B20838,
  FieldTurf green #007E2D, Tarkett gray #58585A, Arial / Arial Black). Theme tokens in `src/styles.css` remap
  brand/slate/red/emerald so pages follow it; official lockup at `public/brand/tarkett-sports-logo.png` and
  `src/export/logo.ts` (from Beynon Brand Kit/beynon-lockup-color.png, never redraw). Chart colours validated for
  colour blindness in `src/ui/format.ts`. Exports and `docs/email-magic-link.html` match.

- District-wide satellite takeoff (2026-12-11): `src/takeoff/` (KML/KMZ reader, ellipsoid areas, OSM first pass,
  Google Earth kit, matching, quantity-schema CSV), Admin → Takeoffs tab, approve/reject on facility pages,
  `dfp takeoff-kit | takeoff | osm-query`. Quantities gain status `proposed` (never priced) and `measurement`
  metadata. Tests in `tests/takeoff.test.ts` and an e2e step. See `docs/takeoff-workflow.md`.
- Takeoff pictures (2026-12-11): 3D and top-down Google Earth views packed in the KMZ are stored with
  each surface's proposed quantities (`measurement.images`) and shown at approval. Private storage
  bucket `takeoff-images` (migration `20261211000004_takeoff_images.sql`, RLS tested in `tests/sql`).

- Automatic takeoff, phase 1 (2026-12-11): queue + background runner + watchdog, Request takeoff on Admin → Takeoffs,
  uploaded/synthetic imagery, OSM campus finding. Measuring (phase 2) not built yet; provider APIs off until licensed.
  See `docs/auto-takeoff.md`.

## Next (in order)
1. Deploy (needs James's approval: Supabase is billable). Create the Netlify site linked to this repo
   (production branch `main`), create the Supabase project, apply migrations, set `SUPABASE_URL` /
   `SUPABASE_ANON_KEY` / `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (Production scope), grant the first
   admin, import Clovis from the private files. Verify the real URL (sign in, scenario, PDF) before claiming success.
2. Collect the Clovis inputs in `docs/unresolved-inputs.md` (approved prices, product mapping). Quantities: run the
   district takeoff (`docs/takeoff-workflow.md`) after the Clovis import, then James approves.
3. Nice to have: live end-to-end test against a staging Supabase; per-district branding; print stylesheet polish.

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
