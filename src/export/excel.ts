import ExcelJS from 'exceljs';
import { assetName, campusName, DISCLAIMER, eventCost, keyFigures, scopeLabel, stamp, type ExportInput } from './model';

const MONEY = '"$"#,##0;[Red]-"$"#,##0';

/** Excel workbook built from one PlanResult. Values are numbers, not text, so boards can re-sum them. */
export async function buildWorkbook(x: ExportInput): Promise<Uint8Array> {
  const r = x.result;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'District Facility Planner · Tarkett Sports';
  wb.created = new Date(x.calculatedAt);

  const sheet = (name: string, cols: { header: string; key: string; width: number; money?: boolean }[], rows: Record<string, unknown>[]) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width, style: c.money ? { numFmt: MONEY } : {} }));
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B3954' } };
    ws.addRows(rows);
    return ws;
  };

  // Summary
  const s = wb.addWorksheet('Summary');
  s.columns = [{ width: 52 }, { width: 22 }];
  s.addRow([x.scenarioName]).font = { bold: true, size: 16 };
  s.addRow([`${x.district.name} · ${r.startYear}–${r.endYear}`]);
  if (x.district.synthetic || x.book.synthetic) s.addRow(['DEMONSTRATION ONLY: fictional district and synthetic prices.']).font = { bold: true, color: { argb: 'FF6D28D9' } };
  if (!r.totals.complete) s.addRow([`INCOMPLETE ESTIMATE: ${r.totals.unpricedCount} planned event(s) are unpriced; totals are understated.`]).font = { bold: true, color: { argb: 'FFB45309' } };
  s.addRow([DISCLAIMER]).font = { italic: true, color: { argb: 'FF475569' } };
  s.addRow([stamp(x)]).font = { size: 9, color: { argb: 'FF64748B' } };
  s.addRow(['Checksum', r.checksum]);
  s.addRow(['Price revision', r.priceRevision]);
  s.addRow([]);
  for (const [k, v, isMoney] of keyFigures(x)) {
    const row = s.addRow([k, v ?? '']);
    if (isMoney) row.getCell(2).numFmt = MONEY;
  }

  sheet('Years', [
    { header: 'Year', key: 'year', width: 8 }, { header: 'Capital', key: 'capital', width: 14, money: true }, { header: 'Maintenance', key: 'maintenance', width: 14, money: true },
    { header: 'Operating', key: 'operating', width: 12, money: true }, { header: 'Allowances', key: 'allowance', width: 12, money: true }, { header: 'Total (expected)', key: 'total', width: 16, money: true },
    { header: 'Total low', key: 'totalLow', width: 14, money: true }, { header: 'Total high', key: 'totalHigh', width: 14, money: true }, { header: 'Constant dollars', key: 'constantDollars', width: 16, money: true },
    { header: 'Present value', key: 'presentValue', width: 14, money: true }, { header: 'Cumulative', key: 'cumulative', width: 14, money: true }, { header: 'Funding counted', key: 'fundingSources', width: 14, money: true },
    { header: 'Loan proceeds', key: 'loanProceeds', width: 14, money: true }, { header: 'Debt principal', key: 'debtPrincipal', width: 14, money: true }, { header: 'Debt interest', key: 'debtInterest', width: 14, money: true },
    { header: 'Financing fees', key: 'financingFees', width: 14, money: true }, { header: 'Rental gross', key: 'rentalGross', width: 14, money: true }, { header: 'Rental expenses', key: 'rentalExpenses', width: 14, money: true },
    { header: 'Rental net', key: 'rentalNet', width: 12, money: true }, { header: 'Contribution', key: 'contribution', width: 14, money: true }, { header: 'Interest earned', key: 'interestEarned', width: 14, money: true },
    { header: 'Reserve opening', key: 'reserveOpening', width: 15, money: true }, { header: 'Reserve ending', key: 'reserveEnding', width: 15, money: true }, { header: 'Shortfall', key: 'shortfall', width: 12, money: true },
    { header: 'Unpriced events', key: 'unpricedCount', width: 10 },
  ], r.years as unknown as Record<string, unknown>[]);

  sheet('Line items', [
    { header: 'Year', key: 'year', width: 8 }, { header: 'Campus', key: 'campus', width: 26 }, { header: 'Surface', key: 'asset', width: 28 }, { header: 'Line', key: 'label', width: 48 },
    { header: 'Kind', key: 'kind', width: 14 }, { header: 'Category', key: 'costCategory', width: 12 }, { header: 'Quantity', key: 'quantity', width: 10 }, { header: 'Unit', key: 'unit', width: 6 },
    { header: 'Low', key: 'low', width: 13, money: true }, { header: 'Expected', key: 'base', width: 13, money: true }, { header: 'High', key: 'high', width: 13, money: true },
    { header: 'Base-year expected', key: 'baseYear', width: 16, money: true }, { header: 'Bundle', key: 'bundleId', width: 12 }, { header: 'How priced', key: 'explanation', width: 80 },
  ], r.lineItems.map((l) => ({ year: l.year, campus: campusName(x, l.campusId), asset: assetName(x, l.assetId), label: l.label, kind: l.kind, costCategory: l.costCategory, quantity: l.quantity === null ? null : Math.round(l.quantity), unit: l.unit, low: l.amount?.low ?? null, base: l.amount?.base ?? null, high: l.amount?.high ?? null, baseYear: l.baseYearAmount?.base ?? null, bundleId: l.bundleId, explanation: l.explanation.join(' | ') })));

  sheet('Events', [
    { header: 'Year', key: 'year', width: 8 }, { header: 'Due', key: 'dueYear', width: 8 }, { header: 'Campus', key: 'campus', width: 26 }, { header: 'Surface', key: 'asset', width: 28 },
    { header: 'Work scope', key: 'scope', width: 32 }, { header: 'Category', key: 'costCategory', width: 12 }, { header: 'Expected cost', key: 'cost', width: 14, money: true }, { header: 'Flags', key: 'flags', width: 40 }, { header: 'Notes', key: 'notes', width: 80 },
  ], r.events.map((e) => ({ year: e.year, dueYear: e.dueYear, campus: campusName(x, e.campusId), asset: assetName(x, e.assetId), scope: scopeLabel(x, e.scopeId), costCategory: e.costCategory, cost: e.flags.includes('unpriced') ? null : eventCost(r, e.key), flags: e.flags.join(', '), notes: e.notes.join(' ') })));

  sheet('Surfaces', [
    { header: 'Priority', key: 'priorityRank', width: 9 }, { header: 'Campus', key: 'campus', width: 26 }, { header: 'Surface', key: 'name', width: 28 }, { header: 'Category', key: 'category', width: 12 },
    { header: 'Condition', key: 'condition', width: 10 }, { header: 'Last inspected', key: 'lastInspectedOn', width: 14 }, { header: 'Inspection out of date', key: 'stale', width: 12 }, { header: 'Surfaced', key: 'surfaceYear', width: 10 },
    { header: 'Age', key: 'age', width: 6 }, { header: 'Life', key: 'expectedLife', width: 6 }, { header: 'Life status', key: 'lifeStatus', width: 12 }, { header: 'Remaining', key: 'remainingLife', width: 10 },
    { header: 'Next renewal', key: 'projectedRenewalYear', width: 12 }, { header: 'Share priced', key: 'estimateCompleteness', width: 12 },
  ], r.assets.map((a) => ({ ...a, campus: campusName(x, a.campusId), stale: a.stale ? 'Yes' : 'No' })));

  sheet('Unpriced', [{ header: 'Year', key: 'year', width: 8 }, { header: 'Surface', key: 'asset', width: 28 }, { header: 'Work', key: 'label', width: 50 }, { header: 'Reason', key: 'reason', width: 60 }],
    r.unpriced.map((u) => ({ ...u, asset: assetName(x, u.assetId) })));
  const debtRows = r.debt.flatMap((d) => d.rows.map((row) => ({ loan: d.label, ...row })));
  sheet('Debt', [{ header: 'Loan / bond', key: 'loan', width: 30 }, { header: 'Year', key: 'year', width: 8 }, { header: 'Opening', key: 'opening', width: 14, money: true }, { header: 'Principal', key: 'principal', width: 14, money: true }, { header: 'Interest', key: 'interest', width: 14, money: true }, { header: 'Closing', key: 'closing', width: 14, money: true }], debtRows);
  const rentRows = r.rental.flatMap((p) => p.rows.map((row) => ({ profile: p.name, ...row })));
  sheet('Rental', [{ header: 'Profile', key: 'profile', width: 34 }, { header: 'Year', key: 'year', width: 8 }, { header: 'Available hrs', key: 'availableHours', width: 12 }, { header: 'Booked hrs', key: 'bookedHours', width: 12 }, { header: 'Closed wks', key: 'downtimeWeeks', width: 10 }, { header: 'Rate', key: 'rate', width: 10, money: true }, { header: 'Gross', key: 'gross', width: 12, money: true }, { header: 'Expenses', key: 'expenses', width: 12, money: true }, { header: 'Net', key: 'net', width: 12, money: true }], rentRows);
  sheet('Warnings', [{ header: 'Severity', key: 'severity', width: 10 }, { header: 'Code', key: 'code', width: 22 }, { header: 'Message', key: 'message', width: 110 }], r.warnings as unknown as Record<string, unknown>[]);

  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}
