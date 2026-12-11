/**
 * Canonical domain types for the District Facility Planner calculation engine.
 *
 * Everything the engine needs arrives in a single PlanningContext built from ONE
 * published price-book revision (which also snapshots products, work scopes and
 * rules) plus one district's baseline records and one scenario. The engine is a
 * pure function of that context: no I/O, no clock, no randomness.
 */

export type Unit = 'SF' | 'SY' | 'LF' | 'EA' | 'LS';

export type SurfaceCategory = 'track' | 'turf' | 'court' | 'gym_floor' | 'other';

export type WorkType =
  | 'inspection'
  | 'cleaning'
  | 'repair'
  | 'restripe'
  | 'wash_restripe'
  | 'resurface'
  | 'replacement'
  | 'removal';

export type CostCategory = 'capital' | 'maintenance' | 'operating';

/** How sure we are of an assumption. 'placeholder' and 'synthetic' never look final in the UI.
 *  'proposed' = measured (e.g. a satellite takeoff) but not yet approved by an administrator;
 *  the engine never prices from a proposed quantity. */
export type DataStatus = 'approved' | 'placeholder' | 'historical' | 'synthetic' | 'unknown' | 'proposed';

/** How a quantity was measured (takeoff skill statuses). */
export type MeasurementStatus = 'surveyed' | 'imagery_measured' | 'geometry_calculated' | 'estimated';

export interface QuantityMeasurement {
  method: string; // e.g. 'Google Earth Pro polygons (KML)', 'OpenStreetMap geometry'
  measurementStatus: MeasurementStatus;
  imageryDate: string | null; // YYYY, YYYY-MM or YYYY-MM-DD as recorded; null = not recorded
  polygonCount: number;
  source: string; // file name + checksum, or query
  measuredOn: string; // YYYY-MM-DD the takeoff was run
  /** Views of the surface captured with the takeoff (3D and top-down), shown at approval. */
  images?: TakeoffImage[];
}

/**
 * A picture captured with a takeoff. `src` is a KMZ-relative path while the file is being read,
 * then `storage:<bucket>/<path>` (live) or a `data:` URL (demo) once saved. Imagery is
 * Google's: keep `attribution` with the picture wherever it is shown.
 */
export interface TakeoffImage {
  src: string;
  view: '3d' | 'top_down' | 'photo';
  caption: string;
  imageryDate: string | null;
  attribution: string;
}

export type Condition = 'Good' | 'Fair' | 'Poor' | 'Critical';

/** Low / base / high uncertainty range. NOT a size band. */
export interface Range {
  low: number;
  base: number;
  high: number;
}

// ---------------------------------------------------------------- catalog

export interface ComponentSpec {
  key: string; // e.g. 'wear_layer', 'system', 'carpet', 'base', 'lighting'
  label: string;
  lifeYears: number | null; // null = unknown, never assumed
  lifeStatus: DataStatus;
}

export interface ServiceSpec {
  scopeId: string;
  intervalYears: number;
  status: DataStatus;
}

export interface Product {
  id: string;
  name: string;
  manufacturer: string;
  brand?: string;
  category: SurfaceCategory;
  /** Only approved Tarkett Sports products may be offered for future work. */
  approvedForFutureWork: boolean;
  components: ComponentSpec[];
  services: ServiceSpec[];
  /** Which work scope renews each component when it reaches end of life. */
  renewalScopes: Record<string, string>;
  status: DataStatus;
  notes?: string;
}

export interface WorkScope {
  id: string;
  label: string;
  workType: WorkType;
  category: SurfaceCategory;
  costCategory: CostCategory;
  /** Component clocks this work resets. Repairs/cleaning/restriping reset none. */
  resetsComponents: string[];
  /** Service clocks this work resets (e.g. a resurface includes new striping). */
  resetsServices: string[];
  /** Approved products this scope may install. Empty = scope installs no product. */
  eligibleProductIds: string[];
  /** Weeks the facility is out of service while the work happens (rental downtime). */
  downtimeWeeks: number;
  /** Quantity basis: which asset quantity unit the scope is measured in. */
  quantityUnit: Unit;
}

// ---------------------------------------------------------------- pricing

export interface PriceTier {
  /** Inclusive lower bound of the size band, in the price item's unit. */
  minQty: number;
  /** Exclusive upper bound; null = no upper bound. */
  maxQty: number | null;
  unitPrice: Range;
}

export type TierMode = 'whole' | 'marginal';

export interface PriceItem {
  id: string;
  scopeId: string;
  /** null = applies to the scope regardless of product. Product-specific items win. */
  productId: string | null;
  unit: Unit;
  /** whole: the band containing the total quantity prices every unit.
   *  marginal: each band prices only the quantity inside it. Must be set explicitly. */
  tierMode: TierMode;
  tiers: PriceTier[];
  /** Lump-sum per project in addition to unit pricing (e.g. lump-sum scopes). */
  lumpSum: Range | null;
  minimumCharge: number | null;
  mobilization: number | null;
  /** Year the price is expressed in. Escalation runs from here exactly once. */
  baseYear: number;
  sourceDate: string; // ISO date of the source document
  sourceRef: string;
  status: DataStatus;
}

export interface VolumeTier {
  minQty: number;
  maxQty: number | null;
  discountPct: number; // 0.05 = 5 %
}

export interface BundleRule {
  id: string;
  label: string;
  eligibleScopeIds: string[];
  /** null = any product eligible for the scopes. */
  eligibleProductIds: string[] | null;
  unit: Unit;
  /** Maximum years between the earliest and latest member (0 = same calendar year). */
  maxSpanYears: number;
  maxSites: number | null;
  /** Combine member quantities to select the price item's size band. */
  combineQuantityForSizeBand: boolean;
  /** Volume discount on combined quantity (whole-quantity basis). */
  volumeTiers: VolumeTier[];
  /** If both a better size band and a volume discount apply, may they stack? */
  allowStacking: boolean;
  /** Mobilization charged once per bundle (largest member mobilization). */
  sharedMobilization: boolean;
  /** Bundle-level minimum charge replaces member minimums when set. */
  minimumCharge: number | null;
  status: DataStatus;
}

export interface Allowance {
  key: 'design' | 'permitting' | 'contingency' | 'tax' | 'bond' | string;
  label: string;
  pct: number;
  appliesTo: CostCategory[];
  status: DataStatus;
}

/** Optional approved rule: extra cost per year a renewal is deferred past due. */
export interface DeferralRule {
  scopeId: string;
  pctPerYear: number;
  capPct: number | null;
  sourceRef: string;
}

export interface PriceBook {
  id: string;
  revision: number;
  publishedAt: string; // ISO timestamp
  baseYear: number;
  /** Annual construction-cost escalation applied from each price's base year. */
  escalationRate: number;
  products: Product[];
  scopes: WorkScope[];
  items: PriceItem[];
  bundleRules: BundleRule[];
  allowances: Allowance[];
  deferralRules: DeferralRule[];
  /** Default component renewal scopes by category, for unmapped historical products. */
  categoryDefaults: Partial<Record<SurfaceCategory, { renewalScopes: Record<string, string>; services: ServiceSpec[] }>>;
  synthetic?: boolean;
}

// ---------------------------------------------------------------- district baseline

export interface Quantity {
  value: number;
  unit: Unit;
  status: DataStatus;
  sourceRef?: string;
  /** Present when the quantity came from a takeoff. Preliminary, not construction-grade. */
  measurement?: QuantityMeasurement;
}

export interface AssetComponent {
  key: string;
  label: string;
  installedYear: number | null;
  lifeYears: number | null;
  lifeStatus: DataStatus;
}

export interface ExistingProduct {
  manufacturer: string | null;
  productName: string | null; // historical name, never rewritten
  /** Explicit, approved mapping to a current catalog product, or null. */
  mappedProductId: string | null;
  mappingApproved: boolean;
}

export interface Asset {
  id: string;
  campusId: string;
  name: string;
  category: SurfaceCategory;
  quantities: Quantity[];
  existing: ExistingProduct;
  components: AssetComponent[];
  status: 'active' | 'retired';
}

export interface Campus {
  id: string;
  name: string;
  code?: string;
}

export interface CostEstimate {
  amount: number | null; // null = unknown/not provided; 0 = genuine zero
  label: string;
  workType: WorkType;
}

export interface Inspection {
  id: string;
  assetId: string;
  observedOn: string; // ISO date
  inspector: string | null;
  condition: Condition | null;
  summary: string;
  recommendations: string;
  estimates: CostEstimate[];
  /** Estimate year basis (the inspection year). Historical, never a quotation. */
  estimateBaseYear: number;
  priorityAdjust: number;
}

export interface ServiceRecord {
  id: string;
  assetId: string;
  year: number;
  date: string | null;
  workType: WorkType;
  performedBy: string | null;
  description: string;
  cost: number | null;
}

export interface District {
  id: string;
  slug: string;
  name: string;
  synthetic: boolean;
  campuses: Campus[];
  assets: Asset[];
  inspections: Inspection[];
  serviceRecords: ServiceRecord[];
  rentalProfiles: RentalProfile[];
}

// ---------------------------------------------------------------- rental

export interface RentalSeason {
  label: string;
  weeks: number;
  /** Hours per week the facility is open to outside renters AFTER school/team use. */
  rentableHoursPerWeek: number;
}

export interface RentalExpense {
  key: string;
  label: string;
  perBookedHour: number;
  pctOfRevenue: number;
  /** True when this cost is already in the facility ledger; excluded here to avoid double counting. */
  includedElsewhere: boolean;
}

export interface RentalProfile {
  id: string;
  name: string;
  assetIds: string[];
  hourlyRate: number;
  seasons: RentalSeason[];
  closureWeeks: number;
  utilization: { conservative: number; base: number; optimistic: number };
  annualRateGrowth: number;
  expenses: RentalExpense[];
  assumptionDate: string;
  status: DataStatus;
}

// ---------------------------------------------------------------- scenario

export interface EventOverride {
  /** Stable event key, e.g. "asset-1:wear_layer:1". */
  eventKey: string;
  action: 'move' | 'skip';
  year?: number;
}

export interface AssetPlan {
  /** Approved product to install at the next product-installing renewal. */
  futureProductId?: string | null;
  overrides: EventOverride[];
  excluded?: boolean;
}

export interface ProjectBundle {
  id: string;
  name: string;
  ruleId: string;
  eventKeys: string[];
}

export type FundingStatus = 'assumed' | 'applied' | 'awarded' | 'received';

export interface FundingSource {
  id: string;
  label: string;
  year: number;
  amount: number;
  status: FundingStatus;
  /** Must be explicitly true for assumed/applied sources to count. */
  include: boolean;
}

export interface Loan {
  id: string;
  label: string;
  kind: 'loan' | 'bond';
  year: number; // proceeds received
  principal: number;
  annualRate: number;
  termYears: number;
  feesPct: number;
  /** Share of principal left unpaid by the level payments and repaid at maturity. */
  balloonPct: number;
  /** Optional supplied debt-service schedule; overrides amortization when present. */
  schedule?: { year: number; principal: number; interest: number }[];
}

export interface FinancialAssumptions {
  inflationRate: number; // general inflation for constant-dollar view
  discountRate: number; // nominal discount rate for present value
  openingReserve: number;
  annualContribution: number;
  contributionGrowth: number;
  reserveReturnRate: number;
  fundingSources: FundingSource[];
  loans: Loan[];
  /** Apply net rental contribution to the reserve. */
  applyRentalToReserve: boolean;
}

export interface RentalScenario {
  enabled: boolean;
  case: 'conservative' | 'base' | 'optimistic';
  /** District edits of the preloaded profiles, keyed by profile id. */
  profileOverrides: Record<string, Partial<Omit<RentalProfile, 'id' | 'assetIds'>>>;
}

export interface Scenario {
  id: string;
  districtId: string;
  name: string;
  planningStartYear: number;
  assetPlans: Record<string, AssetPlan>;
  bundles: ProjectBundle[];
  financial: FinancialAssumptions;
  rental: RentalScenario;
}

export interface PlanningContext {
  priceBook: PriceBook;
  district: District;
  scenario: Scenario;
  /** ISO date the calculation represents (for staleness). Supplied, never read from a clock. */
  asOf: string;
}

// ---------------------------------------------------------------- results

export type EventFlag =
  | 'backlog'
  | 'overdue'
  | 'deferred'
  | 'advanced'
  | 'user_moved'
  | 'placeholder_life'
  | 'unpriced'
  | 'synthetic_price'
  | 'covered_by_replacement'
  | 'inspection_estimate';

export interface PlanEvent {
  key: string;
  assetId: string;
  campusId: string;
  scopeId: string;
  workType: WorkType;
  costCategory: CostCategory;
  year: number;
  dueYear: number;
  /** Original due year for backlog/overdue/deferred events. */
  originalDueYear: number | null;
  componentKey: string | null;
  cycle: number;
  productId: string | null;
  label: string;
  flags: EventFlag[];
  notes: string[];
}

export interface LineItem {
  id: string;
  eventKey: string;
  assetId: string;
  campusId: string;
  year: number;
  kind: 'work' | 'mobilization' | 'minimum_charge_topup' | 'allowance' | 'deferral' | 'discount';
  costCategory: CostCategory | 'allowance';
  label: string;
  quantity: number | null;
  unit: Unit | null;
  /** Base-year dollars before escalation. null = unpriced. */
  baseYearAmount: Range | null;
  /** Nominal (escalated) dollars in the event year. null = unpriced. */
  amount: Range | null;
  priceItemId: string | null;
  bundleId: string | null;
  explanation: string[];
}

export interface UnpricedEvent {
  eventKey: string;
  assetId: string;
  year: number;
  label: string;
  reason: string;
}

export interface Warning {
  code: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
  assetId?: string;
  eventKey?: string;
}

export interface YearRow {
  year: number;
  index: number;
  capital: number;
  maintenance: number;
  operating: number;
  allowance: number;
  total: number;
  totalLow: number;
  totalHigh: number;
  constantDollars: number;
  presentValue: number;
  cumulative: number;
  fundingSources: number;
  loanProceeds: number;
  debtPrincipal: number;
  debtInterest: number;
  financingFees: number;
  debtService: number;
  rentalGross: number;
  rentalExpenses: number;
  rentalNet: number;
  contribution: number;
  interestEarned: number;
  reserveOpening: number;
  reserveEnding: number;
  shortfall: number;
  shortfallBeforeRental: number;
  unpricedCount: number;
}

export interface DebtSchedule {
  loanId: string;
  label: string;
  rows: { year: number; opening: number; principal: number; interest: number; closing: number }[];
  outstandingAfterHorizon: number;
  totalInterest: number;
  fees: number;
}

export interface RentalResult {
  profileId: string;
  name: string;
  rows: { year: number; availableHours: number; bookedHours: number; downtimeWeeks: number; rate: number; gross: number; expenses: number; net: number }[];
  breakEvenUtilization: number | null;
  excludedExpenses: string[];
}

export interface AssetStatus {
  assetId: string;
  campusId: string;
  name: string;
  category: SurfaceCategory;
  lastInspectedOn: string | null;
  inspectionAgeMonths: number | null;
  stale: boolean;
  condition: Condition | null;
  surfaceYear: number | null;
  age: number | null;
  expectedLife: number | null;
  lifeStatus: DataStatus;
  remainingLife: number | null;
  projectedRenewalYear: number | null;
  priorityScore: number | null;
  priorityRank: number | null;
  lastRepairYear: number | null;
  lastWashRestripeYear: number | null;
  estimateCompleteness: number; // 0..1 share of planned events priced
}

export interface PlanResult {
  startYear: number;
  endYear: number;
  priceBookId: string;
  priceRevision: number;
  asOf: string;
  events: PlanEvent[];
  lineItems: LineItem[];
  unpriced: UnpricedEvent[];
  warnings: Warning[];
  years: YearRow[];
  debt: DebtSchedule[];
  rental: RentalResult[];
  assets: AssetStatus[];
  totals: {
    ownershipNominal: Range;
    ownershipConstant: number;
    ownershipPresentValue: number;
    capital: number;
    maintenance: number;
    operating: number;
    allowance: number;
    debtInterest: number;
    financingFees: number;
    rentalGross: number;
    rentalNet: number;
    fundingSources: number;
    cumulativeShortfall: number;
    cumulativeShortfallBeforeRental: number;
    firstShortfallYear: number | null;
    requiredLevelContribution: number | null;
    requiredLevelContributionBeforeRental: number | null;
    endingReserve: number;
    outstandingDebtAfterHorizon: number;
    unpricedCount: number;
    complete: boolean;
  };
  checksum: string;
}
