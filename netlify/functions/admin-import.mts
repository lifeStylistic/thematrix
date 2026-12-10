import type { Config } from '@netlify/functions';
import { z } from 'zod';
import { caller, handle, HttpError, ok, requireAdmin } from '../../src/server/context';
import { importBundleSchema } from '../../src/schema';
import { inspectionFingerprint, previewImport, resolveBundle, serviceFingerprint, type ImportSnapshot } from '../../src/import/diff';

// Shared by the admin dashboard upload and the Claude CLI (`npm run dfp -- import`).
const input = z.object({ bundle: importBundleSchema, commit: z.boolean() });

export default (req: Request) =>
  handle(async () => {
    const c = await caller(req);
    requireAdmin(c);
    const { bundle, commit } = input.parse(await req.json());
    const snap = await snapshot(c.sb, bundle.district.slug);
    const preview = previewImport(bundle, snap);
    if (!commit) return ok({ preview });
    if (!preview.canCommit) throw new HttpError(400, 'This file has blocking errors; fix them and preview again.');
    const resolved = resolveBundle(bundle, snap);
    const { data, error } = await c.sb.rpc('dfp_commit_import', { p_bundle: resolved, p_actor: 'admin' });
    if (error) throw new HttpError(400, error.message);
    return ok({ preview, result: data });
  });

async function snapshot(sb: import('@supabase/supabase-js').SupabaseClient, slug: string): Promise<ImportSnapshot> {
  const { data: d } = await sb.from('districts').select('id').eq('slug', slug).maybeSingle();
  if (!d) return { districtExists: false, campuses: [], assets: [], inspections: {}, serviceRecords: {} };
  const [c, a, i, s] = await Promise.all([
    sb.from('campuses').select('id, external_key, name, address').eq('district_id', d.id),
    sb.from('assets').select('external_key, campus_id, name, category, existing, components, quantities').eq('district_id', d.id),
    sb.from('inspections').select('*').eq('district_id', d.id),
    sb.from('service_records').select('*').eq('district_id', d.id),
  ]);
  const campuses = (c.data ?? []) as { id: string; external_key: string; name: string; address: string | null }[];
  const keyOf = new Map(campuses.map((x) => [x.id, x.external_key]));
  return {
    districtExists: true,
    campuses: campuses.map((x) => ({ externalKey: x.external_key, name: x.name, address: x.address })),
    assets: ((a.data ?? []) as { external_key: string; campus_id: string; name: string; category: string; existing: Record<string, string | null>; components: { key: string; installedYear: number | null; lifeYears: number | null }[]; quantities: unknown[] }[]).map((x) => ({
      externalKey: x.external_key, campusKey: keyOf.get(x.campus_id) ?? '', name: x.name, category: x.category,
      existing: { manufacturer: x.existing.manufacturer ?? null, productName: x.existing.productName ?? null, colors: x.existing.colors ?? null, texture: x.existing.texture ?? null },
      components: x.components, hasQuantities: x.quantities.length > 0,
    })),
    inspections: Object.fromEntries(((i.data ?? []) as Record<string, unknown>[]).map((r) => [r.natural_key as string, inspectionFingerprint({ condition: r.condition, summary: r.summary, recommendations: r.recommendations, estimates: r.estimates, priorityAdjust: Number(r.priority_adjust) } as never)])),
    serviceRecords: Object.fromEntries(((s.data ?? []) as Record<string, unknown>[]).map((r) => [r.natural_key as string, serviceFingerprint({ description: r.description, cost: r.cost === null ? null : Number(r.cost), performedBy: r.performed_by, workType: r.work_type } as never)])),
  };
}

export const config: Config = { path: '/api/admin-import', method: 'POST' };
