import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Asset, Quantity } from '../../engine/types';
import { sha256Hex } from '../../import/xlsx';
import { buildKitKml } from '../../takeoff/kit';
import { parseKml, readKmlFile } from '../../takeoff/kml';
import { matchOsm, OSM_ATTRIBUTION, OVERPASS_URL, overpassQuery, parseSearchArea, type OsmDistrictResult } from '../../takeoff/osm';
import { applyProposal, approveProposed, CATEGORY_LABELS, rejectProposed, runTakeoff, takeoffCsv, type TakeoffResult } from '../../takeoff/takeoff';
import type { DistrictDetail } from '../../data/adapter';
import { Badge, Button, Card, ErrorBox, Field, inputCls, Loading, Notice } from '../kit';
import { num, STATUS_LABEL } from '../format';
import { useAsync, useSession } from '../session';

const today = () => new Date().toISOString().slice(0, 10);
const MEAS_LABEL = { surveyed: 'Surveyed', imagery_measured: 'Measured from imagery', geometry_calculated: 'Calculated from measured outlines', estimated: 'Estimate (OpenStreetMap, unchecked)' } as const;

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
  if (districts.loading) return <Loading />;
  if (districts.error) return <ErrorBox error={districts.error} onRetry={districts.reload} />;
  return (
    <div className="space-y-4">
      <Card title="District-wide satellite takeoff">
        <p className="mb-3 text-sm text-slate-600">
          Measures every outdoor surface in a district from satellite imagery, campus by campus, using Google Earth. Download the kit, draw (or check) the outlines in Google Earth Pro,
          and upload the saved KMZ. Measured quantities are saved as <strong>proposed</strong>: they appear on each facility but price nothing until you approve them.
          Results are preliminary and imagery-derived, not construction-grade.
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
    </div>
  );
}

function DistrictTakeoff({ d, base, onSaved }: { d: DistrictDetail; base: string; onSaved: () => void }) {
  const { adapter } = useSession();
  const [area, setArea] = useState(() => d.name.replace(/\b(unified|school district|usd|isd|public schools|schools)\b.*$/i, '').trim());
  const [state, setState] = useState('California');
  const [osm, setOsm] = useState<OsmDistrictResult | null>(null);
  const [result, setResult] = useState<{ res: TakeoffResult; source: string } | null>(null);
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

  function show(res: TakeoffResult, source: string) {
    setResult({ res, source });
    setPick(new Set(res.assets.filter((a) => a.proposed.length).map((a) => a.assetId)));
  }

  const findOsm = () => run('osm', async () => {
    const sa = parseSearchArea(area, state.trim() || undefined);
    if (!sa) throw new Error('Enter town or city names separated by ";" (e.g. "Clovis; Fresno") or a box as south,west,north,east.');
    const r = await fetch(OVERPASS_URL, { method: 'POST', body: new URLSearchParams({ data: overpassQuery(sa) }) });
    if (!r.ok) throw new Error(`OpenStreetMap search failed (${r.status}). Try again in a minute, or use a smaller area.`);
    const m = matchOsm(d.campuses, await r.json());
    setOsm(m);
    const found = m.campuses.filter((c) => c.school).length;
    setMsg({ tone: found ? 'success' : 'warn', text: `Found ${found} of ${d.campuses.length} campuses and ${m.campuses.reduce((s, c) => s + c.surfaces.length, 0)} mapped surfaces in OpenStreetMap.` });
  });

  const kit = () => buildKitKml({ districtName: d.name, campuses: d.campuses, assets, osm, generatedOn: today() });

  const useOsmAsEstimate = () => {
    const res = runTakeoff({ district: { campuses: d.campuses, assets }, root: parseKml(kit()), sourceDocument: `OpenStreetMap (${OSM_ATTRIBUTION}), ${today()}`, method: 'OpenStreetMap geometry', measuredOn: today() });
    show(res, 'OpenStreetMap outlines (unchecked estimates)');
  };

  const onFile = (file: File) => run('file', async () => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha = (await sha256Hex(bytes)).slice(0, 12);
    const res = runTakeoff({ district: { campuses: d.campuses, assets }, root: readKmlFile(file.name, bytes), sourceDocument: `${file.name} (sha256 ${sha})`, method: 'Google Earth Pro polygons (KML)', measuredOn: today() });
    show(res, file.name);
  });

  const saveProposed = () => run('save', async () => {
    if (!result) return;
    let n = 0;
    for (const at of result.res.assets) {
      if (!pick.has(at.assetId) || !at.proposed.length) continue;
      const a = assets.find((x) => x.id === at.assetId)!;
      await adapter.updateAsset(d.id, applyProposal(a, at.proposed));
      n++;
    }
    setMsg({ tone: 'success', text: `Saved proposed quantities on ${n} surface${n === 1 ? '' : 's'}. They count only after approval below.` });
    setResult(null);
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
        <Card title="1. Find surfaces (optional)">
          <p className="mb-2 text-sm text-slate-600">Looks up every campus and its mapped tracks, fields and courts in OpenStreetMap, so the kit opens with pins and draft outlines. Drafts are estimates to check, not measurements.</p>
          <Field label="Towns or cities the district covers" hint='Separate with ";", or give a box as south,west,north,east.'>
            <input className={inputCls} value={area} onChange={(e) => setArea(e.target.value)} placeholder="Clovis; Fresno" />
          </Field>
          <Field label="State" hint="Keeps towns with the same name in other states out.">
            <input className={inputCls} value={state} onChange={(e) => setState(e.target.value)} />
          </Field>
          <Button className="mt-2" disabled={!!busy} onClick={findOsm}>{busy === 'osm' ? 'Searching…' : 'Find in OpenStreetMap'}</Button>
          {osm && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer">{osm.campuses.filter((c) => c.school).length} of {d.campuses.length} campuses found</summary>
              <ul className="mt-1 space-y-0.5">{osm.campuses.map((c) => <li key={c.campusId}>{c.campusName}: {c.school ? `${c.surfaces.length} surface${c.surfaces.length === 1 ? '' : 's'}` : <span className="text-amber-700">not found (search it in Google Earth)</span>}</li>)}</ul>
              <p className="mt-1 text-xs text-slate-500">{OSM_ATTRIBUTION}</p>
            </details>
          )}
          {osm && <Button className="mt-2" variant="ghost" onClick={useOsmAsEstimate}>Preview these outlines as estimates</Button>}
        </Card>
        <Card title="2. Measure in Google Earth">
          <p className="mb-2 text-sm text-slate-600">The kit has a folder for every campus and every surface in the planner{osm ? ', a pin to fly to each campus and the OpenStreetMap drafts' : ''}. Open it in Google Earth Pro, note the imagery date, draw or fix the outlines, then right-click the top folder → Save Place As → KMZ.</p>
          <Button onClick={() => download(`${fileBase}-takeoff-kit.kml`, kit(), 'application/vnd.google-earth.kml+xml')}>Download Google Earth kit (.kml)</Button>
          <ul className="mt-2 list-disc pl-5 text-xs text-slate-500">
            <li>Tracks: "Track outer edge" + "Track infield edge", plus "D-zone north/south" and "Runway".</li>
            <li>Turf: "Turf field". Courts: "Tennis courts x4".</li>
            <li>Exchange zones and striping: add "subset" so they are not added twice.</li>
          </ul>
        </Card>
        <Card title="3. Upload the measured KMZ">
          <p className="mb-2 text-sm text-slate-600">Read in your browser. Nothing is saved until you choose to.</p>
          <input type="file" accept=".kml,.kmz" className="text-sm" disabled={!!busy} onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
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
                    <td className="pr-2">{a.proposed.length ? a.proposed.map((q) => <div key={q.unit}><QuantityLine q={q} /></div>) : <span className="text-amber-700">nothing to add</span>}</td>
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
                </div>
                <div className="flex gap-2">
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
