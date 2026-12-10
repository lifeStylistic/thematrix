/**
 * Small, hand-checkable fixtures. Every number here is chosen so expected results can be
 * worked out on paper; the expected answers live in the tests, not computed by the engine.
 * All data is synthetic.
 */
import type { Asset, District, PriceBook, PriceItem, Product, Scenario, WorkScope } from '../src/engine/types';

export const scopes: WorkScope[] = [
  { id: 'trk-resurface', label: 'Track resurface', workType: 'resurface', category: 'track', costCategory: 'capital', resetsComponents: ['wear_layer'], resetsServices: ['trk-wash'], eligibleProductIds: ['p-a', 'p-b'], downtimeWeeks: 8, quantityUnit: 'SF' },
  { id: 'trk-replace', label: 'Track replacement', workType: 'replacement', category: 'track', costCategory: 'capital', resetsComponents: ['wear_layer', 'system'], resetsServices: ['trk-wash'], eligibleProductIds: ['p-a', 'p-b'], downtimeWeeks: 12, quantityUnit: 'SF' },
  { id: 'trk-wash', label: 'Wash & restripe', workType: 'wash_restripe', category: 'track', costCategory: 'maintenance', resetsComponents: [], resetsServices: [], eligibleProductIds: [], downtimeWeeks: 1, quantityUnit: 'LS' },
  { id: 'trk-repair', label: 'Track repair', workType: 'repair', category: 'track', costCategory: 'maintenance', resetsComponents: [], resetsServices: [], eligibleProductIds: [], downtimeWeeks: 0, quantityUnit: 'LS' },
  { id: 'crt-resurface', label: 'Court resurface', workType: 'resurface', category: 'court', costCategory: 'capital', resetsComponents: ['wear_layer'], resetsServices: [], eligibleProductIds: [], downtimeWeeks: 3, quantityUnit: 'EA' },
];

export const products: Product[] = [
  {
    id: 'p-a', name: 'Product A', manufacturer: 'Tarkett Sports', category: 'track', approvedForFutureWork: true, status: 'synthetic',
    components: [{ key: 'wear_layer', label: 'Wear layer', lifeYears: 10, lifeStatus: 'approved' }, { key: 'system', label: 'Full system', lifeYears: 20, lifeStatus: 'approved' }],
    services: [{ scopeId: 'trk-wash', intervalYears: 4, status: 'approved' }],
    renewalScopes: { wear_layer: 'trk-resurface', system: 'trk-replace' },
  },
  {
    id: 'p-b', name: 'Product B', manufacturer: 'Tarkett Sports', category: 'track', approvedForFutureWork: true, status: 'synthetic',
    components: [{ key: 'wear_layer', label: 'Wear layer', lifeYears: 8, lifeStatus: 'approved' }],
    services: [{ scopeId: 'trk-wash', intervalYears: 3, status: 'approved' }],
    renewalScopes: { wear_layer: 'trk-resurface' },
  },
  {
    id: 'p-x', name: 'Unapproved X', manufacturer: 'Other Co', category: 'track', approvedForFutureWork: false, status: 'synthetic',
    components: [], services: [], renewalScopes: {},
  },
];

export function item(over: Partial<PriceItem> & Pick<PriceItem, 'id' | 'scopeId'>): PriceItem {
  return {
    productId: null,
    unit: 'SF',
    tierMode: 'whole',
    tiers: [
      { minQty: 0, maxQty: 10000, unitPrice: { low: 4, base: 5, high: 6 } },
      { minQty: 10000, maxQty: null, unitPrice: { low: 3, base: 4, high: 5 } },
    ],
    lumpSum: null,
    minimumCharge: null,
    mobilization: 5000,
    baseYear: 2026,
    sourceDate: '2026-01-15',
    sourceRef: 'synthetic test fixture',
    status: 'synthetic',
    ...over,
  };
}

export function book(over: Partial<PriceBook> = {}): PriceBook {
  return {
    id: 'pb-test',
    revision: 1,
    publishedAt: '2026-01-15T00:00:00Z',
    baseYear: 2026,
    escalationRate: 0,
    products,
    scopes,
    items: [item({ id: 'i-resurface', scopeId: 'trk-resurface' })],
    bundleRules: [
      {
        id: 'br-track', label: 'Multi-site track resurfacing', eligibleScopeIds: ['trk-resurface'], eligibleProductIds: null, unit: 'SF',
        maxSpanYears: 0, maxSites: null, combineQuantityForSizeBand: true,
        volumeTiers: [{ minQty: 10000, maxQty: null, discountPct: 0.03 }], allowStacking: false, sharedMobilization: true, minimumCharge: null, status: 'synthetic',
      },
    ],
    allowances: [],
    deferralRules: [],
    categoryDefaults: {
      track: { renewalScopes: { wear_layer: 'trk-resurface', system: 'trk-replace' }, services: [] },
      court: { renewalScopes: { wear_layer: 'crt-resurface' }, services: [] },
    },
    synthetic: true,
    ...over,
  };
}

export function track(id: string, campusId: string, opts: { installed?: number; life?: number; sf?: number; system?: { installed: number; life: number } } = {}): Asset {
  const components: Asset['components'] = [{ key: 'wear_layer', label: 'Wear layer', installedYear: opts.installed ?? 2020, lifeYears: opts.life ?? 10, lifeStatus: 'placeholder' }];
  if (opts.system) components.push({ key: 'system', label: 'Full system', installedYear: opts.system.installed, lifeYears: opts.system.life, lifeStatus: 'placeholder' });
  return {
    id, campusId, name: `Track ${id}`, category: 'track',
    quantities: opts.sf === undefined ? [] : [{ value: opts.sf, unit: 'SF', status: 'synthetic' }],
    existing: { manufacturer: 'Legacy Co', productName: 'Legacy system', mappedProductId: null, mappingApproved: false },
    components, status: 'active',
  };
}

export function district(assets: Asset[], over: Partial<District> = {}): District {
  const campusIds = [...new Set(assets.map((a) => a.campusId))];
  return {
    id: 'd-test', slug: 'test', name: 'Test District (synthetic)', synthetic: true,
    campuses: campusIds.map((id) => ({ id, name: `Campus ${id}` })),
    assets, inspections: [], serviceRecords: [], rentalProfiles: [],
    ...over,
  };
}

export function scenario(over: Partial<Scenario> = {}): Scenario {
  return {
    id: 's-test', districtId: 'd-test', name: 'Test', planningStartYear: 2026,
    assetPlans: {}, bundles: [],
    financial: {
      inflationRate: 0, discountRate: 0, openingReserve: 0, annualContribution: 0, contributionGrowth: 0, reserveReturnRate: 0,
      fundingSources: [], loans: [], applyRentalToReserve: false,
    },
    rental: { enabled: false, case: 'base', profileOverrides: {} },
    ...over,
  };
}

export const AS_OF = '2026-01-15';
