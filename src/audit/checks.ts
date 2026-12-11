/**
 * Data-quality audit for a district plan. Shared by the admin dashboard, the
 * `admin-audit` function and the `/district-facility-planner audit` workflow.
 * It only reports; it never changes data.
 */
import type { District, PlanResult, PriceBook } from '../engine/types';

export interface AuditFinding {
  severity: 'error' | 'warning' | 'info';
  area: 'quantities' | 'pricing' | 'inspections' | 'products' | 'lifecycle' | 'finance';
  message: string;
  assetId?: string;
}

export interface AuditReport {
  complete: boolean;
  checksum: string;
  findings: AuditFinding[];
  counts: { error: number; warning: number; info: number };
}

export function auditPlan(book: PriceBook, district: District, result: PlanResult): AuditReport {
  const f: AuditFinding[] = [];
  for (const a of district.assets) {
    if (a.status === 'retired') continue;
    const usable = a.quantities.filter((q) => q.status !== 'proposed');
    const proposed = a.quantities.filter((q) => q.status === 'proposed');
    if (!usable.length && proposed.length) f.push({ severity: 'warning', area: 'quantities', message: `${a.name}: takeoff quantity awaiting approval, so work cannot be priced yet.`, assetId: a.id });
    else if (!usable.length) f.push({ severity: 'warning', area: 'quantities', message: `${a.name}: no measured quantity, so work cannot be priced.`, assetId: a.id });
    for (const q of a.quantities) if (q.measurement?.measurementStatus === 'estimated' && q.status === 'approved') f.push({ severity: 'info', area: 'quantities', message: `${a.name}: ${q.unit} quantity is estimated from map geometry, not measured from imagery or survey.`, assetId: a.id });
    if (a.existing.manufacturer && !a.existing.mappingApproved) f.push({ severity: 'info', area: 'products', message: `${a.name}: existing product "${a.existing.productName ?? a.existing.manufacturer}" has no approved Tarkett mapping.`, assetId: a.id });
    for (const c of a.components) {
      if (c.lifeYears === null) f.push({ severity: 'warning', area: 'lifecycle', message: `${a.name}: ${c.label} has no life span.`, assetId: a.id });
      else if (c.lifeStatus === 'placeholder') f.push({ severity: 'info', area: 'lifecycle', message: `${a.name}: ${c.label} life of ${c.lifeYears} years is a placeholder, not a confirmed manufacturer value.`, assetId: a.id });
      if (c.installedYear === null) f.push({ severity: 'warning', area: 'lifecycle', message: `${a.name}: ${c.label} has no install year.`, assetId: a.id });
    }
  }
  for (const s of result.assets) {
    if (s.lastInspectedOn === null) f.push({ severity: 'warning', area: 'inspections', message: `${s.name}: never inspected.`, assetId: s.assetId });
    else if (s.stale) f.push({ severity: 'warning', area: 'inspections', message: `${s.name}: last inspection ${s.lastInspectedOn} is ${s.inspectionAgeMonths} months old.`, assetId: s.assetId });
  }
  for (const u of result.unpriced) f.push({ severity: 'warning', area: 'pricing', message: `Unpriced ${u.year} event: ${u.reason}`, assetId: u.assetId });
  if (!book.items.length) f.push({ severity: 'error', area: 'pricing', message: `Price revision ${book.revision} contains no approved prices.` });
  if (result.totals.firstShortfallYear !== null) f.push({ severity: 'info', area: 'finance', message: `Reserve shortfall begins in ${result.totals.firstShortfallYear}.` });
  for (const w of result.warnings) if (w.severity === 'error') f.push({ severity: 'error', area: 'lifecycle', message: w.message, assetId: w.assetId });
  const counts = { error: 0, warning: 0, info: 0 };
  for (const x of f) counts[x.severity]++;
  return { complete: result.totals.complete, checksum: result.checksum, findings: f, counts };
}
