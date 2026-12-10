/**
 * Potential facility-rental income. Projections, never guarantees.
 *
 *  - Rentable hours = sum over seasons (weeks x rentable hours/week after school/team use),
 *    reduced pro rata for closure weeks and for downtime weeks of work on the facility's assets.
 *  - Booked hours = rentable hours x utilization for the chosen case (0..1).
 *  - Rate grows by annualRateGrowth per year from the start year.
 *  - Expenses: per booked hour + % of revenue. Expenses flagged includedElsewhere (already in
 *    the facility ledger, e.g. surface maintenance) are excluded and listed.
 *  - Each asset may belong to only one rental profile, so capacity is never counted twice.
 */
import type { PlanEvent, PriceBook, RentalProfile, RentalResult, RentalScenario, Warning } from './types';

export function effectiveProfile(p: RentalProfile, sc: RentalScenario): RentalProfile {
  const o = sc.profileOverrides[p.id];
  return o ? { ...p, ...o, id: p.id, assetIds: p.assetIds } : p;
}

export function validateProfile(p: RentalProfile): string[] {
  const errs: string[] = [];
  const weeks = p.seasons.reduce((s, x) => s + x.weeks, 0);
  if (weeks > 52) errs.push(`${p.name}: seasons total ${weeks} weeks (max 52).`);
  for (const s of p.seasons) {
    if (s.rentableHoursPerWeek < 0 || s.rentableHoursPerWeek > 168) errs.push(`${p.name}: ${s.label} rentable hours/week must be 0–168.`);
    if (s.weeks < 0) errs.push(`${p.name}: ${s.label} weeks cannot be negative.`);
  }
  for (const k of ['conservative', 'base', 'optimistic'] as const) {
    const u = p.utilization[k];
    if (!(u >= 0 && u <= 1)) errs.push(`${p.name}: ${k} utilization must be between 0% and 100%.`);
  }
  if (p.utilization.conservative > p.utilization.base || p.utilization.base > p.utilization.optimistic) errs.push(`${p.name}: utilization should rise from conservative to base to optimistic.`);
  if (p.hourlyRate < 0) errs.push(`${p.name}: hourly rate cannot be negative.`);
  if (p.closureWeeks < 0 || p.closureWeeks > weeks) errs.push(`${p.name}: closure weeks must be between 0 and the season length.`);
  return errs;
}

export function projectRental(
  book: PriceBook,
  profiles: RentalProfile[],
  sc: RentalScenario,
  events: PlanEvent[],
  startYear: number,
  endYear: number,
): { results: RentalResult[]; warnings: Warning[] } {
  const warnings: Warning[] = [];
  const results: RentalResult[] = [];
  if (!sc.enabled) return { results, warnings };
  const seen = new Map<string, string>();
  for (const base of profiles) {
    const p = effectiveProfile(base, sc);
    const errs = validateProfile(p);
    const dup = p.assetIds.find((a) => seen.has(a));
    if (dup) errs.push(`${p.name}: shares a facility with ${seen.get(dup)}; capacity cannot be counted twice.`);
    if (errs.length) {
      for (const e of errs) warnings.push({ code: 'rental_invalid', severity: 'error', message: e });
      continue;
    }
    for (const a of p.assetIds) seen.set(a, p.name);
    const seasonWeeks = p.seasons.reduce((s, x) => s + x.weeks, 0);
    const hoursPerYear = p.seasons.reduce((s, x) => s + x.weeks * x.rentableHoursPerWeek, 0);
    const avgPerWeek = seasonWeeks > 0 ? hoursPerYear / seasonWeeks : 0;
    const util = p.utilization[sc.case];
    const excluded = p.expenses.filter((e) => e.includedElsewhere).map((e) => e.label);
    const active = p.expenses.filter((e) => !e.includedElsewhere);
    const rows: RentalResult['rows'] = [];
    for (let y = startYear; y <= endYear; y++) {
      const downtimeWeeks = Math.min(
        seasonWeeks,
        events
          .filter((e) => e.year === y && p.assetIds.includes(e.assetId))
          .reduce((s, e) => s + (book.scopes.find((sc2) => sc2.id === e.scopeId)?.downtimeWeeks ?? 0), 0),
      );
      const openWeeks = Math.max(0, seasonWeeks - p.closureWeeks - downtimeWeeks);
      const availableHours = avgPerWeek * openWeeks;
      const bookedHours = availableHours * util;
      const rate = p.hourlyRate * Math.pow(1 + p.annualRateGrowth, y - startYear);
      const gross = bookedHours * rate;
      const expenses = active.reduce((s, e) => s + e.perBookedHour * Math.pow(1 + p.annualRateGrowth, y - startYear) * bookedHours + e.pctOfRevenue * gross, 0);
      rows.push({ year: y, availableHours: r2(availableHours), bookedHours: r2(bookedHours), downtimeWeeks, rate: r2(rate), gross: r2(gross), expenses: r2(expenses), net: r2(gross - expenses) });
    }
    // Break-even utilization in the start year: rate*h*u = (perHour*h*u + pct*rate*h*u) has no
    // fixed costs here, so net >= 0 whenever rate*(1-pct) >= perHour; report the margin instead.
    const perHour = active.reduce((s, e) => s + e.perBookedHour, 0);
    const pct = active.reduce((s, e) => s + e.pctOfRevenue, 0);
    const margin = p.hourlyRate * (1 - pct) - perHour;
    results.push({ profileId: p.id, name: p.name, rows, breakEvenUtilization: margin > 0 ? 0 : null, excludedExpenses: excluded });
    if (margin <= 0) warnings.push({ code: 'rental_negative_margin', severity: 'warning', message: `${p.name}: each booked hour costs more than it earns at the current rate.` });
  }
  return { results, warnings };
}

/** Utilization needed so net rental covers a target annual amount in the start year. */
export function utilizationToCover(p: RentalProfile, target: number): number | null {
  const seasonWeeks = p.seasons.reduce((s, x) => s + x.weeks, 0);
  const hoursPerYear = p.seasons.reduce((s, x) => s + x.weeks * x.rentableHoursPerWeek, 0);
  const avail = seasonWeeks > 0 ? (hoursPerYear / seasonWeeks) * Math.max(0, seasonWeeks - p.closureWeeks) : 0;
  const active = p.expenses.filter((e) => !e.includedElsewhere);
  const marginPerHour = p.hourlyRate * (1 - active.reduce((s, e) => s + e.pctOfRevenue, 0)) - active.reduce((s, e) => s + e.perBookedHour, 0);
  if (avail <= 0 || marginPerHour <= 0) return null;
  const u = target / (avail * marginPerHour);
  return u <= 1 ? u : null;
}

function r2(v: number) {
  return Math.round(v * 100) / 100;
}
