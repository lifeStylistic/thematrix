/**
 * Financing, reserves, present value and constant dollars.
 *
 * Conventions (see references/financial-calculations.md):
 *  - Year index t = year - startYear (0..29).
 *  - Constant dollars = nominal / (1 + inflation)^t  (start-year dollars).
 *  - Present value     = nominal / (1 + nominalDiscount)^t  (start of horizon, year 0 undiscounted).
 *    Equivalent to constant dollars discounted at the matching real rate (1+d)/(1+i) - 1.
 *  - Loans: proceeds arrive in `year`; level annual payments start the following year.
 *    Zero interest repays principal evenly. Fees are paid from proceeds in the issue year.
 *    A balloon share of principal is excluded from level payments and repaid at maturity.
 *    Balances beyond the horizon are reported as outstanding debt, never silently dropped.
 *  - Reserve, each year: opening + contribution + included funding + loan proceeds
 *    (+ net rental if applied) - ownership spending - debt service - fees + interest,
 *    interest = returnRate x max(0, opening). If the result is negative the year has a
 *    shortfall of that amount and the reserve ends at zero (the gap must be funded elsewhere).
 *  - Reserve contributions are transfers, not facility costs. Debt principal is not added
 *    to ownership cost again: the capital it financed is already in the ledger.
 */
import type { DebtSchedule, FinancialAssumptions, FundingSource, Loan } from './types';

export function levelPayment(principal: number, rate: number, n: number): number {
  if (n <= 0) return principal;
  if (rate === 0) return principal / n;
  return (principal * rate) / (1 - Math.pow(1 + rate, -n));
}

export function debtSchedule(loan: Loan, startYear: number, endYear: number): DebtSchedule {
  const rows: DebtSchedule['rows'] = [];
  let totalInterest = 0;
  let outstanding = 0;
  if (loan.schedule && loan.schedule.length) {
    let bal = loan.principal;
    for (const s of [...loan.schedule].sort((a, b) => a.year - b.year)) {
      const opening = bal;
      bal = opening - s.principal;
      totalInterest += s.interest;
      if (s.year >= startYear && s.year <= endYear) rows.push({ year: s.year, opening, principal: s.principal, interest: s.interest, closing: bal });
    }
    const last = rows.length ? rows[rows.length - 1]!.closing : loan.principal;
    outstanding = Math.max(0, last);
  } else {
    const balloon = loan.principal * loan.balloonPct;
    const amortizing = loan.principal - balloon;
    const pmtAmort = levelPayment(amortizing, loan.annualRate, loan.termYears);
    let bal = loan.principal;
    for (let k = 1; k <= loan.termYears; k++) {
      const year = loan.year + k;
      const opening = bal;
      const interest = opening * loan.annualRate;
      // Amortizing part follows a level payment; the balloon part accrues interest only.
      const amortBalBefore = amortBalanceAfter(amortizing, loan.annualRate, pmtAmort, k - 1);
      let principal = pmtAmort - amortBalBefore * loan.annualRate;
      if (k === loan.termYears) principal = opening; // final year clears amortizing remainder + balloon
      bal = opening - principal;
      totalInterest += interest;
      if (year <= endYear && year >= startYear) rows.push({ year, opening, principal, interest, closing: bal });
      if (year === endYear) outstanding = Math.max(0, bal);
    }
    const maturity = loan.year + loan.termYears;
    if (maturity <= endYear) outstanding = 0;
    else if (loan.year >= endYear) outstanding = loan.principal;
  }
  return { loanId: loan.id, label: loan.label, rows, outstandingAfterHorizon: round2(outstanding), totalInterest: round2(totalInterest), fees: round2(loan.principal * loan.feesPct) };
}

function amortBalanceAfter(p: number, rate: number, pmt: number, k: number): number {
  if (rate === 0) return p - pmt * k;
  return p * Math.pow(1 + rate, k) - pmt * ((Math.pow(1 + rate, k) - 1) / rate);
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function includedFunding(src: FundingSource): boolean {
  return src.include && src.amount > 0;
}

export interface ReserveInputs {
  startYear: number;
  spending: number[]; // ownership costs by index (nominal base)
  debtService: number[];
  fees: number[];
  inflows: number[]; // included funding + loan proceeds
  rentalNet: number[];
  fin: FinancialAssumptions;
  applyRental: boolean;
  contributionOverride?: number;
}

export interface ReserveRow {
  contribution: number;
  interest: number;
  opening: number;
  ending: number;
  shortfall: number;
}

export function simulateReserve(inp: ReserveInputs): ReserveRow[] {
  const out: ReserveRow[] = [];
  let bal = inp.fin.openingReserve;
  const c0 = inp.contributionOverride ?? inp.fin.annualContribution;
  for (let t = 0; t < inp.spending.length; t++) {
    const opening = bal;
    const contribution = c0 * Math.pow(1 + inp.fin.contributionGrowth, t);
    const interest = inp.fin.reserveReturnRate * Math.max(0, opening);
    const rental = inp.applyRental ? inp.rentalNet[t]! : 0;
    const pre = opening + contribution + inp.inflows[t]! + rental - inp.spending[t]! - inp.debtService[t]! - inp.fees[t]! + interest;
    const shortfall = pre < 0 ? -pre : 0;
    bal = pre < 0 ? 0 : pre;
    out.push({ contribution, interest, opening, ending: bal, shortfall });
  }
  return out;
}

/**
 * Smallest starting annual contribution (growing at contributionGrowth) with no shortfall
 * in any year. Accounts for early gaps: a big year-1 cost forces a higher contribution even
 * if the 30-year average is low. Returns null if spending cannot be met (should not happen
 * since contributions are unbounded) — bounded search to $1.
 */
export function requiredContribution(inp: ReserveInputs): number {
  const ok = (c: number) => simulateReserve({ ...inp, contributionOverride: c }).every((r) => r.shortfall < 0.005);
  if (ok(0)) return 0;
  let lo = 0;
  let hi = Math.max(1, inp.spending.reduce((s, v) => s + v, 0) + inp.debtService.reduce((s, v) => s + v, 0) + inp.fees.reduce((s, v) => s + v, 0));
  while (!ok(hi)) hi *= 2;
  for (let i = 0; i < 100 && hi - lo > 0.001; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) hi = mid;
    else lo = mid;
  }
  const rounded = Math.round(hi);
  return ok(rounded) ? rounded : Math.ceil(hi);
}

export function constantDollars(nominal: number, inflation: number, t: number): number {
  return nominal / Math.pow(1 + inflation, t);
}

export function presentValue(nominal: number, discount: number, t: number): number {
  return nominal / Math.pow(1 + discount, t);
}

export function realRate(nominalDiscount: number, inflation: number): number {
  return (1 + nominalDiscount) / (1 + inflation) - 1;
}
