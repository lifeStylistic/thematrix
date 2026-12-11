/**
 * Live adapter. Reads go straight to Supabase under row-level security; scenario writes go
 * through version-checked RPCs; imports, price publication and authoritative calculations go
 * through Netlify functions that re-validate everything server-side.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Asset, Inspection, PriceBook, Product, RentalProfile, ServiceRecord, WorkScope } from '../engine/types';
import type { ImportPreview } from '../import/diff';
import { scenarioBodySchema, type ImportBundle, type PriceBookContent, type ScenarioBody } from '../schema';
import { ConflictError, TAKEOFF_IMAGERY_MAX_BYTES, type AutoTakeoffCampus, type AutoTakeoffJob, type AutoTakeoffRequest, type AutoTakeoffStatus, type TakeoffImageryUpload, TAKEOFF_IMAGE_BUCKET, TAKEOFF_IMAGE_MAX_BYTES, type TakeoffImageFile, type AccessGrant, type AuditEntry, type AuthoritativeCalc, type DataAdapter, type DistrictDetail, type DistrictSummary, type PriceBookVersion, type Role, type SavedScenario, type Who } from './adapter';
import { toDistrict, toPriceBook, type AssetRow, type CampusRow, type DistrictRow, type InspectionRow, type LastCalc, type PriceBookRow, type RentalRow, type ScenarioRow, type ServiceRow } from './mappers';

function rowToScenario(r: ScenarioRow): SavedScenario {
  return { id: r.id, districtId: r.district_id, name: r.name, body: scenarioBodySchema.parse(r.body), version: r.version, archived: r.archived, lastCalc: r.last_calc, calcNotice: r.calc_notice, updatedAt: r.updated_at };
}

function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export class SupabaseAdapter implements DataAdapter {
  readonly mode = 'live' as const;
  readonly sb: SupabaseClient;

  constructor(url: string, anonKey: string) {
    this.sb = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  }

  private async token(): Promise<string> {
    const { data } = await this.sb.auth.getSession();
    if (!data.session) throw new Error('Please sign in again.');
    return data.session.access_token;
  }

  private async fn<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await this.token()}` }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({ error: `Server returned ${res.status}` }))) as T & { error?: string };
    if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
    return json;
  }

  async who(): Promise<Who | null> {
    const { data } = await this.sb.auth.getSession();
    if (!data.session) return null;
    const w = check(await this.sb.rpc('dfp_whoami')) as { role: Role; district_id: string | null; district_slug: string | null; district_name: string | null } | null;
    if (!w) return null;
    return { role: w.role, email: data.session.user.email ?? null, districtId: w.district_id, districtSlug: w.district_slug, districtName: w.district_name };
  }
  async signIn(email: string, password: string) {
    const { error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message === 'Invalid login credentials' ? 'That email and password do not match an account.' : error.message);
  }
  async sendSignInLink(email: string) {
    const { error } = await this.sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: `${location.origin}/app` } });
    if (error) throw new Error(error.message);
  }
  async verifySignInCode(email: string, code: string) {
    const { error } = await this.sb.auth.verifyOtp({ email, token: code.replace(/\s/g, ''), type: 'email' });
    if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'That code is wrong or has expired. Request a new email and use the newest code.' : error.message);
  }
  async verifySignInLink(tokenHash: string) {
    const { error } = await this.sb.auth.verifyOtp({ token_hash: tokenHash, type: 'email' });
    if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'This sign-in link has expired or was already used. Request a new email.' : error.message);
  }
  async setPassword(password: string) {
    const { error } = await this.sb.auth.updateUser({ password });
    if (error) throw new Error(error.message);
  }
  async signOut() {
    await this.sb.auth.signOut();
  }
  onAuthChange(cb: () => void) {
    const { data } = this.sb.auth.onAuthStateChange(() => cb());
    return () => data.subscription.unsubscribe();
  }

  async listDistricts(): Promise<DistrictSummary[]> {
    const ds = check(await this.sb.from('districts').select('id, slug, name, synthetic').order('name')) as Pick<DistrictRow, 'id' | 'slug' | 'name' | 'synthetic'>[];
    const camp = check(await this.sb.from('campuses').select('district_id')) as { district_id: string }[];
    const ass = check(await this.sb.from('assets').select('district_id').eq('status', 'active')) as { district_id: string }[];
    return ds.map((d) => ({ ...d, campuses: camp.filter((c) => c.district_id === d.id).length, assets: ass.filter((a) => a.district_id === d.id).length }));
  }

  async loadDistrict(slug: string): Promise<DistrictDetail> {
    const d = check(await this.sb.from('districts').select('*').eq('slug', slug).single()) as DistrictRow;
    const [c, a, i, s, r, f] = await Promise.all([
      this.sb.from('campuses').select('*').eq('district_id', d.id).order('name'),
      this.sb.from('assets').select('*').eq('district_id', d.id).order('name'),
      this.sb.from('inspections').select('*').eq('district_id', d.id).order('observed_on', { ascending: false }),
      this.sb.from('service_records').select('*').eq('district_id', d.id).order('year', { ascending: false }),
      this.sb.from('rental_profiles').select('*').eq('district_id', d.id),
      this.sb.from('asset_files').select('*').eq('district_id', d.id),
    ]);
    const campuses = check(c) as CampusRow[];
    const assets = check(a) as AssetRow[];
    const notes = await this.sb.from('asset_internal_notes').select('asset_id, notes').in('asset_id', assets.map((x) => x.id));
    const files = (check(f) as { id: string; asset_id: string | null; kind: string; caption: string | null; path: string }[]);
    const signed = await Promise.all(files.map(async (x) => (await this.sb.storage.from('district-files').createSignedUrl(x.path, 3600)).data?.signedUrl ?? null));
    const base = toDistrict(d, campuses, assets, check(i) as InspectionRow[], check(s) as ServiceRow[], check(r) as RentalRow[]);
    return {
      ...base,
      campusAddresses: Object.fromEntries(campuses.map((x) => [x.id, x.address])),
      internalNotes: notes.error ? undefined : Object.fromEntries((notes.data as { asset_id: string; notes: string }[]).map((x) => [x.asset_id, x.notes])),
      files: files.map((x, k) => ({ id: x.id, assetId: x.asset_id, kind: x.kind, caption: x.caption, url: signed[k] ?? null })),
      sourceRefs: Object.fromEntries(assets.map((x) => [x.id, x.source_ref])),
    };
  }

  async loadPublishedPriceBook(): Promise<PriceBook> {
    const row = check(await this.sb.from('price_books').select('*').eq('status', 'published').single()) as PriceBookRow;
    return toPriceBook(row);
  }

  async listScenarios(districtId: string): Promise<SavedScenario[]> {
    const rows = check(await this.sb.from('scenarios').select('*').eq('district_id', districtId).order('created_at')) as ScenarioRow[];
    return rows.map(rowToScenario);
  }
  async createScenario(districtId: string, name: string, body: ScenarioBody) {
    return rowToScenario(check(await this.sb.rpc('dfp_create_scenario', { p_district: districtId, p_name: name, p_body: scenarioBodySchema.parse(body) })) as ScenarioRow);
  }
  async saveScenario(s: SavedScenario, name: string, body: ScenarioBody) {
    const res = await this.sb.rpc('dfp_save_scenario', { p_id: s.id, p_expected_version: s.version, p_name: name, p_body: scenarioBodySchema.parse(body) });
    if (res.error?.message.includes('DFP_CONFLICT')) throw new ConflictError();
    return rowToScenario(check(res) as ScenarioRow);
  }
  async renameScenario(id: string, name: string) {
    check(await this.sb.rpc('dfp_rename_scenario', { p_id: id, p_name: name }));
  }
  async archiveScenario(id: string, archived: boolean) {
    check(await this.sb.rpc('dfp_archive_scenario', { p_id: id, p_archived: archived }));
  }
  async recordCalc(id: string, calc: LastCalc) {
    const res = await this.sb.rpc('dfp_record_calc', { p_id: id, p_calc: calc });
    if (res.error) console.warn('Could not record calculation summary', res.error.message);
  }
  async dismissNotice(id: string) {
    check(await this.sb.rpc('dfp_dismiss_notice', { p_id: id }));
  }
  async authoritativeCalc(districtId: string, scenarioId: string | null, body: ScenarioBody, name: string) {
    return this.fn<AuthoritativeCalc>('calculate', { districtId, scenarioId, body, name });
  }

  // ---------------------------------------------------------------- admin
  async listPriceBooks(): Promise<PriceBookVersion[]> {
    const rows = check(await this.sb.from('price_books').select('*').order('created_at', { ascending: false })) as PriceBookRow[];
    return rows.map((r) => ({ id: r.id, revision: r.revision, status: r.status, content: r.content, notes: r.notes, changeSummary: r.change_summary, publishedAt: r.published_at, createdAt: r.created_at }));
  }
  async saveDraft(id: string | null, content: PriceBookContent, notes: string) {
    const r = await this.fn<{ id: string }>('admin-pricing', { action: 'save-draft', id, content, notes });
    return r.id;
  }
  async publishDraft(id: string, summary: string) {
    return this.fn<{ revision: number; recalculated: number }>('admin-pricing', { action: 'publish', id, summary });
  }
  async listCatalog() {
    const p = check(await this.sb.from('products').select('data').order('id')) as { data: Product }[];
    const s = check(await this.sb.from('work_scopes').select('data').order('id')) as { data: WorkScope }[];
    return { products: p.map((x) => x.data), scopes: s.map((x) => x.data) };
  }
  async saveProduct(p: Product) {
    await this.fn('admin-catalog', { kind: 'product', item: p });
  }
  async saveScope(s: WorkScope) {
    await this.fn('admin-catalog', { kind: 'scope', item: s });
  }
  async previewImport(bundle: ImportBundle) {
    return (await this.fn<{ preview: ImportPreview }>('admin-import', { bundle, commit: false })).preview;
  }
  async commitImport(bundle: ImportBundle) {
    return (await this.fn<{ result: Record<string, unknown> }>('admin-import', { bundle, commit: true })).result;
  }
  async updateAsset(_districtId: string, asset: Asset) {
    await this.fn('admin-records', { kind: 'asset', asset });
  }
  /** Pictures go to a private storage bucket: admins write, the district's users read. */
  async saveTakeoffImage(districtId: string, assetId: string, file: TakeoffImageFile): Promise<string> {
    if (file.bytes.length > TAKEOFF_IMAGE_MAX_BYTES) throw new Error(`${file.name}: pictures over 3 MB are not stored.`);
    const bytes = new Uint8Array(file.bytes); // own ArrayBuffer for crypto and Blob
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80);
    const path = `${safe(districtId)}/${safe(assetId)}/${hash}.${ext}`;
    const { error } = await this.sb.storage.from(TAKEOFF_IMAGE_BUCKET).upload(path, new Blob([bytes], { type: file.type }), { contentType: file.type, upsert: true });
    if (error) throw new Error(`${file.name}: ${error.message}`);
    return `storage:${TAKEOFF_IMAGE_BUCKET}/${path}`;
  }
  async takeoffImageUrl(src: string): Promise<string> {
    if (!src.startsWith('storage:')) return src;
    const [bucket, ...rest] = src.slice('storage:'.length).split('/');
    const { data, error } = await this.sb.storage.from(bucket!).createSignedUrl(rest.join('/'), 3600);
    if (error || !data) throw new Error(error?.message ?? 'Picture not found.');
    return data.signedUrl;
  }
  async autoTakeoffStatus(districtId: string): Promise<AutoTakeoffStatus> {
    type J = { id: string; status: AutoTakeoffJob['status']; imagery_source: string; search_area: string | null; spend_cap_usd: number | string; cost_usd: number | string; requested_label: string | null; created_at: string };
    type C = { id: string; job_id: string; campus_id: string; status: AutoTakeoffCampus['status']; step: string; attempts: number; cost_usd: number | string; message: string | null; updated_at: string; state: { imagery?: { source: string; gsdM: number; capturedOn: string | null; attribution: string } } | null };
    const r = await this.fn<{ jobs: J[]; campuses: C[]; setupGaps: string[] }>('takeoff-request', { kind: 'list', districtId });
    const jobs = r.jobs.map((j): AutoTakeoffJob => ({
      id: j.id, status: j.status, imagerySource: j.imagery_source, searchArea: j.search_area, spendCapUsd: Number(j.spend_cap_usd), costUsd: Number(j.cost_usd), requestedBy: j.requested_label, createdAt: j.created_at,
      campuses: r.campuses.filter((c) => c.job_id === j.id).map((c) => ({ id: c.id, campusId: c.campus_id, status: c.status, step: c.step, attempts: c.attempts, costUsd: Number(c.cost_usd), message: c.message, updatedAt: c.updated_at, imagery: c.state?.imagery ? { source: c.state.imagery.source, gsdM: c.state.imagery.gsdM, capturedOn: c.state.imagery.capturedOn, attribution: c.state.imagery.attribution } : null })),
    }));
    return { jobs, setupGaps: r.setupGaps, liveOnly: false };
  }
  async requestAutoTakeoff(req: AutoTakeoffRequest) {
    return this.fn<{ jobId: string; started: boolean }>('takeoff-request', { kind: 'request', ...req });
  }
  async cancelAutoTakeoff(jobId: string) {
    await this.fn('takeoff-request', { kind: 'cancel', jobId });
  }
  /** Stores the image in the private takeoff-imagery bucket and adds it to the district's upload index. */
  async uploadTakeoffImagery(districtId: string, u: TakeoffImageryUpload) {
    if (u.file.bytes.length > TAKEOFF_IMAGERY_MAX_BYTES) throw new Error(`${u.file.name}: images over 25 MB are not stored. Crop it to the campuses first.`);
    if (!(u.west < u.east && u.south < u.north)) throw new Error('West must be less than east, and south less than north.');
    const mime = u.file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const bucket = this.sb.storage.from('takeoff-imagery');
    const path = `${districtId}/uploads/${Date.now()}-${u.file.name.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80)}`;
    const up = await bucket.upload(path, new Blob([new Uint8Array(u.file.bytes)], { type: mime }), { contentType: mime });
    if (up.error) throw new Error(`${u.file.name}: ${up.error.message}`);
    const indexPath = `${districtId}/uploads/index.json`;
    let index: unknown[] = [];
    const cur = await bucket.download(indexPath);
    if (cur.data) { try { index = JSON.parse(await cur.data.text()) as unknown[]; } catch { index = []; } }
    index.push({ path, bbox: { west: u.west, south: u.south, east: u.east, north: u.north }, capturedOn: u.capturedOn, attribution: u.attribution, mime, width: u.width, height: u.height });
    const w = await bucket.upload(indexPath, new Blob([JSON.stringify(index, null, 1)], { type: 'application/json' }), { contentType: 'application/json', upsert: true });
    if (w.error) throw new Error(`Image stored, but the index could not be updated: ${w.error.message}`);
  }
  async addInspection(districtId: string, i: Omit<Inspection, 'id'>) {
    await this.fn('admin-records', { kind: 'inspection', districtId, inspection: i });
  }
  async addServiceRecord(districtId: string, r: Omit<ServiceRecord, 'id'>) {
    await this.fn('admin-records', { kind: 'service', districtId, record: r });
  }
  async saveRentalProfile(districtId: string, p: RentalProfile) {
    await this.fn('admin-records', { kind: 'rental', districtId, profile: p });
  }
  async listAccess(): Promise<AccessGrant[]> {
    const rows = check(await this.sb.from('account_access').select('*').order('email')) as { email: string; role: Role; district_id: string | null; label: string | null; user_id: string | null }[];
    return rows.map((r) => ({ email: r.email, role: r.role, districtId: r.district_id, label: r.label, linked: !!r.user_id }));
  }
  async grantAccess(email: string, role: Role, districtId: string | null, label: string) {
    check(await this.sb.rpc('dfp_grant_access', { p_email: email, p_role: role, p_district: districtId, p_label: label }));
  }
  async revokeAccess(email: string) {
    check(await this.sb.rpc('dfp_revoke_access', { p_email: email }));
  }
  async auditLog(limit: number): Promise<AuditEntry[]> {
    const rows = check(await this.sb.from('audit_log').select('*').order('at', { ascending: false }).limit(limit)) as { at: string; action: string; actor_label: string | null; district_id: string | null; detail: unknown }[];
    return rows.map((r) => ({ at: r.at, action: r.action, label: r.actor_label, districtId: r.district_id, detail: r.detail }));
  }
}
