/**
 * The district takeoff kit: one KML that opens in Google Earth Pro with a folder per campus and
 * a folder per planner surface, a pin to fly to each campus, drawing instructions, and (when an
 * OpenStreetMap first pass ran) draft outlines to check against the imagery. Measure in those
 * folders, save the top folder as KMZ, and upload it back: runTakeoff reads the same structure.
 */
import type { Asset, Campus, SurfaceCategory } from '../engine/types';
import { esc, dataXml, placemarkXml } from './kml';
import { OSM_ATTRIBUTION, type OsmDistrictResult, type OsmSurface } from './osm';
import { plannerCategoryOf, type TakeoffCategory } from './takeoff';

const DRAW: Record<SurfaceCategory, string> = {
  track: 'Draw "Track outer edge" (outside edge of the outer lane) and "Track infield edge" (inside edge of lane 1); lanes = outer minus infield. Or draw one "Track lanes" polygon. Draw each surfaced D-zone as "D-zone north" / "D-zone south" and each runway as "Runway". Exchange zones, colored lanes and striping are subsets: add "subset" to the name so they are not added twice.',
  turf: 'Draw the whole synthetic turf carpet as "Turf field" (including runoff that is turf). Do not include track D-zones.',
  court: 'Draw each court, or each block of courts, as "Tennis courts x4" / "Pickleball courts x6" (the number is how many courts are in the block).',
  gym_floor: 'Indoor floor: cannot be measured from satellite imagery. Use plans or a site measurement.',
  other: 'Draw the surface and name it by type (e.g. "Baseball infield", "Basketball court").',
};

const STYLES: { id: string; line: string; fill: string }[] = [
  { id: 'track', line: 'ff3808b2', fill: '553808b2' }, // Beynon red (aabbggrr)
  { id: 'turf', line: 'ff2d7e00', fill: '552d7e00' }, // FieldTurf green
  { id: 'court', line: 'ffb47a1f', fill: '55b47a1f' },
  { id: 'other', line: 'ff5a5858', fill: '335a5858' },
];
const styleFor = (c: TakeoffCategory) => { const p = plannerCategoryOf(c); return `#${p === 'track' || p === 'turf' || p === 'court' ? p : 'other'}`; };

export interface KitInput {
  districtName: string;
  campuses: Campus[];
  assets: Asset[];
  osm?: OsmDistrictResult | null;
  generatedOn: string; // YYYY-MM-DD
}

function osmPlacemark(s: OsmSurface): string {
  return placemarkXml({
    name: s.label,
    description: `source: OpenStreetMap ${s.osmId} (unverified). Check the outline against the imagery, fix it, then delete the word "unverified" from this description. ${s.note ?? ''} ${OSM_ATTRIBUTION}`.trim(),
    data: { category: s.category, osm: s.osmId },
    polygons: s.polygons, paths: [], points: [], styleUrl: styleFor(s.category),
  });
}

export function buildKitKml(k: KitInput): string {
  const head = `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">`;
  const styles = STYLES.map((s) => `<Style id="${s.id}"><LineStyle><color>${s.line}</color><width>2</width></LineStyle><PolyStyle><color>${s.fill}</color></PolyStyle></Style>`).join('');
  const intro = [
    `Athletic-surface takeoff kit for ${k.districtName}, generated ${k.generatedOn} by the Tarkett Sports District Facility Planner.`,
    '1. Double-click a campus pin to fly there (no pin: search the school name).',
    '2. Note the imagery date from the status bar at the bottom of Google Earth and type it into the campus folder description as "imagery: 2024-05-10".',
    '3. In each surface folder, draw polygons with Add > Polygon, named as the folder description says. Check any OpenStreetMap drafts against the imagery.',
    '4. Right-click the top folder > Save Place As > KMZ, and upload it in Admin > Takeoffs.',
    'Results are preliminary and imagery-derived, not construction-grade. Quantities only count after an administrator approves them.',
  ].join('\n');
  const parts: string[] = [];
  for (const c of k.campuses) {
    const match = k.osm?.campuses.find((m) => m.campusId === c.id);
    const here = k.assets.filter((a) => a.campusId === c.id && a.status !== 'retired');
    const pin = match?.school ? placemarkXml({ name: `${c.name} (fly here)`, description: `OpenStreetMap school: ${match.school.name}. ${OSM_ATTRIBUTION}`, data: {}, polygons: [], paths: [], points: [match.school.point], lookAt: { lon: match.school.point[0], lat: match.school.point[1], range: 700 } }) : '';
    const assigned = new Set<string>();
    const folders = here.map((a) => {
      const mine = (match?.surfaces ?? []).filter((s) => {
        const pc = plannerCategoryOf(s.category);
        if (!pc || pc !== a.category) return false;
        const same = here.filter((x) => x.category === pc);
        if (same.length === 1) return true;
        return s.category === 'tennis_court' ? /tennis/i.test(a.name) : s.category === 'pickleball_court' ? /pickle/i.test(a.name) : false;
      });
      mine.forEach((s) => assigned.add(s.osmId));
      return `<Folder><name>${esc(a.name)}</name><description>${esc(DRAW[a.category])}</description>${dataXml({ assetId: a.id })}${mine.map(osmPlacemark).join('')}</Folder>`;
    });
    const rest = (match?.surfaces ?? []).filter((s) => !assigned.has(s.osmId));
    folders.push(`<Folder><name>Other surfaces (not in the planner)</name><description>${esc('Surfaces found on this campus that are not in the planner yet. They are listed in the takeoff but not added to any planner surface.')}</description>${rest.map(osmPlacemark).join('')}</Folder>`);
    parts.push(`<Folder><name>${esc(c.name)}</name><description>${esc('imagery: (type the Google Earth imagery date here)')}</description>${dataXml({ campusId: c.id })}${pin}${folders.join('')}</Folder>`);
  }
  return `${head}<Document><name>${esc(`${k.districtName} takeoff kit`)}</name><description>${esc(intro)}</description>${styles}${parts.join('')}</Document></kml>\n`;
}
