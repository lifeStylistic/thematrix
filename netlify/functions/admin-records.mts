import type { Config } from '@netlify/functions';
import { z } from 'zod';
import { caller, handle, HttpError, ok, requireAdmin } from '../../src/server/context';
import { workType } from '../../src/schema';

const unit = z.enum(['SF', 'SY', 'LF', 'EA', 'LS']);
const status = z.enum(['approved', 'placeholder', 'historical', 'synthetic', 'unknown']);
const asset = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  quantities: z.array(z.object({ value: z.number().positive(), unit, status, sourceRef: z.string().optional() })),
  existing: z.object({ manufacturer: z.string().nullable(), productName: z.string().nullable(), mappedProductId: z.string().nullable(), mappingApproved: z.boolean() }),
  components: z.array(z.object({ key: z.string(), label: z.string(), installedYear: z.number().int().nullable(), lifeYears: z.number().positive().nullable(), lifeStatus: status })),
  status: z.enum(['active', 'retired']),
});
const input = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('asset'), asset: asset.passthrough() }),
  z.object({ kind: z.literal('inspection'), districtId: z.string().uuid(), inspection: z.object({ assetId: z.string().uuid(), observedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), inspector: z.string().nullable(), condition: z.enum(['Good', 'Fair', 'Poor', 'Critical']).nullable(), summary: z.string(), recommendations: z.string(), estimates: z.array(z.object({ amount: z.number().nullable(), label: z.string(), workType })), estimateBaseYear: z.number().int(), priorityAdjust: z.number() }) }),
  z.object({ kind: z.literal('service'), districtId: z.string().uuid(), record: z.object({ assetId: z.string().uuid(), year: z.number().int(), date: z.string().nullable(), workType, performedBy: z.string().nullable(), description: z.string(), cost: z.number().nullable() }) }),
  z.object({ kind: z.literal('rental'), districtId: z.string().uuid(), profile: z.object({ id: z.string(), name: z.string().min(1), assetIds: z.array(z.string().uuid()).min(1) }).passthrough() }),
]);

export default (req: Request) =>
  handle(async () => {
    const c = await caller(req);
    requireAdmin(c);
    const b = input.parse(await req.json());
    let res;
    if (b.kind === 'asset') {
      const a = b.asset;
      const { data: cur } = await c.sb.from('assets').select('existing').eq('id', a.id).single();
      res = await c.sb.from('assets').update({
        name: a.name, quantities: a.quantities, components: a.components, status: a.status,
        existing: { ...(cur?.existing ?? {}), manufacturer: a.existing.manufacturer, productName: a.existing.productName },
        mapped_product_id: a.existing.mappedProductId, mapping_approved: a.existing.mappingApproved,
      }).eq('id', a.id);
    } else if (b.kind === 'inspection') {
      const i = b.inspection;
      res = await c.sb.from('inspections').insert({ district_id: b.districtId, asset_id: i.assetId, natural_key: `manual|${i.assetId}|${i.observedOn}|${crypto.randomUUID()}`, observed_on: i.observedOn, inspector: i.inspector, condition: i.condition, summary: i.summary, recommendations: i.recommendations, estimates: i.estimates, estimate_base_year: i.estimateBaseYear, priority_adjust: i.priorityAdjust, source_ref: 'admin dashboard' });
    } else if (b.kind === 'service') {
      const r = b.record;
      res = await c.sb.from('service_records').insert({ district_id: b.districtId, asset_id: r.assetId, natural_key: `manual|${r.assetId}|${r.year}|${crypto.randomUUID()}`, year: r.year, date: r.date, work_type: r.workType, performed_by: r.performedBy, description: r.description, cost: r.cost, source_ref: 'admin dashboard' });
    } else {
      const { id, name, assetIds, ...defaults } = b.profile as { id: string; name: string; assetIds: string[] } & Record<string, unknown>;
      const isUuid = /^[0-9a-f-]{36}$/.test(id);
      res = isUuid
        ? await c.sb.from('rental_profiles').upsert({ id, district_id: b.districtId, name, asset_ids: assetIds, defaults, updated_at: new Date().toISOString() })
        : await c.sb.from('rental_profiles').insert({ district_id: b.districtId, name, asset_ids: assetIds, defaults });
    }
    if (res.error) throw new HttpError(400, res.error.message);
    return ok({ saved: true });
  });

export const config: Config = { path: '/api/admin-records', method: 'POST' };
