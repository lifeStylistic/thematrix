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
 * API commands read DFP_URL, DFP_SUPABASE_URL, DFP_SUPABASE_ANON_KEY, DFP_ADMIN_EMAIL and
 * DFP_ADMIN_PASSWORD from the environment (.env, never committed).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseFacilityMatrix } from '../src/import/facilityMatrix';
import { readXlsx, sha256Hex } from '../src/import/xlsx';
import { importBundleSchema, priceBookContentSchema, validatePriceBook, type ImportBundle } from '../src/schema';
import { initialPriceBookContent, productionProducts, productionScopes } from '../src/catalog/productionSeed';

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
    default:
      console.error(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
      process.exit(cmd ? 1 : 0);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
