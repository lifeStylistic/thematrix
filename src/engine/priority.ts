/**
 * Renovation priority — the source workbook's heuristic, kept as the starting method.
 *
 * Workbook (Calc sheet): score = conditionPoints x 100 - remainingLife + priorityAdjust,
 * conditionPoints Good 1 / Fair 2 / Poor 3 / Critical 4 (0 when not inspected),
 * remainingLife = expectedLife - (reportYear - surfaceYear) (blank counts as 0),
 * rank = count of higher scores + count of equal scores at or before this row (stable).
 *
 * Documented change: the app measures age against the scenario's planning start year
 * (`reference: 'planning'`) instead of the year of the latest inspection, so ages are current.
 * `reference: 'workbook'` reproduces the workbook exactly and is used by the audit test.
 */
import { componentBaseline, latestInspection } from './lifecycle';
import type { AssetStatus, Condition, District, PriceBook } from './types';

export const CONDITION_POINTS: Record<Condition, number> = { Good: 1, Fair: 2, Poor: 3, Critical: 4 };
export const STALE_AFTER_MONTHS = 18;

export function monthsBetween(fromIso: string, toIso: string): number {
  const a = new Date(fromIso + (fromIso.length === 10 ? 'T00:00:00Z' : ''));
  const b = new Date(toIso + (toIso.length === 10 ? 'T00:00:00Z' : ''));
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) - (b.getUTCDate() < a.getUTCDate() ? 1 : 0);
}

export function assetStatuses(
  book: PriceBook,
  district: District,
  opts: { planningStartYear: number; asOf: string; reference?: 'planning' | 'workbook' },
): AssetStatus[] {
  const reference = opts.reference ?? 'planning';
  const latestYear = Math.max(0, ...district.inspections.map((i) => Number(i.observedOn.slice(0, 4))));
  const refYear = reference === 'workbook' ? (latestYear || opts.planningStartYear) : opts.planningStartYear;
  const rows: AssetStatus[] = district.assets
    .filter((a) => a.status === 'active')
    .map((asset) => {
      const insp = latestInspection(district, asset.id);
      const lead = asset.components[0];
      const baseline = componentBaseline(book, district, asset);
      const surfaceYear = lead ? baseline[lead.key] ?? null : null;
      const life = lead?.lifeYears ?? null;
      const age = surfaceYear !== null ? refYear - surfaceYear : null;
      const remaining = age !== null && life !== null ? life - age : null;
      const pts = insp?.condition ? CONDITION_POINTS[insp.condition] : 0;
      const score = pts * 100 - (remaining ?? 0) + (insp?.priorityAdjust ?? 0);
      const months = insp ? monthsBetween(insp.observedOn, opts.asOf) : null;
      const recs = district.serviceRecords.filter((r) => r.assetId === asset.id);
      const lastOf = (wt: string) => {
        const ys = recs.filter((r) => r.workType === wt).map((r) => r.year);
        return ys.length ? Math.max(...ys) : null;
      };
      return {
        assetId: asset.id,
        campusId: asset.campusId,
        name: asset.name,
        category: asset.category,
        lastInspectedOn: insp?.observedOn ?? null,
        inspectionAgeMonths: months,
        stale: months === null || months > STALE_AFTER_MONTHS,
        condition: insp?.condition ?? null,
        surfaceYear,
        age,
        expectedLife: life,
        lifeStatus: lead?.lifeStatus ?? 'unknown',
        remainingLife: remaining,
        projectedRenewalYear: surfaceYear !== null && life !== null ? surfaceYear + life : null,
        priorityScore: score,
        priorityRank: null,
        lastRepairYear: lastOf('repair'),
        lastWashRestripeYear: lastOf('wash_restripe'),
        estimateCompleteness: 1,
      };
    });
  rows.forEach((row, i) => {
    const s = row.priorityScore!;
    row.priorityRank = rows.filter((o) => o.priorityScore! > s).length + rows.slice(0, i + 1).filter((o) => o.priorityScore === s).length;
  });
  return rows;
}
