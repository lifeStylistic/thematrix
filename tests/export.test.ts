import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { calculatePlan } from '../src/engine';
import { toScenario } from '../src/schema';
import { demoDistrict, demoPriceBook, demoScenarioBodies } from '../src/demo/demoData';
import { buildWorkbook } from '../src/export/excel';
import { buildPdf } from '../src/export/pdf';
import type { ExportInput } from '../src/export/model';

function input(i: number): ExportInput {
  const { name, body } = demoScenarioBodies()[i]!;
  const result = calculatePlan({ priceBook: demoPriceBook, district: demoDistrict, scenario: toScenario(`s${i}`, demoDistrict.id, name, body), asOf: '2026-12-10' });
  return { result, district: demoDistrict, book: demoPriceBook, scenarioName: name, body, calculatedAt: '2026-12-10T12:00:00.000Z' };
}

describe('board exports come from the same engine result', () => {
  it('Excel yearly totals and line items reconcile to the engine to the cent', async () => {
    const x = input(1);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(x)).buffer as ArrayBuffer);
    const years = wb.getWorksheet('Years')!;
    let total = 0;
    years.eachRow((row, n) => {
      if (n > 1) total += Number(row.getCell(6).value);
    });
    expect(total).toBeCloseTo(x.result.totals.ownershipNominal.base, 2);
    const lines = wb.getWorksheet('Line items')!;
    let lineSum = 0;
    lines.eachRow((row, n) => {
      if (n > 1) lineSum += Number(row.getCell(10).value ?? 0);
    });
    expect(lineSum).toBeCloseTo(x.result.lineItems.reduce((s, l) => s + (l.amount?.base ?? 0), 0), 2);
    const summary = wb.getWorksheet('Summary')!;
    const cells: unknown[] = [];
    summary.eachRow((r) => cells.push(r.getCell(1).value, r.getCell(2).value));
    expect(cells).toContain(x.result.checksum);
    expect(cells.some((c) => typeof c === 'string' && c.includes('DEMONSTRATION ONLY'))).toBe(true);
    expect(years.getRow(2).getCell(2).numFmt).toContain('$');
  });

  it('PDF is a valid file stamped with revision and checksum', () => {
    const x = input(0);
    const bytes = buildPdf(x);
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text).toContain(x.result.checksum);
    expect(text).toContain(`Price revision ${x.result.priceRevision}`);
    expect(text).toContain('DEMONSTRATION ONLY');
  });

  it('marks incomplete estimates in both exports', async () => {
    const x = input(0);
    const district = structuredClone(demoDistrict);
    district.assets[0]!.quantities = [];
    const result = calculatePlan({ priceBook: demoPriceBook, district, scenario: toScenario('s', district.id, 'x', x.body), asOf: '2026-12-10' });
    expect(result.totals.complete).toBe(false);
    const y = { ...x, district, result };
    expect(new TextDecoder('latin1').decode(buildPdf(y))).toContain('INCOMPLETE ESTIMATE');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildWorkbook(y)).buffer as ArrayBuffer);
    expect(wb.getWorksheet('Unpriced')!.rowCount).toBe(result.unpriced.length + 1);
  });
});
