/**
 * Runtime validation shared by the browser, Netlify functions and Claude CLI scripts.
 * Any data crossing a trust boundary (scenario saves, price-book drafts, imports) goes
 * through these schemas. Unknown keys are stripped, so client-supplied price or discount
 * fields can never reach the engine through a scenario.
 */
import { z } from 'zod';
import type { PriceBook, Product, Scenario, WorkScope } from '../engine/types';

const year = z.number().int().min(1950).max(2150);
const money = z.number().finite();
const status = z.enum(['approved', 'placeholder', 'historical', 'synthetic', 'unknown', 'proposed']);
export const measurementSchema = z.object({
  method: z.string().min(1).max(200),
  measurementStatus: z.enum(['surveyed', 'imagery_measured', 'geometry_calculated', 'estimated']),
  imageryDate: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/).nullable(),
  polygonCount: z.number().int().min(0),
  source: z.string().max(500),
  measuredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  images: z.array(z.object({
    // stored pictures only: a storage path (live) or an inline image (demo, size-capped)
    src: z.string().max(1_500_000).regex(/^(storage:[a-z0-9-]+\/[A-Za-z0-9._\/-]+|data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+)$/),
    view: z.enum(['3d', 'top_down', 'photo']),
    caption: z.string().max(300),
    imageryDate: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/).nullable(),
    attribution: z.string().min(1).max(200),
  })).max(12).optional(),
});
const unit = z.enum(['SF', 'SY', 'LF', 'EA', 'LS']);
const category = z.enum(['track', 'turf', 'court', 'gym_floor', 'other']);
export const workType = z.enum(['inspection', 'cleaning', 'repair', 'restripe', 'wash_restripe', 'resurface', 'replacement', 'removal']);
const costCategory = z.enum(['capital', 'maintenance', 'operating']);
const range = z.object({ low: money, base: money, high: money }).refine((r) => r.low <= r.base && r.base <= r.high, 'low ≤ base ≤ high');

export const productSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  manufacturer: z.string().min(1),
  brand: z.string().optional(),
  category,
  approvedForFutureWork: z.boolean(),
  components: z.array(z.object({ key: z.string().min(1), label: z.string(), lifeYears: z.number().positive().nullable(), lifeStatus: status })),
  services: z.array(z.object({ scopeId: z.string(), intervalYears: z.number().int().positive(), status })),
  renewalScopes: z.record(z.string(), z.string()),
  status,
  notes: z.string().optional(),
}) satisfies z.ZodType<Product>;

export const scopeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  workType,
  category,
  costCategory,
  resetsComponents: z.array(z.string()),
  resetsServices: z.array(z.string()),
  eligibleProductIds: z.array(z.string()),
  downtimeWeeks: z.number().min(0).max(52),
  quantityUnit: unit,
}) satisfies z.ZodType<WorkScope>;

const tier = z.object({ minQty: z.number().min(0), maxQty: z.number().positive().nullable(), unitPrice: range });

export const priceItemSchema = z.object({
  id: z.string().min(1),
  scopeId: z.string().min(1),
  productId: z.string().nullable(),
  unit,
  tierMode: z.enum(['whole', 'marginal']),
  tiers: z.array(tier),
  lumpSum: range.nullable(),
  minimumCharge: money.nonnegative().nullable(),
  mobilization: money.nonnegative().nullable(),
  baseYear: year,
  sourceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sourceRef: z.string().min(1),
  status,
});

export const bundleRuleSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  eligibleScopeIds: z.array(z.string()).min(1),
  eligibleProductIds: z.array(z.string()).nullable(),
  unit,
  maxSpanYears: z.number().int().min(0).max(5),
  maxSites: z.number().int().positive().nullable(),
  combineQuantityForSizeBand: z.boolean(),
  volumeTiers: z.array(z.object({ minQty: z.number().min(0), maxQty: z.number().positive().nullable(), discountPct: z.number().min(0).max(0.5) })),
  allowStacking: z.boolean(),
  sharedMobilization: z.boolean(),
  minimumCharge: money.nonnegative().nullable(),
  status,
});

export const priceBookContentSchema = z.object({
  baseYear: year,
  escalationRate: z.number().min(-0.05).max(0.25),
  items: z.array(priceItemSchema),
  bundleRules: z.array(bundleRuleSchema),
  allowances: z.array(z.object({ key: z.string(), label: z.string(), pct: z.number().min(0).max(1), appliesTo: z.array(costCategory), status })),
  deferralRules: z.array(z.object({ scopeId: z.string(), pctPerYear: z.number().min(0).max(1), capPct: z.number().min(0).max(5).nullable(), sourceRef: z.string().min(1) })),
  categoryDefaults: z.record(
    z.string(),
    z.object({ renewalScopes: z.record(z.string(), z.string()), services: z.array(z.object({ scopeId: z.string(), intervalYears: z.number().int().positive(), status })) }),
  ),
  notes: z.string().optional(),
});
export type PriceBookContent = z.infer<typeof priceBookContentSchema>;

/** Semantic checks beyond shape: overlaps, gaps, references, and tier modes. */
export function validatePriceBook(pb: Pick<PriceBook, 'items' | 'bundleRules' | 'scopes' | 'products' | 'deferralRules' | 'categoryDefaults'>): string[] {
  const errs: string[] = [];
  const scopeIds = new Set(pb.scopes.map((s) => s.id));
  const productIds = new Set(pb.products.map((p) => p.id));
  const seen = new Set<string>();
  for (const it of pb.items) {
    if (!scopeIds.has(it.scopeId)) errs.push(`Price ${it.id}: unknown work scope ${it.scopeId}.`);
    if (it.productId && !productIds.has(it.productId)) errs.push(`Price ${it.id}: unknown product ${it.productId}.`);
    const k = `${it.scopeId}|${it.productId ?? '*'}`;
    if (seen.has(k)) errs.push(`Price ${it.id}: duplicates another price for the same scope and product.`);
    seen.add(k);
    const t = [...it.tiers].sort((a, b) => a.minQty - b.minQty);
    for (let i = 0; i < t.length; i++) {
      const cur = t[i]!;
      if (cur.maxQty !== null && cur.maxQty <= cur.minQty) errs.push(`Price ${it.id}: size band ${cur.minQty}–${cur.maxQty} is empty.`);
      const next = t[i + 1];
      if (next) {
        if (cur.maxQty === null) errs.push(`Price ${it.id}: an unbounded band is followed by another band.`);
        else if (cur.maxQty > next.minQty) errs.push(`Price ${it.id}: size bands overlap at ${next.minQty}.`);
        else if (cur.maxQty < next.minQty) errs.push(`Price ${it.id}: gap between ${cur.maxQty} and ${next.minQty} would leave quantities unpriced.`);
      }
    }
    if (t.length === 0 && !it.lumpSum) errs.push(`Price ${it.id}: needs size bands or a lump sum.`);
  }
  for (const b of pb.bundleRules) {
    for (const s of b.eligibleScopeIds) if (!scopeIds.has(s)) errs.push(`Bundle rule ${b.id}: unknown scope ${s}.`);
    if (b.volumeTiers.length === 0 && !b.combineQuantityForSizeBand && !b.sharedMobilization) errs.push(`Bundle rule ${b.id}: gives no pricing benefit.`);
  }
  for (const d of pb.deferralRules) if (!scopeIds.has(d.scopeId)) errs.push(`Deferral rule: unknown scope ${d.scopeId}.`);
  for (const p of pb.products) {
    for (const [comp, sid] of Object.entries(p.renewalScopes)) if (!scopeIds.has(sid)) errs.push(`Product ${p.name}: renewal scope ${sid} for ${comp} does not exist.`);
    for (const s of p.services) if (!scopeIds.has(s.scopeId)) errs.push(`Product ${p.name}: service scope ${s.scopeId} does not exist.`);
  }
  for (const s of pb.scopes) for (const pid of s.eligibleProductIds) if (!productIds.has(pid)) errs.push(`Scope ${s.label}: unknown product ${pid}.`);
  return errs;
}

// ------------------------------------------------------------------ scenario

const fundingSource = z.object({ id: z.string(), label: z.string().max(120), year, amount: money.nonnegative(), status: z.enum(['assumed', 'applied', 'awarded', 'received']), include: z.boolean() });
const loan = z.object({
  id: z.string(),
  label: z.string().max(120),
  kind: z.enum(['loan', 'bond']),
  year,
  principal: money.nonnegative(),
  annualRate: z.number().min(0).max(0.3),
  termYears: z.number().int().min(1).max(40),
  feesPct: z.number().min(0).max(0.2),
  balloonPct: z.number().min(0).max(1),
  schedule: z.array(z.object({ year, principal: money, interest: money })).optional(),
});

const rentalOverride = z
  .object({
    name: z.string(),
    hourlyRate: money.nonnegative(),
    seasons: z.array(z.object({ label: z.string(), weeks: z.number().min(0).max(52), rentableHoursPerWeek: z.number().min(0).max(168) })),
    closureWeeks: z.number().min(0).max(52),
    utilization: z.object({ conservative: z.number().min(0).max(1), base: z.number().min(0).max(1), optimistic: z.number().min(0).max(1) }),
    annualRateGrowth: z.number().min(-0.1).max(0.2),
    expenses: z.array(z.object({ key: z.string(), label: z.string(), perBookedHour: money.nonnegative(), pctOfRevenue: z.number().min(0).max(1), includedElsewhere: z.boolean() })),
    assumptionDate: z.string(),
    status,
  })
  .partial();

export const scenarioBodySchema = z.object({
  planningStartYear: year,
  assetPlans: z.record(
    z.string(),
    z.object({
      futureProductId: z.string().nullable().optional(),
      overrides: z.array(z.object({ eventKey: z.string().max(200), action: z.enum(['move', 'skip']), year: year.optional() })).max(500),
      excluded: z.boolean().optional(),
    }),
  ),
  bundles: z.array(z.object({ id: z.string(), name: z.string().min(1).max(120), ruleId: z.string(), eventKeys: z.array(z.string()).max(200) })).max(100),
  financial: z.object({
    inflationRate: z.number().min(-0.05).max(0.2),
    discountRate: z.number().min(-0.05).max(0.25),
    openingReserve: money,
    annualContribution: money.nonnegative(),
    contributionGrowth: z.number().min(-0.1).max(0.2),
    reserveReturnRate: z.number().min(-0.05).max(0.2),
    fundingSources: z.array(fundingSource).max(100),
    loans: z.array(loan).max(30),
    applyRentalToReserve: z.boolean(),
  }),
  rental: z.object({
    enabled: z.boolean(),
    case: z.enum(['conservative', 'base', 'optimistic']),
    profileOverrides: z.record(z.string(), rentalOverride),
  }),
});
export type ScenarioBody = z.infer<typeof scenarioBodySchema>;

export function toScenario(id: string, districtId: string, name: string, body: ScenarioBody): Scenario {
  return { id, districtId, name, ...body } as Scenario;
}

// ------------------------------------------------------------------ imports

export const quantitySchema = z.object({ value: z.number().positive(), unit, status, sourceRef: z.string().optional(), measurement: measurementSchema.optional() });
const quantity = quantitySchema;

export const importBundleSchema = z.object({
  format: z.literal('dfp-import/1'),
  district: z.object({ slug: z.string().regex(/^[a-z0-9-]+$/), name: z.string().min(1), state: z.string().nullable().optional(), synthetic: z.boolean() }),
  source: z.object({ fileName: z.string(), sha256: z.string(), kind: z.string(), notes: z.array(z.string()) }),
  campuses: z.array(z.object({ externalKey: z.string(), name: z.string().min(1), address: z.string().nullable() })),
  assets: z.array(
    z.object({
      externalKey: z.string(),
      campusKey: z.string(),
      name: z.string().min(1),
      category,
      quantities: z.array(quantity),
      existing: z.object({ manufacturer: z.string().nullable(), productName: z.string().nullable(), colors: z.string().nullable(), texture: z.string().nullable() }),
      components: z.array(z.object({ key: z.string(), label: z.string(), installedYear: year.nullable(), lifeYears: z.number().positive().nullable(), lifeStatus: status })),
      notesInternal: z.string().nullable(),
      sourceRef: z.string(),
    }),
  ),
  inspections: z.array(
    z.object({
      naturalKey: z.string(),
      assetKey: z.string(),
      observedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      inspector: z.string().nullable(),
      condition: z.enum(['Good', 'Fair', 'Poor', 'Critical']).nullable(),
      summary: z.string(),
      recommendations: z.string(),
      estimates: z.array(z.object({ amount: money.nullable(), label: z.string(), workType })),
      estimateBaseYear: year,
      priorityAdjust: z.number(),
      reportRef: z.string().nullable(),
      sourceRef: z.string(),
    }),
  ),
  serviceRecords: z.array(
    z.object({
      naturalKey: z.string(),
      assetKey: z.string(),
      year,
      date: z.string().nullable(),
      workType,
      performedBy: z.string().nullable(),
      description: z.string(),
      cost: money.nullable(),
      sourceRef: z.string(),
    }),
  ),
  issues: z.array(z.object({ severity: z.enum(['info', 'warning', 'error']), code: z.string(), message: z.string(), ref: z.string().optional() })),
});
export type ImportBundle = z.infer<typeof importBundleSchema>;
