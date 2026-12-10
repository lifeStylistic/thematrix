/**
 * Import preview: compares a validated ImportBundle with what the database already holds.
 * The same policy is enforced by the SQL commit function (dfp_commit_import):
 *  - Campuses/assets match on external keys. Non-blank file values update; blanks never erase.
 *  - Assets missing from the file are kept (never deleted).
 *  - Inspections and service records are append-only, matched on natural keys.
 *    Identical → duplicate (skipped). Same key, different content → conflict (existing kept).
 */
import type { ImportBundle } from '../schema';

export interface SnapshotAsset {
  externalKey: string;
  campusKey: string;
  name: string;
  category: string;
  existing: { manufacturer: string | null; productName: string | null; colors: string | null; texture: string | null };
  components: { key: string; installedYear: number | null; lifeYears: number | null }[];
  hasQuantities: boolean;
}

export interface ImportSnapshot {
  districtExists: boolean;
  campuses: { externalKey: string; name: string; address: string | null }[];
  assets: SnapshotAsset[];
  inspections: Record<string, string>; // naturalKey -> content fingerprint
  serviceRecords: Record<string, string>;
}

export interface FieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface ImportPreview {
  district: { slug: string; name: string; isNew: boolean };
  campuses: { added: string[]; changed: { key: string; changes: FieldChange[] }[]; unchanged: number };
  assets: { added: string[]; changed: { key: string; changes: FieldChange[] }[]; unchanged: number; keptNotInFile: string[] };
  inspections: { added: string[]; duplicates: string[]; conflicts: string[] };
  serviceRecords: { added: string[]; duplicates: string[]; conflicts: string[] };
  unresolved: { ref: string; reason: string }[];
  issues: ImportBundle['issues'];
  canCommit: boolean;
}

export function fingerprint(v: unknown): string {
  const s = JSON.stringify(v, Object.keys(v as object).sort());
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

export function inspectionFingerprint(i: ImportBundle['inspections'][number]): string {
  return fingerprint({ c: i.condition, s: i.summary, r: i.recommendations, e: i.estimates.map((e) => [e.workType, e.amount]), p: i.priorityAdjust });
}

export function serviceFingerprint(s: ImportBundle['serviceRecords'][number]): string {
  return fingerprint({ d: s.description, c: s.cost, p: s.performedBy, t: s.workType });
}

/** Resolve "campus:*" keys (rows naming a site not in this file's Sites tab) against the DB. */
export function resolveAssetKey(key: string, bundle: ImportBundle, snap: ImportSnapshot): string | null {
  if (!key.endsWith(':*')) return key;
  const campus = key.slice(0, -2);
  const candidates = [...bundle.assets.filter((a) => a.campusKey === campus).map((a) => a.externalKey), ...snap.assets.filter((a) => a.campusKey === campus).map((a) => a.externalKey)];
  const uniq = [...new Set(candidates)];
  return uniq.length === 1 ? uniq[0]! : null;
}

export function previewImport(bundle: ImportBundle, snap: ImportSnapshot): ImportPreview {
  const p: ImportPreview = {
    district: { slug: bundle.district.slug, name: bundle.district.name, isNew: !snap.districtExists },
    campuses: { added: [], changed: [], unchanged: 0 },
    assets: { added: [], changed: [], unchanged: 0, keptNotInFile: [] },
    inspections: { added: [], duplicates: [], conflicts: [] },
    serviceRecords: { added: [], duplicates: [], conflicts: [] },
    unresolved: [],
    issues: bundle.issues,
    canCommit: true,
  };
  for (const c of bundle.campuses) {
    const cur = snap.campuses.find((x) => x.externalKey === c.externalKey);
    if (!cur) p.campuses.added.push(c.name);
    else {
      const ch: FieldChange[] = [];
      if (c.name !== cur.name) ch.push({ field: 'name', from: cur.name, to: c.name });
      if (c.address && c.address !== cur.address) ch.push({ field: 'address', from: cur.address, to: c.address });
      if (ch.length) p.campuses.changed.push({ key: c.externalKey, changes: ch });
      else p.campuses.unchanged++;
    }
  }
  for (const a of bundle.assets) {
    const cur = snap.assets.find((x) => x.externalKey === a.externalKey);
    if (!cur) {
      p.assets.added.push(a.externalKey);
      continue;
    }
    const ch: FieldChange[] = [];
    for (const f of ['manufacturer', 'productName', 'colors', 'texture'] as const) {
      if (a.existing[f] !== null && a.existing[f] !== cur.existing[f]) ch.push({ field: f, from: cur.existing[f], to: a.existing[f] });
    }
    for (const comp of a.components) {
      const cc = cur.components.find((x) => x.key === comp.key);
      if (comp.installedYear !== null && comp.installedYear !== cc?.installedYear) ch.push({ field: `${comp.key}.installedYear`, from: cc?.installedYear ?? null, to: comp.installedYear });
      if (comp.lifeYears !== null && comp.lifeYears !== cc?.lifeYears) ch.push({ field: `${comp.key}.lifeYears`, from: cc?.lifeYears ?? null, to: comp.lifeYears });
    }
    if (ch.length) p.assets.changed.push({ key: a.externalKey, changes: ch });
    else p.assets.unchanged++;
  }
  p.assets.keptNotInFile = snap.assets.filter((x) => !bundle.assets.some((a) => a.externalKey === x.externalKey)).map((x) => x.externalKey);

  const knownAsset = (k: string) => bundle.assets.some((a) => a.externalKey === k) || snap.assets.some((a) => a.externalKey === k);
  for (const i of bundle.inspections) {
    const key = resolveAssetKey(i.assetKey, bundle, snap);
    if (!key || !knownAsset(key)) {
      p.unresolved.push({ ref: i.sourceRef, reason: `No single facility matches "${i.assetKey}"` });
      continue;
    }
    const nk = i.naturalKey.replace(i.assetKey, key);
    const existing = snap.inspections[nk];
    if (existing === undefined) p.inspections.added.push(nk);
    else if (existing === inspectionFingerprint(i)) p.inspections.duplicates.push(nk);
    else p.inspections.conflicts.push(nk);
  }
  for (const s of bundle.serviceRecords) {
    const key = resolveAssetKey(s.assetKey, bundle, snap);
    if (!key || !knownAsset(key)) {
      p.unresolved.push({ ref: s.sourceRef, reason: `No single facility matches "${s.assetKey}"` });
      continue;
    }
    const nk = s.naturalKey.replace(s.assetKey, key);
    const existing = snap.serviceRecords[nk];
    if (existing === undefined) p.serviceRecords.added.push(nk);
    else if (existing === serviceFingerprint(s)) p.serviceRecords.duplicates.push(nk);
    else p.serviceRecords.conflicts.push(nk);
  }
  p.canCommit = !bundle.issues.some((i) => i.severity === 'error' && i.code === 'fatal');
  return p;
}

/** Rewrite wildcard asset keys to concrete ones before commit. */
export function resolveBundle(bundle: ImportBundle, snap: ImportSnapshot): ImportBundle {
  const fix = <T extends { assetKey: string; naturalKey: string }>(rows: T[]) =>
    rows.flatMap((r) => {
      const k = resolveAssetKey(r.assetKey, bundle, snap);
      return k ? [{ ...r, assetKey: k, naturalKey: r.naturalKey.replace(r.assetKey, k) }] : [];
    });
  return { ...bundle, inspections: fix(bundle.inspections), serviceRecords: fix(bundle.serviceRecords) };
}
