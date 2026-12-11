/**
 * Automatic takeoff runner (docs/auto-takeoff.md): moves ONE campus at a time through its
 * steps, saving after each step so a retry picks up where the last run stopped.
 *
 *   locate  -> find the campus outline (OpenStreetMap school grounds, matched by name)
 *   imagery -> fetch georeferenced imagery for the outline + margin, store it privately
 *   detect / fit / verify / save -> measuring (build phase 2; until then the campus waits)
 *
 * Results are only ever PROPOSED quantities; nothing here approves anything.
 * All I/O comes in through RunnerDeps so the runner is testable without a network.
 */
import type { Campus } from '../../engine/types';
import type { LonLat, Polygon } from '../geo';
import { matchOsm, overpassQuery, parseSearchArea } from '../osm';
import { bboxAreaKm2, bboxAround, ImageryNotAvailable, type BBox, type GeoImage, type ImagerySource } from './imagery';

export type CampusStatus = 'queued' | 'running' | 'waiting' | 'done' | 'failed' | 'skipped' | 'cancelled';
export type CampusStep = 'locate' | 'imagery' | 'detect' | 'fit' | 'verify' | 'save' | 'finished';

export interface LocateState { osmSchool: string; polygons: Polygon[]; point: LonLat; bbox: BBox; areaKm2: number; osmSurfaces: { label: string; category: string }[] }
export interface ImageryState { path: string; source: string; bbox: BBox; width: number; height: number; gsdM: number; capturedOn: string | null; attribution: string; mime: string }
export interface CampusState { locate?: LocateState; imagery?: ImageryState }

export interface CampusJobRow { id: string; jobId: string; districtId: string; campusId: string; status: CampusStatus; step: CampusStep; attempts: number; state: CampusState; costUsd: number }
export interface JobRow { id: string; districtId: string; imagerySource: string; searchArea: string | null; spendCapUsd: number; costUsd: number; status: string }
export interface CampusUpdate { status: CampusStatus; step: CampusStep; state: CampusState; costUsd: number; message: string | null }

export interface RunnerDeps {
  claim(): Promise<CampusJobRow | null>;
  update(id: string, u: CampusUpdate): Promise<void>;
  loadJob(jobId: string): Promise<JobRow>;
  loadCampuses(districtId: string): Promise<Campus[]>;
  overpass(query: string): Promise<{ elements?: unknown[] }>;
  imagery(sourceId: string, districtId: string): ImagerySource;
  saveImagery(path: string, img: GeoImage): Promise<void>;
  now(): number;
}

/** Ground around the school grounds kept in the picture, metres. */
export const CAMPUS_MARGIN_M = 30;
/** A single campus bigger than this is almost certainly a bad OSM match. */
export const MAX_CAMPUS_KM2 = 2;

export const MEASURING_NOT_BUILT = 'Imagery ready. Automatic measuring is the next build phase, so this campus waits here for now.';

type Outcome = { status: CampusStatus; step: CampusStep; state: CampusState; cost: number; message: string | null };

async function locate(row: CampusJobRow, job: JobRow, deps: RunnerDeps): Promise<Outcome> {
  const area = job.searchArea ? parseSearchArea(job.searchArea) : null;
  if (!area) return { status: 'failed', step: 'locate', state: row.state, cost: 0, message: 'Add the towns the district covers (for example "Clovis; Fresno") so the campus can be found.' };
  const campuses = await deps.loadCampuses(job.districtId);
  const campus = campuses.find((c) => c.id === row.campusId);
  if (!campus) return { status: 'failed', step: 'locate', state: row.state, cost: 0, message: 'This campus is no longer in the planner.' };
  const osm = matchOsm(campuses, (await deps.overpass(overpassQuery(area))) as Parameters<typeof matchOsm>[1]);
  const m = osm.campuses.find((c) => c.campusId === campus.id);
  if (!m?.school) return { status: 'failed', step: 'locate', state: row.state, cost: 0, message: `"${campus.name}" was not found in OpenStreetMap under that name. Check the towns, or upload a takeoff for it by hand.` };
  const bbox = bboxAround(m.school, m.school.polygons.length ? CAMPUS_MARGIN_M : 250);
  const areaKm2 = bboxAreaKm2(bbox);
  if (areaKm2 > MAX_CAMPUS_KM2) return { status: 'failed', step: 'locate', state: row.state, cost: 0, message: `The OpenStreetMap outline for "${m.school.name}" covers ${areaKm2.toFixed(1)} km², too large for one campus. Check the match by hand.` };
  const state: CampusState = { ...row.state, locate: { osmSchool: m.school.name, polygons: m.school.polygons, point: m.school.point, bbox, areaKm2, osmSurfaces: m.surfaces.map((s) => ({ label: s.label, category: s.category })) } };
  return { status: 'running', step: 'imagery', state, cost: 0, message: `Found as "${m.school.name}" in OpenStreetMap.` };
}

async function imagery(row: CampusJobRow, job: JobRow, deps: RunnerDeps): Promise<Outcome> {
  const loc = row.state.locate;
  if (!loc) return { status: 'running', step: 'locate', state: row.state, cost: 0, message: null };
  const src = deps.imagery(job.imagerySource, job.districtId);
  const est = src.estimateCostUsd(loc.bbox);
  if (job.costUsd + est > job.spendCapUsd)
    return { status: 'waiting', step: 'imagery', state: row.state, cost: 0, message: `Paused: this campus would take the takeoff past its $${job.spendCapUsd} spending cap.` };
  let img: GeoImage;
  try {
    img = await src.fetch(loc.bbox);
  } catch (e) {
    if (e instanceof ImageryNotAvailable) return { status: 'waiting', step: 'imagery', state: row.state, cost: 0, message: e.message };
    throw e;
  }
  const path = `${job.districtId}/${job.id}/${row.campusId}/source.${img.mime === 'image/png' ? 'png' : 'jpg'}`;
  await deps.saveImagery(path, img);
  const state: CampusState = { ...row.state, imagery: { path, source: img.source, bbox: img.bbox, width: img.width, height: img.height, gsdM: img.gsdM, capturedOn: img.capturedOn, attribution: img.attribution, mime: img.mime } };
  return { status: 'running', step: 'detect', state, cost: est, message: `Imagery stored (${img.width} x ${img.height} px, ${(img.gsdM * 100).toFixed(1)} cm per pixel${img.capturedOn ? `, captured ${img.capturedOn}` : ''}).` };
}

/** Run one step of one campus and save the result. */
export async function runStep(row: CampusJobRow, deps: RunnerDeps): Promise<Outcome> {
  const job = await deps.loadJob(row.jobId);
  let out: Outcome;
  try {
    if (job.status === 'cancelled') out = { status: 'cancelled', step: row.step, state: row.state, cost: 0, message: 'Cancelled.' };
    else if (row.step === 'locate') out = await locate(row, job, deps);
    else if (row.step === 'imagery') out = await imagery(row, job, deps);
    else out = { status: 'waiting', step: row.step, state: row.state, cost: 0, message: MEASURING_NOT_BUILT };
  } catch (e) {
    // Leave it 'running' with its lease: the claim gives it back after the lease ends (3 attempts in all).
    const message = `Step "${row.step}" failed: ${e instanceof Error ? e.message : String(e)}`;
    await deps.update(row.id, { status: 'running', step: row.step, state: row.state, costUsd: 0, message });
    return { status: 'running', step: row.step, state: row.state, cost: 0, message };
  }
  await deps.update(row.id, { status: out.status, step: out.step, state: out.state, costUsd: out.cost, message: out.message });
  return out;
}

/** Claim campuses and run their steps until the time budget is spent. Returns campuses touched. */
export async function drain(deps: RunnerDeps, budgetMs: number): Promise<{ campuses: number; steps: number; moreWork: boolean }> {
  const start = deps.now();
  let campuses = 0, steps = 0;
  while (deps.now() - start < budgetMs) {
    const row = await deps.claim();
    if (!row) return { campuses, steps, moreWork: false };
    campuses++;
    let cur: CampusJobRow = row;
    // Carry the campus forward while it keeps moving and time remains; an error stops it for this run.
    for (;;) {
      const out = await runStep(cur, deps);
      steps++;
      if (out.status !== 'running' || out.step === cur.step) break; // finished, waiting, or an error (lease kept)
      if (deps.now() - start >= budgetMs) {
        // Out of time mid-campus: hand it back to the queue so the next run carries on at once.
        await deps.update(cur.id, { status: 'queued', step: out.step, state: out.state, costUsd: 0, message: out.message });
        break;
      }
      cur = { ...cur, step: out.step, state: out.state };
    }
  }
  return { campuses, steps, moreWork: true };
}
