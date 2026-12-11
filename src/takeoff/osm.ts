/**
 * OpenStreetMap first pass for a whole district: finds each campus (amenity=school) by name
 * and the tracks and pitches inside it, so the Google Earth kit opens with draft outlines
 * already placed. OSM outlines are traced by volunteer mappers: they are ESTIMATES, must be
 * checked against imagery, and are © OpenStreetMap contributors (ODbL).
 * The network call is made by the caller (browser or CLI); this module is pure.
 */
import type { Campus } from '../engine/types';
import { centroidOf, distanceFt, pointInPolygon, type LonLat, type Polygon } from './geo';
import { matchName, type TakeoffCategory } from './takeoff';

export const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors (ODbL)';

export type SearchArea = { kind: 'bbox'; south: number; west: number; north: number; east: number } | { kind: 'places'; names: string[]; state?: string };

/** Parse "36.75,-119.80,36.95,-119.55" as a bbox, otherwise ";"-separated place names. */
export function parseSearchArea(text: string, state?: string): SearchArea | null {
  const t = text.trim();
  const nums = t.split(/[\s,]+/).map(Number);
  if (nums.length === 4 && nums.every(Number.isFinite)) {
    const [south, west, north, east] = nums as [number, number, number, number];
    if (south < north && west < east) return { kind: 'bbox', south, west, north, east };
    return null;
  }
  const names = t.split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
  return names.length ? { kind: 'places', names, state } : null;
}

const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

export function overpassQuery(area: SearchArea): string {
  const head = '[out:json][timeout:120];';
  if (area.kind === 'bbox') {
    const bb = `(${area.south},${area.west},${area.north},${area.east})`;
    return `${head}(nwr["amenity"="school"]${bb};way["leisure"~"^(track|pitch)$"]${bb};relation["leisure"~"^(track|pitch)$"]${bb};);out geom;`;
  }
  // With a state, look the towns up inside it (there is a Clovis in California and in New Mexico).
  const within = area.state ? '(area.st)' : '';
  const st = area.state ? `area["name"="${q(area.state)}"]["admin_level"="4"]->.st;` : '';
  const rels = area.names.map((n) => `rel["name"="${q(n)}"]["boundary"="administrative"]${within};`).join('');
  return `${head}${st}(${rels})->.r;.r map_to_area->.a;(nwr["amenity"="school"](area.a);way["leisure"~"^(track|pitch)$"](area.a);relation["leisure"~"^(track|pitch)$"](area.a););out geom;`;
}

interface OverpassEl {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number; lon?: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  members?: { type: string; role: string; geometry?: { lat: number; lon: number }[] }[];
}

export interface OsmFeature { osmId: string; tags: Record<string, string>; polygons: Polygon[]; point: LonLat }
export interface OsmSurface extends OsmFeature { category: TakeoffCategory; label: string; note: string | null }
export interface OsmSchool extends OsmFeature { name: string }

const ll = (g: { lat: number; lon: number }[]) => g.map((p) => [p.lon, p.lat] as LonLat);
const closed = (r: LonLat[]) => r.length >= 4 && r[0]![0] === r.at(-1)![0] && r[0]![1] === r.at(-1)![1];

/** Join open way segments of a multipolygon into closed rings. */
function joinRings(segs: LonLat[][]): LonLat[][] {
  const rings: LonLat[][] = [];
  const open = segs.filter((s) => s.length > 1).map((s) => [...s]);
  while (open.length) {
    let cur = open.shift()!;
    let grew = true;
    while (!closed(cur) && grew) {
      grew = false;
      for (let i = 0; i < open.length; i++) {
        const s = open[i]!;
        const end = cur.at(-1)!;
        const eq = (a: LonLat, b: LonLat) => a[0] === b[0] && a[1] === b[1];
        if (eq(end, s[0]!)) cur = [...cur, ...s.slice(1)];
        else if (eq(end, s.at(-1)!)) cur = [...cur, ...[...s].reverse().slice(1)];
        else continue;
        open.splice(i, 1); grew = true; break;
      }
    }
    if (closed(cur)) rings.push(cur);
  }
  return rings;
}

function toFeature(el: OverpassEl): OsmFeature | null {
  const tags = el.tags ?? {};
  const osmId = `${el.type}/${el.id}`;
  if (el.type === 'node' && el.lat !== undefined && el.lon !== undefined) return { osmId, tags, polygons: [], point: [el.lon, el.lat] };
  if (el.type === 'way' && el.geometry) {
    const r = ll(el.geometry);
    if (!closed(r)) return null; // open track lines carry no area
    return { osmId, tags, polygons: [{ outer: r, holes: [] }], point: centroidOf(r) };
  }
  if (el.type === 'relation' && el.members) {
    const outers = joinRings(el.members.filter((m) => m.role === 'outer' && m.geometry).map((m) => ll(m.geometry!)));
    const inners = joinRings(el.members.filter((m) => m.role === 'inner' && m.geometry).map((m) => ll(m.geometry!)));
    if (!outers.length) return null;
    const polygons = outers.map((o) => ({ outer: o, holes: inners.filter((h) => pointInPolygon(h[0]!, { outer: o, holes: [] })) }));
    return { osmId, tags, polygons, point: centroidOf(outers[0]!) };
  }
  return null;
}

/** OSM tags → takeoff category. Natural grass is kept (helps orientation) but never adds to a surface. */
export function categorize(tags: Record<string, string>): { category: TakeoffCategory; label: string; note: string | null } | null {
  const sport = (tags.sport ?? '').toLowerCase();
  const surface = (tags.surface ?? '').toLowerCase();
  const synthetic = /artificial|synthetic|turf/.test(surface);
  if (tags.leisure === 'track') {
    if (/running|athletics/.test(sport) || !sport) return { category: 'track_lanes', label: 'Track lanes', note: surface ? `surface=${surface}` : null };
    return null;
  }
  if (tags.leisure !== 'pitch') return null;
  if (sport.includes('pickleball')) return { category: 'pickleball_court', label: 'Pickleball court', note: null };
  if (sport.includes('tennis')) return { category: 'tennis_court', label: 'Tennis court', note: null };
  if (sport.includes('basketball')) return { category: 'basketball_court', label: 'Basketball court', note: null };
  if (sport.includes('athletics')) return { category: 'track_other', label: 'Track & field area', note: 'leisure=pitch sport=athletics; check whether it includes the infield' };
  if (/baseball/.test(sport)) return { category: synthetic ? 'baseball_infield' : 'baseball_outfield', label: synthetic ? 'Baseball (synthetic)' : 'Baseball field', note: 'Diamond outline from OSM; split infield / outfield in Google Earth' };
  if (/softball/.test(sport)) return { category: synthetic ? 'softball_infield' : 'softball_outfield', label: synthetic ? 'Softball (synthetic)' : 'Softball field', note: 'Diamond outline from OSM; split infield / outfield in Google Earth' };
  if (/soccer|american_football|football|lacrosse|rugby|field_hockey|multi/.test(sport) || !sport) {
    if (synthetic) return { category: 'synthetic_turf', label: 'Turf field', note: null };
    if (surface === 'grass') return { category: 'natural_grass', label: 'Grass field', note: null };
    return { category: 'other', label: `Field (${sport || 'sport unknown'}, surface ${surface || 'unknown'})`, note: 'OSM does not say whether this is turf or grass; check the imagery' };
  }
  return null;
}

export interface OsmCampusMatch {
  campusId: string;
  campusName: string;
  school: OsmSchool | null;
  surfaces: OsmSurface[];
}
export interface OsmDistrictResult { campuses: OsmCampusMatch[]; unmatchedSchools: string[]; featureCount: number }

/** Assign OSM schools to campuses by name, and surfaces to the school that contains them. */
export function matchOsm(campuses: Campus[], json: { elements?: OverpassEl[] }): OsmDistrictResult {
  const feats = (json.elements ?? []).map((e) => ({ e, f: toFeature(e) })).filter((x): x is { e: OverpassEl; f: OsmFeature } => x.f !== null);
  const schools: OsmSchool[] = feats.filter((x) => x.f.tags.amenity === 'school' && x.f.tags.name).map((x) => ({ ...x.f, name: x.f.tags.name! }));
  const surfaces: OsmSurface[] = feats.filter((x) => x.f.tags.leisure && x.f.polygons.length).flatMap((x) => { const c = categorize(x.f.tags); return c ? [{ ...x.f, ...c }] : []; });
  const used = new Set<string>();
  const out: OsmCampusMatch[] = campuses.map((c) => {
    const s = matchName(c.name, schools, (x) => x.name);
    if (s) used.add(s.osmId);
    return { campusId: c.id, campusName: c.name, school: s, surfaces: [] };
  });
  for (const sf of surfaces) {
    // inside a matched school's grounds, or within 1,000 ft of a school mapped only as a point
    const home = out.find((m) => m.school && (m.school.polygons.length ? m.school.polygons.some((p) => pointInPolygon(sf.point, p)) : distanceFt(m.school.point, sf.point) < 1000));
    if (home) home.surfaces.push(sf);
  }
  return { campuses: out, unmatchedSchools: schools.filter((s) => !used.has(s.osmId)).map((s) => s.name).sort(), featureCount: feats.length };
}
