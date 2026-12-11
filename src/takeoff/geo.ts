/**
 * Polygon measurement on the WGS84 ellipsoid for site-sized shapes (a few hundred metres).
 * Each shape is projected onto a local plane at its own centroid using the ellipsoid's
 * meridional (M) and prime-vertical (N) radii of curvature, then measured with the shoelace
 * formula. For athletic facilities the projection error is far below imagery accuracy.
 * Pure: no I/O.
 */

export type LonLat = [number, number];
/** A polygon: the first ring is the outer boundary, the rest are holes. */
export type Ring = LonLat[];
export interface Polygon { outer: Ring; holes: Ring[] }

const A = 6378137; // WGS84 semi-major axis (m)
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const M_TO_FT = 1 / 0.3048;
const RAD = Math.PI / 180;

export function closeRing(r: Ring): Ring {
  if (r.length < 2) return r;
  const [a, b] = [r[0]!, r[r.length - 1]!];
  return a[0] === b[0] && a[1] === b[1] ? r : [...r, a];
}

export function centroidOf(points: LonLat[]): LonLat {
  const pts = points.length > 1 && points[0]![0] === points.at(-1)![0] && points[0]![1] === points.at(-1)![1] ? points.slice(0, -1) : points;
  const n = pts.length || 1;
  return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n];
}

/** Local plane in metres around an origin. */
export function projector(origin: LonLat): (p: LonLat) => [number, number] {
  const lat0 = origin[1] * RAD;
  const s = Math.sin(lat0);
  const w = Math.sqrt(1 - E2 * s * s);
  const N = A / w;
  const M = (A * (1 - E2)) / (w * w * w);
  return (p) => [(p[0] - origin[0]) * RAD * N * Math.cos(lat0), (p[1] - origin[1]) * RAD * M];
}

function planarRingArea(pts: [number, number][]): number {
  let s = 0;
  for (let i = 0; i < pts.length - 1; i++) s += pts[i]![0] * pts[i + 1]![1] - pts[i + 1]![0] * pts[i]![1];
  return Math.abs(s) / 2;
}

function planarLength(pts: [number, number][]): number {
  let s = 0;
  for (let i = 0; i < pts.length - 1; i++) s += Math.hypot(pts[i + 1]![0] - pts[i]![0], pts[i + 1]![1] - pts[i]![1]);
  return s;
}

/** Area in square feet (outer minus holes). */
export function polygonAreaSf(p: Polygon): number {
  const proj = projector(centroidOf(p.outer));
  const ring = (r: Ring) => planarRingArea(closeRing(r).map(proj));
  const m2 = ring(p.outer) - p.holes.reduce((s, h) => s + ring(h), 0);
  return Math.max(0, m2) * M_TO_FT * M_TO_FT;
}

/** Outer-boundary perimeter in feet. */
export function polygonPerimeterFt(p: Polygon): number {
  const proj = projector(centroidOf(p.outer));
  return planarLength(closeRing(p.outer).map(proj)) * M_TO_FT;
}

export function pathLengthFt(path: LonLat[]): number {
  if (path.length < 2) return 0;
  const proj = projector(centroidOf(path));
  return planarLength(path.map(proj)) * M_TO_FT;
}

/** Length and width of the minimum-area bounding rectangle, in feet (long side first). */
export function boundingDimsFt(p: Polygon): { lengthFt: number; widthFt: number } {
  const proj = projector(centroidOf(p.outer));
  const pts = closeRing(p.outer).map(proj);
  let best = { area: Infinity, l: 0, w: 0 };
  for (let i = 0; i < pts.length - 1; i++) {
    const ang = Math.atan2(pts[i + 1]![1] - pts[i]![1], pts[i + 1]![0] - pts[i]![0]);
    const c = Math.cos(-ang), s = Math.sin(-ang);
    let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of pts) {
      const rx = x * c - y * s, ry = x * s + y * c;
      minX = Math.min(minX, rx); maxX = Math.max(maxX, rx); minY = Math.min(minY, ry); maxY = Math.max(maxY, ry);
    }
    const a = (maxX - minX) * (maxY - minY);
    if (a < best.area) best = { area: a, l: Math.max(maxX - minX, maxY - minY), w: Math.min(maxX - minX, maxY - minY) };
  }
  return { lengthFt: best.l * M_TO_FT, widthFt: best.w * M_TO_FT };
}

/** Ray-casting point-in-ring test in lon/lat (fine at site scale). */
export function pointInRing(pt: LonLat, ring: Ring): boolean {
  let inside = false;
  const r = closeRing(ring);
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i]!, [xj, yj] = r[j]!;
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(pt: LonLat, p: Polygon): boolean {
  return pointInRing(pt, p.outer) && !p.holes.some((h) => pointInRing(pt, h));
}

/** Distance between two points in feet (local plane). */
export function distanceFt(a: LonLat, b: LonLat): number {
  const proj = projector(a);
  const [x, y] = proj(b);
  return Math.hypot(x, y) * M_TO_FT;
}
