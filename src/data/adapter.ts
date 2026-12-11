/**
 * The app talks to data only through this interface. Two implementations:
 *  - live: Supabase (RLS-enforced reads, RPC writes) + Netlify functions for authoritative
 *    calculations, imports and price publication.
 *  - demo: synthetic data in the browser (localStorage drafts only). Used for /demo, local
 *    development without credentials, and Deploy Previews, so preview/test data never
 *    touches production.
 */
import type { District, PlanResult, PriceBook, Product, RentalProfile, ServiceRecord, Inspection, Asset, WorkScope } from '../engine/types';
import type { ImportBundle, PriceBookContent, ScenarioBody } from '../schema';
import type { ImportPreview } from '../import/diff';
import type { CalcNotice, LastCalc } from './mappers';

export type Role = 'admin' | 'district';

export interface Who {
  role: Role;
  email: string | null;
  districtId: string | null;
  districtSlug: string | null;
  districtName: string | null;
}

export interface DistrictSummary {
  id: string;
  slug: string;
  name: string;
  synthetic: boolean;
  campuses: number;
  assets: number;
}

export interface SavedScenario {
  id: string;
  districtId: string;
  name: string;
  body: ScenarioBody;
  version: number;
  archived: boolean;
  lastCalc: LastCalc | null;
  calcNotice: CalcNotice | null;
  updatedAt: string;
}

export class ConflictError extends Error {
  constructor(message = 'This scenario was saved from another browser or tab since you opened it.') {
    super(message);
    this.name = 'ConflictError';
  }
}

export interface PriceBookVersion {
  id: string;
  revision: number | null;
  status: 'draft' | 'published' | 'superseded';
  content: PriceBookContent;
  notes: string | null;
  changeSummary: Record<string, unknown> | null;
  publishedAt: string | null;
  createdAt: string;
}

export interface DistrictDetail extends District {
  internalNotes?: Record<string, string>;
  campusAddresses: Record<string, string | null>;
  files: { id: string; assetId: string | null; kind: string; caption: string | null; url: string | null }[];
  sourceRefs: Record<string, string | null>;
}

export interface TakeoffImageFile { name: string; bytes: Uint8Array; type: string }
/** Pictures are capped so a takeoff stays light to load. */
export const TAKEOFF_IMAGE_MAX_BYTES = 3_000_000;
export const TAKEOFF_IMAGE_BUCKET = 'takeoff-images';

/** Automatic takeoff (docs/auto-takeoff.md): one job per request, one row per campus. */
export interface AutoTakeoffCampus { id: string; campusId: string; status: 'queued' | 'running' | 'waiting' | 'done' | 'failed' | 'skipped' | 'cancelled'; step: string; attempts: number; costUsd: number; message: string | null; updatedAt: string; imagery: { source: string; gsdM: number; capturedOn: string | null; attribution: string } | null }
export interface AutoTakeoffJob { id: string; status: 'queued' | 'running' | 'waiting' | 'done' | 'failed' | 'cancelled'; imagerySource: string; searchArea: string | null; spendCapUsd: number; costUsd: number; requestedBy: string | null; createdAt: string; campuses: AutoTakeoffCampus[] }
export interface AutoTakeoffStatus { jobs: AutoTakeoffJob[]; setupGaps: string[]; liveOnly: boolean }
export interface AutoTakeoffRequest { districtId: string; campusIds: string[] | null; imagerySource: string; searchArea: string; spendCapUsd: number }
/** A district- or county-supplied orthophoto: north-up PNG/JPEG with its edge coordinates. */
export interface TakeoffImageryUpload { file: TakeoffImageFile; width: number; height: number; west: number; south: number; east: number; north: number; capturedOn: string | null; attribution: string }
export const TAKEOFF_IMAGERY_MAX_BYTES = 25_000_000;

export interface AccessGrant { email: string; role: Role; districtId: string | null; label: string | null; linked: boolean }
export interface AuditEntry { at: string; action: string; label: string | null; districtId: string | null; detail: unknown }
export interface AuthoritativeCalc { result: PlanResult; calculatedAt: string; priceRevision: number; publishedAt: string }

export interface DataAdapter {
  readonly mode: 'live' | 'demo';
  // auth
  who(): Promise<Who | null>;
  signIn(email: string, password: string): Promise<void>;
  sendSignInLink(email: string): Promise<void>;
  /** Sign in with the 6-digit code from the sign-in email (works even when a mail scanner used up the link). */
  verifySignInCode(email: string, code: string): Promise<void>;
  /** Finish an emailed sign-in link (token_hash). Called only on a user click, so mail scanners can't use the link up. */
  verifySignInLink(tokenHash: string): Promise<void>;
  setPassword(password: string): Promise<void>;
  signOut(): Promise<void>;
  onAuthChange(cb: () => void): () => void;
  // reads
  listDistricts(): Promise<DistrictSummary[]>;
  loadDistrict(slug: string): Promise<DistrictDetail>;
  loadPublishedPriceBook(): Promise<PriceBook>;
  listScenarios(districtId: string): Promise<SavedScenario[]>;
  // scenario writes
  createScenario(districtId: string, name: string, body: ScenarioBody): Promise<SavedScenario>;
  saveScenario(s: SavedScenario, name: string, body: ScenarioBody): Promise<SavedScenario>;
  renameScenario(id: string, name: string): Promise<void>;
  archiveScenario(id: string, archived: boolean): Promise<void>;
  recordCalc(id: string, calc: LastCalc): Promise<void>;
  dismissNotice(id: string): Promise<void>;
  /** Server-side calculation from stored inputs + published prices (used for exports). */
  authoritativeCalc(districtId: string, scenarioId: string | null, body: ScenarioBody, name: string): Promise<AuthoritativeCalc>;
  // admin
  listPriceBooks(): Promise<PriceBookVersion[]>;
  saveDraft(id: string | null, content: PriceBookContent, notes: string): Promise<string>;
  publishDraft(id: string, summary: string): Promise<{ revision: number; recalculated: number }>;
  listCatalog(): Promise<{ products: Product[]; scopes: WorkScope[] }>;
  saveProduct(p: Product): Promise<void>;
  saveScope(s: WorkScope): Promise<void>;
  previewImport(bundle: ImportBundle): Promise<ImportPreview>;
  commitImport(bundle: ImportBundle): Promise<Record<string, unknown>>;
  updateAsset(districtId: string, asset: Asset): Promise<void>;
  /** Store a takeoff picture (admin). Returns the `src` to keep on the quantity. */
  saveTakeoffImage(districtId: string, assetId: string, file: TakeoffImageFile): Promise<string>;
  /** A URL the browser can show for a stored takeoff picture. */
  takeoffImageUrl(src: string): Promise<string>;
  /** Automatic takeoff (admin, live site only). */
  autoTakeoffStatus(districtId: string): Promise<AutoTakeoffStatus>;
  requestAutoTakeoff(r: AutoTakeoffRequest): Promise<{ jobId: string; started: boolean }>;
  cancelAutoTakeoff(jobId: string): Promise<void>;
  uploadTakeoffImagery(districtId: string, u: TakeoffImageryUpload): Promise<void>;
  addInspection(districtId: string, i: Omit<Inspection, 'id'>): Promise<void>;
  addServiceRecord(districtId: string, r: Omit<ServiceRecord, 'id'>): Promise<void>;
  saveRentalProfile(districtId: string, p: RentalProfile): Promise<void>;
  listAccess(): Promise<AccessGrant[]>;
  grantAccess(email: string, role: Role, districtId: string | null, label: string): Promise<void>;
  revokeAccess(email: string): Promise<void>;
  auditLog(limit: number): Promise<AuditEntry[]>;
}
