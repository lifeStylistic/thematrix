/**
 * dfp — the Claude Code / terminal side of the planner. Uses the SAME modules as the app:
 * the facility-matrix parser, the zod schemas, the import preview and the calculation engine.
 * Writes go through the SAME server endpoints (or the same SQL RPC) as the admin dashboard.
 *
 *   npm run dfp -- parse <file.xlsx> --district <slug> [--name "<District name>"] [--out bundle.json]
 *   npm run dfp -- preview <file.xlsx|bundle.json> --district <slug>        (API, admin login)
 *   npm run dfp -- import <file.xlsx|bundle.json> --district <slug> --commit (API, admin login)
 *   npm run dfp -- import-sql <bundle.json>      → SQL calling dfp_commit_import (for Supabase MCP)
 *   npm run dfp -- validate-pricing <content.json>
 *   npm run dfp -- publish-pricing <content.json> --summary "<what changed>"  (API, admin login)
 *   npm run dfp -- audit <district-slug> [--scenario <id>]                    (API, admin login)
 *   npm run dfp -- seed-sql                        → production catalog + initial revision SQL
 *
 * District-wide satellite takeoff (Google Earth). Works from a parsed bundle or workbook, offline:
 *   npm run dfp -- osm-query --area "Clovis; Fresno" --state California → Overpass query (run it where the network allows)
 *   npm run dfp -- takeoff-kit <bundle.json|file.xlsx> [--district <slug>] [--osm overpass.json] --out kit.kml
 *   npm run dfp -- takeoff <measured.kmz|.kml> <bundle.json|file.xlsx> [--district <slug>] [--csv out.csv] [--json out.json]
 * Quantities from `takeoff` are PROPOSED. Save and approve them in Admin → Takeoffs on the site.
 *
 * API commands read DFP_URL, DFP_SUPABASE_URL, DFP_SUPABASE_ANON_KEY, DFP_ADMIN_EMAIL and
 * DFP_ADMIN_PASSWORD from the environment (.env, never committed).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseFacilityMatrix } from '../src/import/facilityMatrix';
import { readXlsx, sha256Hex } from '../src/import/xlsx';
import { importBundleSchema, priceBookContentSchema, validatePriceBook, type ImportBundle } from '../src/schema';
import { initialPriceBookContent, productionProducts, productionScopes } from '../src/catalog/productionSeed';
import type { Asset, Campus } from '../src/engine/types';
import { buildKitKml } from '../src/takeoff/kit';
import { readKmlFile } from '../src/takeoff/kml';
import { matchOsm, overpassQuery, parseSearchArea } from '../src/takeoff/osm';
import { CATEGORY_LABELS, runTakeoff, takeoffCsv } from '../src/takeoff/takeoff';

/** Campuses and surfaces from an import bundle, keyed by their external keys. */
function bundleDistrict(b: ImportBundle): { campuses: Campus[]; assets: Asset[] } {
  return {
    campuses: b.campuses.map((c) => ({ id: c.externalKey, name: c.name })),
    assets: b.assets.map((a) => ({ id: a.externalKey, campusId: a.campusKey, name: a.name, category: a.category, quantities: a.quantities, existing: { manufacturer: a.existing.manufacturer, productName: a.existing.productName, mappedProductId: null, mappingApproved: false }, components: [], status: 'active' as const })),
  };
}
const todayIso = () => new Date().toISOString().slice(0, 10);

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const has = (name: string) => args.includes(`--${name}`);

function sqlLiteral(v: unknown): string {
  return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
}

async function loadBundle(path: string): Promise<ImportBundle> {
  if (path.endsWith('.json')) return importBundleSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  if (path.toLowerCase().endsWith('.xls')) throw new Error('Legacy .xls files are not imported. Save as .xlsx, or keep the .xls for provenance only.');
  const buf = new Uint8Array(readFileSync(path));
  const slug = flag('district');
  if (!slug) throw new Error('--district <slug> is required');
  const bundle = parseFacilityMatrix(readXlsx(buf), { fileName: basename(path), sha256: await sha256Hex(buf), districtSlug: slug, districtName: flag('name') });
  return importBundleSchema.parse(bundle);
}

async function api(path: string, body: unknown): Promise<unknown> {
  const url = process.env.DFP_URL;
  const sbUrl = process.env.DFP_SUPABASE_URL;
  const anon = process.env.DFP_SUPABASE_ANON_KEY;
  const email = process.env.DFP_ADMIN_EMAIL;
  const password = process.env.DFP_ADMIN_PASSWORD;
  if (!url || !sbUrl || !anon || !email || !password) throw new Error('Set DFP_URL, DFP_SUPABASE_URL, DFP_SUPABASE_ANON_KEY, DFP_ADMIN_EMAIL, DFP_ADMIN_PASSWORD in .env (never commit it).');
  const { createClient } = await import('@supabase/supabase-js');
  const sb = createClient(sbUrl, anon, { auth: { persistSession: false } });
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`Admin sign-in failed: ${error?.message}`);
  const res = await fetch(`${url.replace(/\/$/, '')}/api/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session.access_token}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} failed (${res.status}): ${JSON.stringify(json)}`);
  return json;
}

function summarizeIssues(b: ImportBundle) {
  const by = (s: string) => b.issues.filter((i) => i.severity === s);
  console.error(`\n${b.district.name}: ${b.campuses.length} campuses, ${b.assets.length} facilities, ${b.inspections.length} inspections, ${b.serviceRecords.length} service records`);
  console.error(`Issues: ${by('error').length} errors, ${by('warning').length} warnings, ${by('info').length} notes`);
  for (const i of [...by('error'), ...by('warning')]) console.error(`  [${i.severity}] ${i.message}${i.ref ? ` (${i.ref})` : ''}`);
  for (const n of b.source.notes) console.error(`  note: ${n}`);
}

async function main() {
  switch (cmd) {
    case 'parse': {
      const b = await loadBundle(args[1]!);
      summarizeIssues(b);
      const out = flag('out');
      if (out) writeFileSync(out, JSON.stringify(b, null, 2));
      else console.log(JSON.stringify(b, null, 2));
      break;
    }
    case 'import-sql': {
      const b = await loadBundle(args[1]!);
      console.log(`select public.dfp_commit_import(${sqlLiteral(b)}, 'claude-cli');`);
      break;
    }
    case 'preview':
    case 'import': {
      const b = await loadBundle(args[1]!);
      summarizeIssues(b);
      const commit = cmd === 'import' && has('commit');
      const result = await api('admin-import', { bundle: b, commit });
      console.log(JSON.stringify(result, null, 2));
      if (cmd === 'import' && !commit) console.error('\nPreview only. Re-run with --commit to apply.');
      break;
    }
    case 'validate-pricing': {
      const content = priceBookContentSchema.parse(JSON.parse(readFileSync(args[1]!, 'utf8')));
      const errs = validatePriceBook({ ...content, products: productionProducts, scopes: productionScopes } as never);
      if (errs.length) {
        console.error(errs.join('\n'));
        process.exit(1);
      }
      console.error(`OK: ${content.items.length} prices, ${content.bundleRules.length} bundle rules. (Checked against the seed catalog; the server re-checks against the live catalog.)`);
      break;
    }
    case 'publish-pricing': {
      const content = priceBookContentSchema.parse(JSON.parse(readFileSync(args[1]!, 'utf8')));
      const summary = flag('summary');
      if (!summary) throw new Error('--summary "<what changed>" is required');
      console.log(JSON.stringify(await api('admin-pricing', { action: 'publish-content', content, summary }), null, 2));
      break;
    }
    case 'audit': {
      console.log(JSON.stringify(await api('admin-audit', { district: args[1], scenarioId: flag('scenario') ?? null }), null, 2));
      break;
    }
    case 'seed-sql': {
      const lines = ['-- Generated by `npm run dfp -- seed-sql`. Production catalog vocabulary; no prices or lives.'];
      for (const s of productionScopes) lines.push(`insert into public.work_scopes (id, data) values ('${s.id}', ${sqlLiteral(s)}) on conflict (id) do nothing;`);
      for (const p of productionProducts) lines.push(`insert into public.products (id, data) values ('${p.id}', ${sqlLiteral(p)}) on conflict (id) do nothing;`);
      lines.push(`do $$ declare d uuid; begin
  if not exists (select 1 from public.price_books where status = 'published') then
    insert into public.price_books (status, content, notes) values ('draft', ${sqlLiteral(initialPriceBookContent)}, 'Initial empty revision') returning id into d;
    perform public.dfp_publish_price_book(d, '{"summary":"Initial revision: catalog vocabulary only, no approved prices."}'::jsonb);
  end if;
end $$;`);
      console.log(lines.join('\n'));
      break;
    }
    case 'osm-query': {
      const area = parseSearchArea(flag('area') ?? '', flag('state'));
      if (!area) throw new Error('--area "Town; Town" or --area "south,west,north,east" is required');
      console.log(overpassQuery(area));
      break;
    }
    case 'takeoff-kit': {
      const b = await loadBundle(args[1]!);
      const d = bundleDistrict(b);
      const osmPath = flag('osm');
      const osm = osmPath ? matchOsm(d.campuses, JSON.parse(readFileSync(osmPath, 'utf8'))) : null;
      if (osm) console.error(`OpenStreetMap: ${osm.campuses.filter((c) => c.school).length}/${d.campuses.length} campuses found, ${osm.campuses.reduce((s, c) => s + c.surfaces.length, 0)} surfaces.`);
      const kml = buildKitKml({ districtName: b.district.name, campuses: d.campuses, assets: d.assets, osm, generatedOn: todayIso() });
      const out = flag('out');
      if (out) writeFileSync(out, kml);
      else console.log(kml);
      break;
    }
    case 'takeoff': {
      const kmz = args[1]!;
      const b = await loadBundle(args[2]!);
      const d = bundleDistrict(b);
      const bytes = new Uint8Array(readFileSync(kmz));
      const res = runTakeoff({ district: d, root: readKmlFile(kmz, bytes), sourceDocument: `${basename(kmz)} (sha256 ${(await sha256Hex(bytes)).slice(0, 12)})`, method: 'Google Earth Pro polygons (KML)', measuredOn: todayIso() });
      for (const a of res.assets) console.error(`${a.campusName} · ${a.assetName}: ${a.proposed.map((q) => `${q.value} ${q.unit} (${q.measurement?.measurementStatus})`).join(', ') || 'nothing to add'}  [${a.breakdown.map((x) => `${CATEGORY_LABELS[x.category]} ${x.areaSf}`).join(' + ')}]`);
      console.error(`\n${res.rows.length} outlines, ${res.assets.length} surfaces matched, ${res.assetsMissing.length} surfaces without outlines, ${res.campusesMissing.length} campuses without outlines.`);
      for (const i of res.issues) if (i.severity !== 'info') console.error(`  [${i.severity}] ${i.message}`);
      const csv = flag('csv');
      if (csv) writeFileSync(csv, takeoffCsv(b.district.slug, res, d));
      const json = flag('json');
      if (json) writeFileSync(json, JSON.stringify(res, (k, v) => (k === 'polygon' ? undefined : v), 2));
      console.error('Quantities are PROPOSED. Upload the same KMZ in Admin → Takeoffs to save them, then approve.');
      break;
    }
    default:
      console.error(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
      process.exit(cmd ? 1 : 0);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
