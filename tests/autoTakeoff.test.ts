import { unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { Campus } from '../src/engine/types';
import {
  bboxAreaKm2, bboxAround, fixtureImage, fixtureLaneAreaM2, fixtureSource, gsdOf, ImageryNotAvailable, lonLatToPixel, pixelToLonLat,
  unlicensedSource, uploadSource, type BBox, type GeoImage, type ImagerySource,
} from '../src/takeoff/auto/imagery';
import { drain, MEASURING_NOT_BUILT, runStep, type CampusJobRow, type CampusUpdate, type JobRow, type RunnerDeps } from '../src/takeoff/auto/runner';

const BOX: BBox = { west: -119.70, south: 36.82, east: -119.698, north: 36.8216 };

describe('georeferenced imagery', () => {
  it('maps pixels to lon/lat and back exactly', () => {
    const img = { width: 1000, height: 800, bbox: BOX };
    for (const p of [[0, 0], [1000, 800], [123.4, 567.8]] as [number, number][]) {
      const back = lonLatToPixel(img, pixelToLonLat(img, p));
      expect(back[0]).toBeCloseTo(p[0], 6);
      expect(back[1]).toBeCloseTo(p[1], 6);
    }
    expect(lonLatToPixel(img, [BOX.west, BOX.north])).toEqual([0, 0]);
  });

  it('measures ground size at the latitude, not in Mercator metres', () => {
    // 0.002 deg of longitude at 36.82 N is about 178 m on the ground
    expect(gsdOf(BOX, 1000) * 1000).toBeGreaterThan(176);
    expect(gsdOf(BOX, 1000) * 1000).toBeLessThan(180);
  });

  it('widens a campus outline by a margin and reports its area', () => {
    const b = bboxAround({ polygons: [], point: [-119.7, 36.82] }, 250);
    expect(bboxAreaKm2(b)).toBeCloseTo(0.25, 2);
  });

  it('draws a synthetic test campus as a valid PNG with a standard 400 m track', () => {
    const b = bboxAround({ polygons: [], point: [-119.7, 36.82] }, 110); // the whole 177 m track fits
    const img = fixtureImage(b);
    expect([...img.bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(img.gsdM).toBeCloseTo(0.15, 2);
    expect(img.attribution).toMatch(/synthetic/i);
    // Count red lane pixels: the area must match the geometry within 1%.
    const raw = unzlibSync(idat(img.bytes));
    let red = 0;
    const stride = img.width * 3 + 1;
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const i = y * stride + 1 + x * 3;
      if (raw[i] === 178 && raw[i + 1] === 34) red++;
    }
    const lat = (b.north + b.south) / 2;
    expect(red * img.gsdM ** 2).toBeGreaterThan(fixtureLaneAreaM2() * 0.99);
    expect(red * img.gsdM ** 2).toBeLessThan(fixtureLaneAreaM2() * 1.01);
    expect(lat).toBeCloseTo(36.82, 3);
  });

  it('uses the newest uploaded image that covers the campus, and says so when none does', async () => {
    const read = async () => new Uint8Array([1]);
    const wide: BBox = { west: -119.71, south: 36.81, east: -119.69, north: 36.83 };
    const src = uploadSource([
      { path: 'old', bbox: wide, capturedOn: '2022-05-01', attribution: 'County', mime: 'image/jpeg', width: 4000, height: 4000 },
      { path: 'new', bbox: wide, capturedOn: '2024-05-01', attribution: 'County', mime: 'image/jpeg', width: 4000, height: 4000 },
    ], read);
    expect((await src.fetch(BOX)).capturedOn).toBe('2024-05-01');
    await expect(src.fetch({ ...BOX, east: -119.5 })).rejects.toBeInstanceOf(ImageryNotAvailable);
    await expect(unlicensedSource('nearmap', 'Nearmap').fetch(BOX)).rejects.toThrow(/licence/);
  });
});

/** The concatenated IDAT payload of a PNG. */
function idat(png: Uint8Array): Uint8Array {
  const v = new DataView(png.buffer, png.byteOffset);
  const parts: Uint8Array[] = [];
  for (let o = 8; o < png.length;) {
    const len = v.getUint32(o);
    const type = String.fromCharCode(...png.slice(o + 4, o + 8));
    if (type === 'IDAT') parts.push(png.slice(o + 8, o + 8 + len));
    o += 12 + len;
  }
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ------------------------------------------------------------------ runner

const CAMPUS: Campus = { id: 'c1', name: 'Clovis West High School' };
const school = {
  type: 'way', id: 1, tags: { amenity: 'school', name: 'Clovis West High School' },
  geometry: [[-119.700, 36.820], [-119.698, 36.820], [-119.698, 36.8216], [-119.700, 36.8216], [-119.700, 36.820]].map(([lon, lat]) => ({ lon, lat })),
};

function fakeDeps(opts: { source?: ImagerySource; job?: Partial<JobRow>; elements?: unknown[]; clock?: () => number } = {}) {
  const job: JobRow = { id: 'j1', districtId: 'd1', imagerySource: 'fixture', searchArea: 'Clovis', spendCapUsd: 50, costUsd: 0, status: 'running', ...opts.job };
  const rows: CampusJobRow[] = [{ id: 'r1', jobId: 'j1', districtId: 'd1', campusId: 'c1', status: 'queued', step: 'locate', attempts: 0, state: {}, costUsd: 0 }];
  const updates: CampusUpdate[] = [];
  const saved: { path: string; img: GeoImage }[] = [];
  const deps: RunnerDeps = {
    async claim() {
      const r = rows.find((x) => x.status === 'queued');
      if (!r) return null;
      r.status = 'running'; r.attempts++;
      return { ...r };
    },
    async update(id, u) {
      updates.push(u);
      const r = rows.find((x) => x.id === id)!;
      Object.assign(r, { status: u.status, step: u.step, state: u.state, costUsd: r.costUsd + u.costUsd });
    },
    loadJob: async () => job,
    loadCampuses: async () => [CAMPUS],
    overpass: async () => ({ elements: opts.elements ?? [school] }),
    imagery: () => opts.source ?? fixtureSource(),
    saveImagery: async (path, img) => { saved.push({ path, img }); },
    now: opts.clock ?? (() => 0),
  };
  return { deps, rows, updates, saved };
}

describe('automatic takeoff runner', () => {
  it('finds the campus, stores its imagery, then waits for the measuring phase', async () => {
    const { deps, rows, saved } = fakeDeps();
    const r = await drain(deps, 60_000);
    expect(r).toEqual({ campuses: 1, steps: 3, moreWork: false });
    expect(rows[0]!.status).toBe('waiting');
    expect(rows[0]!.step).toBe('detect');
    expect(rows[0]!.state.locate?.osmSchool).toBe('Clovis West High School');
    expect(rows[0]!.state.imagery?.path).toBe('d1/j1/c1/source.png');
    expect(saved).toHaveLength(1);
    expect(saved[0]!.img.width).toBeGreaterThan(1000);
  });

  it('waits, without failing, when the imagery provider is not licensed', async () => {
    const { deps, rows, updates } = fakeDeps({ source: unlicensedSource('nearmap', 'Nearmap') });
    await drain(deps, 60_000);
    expect(rows[0]!.status).toBe('waiting');
    expect(rows[0]!.step).toBe('imagery');
    expect(updates.at(-1)!.message).toMatch(/licence/);
  });

  it('fails a campus it cannot find, with a message an admin can act on', async () => {
    const { deps, rows, updates } = fakeDeps({ elements: [] });
    await drain(deps, 60_000);
    expect(rows[0]!.status).toBe('failed');
    expect(updates.at(-1)!.message).toMatch(/not found in OpenStreetMap/);
    const noArea = fakeDeps({ job: { searchArea: null } });
    await drain(noArea.deps, 60_000);
    expect(noArea.updates.at(-1)!.message).toMatch(/towns/);
  });

  it('pauses at the spending cap instead of fetching', async () => {
    const pricey: ImagerySource = { ...fixtureSource(), estimateCostUsd: () => 100 };
    const { deps, rows, saved, updates } = fakeDeps({ source: pricey });
    await drain(deps, 60_000);
    expect(saved).toHaveLength(0);
    expect(rows[0]!.status).toBe('waiting');
    expect(updates.at(-1)!.message).toMatch(/spending cap/);
  });

  it('keeps the lease after an error so the claim retries it later', async () => {
    const broken: ImagerySource = { ...fixtureSource(), fetch: async () => { throw new Error('timeout'); } };
    const { deps, rows, updates } = fakeDeps({ source: broken });
    await drain(deps, 60_000);
    expect(rows[0]!.status).toBe('running');
    expect(rows[0]!.step).toBe('imagery');
    expect(updates.at(-1)!.message).toMatch(/timeout/);
  });

  it('hands a campus back to the queue when the run is out of time', async () => {
    let t = 0;
    const { deps, rows } = fakeDeps({ clock: () => (t += 40_000) });
    const r = await drain(deps, 60_000);
    expect(r.moreWork).toBe(true);
    expect(rows[0]!.status).toBe('queued');
    expect(rows[0]!.step).toBe('imagery');
  });

  it('never measures before phase 2', async () => {
    const { deps } = fakeDeps();
    const out = await runStep({ id: 'r1', jobId: 'j1', districtId: 'd1', campusId: 'c1', status: 'running', step: 'detect', attempts: 1, state: {}, costUsd: 0 }, deps);
    expect(out.message).toBe(MEASURING_NOT_BUILT);
  });
});
