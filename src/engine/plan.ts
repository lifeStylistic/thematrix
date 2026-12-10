/**
 * calculatePlan — the single entry point. Everything (UI, Netlify functions, exports,
 * the Claude skill's audit scripts) calls this. One ledger feeds every total.
 */
import { debtSchedule, includedFunding, constantDollars, presentValue, requiredContribution, simulateReserve, round2 } from './finance';
import { generateEvents, horizon, latestInspection } from './lifecycle';
import { assetQuantity, findPriceItem, priceBundle, priceStandalone, validateBundle, type PricingMember } from './pricing';
import { assetStatuses } from './priority';
import { effectiveProfile, projectRental, utilizationToCover } from './rental';
import type { LineItem, PlanEvent, PlanResult, PlanningContext, Range, UnpricedEvent, Warning, YearRow } from './types';
import { addR, ZERO } from './units';

export function calculatePlan(ctx: PlanningContext): PlanResult {
  const { priceBook: book, district, scenario } = ctx;
  const { start, end } = horizon(scenario.planningStartYear);
  const warnings: Warning[] = [];
  const life = generateEvents(book, district, scenario);
  warnings.push(...life.warnings);
  const events = life.events;

  // ---- pricing members
  const assetById = new Map(district.assets.map((a) => [a.id, a]));
  const unpriced: UnpricedEvent[] = [];
  const members = new Map<string, PricingMember>();
  for (const ev of events) {
    const asset = assetById.get(ev.assetId)!;
    const item = findPriceItem(book, ev.scopeId, ev.productId);
    if (!item) {
      unpriced.push({ eventKey: ev.key, assetId: ev.assetId, year: ev.year, label: ev.label, reason: 'No approved price for this work scope yet' });
      ev.flags.push('unpriced');
      continue;
    }
    const qty = assetQuantity(asset, item.unit);
    if (qty === null) {
      unpriced.push({ eventKey: ev.key, assetId: ev.assetId, year: ev.year, label: ev.label, reason: `Missing ${item.unit} quantity for ${asset.name}` });
      ev.flags.push('unpriced');
      continue;
    }
    if (item.status === 'synthetic') ev.flags.push('synthetic_price');
    members.set(ev.key, { event: ev, item, qty, deferredYears: ev.flags.includes('deferred') || ev.flags.includes('overdue') ? Math.max(0, ev.year - ev.dueYear) : 0 });
  }

  // ---- bundles (an event may belong to only one bundle)
  const lineItems: LineItem[] = [];
  const bundled = new Set<string>();
  const bundleSummaries: Record<string, string[]> = {};
  for (const b of scenario.bundles) {
    const rule = book.bundleRules.find((r) => r.id === b.ruleId);
    if (!rule) {
      warnings.push({ code: 'bundle_rule_missing', severity: 'error', message: `Bundle "${b.name}" uses a contract rule that is no longer published; its work is priced individually.` });
      continue;
    }
    const ms: PricingMember[] = [];
    for (const k of b.eventKeys) {
      if (bundled.has(k)) {
        warnings.push({ code: 'bundle_duplicate', severity: 'warning', eventKey: k, message: `An event is in more than one bundle; it stays in the first.` });
        continue;
      }
      const m = members.get(k);
      if (m) ms.push(m);
      else if (!events.some((e) => e.key === k)) warnings.push({ code: 'bundle_stale_member', severity: 'info', eventKey: k, message: `Bundle "${b.name}" refers to work no longer in the plan (it may have moved past the horizon or been skipped).` });
    }
    const v = validateBundle(rule, ms, b.name);
    warnings.push(...v.warnings);
    if (v.valid.length >= 2) {
      const priced = priceBundle(book, rule, b.id, v.valid);
      lineItems.push(...priced.lines);
      bundleSummaries[b.id] = priced.summary;
      for (const m of v.valid) bundled.add(m.event.key);
      for (const m of priced.unpriced) bundled.delete(m.event.key);
    }
  }
  for (const [key, m] of members) {
    if (bundled.has(key)) continue;
    const lines = priceStandalone(book, m);
    if (!lines) {
      unpriced.push({ eventKey: key, assetId: m.event.assetId, year: m.event.year, label: m.event.label, reason: `Quantity ${Math.round(m.qty)} ${m.item.unit} is outside the approved size bands` });
      m.event.flags.push('unpriced');
      continue;
    }
    lineItems.push(...lines);
  }

  // backlog notices
  for (const ev of events) {
    if (ev.flags.includes('overdue') && ev.originalDueYear !== null && !ev.flags.includes('inspection_estimate')) {
      warnings.push({ code: 'overdue', severity: 'warning', assetId: ev.assetId, eventKey: ev.key, message: `${ev.label}: due ${ev.originalDueYear}, carried as backlog into ${ev.year}.` });
    }
  }

  // ---- rental
  const rental = projectRental(book, district.rentalProfiles, scenario.rental, events, start, end);
  warnings.push(...rental.warnings);

  // ---- financing
  const fin = scenario.financial;
  const n = end - start + 1;
  const debt = fin.loans.map((l) => debtSchedule(l, start, end));
  for (const l of fin.loans) {
    if (l.year < start || l.year > end) warnings.push({ code: 'loan_outside_horizon', severity: 'warning', message: `${l.label}: proceeds year ${l.year} is outside the planning horizon.` });
  }

  const years: YearRow[] = [];
  for (let t = 0; t < n; t++) {
    const y = start + t;
    const ls = lineItems.filter((l) => l.year === y && l.amount);
    const byCat = (c: string) => ls.filter((l) => l.costCategory === c).reduce((s, l) => s + l.amount!.base, 0);
    const tot: Range = ls.reduce((acc, l) => addR(acc, l.amount!), ZERO);
    const debtP = debt.reduce((s, d) => s + (d.rows.find((r) => r.year === y)?.principal ?? 0), 0);
    const debtI = debt.reduce((s, d) => s + (d.rows.find((r) => r.year === y)?.interest ?? 0), 0);
    const fees = fin.loans.filter((l) => l.year === y).reduce((s, l) => s + l.principal * l.feesPct, 0);
    const proceeds = fin.loans.filter((l) => l.year === y).reduce((s, l) => s + l.principal, 0);
    const funding = fin.fundingSources.filter((f) => f.year === y && includedFunding(f)).reduce((s, f) => s + f.amount, 0);
    const rg = rental.results.reduce((s, r) => s + (r.rows.find((x) => x.year === y)?.gross ?? 0), 0);
    const re = rental.results.reduce((s, r) => s + (r.rows.find((x) => x.year === y)?.expenses ?? 0), 0);
    years.push({
      year: y,
      index: t,
      capital: round2(byCat('capital')),
      maintenance: round2(byCat('maintenance')),
      operating: round2(byCat('operating')),
      allowance: round2(byCat('allowance')),
      total: round2(tot.base),
      totalLow: round2(tot.low),
      totalHigh: round2(tot.high),
      constantDollars: round2(constantDollars(tot.base, fin.inflationRate, t)),
      presentValue: round2(presentValue(tot.base, fin.discountRate, t)),
      cumulative: 0,
      fundingSources: round2(funding),
      loanProceeds: round2(proceeds),
      debtPrincipal: round2(debtP),
      debtInterest: round2(debtI),
      financingFees: round2(fees),
      debtService: round2(debtP + debtI),
      rentalGross: round2(rg),
      rentalExpenses: round2(re),
      rentalNet: round2(rg - re),
      contribution: 0,
      interestEarned: 0,
      reserveOpening: 0,
      reserveEnding: 0,
      shortfall: 0,
      shortfallBeforeRental: 0,
      unpricedCount: unpriced.filter((u) => u.year === y).length,
    });
  }
  let cum = 0;
  for (const row of years) {
    cum += row.total;
    row.cumulative = round2(cum);
  }
  const reserveInputs = {
    startYear: start,
    spending: years.map((r) => r.total),
    debtService: years.map((r) => r.debtService),
    fees: years.map((r) => r.financingFees),
    inflows: years.map((r) => r.fundingSources + r.loanProceeds),
    rentalNet: years.map((r) => r.rentalNet),
    fin,
    applyRental: fin.applyRentalToReserve && scenario.rental.enabled,
  };
  const withRental = simulateReserve(reserveInputs);
  const noRental = simulateReserve({ ...reserveInputs, applyRental: false });
  years.forEach((row, t) => {
    const w = withRental[t]!;
    row.contribution = round2(w.contribution);
    row.interestEarned = round2(w.interest);
    row.reserveOpening = round2(w.opening);
    row.reserveEnding = round2(w.ending);
    row.shortfall = round2(w.shortfall);
    row.shortfallBeforeRental = round2(noRental[t]!.shortfall);
  });

  // ---- statuses + completeness
  const statuses = assetStatuses(book, district, { planningStartYear: start, asOf: ctx.asOf });
  for (const s of statuses) {
    const evs = events.filter((e) => e.assetId === s.assetId);
    s.estimateCompleteness = evs.length ? evs.filter((e) => !e.flags.includes('unpriced')).length / evs.length : 1;
    const insp = latestInspection(district, s.assetId);
    if (s.stale) warnings.push({ code: 'stale_inspection', severity: 'info', assetId: s.assetId, message: `${s.name}: ${insp ? `last inspected ${insp.observedOn}` : 'never inspected'}; condition may have changed.` });
  }
  // Break-even: utilization needed for net rental to cover the facility's average annual ownership cost.
  for (const rr of rental.results) {
    const prof = district.rentalProfiles.find((p) => p.id === rr.profileId)!;
    const own = lineItems.filter((l) => prof.assetIds.includes(l.assetId) && l.amount).reduce((s, l) => s + l.amount!.base, 0) / n;
    rr.breakEvenUtilization = utilizationToCover(effectiveProfile(prof, scenario.rental), own);
  }

  const sum = (k: keyof YearRow) => round2(years.reduce((s, r) => s + (r[k] as number), 0));
  const firstShort = years.find((r) => r.shortfall > 0.005);
  const complete = unpriced.length === 0;
  const result: PlanResult = {
    startYear: start,
    endYear: end,
    priceBookId: book.id,
    priceRevision: book.revision,
    asOf: ctx.asOf,
    events,
    lineItems,
    unpriced,
    warnings: dedupeWarnings(warnings),
    years,
    debt,
    rental: rental.results,
    assets: statuses,
    totals: {
      ownershipNominal: { low: sum('totalLow'), base: sum('total'), high: sum('totalHigh') },
      ownershipConstant: sum('constantDollars'),
      ownershipPresentValue: sum('presentValue'),
      capital: sum('capital'),
      maintenance: sum('maintenance'),
      operating: sum('operating'),
      allowance: sum('allowance'),
      debtInterest: round2(debt.reduce((s, d) => s + d.totalInterest, 0)),
      financingFees: sum('financingFees'),
      rentalGross: sum('rentalGross'),
      rentalNet: sum('rentalNet'),
      fundingSources: sum('fundingSources'),
      cumulativeShortfall: sum('shortfall'),
      cumulativeShortfallBeforeRental: sum('shortfallBeforeRental'),
      firstShortfallYear: firstShort ? firstShort.year : null,
      requiredLevelContribution: requiredContribution(reserveInputs),
      requiredLevelContributionBeforeRental: requiredContribution({ ...reserveInputs, applyRental: false }),
      endingReserve: years[years.length - 1]!.reserveEnding,
      outstandingDebtAfterHorizon: round2(debt.reduce((s, d) => s + d.outstandingAfterHorizon, 0)),
      unpricedCount: unpriced.length,
      complete,
    },
    checksum: '',
  };
  if (!complete) {
    result.warnings.unshift({ code: 'incomplete_estimate', severity: 'warning', message: `Incomplete estimate: ${unpriced.length} planned event(s) have no approved price or quantity, so totals and funding needs are understated.` });
  }
  void bundleSummaries;
  result.checksum = checksum(result);
  return result;
}

export function bundleExplanations(ctx: PlanningContext, result: PlanResult): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const b of ctx.scenario.bundles) {
    const lines = result.lineItems.filter((l) => l.bundleId === b.id);
    if (lines.length) out[b.id] = [...new Set(lines.flatMap((l) => l.explanation))];
  }
  return out;
}

function dedupeWarnings(ws: Warning[]): Warning[] {
  const seen = new Set<string>();
  return ws.filter((w) => {
    const k = `${w.code}|${w.assetId ?? ''}|${w.eventKey ?? ''}|${w.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Deterministic fingerprint of the ledger and yearly totals, to prove exports match the app. */
export function checksum(r: PlanResult): string {
  const s = JSON.stringify([r.priceRevision, r.startYear, r.years.map((y) => [y.total, y.totalLow, y.totalHigh, y.debtService, y.rentalNet, y.reserveEnding, y.shortfall]), r.unpriced.length]);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export type { PlanEvent };
