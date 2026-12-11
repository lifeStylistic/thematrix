/**
 * Georeferenced imagery for automatic takeoffs (docs/auto-takeoff.md).
 *
 * Every image is north-up and aligned to Web Mercator, so pixel <-> lon/lat is exact math
 * (no hovering and reading a status bar, as the Google Earth method needs). Sources:
 *   - fixture: a synthetic campus with a standard 400 m track, for tests and demos only
 *   - upload:  a district- or county-supplied image with its corner coordinates
 *   - nearmap / vexcel: licensed provider APIs. Their standard terms forbid automated
 *     measurement, so they stay switched off until a licence that allows it is signed.
 * Pure apart from the source's own fetch.
 */
import { zlibSync } from 'fflate';
import type { LonLat, Polygon } from '../geo';

export interface BBox { west: number; south: number; east: number; north: number }

export interface GeoImage {
  width: number;
  height: number;
  /** Lon/lat of the image's outer edges; the pixel grid is linear in Web Mercator. */
  bbox: BBox;
  /** Ground size of one pixel at the image centre, metres. */
  gsdM: number;
  capturedOn: string | null;
  source: string;
  attribution: string;
  mime: 'image/png' | 'image/jpeg';
  bytes: Uint8Array;
}

const R = 6378137;
const DEG = Math.PI / 180;
export const mercX = (lon: number) => R * lon * DEG;
export const mercY = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2));
const lonOf = (x: number) => x / R / DEG;
const latOf = (y: number) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) / DEG;

/** Pixel (x right, y down; 0,0 = top-left corner of the top-left pixel) for a lon/lat. */
export function lonLatToPixel(img: Pick<GeoImage, 'width' | 'height' | 'bbox'>, [lon, lat]: LonLat): [number, number] {
  const { west, east, north, south } = img.bbox;
  const x = ((mercX(lon) - mercX(west)) / (mercX(east) - mercX(west))) * img.width;
  const y = ((mercY(north) - mercY(lat)) / (mercY(north) - mercY(south))) * img.height;
  return [x, y];
}

export function pixelToLonLat(img: Pick<GeoImage, 'width' | 'height' | 'bbox'>, [x, y]: [number, number]): LonLat {
  const { west, east, north, south } = img.bbox;
  const mx = mercX(west) + (x / img.width) * (mercX(east) - mercX(west));
  const my = mercY(north) - (y / img.height) * (mercY(north) - mercY(south));
  return [lonOf(mx), latOf(my)];
}

/** Ground metres per Web Mercator metre at a latitude. */
export const mercScale = (lat: number) => Math.cos(lat * DEG);

/** Ground size of a pixel at the bbox centre, metres. */
export function gsdOf(bbox: BBox, width: number): number {
  const lat = (bbox.north + bbox.south) / 2;
  return ((mercX(bbox.east) - mercX(bbox.west)) / width) * mercScale(lat);
}

/** A bbox around some outlines (or one point), widened by a margin in metres on each side. */
export function bboxAround(shapes: { polygons: Polygon[]; point: LonLat }, marginM: number): BBox {
  const pts = shapes.polygons.length ? shapes.polygons.flatMap((p) => p.outer) : [shapes.point];
  const lat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const pad = marginM / mercScale(lat);
  const xs = pts.map((p) => mercX(p[0])), ys = pts.map((p) => mercY(p[1]));
  return {
    west: lonOf(Math.min(...xs) - pad), east: lonOf(Math.max(...xs) + pad),
    south: latOf(Math.min(...ys) - pad), north: latOf(Math.max(...ys) + pad),
  };
}

/** Ground area of a bbox, km². */
export function bboxAreaKm2(b: BBox): number {
  const lat = (b.north + b.south) / 2;
  const s = mercScale(lat);
  return ((mercX(b.east) - mercX(b.west)) * s * (mercY(b.north) - mercY(b.south)) * s) / 1e6;
}

export const covers = (outer: BBox, inner: BBox) =>
  outer.west <= inner.west && outer.east >= inner.east && outer.south <= inner.south && outer.north >= inner.north;

// ------------------------------------------------------------------ sources

/** The source can't supply imagery yet (not licensed, not configured, no coverage). Not a failure. */
export class ImageryNotAvailable extends Error {}

export interface ImagerySource {
  id: string;
  /** Rough provider charge for this bbox, USD, before it is fetched (checked against the job's cap). */
  estimateCostUsd(bbox: BBox): number;
  fetch(bbox: BBox): Promise<GeoImage>;
}

export interface ImagerySourceInfo { id: 'fixture' | 'upload' | 'nearmap' | 'vexcel'; label: string; detail: string; testOnly?: boolean }
export const IMAGERY_SOURCES: ImagerySourceInfo[] = [
  { id: 'upload', label: 'Uploaded imagery', detail: 'A district or county orthophoto (PNG or JPEG, north-up) with its corner coordinates, uploaded on this page.' },
  { id: 'nearmap', label: 'Nearmap', detail: 'Licensed provider API. Switched off until a licence that allows automated measurement is signed.' },
  { id: 'vexcel', label: 'Vexcel', detail: 'Licensed provider API. Switched off until a licence that allows automated measurement is signed.' },
  { id: 'fixture', label: 'Test image (synthetic)', detail: 'A made-up campus with a standard 400 m track. For testing the pipeline only; never real quantities.', testOnly: true },
];

/** A provider whose API we may not use for this yet. */
export function unlicensedSource(id: string, name: string): ImagerySource {
  return {
    id,
    estimateCostUsd: () => 0,
    fetch: async () => { throw new ImageryNotAvailable(`${name} imagery is switched off until a licence that allows automated measurement is signed.`); },
  };
}

// ---------------- uploaded imagery: an index of images with their corners

export interface UploadedImage { path: string; bbox: BBox; capturedOn: string | null; attribution: string; mime: 'image/png' | 'image/jpeg'; width: number; height: number }

export function uploadSource(index: UploadedImage[], read: (path: string) => Promise<Uint8Array>): ImagerySource {
  return {
    id: 'upload',
    estimateCostUsd: () => 0,
    async fetch(bbox) {
      // The newest image that covers the whole campus.
      const hit = index.filter((u) => covers(u.bbox, bbox)).sort((a, b) => (b.capturedOn ?? '').localeCompare(a.capturedOn ?? ''))[0];
      if (!hit) throw new ImageryNotAvailable('No uploaded image covers this campus. Upload one with its corner coordinates.');
      return { width: hit.width, height: hit.height, bbox: hit.bbox, gsdM: gsdOf(hit.bbox, hit.width), capturedOn: hit.capturedOn, source: 'upload', attribution: hit.attribution, mime: hit.mime, bytes: await read(hit.path) };
    },
  };
}

// ---------------- synthetic fixture: a standard 400 m track at the campus centre

export const FIXTURE_TRACK = { innerRadiusM: 36.5, straightM: 84.39, lanes: 8, laneM: 1.22 } as const;
const FIXTURE_GSD = 0.15;

export function fixtureSource(): ImagerySource {
  return { id: 'fixture', estimateCostUsd: () => 0, fetch: async (bbox) => fixtureImage(bbox) };
}

/** Distance (m) from a point to the track's centre line rectangle-with-round-ends (signed: < 0 inside the infield). */
function ovalDistance(x: number, y: number, r: number, half: number): number {
  const dx = Math.max(Math.abs(x) - half, 0);
  return Math.hypot(dx, y) - r;
}

export function fixtureImage(bbox: BBox): GeoImage {
  const lat = (bbox.north + bbox.south) / 2;
  const s = mercScale(lat);
  const wM = (mercX(bbox.east) - mercX(bbox.west)) * s, hM = (mercY(bbox.north) - mercY(bbox.south)) * s;
  const width = Math.max(64, Math.min(2048, Math.round(wM / FIXTURE_GSD)));
  const height = Math.max(64, Math.min(2048, Math.round(hM / FIXTURE_GSD)));
  const gx = wM / width, gy = hM / height;
  const { innerRadiusM: r0, straightM, lanes, laneM } = FIXTURE_TRACK;
  const r1 = r0 + lanes * laneM, half = straightM / 2;
  const rgb = new Uint8Array(width * height * 3);
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const x = (px + 0.5) * gx - wM / 2, y = hM / 2 - (py + 0.5) * gy;
      const d = ovalDistance(x, y, 0, half); // distance from the straight centre segment
      let c: [number, number, number] = [150, 150, 140]; // pavement / bare ground
      if (d < r0) c = [60, 130, 60]; // turf infield
      else if (d < r1) c = [178, 34, 34]; // lanes
      const i = (py * width + px) * 3;
      rgb[i] = c[0]; rgb[i + 1] = c[1]; rgb[i + 2] = c[2];
    }
  }
  return { width, height, bbox, gsdM: (gx + gy) / 2, capturedOn: null, source: 'fixture', attribution: 'Synthetic test image (not real imagery)', mime: 'image/png', bytes: encodePng(width, height, rgb) };
}

/** Area (m²) of the fixture's lanes: the reference answer for tests. */
export function fixtureLaneAreaM2(): number {
  const { innerRadiusM: r0, straightM, lanes, laneM } = FIXTURE_TRACK;
  const r1 = r0 + lanes * laneM;
  return Math.PI * (r1 * r1 - r0 * r0) + 2 * straightM * (r1 - r0);
}

// ---------------- minimal PNG encoder (RGB, 8-bit)

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
export function encodePng(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const raw = new Uint8Array(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width); v.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
