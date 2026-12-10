/**
 * Initial PRODUCTION catalog: approved work-scope vocabulary for every athletic surface and
 * the product names that appear in supplied source files. It contains NO prices, NO life
 * spans and NO product specifications — those must come from the administrator. Products
 * start not-approved-for-future-work until the administrator approves them.
 *
 * Downtime weeks are 0 until the administrator sets them (used only for rental capacity).
 * Generate the SQL seed with: npm run dfp -- seed-sql > supabase/migrations/..._catalog_seed.sql
 */
import type { PriceBook, Product, WorkScope } from '../engine/types';
import type { PriceBookContent } from '../schema';

const scope = (id: string, label: string, workType: WorkScope['workType'], category: WorkScope['category'], costCategory: WorkScope['costCategory'], quantityUnit: WorkScope['quantityUnit'], resetsComponents: string[] = [], resetsServices: string[] = [], eligibleProductIds: string[] = []): WorkScope => ({
  id, label, workType, category, costCategory, quantityUnit, resetsComponents, resetsServices, eligibleProductIds, downtimeWeeks: 0,
});

export const productionScopes: WorkScope[] = [
  // Running tracks
  scope('track-inspection', 'Track inspection', 'inspection', 'track', 'maintenance', 'LS'),
  scope('track-cleaning', 'Track cleaning', 'cleaning', 'track', 'maintenance', 'LS'),
  scope('track-repair', 'Track repairs', 'repair', 'track', 'maintenance', 'LS'),
  scope('track-wash-restripe', 'FastTrack wash & restripe', 'wash_restripe', 'track', 'maintenance', 'LS'),
  scope('track-restripe', 'Track restripe only', 'restripe', 'track', 'maintenance', 'LS'),
  scope('track-resurface', 'Track resurfacing', 'resurface', 'track', 'capital', 'SF', ['wear_layer'], ['track-wash-restripe', 'track-restripe'], ['beynon-bss-2000-re', 'beynon-bss-300']),
  scope('track-replacement', 'Track removal & replacement', 'replacement', 'track', 'capital', 'SF', ['wear_layer', 'system'], ['track-wash-restripe', 'track-restripe'], ['beynon-bss-2000-re', 'beynon-bss-300']),
  // Synthetic turf
  scope('turf-grooming', 'Turf grooming & maintenance', 'cleaning', 'turf', 'maintenance', 'LS'),
  scope('turf-repair', 'Turf repairs', 'repair', 'turf', 'maintenance', 'LS'),
  scope('turf-replacement', 'Turf carpet removal & replacement', 'replacement', 'turf', 'capital', 'SF', ['carpet'], ['turf-grooming']),
  // Courts
  scope('court-repair', 'Court crack repair', 'repair', 'court', 'maintenance', 'LS'),
  scope('court-restripe', 'Court line restriping', 'restripe', 'court', 'maintenance', 'EA'),
  scope('court-resurface', 'Court resurfacing (color coat)', 'resurface', 'court', 'capital', 'EA', ['wear_layer'], ['court-restripe']),
  scope('court-replacement', 'Court reconstruction', 'replacement', 'court', 'capital', 'EA', ['wear_layer', 'system'], ['court-restripe']),
  // Gym floors
  scope('gym-screen-recoat', 'Gym floor screen & recoat', 'cleaning', 'gym_floor', 'maintenance', 'SF'),
  scope('gym-refinish', 'Gym floor sand & refinish', 'resurface', 'gym_floor', 'capital', 'SF', ['wear_layer'], ['gym-screen-recoat']),
  scope('gym-replacement', 'Gym floor replacement', 'replacement', 'gym_floor', 'capital', 'SF', ['wear_layer', 'system'], ['gym-screen-recoat']),
];

const pendingProduct = (id: string, name: string, notes: string): Product => ({
  id, name, manufacturer: 'Beynon Sports (Tarkett Sports)', brand: 'Beynon', category: 'track',
  approvedForFutureWork: false, status: 'unknown',
  components: [{ key: 'wear_layer', label: 'Track surface (wear layer)', lifeYears: null, lifeStatus: 'unknown' }],
  services: [], renewalScopes: { wear_layer: 'track-resurface', system: 'track-replacement' }, notes,
});

export const productionProducts: Product[] = [
  pendingProduct('beynon-bss-2000-re', 'Beynon BSS 2000 RE', 'Named in the Clovis USD matrix. Needs approval, component lives and service intervals from the administrator.'),
  pendingProduct('beynon-bss-300', 'Beynon BSS 300', 'Referenced in the Clovis USD matrix ("Equal to BSS 300"). Needs approval, lives and intervals.'),
];

export const productionCategoryDefaults: PriceBook['categoryDefaults'] = {
  track: { renewalScopes: { wear_layer: 'track-resurface', system: 'track-replacement' }, services: [] },
  turf: { renewalScopes: { carpet: 'turf-replacement' }, services: [] },
  court: { renewalScopes: { wear_layer: 'court-resurface', system: 'court-replacement' }, services: [] },
  gym_floor: { renewalScopes: { wear_layer: 'gym-refinish', system: 'gym-replacement' }, services: [] },
};

export const initialPriceBookContent: PriceBookContent = {
  baseYear: 2026,
  escalationRate: 0,
  items: [],
  bundleRules: [],
  allowances: [],
  deferralRules: [],
  categoryDefaults: productionCategoryDefaults as PriceBookContent['categoryDefaults'],
  notes: 'Initial revision: no approved prices, bundle rules or allowances yet. Every event is unpriced until the administrator publishes prices. Escalation not yet set (0%).',
};
