import type { Config } from '@netlify/functions';
import { z } from 'zod';
import { caller, handle, HttpError, ok, requireAdmin } from '../../src/server/context';
import { kickRunner, runnerSetupGaps } from '../../src/server/takeoffRunner';
import { IMAGERY_SOURCES } from '../../src/takeoff/auto/imagery';

const input = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('request'),
    districtId: z.string().uuid(),
    campusIds: z.array(z.string().uuid()).min(1).nullable(),
    imagerySource: z.enum(IMAGERY_SOURCES.map((s) => s.id) as [string, ...string[]]),
    searchArea: z.string().max(300),
    spendCapUsd: z.number().min(0).max(5000),
  }),
  z.object({ kind: z.literal('list'), districtId: z.string().uuid() }),
  z.object({ kind: z.literal('cancel'), jobId: z.string().uuid() }),
]);

/** Admin → Takeoffs → Automatic takeoff: request, list and cancel jobs. Administrators only. */
export default (req: Request) =>
  handle(async () => {
    const c = await caller(req);
    requireAdmin(c);
    const b = input.parse(await req.json());
    if (b.kind === 'list') {
      const jobs = await c.sb.from('takeoff_jobs').select('*').eq('district_id', b.districtId).order('created_at', { ascending: false }).limit(10);
      if (jobs.error) throw new HttpError(500, jobs.error.message);
      const ids = (jobs.data ?? []).map((j: { id: string }) => j.id);
      const rows = ids.length ? await c.sb.from('takeoff_job_campuses').select('*').in('job_id', ids) : { data: [], error: null };
      if (rows.error) throw new HttpError(500, rows.error.message);
      return ok({ jobs: jobs.data, campuses: rows.data, setupGaps: runnerSetupGaps() });
    }
    if (b.kind === 'cancel') {
      const { error } = await c.sb.rpc('dfp_cancel_takeoff', { p_job: b.jobId });
      if (error) throw new HttpError(400, error.message);
      return ok({ cancelled: true });
    }
    const gaps = runnerSetupGaps();
    if (gaps.length) throw new HttpError(503, `The takeoff runner is not set up on this deployment yet (missing ${gaps.join(', ')}).`);
    const { data, error } = await c.sb.rpc('dfp_request_takeoff', { p_district: b.districtId, p_campuses: b.campusIds, p_imagery_source: b.imagerySource, p_search_area: b.searchArea, p_spend_cap: b.spendCapUsd });
    if (error) throw new HttpError(error.code === '23505' ? 409 : 400, error.message);
    const started = await kickRunner(new URL(req.url).origin);
    return ok({ jobId: data, started });
  });

export const config: Config = { path: '/api/takeoff-request', method: 'POST' };
