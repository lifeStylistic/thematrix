/**
 * Server side of the automatic takeoff (docs/auto-takeoff.md): the service-role database
 * client and the RunnerDeps the background runner uses. Server only: the service key and the
 * runner secret never reach the browser bundle.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Campus } from '../engine/types';
import { fetchOverpass } from '../takeoff/osm';
import { fixtureSource, unlicensedSource, uploadSource, type ImagerySource, type UploadedImage } from '../takeoff/auto/imagery';
import type { CampusJobRow, JobRow, RunnerDeps } from '../takeoff/auto/runner';
import { HttpError } from './context';

export const IMAGERY_BUCKET = 'takeoff-imagery';
export const uploadIndexPath = (districtId: string) => `${districtId}/uploads/index.json`;

export function env(name: string): string | undefined {
  const g = globalThis as unknown as { Netlify?: { env: { get(n: string): string | undefined } } };
  return g.Netlify?.env.get(name) ?? process.env[name];
}

/** What the automatic takeoff still needs on this deployment (empty = ready). */
export function runnerSetupGaps(): string[] {
  const gaps: string[] = [];
  if (!env('SUPABASE_SERVICE_ROLE_KEY')) gaps.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!env('TAKEOFF_RUNNER_SECRET')) gaps.push('TAKEOFF_RUNNER_SECRET');
  return gaps;
}

export function serviceClient(): SupabaseClient {
  const url = env('SUPABASE_URL') ?? env('VITE_SUPABASE_URL');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new HttpError(503, 'The takeoff runner is not configured on this deployment.');
  return createClient(url, key, { auth: { persistSession: false } });
}

/** Only our own functions may start the runner. */
export function checkRunnerSecret(req: Request) {
  const secret = env('TAKEOFF_RUNNER_SECRET');
  if (!secret || req.headers.get('x-takeoff-runner') !== secret) throw new HttpError(401, 'Not allowed.');
}

/** Start the background runner (fire and forget; Netlify answers 202 at once). */
export async function kickRunner(origin: string): Promise<boolean> {
  const secret = env('TAKEOFF_RUNNER_SECRET');
  if (!secret) return false;
  const base = env('URL') ?? origin;
  const res = await fetch(`${base}/.netlify/functions/takeoff-run-background`, { method: 'POST', headers: { 'x-takeoff-runner': secret } }).catch(() => null);
  return !!res && res.status < 300;
}

const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

interface CampusRowDb { id: string; job_id: string; district_id: string; campus_id: string; status: CampusJobRow['status']; step: CampusJobRow['step']; attempts: number; state: CampusJobRow['state']; cost_usd: number | string }
const toRow = (r: CampusRowDb): CampusJobRow => ({ id: r.id, jobId: r.job_id, districtId: r.district_id, campusId: r.campus_id, status: r.status, step: r.step, attempts: r.attempts, state: r.state ?? {}, costUsd: Number(r.cost_usd) });

export function imageryFor(sb: SupabaseClient, sourceId: string, districtId: string): ImagerySource {
  if (sourceId === 'fixture') return fixtureSource();
  if (sourceId === 'nearmap') return unlicensedSource('nearmap', 'Nearmap');
  if (sourceId === 'vexcel') return unlicensedSource('vexcel', 'Vexcel');
  if (sourceId === 'upload') {
    const read = async (path: string) => {
      const { data, error } = await sb.storage.from(IMAGERY_BUCKET).download(path);
      if (error || !data) throw new Error(`Could not read ${path}: ${error?.message ?? 'missing'}`);
      return new Uint8Array(await data.arrayBuffer());
    };
    return {
      id: 'upload',
      estimateCostUsd: () => 0,
      async fetch(bbox) {
        let index: UploadedImage[] = [];
        try { index = JSON.parse(new TextDecoder().decode(await read(uploadIndexPath(districtId)))) as UploadedImage[]; } catch { /* nothing uploaded yet */ }
        return uploadSource(index, read).fetch(bbox);
      },
    };
  }
  return unlicensedSource(sourceId, sourceId);
}

export function supabaseRunnerDeps(sb: SupabaseClient): RunnerDeps {
  const jobs = new Map<string, JobRow>();
  return {
    async claim() {
      const rows = must(await sb.rpc('dfp_claim_takeoff_campus', { p_lease_seconds: 840 })) as CampusRowDb[] | null;
      return rows && rows[0] ? toRow(rows[0]) : null;
    },
    async update(id, u) {
      must(await sb.rpc('dfp_update_takeoff_campus', { p_id: id, p_status: u.status, p_step: u.step, p_state: u.state, p_cost: u.costUsd, p_message: u.message }));
      jobs.clear(); // cost and status changed
    },
    async loadJob(jobId) {
      const hit = jobs.get(jobId);
      if (hit) return hit;
      const j = must(await sb.from('takeoff_jobs').select('*').eq('id', jobId).single()) as { id: string; district_id: string; imagery_source: string; search_area: string | null; spend_cap_usd: number | string; cost_usd: number | string; status: string };
      const row: JobRow = { id: j.id, districtId: j.district_id, imagerySource: j.imagery_source, searchArea: j.search_area, spendCapUsd: Number(j.spend_cap_usd), costUsd: Number(j.cost_usd), status: j.status };
      jobs.set(jobId, row);
      return row;
    },
    async loadCampuses(districtId) {
      return (must(await sb.from('campuses').select('id, name, external_key').eq('district_id', districtId)) ?? []).map((c: { id: string; name: string; external_key: string }): Campus => ({ id: c.id, name: c.name, code: c.external_key }));
    },
    overpass: (q) => fetchOverpass(q),
    imagery: (sourceId, districtId) => imageryFor(sb, sourceId, districtId),
    async saveImagery(path, img) {
      const { error } = await sb.storage.from(IMAGERY_BUCKET).upload(path, new Blob([new Uint8Array(img.bytes)], { type: img.mime }), { contentType: img.mime, upsert: true });
      if (error) throw new Error(`Could not store imagery: ${error.message}`);
    },
    now: () => Date.now(),
  };
}
