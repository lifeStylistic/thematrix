import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { LOCKUP_PNG, LOCKUP_RATIO } from './logo';
import { assetName, campusName, DISCLAIMER, eventCost, keyFigures, stamp, type ExportInput } from './model';

const usd = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `$${Math.round(v).toLocaleString('en-US')}`);
// Tarkett Sports family brand: Beynon red, Tarkett Sports gray table heads, dark-gray text, light fill.
// Helvetica is jsPDF's built-in equivalent of Arial (same metrics). The page stays white; the logo sits on white only.
const RED: [number, number, number] = [178, 8, 56];
const GRAY: [number, number, number] = [88, 88, 90];
const INK: [number, number, number] = [38, 38, 38];
const MUTED: [number, number, number] = [87, 87, 87];
const FILL: [number, number, number] = [242, 243, 241];
const TOP = 70;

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
      at = TOP + 10;
    }
    doc.setFillColor(...RED).rect(M, at - 8, 7, 7, 'F');
    doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(...INK).text(t, M + 13, at);
    doc.setTextColor(0);
    return at + 8;
  };
  const table = (startY: number, head: string[], body: (string | number)[][], right: number[] = []) =>
    autoTable(doc, {
      startY,
      head: [head],
      body: body.map((row) => row.map((c) => (typeof c === 'number' ? usd(c) : c))),
      margin: { left: M, right: M, bottom: 50, top: TOP },
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 3, textColor: INK, lineColor: [217, 217, 217] },
      headStyles: { fillColor: GRAY, textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: FILL },
      columnStyles: Object.fromEntries(right.map((i) => [i, { halign: 'right' as const }])),
    });

  // ---- cover
  const logoW = 170;
  doc.addImage(LOCKUP_PNG, 'PNG', W - M - logoW, 30, logoW, logoW / LOCKUP_RATIO);
  doc.setFillColor(...RED).rect(M, 34, 8, 8, 'F');
  doc.setTextColor(...RED).setFont('helvetica', 'bold').setFontSize(10).text('DISTRICT FACILITY PLAN', M + 14, 41.5);
  doc.setTextColor(...INK).setFontSize(22).text(x.scenarioName, M, 70);
  doc.setFont('helvetica', 'normal').setFontSize(12).text(`${x.district.name} · ${r.startYear}–${r.endYear} facility plan`, M, 90);
  doc.setFontSize(9).setTextColor(...MUTED).text('Prepared by Beynon Sports | FieldTurf | Tarkett Sports', M, 106);
  doc.setDrawColor(...RED).setLineWidth(1.5).line(M, 116, W - M, 116);
  doc.setTextColor(0);
  let y = 136;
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
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...MUTED).text(doc.splitTextToSize(DISCLAIMER, W - 2 * M), M, y);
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
    if (i > 1) {
      const w = 96;
      doc.addImage(LOCKUP_PNG, 'PNG', W - M - w, 22, w, w / LOCKUP_RATIO);
      doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(...INK).text(`${x.scenarioName} · ${x.district.name}`, M, 40);
    }
    doc.setDrawColor(217, 217, 217).setLineWidth(0.5).line(M, H - 32, W - M, H - 32);
    doc.setFont('helvetica', 'normal').setFontSize(7).setTextColor(...MUTED);
    doc.text(stamp(x), M, H - 20);
    doc.text(`Page ${i} of ${pages}`, W - M, H - 20, { align: 'right' });
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
