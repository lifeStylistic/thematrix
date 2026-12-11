import { useEffect, useState } from 'react';
import type { AutoTakeoffJob, DistrictDetail } from '../../data/adapter';
import { IMAGERY_SOURCES } from '../../takeoff/auto/imagery';
import { Badge, Button, Card, ErrorBox, Field, inputCls, Loading, Notice } from '../kit';
import { useAsync, useSession } from '../session';

const STEP_LABEL: Record<string, string> = { locate: 'Finding the campus', imagery: 'Getting imagery', detect: 'Finding surfaces', fit: 'Measuring', verify: 'Checking', save: 'Saving', finished: 'Finished' };
const STATUS_TONE = { queued: 'slate', running: 'blue', waiting: 'amber', done: 'green', failed: 'red', skipped: 'slate', cancelled: 'slate' } as const;
const STATUS_LABEL = { queued: 'Queued', running: 'Running', waiting: 'Waiting', done: 'Done', failed: 'Failed', skipped: 'Skipped', cancelled: 'Cancelled' } as const;

/** Admin → Takeoffs → Automatic takeoff: request a server-side takeoff and follow it campus by campus. */
export function AutoTakeoffCard({ d }: { d: DistrictDetail }) {
  const { adapter } = useSession();
  const [tick, setTick] = useState(0);
  const status = useAsync(() => adapter.autoTakeoffStatus(d.id), [adapter, d.id, tick]);
  const [source, setSource] = useState('upload');
  const [area, setArea] = useState(() => d.name.replace(/\b(unified|school district|usd|isd|public schools|schools)\b.*$/i, '').trim());
  const [cap, setCap] = useState(50);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const active = status.data?.jobs.find((j) => j.status === 'queued' || j.status === 'running');
  // Follow a running job.
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => setTick((x) => x + 1), 15000);
    return () => clearTimeout(t);
  }, [active, status.data]);

  async function act(f: () => Promise<string>) {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'success', text: await f() }); setTick((x) => x + 1); } catch (e) { setMsg({ tone: 'error', text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  }

  const info = IMAGERY_SOURCES.find((s) => s.id === source);
  return (
    <Card title={<span>Automatic takeoff <Badge tone="violet">Trial</Badge></span>}>
      <p className="mb-3 text-sm text-slate-600">
        The site finds each campus, fetches licensed or uploaded imagery and measures it by itself. Results arrive as <strong>proposed</strong> quantities,
        and a person approves every surface. The measuring step is still being built: for now a request finds each campus and stores its imagery.
      </p>
      {status.loading && !status.data && <Loading />}
      {status.error && <ErrorBox error={status.error} onRetry={status.reload} />}
      {status.data?.liveOnly && <Notice tone="info">The automatic takeoff runs on the live site only, never in the demo.</Notice>}
      {status.data && !status.data.liveOnly && (
        <div className="space-y-4">
          {status.data.setupGaps.length > 0 && (
            <Notice tone="warn" title="Not set up on this deployment yet">
              The runner needs these server settings in Netlify: {status.data.setupGaps.join(', ')}.
            </Notice>
          )}
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Imagery" hint={info?.detail}>
              <select className={inputCls} value={source} onChange={(e) => setSource(e.target.value)}>
                {IMAGERY_SOURCES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </Field>
            <Field label="Towns the district covers" hint='Used to find each campus in OpenStreetMap, e.g. "Clovis; Fresno".'>
              <input className={inputCls} value={area} onChange={(e) => setArea(e.target.value)} />
            </Field>
            <Field label="Spending cap (USD)" hint="The takeoff pauses before it would go past this.">
              <input className={inputCls} type="number" min={0} max={5000} value={cap} onChange={(e) => setCap(Number(e.target.value))} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy || !!active || status.data.setupGaps.length > 0}
              onClick={() => act(async () => { const r = await adapter.requestAutoTakeoff({ districtId: d.id, campusIds: null, imagerySource: source, searchArea: area, spendCapUsd: cap }); return r.started ? 'Takeoff requested. Campuses update below as they run.' : 'Takeoff queued. It starts within 5 minutes.'; })}>
              Request takeoff
            </Button>
            {active && <Button disabled={busy} onClick={() => act(async () => { await adapter.cancelAutoTakeoff(active.id); return 'Takeoff cancelled.'; })}>Cancel</Button>}
            <Button disabled={busy} onClick={() => setTick((x) => x + 1)}>Refresh</Button>
          </div>
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
          {source === 'upload' && <ImageryUpload d={d} onDone={() => setTick((x) => x + 1)} />}
          {status.data.jobs.slice(0, 3).map((j) => <JobTable key={j.id} job={j} d={d} />)}
        </div>
      )}
    </Card>
  );
}

function JobTable({ job, d }: { job: AutoTakeoffJob; d: DistrictDetail }) {
  const name = (id: string) => d.campuses.find((c) => c.id === id)?.name ?? 'Campus';
  return (
    <div className="rounded-sm border border-line">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-fill px-3 py-2 text-sm">
        <strong>{new Date(job.createdAt).toLocaleString()}</strong>
        <Badge tone={STATUS_TONE[job.status]}>{STATUS_LABEL[job.status]}</Badge>
        <span className="text-slate-600">{IMAGERY_SOURCES.find((s) => s.id === job.imagerySource)?.label ?? job.imagerySource}, cost ${job.costUsd.toFixed(2)} of ${job.spendCapUsd} cap{job.requestedBy ? `, by ${job.requestedBy}` : ''}</span>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-slate-500"><tr><th className="px-3 py-1">Campus</th><th className="px-3 py-1">Status</th><th className="px-3 py-1">Step</th><th className="px-3 py-1">Imagery</th><th className="px-3 py-1">Note</th></tr></thead>
        <tbody>
          {[...job.campuses].sort((a, b) => name(a.campusId).localeCompare(name(b.campusId))).map((c) => (
            <tr key={c.id} className="border-t border-line align-top">
              <td className="px-3 py-1.5">{name(c.campusId)}</td>
              <td className="px-3 py-1.5"><Badge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Badge></td>
              <td className="px-3 py-1.5">{STEP_LABEL[c.step] ?? c.step}</td>
              <td className="px-3 py-1.5 text-xs text-slate-600">{c.imagery ? `${(c.imagery.gsdM * 100).toFixed(1)} cm/px${c.imagery.capturedOn ? `, ${c.imagery.capturedOn}` : ''}; ${c.imagery.attribution}` : ''}</td>
              <td className="px-3 py-1.5 text-xs text-slate-600">{c.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Upload a north-up orthophoto (from a county or the district) with its edge coordinates. */
function ImageryUpload({ d, onDone }: { d: DistrictDetail; onDone: () => void }) {
  const { adapter } = useSession();
  const [file, setFile] = useState<File | null>(null);
  const [edges, setEdges] = useState({ west: '', south: '', east: '', north: '' });
  const [capturedOn, setCapturedOn] = useState('');
  const [attribution, setAttribution] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const nums = Object.values(edges).map(Number);
  const ready = file && nums.every((n) => Number.isFinite(n) && n !== 0) && attribution.trim();

  async function save() {
    if (!file) return;
    setBusy(true); setMsg(null);
    try {
      const bmp = await createImageBitmap(file);
      await adapter.uploadTakeoffImagery(d.id, {
        file: { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), type: file.type },
        width: bmp.width, height: bmp.height,
        west: Number(edges.west), south: Number(edges.south), east: Number(edges.east), north: Number(edges.north),
        capturedOn: capturedOn || null, attribution: attribution.trim(),
      });
      setMsg({ tone: 'success', text: `${file.name} stored. Campuses it covers will use it.` });
      setFile(null); onDone();
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally { setBusy(false); }
  }

  return (
    <details className="rounded-sm border border-line px-3 py-2 text-sm">
      <summary className="cursor-pointer font-bold">Upload imagery for this district</summary>
      <p className="my-2 text-slate-600">
        A north-up PNG or JPEG in Web Mercator (EPSG:3857), such as a county orthophoto exported from QGIS, up to 25 MB. Give the longitude and latitude of its outer edges,
        the capture date and who owns the imagery. Use only imagery you are allowed to measure from.
      </p>
      <div className="grid gap-2 md:grid-cols-4">
        {(['west', 'south', 'east', 'north'] as const).map((k) => (
          <Field key={k} label={`${k[0]!.toUpperCase()}${k.slice(1)} edge`}>
            <input className={inputCls} inputMode="decimal" placeholder={k === 'west' || k === 'east' ? '-119.7012' : '36.8204'} value={edges[k]} onChange={(e) => setEdges({ ...edges, [k]: e.target.value })} />
          </Field>
        ))}
        <Field label="Captured on"><input className={inputCls} type="date" value={capturedOn} onChange={(e) => setCapturedOn(e.target.value)} /></Field>
        <Field label="Imagery owner (shown on every picture)"><input className={inputCls} value={attribution} placeholder="Fresno County, 2024" onChange={(e) => setAttribution(e.target.value)} /></Field>
        <Field label="Image file"><input type="file" accept="image/png,image/jpeg" aria-label="Image file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
      </div>
      <div className="mt-2"><Button disabled={!ready || busy} onClick={save}>Store imagery</Button></div>
      {msg && <div className="mt-2"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
    </details>
  );
}
