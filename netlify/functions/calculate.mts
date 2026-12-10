import type { Config } from '@netlify/functions';
import { z } from 'zod';
import { caller, handle, HttpError, lastCalc, loadDistrictById, loadPublished, ok, runPlan } from '../../src/server/context';
import { scenarioBodySchema } from '../../src/schema';

// Authoritative calculation. Accepts only scenario CHOICES (validated, unknown keys stripped);
// prices, discounts and rules always come from the published revision in the database.
const input = z.object({ districtId: z.string().uuid(), scenarioId: z.string().uuid().nullable(), body: scenarioBodySchema, name: z.string().max(120) });

export default (req: Request) =>
  handle(async () => {
    const c = await caller(req);
    const { districtId, scenarioId, body, name } = input.parse(await req.json());
    if (c.role !== 'admin' && c.districtId !== districtId) throw new HttpError(403, 'Not your district.');
    const [book, district] = await Promise.all([loadPublished(c.sb), loadDistrictById(c.sb, districtId)]);
    const calculatedAt = new Date().toISOString();
    const result = runPlan(book, district, scenarioId ?? 'draft', name, body, calculatedAt.slice(0, 10));
    if (scenarioId) await c.sb.rpc('dfp_record_calc', { p_id: scenarioId, p_calc: lastCalc(result, calculatedAt) });
    return ok({ result, calculatedAt, priceRevision: book.revision, publishedAt: book.publishedAt });
  });

export const config: Config = { path: '/api/calculate', method: 'POST' };
