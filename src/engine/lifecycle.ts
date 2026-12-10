/**
 * Life-cycle event generation.
 *
 * Timing conventions (see references/lifecycle-calculations.md):
 *  - Horizon: 30 annual periods, planningStartYear .. planningStartYear + 29.
 *  - A component renewing in year Y is due again in Y + life. Life restarts only for the
 *    components a scope explicitly resets. Repairs, cleaning and restriping reset nothing.
 *  - Needs due before the start year become backlog in the start year, keeping originalDueYear.
 *  - Users may move (earlier or later) or skip any event. Deferral never adds physical life:
 *    the next cycle runs from the year the work actually happens, and a warning shows how far
 *    past its expected life the surface ran.
 *  - Events falling after the horizon are not charged; the asset status reports the next due year.
 *  - When a scope that resets component A also covers component B due the same year,
 *    B's renewal is absorbed ("covered_by_replacement") instead of charged twice.
 */
import type {
  Asset,
  AssetPlan,
  District,
  Inspection,
  PlanEvent,
  PriceBook,
  Product,
  Scenario,
  ServiceSpec,
  Warning,
  WorkScope,
  WorkType,
} from './types';

export const HORIZON_YEARS = 30;

export function horizon(start: number): { start: number; end: number } {
  return { start, end: start + HORIZON_YEARS - 1 };
}

const RENEWAL_TYPES: WorkType[] = ['resurface', 'replacement'];

export function scopeById(book: PriceBook, id: string): WorkScope | undefined {
  return book.scopes.find((s) => s.id === id);
}

export function productById(book: PriceBook, id: string | null | undefined): Product | undefined {
  return id ? book.products.find((p) => p.id === id) : undefined;
}

/** Product currently on the ground, only if an explicit approved mapping exists. */
export function mappedProduct(book: PriceBook, asset: Asset): Product | undefined {
  return asset.existing.mappingApproved ? productById(book, asset.existing.mappedProductId) : undefined;
}

function scopeForWorkType(book: PriceBook, asset: Asset, wt: WorkType): WorkScope | undefined {
  return book.scopes.find((s) => s.category === asset.category && s.workType === wt);
}

/** Year each component was last renewed, from installed year and completed service history. */
export function componentBaseline(book: PriceBook, district: District, asset: Asset): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const c of asset.components) out[c.key] = c.installedYear;
  const history = district.serviceRecords.filter((r) => r.assetId === asset.id && RENEWAL_TYPES.includes(r.workType));
  for (const rec of history) {
    const scope = scopeForWorkType(book, asset, rec.workType);
    const resets = scope ? scope.resetsComponents : rec.workType === 'replacement' ? asset.components.map((c) => c.key) : [asset.components[0]?.key ?? ''];
    for (const k of resets) {
      if (k in out) out[k] = Math.max(out[k] ?? -Infinity, rec.year);
    }
  }
  return out;
}

function servicesFor(book: PriceBook, asset: Asset, product: Product | undefined): ServiceSpec[] {
  if (product) return product.services;
  return book.categoryDefaults[asset.category]?.services ?? [];
}

function renewalScopeFor(book: PriceBook, asset: Asset, product: Product | undefined, componentKey: string): string | undefined {
  return product?.renewalScopes[componentKey] ?? book.categoryDefaults[asset.category]?.renewalScopes[componentKey];
}

interface CompState {
  key: string;
  label: string;
  last: number | null;
  life: number | null;
  placeholder: boolean;
  cycle: number;
  done: boolean;
}

function overrideFor(plan: AssetPlan | undefined, key: string) {
  return plan?.overrides.find((o) => o.eventKey === key);
}

export interface LifecycleOutput {
  events: PlanEvent[];
  warnings: Warning[];
  /** Year each asset's lead component is next due after the horizon (or within). */
  nextDue: Record<string, number | null>;
}

export function generateEvents(book: PriceBook, district: District, scenario: Scenario): LifecycleOutput {
  const { start, end } = horizon(scenario.planningStartYear);
  const events: PlanEvent[] = [];
  const warnings: Warning[] = [];
  const nextDue: Record<string, number | null> = {};

  for (const asset of district.assets) {
    if (asset.status !== 'active') continue;
    const plan = scenario.assetPlans[asset.id];
    if (plan?.excluded) continue;

    const current = mappedProduct(book, asset);
    let future: Product | undefined;
    if (plan?.futureProductId) {
      future = productById(book, plan.futureProductId);
      if (!future || !future.approvedForFutureWork) {
        warnings.push({ code: 'product_not_approved', severity: 'error', assetId: asset.id, message: `The selected product for ${asset.name} is not an approved product for future work; it was ignored.` });
        future = undefined;
      } else if (future.category !== asset.category) {
        warnings.push({ code: 'product_wrong_category', severity: 'error', assetId: asset.id, message: `${future.name} does not apply to ${asset.name}; it was ignored.` });
        future = undefined;
      }
    }
    if (!current && asset.existing.productName && !asset.existing.mappingApproved) {
      warnings.push({ code: 'unmapped_product', severity: 'info', assetId: asset.id, message: `${asset.name}: existing "${asset.existing.productName}" (${asset.existing.manufacturer ?? 'unknown maker'}) has no approved mapping to a current product, so its recorded life is used.` });
    }

    const baseline = componentBaseline(book, district, asset);
    const comps: CompState[] = asset.components.map((c) => {
      const prodLife = current?.components.find((pc) => pc.key === c.key);
      const life = prodLife && prodLife.lifeYears !== null ? prodLife.lifeYears : c.lifeYears;
      const placeholder = prodLife && prodLife.lifeYears !== null ? prodLife.lifeStatus !== 'approved' : c.lifeStatus !== 'approved';
      return { key: c.key, label: c.label, last: baseline[c.key] ?? null, life, placeholder, cycle: 0, done: false };
    });
    for (const c of comps) {
      if (c.last === null) {
        warnings.push({ code: 'missing_install_year', severity: 'warning', assetId: asset.id, message: `${asset.name}: no installed or last-renewed year for ${c.label}; its renewals are not modeled.` });
        c.done = true;
      } else if (c.life === null) {
        warnings.push({ code: 'missing_life', severity: 'warning', assetId: asset.id, message: `${asset.name}: no expected life for ${c.label}; its renewals are not modeled.` });
        c.done = true;
      }
    }

    // Product-change timeline: year from which `future` is on the ground.
    let productSwitchYear: number | null = null;
    const productAt = (y: number) => (productSwitchYear !== null && y >= productSwitchYear ? future : current);
    const resetYears: { year: number; scope: WorkScope }[] = [];
    const assetEvents: PlanEvent[] = [];
    const prevYearByComp: Record<string, number> = {};

    // ---- renewals: repeatedly pick the earliest pending component renewal.
    for (let guard = 0; guard < 500; guard++) {
      type Cand = { c: CompState; key: string; due: number; year: number; scope: WorkScope; skipped: boolean; moved: boolean };
      const cands: Cand[] = [];
      for (const c of comps) {
        if (c.done || c.last === null || c.life === null) continue;
        const due = c.last + c.life;
        const key = `${asset.id}:${c.key}:${c.cycle + 1}`;
        const scopeId = renewalScopeFor(book, asset, productAt(due), c.key);
        const scope = scopeId ? scopeById(book, scopeId) : undefined;
        if (!scope) {
          warnings.push({ code: 'missing_renewal_scope', severity: 'warning', assetId: asset.id, message: `${asset.name}: no approved renewal scope for ${c.label}; renewals are not modeled.` });
          c.done = true;
          continue;
        }
        const ov = overrideFor(plan, key);
        let year = Math.max(due, start);
        let moved = false;
        if (ov?.action === 'move' && ov.year !== undefined) {
          year = Math.max(ov.year, start);
          moved = true;
        }
        cands.push({ c, key, due, year, scope, skipped: ov?.action === 'skip', moved });
      }
      if (cands.length === 0) break;
      cands.sort((a, b) => a.year - b.year || b.scope.resetsComponents.length - a.scope.resetsComponents.length);
      const pick = cands[0]!;
      if (pick.year > end) {
        for (const c of cands) c.c.done = true;
        break;
      }
      if (pick.skipped) {
        warnings.push({ code: 'skipped', severity: 'warning', assetId: asset.id, eventKey: pick.key, message: `${pick.scope.label} at ${asset.name} (due ${pick.due}) is skipped in this scenario; the surface stays past its expected life.` });
        pick.c.done = true;
        continue;
      }

      const installs = pick.scope.eligibleProductIds.length > 0;
      let productId: string | null = productAt(pick.year)?.id ?? null;
      if (installs && future && pick.scope.eligibleProductIds.includes(future.id) && productSwitchYear === null) {
        productSwitchYear = pick.year;
        productId = future.id;
      } else if (installs && productId && !pick.scope.eligibleProductIds.includes(productId)) {
        productId = null;
      }

      const flags: PlanEvent['flags'] = [];
      const notes: string[] = [];
      if (pick.due < start) flags.push('backlog', 'overdue');
      if (pick.moved) flags.push('user_moved');
      if (pick.year > Math.max(pick.due, start) || (pick.due < start && pick.year > start)) {
        flags.push('deferred');
        notes.push(`Deferred: work happens ${pick.year - pick.due} year(s) after the expected end of life (${pick.due}). Deferral does not add physical life.`);
        warnings.push({ code: 'deferred', severity: 'warning', assetId: asset.id, eventKey: pick.key, message: `${pick.scope.label} at ${asset.name} is ${pick.year - pick.due} year(s) past its expected life when performed (${pick.year}).` });
      }
      if (pick.year < pick.due && pick.due >= start) flags.push('advanced');
      if (pick.c.placeholder) flags.push('placeholder_life');
      const prev = prevYearByComp[pick.c.key];
      if (prev !== undefined && pick.year <= prev) {
        warnings.push({ code: 'schedule_conflict', severity: 'warning', assetId: asset.id, eventKey: pick.key, message: `${pick.scope.label} at ${asset.name} is scheduled for ${pick.year}, not after the previous renewal (${prev}). Check the moved years.` });
      }

      // Absorb other components this scope resets that are due in the same year.
      for (const other of cands.slice(1)) {
        if (other.c !== pick.c && pick.scope.resetsComponents.includes(other.c.key) && other.year === pick.year && !other.moved) {
          notes.push(`Includes ${other.c.label} renewal that was also due (${other.due}); not charged twice.`);
        }
      }

      const ev: PlanEvent = {
        key: pick.key,
        assetId: asset.id,
        campusId: asset.campusId,
        scopeId: pick.scope.id,
        workType: pick.scope.workType,
        costCategory: pick.scope.costCategory,
        year: pick.year,
        dueYear: pick.due,
        originalDueYear: pick.due < pick.year || pick.due < start ? pick.due : null,
        componentKey: pick.c.key,
        cycle: pick.c.cycle + 1,
        productId,
        label: `${pick.scope.label} — ${asset.name}`,
        flags,
        notes,
      };
      assetEvents.push(ev);
      resetYears.push({ year: pick.year, scope: pick.scope });

      // Apply resets: the scope's components restart; life follows the product now installed.
      const installed = productAt(pick.year);
      for (const c of comps) {
        const resets = c === pick.c || pick.scope.resetsComponents.includes(c.key);
        if (!resets || c.done) continue;
        if (c !== pick.c) {
          // Only advance another component's cycle if it was genuinely reset by this scope.
          if (c.last !== null && c.last >= pick.year) continue;
        }
        c.last = pick.year;
        c.cycle += 1;
        prevYearByComp[c.key] = pick.year;
        if (installs && installed) {
          const spec = installed.components.find((pc) => pc.key === c.key);
          if (spec) {
            c.life = spec.lifeYears;
            c.placeholder = spec.lifeStatus !== 'approved';
            if (c.life === null) {
              warnings.push({ code: 'missing_life', severity: 'warning', assetId: asset.id, message: `${asset.name}: ${installed.name} has no expected life for ${c.label}; later renewals are not modeled.` });
              c.done = true;
            }
          }
        }
      }
    }

    // A renewal shortly before a replacement that resets the same component is usually wasted.
    for (const ev of assetEvents) {
      if (ev.workType !== 'resurface') continue;
      const repl = assetEvents.find((o) => o.workType === 'replacement' && o.year > ev.year && o.year - ev.year <= 3 && scopeById(book, o.scopeId)?.resetsComponents.includes(ev.componentKey ?? ''));
      if (repl) {
        ev.notes.push(`Full replacement follows in ${repl.year}; consider skipping this resurfacing or moving the replacement earlier.`);
        warnings.push({ code: 'renewal_before_replacement', severity: 'warning', assetId: asset.id, eventKey: ev.key, message: `${asset.name}: resurfacing in ${ev.year} is followed by full replacement in ${repl.year}. Consider skipping the resurfacing or advancing the replacement.` });
      }
    }

    // Lead component next-due year (may fall after the horizon).
    const lead = comps[0];
    nextDue[asset.id] = lead && lead.last !== null && lead.life !== null ? lead.last + lead.life : null;

    // ---- inspection-recommended near-term work from the latest inspection.
    const latest = latestInspection(district, asset.id);
    const forcedServices = new Map<string, number>();
    if (latest) {
      for (const est of latest.estimates) {
        if (est.amount === null || est.amount === 0) continue; // unknown → no event; genuine zero → nothing needed
        const scope = scopeForWorkType(book, asset, est.workType);
        if (!scope) {
          warnings.push({ code: 'missing_scope', severity: 'warning', assetId: asset.id, message: `${asset.name}: no approved scope for recommended "${est.label}".` });
          continue;
        }
        const isService = servicesFor(book, asset, productAt(start)).some((s) => s.scopeId === scope.id);
        if (isService) {
          forcedServices.set(scope.id, start);
          continue;
        }
        const key = `${asset.id}:insp:${scope.id}`;
        const ov = overrideFor(plan, key);
        if (ov?.action === 'skip') continue;
        const year = ov?.action === 'move' && ov.year !== undefined ? Math.max(ov.year, start) : start;
        if (year > end) continue;
        assetEvents.push({
          key,
          assetId: asset.id,
          campusId: asset.campusId,
          scopeId: scope.id,
          workType: scope.workType,
          costCategory: scope.costCategory,
          year,
          dueYear: start,
          originalDueYear: Number(latest.observedOn.slice(0, 4)),
          componentKey: null,
          cycle: 1,
          productId: null,
          label: `${scope.label} — ${asset.name} (inspection ${latest.observedOn})`,
          flags: ['backlog', 'inspection_estimate', ...(ov ? (['user_moved'] as const) : [])],
          notes: [`Recommended by the ${latest.observedOn} inspection. Historical estimate $${est.amount.toLocaleString('en-US')} (${latest.estimateBaseYear} dollars) is shown for reference only and is not a current quotation.`],
        });
      }
    }

    // ---- recurring services, re-anchored after each occurrence and each reset.
    const specScopes = new Set<string>();
    for (let y = start; y <= end; y++) for (const s of servicesFor(book, asset, productAt(y))) specScopes.add(s.scopeId);
    for (const scopeId of specScopes) {
      const scope = scopeById(book, scopeId);
      if (!scope) continue;
      const hist = district.serviceRecords.filter((r) => r.assetId === asset.id && r.workType === scope.workType).map((r) => r.year);
      // No completed record on file → the first occurrence is scheduled in the start year,
      // without claiming it is overdue (we do not know when it was last done).
      let last: number | null = hist.length ? Math.max(...hist) : null;
      const noRecord = hist.length === 0;
      // A resurface that also restripes counts as the last restripe.
      for (const rec of district.serviceRecords.filter((r) => r.assetId === asset.id && RENEWAL_TYPES.includes(r.workType))) {
        const rs = scopeForWorkType(book, asset, rec.workType);
        if (rs?.resetsServices.includes(scopeId) && (last === null || rec.year > last)) last = rec.year;
      }
      let n = 0;
      for (let y = start; y <= end; y++) {
        if (resetYears.some((r) => r.year === y && r.scope.resetsServices.includes(scopeId))) {
          last = y;
          continue;
        }
        const spec = servicesFor(book, asset, productAt(y)).find((s) => s.scopeId === scopeId);
        if (!spec) continue;
        const forced = forcedServices.get(scopeId) === y;
        const due = last === null ? y : last + spec.intervalYears;
        if (!forced && due > y) continue;
        n += 1;
        const key = `${asset.id}:svc:${scopeId}:${n}`;
        const ov = overrideFor(plan, key);
        if (ov?.action === 'skip') {
          last = y;
          continue;
        }
        let year = y;
        const flags: PlanEvent['flags'] = [];
        if (ov?.action === 'move' && ov.year !== undefined) {
          year = Math.max(ov.year, start);
          flags.push('user_moved');
        }
        if (due < start && last !== null) flags.push('backlog', 'overdue');
        if (spec.status !== 'approved') flags.push('placeholder_life');
        if (forced) flags.push('inspection_estimate');
        const svcNotes = forced ? ['Recommended by the latest inspection.'] : [];
        if (noRecord && n === 1 && last === null) svcNotes.push('No completed record of this service is on file; first occurrence scheduled in the start year.');
        if (year <= end) {
          assetEvents.push({
            key,
            assetId: asset.id,
            campusId: asset.campusId,
            scopeId,
            workType: scope.workType,
            costCategory: scope.costCategory,
            year,
            dueYear: Math.max(due, start),
            originalDueYear: due < start && flags.includes('overdue') ? due : null,
            componentKey: null,
            cycle: n,
            productId: productAt(year)?.id ?? null,
            label: `${scope.label} — ${asset.name}`,
            flags,
            notes: svcNotes,
          });
        }
        last = year;
        if (year > y) y = year; // re-anchor after a moved occurrence
      }
    }

    // Drop services scheduled in a year where a renewal on this asset already resets them.
    for (const ev of assetEvents) events.push(ev);
  }
  events.sort((a, b) => a.year - b.year || a.campusId.localeCompare(b.campusId) || a.assetId.localeCompare(b.assetId) || a.key.localeCompare(b.key));
  return { events, warnings, nextDue };
}

export function latestInspection(district: District, assetId: string): Inspection | undefined {
  return district.inspections
    .filter((i) => i.assetId === assetId)
    .sort((a, b) => (a.observedOn < b.observedOn ? 1 : a.observedOn > b.observedOn ? -1 : 0))[0];
}
