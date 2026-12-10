import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { assetName, campusName, DISCLAIMER, eventCost, keyFigures, stamp, type ExportInput } from './model';

const usd = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `$${Math.round(v).toLocaleString('en-US')}`);
const BRAND: [number, number, number] = [11, 57, 84];

/** Board-ready PDF built from one PlanResult. Returns the file bytes. */
export function buildPdf(x: ExportInput): Uint8Array {
  const r = x.result;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;
  const lastY = () => (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? M;
  const heading = (t: string, y?: number) => {
    let at = y ?? lastY() + 26;
    if (at > H - 90) {
      doc.addPage();
      at = M + 10;
    }
    doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(...BRAND).text(t, M, at);
    doc.setTextColor(0);
    return at + 8;
  };
  const table = (startY: number, head: string[], body: (string | number)[][], right: number[] = []) =>
    autoTable(doc, {
      startY,
      head: [head],
      body: body.map((row) => row.map((c) => (typeof c === 'number' ? usd(c) : c))),
      margin: { left: M, right: M, bottom: 50 },
      styles: { fontSize: 8, cellPadding: 3 },
      headStyles: { fillColor: BRAND, textColor: 255 },
      alternateRowStyles: { fillColor: [244, 247, 250] },
      columnStyles: Object.fromEntries(right.map((i) => [i, { halign: 'right' as const }])),
    });

  // ---- cover
  doc.setFillColor(...BRAND).rect(0, 0, W, 92, 'F');
  doc.setTextColor(255).setFont('helvetica', 'bold').setFontSize(20).text(x.scenarioName, M, 44);
  doc.setFont('helvetica', 'normal').setFontSize(12).text(`${x.district.name} · ${r.startYear}–${r.endYear} facility plan`, M, 66);
  doc.setFontSize(9).text('District Facility Planner · Tarkett Sports', W - M, 66, { align: 'right' });
  doc.setTextColor(0);
  let y = 118;
  if (x.district.synthetic || x.book.synthetic) {
    doc.setTextColor(109, 40, 217).setFont('helvetica', 'bold').setFontSize(10).text('DEMONSTRATION ONLY: fictional district and synthetic prices. Not for decisions.', M, y);
    doc.setTextColor(0);
    y += 16;
  }
  if (!r.totals.complete) {
    doc.setTextColor(180, 83, 9).setFont('helvetica', 'bold').setFontSize(10).text(`INCOMPLETE ESTIMATE: ${r.totals.unpricedCount} planned event(s) have no approved price or quantity; totals are understated.`, M, y);
    doc.setTextColor(0);
    y += 16;
  }
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(71, 85, 105).text(doc.splitTextToSize(DISCLAIMER, W - 2 * M), M, y);
  doc.setTextColor(0);
  y += 22;

  heading('Key figures', y + 6);
  table(y + 14, ['Measure', 'Value'], keyFigures(x).map(([k, v, isMoney]) => [k, isMoney ? usd(v as number) : String(v ?? '—')]), [1]);

  // ---- next 10 years of capital work
  const capital = r.events.filter((e) => e.costCategory === 'capital' && e.year < r.startYear + 10);
  table(heading(`Capital projects, ${r.startYear}–${r.startYear + 9}`), ['Year', 'Campus', 'Surface', 'Work', 'Expected cost', 'Notes'],
    capital.map((e) => [String(e.year), campusName(x, e.campusId), assetName(x, e.assetId), e.label.split(' — ')[0]!, e.flags.includes('unpriced') ? 'Unpriced' : (eventCost(r, e.key) ?? 0), e.flags.filter((f) => f !== 'unpriced').join(', ').replace(/_/g, ' ')]), [4]);

  // ---- yearly ledger
  table(heading('Year by year (nominal dollars)'), ['Year', 'Capital', 'Maint.', 'Operating', 'Allow.', 'Total', 'Low–High', 'Debt svc', 'Net rental', 'Funding', 'Contribution', 'Reserve end', 'Shortfall'],
    r.years.map((v) => [String(v.year), v.capital, v.maintenance, v.operating, v.allowance, v.total, `${usd(v.totalLow)}–${usd(v.totalHigh)}`, v.debtService, v.rentalNet, v.fundingSources, v.contribution, v.reserveEnding, v.shortfall]), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

  // ---- surfaces
  table(heading('Surfaces'), ['Priority', 'Campus', 'Surface', 'Condition', 'Last inspected', 'Age / life', 'Next renewal', 'Priced'],
    [...r.assets].sort((a, b) => (a.priorityRank ?? 999) - (b.priorityRank ?? 999)).map((a) => [a.priorityRank ? `#${a.priorityRank}` : '—', campusName(x, a.campusId), a.name, a.condition ?? 'Unknown', `${a.lastInspectedOn ?? 'Never'}${a.stale ? ' (out of date)' : ''}`, `${a.age ?? '—'} / ${a.expectedLife ?? '—'}${a.lifeStatus === 'placeholder' ? ' (placeholder)' : ''}`, String(a.projectedRenewalYear ?? '—'), `${Math.round(a.estimateCompleteness * 100)}%`]));

  if (r.unpriced.length) table(heading('Unpriced work (not in totals)'), ['Year', 'Work', 'Reason'], r.unpriced.map((u) => [String(u.year), u.label, u.reason]));
  if (r.debt.length) table(heading('Loans and bonds'), ['Name', 'Total interest', 'Fees', 'Owed after horizon'], r.debt.map((d) => [d.label, d.totalInterest, d.fees, d.outstandingAfterHorizon]), [1, 2, 3]);
  const f = x.body.financial;
  table(heading('Assumptions'), ['Assumption', 'Value'], [
    ['Planning start year', String(x.body.planningStartYear)],
    ['Opening reserve', usd(f.openingReserve)],
    ['Annual contribution / growth', `${usd(f.annualContribution)} / ${(f.contributionGrowth * 100).toFixed(1)}%`],
    ['Reserve interest', `${(f.reserveReturnRate * 100).toFixed(1)}%`],
    ['General inflation / discount rate', `${(f.inflationRate * 100).toFixed(1)}% / ${(f.discountRate * 100).toFixed(1)}%`],
    ['Funding sources', f.fundingSources.map((s) => `${s.label} ${s.year} ${usd(s.amount)} (${s.status}${s.include || s.status === 'awarded' || s.status === 'received' ? ', counted' : ', not counted'})`).join('; ') || 'None'],
    ['Rental income', x.body.rental.enabled ? `${x.body.rental.case} case${f.applyRentalToReserve ? ', applied to reserve' : ''}` : 'Not included'],
    ['Bundled contracts', x.body.bundles.map((b) => b.name).join('; ') || 'None'],
  ]);
  const ws = r.warnings.filter((w) => w.severity !== 'info');
  if (ws.length) table(heading('Warnings'), ['Severity', 'Message'], ws.map((w) => [w.severity, w.message]));

  // ---- footer on every page
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal').setFontSize(7).setTextColor(100, 116, 139);
    doc.text(stamp(x), M, H - 20);
    doc.text(`Page ${i} of ${pages}`, W - M, H - 20, { align: 'right' });
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
