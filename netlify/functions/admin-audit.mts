import type { Config } from '@netlify/functions';
import { z } from 'zod';
import { caller, handle, HttpError, loadDistrictById, loadPublished, ok, requireAdmin, runPlan } from '../../src/server/context';
import { scenarioBodySchema } from '../../src/schema';
import { auditPlan } from '../../src/audit/checks';

// Used by `/district-facility-planner audit` and the admin dashboard.
const input = z.object({ district: z.string(), scenarioId: z.string().uuid().nullable() });

export default (req: Request) =>
  handle(async () => {
    const c = await caller(req);
    requireAdmin(c);
    const { district: slug, scenarioId } = input.parse(await req.json());
    const { data: d } = await c.sb.from('districts').select('id').eq('slug', slug).maybeSingle();
    if (!d) throw new HttpError(404, 'District not found.');
    const [book, district] = await Promise.all([loadPublished(c.sb), loadDistrictById(c.sb, d.id)]);
    let q = c.sb.from('scenarios').select('id, name, body').eq('district_id', d.id).eq('archived', false);
    if (scenarioId) q = q.eq('id', scenarioId);
    const { data: scenarios } = await q;
    const asOf = new Date().toISOString().slice(0, 10);
    const reports = (scenarios ?? []).map((s: { id: string; name: string; body: unknown }) => {
      const result = runPlan(book, district, s.id, s.name, scenarioBodySchema.parse(s.body), asOf);
      return { scenario: s.name, ...auditPlan(book, district, result) };
    });
    return ok({ district: district.name, priceRevision: book.revision, asOf, reports });
  });

export const config: Config = { path: '/api/admin-audit', method: 'POST' };
