/**
 * SYNTHETIC DEMONSTRATION DATA — not a real district, not real pricing, not real product
 * specifications. Used for the public /demo experience, local development without a
 * database, Deploy Previews, and browser tests. Every record is status 'synthetic'.
 * Never copy these numbers into a production price book.
 */
import type { District, PriceBook, Product, RentalProfile, ServiceSpec, WorkScope } from '../engine/types';
import { productionScopes } from '../catalog/productionSeed';
import type { ScenarioBody } from '../schema';

const S = 'synthetic' as const;
const rg = (low: number, base: number, high: number) => ({ low, base, high });

const DOWNTIME: Record<string, number> = {
  'track-resurface': 6, 'track-replacement': 12, 'track-wash-restripe': 1, 'turf-replacement': 10,
  'court-resurface': 2, 'court-replacement': 8, 'gym-refinish': 3, 'gym-replacement': 8, 'gym-screen-recoat': 1,
};
const ELIGIBLE: Record<string, string[]> = {
  track: ['demo-track-a', 'demo-track-b'],
  turf: ['demo-turf-x'],
  court: ['demo-court-acrylic', 'demo-court-cushion'],
  gym_floor: ['demo-gym-maple'],
};

export const demoScopes: WorkScope[] = productionScopes.map((s) => ({
  ...s,
  downtimeWeeks: DOWNTIME[s.id] ?? 0,
  eligibleProductIds: s.costCategory === 'capital' ? ELIGIBLE[s.category] ?? [] : [],
}));

const svc = (scopeId: string, intervalYears: number): ServiceSpec => ({ scopeId, intervalYears, status: S });

export const demoProducts: Product[] = [
  {
    id: 'demo-track-a', name: 'Demo Track System A', manufacturer: 'Tarkett Sports (demo)', brand: 'Demo', category: 'track', approvedForFutureWork: true, status: S,
    components: [{ key: 'wear_layer', label: 'Track surface (wear layer)', lifeYears: 10, lifeStatus: S }, { key: 'system', label: 'Full system & base', lifeYears: 25, lifeStatus: S }],
    services: [svc('track-wash-restripe', 4), svc('track-inspection', 1)],
    renewalScopes: { wear_layer: 'track-resurface', system: 'track-replacement' },
    notes: 'Synthetic product for demonstration.',
  },
  {
    id: 'demo-track-b', name: 'Demo Track System B (premium)', manufacturer: 'Tarkett Sports (demo)', brand: 'Demo', category: 'track', approvedForFutureWork: true, status: S,
    components: [{ key: 'wear_layer', label: 'Track surface (wear layer)', lifeYears: 13, lifeStatus: S }, { key: 'system', label: 'Full system & base', lifeYears: 25, lifeStatus: S }],
    services: [svc('track-wash-restripe', 5), svc('track-inspection', 1)],
    renewalScopes: { wear_layer: 'track-resurface', system: 'track-replacement' },
  },
  {
    id: 'demo-turf-x', name: 'Demo Turf System X', manufacturer: 'Tarkett Sports (demo)', brand: 'Demo', category: 'turf', approvedForFutureWork: true, status: S,
    components: [{ key: 'carpet', label: 'Turf carpet', lifeYears: 10, lifeStatus: S }],
    services: [svc('turf-grooming', 1)],
    renewalScopes: { carpet: 'turf-replacement' },
  },
  {
    id: 'demo-court-acrylic', name: 'Demo Acrylic Court Surface', manufacturer: 'Tarkett Sports (demo)', brand: 'Demo', category: 'court', approvedForFutureWork: true, status: S,
    components: [{ key: 'wear_layer', label: 'Color coat', lifeYears: 7, lifeStatus: S }, { key: 'system', label: 'Court slab', lifeYears: 30, lifeStatus: S }],
    services: [svc('court-restripe', 4)],
    renewalScopes: { wear_layer: 'court-resurface', system: 'court-replacement' },
  },
  {
    id: 'demo-court-cushion', name: 'Demo Cushioned Court Surface', manufacturer: 'Tarkett Sports (demo)', brand: 'Demo', category: 'court', approvedForFutureWork: true, status: S,
    components: [{ key: 'wear_layer', label: 'Cushion color coat', lifeYears: 9, lifeStatus: S }, { key: 'system', label: 'Court slab', lifeYears: 30, lifeStatus: S }],
    services: [svc('court-restripe', 4)],
    renewalScopes: { wear_layer: 'court-resurface', system: 'court-replacement' },
  },
  {
    id: 'demo-gym-maple', name: 'Demo Maple Gym Floor', manufacturer: 'Tarkett Sports (demo)', brand: 'Demo', category: 'gym_floor', approvedForFutureWork: true, status: S,
    components: [{ key: 'wear_layer', label: 'Finish / wear layer', lifeYears: 10, lifeStatus: S }, { key: 'system', label: 'Floor system', lifeYears: 35, lifeStatus: S }],
    services: [svc('gym-screen-recoat', 1)],
    renewalScopes: { wear_layer: 'gym-refinish', system: 'gym-replacement' },
  },
];

const item = (id: string, scopeId: string, unit: PriceBook['items'][number]['unit'], tiers: [number, number | null, number, number, number][], extra: Partial<PriceBook['items'][number]> = {}): PriceBook['items'][number] => ({
  id, scopeId, productId: null, unit, tierMode: 'whole',
  tiers: tiers.map(([minQty, maxQty, l, b, h]) => ({ minQty, maxQty, unitPrice: rg(l, b, h) })),
  lumpSum: null, minimumCharge: null, mobilization: null, baseYear: 2026, sourceDate: '2026-01-01', sourceRef: 'SYNTHETIC demo price — not a quotation', status: S, ...extra,
});

export const demoPriceBook: PriceBook = {
  id: 'demo-pricebook', revision: 3, publishedAt: '2026-11-02T17:00:00Z', baseYear: 2026, escalationRate: 0.035, synthetic: true,
  products: demoProducts, scopes: demoScopes,
  items: [
    item('d-trk-resurf', 'track-resurface', 'SF', [[0, 40000, 3.4, 3.8, 4.3], [40000, 100000, 3.1, 3.45, 3.9], [100000, null, 2.85, 3.2, 3.6]], { mobilization: 12000, minimumCharge: 60000 }),
    item('d-trk-resurf-b', 'track-resurface', 'SF', [[0, 40000, 4.1, 4.6, 5.2], [40000, 100000, 3.75, 4.2, 4.75], [100000, null, 3.45, 3.85, 4.35]], { productId: 'demo-track-b', mobilization: 12000, minimumCharge: 60000 }),
    item('d-trk-replace', 'track-replacement', 'SF', [[0, 40000, 10.5, 12, 13.75], [40000, null, 9.6, 11, 12.6]], { mobilization: 28000 }),
    item('d-trk-wash', 'track-wash-restripe', 'LS', [], { lumpSum: rg(18500, 20500, 23000) }),
    item('d-trk-repair', 'track-repair', 'LS', [], { lumpSum: rg(3000, 4500, 6500) }),
    item('d-trk-insp', 'track-inspection', 'LS', [], { lumpSum: rg(600, 750, 900) }),
    item('d-turf-replace', 'turf-replacement', 'SF', [[0, 70000, 7.6, 8.4, 9.5], [70000, null, 7.1, 7.85, 8.9]], { mobilization: 30000 }),
    item('d-turf-groom', 'turf-grooming', 'LS', [], { lumpSum: rg(5500, 6500, 7800) }),
    item('d-court-resurf', 'court-resurface', 'EA', [[1, 4, 8200, 9100, 10400], [4, 8, 7400, 8200, 9300], [8, null, 6700, 7450, 8500]], { mobilization: 3500, minimumCharge: 12000 }),
    item('d-court-replace', 'court-replacement', 'EA', [[1, null, 62000, 70000, 82000]], { mobilization: 15000 }),
    item('d-court-stripe', 'court-restripe', 'EA', [[1, null, 750, 900, 1100]]),
    item('d-court-repair', 'court-repair', 'LS', [], { lumpSum: rg(2000, 3200, 4800) }),
    item('d-gym-refinish', 'gym-refinish', 'SF', [[0, null, 2.2, 2.6, 3.05]], { minimumCharge: 15000 }),
    item('d-gym-recoat', 'gym-screen-recoat', 'SF', [[0, null, 0.45, 0.55, 0.68]], { minimumCharge: 2500 }),
    item('d-gym-replace', 'gym-replacement', 'SF', [[0, null, 14, 16, 18.5]], { mobilization: 8000 }),
  ],
  bundleRules: [
    {
      id: 'demo-br-track', label: 'Multi-site track resurfacing contract', eligibleScopeIds: ['track-resurface'], eligibleProductIds: null, unit: 'SF',
      maxSpanYears: 0, maxSites: null, combineQuantityForSizeBand: true, volumeTiers: [{ minQty: 100000, maxQty: null, discountPct: 0.03 }],
      allowStacking: false, sharedMobilization: true, minimumCharge: null, status: S,
    },
    {
      id: 'demo-br-courts', label: 'District court resurfacing program', eligibleScopeIds: ['court-resurface'], eligibleProductIds: null, unit: 'EA',
      maxSpanYears: 1, maxSites: 4, combineQuantityForSizeBand: true, volumeTiers: [{ minQty: 12, maxQty: null, discountPct: 0.04 }],
      allowStacking: false, sharedMobilization: true, minimumCharge: null, status: S,
    },
    {
      id: 'demo-br-turf', label: 'Multi-field turf replacement', eligibleScopeIds: ['turf-replacement'], eligibleProductIds: ['demo-turf-x'], unit: 'SF',
      maxSpanYears: 0, maxSites: null, combineQuantityForSizeBand: true, volumeTiers: [], allowStacking: false, sharedMobilization: true, minimumCharge: null, status: S,
    },
  ],
  allowances: [
    { key: 'design', label: 'Design & engineering', pct: 0.06, appliesTo: ['capital'], status: S },
    { key: 'contingency', label: 'Construction contingency', pct: 0.1, appliesTo: ['capital'], status: S },
  ],
  deferralRules: [{ scopeId: 'track-resurface', pctPerYear: 0.04, capPct: 0.2, sourceRef: 'SYNTHETIC demo rule' }],
  categoryDefaults: {
    track: { renewalScopes: { wear_layer: 'track-resurface', system: 'track-replacement' }, services: [svc('track-wash-restripe', 4), svc('track-inspection', 1)] },
    turf: { renewalScopes: { carpet: 'turf-replacement' }, services: [svc('turf-grooming', 1)] },
    court: { renewalScopes: { wear_layer: 'court-resurface', system: 'court-replacement' }, services: [svc('court-restripe', 4)] },
    gym_floor: { renewalScopes: { wear_layer: 'gym-refinish', system: 'gym-replacement' }, services: [svc('gym-screen-recoat', 1)] },
  },
};

const rental = (id: string, name: string, assetIds: string[], hourlyRate: number, seasons: RentalProfile['seasons'], u: [number, number, number], staffing: number): RentalProfile => ({
  id, name, assetIds, hourlyRate, seasons, closureWeeks: 2, utilization: { conservative: u[0], base: u[1], optimistic: u[2] }, annualRateGrowth: 0.025,
  expenses: [
    { key: 'staffing', label: 'Event staffing / supervision', perBookedHour: staffing, pctOfRevenue: 0, includedElsewhere: false },
    { key: 'custodial', label: 'Custodial & cleanup', perBookedHour: 6, pctOfRevenue: 0, includedElsewhere: false },
    { key: 'utilities', label: 'Lighting & utilities', perBookedHour: 9, pctOfRevenue: 0, includedElsewhere: false },
    { key: 'booking', label: 'Booking & payment fees', perBookedHour: 0, pctOfRevenue: 0.035, includedElsewhere: false },
    { key: 'surface', label: 'Surface wear & maintenance', perBookedHour: 4, pctOfRevenue: 0, includedElsewhere: true },
  ],
  assumptionDate: '2026-10-01', status: S,
});

export const demoDistrict: District = {
  id: 'demo-district', slug: 'demo', name: 'Northfield Unified School District', synthetic: true,
  campuses: [
    { id: 'c-nhs', name: 'Northfield High School', code: 'NHS' },
    { id: 'c-rhs', name: 'Riverside High School', code: 'RHS' },
    { id: 'c-lms', name: 'Lincoln Middle School', code: 'LMS' },
    { id: 'c-cpk', name: 'Cedar Park Athletic Complex', code: 'CPK' },
  ],
  assets: [
    {
      id: 'a-nhs-track', campusId: 'c-nhs', name: 'Stadium running track', category: 'track', status: 'active',
      quantities: [{ value: 6400, unit: 'SY', status: S }],
      existing: { manufacturer: 'Example Legacy Surfaces Co.', productName: 'Legacy Sandwich System', mappedProductId: null, mappingApproved: false },
      components: [{ key: 'wear_layer', label: 'Track surface (wear layer)', installedYear: 2015, lifeYears: 10, lifeStatus: S }, { key: 'system', label: 'Full system & base', installedYear: 2012, lifeYears: 25, lifeStatus: S }],
    },
    {
      id: 'a-nhs-turf', campusId: 'c-nhs', name: 'Stadium turf field', category: 'turf', status: 'active',
      quantities: [{ value: 82000, unit: 'SF', status: S }],
      existing: { manufacturer: 'Example Turf Co.', productName: 'Legacy Turf 2.25"', mappedProductId: null, mappingApproved: false },
      components: [{ key: 'carpet', label: 'Turf carpet', installedYear: 2018, lifeYears: 10, lifeStatus: S }],
    },
    {
      id: 'a-rhs-track', campusId: 'c-rhs', name: 'Running track', category: 'track', status: 'active',
      quantities: [{ value: 6100, unit: 'SY', status: S }],
      existing: { manufacturer: 'Tarkett Sports (demo)', productName: 'Demo Track System A', mappedProductId: 'demo-track-a', mappingApproved: true },
      components: [{ key: 'wear_layer', label: 'Track surface (wear layer)', installedYear: 2019, lifeYears: 10, lifeStatus: S }, { key: 'system', label: 'Full system & base', installedYear: 2009, lifeYears: 25, lifeStatus: S }],
    },
    {
      id: 'a-rhs-tennis', campusId: 'c-rhs', name: 'Tennis courts (6)', category: 'court', status: 'active',
      quantities: [{ value: 6, unit: 'EA', status: S }],
      existing: { manufacturer: 'Example Court Coatings', productName: 'Acrylic color coat', mappedProductId: null, mappingApproved: false },
      components: [{ key: 'wear_layer', label: 'Color coat', installedYear: 2018, lifeYears: 7, lifeStatus: S }],
    },
    {
      id: 'a-rhs-practice', campusId: 'c-rhs', name: 'Practice turf field', category: 'turf', status: 'active',
      quantities: [{ value: 60000, unit: 'SF', status: S }],
      existing: { manufacturer: 'Tarkett Sports (demo)', productName: 'Demo Turf System X', mappedProductId: 'demo-turf-x', mappingApproved: true },
      components: [{ key: 'carpet', label: 'Turf carpet', installedYear: 2020, lifeYears: 10, lifeStatus: S }],
    },
    {
      id: 'a-lms-gym', campusId: 'c-lms', name: 'Main gymnasium floor', category: 'gym_floor', status: 'active',
      quantities: [{ value: 7800, unit: 'SF', status: S }],
      existing: { manufacturer: 'Example Floors Inc.', productName: 'Maple strip floor', mappedProductId: null, mappingApproved: false },
      components: [{ key: 'wear_layer', label: 'Finish / wear layer', installedYear: 2021, lifeYears: 10, lifeStatus: S }],
    },
    {
      id: 'a-cpk-pickle', campusId: 'c-cpk', name: 'Pickleball courts (8)', category: 'court', status: 'active',
      quantities: [{ value: 8, unit: 'EA', status: S }],
      existing: { manufacturer: 'Tarkett Sports (demo)', productName: 'Demo Acrylic Court Surface', mappedProductId: 'demo-court-acrylic', mappingApproved: true },
      components: [{ key: 'wear_layer', label: 'Color coat', installedYear: 2022, lifeYears: 7, lifeStatus: S }],
    },
    {
      id: 'a-cpk-tennis', campusId: 'c-cpk', name: 'Tennis courts (4)', category: 'court', status: 'active',
      quantities: [{ value: 4, unit: 'EA', status: S }],
      existing: { manufacturer: 'Example Court Coatings', productName: 'Acrylic color coat', mappedProductId: null, mappingApproved: false },
      components: [{ key: 'wear_layer', label: 'Color coat', installedYear: 2020, lifeYears: 7, lifeStatus: S }],
    },
  ],
  inspections: [
    { id: 'i1', assetId: 'a-nhs-track', observedOn: '2025-09-18', inspector: 'Demo Inspector', condition: 'Poor', summary: 'Surface worn through in lanes 1–2 and at the common finish; delamination at the north curve.', recommendations: 'Repair delaminated areas now; plan full resurfacing.', estimates: [{ amount: 6500, label: 'Repair', workType: 'repair' }, { amount: null, label: 'Resurfacing', workType: 'resurface' }], estimateBaseYear: 2025, priorityAdjust: 0 },
    { id: 'i2', assetId: 'a-nhs-turf', observedOn: '2025-09-18', inspector: 'Demo Inspector', condition: 'Fair', summary: 'Fibre wear in goal mouths; infill depth low between the hashes.', recommendations: 'Annual grooming and infill top-up.', estimates: [{ amount: 0, label: 'Repair', workType: 'repair' }], estimateBaseYear: 2025, priorityAdjust: 0 },
    { id: 'i3', assetId: 'a-rhs-track', observedOn: '2025-09-19', inspector: 'Demo Inspector', condition: 'Good', summary: 'Good condition; striping faded.', recommendations: 'Wash and restripe before spring season.', estimates: [{ amount: 0, label: 'Repair', workType: 'repair' }], estimateBaseYear: 2025, priorityAdjust: 0 },
    { id: 'i4', assetId: 'a-rhs-tennis', observedOn: '2023-05-02', inspector: 'Demo Inspector', condition: 'Fair', summary: 'Hairline cracks on courts 3 and 4; color fading.', recommendations: 'Crack repair; resurface within two years.', estimates: [{ amount: 3200, label: 'Repair', workType: 'repair' }], estimateBaseYear: 2023, priorityAdjust: 0 },
    { id: 'i5', assetId: 'a-lms-gym', observedOn: '2025-08-12', inspector: 'Demo Inspector', condition: 'Good', summary: 'Finish in good condition.', recommendations: 'Continue annual screen and recoat.', estimates: [], estimateBaseYear: 2025, priorityAdjust: 0 },
    { id: 'i6', assetId: 'a-cpk-pickle', observedOn: '2025-10-03', inspector: 'Demo Inspector', condition: 'Good', summary: 'Heavy use; surface sound.', recommendations: 'Restripe at year four.', estimates: [], estimateBaseYear: 2025, priorityAdjust: 0 },
    { id: 'i7', assetId: 'a-cpk-tennis', observedOn: '2025-10-03', inspector: 'Demo Inspector', condition: 'Fair', summary: 'Color coat worn at baselines.', recommendations: 'Resurface with the pickleball courts if possible.', estimates: [], estimateBaseYear: 2025, priorityAdjust: 0 },
  ],
  serviceRecords: [
    { id: 's1', assetId: 'a-nhs-track', year: 2015, date: '2015-07-01', workType: 'resurface', performedBy: 'Example Legacy Surfaces Co.', description: 'Resurfaced.', cost: null },
    { id: 's2', assetId: 'a-nhs-track', year: 2021, date: null, workType: 'wash_restripe', performedBy: 'Demo contractor', description: 'Washed and restriped.', cost: 17800 },
    { id: 's3', assetId: 'a-nhs-track', year: 2024, date: null, workType: 'repair', performedBy: 'Demo contractor', description: 'Lane 1 patching.', cost: 3900 },
    { id: 's4', assetId: 'a-rhs-track', year: 2019, date: '2019-06-15', workType: 'resurface', performedBy: 'Tarkett Sports (demo)', description: 'Resurfaced with Demo Track System A.', cost: 0 },
    { id: 's5', assetId: 'a-rhs-tennis', year: 2022, date: null, workType: 'repair', performedBy: 'Demo contractor', description: 'Crack fill.', cost: 2100 },
  ],
  rentalProfiles: [
    rental('r-nhs-stadium', 'Northfield HS stadium (track + turf)', ['a-nhs-track', 'a-nhs-turf'], 110, [{ label: 'School year (evenings & weekends)', weeks: 36, rentableHoursPerWeek: 14 }, { label: 'Summer', weeks: 10, rentableHoursPerWeek: 40 }], [0.25, 0.4, 0.55], 18),
    rental('r-rhs-practice', 'Riverside HS practice field', ['a-rhs-practice'], 75, [{ label: 'School year', weeks: 36, rentableHoursPerWeek: 12 }, { label: 'Summer', weeks: 10, rentableHoursPerWeek: 35 }], [0.2, 0.35, 0.5], 12),
    rental('r-cpk-courts', 'Cedar Park courts (pickleball + tennis)', ['a-cpk-pickle', 'a-cpk-tennis'], 48, [{ label: 'Spring–fall', weeks: 30, rentableHoursPerWeek: 45 }, { label: 'Winter', weeks: 18, rentableHoursPerWeek: 10 }], [0.2, 0.33, 0.48], 4),
  ],
};

export function defaultScenarioBody(planningStartYear: number): ScenarioBody {
  return {
    planningStartYear,
    assetPlans: {},
    bundles: [],
    financial: {
      inflationRate: 0.025,
      discountRate: 0.04,
      openingReserve: 0,
      annualContribution: 0,
      contributionGrowth: 0,
      reserveReturnRate: 0,
      fundingSources: [],
      loans: [],
      applyRentalToReserve: false,
    },
    rental: { enabled: false, case: 'base', profileOverrides: {} },
  };
}

export function demoScenarioBodies(): { name: string; body: ScenarioBody }[] {
  const base = defaultScenarioBody(2027);
  base.financial = { ...base.financial, openingReserve: 400000, annualContribution: 450000, contributionGrowth: 0.02, reserveReturnRate: 0.02 };
  const bundled: ScenarioBody = structuredClone(base);
  bundled.assetPlans = { 'a-nhs-track': { futureProductId: 'demo-track-b', overrides: [] } };
  bundled.bundles = [];
  bundled.financial.loans = [{ id: 'l1', label: 'Facilities bond (assumption)', kind: 'bond', year: 2027, principal: 900000, annualRate: 0.042, termYears: 15, feesPct: 0.012, balloonPct: 0 }];
  bundled.rental = { enabled: true, case: 'base', profileOverrides: {} };
  bundled.financial.applyRentalToReserve = true;
  const deferred: ScenarioBody = structuredClone(base);
  deferred.assetPlans = { 'a-nhs-track': { overrides: [{ eventKey: 'a-nhs-track:wear_layer:1', action: 'move', year: 2030 }] } };
  deferred.financial.annualContribution = 380000;
  return [
    { name: 'Baseline — replace as due', body: base },
    { name: 'Premium track + bond + rentals', body: bundled },
    { name: 'Defer stadium track to 2030', body: deferred },
  ];
}
