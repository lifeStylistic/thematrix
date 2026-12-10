/**
 * Shared shape for board exports. Both the PDF and the Excel workbook are built from ONE
 * PlanResult (normally the server's authoritative calculation), so they always match the
 * app and each other. Every export carries the snapshot date, price revision and checksum.
 */
import type { District, PlanResult, PriceBook } from '../engine/types';
import type { ScenarioBody } from '../schema';

export interface ExportInput {
  result: PlanResult;
  district: District;
  book: Pick<PriceBook, 'scopes' | 'products' | 'revision' | 'publishedAt' | 'synthetic'>;
  scenarioName: string;
  body: ScenarioBody;
  /** ISO timestamp of the calculation the export is built from. */
  calculatedAt: string;
}

export function stamp(x: ExportInput): string {
  return `Calculated ${x.calculatedAt.slice(0, 16).replace('T', ' ')} UTC · Price revision ${x.result.priceRevision} (published ${x.book.publishedAt.slice(0, 10)}) · Checksum ${x.result.checksum}`;
}

export function fileBase(x: ExportInput): string {
  const clean = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60);
  return `${clean(x.district.name)}_${clean(x.scenarioName)}_${x.calculatedAt.slice(0, 10)}`;
}

export const assetName = (x: ExportInput, id: string) => x.district.assets.find((a) => a.id === id)?.name ?? id;
export const campusName = (x: ExportInput, id: string) => x.district.campuses.find((c) => c.id === id)?.name ?? id;
export const scopeLabel = (x: ExportInput, id: string) => x.book.scopes.find((s) => s.id === id)?.label ?? id;

export function eventCost(r: PlanResult, key: string): number | null {
  const ls = r.lineItems.filter((l) => l.eventKey === key);
  return ls.length ? ls.reduce((s, l) => s + (l.amount?.base ?? 0), 0) : null;
}

/** [label, value, isMoney] */
export function keyFigures(x: ExportInput): [string, number | string | null, boolean][] {
  const t = x.result.totals;
  const rows: [string, number | string | null][] = [
    ['30-year cost of ownership (expected, nominal)', t.ownershipNominal.base],
    ['Planning range: low', t.ownershipNominal.low],
    ['Planning range: high', t.ownershipNominal.high],
    ['In today’s dollars (constant)', t.ownershipConstant],
    ['Present value', t.ownershipPresentValue],
    ['Capital projects', t.capital],
    ['Maintenance', t.maintenance],
    ['Operating', t.operating],
    ['Allowances (design, contingency, etc.)', t.allowance],
    ['Debt interest', t.debtInterest],
    ['Financing fees', t.financingFees],
    ['Grants and other funding counted', t.fundingSources],
    ['Net rental income', t.rentalNet],
    ['Cumulative shortfall', t.cumulativeShortfall],
    ['First shortfall year', t.firstShortfallYear ?? 'None'],
    ['Level annual contribution to avoid shortfalls', t.requiredLevelContribution],
    ['Ending reserve', t.endingReserve],
    ['Debt still owed after the horizon', t.outstandingDebtAfterHorizon],
    ['Unpriced planned events', t.unpricedCount],
  ];
  const notMoney = new Set(['First shortfall year', 'Unpriced planned events']);
  return rows.map(([k, v]) => [k, v, typeof v === 'number' && !notMoney.has(k)]);
}

export const DISCLAIMER = 'Planning estimates from the published Tarkett Sports price revision, escalated to the year of work. Not a quotation. Unpriced work is listed separately and is not included in totals.';
