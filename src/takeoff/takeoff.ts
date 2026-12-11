/**
 * District-wide athletic-surface takeoff (Beynon facility takeoff method, quantity schema).
 *
 *   KML/KMZ from Google Earth Pro (or OpenStreetMap geometry) → one row per polygon →
 *   matched to the planner's campuses and surfaces → PROPOSED quantities per surface.
 *
 * Proposed quantities never price work until an administrator approves them.
 * Imagery-derived results are preliminary, not construction-grade. Pure: no I/O, no clock.
 */
import type { Asset, Campus, DataStatus, MeasurementStatus, Quantity, SurfaceCategory, TakeoffImage } from '../engine/types';
import { boundingDimsFt, centroidOf, pathLengthFt, pointInPolygon, polygonAreaSf, polygonPerimeterFt, type LonLat, type Polygon } from './geo';
import type { KmlFolder, KmlImageRef, KmlPlacemark } from './kml';

// ------------------------------------------------------------------ categories

export type TakeoffCategory =
  | 'track_lanes' | 'track_dzone_north' | 'track_dzone_south' | 'track_other' | 'runway' | 'landing_pit'
  | 'synthetic_turf' | 'natural_grass'
  | 'baseball_infield' | 'baseball_outfield' | 'softball_infield' | 'softball_outfield' | 'warning_track'
  | 'tennis_court' | 'pickleball_court' | 'basketball_court' | 'support_pavement' | 'other'
  // helper outlines: used to calculate track lanes (outer − infield), never surfaces themselves
  | 'track_outer' | 'track_infield';

export const CATEGORY_LABELS: Record<TakeoffCategory, string> = {
  track_lanes: 'Track lanes', track_dzone_north: 'D-zone (north or east end)', track_dzone_south: 'D-zone (south or west end)', track_other: 'Track (other surfaced area)',
  runway: 'Runway', landing_pit: 'Landing pit', synthetic_turf: 'Synthetic turf', natural_grass: 'Natural grass',
  baseball_infield: 'Baseball infield', baseball_outfield: 'Baseball outfield', softball_infield: 'Softball infield', softball_outfield: 'Softball outfield',
  warning_track: 'Warning track', tennis_court: 'Tennis court', pickleball_court: 'Pickleball court', basketball_court: 'Basketball court',
  support_pavement: 'Support pavement', other: 'Other', track_outer: 'Track outer edge (helper)', track_infield: 'Track infield edge (helper)',
};

/** Which takeoff categories add up to a planner surface's area. Helpers and subsets never add. */
const ADDS_TO: Record<SurfaceCategory, TakeoffCategory[]> = {
  track: ['track_lanes', 'track_dzone_north', 'track_dzone_south', 'track_other', 'runway'],
  turf: ['synthetic_turf'],
  court: ['tennis_court', 'pickleball_court', 'basketball_court'],
  gym_floor: [],
  other: ['track_lanes', 'track_dzone_north', 'track_dzone_south', 'track_other', 'runway', 'synthetic_turf', 'baseball_infield', 'baseball_outfield', 'softball_infield', 'softball_outfield', 'warning_track', 'tennis_court', 'pickleball_court', 'basketball_court', 'other'],
};
const HELPERS: TakeoffCategory[] = ['track_outer', 'track_infield'];

/** Planner surface category a takeoff category belongs to (for matching a polygon to a surface by type). */
export function plannerCategoryOf(c: TakeoffCategory): SurfaceCategory | null {
  if (['track_lanes', 'track_dzone_north', 'track_dzone_south', 'track_other', 'runway', 'landing_pit', 'track_outer', 'track_infield'].includes(c)) return 'track';
  if (c === 'synthetic_turf') return 'turf';
  if (['tennis_court', 'pickleball_court', 'basketball_court'].includes(c)) return 'court';
  return null;
}

/**
 * Read a category from a placemark name such as "Track lanes", "D-zone south", "Turf field",
 * "Tennis courts x4", or an exact code like "synthetic_turf". Returns null when unclear.
 */
export function classifyName(raw: string): { category: TakeoffCategory; subset: boolean; count: number | null } | null {
  const n = raw.toLowerCase().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const exact = (Object.keys(CATEGORY_LABELS) as TakeoffCategory[]).find((k) => k.replace(/_/g, ' ') === n.replace(/\s*\(.*\)\s*$/, '').replace(/\s*x\s*\d+$/, ''));
  const subset = /\bsubset\b|exchange zone|\bstripe|\bstriping|\bmarkings?\b|\bcolou?red lanes?\b/.test(n);
  const cnt = n.match(/\bx\s*(\d+)\b|\((\d+)\)|\b(\d+)\s*courts?\b/);
  const count = cnt ? Number(cnt[1] ?? cnt[2] ?? cnt[3]) : null;
  const pick = (category: TakeoffCategory) => ({ category, subset, count });
  if (exact) return pick(exact);
  if (/exchange zone|colou?red lanes?/.test(n)) return { category: 'track_lanes' as TakeoffCategory, subset: true, count };
  if (/\bd ?zone/.test(n)) return pick(/\bsouth\b|\bs\b|\bwest\b|\bw\b/.test(n) ? 'track_dzone_south' : 'track_dzone_north');
  if (/softball/.test(n)) return pick(/infield|dirt|skin/.test(n) ? 'softball_infield' : 'softball_outfield');
  if (/baseball/.test(n)) return pick(/infield|dirt|skin/.test(n) ? 'baseball_infield' : 'baseball_outfield');
  if (/warning track/.test(n)) return pick('warning_track');
  if (/track/.test(n) && /outer|outside|footprint|perimeter/.test(n)) return pick('track_outer');
  if (/(track|oval).*(inner|infield)|infield edge|inside edge/.test(n)) return pick('track_infield');
  if (/runway|approach/.test(n)) return pick('runway');
  if (/\bpit\b|sand/.test(n)) return pick('landing_pit');
  if (/\btrack\b|\blanes?\b|\boval\b/.test(n)) return pick('track_lanes');
  if (/pickleball/.test(n)) return pick('pickleball_court');
  if (/tennis/.test(n)) return pick('tennis_court');
  if (/basketball|multi ?use court|multipurpose court/.test(n)) return pick('basketball_court');
  if (/turf|synthetic|artificial/.test(n)) return pick('synthetic_turf');
  if (/grass|natural/.test(n)) return pick('natural_grass');
  if (/apron|pavement|walk|concrete|asphalt|plaza/.test(n)) return pick('support_pavement');
  return null;
}

// ------------------------------------------------------------------ matching helpers

const STOP = new Set(['school', 'high', 'middle', 'elementary', 'the', 'of', 'unified', 'usd', 'hs', 'ms', 'es', 'campus', 'and', 'jr', 'junior', 'sr', 'senior', 'intermediate', 'academy', 'center']);
export function nameTokens(s: string): string[] {
  return s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').split(' ').filter((t) => t && !STOP.has(t));
}
export const slug = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function level(s: string): string | null {
  const n = s.toLowerCase();
  if (/\bhigh\b|\bhs\b/.test(n)) return 'high';
  if (/\bmiddle\b|\bms\b|\bintermediate\b|\bjunior\b/.test(n)) return 'middle';
  if (/\belementary\b|\bes\b/.test(n)) return 'elementary';
  return null;
}

/**
 * Best name match. Exact token-set match wins; otherwise the unique best Jaccard score ≥ 0.67 (so "Clovis East" never matches "Clovis").
 * A school level (high / middle / elementary) present on both sides must agree.
 */
export function matchName<T>(name: string, items: T[], nameOf: (t: T) => string): T | null {
  const want = nameTokens(name);
  const lv = level(name);
  if (!want.length) return null;
  const scored = items
    .filter((it) => { const l = level(nameOf(it)); return !lv || !l || l === lv; })
    .map((it) => {
      const have = nameTokens(nameOf(it));
      const inter = want.filter((t) => have.includes(t)).length;
      const union = new Set([...want, ...have]).size;
      return { it, exact: inter === want.length && inter === have.length, score: union ? inter / union : 0 };
    });
  const exact = scored.filter((s) => s.exact);
  if (exact.length === 1) return exact[0]!.it;
  if (exact.length > 1) return null;
  const best = scored.filter((s) => s.score >= 0.67).sort((a, b) => b.score - a.score);
  if (!best.length || (best[1] && best[1].score === best[0]!.score)) return null;
  return best[0]!.it;
}

// ------------------------------------------------------------------ rows

export interface TakeoffRow {
  /** quantity-schema columns */
  rowId: string;
  site: string; // campus name as found
  facility: string; // folder / surface name as found
  polygonName: string;
  category: TakeoffCategory;
  subset: boolean;
  workType: 'remain';
  scope: 'existing';
  sourceDocument: string;
  imageryDate: string | null;
  measurementMethod: string;
  measurementStatus: MeasurementStatus;
  areaSf: number | null;
  areaSy: number | null;
  perimeterFt: number | null;
  lengthFt: number | null;
  widthFt: number | null;
  courtCount: number | null;
  confidence: 'medium' | 'low';
  notes: string[];
  /** planner match */
  campusId: string | null;
  assetId: string | null;
  centroid: LonLat | null;
  polygon: Polygon | null;
}

export interface TakeoffIssue { severity: 'error' | 'warning' | 'info'; message: string; rowId?: string; assetId?: string; campusId?: string }

export interface AssetTakeoff {
  assetId: string;
  campusId: string;
  campusName: string;
  assetName: string;
  category: SurfaceCategory;
  rowIds: string[];
  proposed: Quantity[];
  /** area by takeoff category (SF), additive rows only */
  breakdown: { category: TakeoffCategory; areaSf: number; polygons: number }[];
  /** pictures found in the asset's folder (3D and top-down views), not yet stored */
  images: TakeoffImage[];
  current: Quantity[];
}

export interface TakeoffResult {
  rows: TakeoffRow[];
  assets: AssetTakeoff[];
  issues: TakeoffIssue[];
  campusesFound: string[];
  campusesMissing: { campusId: string; name: string }[];
  assetsMissing: { assetId: string; campusName: string; assetName: string }[];
}

export interface TakeoffInput {
  district: { campuses: Campus[]; assets: Asset[] };
  root: KmlFolder;
  sourceDocument: string; // file name (+ checksum)
  method: string; // 'Google Earth Pro polygons (KML)' | 'OpenStreetMap geometry'
  measuredOn: string; // YYYY-MM-DD, passed in (engine-style: no clock)
  defaultStatus?: MeasurementStatus; // default imagery_measured
}

function readImageryDate(text: string): string | null {
  const m = text.match(/imagery(?:\s*date)?\s*[:=]?\s*(\d{4}-\d{2}-\d{2}|\d{4}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}\/\d{4}|\d{4})/i);
  if (!m) return null;
  const v = m[1]!;
  let d = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (d) return `${d[3]}-${d[1]!.padStart(2, '0')}-${d[2]!.padStart(2, '0')}`;
  d = v.match(/^(\d{1,2})\/(\d{4})$/);
  if (d) return `${d[2]}-${d[1]!.padStart(2, '0')}`;
  return v;
}
function readStatus(text: string, fallback: MeasurementStatus): MeasurementStatus {
  const t = text.toLowerCase();
  if (/openstreetmap/.test(t) && /unverified/.test(t)) return 'estimated';
  if (/status\s*[:=]\s*surveyed/.test(t)) return 'surveyed';
  if (/status\s*[:=]\s*estimated/.test(t)) return 'estimated';
  return fallback;
}

const roundTo = (v: number, step: number) => Math.round(v / step) * step;

export const IMAGE_ATTRIBUTION = 'Imagery: Google Earth';
/** 3D (tilted) or top-down, from the picture's alt text or file name. */
export function imageViewOf(text: string): TakeoffImage['view'] {
  if (/(^|[^a-z0-9])3-?d([^a-z0-9]|$)|oblique|tilt|perspective|aerial view/i.test(text)) return '3d';
  if (/top[\s_-]?down|plan[\s_-]?view|ortho|nadir|overhead|measured/i.test(text)) return 'top_down';
  return 'photo';
}

export function runTakeoff(input: TakeoffInput): TakeoffResult {
  const { district } = input;
  const issues: TakeoffIssue[] = [];
  const rows: TakeoffRow[] = [];
  const fallback = input.defaultStatus ?? 'imagery_measured';
  const campusesFound = new Set<string>();

  const campusFor = (f: KmlFolder) =>
    (f.data.campusId && district.campuses.find((c) => c.id === f.data.campusId)) || matchName(f.name, district.campuses, (c) => c.name);
  const assetFor = (f: KmlFolder, campusId: string) => {
    const here = district.assets.filter((a) => a.campusId === campusId && a.status !== 'retired');
    return (f.data.assetId && here.find((a) => a.id === f.data.assetId)) || here.find((a) => slug(a.name) === slug(f.name)) || null;
  };

  const containsCampus = (f: KmlFolder): boolean => f.folders.some((x) => !!campusFor(x) || containsCampus(x));

  const imagesByAsset = new Map<string, TakeoffImage[]>();
  const addImages = (assetId: string, refs: KmlImageRef[] | undefined, imagery: string | null) => {
    const list = imagesByAsset.get(assetId) ?? [];
    for (const r of refs ?? []) {
      if (list.some((x) => x.src === r.src)) continue;
      list.push({ src: r.src, view: imageViewOf(`${r.alt} ${r.src}`), caption: r.alt || r.src.split('/').pop() || 'Picture', imageryDate: imagery, attribution: IMAGE_ATTRIBUTION });
    }
    if (list.length) imagesByAsset.set(assetId, list);
  };

  let n = 0;
  const visit = (f: KmlFolder, ctx: { campusId: string | null; site: string; assetId: string | null; facility: string; imagery: string | null; descr: string }) => {
    // A folder that contains campus folders (e.g. the document "Clovis") is a container, not a campus.
    const c = ctx.campusId || containsCampus(f) ? null : campusFor(f);
    const next = { ...ctx };
    if (c) { next.campusId = c.id; next.site = f.name; campusesFound.add(c.id); }
    else if (next.campusId && !next.assetId) {
      const a = assetFor(f, next.campusId);
      if (a) { next.assetId = a.id; next.facility = f.name; }
      else next.facility = f.name || next.facility;
    }
    next.imagery = readImageryDate(f.description) ?? next.imagery;
    next.descr = `${f.description}\n${next.descr}`;
    if (next.assetId) addImages(next.assetId, f.images, next.imagery);
    for (const pm of f.placemarks) addPlacemark(pm, next);
    for (const sub of f.folders) visit(sub, next);
  };

  const addPlacemark = (pm: KmlPlacemark, ctx: { campusId: string | null; site: string; assetId: string | null; facility: string; imagery: string | null; descr: string }) => {
    if (ctx.assetId) addImages(ctx.assetId, pm.images, readImageryDate(pm.description) ?? ctx.imagery);
    if (!pm.polygons.length && !pm.paths.length) return; // campus pins and labels
    const cls = classifyName(pm.data.category ?? pm.name);
    const status = readStatus(`${pm.description}\n${Object.values(pm.data).join(' ')}`, readStatus(ctx.descr, fallback));
    const imagery = readImageryDate(pm.description) ?? pm.data.imageryDate ?? ctx.imagery;
    const polys = pm.polygons.length ? pm.polygons : [];
    const base = {
      site: ctx.site, facility: ctx.facility, polygonName: pm.name || '(unnamed)', workType: 'remain' as const, scope: 'existing' as const,
      sourceDocument: input.sourceDocument, imageryDate: imagery, measurementMethod: input.method, measurementStatus: status,
      confidence: (status === 'estimated' ? 'low' : 'medium') as 'medium' | 'low', campusId: ctx.campusId, assetId: ctx.assetId,
    };
    for (const poly of polys) {
      const rowId = `R${++n}`;
      const notes: string[] = [];
      if (poly.outer.length < 4) { issues.push({ severity: 'error', message: `${pm.name || 'Unnamed polygon'} (${ctx.site || 'no campus'}): fewer than 3 corners; skipped.`, rowId }); continue; }
      const area = polygonAreaSf(poly);
      const dims = boundingDimsFt(poly);
      if (poly.holes.length) notes.push(`${poly.holes.length} hole(s) subtracted`);
      if (!cls) notes.push('Category not recognised from the name; rename the polygon (e.g. "Track lanes", "Turf field", "Tennis courts x4").');
      rows.push({ ...base, rowId, category: cls?.category ?? 'other', subset: cls?.subset ?? false, areaSf: Math.round(area), areaSy: Math.round(area / 9), perimeterFt: Math.round(polygonPerimeterFt(poly)), lengthFt: Math.round(dims.lengthFt), widthFt: Math.round(dims.widthFt), courtCount: cls?.count ?? null, notes, centroid: centroidOf(poly.outer), polygon: poly });
      if (!cls) issues.push({ severity: 'warning', message: `"${pm.name || 'Unnamed polygon'}" at ${ctx.site || 'unknown campus'}: category unclear, counted as Other and not added to any surface.`, rowId });
    }
    for (const path of pm.paths) {
      const rowId = `R${++n}`;
      rows.push({ ...base, rowId, category: cls?.category ?? 'other', subset: true, areaSf: null, areaSy: null, perimeterFt: null, lengthFt: Math.round(pathLengthFt(path)), widthFt: null, courtCount: null, notes: ['Path (length only); not an area'], centroid: centroidOf(path), polygon: null });
    }
  };

  visit(input.root, { campusId: null, site: '', assetId: null, facility: '', imagery: null, descr: '' });

  // Rows with a campus but no surface folder: match by type when exactly one surface of that type exists there.
  for (const r of rows) {
    if (!r.campusId) { issues.push({ severity: 'warning', message: `"${r.polygonName}" is not inside a folder named for a campus in this district; not matched.`, rowId: r.rowId }); continue; }
    if (r.assetId) continue;
    if (/^other surfaces/i.test(r.facility)) continue; // kit folder for surfaces not in the planner
    const pc = plannerCategoryOf(r.category);
    const cands = district.assets.filter((a) => a.campusId === r.campusId && a.status !== 'retired' && pc && a.category === pc);
    const named = r.category === 'tennis_court' ? cands.filter((a) => /tennis/i.test(a.name)) : r.category === 'pickleball_court' ? cands.filter((a) => /pickle/i.test(a.name)) : cands;
    const pick = named.length === 1 ? named[0] : cands.length === 1 ? cands[0] : undefined;
    if (pick) r.assetId = pick.id;
    else if (pc) issues.push({ severity: 'info', message: `${r.site}: "${r.polygonName}" (${CATEGORY_LABELS[r.category]}) has no single matching surface in the planner; listed but not proposed.`, rowId: r.rowId, campusId: r.campusId });
  }

  // Overlap check: a polygon's centre inside another additive polygon of the same surface → possible double count.
  const additive = rows.filter((r) => r.polygon && !r.subset && !HELPERS.includes(r.category));
  for (const a of additive) for (const b of additive) {
    if (a === b || a.assetId !== b.assetId || !a.assetId || a.rowId > b.rowId) continue;
    if (pointInPolygon(a.centroid!, b.polygon!) || pointInPolygon(b.centroid!, a.polygon!)) {
      const msg = `${a.site}: "${a.polygonName}" and "${b.polygonName}" overlap; check they are not counted twice (e.g. D-zones inside a track polygon).`;
      issues.push({ severity: 'warning', message: msg, rowId: a.rowId, assetId: a.assetId });
    }
  }

  // Track lanes from helpers: outer − infield, per surface, when no lanes polygon was drawn.
  const byAsset = new Map<string, TakeoffRow[]>();
  for (const r of rows) if (r.assetId) byAsset.set(r.assetId, [...(byAsset.get(r.assetId) ?? []), r]);
  for (const [assetId, list] of byAsset) {
    const outer = list.filter((r) => r.category === 'track_outer');
    const inner = list.filter((r) => r.category === 'track_infield');
    const hasLanes = list.some((r) => r.category === 'track_lanes' && !r.subset);
    if (outer.length === 1 && inner.length === 1 && !hasLanes) {
      const o = outer[0]!, i = inner[0]!;
      if (!pointInPolygon(i.centroid!, o.polygon!)) { issues.push({ severity: 'error', message: `${o.site}: track infield edge is not inside the outer edge; lanes not calculated.`, assetId }); continue; }
      const area = (o.areaSf ?? 0) - (i.areaSf ?? 0);
      const dz = list.filter((r) => (r.category === 'track_dzone_north' || r.category === 'track_dzone_south') && r.centroid && !pointInPolygon(r.centroid, i.polygon!));
      if (dz.length) issues.push({ severity: 'warning', message: `${o.site}: a D-zone lies outside the infield edge, so it may overlap the calculated lanes.`, assetId });
      const row: TakeoffRow = { ...o, rowId: `R${++n}`, polygonName: `Track lanes = ${o.polygonName} − ${i.polygonName}`, category: 'track_lanes', subset: false, areaSf: Math.round(area), areaSy: Math.round(area / 9), perimeterFt: null, lengthFt: null, widthFt: null, measurementStatus: o.measurementStatus === 'estimated' || i.measurementStatus === 'estimated' ? 'estimated' : 'geometry_calculated', notes: ['Calculated: outer edge minus infield edge'], polygon: null };
      rows.push(row);
      list.push(row);
    } else if ((outer.length || inner.length) && !hasLanes) {
      issues.push({ severity: 'warning', message: `${(outer[0] ?? inner[0])!.site}: draw exactly one track outer edge and one infield edge (or a lanes polygon) to get the track area.`, assetId });
    }
  }

  // Aggregate to proposed quantities.
  const assets: AssetTakeoff[] = [];
  for (const [assetId, list] of byAsset) {
    const asset = district.assets.find((a) => a.id === assetId)!;
    const campus = district.campuses.find((c) => c.id === asset.campusId);
    const counted = list.filter((r) => !r.subset && r.areaSf !== null && ADDS_TO[asset.category].includes(r.category));
    const breakdown = [...new Set(counted.map((r) => r.category))].map((category) => ({ category, areaSf: counted.filter((r) => r.category === category).reduce((s, r) => s + r.areaSf!, 0), polygons: counted.filter((r) => r.category === category).length }));
    const proposed: Quantity[] = [];
    const worst: MeasurementStatus = counted.some((r) => r.measurementStatus === 'estimated') ? 'estimated' : counted.some((r) => r.measurementStatus === 'geometry_calculated') ? 'geometry_calculated' : counted.every((r) => r.measurementStatus === 'surveyed') && counted.length ? 'surveyed' : 'imagery_measured';
    const dates = [...new Set(counted.map((r) => r.imageryDate).filter(Boolean))] as string[];
    const images = imagesByAsset.get(assetId) ?? [];
    const meas = (polygons: number) => ({ method: input.method, measurementStatus: worst, imageryDate: dates.length === 1 ? dates[0]! : null, polygonCount: polygons, source: input.sourceDocument, measuredOn: input.measuredOn, ...(images.length ? { images } : {}) });
    const status: DataStatus = 'proposed';
    const ref = (what: string) => `Takeoff ${input.measuredOn}: ${what}; ${input.sourceDocument}${dates.length ? `; imagery ${dates.join(', ')}` : '; imagery date not recorded'}. Preliminary, not construction-grade.`;
    const sf = counted.reduce((s, r) => s + r.areaSf!, 0);
    if (counted.length && sf > 0) {
      const precise = worst === 'surveyed' ? Math.round(sf) : roundTo(sf, 10);
      proposed.push({ value: precise, unit: 'SF', status, sourceRef: ref(`${counted.length} polygon(s), ${breakdown.map((b) => CATEGORY_LABELS[b.category]).join(' + ')}`), measurement: meas(counted.length) });
    }
    if (asset.category === 'court' && counted.length) {
      const unknownCount = counted.filter((r) => r.courtCount === null && (r.widthFt ?? 0) > 90);
      const ea = counted.reduce((s, r) => s + (r.courtCount ?? 1), 0);
      if (unknownCount.length) issues.push({ severity: 'warning', message: `${campus?.name}: ${unknownCount.length} court polygon(s) look larger than one court. Name them "Tennis courts x4" so the court count is right.`, assetId });
      proposed.push({ value: ea, unit: 'EA', status, sourceRef: ref(`${ea} court(s) counted from ${counted.length} polygon(s)`), measurement: meas(counted.length) });
    }
    if (!counted.length) issues.push({ severity: 'warning', message: `${campus?.name} · ${asset.name}: polygons found, but none of a type that adds to this surface (${list.map((r) => CATEGORY_LABELS[r.category]).join(', ')}).`, assetId });
    assets.push({ assetId, campusId: asset.campusId, campusName: campus?.name ?? '', assetName: asset.name, category: asset.category, rowIds: list.map((r) => r.rowId), proposed, breakdown, images, current: asset.quantities });
  }

  const campusesMissing = district.campuses.filter((c) => !campusesFound.has(c.id)).map((c) => ({ campusId: c.id, name: c.name }));
  const assetsMissing = district.assets.filter((a) => a.status !== 'retired' && !byAsset.has(a.id)).map((a) => ({ assetId: a.id, campusName: district.campuses.find((c) => c.id === a.campusId)?.name ?? '', assetName: a.name }));
  for (const a of district.assets) if (a.category === 'gym_floor' && a.status !== 'retired') issues.push({ severity: 'info', message: `${district.campuses.find((c) => c.id === a.campusId)?.name} · ${a.name}: indoor floors cannot be measured from satellite imagery; use plans or a site measurement.`, assetId: a.id });
  assets.sort((a, b) => a.campusName.localeCompare(b.campusName) || a.assetName.localeCompare(b.assetName));
  return { rows, assets, issues, campusesFound: [...campusesFound], campusesMissing, assetsMissing };
}

/**
 * Merge approved-or-not proposals into a surface's quantities: replaces earlier PROPOSED
 * quantities in the same unit, keeps every approved one (an admin decides whether to replace it).
 */
export function applyProposal(asset: Asset, proposed: Quantity[]): Asset {
  const units = new Set(proposed.map((q) => q.unit));
  return { ...asset, quantities: [...asset.quantities.filter((q) => !(q.status === 'proposed' && units.has(q.unit))), ...proposed] };
}

/** Approve every proposed quantity on a surface: an approved quantity in the same unit is replaced. */
export function approveProposed(asset: Asset): Asset {
  const prop = asset.quantities.filter((q) => q.status === 'proposed');
  const units = new Set(prop.map((q) => q.unit));
  return { ...asset, quantities: [...asset.quantities.filter((q) => q.status !== 'proposed' && !units.has(q.unit)), ...prop.map((q) => ({ ...q, status: 'approved' as const }))] };
}

export function rejectProposed(asset: Asset): Asset {
  return { ...asset, quantities: asset.quantities.filter((q) => q.status !== 'proposed') };
}

// ------------------------------------------------------------------ CSV (takeoff skill quantity schema)

const CSV_COLS = ['project_id', 'site', 'facility_id', 'sport', 'scope_existing_or_proposed', 'work_type', 'surface_category', 'polygon_id', 'polygon_name', 'subset', 'source_document', 'source_date', 'imagery_date', 'measurement_method', 'measurement_status', 'area_sf', 'area_sy', 'perimeter_ft', 'length_ft', 'width_ft', 'court_count', 'confidence', 'uncertainty_notes', 'exclusions', 'alternate_id', 'planner_surface'];
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function takeoffCsv(projectId: string, res: TakeoffResult, district: { assets: Asset[] }): string {
  const sport = (c: TakeoffCategory) => (c.startsWith('track') || c === 'runway' || c === 'landing_pit' ? 'track & field' : c.includes('baseball') ? 'baseball' : c.includes('softball') ? 'softball' : c.includes('court') ? c.replace('_court', '') : c.includes('turf') || c.includes('grass') ? 'field' : '');
  const lines = [CSV_COLS.join(',')];
  for (const r of res.rows) {
    const a = district.assets.find((x) => x.id === r.assetId);
    lines.push([projectId, r.site, r.facility, sport(r.category), r.scope, r.workType, r.category, r.rowId, r.polygonName, r.subset ? 'yes' : 'no', r.sourceDocument, '', r.imageryDate ?? '', r.measurementMethod, r.measurementStatus, r.areaSf, r.areaSy, r.perimeterFt, r.lengthFt, r.widthFt, r.courtCount, r.confidence, ['Preliminary, imagery-derived; not construction-grade', ...r.notes].join('; '), HELPERS.includes(r.category) ? 'helper outline, not a surface' : r.subset ? 'subset, not added to totals' : '', '', a?.name ?? ''].map(csvCell).join(','));
  }
  return lines.join('\n') + '\n';
}
