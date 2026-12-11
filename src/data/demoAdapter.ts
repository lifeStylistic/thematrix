/**
 * Demo adapter: synthetic district + synthetic price book, entirely in the browser.
 * Saved demo scenarios live in localStorage on this device only and are labelled as such.
 */
import { calculatePlan } from '../engine';
import type { Asset, Inspection, PriceBook, Product, RentalProfile, ServiceRecord, WorkScope } from '../engine/types';
import { previewImport, type ImportSnapshot, inspectionFingerprint, serviceFingerprint } from '../import/diff';
import { priceBookContentSchema, scenarioBodySchema, toScenario, validatePriceBook, type ImportBundle, type PriceBookContent, type ScenarioBody } from '../schema';
import { demoDistrict, demoPriceBook, demoScenarioBodies } from '../demo/demoData';
import { ConflictError, type AutoTakeoffStatus, type TakeoffImageFile, type AccessGrant, type AuditEntry, type DataAdapter, type DistrictDetail, type DistrictSummary, type PriceBookVersion, type Role, type SavedScenario, type Who } from './adapter';
import type { LastCalc } from './mappers';

const KEY = 'dfp-demo-state-v2';

interface DemoState {
  role: Role | null;
  scenarios: SavedScenario[];
  priceBooks: PriceBookVersion[];
  products: Product[];
  scopes: WorkScope[];
  district: typeof demoDistrict;
  grants: AccessGrant[];
  audit: AuditEntry[];
}

function contentOf(pb: PriceBook): PriceBookContent {
  return { baseYear: pb.baseYear, escalationRate: pb.escalationRate, items: pb.items, bundleRules: pb.bundleRules, allowances: pb.allowances, deferralRules: pb.deferralRules, categoryDefaults: pb.categoryDefaults as PriceBookContent['categoryDefaults'], notes: 'Synthetic demonstration prices.' };
}

function initial(): DemoState {
  const now = new Date().toISOString();
  return {
    role: null,
    scenarios: demoScenarioBodies().map((s, i) => ({ id: `demo-s${i + 1}`, districtId: demoDistrict.id, name: s.name, body: s.body, version: 1, archived: false, lastCalc: null, calcNotice: null, updatedAt: now })),
    priceBooks: [{ id: demoPriceBook.id, revision: demoPriceBook.revision, status: 'published', content: contentOf(demoPriceBook), notes: 'Synthetic demo revision', changeSummary: { summary: 'Synthetic demonstration prices' }, publishedAt: demoPriceBook.publishedAt, createdAt: demoPriceBook.publishedAt }],
    products: structuredClone(demoPriceBook.products),
    scopes: structuredClone(demoPriceBook.scopes),
    district: structuredClone(demoDistrict),
    grants: [{ email: 'facilities@northfield.example', role: 'district', districtId: demoDistrict.id, label: 'Northfield shared login (demo)', linked: true }],
    audit: [],
  };
}

export class DemoAdapter implements DataAdapter {
  readonly mode = 'demo' as const;
  private state: DemoState;
  private listeners = new Set<() => void>();

  constructor(private storage: Storage | null = typeof localStorage !== 'undefined' ? localStorage : null) {
    const raw = this.storage?.getItem(KEY);
    this.state = raw ? (JSON.parse(raw) as DemoState) : initial();
  }

  private persist() {
    this.storage?.setItem(KEY, JSON.stringify(this.state));
  }
  private log(action: string, detail: unknown) {
    this.state.audit.unshift({ at: new Date().toISOString(), action, label: 'demo', districtId: demoDistrict.id, detail });
  }
  private requireAdmin() {
    if (this.state.role !== 'admin') throw new Error('Administrator access is required.');
  }

  reset() {
    const role = this.state.role;
    this.state = initial();
    this.state.role = role;
    this.persist();
  }

  async who(): Promise<Who | null> {
    if (!this.state.role) return null;
    return { role: this.state.role, email: this.state.role === 'admin' ? 'admin@demo' : 'facilities@northfield.example', districtId: this.state.role === 'district' ? demoDistrict.id : null, districtSlug: this.state.role === 'district' ? 'demo' : null, districtName: this.state.role === 'district' ? demoDistrict.name : null };
  }
  async signIn(email: string): Promise<void> {
    this.state.role = email.startsWith('admin') ? 'admin' : 'district';
    this.persist();
    this.listeners.forEach((l) => l());
  }
  async enterAs(role: Role) {
    this.state.role = role;
    this.persist();
    this.listeners.forEach((l) => l());
  }
  async sendSignInLink(): Promise<void> {
    throw new Error('Email sign-in links are not available in the demonstration.');
  }
  async verifySignInCode(): Promise<void> {
    throw new Error('Email sign-in codes are not available in the demonstration.');
  }
  async verifySignInLink(): Promise<void> {
    throw new Error('Email sign-in links are not available in the demonstration.');
  }
  async setPassword(): Promise<void> {}
  async signOut(): Promise<void> {
    this.state.role = null;
    this.persist();
    this.listeners.forEach((l) => l());
  }
  onAuthChange(cb: () => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async listDistricts(): Promise<DistrictSummary[]> {
    const d = this.state.district;
    return [{ id: d.id, slug: d.slug, name: d.name, synthetic: true, campuses: d.campuses.length, assets: d.assets.length }];
  }
  async loadDistrict(slug: string): Promise<DistrictDetail> {
    if (slug !== 'demo') throw new Error('Not found');
    const d = this.state.district;
    return { ...structuredClone(d), campusAddresses: {}, files: [], sourceRefs: {}, internalNotes: this.state.role === 'admin' ? { 'a-nhs-track': 'Synthetic internal note: visible to administrators only.' } : undefined };
  }
  private published(): PriceBookVersion {
    return this.state.priceBooks.find((p) => p.status === 'published')!;
  }
  async loadPublishedPriceBook(): Promise<PriceBook> {
    const p = this.published();
    return { id: p.id, revision: p.revision!, publishedAt: p.publishedAt!, baseYear: p.content.baseYear, escalationRate: p.content.escalationRate, products: this.state.products, scopes: this.state.scopes, items: p.content.items, bundleRules: p.content.bundleRules, allowances: p.content.allowances, deferralRules: p.content.deferralRules, categoryDefaults: p.content.categoryDefaults as PriceBook['categoryDefaults'], synthetic: true };
  }
  async listScenarios(): Promise<SavedScenario[]> {
    return structuredClone(this.state.scenarios);
  }
  async createScenario(districtId: string, name: string, body: ScenarioBody): Promise<SavedScenario> {
    const s: SavedScenario = { id: `demo-${crypto.randomUUID()}`, districtId, name, body: scenarioBodySchema.parse(body), version: 1, archived: false, lastCalc: null, calcNotice: null, updatedAt: new Date().toISOString() };
    this.state.scenarios.push(s);
    this.persist();
    return structuredClone(s);
  }
  async saveScenario(s: SavedScenario, name: string, body: ScenarioBody): Promise<SavedScenario> {
    // Re-read storage so a save from another tab is detected, as the live database does.
    const raw = this.storage?.getItem(KEY);
    if (raw) this.state = JSON.parse(raw) as DemoState;
    const cur = this.state.scenarios.find((x) => x.id === s.id);
    if (!cur) throw new Error('Scenario not found');
    if (cur.version !== s.version) throw new ConflictError();
    cur.name = name;
    cur.body = scenarioBodySchema.parse(body);
    cur.version += 1;
    cur.updatedAt = new Date().toISOString();
    this.persist();
    return structuredClone(cur);
  }
  async renameScenario(id: string, name: string) {
    const s = this.state.scenarios.find((x) => x.id === id);
    if (s) s.name = name;
    this.persist();
  }
  async archiveScenario(id: string, archived: boolean) {
    const s = this.state.scenarios.find((x) => x.id === id);
    if (s) s.archived = archived;
    this.persist();
  }
  async recordCalc(id: string, calc: LastCalc) {
    const s = this.state.scenarios.find((x) => x.id === id);
    if (!s) return;
    if (s.lastCalc && s.lastCalc.revision !== calc.revision) {
      s.calcNotice = { fromRevision: s.lastCalc.revision, toRevision: calc.revision, previousTotal: s.lastCalc.totals.ownership, newTotal: calc.totals.ownership, recalculatedAt: calc.calculatedAt };
    }
    s.lastCalc = calc;
    this.persist();
  }
  async dismissNotice(id: string) {
    const s = this.state.scenarios.find((x) => x.id === id);
    if (s) s.calcNotice = null;
    this.persist();
  }
  async authoritativeCalc(districtId: string, scenarioId: string | null, body: ScenarioBody, name: string) {
    const book = await this.loadPublishedPriceBook();
    const district = await this.loadDistrict('demo');
    const now = new Date().toISOString();
    const result = calculatePlan({ priceBook: book, district, scenario: toScenario(scenarioId ?? 'draft', districtId, name, scenarioBodySchema.parse(body)), asOf: now.slice(0, 10) });
    return { result, calculatedAt: now, priceRevision: book.revision, publishedAt: book.publishedAt };
  }

  // ---------------------------------------------------------------- admin
  async listPriceBooks() {
    this.requireAdmin();
    return structuredClone(this.state.priceBooks).sort((a, b) => (b.revision ?? 1e9) - (a.revision ?? 1e9));
  }
  async saveDraft(id: string | null, content: PriceBookContent, notes: string) {
    this.requireAdmin();
    const parsed = priceBookContentSchema.parse(content);
    const existing = id ? this.state.priceBooks.find((p) => p.id === id && p.status === 'draft') : undefined;
    if (existing) {
      existing.content = parsed;
      existing.notes = notes;
      this.persist();
      return existing.id;
    }
    const nid = `draft-${crypto.randomUUID()}`;
    this.state.priceBooks.push({ id: nid, revision: null, status: 'draft', content: parsed, notes, changeSummary: null, publishedAt: null, createdAt: new Date().toISOString() });
    this.persist();
    return nid;
  }
  async publishDraft(id: string, summary: string) {
    this.requireAdmin();
    const d = this.state.priceBooks.find((p) => p.id === id && p.status === 'draft');
    if (!d) throw new Error('Draft not found');
    const errs = validatePriceBook({ ...d.content, products: this.state.products, scopes: this.state.scopes } as never);
    if (errs.length) throw new Error(errs.join('\n'));
    const rev = Math.max(...this.state.priceBooks.map((p) => p.revision ?? 0)) + 1;
    for (const p of this.state.priceBooks) if (p.status === 'published') p.status = 'superseded';
    d.status = 'published';
    d.revision = rev;
    d.publishedAt = new Date().toISOString();
    d.changeSummary = { summary };
    this.log('publish_price_book', { revision: rev, summary });
    this.persist();
    let recalculated = 0;
    for (const s of this.state.scenarios) {
      const { result, calculatedAt } = await this.authoritativeCalc(s.districtId, s.id, s.body, s.name);
      await this.recordCalc(s.id, lastCalcOf(result, calculatedAt));
      recalculated++;
    }
    return { revision: rev, recalculated };
  }
  async listCatalog() {
    return { products: structuredClone(this.state.products), scopes: structuredClone(this.state.scopes) };
  }
  async saveProduct(p: Product) {
    this.requireAdmin();
    const i = this.state.products.findIndex((x) => x.id === p.id);
    if (i >= 0) this.state.products[i] = p;
    else this.state.products.push(p);
    this.log('save_product', { id: p.id });
    this.persist();
  }
  async saveScope(s: WorkScope) {
    this.requireAdmin();
    const i = this.state.scopes.findIndex((x) => x.id === s.id);
    if (i >= 0) this.state.scopes[i] = s;
    else this.state.scopes.push(s);
    this.persist();
  }
  private snapshot(): ImportSnapshot {
    const d = this.state.district;
    return {
      districtExists: true,
      campuses: d.campuses.map((c) => ({ externalKey: c.id, name: c.name, address: null })),
      assets: d.assets.map((a) => ({ externalKey: a.id, campusKey: a.campusId, name: a.name, category: a.category, existing: { manufacturer: a.existing.manufacturer, productName: a.existing.productName, colors: null, texture: null }, components: a.components, hasQuantities: a.quantities.length > 0 })),
      inspections: Object.fromEntries(d.inspections.map((i) => [`${i.assetId}|${i.observedOn}|`, inspectionFingerprint({ naturalKey: '', assetKey: '', observedOn: i.observedOn, inspector: i.inspector, condition: i.condition, summary: i.summary, recommendations: i.recommendations, estimates: i.estimates, estimateBaseYear: i.estimateBaseYear, priorityAdjust: i.priorityAdjust, reportRef: null, sourceRef: '' })])),
      serviceRecords: Object.fromEntries(d.serviceRecords.map((s) => [s.id, serviceFingerprint({ naturalKey: '', assetKey: '', year: s.year, date: s.date, workType: s.workType, performedBy: s.performedBy, description: s.description, cost: s.cost, sourceRef: '' })])),
    };
  }
  async previewImport(bundle: ImportBundle) {
    this.requireAdmin();
    return previewImport(bundle, this.snapshot());
  }
  async commitImport(): Promise<Record<string, unknown>> {
    this.requireAdmin();
    throw new Error('The demonstration does not store imported files. Connect the live database to import real district data.');
  }
  async updateAsset(_districtId: string, asset: Asset) {
    this.requireAdmin();
    const i = this.state.district.assets.findIndex((a) => a.id === asset.id);
    if (i >= 0) this.state.district.assets[i] = asset;
    this.log('update_asset', { id: asset.id });
    this.persist();
  }
  /** The demo keeps pictures inline (browser storage is small, so they are capped). */
  async autoTakeoffStatus(): Promise<AutoTakeoffStatus> {
    return { jobs: [], setupGaps: [], liveOnly: true };
  }
  async requestAutoTakeoff(): Promise<{ jobId: string; started: boolean }> {
    throw new Error('The automatic takeoff runs on the live site only, never in the demo.');
  }
  async cancelAutoTakeoff(): Promise<void> {}
  async uploadTakeoffImagery(): Promise<void> {
    throw new Error('Imagery uploads go to the live site only, never the demo.');
  }
  async saveTakeoffImage(_d: string, _assetId: string, file: TakeoffImageFile): Promise<string> {
    this.requireAdmin();
    if (file.bytes.length > 600_000) throw new Error(`${file.name}: pictures over 600 KB are not kept in the demo (the live site takes up to 3 MB).`);
    let bin = '';
    for (let i = 0; i < file.bytes.length; i += 0x8000) bin += String.fromCharCode(...file.bytes.subarray(i, i + 0x8000));
    return `data:${file.type};base64,${btoa(bin)}`;
  }
  async takeoffImageUrl(src: string): Promise<string> {
    return src;
  }
  async addInspection(_d: string, i: Omit<Inspection, 'id'>) {
    this.requireAdmin();
    this.state.district.inspections.push({ ...i, id: crypto.randomUUID() });
    this.persist();
  }
  async addServiceRecord(_d: string, r: Omit<ServiceRecord, 'id'>) {
    this.requireAdmin();
    this.state.district.serviceRecords.push({ ...r, id: crypto.randomUUID() });
    this.persist();
  }
  async saveRentalProfile(_d: string, p: RentalProfile) {
    this.requireAdmin();
    const i = this.state.district.rentalProfiles.findIndex((x) => x.id === p.id);
    if (i >= 0) this.state.district.rentalProfiles[i] = p;
    else this.state.district.rentalProfiles.push(p);
    this.persist();
  }
  async listAccess() {
    this.requireAdmin();
    return structuredClone(this.state.grants);
  }
  async grantAccess(email: string, role: Role, districtId: string | null, label: string) {
    this.requireAdmin();
    this.state.grants = this.state.grants.filter((g) => g.email !== email.toLowerCase());
    this.state.grants.push({ email: email.toLowerCase(), role, districtId, label, linked: false });
    this.persist();
  }
  async revokeAccess(email: string) {
    this.requireAdmin();
    this.state.grants = this.state.grants.filter((g) => g.email !== email);
    this.persist();
  }
  async auditLog(limit: number) {
    this.requireAdmin();
    return this.state.audit.slice(0, limit);
  }
}

export function lastCalcOf(result: import('../engine/types').PlanResult, calculatedAt: string): LastCalc {
  return {
    revision: result.priceRevision,
    priceBookId: result.priceBookId,
    calculatedAt,
    checksum: result.checksum,
    totals: {
      ownership: result.totals.ownershipNominal.base,
      capital: result.totals.capital,
      shortfall: result.totals.cumulativeShortfall,
      requiredContribution: result.totals.requiredLevelContribution,
      unpriced: result.totals.unpricedCount,
      complete: result.totals.complete,
    },
  };
}
