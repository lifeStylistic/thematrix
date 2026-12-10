import { describe, expect, it } from 'vitest';
import {
  assetStatuses,
  calculatePlan,
  constantDollars,
  convertQuantity,
  debtSchedule,
  levelPayment,
  presentValue,
  projectRental,
  realRate,
  requiredContribution,
  simulateReserve,
  workCost,
} from '../src/engine';
import type { Inspection, Loan, RentalProfile } from '../src/engine/types';
import { AS_OF, book, district, item, scenario, track } from './fixtures';

const keys = (r: ReturnType<typeof calculatePlan>, assetId?: string) =>
  r.events.filter((e) => !assetId || e.assetId === assetId).map((e) => `${e.year}:${e.scopeId}`);
const yearTotal = (r: ReturnType<typeof calculatePlan>, y: number) => r.years.find((x) => x.year === y)!.total;

describe('units', () => {
  it('converts SY and SF (1 SY = 9 SF) and refuses invalid conversions', () => {
    expect(convertQuantity(9, 'SF', 'SY')).toBe(1);
    expect(convertQuantity(100, 'SY', 'SF')).toBe(900);
    expect(() => convertQuantity(1, 'LF', 'SF')).toThrow();
    expect(() => convertQuantity(1, 'EA', 'SF')).toThrow();
  });
});

describe('size bands', () => {
  const whole = item({ id: 'w', scopeId: 'x' });
  it('whole mode: the band containing the total prices every unit; boundary belongs to the upper band', () => {
    expect(workCost(whole, 9999)!.cost.base).toBe(49995); // 9,999 x $5
    expect(workCost(whole, 10000)!.cost.base).toBe(40000); // 10,000 x $4
  });
  it('marginal mode: each band prices only its own quantity', () => {
    const marg = item({ id: 'm', scopeId: 'x', tierMode: 'marginal' });
    const c = workCost(marg, 12000)!.cost;
    expect(c.base).toBe(58000); // 10,000 x 5 + 2,000 x 4
    expect(c.low).toBe(46000); // 10,000 x 4 + 2,000 x 3
    expect(c.high).toBe(70000);
  });
  it('quantity below the smallest band is unpriced, not zero', () => {
    const it2 = item({ id: 'm', scopeId: 'x', tiers: [{ minQty: 1000, maxQty: null, unitPrice: { low: 1, base: 1, high: 1 } }] });
    expect(workCost(it2, 500)).toBeNull();
  });
});

describe('standalone pricing', () => {
  it('adds mobilization once, applies minimum to work subtotal, allowances once on the subtotal', () => {
    const b = book({
      items: [item({ id: 'i', scopeId: 'trk-resurface', minimumCharge: 40000 })],
      allowances: [{ key: 'contingency', label: 'Contingency', pct: 0.1, appliesTo: ['capital'], status: 'synthetic' }],
    });
    const r = calculatePlan({ priceBook: b, district: district([track('a', 'c1', { installed: 2020, sf: 6000 })]), scenario: scenario(), asOf: AS_OF });
    // work 30,000 + topup 10,000 + mobilization 5,000 = 45,000; contingency 4,500 → 49,500
    expect(yearTotal(r, 2030)).toBe(49500);
    const lines = r.lineItems.filter((l) => l.year === 2030);
    expect(lines.filter((l) => l.kind === 'mobilization')).toHaveLength(1);
    expect(lines.filter((l) => l.kind === 'allowance')).toHaveLength(1);
  });
  it('escalates exactly once from the price base year', () => {
    const r = calculatePlan({ priceBook: book({ escalationRate: 0.03 }), district: district([track('a', 'c1', { installed: 2018, sf: 6000 })]), scenario: scenario(), asOf: AS_OF });
    // (30,000 + 5,000) x 1.03^2 = 37,131.50
    expect(yearTotal(r, 2028)).toBeCloseTo(37131.5, 2);
  });
});

describe('cross-school bundles', () => {
  const twoTracks = () => district([track('a', 'c1', { installed: 2020, sf: 6000 }), track('b', 'c2', { installed: 2020, sf: 6000 })]);
  it('without a bundle, same-year work is priced separately (no automatic discount)', () => {
    const r = calculatePlan({ priceBook: book(), district: twoTracks(), scenario: scenario(), asOf: AS_OF });
    expect(yearTotal(r, 2030)).toBe(70000); // 2 x (6,000 x $5 + $5,000)
  });
  it('bundle: combined 12,000 SF reaches the $4 band; larger benefit wins without stacking; one shared mobilization', () => {
    const r = calculatePlan({ priceBook: book(), district: twoTracks(), scenario: scenario({ bundles: [{ id: 'B1', name: 'Summer 2030', ruleId: 'br-track', eventKeys: ['a:wear_layer:1', 'b:wear_layer:1'] }] }), asOf: AS_OF });
    // band saving 12,000 > 3% discount 1,800 → 12,000 x 4 = 48,000 + one 5,000 mobilization
    expect(yearTotal(r, 2030)).toBe(53000);
    const perAsset = (id: string) => r.lineItems.filter((l) => l.assetId === id && l.year === 2030).reduce((s, l) => s + l.amount!.base, 0);
    expect(perAsset('a')).toBe(26500);
    expect(perAsset('b')).toBe(26500);
    expect(r.lineItems.filter((l) => l.kind === 'discount')).toHaveLength(0);
  });
  it('stacking only when the rule allows it', () => {
    const b = book();
    b.bundleRules[0]!.allowStacking = true;
    const r = calculatePlan({ priceBook: b, district: twoTracks(), scenario: scenario({ bundles: [{ id: 'B1', name: 'x', ruleId: 'br-track', eventKeys: ['a:wear_layer:1', 'b:wear_layer:1'] }] }), asOf: AS_OF });
    expect(yearTotal(r, 2030)).toBe(51560); // 48,000 x 0.97 + 5,000
  });
  it('rejects members outside the contract year window and prices them individually', () => {
    const d = district([track('a', 'c1', { installed: 2020, sf: 6000 }), track('b', 'c2', { installed: 2021, sf: 6000 })]);
    const r = calculatePlan({ priceBook: book(), district: d, scenario: scenario({ bundles: [{ id: 'B1', name: 'x', ruleId: 'br-track', eventKeys: ['a:wear_layer:1', 'b:wear_layer:1'] }] }), asOf: AS_OF });
    expect(yearTotal(r, 2030)).toBe(35000);
    expect(yearTotal(r, 2031)).toBe(35000);
    expect(r.warnings.some((w) => w.code === 'bundle_member_rejected')).toBe(true);
    expect(r.warnings.some((w) => w.code === 'bundle_too_small')).toBe(true);
  });
  it('rejects ineligible scopes (no invalid combination of unrelated surfaces)', () => {
    const b = book({ items: [item({ id: 'i', scopeId: 'trk-resurface' }), item({ id: 'c', scopeId: 'crt-resurface', unit: 'EA', tiers: [{ minQty: 0, maxQty: null, unitPrice: { low: 9000, base: 10000, high: 11000 } }], mobilization: 0 })] });
    const court = { ...track('c', 'c2', { installed: 2020 }), category: 'court' as const, quantities: [{ value: 2, unit: 'EA' as const, status: 'synthetic' as const }] };
    const d = district([track('a', 'c1', { installed: 2020, sf: 6000 }), track('b', 'c3', { installed: 2020, sf: 6000 }), court]);
    const r = calculatePlan({ priceBook: b, district: d, scenario: scenario({ bundles: [{ id: 'B1', name: 'x', ruleId: 'br-track', eventKeys: ['a:wear_layer:1', 'b:wear_layer:1', 'c:wear_layer:1'] }] }), asOf: AS_OF });
    expect(yearTotal(r, 2030)).toBe(53000 + 20000);
    expect(r.warnings.find((w) => w.code === 'bundle_member_rejected')!.message).toMatch(/not eligible/);
  });
  it('recalculates when a member is removed', () => {
    const r = calculatePlan({ priceBook: book(), district: twoTracks(), scenario: scenario({ bundles: [{ id: 'B1', name: 'x', ruleId: 'br-track', eventKeys: ['a:wear_layer:1'] }] }), asOf: AS_OF });
    expect(yearTotal(r, 2030)).toBe(70000);
  });
});

describe('life-cycle', () => {
  it('repeats renewals every life cycle and stops at the 30-year boundary', () => {
    const r = calculatePlan({ priceBook: book(), district: district([track('a', 'c1', { installed: 2020, sf: 6000 })]), scenario: scenario(), asOf: AS_OF });
    expect(r.startYear).toBe(2026);
    expect(r.endYear).toBe(2055);
    expect(keys(r)).toEqual(['2030:trk-resurface', '2040:trk-resurface', '2050:trk-resurface']);
    expect(r.years).toHaveLength(30);
  });
  it('carries overdue work as backlog with its original due date', () => {
    const r = calculatePlan({ priceBook: book(), district: district([track('a', 'c1', { installed: 2010, sf: 6000 })]), scenario: scenario(), asOf: AS_OF });
    expect(keys(r)).toEqual(['2026:trk-resurface', '2036:trk-resurface', '2046:trk-resurface']);
    const first = r.events[0]!;
    expect(first.flags).toContain('backlog');
    expect(first.originalDueYear).toBe(2020);
  });
  it('a replacement resets both components and is not charged alongside a same-year resurface', () => {
    const d = district([track('a', 'c1', { installed: 2016, sf: 6000, system: { installed: 2006, life: 20 } })]);
    const b = book({ items: [item({ id: 'i', scopeId: 'trk-resurface' }), item({ id: 'j', scopeId: 'trk-replace' })] });
    const r = calculatePlan({ priceBook: b, district: d, scenario: scenario(), asOf: AS_OF });
    expect(keys(r)).toEqual(['2026:trk-replace', '2036:trk-resurface', '2046:trk-replace']);
  });
  it('repairs do not reset life', () => {
    const d = district([track('a', 'c1', { installed: 2020, sf: 6000 })], {
      serviceRecords: [{ id: 'r1', assetId: 'a', year: 2025, date: null, workType: 'repair', performedBy: null, description: 'patch', cost: 1000 }],
    });
    const r = calculatePlan({ priceBook: book(), district: d, scenario: scenario(), asOf: AS_OF });
    expect(keys(r)[0]).toBe('2030:trk-resurface');
  });
  it('a completed resurface in service history resets the clock', () => {
    const d = district([track('a', 'c1', { installed: 2010, sf: 6000 })], {
      serviceRecords: [{ id: 'r1', assetId: 'a', year: 2022, date: null, workType: 'resurface', performedBy: null, description: '', cost: null }],
    });
    expect(keys(calculatePlan({ priceBook: book(), district: d, scenario: scenario(), asOf: AS_OF }))[0]).toBe('2032:trk-resurface');
  });
  it('a future product change updates later renewal and maintenance cycles', () => {
    const r = calculatePlan({ priceBook: book(), district: district([track('a', 'c1', { installed: 2020, sf: 6000 })]), scenario: scenario({ assetPlans: { a: { futureProductId: 'p-b', overrides: [] } } }), asOf: AS_OF });
    expect(r.events.filter((e) => e.scopeId === 'trk-resurface').map((e) => e.year)).toEqual([2030, 2038, 2046, 2054]);
    expect(r.events.filter((e) => e.scopeId === 'trk-wash').map((e) => e.year)).toEqual([2033, 2036, 2041, 2044, 2049, 2052]);
  });
  it('deferral moves the work, warns, and does not add physical life', () => {
    const r = calculatePlan({ priceBook: book(), district: district([track('a', 'c1', { installed: 2020, sf: 6000 })]), scenario: scenario({ assetPlans: { a: { overrides: [{ eventKey: 'a:wear_layer:1', action: 'move', year: 2033 }] } } }), asOf: AS_OF });
    expect(keys(r)).toEqual(['2033:trk-resurface', '2043:trk-resurface', '2053:trk-resurface']);
    expect(r.events[0]!.flags).toContain('deferred');
    expect(r.warnings.some((w) => w.code === 'deferred')).toBe(true);
    // No approved deferral rule → no deferral cost
    expect(r.lineItems.some((l) => l.kind === 'deferral')).toBe(false);
  });
  it('adds deferral cost only when an approved rule exists', () => {
    const b = book({ deferralRules: [{ scopeId: 'trk-resurface', pctPerYear: 0.05, capPct: 0.1, sourceRef: 'synthetic rule' }] });
    const r = calculatePlan({ priceBook: b, district: district([track('a', 'c1', { installed: 2020, sf: 6000 })]), scenario: scenario({ assetPlans: { a: { overrides: [{ eventKey: 'a:wear_layer:1', action: 'move', year: 2033 }] } } }), asOf: AS_OF });
    // 3 years x 5% = 15%, capped at 10% of 30,000 work = 3,000
    expect(r.lineItems.find((l) => l.kind === 'deferral')!.amount!.base).toBe(3000);
  });
  it('ignores products that are not approved for future work', () => {
    const r = calculatePlan({ priceBook: book(), district: district([track('a', 'c1', { installed: 2020, sf: 6000 })]), scenario: scenario({ assetPlans: { a: { futureProductId: 'p-x', overrides: [] } } }), asOf: AS_OF });
    expect(r.warnings.some((w) => w.code === 'product_not_approved')).toBe(true);
    expect(keys(r)).toEqual(['2030:trk-resurface', '2040:trk-resurface', '2050:trk-resurface']);
  });
});

describe('unknown cost vs genuine zero', () => {
  const insp = (amount: number | null): Inspection => ({
    id: 'i1', assetId: 'a', observedOn: '2023-06-23', inspector: 'x', condition: 'Fair', summary: '', recommendations: '',
    estimates: [{ amount, label: 'Repair', workType: 'repair' }], estimateBaseYear: 2023, priorityAdjust: 0,
  });
  it('a missing price makes the estimate incomplete instead of zero', () => {
    const r = calculatePlan({ priceBook: book({ items: [] }), district: district([track('a', 'c1', { installed: 2020, sf: 6000 })]), scenario: scenario(), asOf: AS_OF });
    expect(r.totals.complete).toBe(false);
    expect(r.totals.unpricedCount).toBe(3);
    expect(r.warnings[0]!.code).toBe('incomplete_estimate');
  });
  it('a missing quantity is unpriced', () => {
    const r = calculatePlan({ priceBook: book(), district: district([track('a', 'c1', { installed: 2020 })]), scenario: scenario(), asOf: AS_OF });
    expect(r.unpriced[0]!.reason).toMatch(/Missing SF quantity/);
  });
  it('inspection estimate of $0 means no work; blank means no event; a positive estimate creates backlog that still needs an approved price', () => {
    const run = (a: number | null) => calculatePlan({ priceBook: book(), district: district([track('a', 'c1', { installed: 2020, sf: 6000 })], { inspections: [insp(a)] }), scenario: scenario(), asOf: AS_OF });
    expect(run(0).events.filter((e) => e.workType === 'repair')).toHaveLength(0);
    expect(run(null).events.filter((e) => e.workType === 'repair')).toHaveLength(0);
    const r = run(3500);
    const rep = r.events.find((e) => e.workType === 'repair')!;
    expect(rep.year).toBe(2026);
    expect(rep.flags).toContain('unpriced');
    expect(rep.notes[0]).toMatch(/not a current quotation/);
  });
});

describe('ledger reconciliation', () => {
  it('event, facility, school and district totals come from one ledger', () => {
    const b = book({ escalationRate: 0.025, allowances: [{ key: 'design', label: 'Design', pct: 0.08, appliesTo: ['capital'], status: 'synthetic' }] });
    const d = district([track('a', 'c1', { installed: 2018, sf: 6000 }), track('b', 'c1', { installed: 2022, sf: 14000 }), track('c', 'c2', { installed: 2015, sf: 9000 })]);
    const r = calculatePlan({ priceBook: b, district: d, scenario: scenario(), asOf: AS_OF });
    const ledger = r.lineItems.reduce((s, l) => s + l.amount!.base, 0);
    const byYear = r.years.reduce((s, y) => s + y.total, 0);
    const byCampus = ['c1', 'c2'].map((c) => r.lineItems.filter((l) => l.campusId === c).reduce((s, l) => s + l.amount!.base, 0)).reduce((a, b2) => a + b2, 0);
    expect(byYear).toBeCloseTo(ledger, 2);
    expect(byCampus).toBeCloseTo(ledger, 2);
    expect(r.totals.ownershipNominal.base).toBeCloseTo(ledger, 2);
    expect(r.totals.ownershipNominal.low).toBeLessThan(r.totals.ownershipNominal.base);
    expect(r.totals.ownershipNominal.high).toBeGreaterThan(r.totals.ownershipNominal.base);
  });
});

describe('financing', () => {
  it('level payment, zero interest and balloon', () => {
    expect(levelPayment(100000, 0.05, 10)).toBeCloseTo(12950.46, 2);
    expect(levelPayment(100000, 0, 10)).toBe(10000);
    const loan = (o: Partial<Loan>): Loan => ({ id: 'L', label: 'L', kind: 'loan', year: 2026, principal: 100000, annualRate: 0, termYears: 10, feesPct: 0, balloonPct: 0, ...o });
    const z = debtSchedule(loan({}), 2026, 2055);
    expect(z.rows.map((x) => x.principal)).toEqual(Array(10).fill(10000));
    expect(z.rows[0]!.year).toBe(2027);
    expect(z.totalInterest).toBe(0);
    const i5 = debtSchedule(loan({ annualRate: 0.05 }), 2026, 2055);
    expect(i5.rows.reduce((s, x) => s + x.principal, 0)).toBeCloseTo(100000, 6);
    expect(i5.rows[0]!.principal + i5.rows[0]!.interest).toBeCloseTo(12950.46, 2);
    const bl = debtSchedule(loan({ balloonPct: 0.5 }), 2026, 2055);
    expect(bl.rows[0]!.principal).toBe(5000);
    expect(bl.rows[9]!.principal).toBe(55000);
  });
  it('reports debt outstanding after the horizon', () => {
    const s = debtSchedule({ id: 'L', label: 'L', kind: 'bond', year: 2050, principal: 100000, annualRate: 0, termYears: 10, feesPct: 0.01, balloonPct: 0 }, 2026, 2055);
    expect(s.rows).toHaveLength(5);
    expect(s.outstandingAfterHorizon).toBe(50000);
    expect(s.fees).toBe(1000);
  });
  it('does not double count financed capital: economic cost excludes principal; interest is separate', () => {
    const d = district([track('a', 'c1', { installed: 2020, sf: 6000 })]);
    const sc = scenario();
    sc.financial.loans = [{ id: 'L', label: 'Loan', kind: 'loan', year: 2030, principal: 35000, annualRate: 0, termYears: 5, feesPct: 0, balloonPct: 0 }];
    const r = calculatePlan({ priceBook: book({ items: [item({ id: 'i', scopeId: 'trk-resurface' })] }), district: d, scenario: { ...sc, assetPlans: { a: { overrides: [{ eventKey: 'a:wear_layer:2', action: 'skip' }] } } }, asOf: AS_OF });
    expect(r.totals.ownershipNominal.base).toBe(35000);
    expect(r.years.find((y) => y.year === 2031)!.debtService).toBe(7000);
    expect(r.years.find((y) => y.year === 2030)!.shortfall).toBe(0);
    // Required level contribution: 10 contributions (2026–2035) must cover 35,000 of repayments.
    expect(r.totals.requiredLevelContribution).toBe(3500);
  });
  it('required contribution reflects early funding gaps, not total / 30', () => {
    const spending = Array(30).fill(0);
    spending[0] = 30000;
    const fin = scenario().financial;
    const inp = { startYear: 2026, spending, debtService: Array(30).fill(0), fees: Array(30).fill(0), inflows: Array(30).fill(0), rentalNet: Array(30).fill(0), fin, applyRental: false };
    expect(requiredContribution(inp)).toBe(30000);
    const rows = simulateReserve({ ...inp, fin: { ...fin, annualContribution: 10000 } });
    expect(rows[0]!.shortfall).toBe(20000);
    expect(rows[0]!.ending).toBe(0);
  });
  it('reserve interest is earned on the opening balance; contributions are transfers', () => {
    const fin = { ...scenario().financial, openingReserve: 100000, reserveReturnRate: 0.02 };
    const z = Array(30).fill(0);
    const rows = simulateReserve({ startYear: 2026, spending: z, debtService: z, fees: z, inflows: z, rentalNet: z, fin, applyRental: false });
    expect(rows[0]!.ending).toBeCloseTo(102000, 6);
    expect(rows[1]!.ending).toBeCloseTo(104040, 6);
  });
  it('constant dollars and present value use consistent conventions', () => {
    expect(constantDollars(1000, 0.03, 2)).toBeCloseTo(942.6, 1);
    expect(presentValue(1000, 0.05, 2)).toBeCloseTo(907.03, 2);
    // PV of nominal at nominal rate == PV of constant dollars at the matching real rate
    const real = realRate(0.05, 0.03);
    expect(constantDollars(1000, 0.03, 2) / Math.pow(1 + real, 2)).toBeCloseTo(presentValue(1000, 0.05, 2), 8);
  });
  it('excludes assumed grants unless explicitly included', () => {
    const d = district([track('a', 'c1', { installed: 2020, sf: 6000 })]);
    const sc = scenario();
    sc.financial.fundingSources = [{ id: 'g', label: 'State grant', year: 2030, amount: 20000, status: 'assumed', include: false }];
    const r = calculatePlan({ priceBook: book(), district: d, scenario: sc, asOf: AS_OF });
    expect(r.totals.fundingSources).toBe(0);
    sc.financial.fundingSources[0]!.include = true;
    expect(calculatePlan({ priceBook: book(), district: d, scenario: sc, asOf: AS_OF }).totals.fundingSources).toBe(20000);
  });
});

describe('rental', () => {
  const profile = (o: Partial<RentalProfile> = {}): RentalProfile => ({
    id: 'r1', name: 'Stadium', assetIds: ['a'], hourlyRate: 50,
    seasons: [{ label: 'School year', weeks: 40, rentableHoursPerWeek: 20 }], closureWeeks: 0,
    utilization: { conservative: 0.25, base: 0.5, optimistic: 0.7 }, annualRateGrowth: 0,
    expenses: [
      { key: 'staff', label: 'Staffing', perBookedHour: 10, pctOfRevenue: 0, includedElsewhere: false },
      { key: 'fees', label: 'Booking fees', perBookedHour: 0, pctOfRevenue: 0.03, includedElsewhere: false },
      { key: 'maint', label: 'Surface maintenance', perBookedHour: 5, pctOfRevenue: 0, includedElsewhere: true },
    ],
    assumptionDate: '2026-01-01', status: 'synthetic', ...o,
  });
  const sc = { enabled: true, case: 'base' as const, profileOverrides: {} };
  it('books only part of the available hours and nets out incremental expenses', () => {
    const { results } = projectRental(book(), [profile()], sc, [], 2026, 2055);
    const y = results[0]!.rows[0]!;
    expect(y.availableHours).toBe(800);
    expect(y.bookedHours).toBe(400);
    expect(y.gross).toBe(20000);
    expect(y.expenses).toBe(4600); // 400 x $10 + 3% of 20,000; maintenance excluded (already in ledger)
    expect(y.net).toBe(15400);
    expect(results[0]!.excludedExpenses).toEqual(['Surface maintenance']);
  });
  it('removes downtime weeks while the facility is being resurfaced', () => {
    const ev = { key: 'k', assetId: 'a', campusId: 'c', scopeId: 'trk-resurface', workType: 'resurface' as const, costCategory: 'capital' as const, year: 2030, dueYear: 2030, originalDueYear: null, componentKey: 'wear_layer', cycle: 1, productId: null, label: '', flags: [], notes: [] };
    const { results } = projectRental(book(), [profile()], sc, [ev], 2026, 2055);
    expect(results[0]!.rows.find((r) => r.year === 2030)!.gross).toBe(16000); // 32 weeks open
  });
  it('rejects invalid utilization and double-counted capacity', () => {
    const bad = projectRental(book(), [profile({ utilization: { conservative: 0.2, base: 1.2, optimistic: 1.3 } })], sc, [], 2026, 2055);
    expect(bad.results).toHaveLength(0);
    const dup = projectRental(book(), [profile(), profile({ id: 'r2', name: 'Same field' })], sc, [], 2026, 2055);
    expect(dup.results).toHaveLength(1);
    expect(dup.warnings[0]!.message).toMatch(/counted twice/);
  });
  it('shows funding need before and after rental', () => {
    const d = district([track('a', 'c1', { installed: 2020, sf: 6000 })], { rentalProfiles: [profile()] });
    const s = scenario({ rental: sc });
    s.financial.applyRentalToReserve = true;
    const r = calculatePlan({ priceBook: book(), district: d, scenario: s, asOf: AS_OF });
    expect(r.totals.rentalNet).toBeGreaterThan(0);
    expect(r.totals.requiredLevelContribution!).toBeLessThan(r.totals.requiredLevelContributionBeforeRental!);
  });
});

describe('client-supplied prices are ignored', () => {
  it('extra price/discount fields in a scenario do not change results', () => {
    const d = district([track('a', 'c1', { installed: 2020, sf: 6000 })]);
    const clean = calculatePlan({ priceBook: book(), district: d, scenario: scenario(), asOf: AS_OF });
    const hacked = scenario() as unknown as Record<string, unknown>;
    hacked.priceOverrides = { 'i-resurface': 0.01 };
    hacked.discountPct = 0.9;
    (hacked.assetPlans as Record<string, unknown>).a = { overrides: [], unitPrice: 0, discount: 1 };
    const r = calculatePlan({ priceBook: book(), district: d, scenario: hacked as never, asOf: AS_OF });
    expect(r.checksum).toBe(clean.checksum);
    expect(r.totals.ownershipNominal.base).toBe(clean.totals.ownershipNominal.base);
  });
});

describe('workbook priority heuristic (anonymized copy of the source pattern)', () => {
  // Five tracks with the source workbook's years, lives, conditions and adjust values, renamed.
  const rows: [string, number, number, 'Good' | 'Fair' | 'Poor', number][] = [
    ['A', 2019, 10, 'Good', 0],
    ['B', 2015, 10, 'Fair', 0],
    ['C', 2013, 10, 'Poor', 0],
    ['D', 2016, 12, 'Fair', 5],
    ['E', 2013, 12, 'Good', 0],
  ];
  const d = district(
    rows.map(([id, y, life]) => track(id, `c${id}`, { installed: y, life })),
    { inspections: rows.map(([id, , , cond, adj]) => ({ id: `i${id}`, assetId: id, observedOn: '2023-06-23', inspector: null, condition: cond, summary: '', recommendations: '', estimates: [], estimateBaseYear: 2023, priorityAdjust: adj })) },
  );
  it('reproduces the workbook scores and ranks with the workbook reference year', () => {
    const st = assetStatuses(book(), d, { planningStartYear: 2027, asOf: '2026-12-10', reference: 'workbook' });
    expect(st.map((s) => s.priorityScore)).toEqual([94, 198, 300, 200, 98]);
    expect(st.map((s) => s.priorityRank)).toEqual([5, 3, 1, 2, 4]);
  });
  it('ages against the planning year in the app and flags stale inspections', () => {
    const st = assetStatuses(book(), d, { planningStartYear: 2027, asOf: '2026-12-10' });
    expect(st.map((s) => s.age)).toEqual([8, 12, 14, 11, 14]);
    expect(st.map((s) => s.priorityRank)).toEqual([5, 3, 1, 2, 4]);
    expect(st.every((s) => s.stale)).toBe(true);
  });
});
