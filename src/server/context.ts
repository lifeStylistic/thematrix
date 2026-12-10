/**
 * Server helpers for Netlify functions. Every request runs with the CALLER's Supabase JWT,
 * so row-level security applies to the server exactly as to the browser. Prices are always
 * loaded from the published revision in the database; nothing price-related is accepted
 * from the client.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { calculatePlan } from '../engine';
import type { PlanResult, PriceBook } from '../engine/types';
import { toDistrict, toPriceBook, type AssetRow, type CampusRow, type DistrictRow, type InspectionRow, type PriceBookRow, type RentalRow, type ScenarioRow, type ServiceRow, type LastCalc } from '../data/mappers';
import { scenarioBodySchema, toScenario, type ScenarioBody } from '../schema';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function env(name: string): string | undefined {
  const g = globalThis as unknown as { Netlify?: { env: { get(n: string): string | undefined } } };
  return g.Netlify?.env.get(name) ?? process.env[name];
}

export interface Caller {
  sb: SupabaseClient;
  role: 'admin' | 'district';
  districtId: string | null;
}

export async function caller(req: Request): Promise<Caller> {
  const url = env('SUPABASE_URL') ?? env('VITE_SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY') ?? env('VITE_SUPABASE_ANON_KEY');
  if (!url || !anon) throw new HttpError(503, 'The planner database is not configured for this deployment.');
  const auth = req.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) throw new HttpError(401, 'Please sign in.');
  const sb = createClient(url, anon, { auth: { persistSession: false }, global: { headers: { Authorization: auth } } });
  const { data, error } = await sb.rpc('dfp_whoami');
  if (error) throw new HttpError(401, 'Your session has expired. Please sign in again.');
  const w = data as { role: 'admin' | 'district'; district_id: string | null } | null;
  if (!w) throw new HttpError(403, 'This account has not been given access to the planner.');
  return { sb, role: w.role, districtId: w.district_id };
}

export function requireAdmin(c: Caller) {
  if (c.role !== 'admin') throw new HttpError(403, 'Administrators only.');
}

export function ok(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpError) return ok({ error: e.message }, e.status);
    if (e && typeof e === 'object' && 'issues' in e) return ok({ error: 'Invalid input', issues: (e as { issues: unknown }).issues }, 400);
    console.error(e);
    return ok({ error: e instanceof Error ? e.message : 'Unexpected error' }, 500);
  }
}

function must<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new HttpError(500, res.error.message);
  return res.data;
}

export async function loadPublished(sb: SupabaseClient): Promise<PriceBook> {
  const row = must(await sb.from('price_books').select('*').eq('status', 'published').maybeSingle()) as PriceBookRow | null;
  if (!row) throw new HttpError(503, 'No published price book.');
  return toPriceBook(row);
}

export async function loadDistrictById(sb: SupabaseClient, id: string) {
  const d = must(await sb.from('districts').select('*').eq('id', id).maybeSingle()) as DistrictRow | null;
  if (!d) throw new HttpError(404, 'District not found.');
  const [c, a, i, s, r] = await Promise.all([
    sb.from('campuses').select('*').eq('district_id', id),
    sb.from('assets').select('*').eq('district_id', id),
    sb.from('inspections').select('*').eq('district_id', id),
    sb.from('service_records').select('*').eq('district_id', id),
    sb.from('rental_profiles').select('*').eq('district_id', id),
  ]);
  return toDistrict(d, must(c) as CampusRow[], must(a) as AssetRow[], must(i) as InspectionRow[], must(s) as ServiceRow[], must(r) as RentalRow[]);
}

export function lastCalc(result: PlanResult, calculatedAt: string): LastCalc {
  return {
    revision: result.priceRevision,
    priceBookId: result.priceBookId,
    calculatedAt,
    checksum: result.checksum,
    totals: {
      ownership: result.totals.ownershipNominal.base,
      capital: result.totals.capital,
      shortfall: result.totals.cumulativeShortfall,
      requiredContribution: result.totals.requiredLevelContribution,
      unpriced: result.totals.unpricedCount,
      complete: result.totals.complete,
    },
  };
}

/** Run the canonical engine for one scenario body with one consistent price revision. */
export function runPlan(book: PriceBook, district: Awaited<ReturnType<typeof loadDistrictById>>, id: string, name: string, body: ScenarioBody, asOf: string): PlanResult {
  return calculatePlan({ priceBook: book, district, scenario: toScenario(id, district.id, name, scenarioBodySchema.parse(body)), asOf });
}

/** Recalculate every saved scenario against the published revision and record summaries. */
export async function recalcAll(sb: SupabaseClient): Promise<number> {
  const book = await loadPublished(sb);
  const scenarios = must(await sb.from('scenarios').select('*').eq('archived', false)) as ScenarioRow[];
  const byDistrict = new Map<string, ScenarioRow[]>();
  for (const s of scenarios) byDistrict.set(s.district_id, [...(byDistrict.get(s.district_id) ?? []), s]);
  const now = new Date().toISOString();
  let n = 0;
  for (const [districtId, list] of byDistrict) {
    const district = await loadDistrictById(sb, districtId);
    for (const s of list) {
      const parsed = scenarioBodySchema.safeParse(s.body);
      if (!parsed.success) continue;
      const result = runPlan(book, district, s.id, s.name, parsed.data, now.slice(0, 10));
      const { error } = await sb.rpc('dfp_record_calc', { p_id: s.id, p_calc: lastCalc(result, now) });
      if (!error) n++;
    }
  }
  return n;
}
