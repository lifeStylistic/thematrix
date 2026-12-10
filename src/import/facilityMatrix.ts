/**
 * Parser for the Beynon "District Facility Matrix" workbook (Setup, Lists, Sites,
 * Inspection Log, Service History). Works on a plain grid so it runs the same in the
 * browser (admin upload), in Netlify functions and in the Claude CLI.
 *
 * Rules (see .claude/skills/district-facility-planner/references/import-mapping.md):
 *  - Blank cost cells become null (unknown). A typed 0 stays 0 (genuine zero).
 *  - Historical product names are kept verbatim. No product mapping is inferred.
 *  - Life-cycle years from the Sites tab are placeholders (the workbook marks them blue italic).
 *  - Inspection cost estimates are historical, in the inspection year's dollars.
 *  - No row limits: every non-empty row is read.
 */
import type { ImportBundle } from '../schema';
import type { SurfaceCategory, WorkType } from '../engine/types';

export type Cell = string | number | boolean | Date | null;
export type Grid = Record<string, Cell[][]>;

const ASSET_TYPES: Record<string, { category: SurfaceCategory; slug: string; lead: { key: string; label: string } }> = {
  'running track': { category: 'track', slug: 'running-track', lead: { key: 'wear_layer', label: 'Track surface (wear layer)' } },
  'synthetic turf field': { category: 'turf', slug: 'turf-field', lead: { key: 'carpet', label: 'Turf carpet' } },
  'tennis courts': { category: 'court', slug: 'tennis-courts', lead: { key: 'wear_layer', label: 'Court surface' } },
  'pickleball courts': { category: 'court', slug: 'pickleball-courts', lead: { key: 'wear_layer', label: 'Court surface' } },
  'gym floor': { category: 'gym_floor', slug: 'gym-floor', lead: { key: 'wear_layer', label: 'Floor finish / wear layer' } },
  other: { category: 'other', slug: 'other-surface', lead: { key: 'wear_layer', label: 'Surface' } },
};

export const WORK_TYPE_MAP: Record<string, WorkType> = {
  repair: 'repair',
  'fasttrack (wash & restripe)': 'wash_restripe',
  'restripe only': 'restripe',
  resurface: 'resurface',
  replacement: 'replacement',
};

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[*()]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function text(c: Cell | undefined): string | null {
  if (c === null || c === undefined) return null;
  if (c instanceof Date) return isoDate(c);
  const s = String(c).replace(/ /g, ' ').trim();
  return s === '' ? null : s;
}

function num(c: Cell | undefined): number | null {
  if (c === null || c === undefined || c === '') return null;
  if (typeof c === 'number') return c;
  const s = String(c).replace(/[$,\s]/g, '');
  if (s === '' || /^n\/?a$/i.test(s) || s === '—' || s === '-') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function isoDate(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function dateCell(c: Cell | undefined): string | null {
  if (c instanceof Date) return isoDate(c);
  if (typeof c === 'number' && c > 20000 && c < 80000) {
    // Excel serial date (1900 system)
    return isoDate(new Date(Date.UTC(1899, 11, 30) + c * 86400000));
  }
  const s = text(c);
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/) ?? null;
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (us) {
    const y = us[3]!.length === 2 ? 2000 + Number(us[3]) : Number(us[3]);
    return `${y}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}`;
  }
  return null;
}

/** Find the header row by its first label and return data rows below it as objects. */
function table(grid: Grid, sheet: string, firstHeader: string): { rows: Record<string, Cell>[]; headerRow: number } | null {
  const rows = grid[sheet];
  if (!rows) return null;
  const h = rows.findIndex((r) => text(r[0])?.toLowerCase() === firstHeader.toLowerCase());
  if (h < 0) return null;
  const headers = rows[h]!.map((c) => text(c) ?? '');
  const out: Record<string, Cell>[] = [];
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i]!;
    const rec: Record<string, Cell> = { __row: i + 1 };
    let any = false;
    headers.forEach((name, j) => {
      if (!name || /key \(auto\)/i.test(name)) return;
      const v = r[j] ?? null;
      rec[name] = v;
      if (text(v) !== null) any = true;
    });
    if (any) out.push(rec);
  }
  return { rows: out, headerRow: h + 1 };
}

export interface ParseOptions {
  fileName: string;
  sha256: string;
  districtSlug?: string;
  districtName?: string;
  synthetic?: boolean;
}

export function parseFacilityMatrix(grid: Grid, opts: ParseOptions): ImportBundle {
  const issues: ImportBundle['issues'] = [];
  const notes: string[] = [];

  // Setup
  const setup = grid['Setup'] ?? [];
  const setupVal = (label: string) => text(setup.find((r) => text(r[0])?.toLowerCase().startsWith(label.toLowerCase()))?.[1]);
  const districtName = opts.districtName ?? setupVal('District / Owner Name') ?? 'Unnamed district';
  const reportYearOverride = num(setup.find((r) => text(r[0])?.startsWith('Report Year Override'))?.[1]);
  if (reportYearOverride) notes.push(`Workbook report-year override ${reportYearOverride} is ignored; the app ages surfaces against each scenario's planning year.`);
  const preparedBy = setupVal('Prepared By');
  if (preparedBy) notes.push(`Prepared by: ${preparedBy}`);

  // Sites
  const campuses: ImportBundle['campuses'] = [];
  const assets: ImportBundle['assets'] = [];
  const siteKeyByName = new Map<string, string>();
  const sites = table(grid, 'Sites', 'School / Site');
  if (!sites) issues.push({ severity: 'info', code: 'no_sites_sheet', message: 'No Sites tab: only inspections/service history will be read and matched to existing facilities.' });
  for (const row of sites?.rows ?? []) {
    const ref = `Sites!row ${row.__row}`;
    const site = text(row['School / Site']);
    if (!site) {
      issues.push({ severity: 'error', code: 'site_missing_name', message: 'Site row without a school / site name was skipped.', ref });
      continue;
    }
    const typeLabel = (text(row['Asset Type']) ?? 'Other').toLowerCase();
    const type = ASSET_TYPES[typeLabel] ?? ASSET_TYPES.other!;
    if (!ASSET_TYPES[typeLabel]) issues.push({ severity: 'warning', code: 'asset_type_unknown', message: `Unknown asset type "${text(row['Asset Type'])}" for ${site}; imported as Other.`, ref });
    const campusKey = slugify(site);
    if (!campuses.some((c) => c.externalKey === campusKey)) campuses.push({ externalKey: campusKey, name: site, address: text(row['Address']) });
    const assetKey = `${campusKey}:${type.slug}`;
    if (assets.some((a) => a.externalKey === assetKey)) {
      issues.push({ severity: 'error', code: 'duplicate_asset', message: `${site} lists the same asset type twice; the second row was skipped. Add a distinguishing name.`, ref });
      continue;
    }
    siteKeyByName.set(site.toLowerCase(), assetKey);
    const installed = num(row['Year Installed / Resurfaced']);
    const life = num(row['Expected Life Cycle (yrs)']);
    const company = text(row['Company']);
    const system = text(row['Surface System']);
    if (installed === null) issues.push({ severity: 'warning', code: 'missing_install_year', message: `${site}: no year installed / resurfaced.`, ref });
    if (life === null) issues.push({ severity: 'warning', code: 'missing_life', message: `${site}: no expected life cycle.`, ref });
    else issues.push({ severity: 'info', code: 'placeholder_life', message: `${site}: expected life ${life} yrs is a placeholder assumption to confirm (workbook blue italic), not a manufacturer requirement.`, ref });
    if (!text(row['Address'])) issues.push({ severity: 'info', code: 'missing_address', message: `${site}: no address.`, ref });
    issues.push({ severity: 'warning', code: 'missing_quantity', message: `${site}: no area or other quantity, so no event at this facility can be priced.`, ref });
    issues.push({ severity: 'info', code: 'unmapped_product', message: `${site}: historical product "${system ?? 'unknown'}" by ${company ?? 'unknown company'} kept as recorded; needs an explicit approved mapping before it is treated as a current product.`, ref });
    assets.push({
      externalKey: assetKey,
      campusKey,
      name: text(row['Asset Type']) ?? 'Athletic surface',
      category: type.category,
      quantities: [],
      existing: { manufacturer: company, productName: system, colors: text(row['Colors']), texture: text(row['Texture']) },
      components: [{ key: type.lead.key, label: type.lead.label, installedYear: installed, lifeYears: life, lifeStatus: life === null ? 'unknown' : 'placeholder' }],
      notesInternal: text(row['Background Notes (internal)']),
      sourceRef: `${opts.fileName} ${ref}`,
    });
  }

  const resolveAsset = (site: string | null, ref: string): string | null => {
    if (!site) {
      issues.push({ severity: 'error', code: 'row_missing_site', message: 'Row without a school / site was skipped.', ref });
      return null;
    }
    const k = siteKeyByName.get(site.toLowerCase());
    if (k) return k;
    // Not in this file's Sites tab: match an existing facility at commit time by campus slug.
    return `${slugify(site)}:*`;
  };

  // Inspection Log
  const inspections: ImportBundle['inspections'] = [];
  const insp = table(grid, 'Inspection Log', 'Inspection Date');
  for (const row of insp?.rows ?? []) {
    const ref = `Inspection Log!row ${row.__row}`;
    const date = dateCell(row['Inspection Date']);
    if (!date) {
      issues.push({ severity: 'error', code: 'inspection_missing_date', message: 'Inspection row without a valid date was skipped.', ref });
      continue;
    }
    const assetKey = resolveAsset(text(row['School / Site']), ref);
    if (!assetKey) continue;
    const condRaw = text(row['Condition']);
    const condition = condRaw && ['Good', 'Fair', 'Poor', 'Critical'].includes(condRaw) ? (condRaw as 'Good') : null;
    if (condRaw && !condition) issues.push({ severity: 'warning', code: 'condition_unknown', message: `Unknown condition "${condRaw}" ignored.`, ref });
    const est = (label: string, col: string, wt: WorkType) => {
      const amount = num(row[col]);
      if (amount === null) issues.push({ severity: 'info', code: 'estimate_blank', message: `${text(row['School / Site'])} ${date}: ${label} left blank (unknown, not zero).`, ref });
      return { amount, label, workType: wt };
    };
    const inspector = text(row['Inspected By']);
    inspections.push({
      naturalKey: `${assetKey}|${date}|${slugify(inspector ?? '')}`,
      assetKey,
      observedOn: date,
      inspector,
      condition,
      summary: text(row['Current Condition (summary)']) ?? '',
      recommendations: text(row['Recommendations']) ?? '',
      estimates: [
        est('Repair', 'Est. Repair Cost', 'repair'),
        est('Wash & restripe (FastTrack)', 'Est. FastTrack Cost (Wash & Restripe)', 'wash_restripe'),
        est('Resurfacing / renovation', 'Est. Resurfacing / Renovation Cost', 'resurface'),
      ],
      estimateBaseYear: Number(date.slice(0, 4)),
      priorityAdjust: num(row['Priority Adjust (+/-)']) ?? 0,
      reportRef: text(row['Inspection Report (file / link)']),
      sourceRef: `${opts.fileName} ${ref}`,
    });
  }
  if (inspections.length) {
    const latest = inspections.map((i) => i.observedOn).sort().pop()!;
    notes.push(`Latest inspection in file: ${latest}. Inspection estimates are historical (${latest.slice(0, 4)} dollars), not current quotations.`);
  }

  // Service History
  const serviceRecords: ImportBundle['serviceRecords'] = [];
  const svc = table(grid, 'Service History', 'Year');
  for (const row of svc?.rows ?? []) {
    const ref = `Service History!row ${row.__row}`;
    const y = num(row['Year']);
    if (y === null) {
      issues.push({ severity: 'error', code: 'service_missing_year', message: 'Service row without a year was skipped.', ref });
      continue;
    }
    const assetKey = resolveAsset(text(row['School / Site']), ref);
    if (!assetKey) continue;
    const wtRaw = (text(row['Work Type']) ?? '').toLowerCase();
    const wt = WORK_TYPE_MAP[wtRaw];
    if (!wt) {
      issues.push({ severity: 'error', code: 'work_type_unknown', message: `Work type "${text(row['Work Type'])}" has no mapping; row skipped until mapped.`, ref });
      continue;
    }
    const date = dateCell(row['Date (optional)']);
    const description = text(row['Description']) ?? '';
    serviceRecords.push({
      naturalKey: `${assetKey}|${y}|${date ?? ''}|${wt}|${slugify(description).slice(0, 48)}`,
      assetKey,
      year: y,
      date,
      workType: wt,
      performedBy: text(row['Performed By']),
      description,
      cost: num(row['Cost (optional)']),
      sourceRef: `${opts.fileName} ${ref}`,
    });
  }

  // Duplicate natural keys inside one file
  for (const [list, label] of [[inspections, 'inspection'], [serviceRecords, 'service record']] as const) {
    const seen = new Set<string>();
    for (const r of list as { naturalKey: string; sourceRef: string }[]) {
      if (seen.has(r.naturalKey)) issues.push({ severity: 'warning', code: 'duplicate_in_file', message: `Duplicate ${label} in file (${r.naturalKey}); only the first is kept.`, ref: r.sourceRef });
      seen.add(r.naturalKey);
    }
  }
  // Resurface records that just repeat the Sites year are fine (max of both is used), note them.
  for (const s of serviceRecords.filter((r) => r.workType === 'resurface' || r.workType === 'replacement')) {
    const a = assets.find((x) => x.externalKey === s.assetKey);
    if (a && a.components[0]?.installedYear === s.year) notes.push(`${a.externalKey}: ${s.year} ${s.workType} is recorded in both Sites and Service History (consistent).`);
  }

  return {
    format: 'dfp-import/1',
    district: { slug: opts.districtSlug ?? slugify(districtName), name: districtName, state: null, synthetic: opts.synthetic ?? false },
    source: { fileName: opts.fileName, sha256: opts.sha256, kind: 'beynon-facility-matrix', notes },
    campuses,
    assets,
    inspections: dedupe(inspections),
    serviceRecords: dedupe(serviceRecords),
    issues,
  };
}

function dedupe<T extends { naturalKey: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((x) => (seen.has(x.naturalKey) ? false : (seen.add(x.naturalKey), true)));
}
