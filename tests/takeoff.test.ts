import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import type { Asset, Campus } from '../src/engine/types';
import { assetQuantity } from '../src/engine/pricing';
import { polygonAreaSf, projector, type LonLat, type Ring } from '../src/takeoff/geo';
import { parseKml, readKmlBundle, readKmlFile } from '../src/takeoff/kml';
import { buildKitKml } from '../src/takeoff/kit';
import { categorize, matchOsm, overpassQuery, parseSearchArea } from '../src/takeoff/osm';
import { applyProposal, approveProposed, classifyName, imageViewOf, matchName, rejectProposed, runTakeoff, takeoffCsv } from '../src/takeoff/takeoff';
import { quantitySchema } from '../src/schema';

const ORIGIN: LonLat = [-119.7, 36.83]; // Clovis, CA latitude
const SF_PER_M2 = 1 / (0.3048 * 0.3048);
/** Rectangle of w × h metres centred dx, dy metres from ORIGIN (inverse of the local projection). */
function rect(w: number, h: number, dx = 0, dy = 0): Ring {
  const p = projector(ORIGIN);
  const [ex] = p([ORIGIN[0] + 1e-3, ORIGIN[1]]);
  const [, ny] = p([ORIGIN[0], ORIGIN[1] + 1e-3]);
  const at = (x: number, y: number): LonLat => [ORIGIN[0] + (x / ex) * 1e-3, ORIGIN[1] + (y / ny) * 1e-3];
  return [at(dx - w / 2, dy - h / 2), at(dx + w / 2, dy - h / 2), at(dx + w / 2, dy + h / 2), at(dx - w / 2, dy + h / 2), at(dx - w / 2, dy - h / 2)];
}
const coords = (r: Ring) => r.map((c) => `${c[0]},${c[1]},0`).join(' ');
const poly = (name: string, r: Ring, desc = '', holes: Ring[] = []) =>
  `<Placemark><name>${name}</name>${desc ? `<description>${desc}</description>` : ''}<Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(r)}</coordinates></LinearRing></outerBoundaryIs>${holes.map((h) => `<innerBoundaryIs><LinearRing><coordinates>${coords(h)}</coordinates></LinearRing></innerBoundaryIs>`).join('')}</Polygon></Placemark>`;

const campuses: Campus[] = [
  { id: 'c-high', name: 'Clovis High School' },
  { id: 'c-west', name: 'Clovis West High School' },
  { id: 'c-alta', name: 'Alta Sierra Intermediate' },
];
const asset = (id: string, campusId: string, name: string, category: Asset['category']): Asset => ({ id, campusId, name, category, quantities: [], existing: { manufacturer: null, productName: null, mappedProductId: null, mappingApproved: false }, components: [], status: 'active' });
const assets: Asset[] = [
  asset('a-track', 'c-high', 'Running Track', 'track'),
  asset('a-turf', 'c-high', 'Synthetic Turf Field', 'turf'),
  asset('a-tennis', 'c-high', 'Tennis Courts', 'court'),
  asset('a-west-track', 'c-west', 'Running Track', 'track'),
  asset('a-gym', 'c-alta', 'Gym Floor', 'gym_floor'),
];
const district = { campuses, assets };

describe('geometry', () => {
  it('measures a 100 m × 50 m rectangle to within 0.05%', () => {
    const sf = polygonAreaSf({ outer: rect(100, 50), holes: [] });
    expect(Math.abs(sf - 5000 * SF_PER_M2) / (5000 * SF_PER_M2)).toBeLessThan(0.0005);
  });
  it('subtracts holes', () => {
    const sf = polygonAreaSf({ outer: rect(100, 50), holes: [rect(80, 30)] });
    expect(sf).toBeCloseTo((5000 - 2400) * SF_PER_M2, -1);
  });
});

describe('names', () => {
  it('classifies placemark names', () => {
    expect(classifyName('Track outer edge')?.category).toBe('track_outer');
    expect(classifyName('Track infield edge')?.category).toBe('track_infield');
    expect(classifyName('D-zone south')?.category).toBe('track_dzone_south');
    expect(classifyName('Turf field')?.category).toBe('synthetic_turf');
    expect(classifyName('Tennis courts x4')).toEqual({ category: 'tennis_court', subset: false, count: 4 });
    expect(classifyName('Exchange zone subset')?.subset).toBe(true);
    expect(classifyName('Baseball infield')?.category).toBe('baseball_infield');
    expect(classifyName('synthetic_turf')?.category).toBe('synthetic_turf');
    expect(classifyName('Untitled Polygon')).toBeNull();
  });
  it('matches school names without confusing Clovis High and Clovis West High', () => {
    const items = [{ n: 'Clovis High School' }, { n: 'Clovis West High School' }, { n: 'Clovis North High School' }];
    expect(matchName('Clovis High', items, (x) => x.n)?.n).toBe('Clovis High School');
    expect(matchName('Clovis West High', items, (x) => x.n)?.n).toBe('Clovis West High School');
    expect(matchName('Clovis East High', items, (x) => x.n)).toBeNull();
    expect(matchName('Clovis West Elementary', items, (x) => x.n)).toBeNull();
  });
});

function kml(): string {
  return `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Clovis</name>
    <Folder><name>Clovis High School</name><description>imagery: 2024-05-10</description>
      <Folder><name>Running Track</name>
        ${poly('Track outer edge', rect(170, 90))}
        ${poly('Track infield edge', rect(150, 70))}
        ${poly('D-zone north', rect(20, 20, 60, 0))}
        ${poly('Exchange zone subset', rect(10, 5, 0, 40))}
      </Folder>
      ${poly('Turf field', rect(110, 60, 0, 300))}
      ${poly('Tennis courts x4', rect(70, 36, 300, 0))}
      ${poly('Untitled Polygon', rect(10, 10, -300, 0))}
    </Folder>
    <Folder><name>Clovis West High</name>
      <Folder><name>Running Track</name>${poly('Track lanes', rect(170, 90), 'status: surveyed', [rect(150, 70)])}</Folder>
    </Folder>
    <Folder><name>Buchanan High School</name>${poly('Turf field', rect(100, 60))}</Folder>
  </Document></kml>`;
}

describe('runTakeoff', () => {
  const res = runTakeoff({ district, root: parseKml(kml()), sourceDocument: 'clovis.kmz', method: 'Google Earth Pro polygons (KML)', measuredOn: '2026-12-11' });
  const byId = (id: string) => res.assets.find((a) => a.assetId === id)!;

  it('calculates track lanes as outer minus infield, adds the D-zone, skips the subset', () => {
    const t = byId('a-track');
    const sf = t.proposed.find((q) => q.unit === 'SF')!;
    const expected = (170 * 90 - 150 * 70 + 20 * 20) * SF_PER_M2;
    expect(Math.abs(sf.value - expected)).toBeLessThanOrEqual(10);
    expect(sf.status).toBe('proposed');
    expect(sf.measurement?.measurementStatus).toBe('geometry_calculated');
    expect(sf.measurement?.imageryDate).toBe('2024-05-10');
    expect(t.breakdown.map((b) => b.category).sort()).toEqual(['track_dzone_north', 'track_lanes']);
    expect(quantitySchema.safeParse(sf).success).toBe(true);
  });
  it('matches loose polygons to the only surface of that type on the campus', () => {
    expect(byId('a-turf').proposed[0]!.value).toBeCloseTo(110 * 60 * SF_PER_M2, -1);
    const tennis = byId('a-tennis').proposed;
    expect(tennis.find((q) => q.unit === 'EA')!.value).toBe(4);
  });
  it('keeps survey status and holes', () => {
    const w = byId('a-west-track').proposed[0]!;
    expect(w.measurement?.measurementStatus).toBe('surveyed');
    expect(w.value).toBe(Math.round((170 * 90 - 150 * 70) * SF_PER_M2));
  });
  it('reports unclear names, campuses not in the district, missing campuses and indoor floors', () => {
    expect(res.issues.some((i) => /category unclear/.test(i.message))).toBe(true);
    expect(res.issues.some((i) => /not inside a folder named for a campus/.test(i.message))).toBe(true);
    expect(res.campusesMissing.map((c) => c.name)).toEqual(['Alta Sierra Intermediate']);
    expect(res.issues.some((i) => /indoor floors cannot be measured/.test(i.message))).toBe(true);
  });
  it('flags overlapping additive polygons', () => {
    const r2 = runTakeoff({ district, root: parseKml(`<kml><Document><Folder><name>Clovis High School</name><Folder><name>Running Track</name>${poly('Track lanes', rect(170, 90))}${poly('D-zone north', rect(20, 20))}</Folder></Folder></Document></kml>`), sourceDocument: 'x.kml', method: 'm', measuredOn: '2026-12-11' });
    expect(r2.issues.some((i) => /overlap/.test(i.message))).toBe(true);
  });
  it('writes the quantity-schema CSV', () => {
    const csv = takeoffCsv('clovis-usd', res, district);
    expect(csv.split('\n')[0]).toContain('measurement_status');
    expect(csv).toContain('subset, not added to totals');
  });
  it('reads KMZ files', () => {
    const kmz = zipSync({ 'doc.kml': strToU8(kml()) });
    expect(readKmlFile('x.kmz', kmz).folders.length).toBe(3);
  });
});

describe('approval', () => {
  it('never prices from a proposed quantity until approved', () => {
    const res = runTakeoff({ district, root: parseKml(kml()), sourceDocument: 'k', method: 'm', measuredOn: '2026-12-11' });
    const turf = applyProposal(assets[1]!, res.assets.find((a) => a.assetId === 'a-turf')!.proposed);
    expect(assetQuantity(turf, 'SF')).toBeNull();
    const ok = approveProposed(turf);
    expect(assetQuantity(ok, 'SF')).toBeGreaterThan(70000);
    expect(ok.quantities.every((q) => q.status === 'approved')).toBe(true);
    expect(rejectProposed(turf).quantities).toEqual([]);
  });
  it('approval replaces an older approved quantity in the same unit; proposals replace older proposals', () => {
    const a = { ...assets[1]!, quantities: [{ value: 50000, unit: 'SF' as const, status: 'approved' as const }] };
    const p = applyProposal(applyProposal(a, [{ value: 1, unit: 'SF', status: 'proposed' }]), [{ value: 70000, unit: 'SF', status: 'proposed' }]);
    expect(p.quantities.length).toBe(2);
    expect(assetQuantity(p, 'SF')).toBe(50000);
    expect(approveProposed(p).quantities).toEqual([{ value: 70000, unit: 'SF', status: 'approved' }]);
  });
});

describe('OpenStreetMap first pass and kit', () => {
  const ll = (r: Ring) => r.map((c) => ({ lon: c[0], lat: c[1] }));
  const outer = rect(170, 90), inner = rect(150, 70);
  const json = {
    elements: [
      { type: 'way', id: 1, tags: { amenity: 'school', name: 'Clovis High School' }, geometry: ll(rect(800, 800)) },
      { type: 'node', id: 2, lat: 40, lon: -120, tags: { amenity: 'school', name: 'Somewhere Else Elementary' } },
      // track as a multipolygon split into two open outer segments plus an inner ring
      { type: 'relation', id: 3, tags: { leisure: 'track', sport: 'running', surface: 'tartan' }, members: [
        { type: 'way', role: 'outer', geometry: ll(outer.slice(0, 3)) },
        { type: 'way', role: 'outer', geometry: ll(outer.slice(2)) },
        { type: 'way', role: 'inner', geometry: ll(inner) },
      ] },
      { type: 'way', id: 4, tags: { leisure: 'pitch', sport: 'american_football;soccer', surface: 'artificial_turf' }, geometry: ll(rect(110, 60, 0, 300)) },
      { type: 'way', id: 5, tags: { leisure: 'pitch', sport: 'tennis' }, geometry: ll(rect(18, 36, 300, 0)) },
      { type: 'way', id: 6, tags: { leisure: 'track' }, geometry: ll(rect(50, 50, 5000, 5000).slice(0, 3)) }, // open line, far away
    ],
  };
  it('builds Overpass queries from a bbox or place names', () => {
    expect(overpassQuery(parseSearchArea('36.75,-119.80,36.95,-119.55')!)).toContain('(36.75,-119.8,36.95,-119.55)');
    const qy = overpassQuery(parseSearchArea('Clovis; Fresno', 'California')!);
    expect(qy).toContain('rel["name"="Fresno"]["boundary"="administrative"](area.st)');
    expect(qy).toContain('area["name"="California"]["admin_level"="4"]');
    expect(categorize({ leisure: 'pitch', sport: 'soccer', surface: 'grass' })?.category).toBe('natural_grass');
  });
  it('matches schools and surfaces, then round-trips through the kit as ESTIMATED quantities', () => {
    const m = matchOsm(campuses, json as never);
    const high = m.campuses.find((c) => c.campusId === 'c-high')!;
    expect(high.school?.name).toBe('Clovis High School');
    expect(high.surfaces.map((s) => s.category).sort()).toEqual(['synthetic_turf', 'tennis_court', 'track_lanes']);
    expect(m.unmatchedSchools).toEqual(['Somewhere Else Elementary']);
    const oval = { type: 'way', id: 7, tags: { leisure: 'track', sport: 'running' }, geometry: ll(rect(170, 90)) }; // whole oval, infield included
    expect(matchOsm(campuses, { elements: [json.elements[0], oval] } as never).campuses[0]!.surfaces[0]!.category).toBe('track_outer');
    const kit = buildKitKml({ districtName: 'Clovis Unified', campuses, assets, osm: m, generatedOn: '2026-12-11' });
    expect(kit).toContain('(fly here)');
    const res = runTakeoff({ district, root: parseKml(kit), sourceDocument: 'kit', method: 'OpenStreetMap geometry', measuredOn: '2026-12-11' });
    const track = res.assets.find((a) => a.assetId === 'a-track')!.proposed[0]!;
    expect(track.measurement?.measurementStatus).toBe('estimated');
    expect(Math.abs(track.value - (170 * 90 - 150 * 70) * SF_PER_M2)).toBeLessThanOrEqual(10);
    expect(res.assets.find((a) => a.assetId === 'a-tennis')!.proposed.find((q) => q.unit === 'EA')!.value).toBe(1);
  });
  it('a checked OSM outline (word "unverified" removed) counts as imagery-measured', () => {
    const k = `<kml><Document><Folder><name>Clovis High School</name><Folder><name>Synthetic Turf Field</name>${poly('Turf field', rect(110, 60), 'source: OpenStreetMap way/4. Checked.')}</Folder></Folder></Document></kml>`;
    const res = runTakeoff({ district, root: parseKml(k), sourceDocument: 'k', method: 'Google Earth Pro polygons (KML)', measuredOn: '2026-12-11' });
    expect(res.assets[0]!.proposed[0]!.measurement?.measurementStatus).toBe('imagery_measured');
  });
});

describe('file shapes', () => {
  it('reads a single campus folder saved on its own', () => {
    const k = `<kml><Folder><name>Clovis High School</name><Folder><name>Synthetic Turf Field</name>${poly('Turf field', rect(110, 60))}</Folder></Folder></kml>`;
    const res = runTakeoff({ district, root: parseKml(k), sourceDocument: 'k', method: 'm', measuredOn: '2026-12-11' });
    expect(res.assets.map((a) => a.assetId)).toEqual(['a-turf']);
  });
});

describe('Overpass fallback', () => {
  it('skips a server that answers with a ban or an error page and uses the next one', async () => {
    const { fetchOverpass } = await import('../src/takeoff/osm');
    const replies = [
      new Response('{"error": "Your queries are permanently banned"}', { status: 200 }),
      new Response('<html>runtime error</html>', { status: 200 }),
      new Response('{"elements":[{"type":"node","id":1}]}', { status: 200 }),
    ];
    const r = await fetchOverpass('q', (async () => replies.shift()!) as never, ['https://a.example/x', 'https://b.example/x', 'https://c.example/x']);
    expect(r.server).toBe('c.example');
    expect(r.elements.length).toBe(1);
    await expect(fetchOverpass('q', (async () => new Response('nope', { status: 504 })) as never, ['https://a.example/x'])).rejects.toThrow(/No OpenStreetMap server answered/);
  });
});

describe('takeoff pictures', () => {
  const pics = (alt3d: string, altTop: string) => `&lt;img src="files/track-3d.jpg" alt="${alt3d}"&gt;&lt;img src='./files/track-top.jpg' alt='${altTop}'&gt;`;
  const kml = `<kml><Document><Folder><name>Clovis High School</name><description>imagery: 2026-02-13</description>
    <Folder><name>Running Track</name><description>${pics('Track, 3D view from the south-west', 'Top-down view I measured from')}</description>
      ${poly('Track outer edge', rect(170, 90))}${poly('Track infield edge', rect(150, 70))}</Folder>
    <Folder><name>Tennis Courts</name>${poly('Tennis courts x2', rect(36, 36), '<![CDATA[<img src="files/tennis.png" alt="Courts, oblique">]]>')}</Folder>
  </Folder></Document></kml>`;

  it('reads <img> tags from folder and placemark descriptions and tags 3D or top-down', () => {
    const res = runTakeoff({ district, root: parseKml(kml), sourceDocument: 'p.kmz', method: 'Google Earth', measuredOn: '2026-12-11' });
    const track = res.assets.find((a) => a.assetId === 'a-track')!;
    expect(track.images.map((i) => [i.src, i.view])).toEqual([['files/track-3d.jpg', '3d'], ['./files/track-top.jpg', 'top_down']]);
    expect(track.images[0]!.imageryDate).toBe('2026-02-13');
    expect(track.images[0]!.attribution).toMatch(/Google Earth/);
    expect(track.proposed[0]!.measurement!.images).toHaveLength(2);
    const tennis = res.assets.find((a) => a.assetId === 'a-tennis')!;
    expect(tennis.images.map((i) => i.view)).toEqual(['3d']);
    expect(tennis.proposed.every((q) => q.measurement!.images!.length === 1)).toBe(true);
    // pictures never change the quantities
    expect(track.proposed[0]!.value).toBe(runTakeoff({ district, root: parseKml(kml.replace(/&lt;img[^&]*&gt;/g, '')), sourceDocument: 'p.kmz', method: 'Google Earth', measuredOn: '2026-12-11' }).assets.find((a) => a.assetId === 'a-track')!.proposed[0]!.value);
  });

  it('unpacks pictures from a KMZ relative to the KML', () => {
    const kmz = zipSync({ 'doc.kml': strToU8(kml), 'files/track-3d.jpg': new Uint8Array([0xff, 0xd8, 1]), 'files/tennis.png': new Uint8Array([0x89, 0x50, 1]), 'files/readme.txt': strToU8('x') });
    const { root, files } = readKmlBundle('p.kmz', kmz);
    expect(root.folders[0]!.name).toBe('Clovis High School');
    expect(Object.keys(files).sort()).toEqual(['files/tennis.png', 'files/track-3d.jpg']);
    expect(files['files/track-3d.jpg']!.type).toBe('image/jpeg');
  });

  it('stores only saved pictures: storage paths or inline images, never KMZ paths', () => {
    const base = { value: 100, unit: 'SF' as const, status: 'proposed' as const, measurement: { method: 'm', measurementStatus: 'imagery_measured' as const, imageryDate: '2026-02-13', polygonCount: 1, source: 's', measuredOn: '2026-12-11' } };
    const im = { view: '3d' as const, caption: 'c', imageryDate: null, attribution: 'Imagery: Google Earth' };
    expect(quantitySchema.safeParse({ ...base, measurement: { ...base.measurement, images: [{ ...im, src: 'storage:takeoff-images/d1/a1/abc.jpg' }] } }).success).toBe(true);
    expect(quantitySchema.safeParse({ ...base, measurement: { ...base.measurement, images: [{ ...im, src: 'data:image/png;base64,iVBORw0=' }] } }).success).toBe(true);
    expect(quantitySchema.safeParse({ ...base, measurement: { ...base.measurement, images: [{ ...im, src: 'files/track-3d.jpg' }] } }).success).toBe(false);
    expect(quantitySchema.safeParse({ ...base, measurement: { ...base.measurement, images: [{ ...im, src: 'javascript:alert(1)' }] } }).success).toBe(false);
  });

  it('approval keeps the pictures with the quantity', () => {
    const res = runTakeoff({ district, root: parseKml(kml), sourceDocument: 'p.kmz', method: 'Google Earth', measuredOn: '2026-12-11' });
    const a = approveProposed(applyProposal(assets[0]!, res.assets.find((x) => x.assetId === 'a-track')!.proposed));
    expect(a.quantities[0]!.status).toBe('approved');
    expect(a.quantities[0]!.measurement!.images).toHaveLength(2);
  });

  it('tells 3D from top-down views by name', () => {
    expect(imageViewOf('clovis_high_3d_view.jpg')).toBe('3d');
    expect(imageViewOf('Oblique from the east')).toBe('3d');
    expect(imageViewOf('top-down.jpg')).toBe('top_down');
    expect(imageViewOf('IMG_0042.jpg')).toBe('photo');
  });
});
