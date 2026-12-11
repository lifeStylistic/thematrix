/**
 * Size-based pricing, cross-school bundles, allowances and escalation.
 *
 * Conventions (see references/pricing-bundling.md):
 *  - Size band  = which PriceTier applies, chosen by quantity. Uncertainty = Range low/base/high.
 *  - A tier covers minQty <= q < maxQty (maxQty null = unbounded).
 *  - whole mode: the band holding the total quantity prices every unit.
 *    marginal mode: each band prices only the quantity inside it.
 *  - Minimum charge applies to the work subtotal (before mobilization and allowances).
 *  - Allowances are a % of (work + mobilization + minimum top-up) and never compound.
 *  - Escalation: base-year amount x (1 + rate)^(eventYear - item.baseYear), applied once per line.
 */
import type {
  Asset,
  BundleRule,
  LineItem,
  PlanEvent,
  PriceBook,
  PriceItem,
  PriceTier,
  Range,
  Unit,
  Warning,
} from './types';
import { addR, canConvert, cents, centsR, convertQuantity, point, scaleR, ZERO } from './units';

export function findPriceItem(book: PriceBook, scopeId: string, productId: string | null): PriceItem | null {
  if (productId) {
    const specific = book.items.find((i) => i.scopeId === scopeId && i.productId === productId);
    if (specific) return specific;
  }
  return book.items.find((i) => i.scopeId === scopeId && i.productId === null) ?? null;
}

export function tierFor(tiers: PriceTier[], qty: number): PriceTier | null {
  return tiers.find((t) => qty >= t.minQty && (t.maxQty === null || qty < t.maxQty)) ?? null;
}

export interface WorkCost {
  cost: Range;
  explanation: string[];
}

/** Cost of `qty` units under a price item, ignoring mobilization/minimums. null if no band covers qty. */
export function workCost(item: PriceItem, qty: number): WorkCost | null {
  const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (item.tiers.length === 0) {
    if (item.lumpSum) return { cost: item.lumpSum, explanation: [`Lump sum ${fmt(item.lumpSum.base)}`] };
    return null;
  }
  let cost: Range;
  const explanation: string[] = [];
  if (item.tierMode === 'whole') {
    const t = tierFor(item.tiers, qty);
    if (!t) return null;
    cost = scaleR(t.unitPrice, qty);
    explanation.push(
      `Size band ${fmt(t.minQty)}${t.maxQty === null ? '+' : `–${fmt(t.maxQty)}`} ${item.unit} applies to the whole ${fmt(qty)} ${item.unit} at $${fmt(t.unitPrice.base)}/${item.unit}`,
    );
  } else {
    const sorted = [...item.tiers].sort((a, b) => a.minQty - b.minQty);
    if (sorted.length === 0 || qty < sorted[0]!.minQty) return null;
    cost = ZERO;
    for (const t of sorted) {
      const upper = t.maxQty === null ? qty : Math.min(qty, t.maxQty);
      const inBand = Math.max(0, upper - t.minQty);
      if (inBand <= 0) continue;
      cost = addR(cost, scaleR(t.unitPrice, inBand));
      explanation.push(`${fmt(inBand)} ${item.unit} in band from ${fmt(t.minQty)} at $${fmt(t.unitPrice.base)}/${item.unit}`);
    }
  }
  if (item.lumpSum) {
    cost = addR(cost, item.lumpSum);
    explanation.push(`plus lump sum $${fmt(item.lumpSum.base)}`);
  }
  return { cost, explanation };
}

export function assetQuantity(asset: Asset, unit: Unit): number | null {
  if (unit === 'LS') return 1;
  // A proposed (measured but unapproved) quantity never prices work: blank is unknown, not a guess.
  const usable = asset.quantities.filter((q) => q.status !== 'proposed');
  const exact = usable.find((q) => q.unit === unit);
  if (exact) return exact.value;
  const conv = usable.find((q) => canConvert(q.unit, unit));
  return conv ? convertQuantity(conv.value, conv.unit, unit) : null;
}

export function escalationFactor(book: PriceBook, item: PriceItem, year: number): number {
  return Math.pow(1 + book.escalationRate, year - item.baseYear);
}

export interface PricingMember {
  event: PlanEvent;
  item: PriceItem;
  qty: number; // in item.unit
  deferredYears: number;
}

interface MemberSubtotal {
  m: PricingMember;
  work: Range;
  mobilization: Range;
  topup: Range;
  discount: Range;
  explanation: string[];
}

function deferralLine(book: PriceBook, m: PricingMember, work: Range): { amount: Range; note: string } | null {
  if (m.deferredYears <= 0) return null;
  const rule = book.deferralRules.find((d) => d.scopeId === m.event.scopeId);
  if (!rule) return null;
  let pct = rule.pctPerYear * m.deferredYears;
  if (rule.capPct !== null) pct = Math.min(pct, rule.capPct);
  return {
    amount: scaleR(work, pct),
    note: `Approved deferral rule: ${(rule.pctPerYear * 100).toFixed(1)}%/yr x ${m.deferredYears} yr${rule.capPct !== null ? ` (cap ${(rule.capPct * 100).toFixed(0)}%)` : ''} — ${rule.sourceRef}`,
  };
}

function emit(book: PriceBook, s: MemberSubtotal, bundleId: string | null): LineItem[] {
  const { m } = s;
  const f = escalationFactor(book, m.item, m.event.year);
  const out: LineItem[] = [];
  const base = {
    eventKey: m.event.key,
    assetId: m.event.assetId,
    campusId: m.event.campusId,
    year: m.event.year,
    priceItemId: m.item.id,
    bundleId,
  };
  const push = (kind: LineItem['kind'], cat: LineItem['costCategory'], label: string, amt: Range, explanation: string[], qty: number | null = null) => {
    if (amt.base === 0 && amt.low === 0 && amt.high === 0 && kind !== 'work') return;
    out.push({
      ...base,
      id: `${m.event.key}#${kind}${kind === 'allowance' ? ':' + label : ''}`,
      kind,
      costCategory: cat,
      label,
      quantity: qty,
      unit: qty === null ? null : m.item.unit,
      baseYearAmount: centsR(amt),
      amount: centsR(scaleR(amt, f)),
      explanation,
    });
  };
  const escNote = `Escalated from ${m.item.baseYear} to ${m.event.year} at ${(book.escalationRate * 100).toFixed(2)}%/yr (x${f.toFixed(4)})`;
  push('work', m.event.costCategory, m.event.label, s.work, [...s.explanation, escNote], m.qty);
  push('discount', m.event.costCategory, 'Volume discount', s.discount, ['Approved volume discount on the bundle quantity']);
  push('mobilization', m.event.costCategory, bundleId ? 'Mobilization (shared, allocated)' : 'Mobilization', s.mobilization, []);
  push('minimum_charge_topup', m.event.costCategory, 'Minimum project charge top-up', s.topup, []);
  const subtotal = addR(addR(addR(s.work, s.discount), s.mobilization), s.topup);
  const def = deferralLine(book, m, s.work);
  if (def) push('deferral', m.event.costCategory, 'Deferral cost (approved rule)', def.amount, [def.note]);
  for (const a of book.allowances) {
    if (!a.appliesTo.includes(m.event.costCategory) || a.pct === 0) continue;
    push('allowance', 'allowance', a.label, scaleR(subtotal, a.pct), [`${(a.pct * 100).toFixed(1)}% of project subtotal (applied once, not compounded)`]);
  }
  return out;
}

/** Price one event that is not in a (valid) bundle. */
export function priceStandalone(book: PriceBook, m: PricingMember): LineItem[] | null {
  const wc = workCost(m.item, m.qty);
  if (!wc) return null;
  const mobilization = point(m.item.mobilization ?? 0);
  let topup = ZERO;
  if (m.item.minimumCharge !== null && wc.cost.base < m.item.minimumCharge) {
    const min = m.item.minimumCharge;
    topup = { low: Math.max(0, min - wc.cost.low), base: min - wc.cost.base, high: Math.max(0, min - wc.cost.high) };
  }
  return emit(book, { m, work: wc.cost, mobilization, topup, discount: ZERO, explanation: wc.explanation }, null);
}

export interface BundleValidation {
  valid: PricingMember[];
  rejected: { member: PricingMember; reason: string }[];
  warnings: Warning[];
}

export function validateBundle(rule: BundleRule, members: PricingMember[], bundleName: string): BundleValidation {
  const valid: PricingMember[] = [];
  const rejected: BundleValidation['rejected'] = [];
  for (const m of members) {
    if (!rule.eligibleScopeIds.includes(m.event.scopeId)) {
      rejected.push({ member: m, reason: `scope is not eligible under "${rule.label}"` });
    } else if (rule.eligibleProductIds && m.event.productId && !rule.eligibleProductIds.includes(m.event.productId)) {
      rejected.push({ member: m, reason: `product is not eligible under "${rule.label}"` });
    } else if (!canConvert(m.item.unit, rule.unit)) {
      rejected.push({ member: m, reason: `quantity in ${m.item.unit} cannot be combined with ${rule.unit}` });
    } else {
      valid.push(m);
    }
  }
  const warnings: Warning[] = [];
  if (valid.length > 0) {
    const years = valid.map((v) => v.event.year);
    const span = Math.max(...years) - Math.min(...years);
    if (span > rule.maxSpanYears) {
      // Keep the earliest-year group that fits the span; reject the rest.
      const start = Math.min(...years);
      for (let i = valid.length - 1; i >= 0; i--) {
        const v = valid[i]!;
        if (v.event.year - start > rule.maxSpanYears) {
          rejected.push({ member: v, reason: `scheduled ${v.event.year}, outside the ${rule.maxSpanYears === 0 ? 'same-year' : `${rule.maxSpanYears}-year`} window of this contract` });
          valid.splice(i, 1);
        }
      }
    }
    if (rule.maxSites !== null) {
      const campuses = [...new Set(valid.map((v) => v.event.campusId))];
      if (campuses.length > rule.maxSites) {
        const allowed = new Set(campuses.slice(0, rule.maxSites));
        for (let i = valid.length - 1; i >= 0; i--) {
          const v = valid[i]!;
          if (!allowed.has(v.event.campusId)) {
            rejected.push({ member: v, reason: `bundle exceeds ${rule.maxSites} sites allowed by "${rule.label}"` });
            valid.splice(i, 1);
          }
        }
      }
    }
  }
  for (const rj of rejected) {
    warnings.push({
      code: 'bundle_member_rejected',
      severity: 'warning',
      eventKey: rj.member.event.key,
      assetId: rj.member.event.assetId,
      message: `"${rj.member.event.label}" was priced on its own instead of in "${bundleName}": ${rj.reason}.`,
    });
  }
  if (valid.length === 1) {
    rejected.push({ member: valid[0]!, reason: 'only one eligible event' });
    warnings.push({ code: 'bundle_too_small', severity: 'warning', message: `"${bundleName}" has fewer than two eligible events, so no bundle pricing applies.` });
    valid.length = 0;
  }
  return { valid, rejected, warnings };
}

/** Price a validated bundle. Returns line items allocated back to each member event. */
export function priceBundle(book: PriceBook, rule: BundleRule, bundleId: string, members: PricingMember[]): { lines: LineItem[]; unpriced: PricingMember[]; summary: string[] } {
  const combined = members.reduce((s, m) => s + convertQuantity(m.qty, m.item.unit, rule.unit), 0);
  const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  const summary = [`Combined quantity ${fmt(combined)} ${rule.unit} across ${members.length} events`];
  const unpriced: PricingMember[] = [];

  // Standalone (own size band) and combined-band costs for each member.
  const rows = members.map((m) => {
    const standalone = workCost(m.item, m.qty);
    const combinedInItemUnit = convertQuantity(combined, rule.unit, m.item.unit);
    const combinedCost = rule.combineQuantityForSizeBand ? workCost(m.item, combinedInItemUnit) : null;
    let banded: Range | null = null;
    if (combinedCost) banded = scaleR(combinedCost.cost, m.qty / combinedInItemUnit);
    return { m, standalone, banded, combinedCost };
  });
  const priced = rows.filter((x) => x.standalone || x.banded);
  for (const x of rows) if (!x.standalone && !x.banded) unpriced.push(x.m);

  const vt = rule.volumeTiers.find((t) => combined >= t.minQty && (t.maxQty === null || combined < t.maxQty));
  const discountPct = vt ? vt.discountPct : 0;

  const sumStandalone = priced.reduce((s, x) => s + (x.standalone?.cost.base ?? x.banded!.base), 0);
  const sumBanded = priced.reduce((s, x) => s + (x.banded?.base ?? x.standalone!.cost.base), 0);
  const bandSaving = rule.combineQuantityForSizeBand ? sumStandalone - sumBanded : 0;
  const discountSaving = discountPct * (rule.allowStacking ? sumBanded : sumStandalone);

  let useBand = rule.combineQuantityForSizeBand && bandSaving > 0;
  let useDiscount = discountPct > 0;
  if (!rule.allowStacking && useBand && useDiscount) {
    if (bandSaving >= discountSaving) useDiscount = false;
    else useBand = false;
    summary.push(`No stacking: applied the larger benefit (${useBand ? 'combined size band' : `${(discountPct * 100).toFixed(1)}% volume discount`})`);
  }
  if (useBand) summary.push('Combined quantity sets the size band for every member');
  if (useDiscount) summary.push(`Volume discount ${(discountPct * 100).toFixed(1)}% on combined quantity`);

  const shareOf = (m: PricingMember) => convertQuantity(m.qty, m.item.unit, rule.unit) / combined;
  const mobBase = rule.sharedMobilization ? Math.max(0, ...priced.map((x) => x.m.item.mobilization ?? 0)) : 0;
  if (rule.sharedMobilization) summary.push(`One shared mobilization of $${fmt(mobBase)} allocated by quantity`);

  const subs: MemberSubtotal[] = priced.map((x) => {
    const work = useBand && x.banded ? x.banded : x.standalone ? x.standalone.cost : x.banded!;
    const explanation = useBand && x.banded ? [`Bundle "${rule.label}": combined size band`, ...(x.combinedCost?.explanation ?? [])] : [...(x.standalone?.explanation ?? [])];
    const discount = useDiscount ? scaleR(work, -discountPct) : ZERO;
    const mobilization = rule.sharedMobilization ? point(mobBase * shareOf(x.m)) : point(x.m.item.mobilization ?? 0);
    return { m: x.m, work, mobilization, topup: ZERO, discount, explanation };
  });

  const minimum = rule.minimumCharge ?? Math.max(0, ...priced.map((x) => x.m.item.minimumCharge ?? 0));
  const netWork = subs.reduce((s, x) => s + x.work.base + x.discount.base, 0);
  if (minimum > 0 && netWork < minimum) {
    for (const s of subs) s.topup = point((minimum - netWork) * shareOf(s.m));
    summary.push(`Bundle minimum charge $${fmt(minimum)} applied`);
  }
  const lines = subs.flatMap((s) => emit(book, s, bundleId));
  return { lines, unpriced, summary };
}

export function sumLines(lines: LineItem[]): Range {
  return lines.reduce((acc, l) => (l.amount ? addR(acc, l.amount) : acc), ZERO);
}

export { cents };
