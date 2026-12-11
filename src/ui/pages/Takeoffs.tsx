import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Asset, Quantity, TakeoffImage } from '../../engine/types';
import { sha256Hex } from '../../import/xlsx';
import { buildKitKml } from '../../takeoff/kit';
import { parseKml, readKmlBundle, type KmzFiles } from '../../takeoff/kml';
import { fetchOverpass, matchOsm, OSM_ATTRIBUTION, overpassQuery, parseSearchArea, type OsmDistrictResult } from '../../takeoff/osm';
import { applyProposal, approveProposed, CATEGORY_LABELS, IMAGE_ATTRIBUTION, rejectProposed, runTakeoff, takeoffCsv, type TakeoffResult } from '../../takeoff/takeoff';
import { TAKEOFF_IMAGE_MAX_BYTES, type DistrictDetail } from '../../data/adapter';
import { Badge, Button, Card, ErrorBox, Field, inputCls, Loading, Notice } from '../kit';
import { num, STATUS_LABEL } from '../format';
import { useAsync, useSession } from '../session';
import { imagesOf, TakeoffImages } from '../takeoffImages';
import { AutoTakeoffCard } from './AutoTakeoff';

const today = () => new Date().toISOString().slice(0, 10);
const MEAS_LABEL = { surveyed: 'Surveyed', imagery_measured: 'Measured from imagery', geometry_calculated: 'Calculated from measured outlines', estimated: 'Estimate (OpenStreetMap, unchecked)' } as const;

/** The packed file for a picture's src (relative to the KML; "./" and "\\" tolerated). */
function fileFor(files: KmzFiles, src: string) {
  const k = src.replace(/\\/g, '/').replace(/^\.\//, '');
  let d = k;
  try { d = decodeURIComponent(k); } catch { /* keep as written */ }
  return files[k] ?? files[d] ?? null;
}

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A file picker that looks like a button (the bare browser input is easy to miss). */
function FileButton({ label, accept, disabled, onFile, variant = 'secondary' }: { label: string; accept: string; disabled?: boolean; onFile: (f: File) => void; variant?: 'primary' | 'secondary' }) {
  const v = variant === 'primary' ? 'bg-brand-700 text-white hover:bg-charcoal border-brand-700' : 'bg-white text-ink hover:bg-fill border-line';
  return (
    <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-sm border px-3 py-1.5 text-sm font-bold transition ${v} ${disabled ? 'pointer-events-none opacity-50' : ''}`}>
      {label}
      <input type="file" accept={accept} aria-label={label} className="sr-only" disabled={disabled} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
    </label>
  );
}

export function QuantityLine({ q }: { q: Quantity }) {
  const m = q.measurement;
  return (
    <span>
      {num(q.value)} {q.unit}{' '}
      {q.status === 'proposed' ? <Badge tone="blue">Proposed</Badge> : q.status === 'approved' ? null : <Badge>{STATUS_LABEL[q.status]}</Badge>}
      {m && <span className="ml-1 text-xs text-slate-500">{MEAS_LABEL[m.measurementStatus]}{m.imageryDate ? `, imagery ${m.imageryDate}` : ', imagery date not recorded'}</span>}
    </span>
  );
}

/** Admin → Takeoffs: district-wide satellite takeoff through Google Earth. */
export function TakeoffsTab() {
  const { adapter, base } = useSession();
  const districts = useAsync(() => adapter.listDistricts(), [adapter]);
  const [slug, setSlug] = useState('');
  const [tick, setTick] = useState(0);
  const district = useAsync(async () => (slug ? adapter.loadDistrict(slug) : null), [adapter, slug, tick]);
  // With one district there is nothing to choose: open it straight away.
  useEffect(() => { if (!slug && districts.data?.length === 1) setSlug(districts.data[0]!.slug); }, [slug, districts.data]);
  if (districts.loading) return <Loading />;
  if (districts.error) return <ErrorBox error={districts.error} onRetry={districts.reload} />;
  return (
    <div className="space-y-4">
      <Card title="District-wide satellite takeoff">
        <p className="mb-3 text-sm text-slate-600">
          Measures every outdoor track, field and court in a district automatically, campus by campus, from mapped outlines. Check or add surfaces in Google Earth only if you want to.
          Measured quantities are saved as <strong>proposed</strong>: they appear on each facility but price nothing until you approve them.
          Results are preliminary, not construction-grade.
        </p>
        <Field label="District">
          <select className={`${inputCls} max-w-sm`} value={slug} onChange={(e) => setSlug(e.target.value)}>
            <option value="">Choose a district…</option>
            {districts.data?.map((d) => <option key={d.id} value={d.slug}>{d.name}{d.synthetic ? ' (synthetic demo)' : ''}</option>)}
          </select>
        </Field>
      </Card>
      {district.loading && slug && <Loading />}
      {district.error && <ErrorBox error={district.error} onRetry={district.reload} />}
      {district.data && <DistrictTakeoff key={district.data.id} d={district.data} base={base} onSaved={() => setTick((t) => t + 1)} />}
      {district.data && <AutoTakeoffCard key={`auto-${district.data.id}`} d={district.data} />}
    </div>
  );
}

function DistrictTakeoff({ d, base, onSaved }: { d: DistrictDetail; base: string; onSaved: () => void }) {
  const { adapter } = useSession();
  const [area, setArea] = useState(() => d.name.replace(/\b(unified|school district|usd|isd|public schools|schools)\b.*$/i, '').trim());
  const [state, setState] = useState('California');
  const [osm, setOsm] = useState<OsmDistrictResult | null>(null);
  const [result, setResult] = useState<{ res: TakeoffResult; source: string; files: KmzFiles; previews: Record<string, string> } | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success' | 'warn'; text: string } | null>(null);
  const assets = d.assets.filter((a) => a.status !== 'retired');
  const awaiting = assets.filter((a) => a.quantities.some((q) => q.status === 'proposed'));
  const campusName = (id: string) => d.campuses.find((c) => c.id === id)?.name ?? '';
  const fileBase = d.slug;

  async function run<T>(label: string, f: () => Promise<T>) {
    setBusy(label); setMsg(null);
    try { return await f(); } catch (e) { setMsg({ tone: 'error', text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(null); }
  }

  function show(res: TakeoffResult, source: string, files: KmzFiles = {}) {
    if (result) for (const u of Object.values(result.previews)) URL.revokeObjectURL(u);
    const previews: Record<string, string> = {};
    for (const a of res.assets) for (const im of a.images) {
      const f = fileFor(files, im.src);
      if (f && !previews[im.src]) previews[im.src] = URL.createObjectURL(new Blob([new Uint8Array(f.bytes)], { type: f.type }));
    }
    setResult({ res, source, files, previews });
    setPick(new Set(res.assets.filter((a) => a.proposed.length).map((a) => a.assetId)));
  }

  const kit = (m: OsmDistrictResult | null = osm) => buildKitKml({ districtName: d.name, campuses: d.campuses, assets, osm: m, generatedOn: today() });

  const runAuto = () => run('osm', async () => {
    const sa = parseSearchArea(area, state.trim() || undefined);
    if (!sa) throw new Error('Enter town or city names separated by ";" (e.g. "Clovis; Fresno") or a box as south,west,north,east.');
    const { elements, server } = await fetchOverpass(overpassQuery(sa));
    const m = matchOsm(d.campuses, { elements: elements as never });
    setOsm(m);
    const res = runTakeoff({ district: { campuses: d.campuses, assets }, root: parseKml(kit(m)), sourceDocument: `OpenStreetMap via ${server} (${OSM_ATTRIBUTION}), ${today()}`, method: 'OpenStreetMap geometry', measuredOn: today() });
    show(res, 'automatic district takeoff');
    const found = m.campuses.filter((c) => c.school).length;
    setMsg({ tone: found ? 'success' : 'warn', text: `Found ${found} of ${d.campuses.length} campuses and measured ${res.rows.length} mapped surfaces. Review the table, then save.` });
  });

  const onFile = (file: File) => run('file', async () => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha = (await sha256Hex(bytes)).slice(0, 12);
    const { root, files } = readKmlBundle(file.name, bytes);
    const res = runTakeoff({ district: { campuses: d.campuses, assets }, root, sourceDocument: `${file.name} (sha256 ${sha})`, method: 'Google Earth polygons (KML)', measuredOn: today() });
    show(res, file.name, files);
    const missing = res.assets.flatMap((a) => a.images).filter((im) => !fileFor(files, im.src)).length;
    if (missing) setMsg({ tone: 'warn', text: `${missing} picture${missing === 1 ? ' is' : 's are'} referenced but not packed in the file, so ${missing === 1 ? 'it' : 'they'} will not be saved. Save from Google Earth as KMZ to include pictures.` });
  });

  const saveProposed = () => run('save', async () => {
    if (!result) return;
    let n = 0;
    let pics = 0;
    const skipped: string[] = [];
    for (const at of result.res.assets) {
      if (!pick.has(at.assetId) || !at.proposed.length) continue;
      const a = assets.find((x) => x.id === at.assetId)!;
      // Store the pictures first, then keep only the ones that were stored.
      const stored: TakeoffImage[] = [];
      for (const im of at.images) {
        const f = fileFor(result.files, im.src);
        if (!f) { skipped.push(`${at.campusName} · ${im.caption} (not in the file)`); continue; }
        try {
          stored.push({ ...im, src: await adapter.saveTakeoffImage(d.id, at.assetId, { name: im.src.split('/').pop() ?? im.src, bytes: f.bytes, type: f.type }) });
        } catch (e) { skipped.push(`${at.campusName} · ${e instanceof Error ? e.message : String(e)}`); }
      }
      pics += stored.length;
      const proposed = at.proposed.map((q) => (q.measurement ? { ...q, measurement: { ...q.measurement, images: stored.length ? stored : undefined } } : q));
      await adapter.updateAsset(d.id, applyProposal(a, proposed));
      n++;
    }
    setMsg({ tone: skipped.length ? 'warn' : 'success', text: `Saved proposed quantities on ${n} surface${n === 1 ? '' : 's'}${pics ? ` with ${pics} picture${pics === 1 ? '' : 's'}` : ''}. They count only after approval below.${skipped.length ? ` Pictures not saved: ${skipped.join('; ')}.` : ''}` });
    setResult(null);
    onSaved();
  });

  /** Attach a picture (3D or top-down) to a surface's proposed quantity, after it was saved. */
  const addPicture = (a: Asset, view: TakeoffImage['view'], file: File) => run('picture', async () => {
    if (file.size > TAKEOFF_IMAGE_MAX_BYTES) throw new Error(`That picture is ${(file.size / 1e6).toFixed(1)} MB; the limit is ${TAKEOFF_IMAGE_MAX_BYTES / 1e6} MB.`);
    const q = a.quantities.find((x) => x.status === 'proposed' && x.measurement);
    if (!q?.measurement) throw new Error('This surface has no proposed measurement to attach a picture to.');
    const src = await adapter.saveTakeoffImage(d.id, a.id, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), type: file.type || 'image/jpeg' });
    const image: TakeoffImage = { src, view, caption: view === '3d' ? '3D view' : 'Top-down view', imageryDate: q.measurement.imageryDate ?? null, attribution: IMAGE_ATTRIBUTION };
    const images = [...(q.measurement.images ?? []).filter((i) => i.src !== src), image];
    await adapter.updateAsset(d.id, { ...a, quantities: a.quantities.map((x) => (x === q ? { ...x, measurement: { ...q.measurement!, images } } : x)) });
    setMsg({ tone: 'success', text: `Added a ${view === '3d' ? '3D' : 'top-down'} picture to ${campusName(a.campusId)} · ${a.name}.` });
    onSaved();
  });

  const decide = (list: Asset[], ok: boolean) => run('approve', async () => {
    for (const a of list) await adapter.updateAsset(d.id, ok ? approveProposed(a) : rejectProposed(a));
    setMsg({ tone: 'success', text: `${ok ? 'Approved' : 'Rejected'} takeoff quantities on ${list.length} surface${list.length === 1 ? '' : 's'}.${ok ? ' Estimates now use them.' : ''}` });
    onSaved();
  });

  const measured = useMemo(() => assets.filter((a) => a.quantities.some((q) => q.status !== 'proposed')).length, [assets]);

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="1. Measure the whole district">
          <p className="mb-2 text-sm text-slate-600">One click finds every campus and measures its mapped tracks, fields and courts from OpenStreetMap outlines. No drawing needed. Results are estimates until checked against imagery and approved.</p>
          <Field label="Towns or cities the district covers" hint='Separate with ";", or give a box as south,west,north,east.'>
            <input className={inputCls} value={area} onChange={(e) => setArea(e.target.value)} placeholder="Clovis; Fresno" />
          </Field>
          <Field label="State" hint="Keeps towns with the same name in other states out.">
            <input className={inputCls} value={state} onChange={(e) => setState(e.target.value)} />
          </Field>
          <Button className="mt-2" variant="primary" disabled={!!busy} onClick={runAuto}>{busy === 'osm' ? 'Measuring every campus…' : 'Run district takeoff'}</Button>
          {osm && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer">{osm.campuses.filter((c) => c.school).length} of {d.campuses.length} campuses found</summary>
              <ul className="mt-1 space-y-0.5">{osm.campuses.map((c) => <li key={c.campusId}>{c.campusName}: {c.school ? `${c.surfaces.length} surface${c.surfaces.length === 1 ? '' : 's'}` : <span className="text-amber-700">not found (search it in Google Earth)</span>}</li>)}</ul>
              <p className="mt-1 text-xs text-slate-500">{OSM_ATTRIBUTION}</p>
            </details>
          )}
        </Card>
        <Card title="2. Optional: check in Google Earth">
          <p className="mb-2 text-sm text-slate-600">Opens every campus{osm ? ' with the measured outlines' : ''} in Google Earth Pro, a folder per campus and surface. Use it to check outlines against current imagery, or to add a surface that is not mapped; then save as KMZ and upload.</p>
          <Button onClick={() => download(`${fileBase}-takeoff-kit.kml`, kit(), 'application/vnd.google-earth.kml+xml')}>Download Google Earth kit (.kml)</Button>
          <ul className="mt-2 list-disc pl-5 text-xs text-slate-500">
            <li>Tracks: "Track outer edge" + "Track infield edge", plus "D-zone north/south" and "Runway".</li>
            <li>Turf: "Turf field". Courts: "Tennis courts x4".</li>
            <li>Exchange zones and striping: add "subset" so they are not added twice.</li>
          </ul>
        </Card>
        <Card title="3. Optional: upload a checked KMZ">
          <p className="mb-2 text-sm text-slate-600">Read in your browser. Nothing is saved until you choose to.</p>
          <FileButton label={busy === 'file' ? 'Reading…' : 'Upload KMZ or KML'} accept=".kml,.kmz" variant="primary" disabled={!!busy} onFile={onFile} />
          <p className="mt-2 text-xs text-slate-500">{measured} of {assets.length} surfaces have a quantity in use. {awaiting.length} awaiting approval.</p>
        </Card>
      </div>

      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      {result && (
        <Card title={`Takeoff from ${result.source}`} actions={<>
          <Button variant="ghost" onClick={() => download(`${fileBase}-takeoff.csv`, takeoffCsv(d.slug, result.res, d), 'text/csv')}>Download takeoff (.csv)</Button>
          <Button variant="primary" disabled={!!busy || pick.size === 0} onClick={saveProposed}>{busy === 'save' ? 'Saving…' : `Save ${pick.size} as proposed`}</Button>
        </>}>
          <p className="mb-2 text-sm text-slate-600">{result.res.rows.length} outlines · {result.res.assets.length} surfaces matched · {result.res.campusesMissing.length} campuses with no outlines. Preliminary, imagery-derived; not construction-grade.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-line text-left text-xs text-slate-500"><th className="py-1.5 pr-2"></th><th>Campus</th><th>Surface</th><th>Proposed</th><th>Made of</th><th>Current</th></tr></thead>
              <tbody>
                {result.res.assets.map((a) => (
                  <tr key={a.assetId} className="border-b border-line/60 align-top">
                    <td className="py-1.5 pr-2"><input type="checkbox" aria-label={`Use takeoff for ${a.campusName} ${a.assetName}`} disabled={!a.proposed.length} checked={pick.has(a.assetId)} onChange={(e) => { const s = new Set(pick); if (e.target.checked) s.add(a.assetId); else s.delete(a.assetId); setPick(s); }} /></td>
                    <td className="py-1.5 pr-2">{a.campusName}</td>
                    <td className="pr-2"><Link className="text-brand-700 hover:underline" to={`${base}/d/${d.slug}/f/${a.assetId}`}>{a.assetName}</Link></td>
                    <td className="pr-2">{a.proposed.length ? a.proposed.map((q) => <div key={q.unit}><QuantityLine q={q} /></div>) : <span className="text-amber-700">nothing to add</span>}
                      <TakeoffImages images={a.images} pending={result.previews} /></td>
                    <td className="pr-2 text-xs text-slate-600">{a.breakdown.map((b) => <div key={b.category}>{CATEGORY_LABELS[b.category]}: {num(b.areaSf)} SF ({b.polygons})</div>)}</td>
                    <td className="text-xs">{a.current.length ? a.current.map((q, i) => <div key={i}><QuantityLine q={q} /></div>) : <span className="text-slate-500">none</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.res.issues.length > 0 && (
            <details className="mt-3 text-sm" open={result.res.issues.some((i) => i.severity !== 'info')}>
              <summary className="cursor-pointer font-medium">Check before saving ({result.res.issues.length})</summary>
              <ul className="mt-1 max-h-64 list-disc space-y-0.5 overflow-auto pl-5">{result.res.issues.map((i, n) => <li key={n} className={i.severity === 'error' ? 'text-red-800' : i.severity === 'warning' ? 'text-amber-900' : 'text-slate-600'}>{i.message}</li>)}</ul>
            </details>
          )}
          {result.res.assetsMissing.length > 0 && (
            <details className="mt-2 text-sm"><summary className="cursor-pointer">Surfaces with no outline yet ({result.res.assetsMissing.length})</summary>
              <ul className="mt-1 list-disc pl-5">{result.res.assetsMissing.map((a) => <li key={a.assetId}>{a.campusName} · {a.assetName}</li>)}</ul>
            </details>
          )}
        </Card>
      )}

      <Card title={`Awaiting approval (${awaiting.length})`} actions={awaiting.length > 0 && <>
        <Button variant="danger" disabled={!!busy} onClick={() => decide(awaiting, false)}>Reject all</Button>
        <Button variant="primary" disabled={!!busy} onClick={() => decide(awaiting, true)}>Approve all</Button>
      </>}>
        {awaiting.length === 0 ? <p className="text-sm text-slate-500">No proposed quantities. Saved takeoffs appear here until you approve or reject them.</p> : (
          <ul className="divide-y divide-line text-sm">
            {awaiting.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <Link className="text-brand-700 hover:underline" to={`${base}/d/${d.slug}/f/${a.id}`}>{campusName(a.campusId)} · {a.name}</Link>
                  {a.quantities.filter((q) => q.status === 'proposed').map((q, i) => <div key={i}><QuantityLine q={q} /></div>)}
                  {a.quantities.filter((q) => q.status !== 'proposed' && a.quantities.some((p) => p.status === 'proposed' && p.unit === q.unit)).map((q, i) => <div key={`c${i}`} className="text-xs text-slate-500">Replaces: <QuantityLine q={q} /></div>)}
                  <TakeoffImages images={imagesOf(a.quantities, true)} />
                </div>
                <div className="flex flex-wrap gap-2">
                  <FileButton label="Add 3D picture" accept="image/jpeg,image/png,image/webp" disabled={!!busy} onFile={(f) => addPicture(a, '3d', f)} />
                  <FileButton label="Add top-down picture" accept="image/jpeg,image/png,image/webp" disabled={!!busy} onFile={(f) => addPicture(a, 'top_down', f)} />
                  <Button variant="ghost" disabled={!!busy} onClick={() => decide([a], false)}>Reject</Button>
                  <Button disabled={!!busy} onClick={() => decide([a], true)}>Approve</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
