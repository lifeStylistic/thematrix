/**
 * Minimal KML/KMZ reader and writer for takeoff geometry. Runs in the browser and in Node
 * (no DOM), so the admin page and the `dfp` CLI read files the same way.
 * Reads Folders, Placemarks (name, description, ExtendedData), Polygons with holes,
 * MultiGeometry, LineStrings and Points. Everything else is ignored.
 */
import { unzipSync, strFromU8 } from 'fflate';
import type { LonLat, Polygon } from './geo';

// ------------------------------------------------------------------ tiny XML parser

export interface XmlEl { tag: string; attrs: Record<string, string>; children: XmlEl[]; text: string }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e] ?? m;
  });
}
const local = (tag: string) => tag.replace(/^.*:/, '');

export function parseXml(src: string): XmlEl {
  const root: XmlEl = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlEl[] = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) {
      const name = local(m[2]);
      // pop to the matching element (tolerates sloppy nesting)
      for (let i = stack.length - 1; i > 0; i--) if (stack[i]!.tag === name) { stack.length = i; break; }
    } else if (m[3]) {
      const attrs: Record<string, string> = {};
      for (const a of (m[4] ?? '').matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs[local(a[1]!)] = decode(a[3] ?? a[4] ?? '');
      const el: XmlEl = { tag: local(m[3]), attrs, children: [], text: '' };
      top.children.push(el);
      if (!m[5]) stack.push(el);
    } else if (m[6] !== undefined) top.text += decode(m[6]);
  }
  return root;
}

const kids = (e: XmlEl, tag: string) => e.children.filter((c) => c.tag === tag);
const kid = (e: XmlEl, tag: string) => e.children.find((c) => c.tag === tag);
const textOf = (e: XmlEl | undefined): string => (e ? (e.text + e.children.map(textOf).join('')).trim() : '');
function descendants(e: XmlEl, tag: string, out: XmlEl[] = []): XmlEl[] {
  for (const c of e.children) {
    if (c.tag === tag) out.push(c);
    else descendants(c, tag, out);
  }
  return out;
}

// ------------------------------------------------------------------ KML model

/** An <img> in a description (Google Earth shows these in the balloon). */
export interface KmlImageRef { src: string; alt: string }

export interface KmlPlacemark {
  name: string;
  description: string;
  images?: KmlImageRef[];
  data: Record<string, string>;
  polygons: Polygon[];
  paths: LonLat[][];
  points: LonLat[];
}
export interface KmlFolder {
  name: string;
  description: string;
  images?: KmlImageRef[];
  data: Record<string, string>;
  folders: KmlFolder[];
  placemarks: KmlPlacemark[];
}

function coords(s: string): LonLat[] {
  return s.trim().split(/\s+/).filter(Boolean).map((t) => t.split(',').map(Number)).filter((c) => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])).map((c) => [c[0]!, c[1]!] as LonLat);
}
function extendedData(e: XmlEl): Record<string, string> {
  const ed = kid(e, 'ExtendedData');
  const out: Record<string, string> = {};
  if (!ed) return out;
  for (const d of descendants(ed, 'Data')) if (d.attrs.name) out[d.attrs.name] = textOf(kid(d, 'value'));
  for (const d of descendants(ed, 'SimpleData')) if (d.attrs.name) out[d.attrs.name] = textOf(d);
  return out;
}
function stripHtml(s: string): string {
  return s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim();
}

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'))?.slice(2).find((v) => v !== undefined) ?? '';
/** <img src alt> tags in a (decoded) description. */
export function imageRefs(html: string): KmlImageRef[] {
  return [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => ({ src: attr(m[0], 'src'), alt: attr(m[0], 'alt') || attr(m[0], 'title') })).filter((r) => r.src);
}

function readPlacemark(e: XmlEl): KmlPlacemark {
  const raw = textOf(kid(e, 'description'));
  const pm: KmlPlacemark = { name: textOf(kid(e, 'name')), description: stripHtml(raw), images: imageRefs(raw), data: extendedData(e), polygons: [], paths: [], points: [] };
  for (const p of descendants(e, 'Polygon')) {
    const outer = descendants(kid(p, 'outerBoundaryIs') ?? p, 'coordinates')[0];
    if (!outer) continue;
    const holes = kids(p, 'innerBoundaryIs').flatMap((ib) => descendants(ib, 'coordinates')).map((c) => coords(textOf(c)));
    pm.polygons.push({ outer: coords(textOf(outer)), holes });
  }
  for (const l of descendants(e, 'LineString')) pm.paths.push(coords(textOf(kid(l, 'coordinates'))));
  for (const pt of descendants(e, 'Point')) {
    const c = coords(textOf(kid(pt, 'coordinates')));
    if (c[0]) pm.points.push(c[0]);
  }
  return pm;
}

function readContainer(e: XmlEl): KmlFolder {
  const raw = textOf(kid(e, 'description'));
  const f: KmlFolder = { name: textOf(kid(e, 'name')), description: stripHtml(raw), images: imageRefs(raw), data: extendedData(e), folders: [], placemarks: [] };
  for (const c of e.children) {
    if (c.tag === 'Folder' || c.tag === 'Document') f.folders.push(readContainer(c));
    else if (c.tag === 'Placemark') f.placemarks.push(readPlacemark(c));
  }
  return f;
}

/** Parse KML text into a folder tree. The root is the outermost Document (or kml element). */
export function parseKml(text: string): KmlFolder {
  const root = parseXml(text);
  const kml = root.children.find((c) => c.tag === 'kml') ?? root;
  const top = readContainer(kml);
  // unwrap a lone Document
  return top.placemarks.length === 0 && top.folders.length === 1 ? top.folders[0]! : top;
}

/** Pictures inside a KMZ, keyed by their path relative to the KML (e.g. files/track-3d.jpg). */
export type KmzFiles = Record<string, { bytes: Uint8Array; type: string }>;

const IMAGE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const imageTypeOf = (name: string) => IMAGE_TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? null;

/** Read a .kml (text) or .kmz (zip) file, with any pictures packed in the KMZ. */
export function readKmlBundle(fileName: string, bytes: Uint8Array): { root: KmlFolder; files: KmzFiles } {
  if (/\.kmz$/i.test(fileName) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    const zip = unzipSync(bytes);
    const name = Object.keys(zip).find((n) => /(^|\/)doc\.kml$/i.test(n)) ?? Object.keys(zip).find((n) => /\.kml$/i.test(n));
    if (!name) throw new Error(`${fileName}: no .kml inside the KMZ.`);
    const base = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '';
    const files: KmzFiles = {};
    for (const [n, b] of Object.entries(zip)) {
      const type = imageTypeOf(n);
      if (type && b.length) files[n.startsWith(base) ? n.slice(base.length) : n] = { bytes: b, type };
    }
    return { root: parseKml(strFromU8(zip[name]!)), files };
  }
  return { root: parseKml(strFromU8(bytes)), files: {} };
}

/** Read a .kml (text) or .kmz (zip) file. */
export function readKmlFile(fileName: string, bytes: Uint8Array): KmlFolder {
  return readKmlBundle(fileName, bytes).root;
}

// ------------------------------------------------------------------ writer

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const fmtC = (c: LonLat) => `${c[0].toFixed(7)},${c[1].toFixed(7)},0`;
const ringXml = (r: LonLat[]) => `<LinearRing><coordinates>${r.map(fmtC).join(' ')}</coordinates></LinearRing>`;

export function dataXml(d: Record<string, string>): string {
  const e = Object.entries(d);
  return e.length ? `<ExtendedData>${e.map(([k, v]) => `<Data name="${esc(k)}"><value>${esc(v)}</value></Data>`).join('')}</ExtendedData>` : '';
}

export function placemarkXml(pm: KmlPlacemark & { styleUrl?: string; lookAt?: { lon: number; lat: number; range: number } }): string {
  const geoms = [
    ...pm.polygons.map((p) => `<Polygon><outerBoundaryIs>${ringXml(p.outer)}</outerBoundaryIs>${p.holes.map((h) => `<innerBoundaryIs>${ringXml(h)}</innerBoundaryIs>`).join('')}</Polygon>`),
    ...pm.paths.map((p) => `<LineString><tessellate>1</tessellate><coordinates>${p.map(fmtC).join(' ')}</coordinates></LineString>`),
    ...pm.points.map((p) => `<Point><coordinates>${fmtC(p)}</coordinates></Point>`),
  ];
  const geom = geoms.length > 1 ? `<MultiGeometry>${geoms.join('')}</MultiGeometry>` : geoms.join('');
  const look = pm.lookAt ? `<LookAt><longitude>${pm.lookAt.lon}</longitude><latitude>${pm.lookAt.lat}</latitude><altitude>0</altitude><heading>0</heading><tilt>0</tilt><range>${pm.lookAt.range}</range></LookAt>` : '';
  return `<Placemark><name>${esc(pm.name)}</name>${pm.description ? `<description>${esc(pm.description)}</description>` : ''}${look}${pm.styleUrl ? `<styleUrl>${pm.styleUrl}</styleUrl>` : ''}${dataXml(pm.data)}${geom}</Placemark>`;
}
