/** Database rows → engine types. Shared by the browser adapter and Netlify functions. */
import type { Asset, District, Inspection, PriceBook, Product, RentalProfile, ServiceRecord, WorkScope } from '../engine/types';
import type { PriceBookContent } from '../schema';

export interface DistrictRow { id: string; slug: string; name: string; state: string | null; synthetic: boolean; branding: Record<string, unknown>; planning_defaults: Record<string, unknown>; }
export interface CampusRow { id: string; district_id: string; external_key: string; name: string; address: string | null; }
export interface AssetRow { id: string; district_id: string; campus_id: string; external_key: string; name: string; category: Asset['category']; quantities: Asset['quantities']; existing: { manufacturer?: string | null; productName?: string | null; colors?: string | null; texture?: string | null }; mapped_product_id: string | null; mapping_approved: boolean; components: Asset['components']; status: Asset['status']; source_ref: string | null; }
export interface InspectionRow { id: string; asset_id: string; natural_key: string; observed_on: string; inspector: string | null; condition: Inspection['condition']; summary: string; recommendations: string; estimates: Inspection['estimates']; estimate_base_year: number; priority_adjust: number | string; report_ref: string | null; source_ref: string | null; }
export interface ServiceRow { id: string; asset_id: string; natural_key: string; year: number; date: string | null; work_type: ServiceRecord['workType']; performed_by: string | null; description: string; cost: number | string | null; source_ref: string | null; }
export interface RentalRow { id: string; district_id: string; name: string; asset_ids: string[]; defaults: Omit<RentalProfile, 'id' | 'name' | 'assetIds'>; }
export interface PriceBookRow { id: string; revision: number | null; status: 'draft' | 'published' | 'superseded'; content: PriceBookContent; catalog: { products: Product[]; scopes: WorkScope[] } | null; notes: string | null; change_summary: Record<string, unknown> | null; created_at: string; published_at: string | null; }
export interface ScenarioRow { id: string; district_id: string; name: string; body: unknown; version: number; is_baseline: boolean; archived: boolean; last_calc: LastCalc | null; calc_notice: CalcNotice | null; created_at: string; updated_at: string; }

export interface LastCalc { revision: number; priceBookId: string; calculatedAt: string; checksum: string; totals: { ownership: number; capital: number; shortfall: number; requiredContribution: number | null; unpriced: number; complete: boolean }; }
export interface CalcNotice { fromRevision: number; toRevision: number; previousTotal: number | null; newTotal: number | null; recalculatedAt: string; }

const n = (v: number | string | null): number | null => (v === null ? null : Number(v));

export function toAsset(r: AssetRow): Asset {
  return {
    id: r.id,
    campusId: r.campus_id,
    name: r.name,
    category: r.category,
    quantities: r.quantities ?? [],
    existing: { manufacturer: r.existing?.manufacturer ?? null, productName: r.existing?.productName ?? null, mappedProductId: r.mapped_product_id, mappingApproved: r.mapping_approved },
    components: r.components ?? [],
    status: r.status,
  };
}

export function toInspection(r: InspectionRow): Inspection {
  return { id: r.id, assetId: r.asset_id, observedOn: r.observed_on, inspector: r.inspector, condition: r.condition, summary: r.summary, recommendations: r.recommendations, estimates: r.estimates ?? [], estimateBaseYear: r.estimate_base_year, priorityAdjust: Number(r.priority_adjust) };
}

export function toService(r: ServiceRow): ServiceRecord {
  return { id: r.id, assetId: r.asset_id, year: r.year, date: r.date, workType: r.work_type, performedBy: r.performed_by, description: r.description, cost: n(r.cost) };
}

export function toRental(r: RentalRow): RentalProfile {
  return { id: r.id, name: r.name, assetIds: r.asset_ids, ...r.defaults };
}

export function toDistrict(d: DistrictRow, campuses: CampusRow[], assets: AssetRow[], inspections: InspectionRow[], services: ServiceRow[], rentals: RentalRow[]): District {
  return {
    id: d.id,
    slug: d.slug,
    name: d.name,
    synthetic: d.synthetic,
    campuses: campuses.map((c) => ({ id: c.id, name: c.name })),
    assets: assets.map(toAsset),
    inspections: inspections.map(toInspection),
    serviceRecords: services.map(toService),
    rentalProfiles: rentals.map(toRental),
  };
}

export function toPriceBook(r: PriceBookRow, workingCatalog?: { products: Product[]; scopes: WorkScope[] }): PriceBook {
  const cat = r.catalog ?? workingCatalog ?? { products: [], scopes: [] };
  return {
    id: r.id,
    revision: r.revision ?? 0,
    publishedAt: r.published_at ?? r.created_at,
    baseYear: r.content.baseYear,
    escalationRate: r.content.escalationRate,
    products: cat.products,
    scopes: cat.scopes,
    items: r.content.items,
    bundleRules: r.content.bundleRules,
    allowances: r.content.allowances,
    deferralRules: r.content.deferralRules,
    categoryDefaults: r.content.categoryDefaults as PriceBook['categoryDefaults'],
  };
}
