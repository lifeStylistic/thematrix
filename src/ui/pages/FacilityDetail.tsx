import { useMemo, useState } from 'react';
import { imagesOf, TakeoffImages } from '../takeoffImages';
import { Link, useParams } from 'react-router-dom';
import type { Asset, Condition, Inspection, ServiceRecord, Unit, WorkType } from '../../engine/types';
import { Badge, Button, Card, ErrorBox, Field, inputCls, Loading, Notice, NumberInput, StatusBadge } from '../kit';
import { CATEGORY_LABEL, dateOnly, money, WORK_LABEL } from '../format';
import { useSession } from '../session';
import { approveProposed, rejectProposed } from '../../takeoff/takeoff';
import { QuantityLine } from './Takeoffs';
import { blankScenario, runLocal, useDistrict, type DistrictData } from '../useDistrict';

export function FacilityDetail() {
  const { slug = '', assetId = '' } = useParams();
  const { data, error, loading, reload } = useDistrict(slug);
  if (loading && !data) return <Loading />;
  if (error) return <div className="p-6"><ErrorBox error={error} onRetry={reload} /></div>;
  if (!data) return null;
  const asset = data.district.assets.find((a) => a.id === assetId);
  if (!asset) return <div className="p-6"><Notice tone="error">This surface was not found.</Notice></div>;
  return <Detail data={data} asset={asset} reload={reload} />;
}

function Detail({ data, asset, reload }: { data: DistrictData; asset: Asset; reload: () => void }) {
  const { base, who, adapter } = useSession();
  const { district, book } = data;
  const scenario = data.scenarios.find((s) => !s.archived);
  const result = useMemo(() => runLocal(data, scenario?.body ?? blankScenario(), scenario?.id, scenario?.name), [data, scenario]);
  const status = result.assets.find((a) => a.assetId === asset.id);
  const events = result.events.filter((e) => e.assetId === asset.id);
  const lines = result.lineItems.filter((l) => l.assetId === asset.id);
  const unpriced = result.unpriced.filter((u) => u.assetId === asset.id);
  const inspections = [...district.inspections.filter((i) => i.assetId === asset.id)].sort((a, b) => b.observedOn.localeCompare(a.observedOn));
  const services = [...district.serviceRecords.filter((s) => s.assetId === asset.id)].sort((a, b) => b.year - a.year);
  const campus = district.campuses.find((c) => c.id === asset.campusId);
  const mapped = book.products.find((p) => p.id === asset.existing.mappedProductId);
  const files = district.files.filter((f) => f.assetId === asset.id);
  const isAdmin = who?.role === 'admin';
  const scopeLabel = (id: string) => book.scopes.find((s) => s.id === id)?.label ?? id;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
      <nav className="text-sm text-slate-500"><Link className="text-brand-700 hover:underline" to={`${base}/d/${district.slug}`}>{district.name}</Link> / {campus?.name}</nav>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{asset.name}</h1>
          <p className="text-sm text-slate-600">{CATEGORY_LABEL[asset.category]} · {campus?.name}{asset.status === 'retired' && ' · retired'}</p>
        </div>
        {status && (
          <div className="flex flex-wrap gap-2 text-sm">
            {status.condition && <Badge tone={status.condition === 'Good' ? 'green' : status.condition === 'Fair' ? 'amber' : 'red'}>{status.condition}</Badge>}
            {status.stale && <Badge tone="amber">Inspection out of date</Badge>}
            {status.priorityRank && <Badge tone="blue">Priority #{status.priorityRank}</Badge>}
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Surface">
          <dl className="grid grid-cols-[10rem_1fr] gap-y-2 text-sm">
            <dt className="text-slate-500">Quantities</dt>
            <dd>
              {asset.quantities.length ? asset.quantities.map((q, i) => <div key={i}><QuantityLine q={q} /></div>) : <span className="text-amber-700">Not measured yet, so work here cannot be priced</span>}
              {asset.quantities.some((q) => q.status === 'proposed') && (
                <div className="mt-1 text-xs text-slate-600">
                  A satellite takeoff proposed this quantity. It is not used in any estimate until an administrator approves it.
                  {isAdmin && <span className="ml-2 inline-flex gap-2"><Button variant="ghost" onClick={async () => { await adapter.updateAsset(district.id, rejectProposed(asset)); reload(); }}>Reject</Button><Button onClick={async () => { await adapter.updateAsset(district.id, approveProposed(asset)); reload(); }}>Approve takeoff</Button></span>}
                </div>
              )}
              <TakeoffImages images={imagesOf(asset.quantities)} />
            </dd>
            <dt className="text-slate-500">Existing product</dt>
            <dd>{asset.existing.productName ?? '—'}{asset.existing.manufacturer && <span className="text-slate-500"> by {asset.existing.manufacturer}</span>}<div className="text-xs text-slate-500">As recorded in the district's files; never renamed.</div></dd>
            <dt className="text-slate-500">Catalog match</dt>
            <dd>{mapped && asset.existing.mappingApproved ? mapped.name : <span className="text-slate-500">No approved match{mapped ? ` (proposed: ${mapped.name})` : ''}</span>}</dd>
            <dt className="text-slate-500">Last repair</dt><dd>{status?.lastRepairYear ?? '—'}</dd>
            <dt className="text-slate-500">Last wash & restripe</dt><dd>{status?.lastWashRestripeYear ?? '—'}</dd>
          </dl>
          {files.length > 0 && (
            <ul className="mt-4 space-y-1 text-sm">{files.map((f) => <li key={f.id}>{f.url ? <a className="text-brand-700 underline" href={f.url} target="_blank" rel="noreferrer">{f.caption ?? f.kind}</a> : (f.caption ?? f.kind)}</li>)}</ul>
          )}
        </Card>
        <Card title="Components and life">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500 uppercase"><tr><th className="py-1">Component</th><th>Installed</th><th>Life</th><th>Due</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {asset.components.map((c) => (
                <tr key={c.key}>
                  <td className="py-2">{c.label}</td>
                  <td className="tabular-nums">{c.installedYear ?? <span className="text-amber-700">unknown</span>}</td>
                  <td className="tabular-nums">{c.lifeYears ? `${c.lifeYears} yrs` : <span className="text-amber-700">unknown</span>} <StatusBadge status={c.lifeStatus} /></td>
                  <td className="tabular-nums">{c.installedYear && c.lifeYears ? c.installedYear + c.lifeYears : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {asset.components.some((c) => c.lifeStatus === 'placeholder') && <p className="mt-3 text-xs text-amber-700">Placeholder life spans are planning assumptions from the source file, not manufacturer requirements.</p>}
        </Card>
      </div>

      <Card title={`Planned work (${scenario ? `“${scenario.name}”` : 'replace as due'}, ${result.startYear}–${result.endYear})`}>
        {events.length === 0 ? <p className="text-sm text-slate-600">No work planned within the horizon.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs text-slate-500 uppercase"><tr><th className="py-1">Year</th><th>Work</th><th className="text-right">Expected cost</th><th>Notes</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {events.map((e) => {
                  const cost = lines.filter((l) => l.eventKey === e.key).reduce((s, l) => s + (l.amount?.base ?? 0), 0);
                  const isUnpriced = e.flags.includes('unpriced');
                  return (
                    <tr key={e.key}>
                      <td className="py-1.5 tabular-nums">{e.year}{e.year !== e.dueYear && <span className="text-xs text-slate-500"> (due {e.dueYear})</span>}</td>
                      <td>{e.label}<div className="text-xs text-slate-500">{scopeLabel(e.scopeId)}</div></td>
                      <td className="text-right tabular-nums">{isUnpriced ? <Badge tone="amber">Unpriced</Badge> : money(cost)}</td>
                      <td className="text-xs text-slate-500">{e.flags.filter((f) => f !== 'unpriced').map((f) => f.replace(/_/g, ' ')).join(', ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {unpriced.length > 0 && <Notice tone="warn" title="Why some work is unpriced"><ul className="list-disc pl-5">{[...new Set(unpriced.map((u) => u.reason))].map((r) => <li key={r}>{r}</li>)}</ul></Notice>}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Inspections">
          {inspections.length === 0 && <p className="text-sm text-slate-600">No inspections on file.</p>}
          <ul className="space-y-4">
            {inspections.map((i) => (
              <li key={i.id} className="text-sm">
                <div className="flex flex-wrap items-center gap-2 font-medium">{dateOnly(i.observedOn)}{i.condition && <Badge>{i.condition}</Badge>}{i.inspector && <span className="text-xs font-normal text-slate-500">{i.inspector}</span>}</div>
                <p className="mt-1 text-slate-700">{i.summary}</p>
                {i.recommendations && <p className="mt-1 text-slate-600"><span className="font-medium">Recommended:</span> {i.recommendations}</p>}
                {i.estimates.length > 0 && (
                  <div className="mt-1 text-xs text-slate-500">
                    {i.estimates.map((e, n) => <div key={n}>{e.label}: {e.amount === null ? 'not provided' : money(e.amount)} ({i.estimateBaseYear} dollars)</div>)}
                    <div className="italic">Historical inspection estimates, not current quotations.</div>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {isAdmin && <AddInspection asset={asset} districtId={district.id} onDone={reload} />}
        </Card>
        <Card title="Service history">
          {services.length === 0 && <p className="text-sm text-slate-600">No service records on file.</p>}
          <ul className="divide-y divide-slate-100 text-sm">
            {services.map((s) => (
              <li key={s.id} className="py-2"><span className="font-medium tabular-nums">{s.year}</span> · {WORK_LABEL[s.workType]} — {s.description}{s.performedBy && <span className="text-slate-500"> ({s.performedBy})</span>}{s.cost !== null && <span className="text-slate-500"> · {money(s.cost)}</span>}</li>
            ))}
          </ul>
          {isAdmin && <AddService asset={asset} districtId={district.id} onDone={reload} />}
        </Card>
      </div>
      {isAdmin && <EditAsset asset={asset} districtId={district.id} onDone={reload} />}
    </div>
  );
}

function useSubmit(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, run };
}

function AddInspection({ asset, districtId, onDone }: { asset: Asset; districtId: string; onDone: () => void }) {
  const { adapter } = useSession();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ observedOn: new Date().toISOString().slice(0, 10), inspector: '', condition: '' as Condition | '', summary: '', recommendations: '' });
  const { busy, err, run } = useSubmit(() => { setOpen(false); onDone(); });
  if (!open) return <Button className="mt-4" onClick={() => setOpen(true)}>Add inspection</Button>;
  return (
    <form className="mt-4 space-y-3 rounded-md border border-slate-200 p-3" onSubmit={(e) => { e.preventDefault(); void run(() => adapter.addInspection(districtId, { assetId: asset.id, observedOn: f.observedOn, inspector: f.inspector || null, condition: f.condition || null, summary: f.summary, recommendations: f.recommendations, estimates: [], estimateBaseYear: Number(f.observedOn.slice(0, 4)), priorityAdjust: 0 } satisfies Omit<Inspection, 'id'>)); }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Date" htmlFor="io"><input id="io" type="date" className={inputCls} required value={f.observedOn} onChange={(e) => setF({ ...f, observedOn: e.target.value })} /></Field>
        <Field label="Inspector" htmlFor="ii"><input id="ii" className={inputCls} value={f.inspector} onChange={(e) => setF({ ...f, inspector: e.target.value })} /></Field>
        <Field label="Condition" htmlFor="ic"><select id="ic" className={inputCls} value={f.condition} onChange={(e) => setF({ ...f, condition: e.target.value as Condition | '' })}><option value="">Not rated</option>{['Good', 'Fair', 'Poor', 'Critical'].map((c) => <option key={c}>{c}</option>)}</select></Field>
      </div>
      <Field label="Summary" htmlFor="is"><textarea id="is" className={inputCls} required rows={2} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></Field>
      <Field label="Recommendations" htmlFor="ir"><textarea id="ir" className={inputCls} rows={2} value={f.recommendations} onChange={(e) => setF({ ...f, recommendations: e.target.value })} /></Field>
      {err && <ErrorBox error={err} />}
      <div className="flex gap-2"><Button variant="primary" type="submit" disabled={busy}>Save inspection</Button><Button onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}

function AddService({ asset, districtId, onDone }: { asset: Asset; districtId: string; onDone: () => void }) {
  const { adapter } = useSession();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ year: new Date().getFullYear(), workType: 'repair' as WorkType, performedBy: '', description: '', cost: null as number | null });
  const { busy, err, run } = useSubmit(() => { setOpen(false); onDone(); });
  if (!open) return <Button className="mt-4" onClick={() => setOpen(true)}>Add service record</Button>;
  return (
    <form className="mt-4 space-y-3 rounded-md border border-slate-200 p-3" onSubmit={(e) => { e.preventDefault(); void run(() => adapter.addServiceRecord(districtId, { assetId: asset.id, year: f.year, date: null, workType: f.workType, performedBy: f.performedBy || null, description: f.description, cost: f.cost } satisfies Omit<ServiceRecord, 'id'>)); }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Year" htmlFor="sy"><NumberInput id="sy" value={f.year} onChange={(v) => setF({ ...f, year: v ?? f.year })} /></Field>
        <Field label="Work" htmlFor="sw"><select id="sw" className={inputCls} value={f.workType} onChange={(e) => setF({ ...f, workType: e.target.value as WorkType })}>{Object.entries(WORK_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Cost (blank if unknown)" htmlFor="sc"><NumberInput id="sc" value={f.cost} onChange={(v) => setF({ ...f, cost: v })} /></Field>
      </div>
      <Field label="Performed by" htmlFor="sp"><input id="sp" className={inputCls} value={f.performedBy} onChange={(e) => setF({ ...f, performedBy: e.target.value })} /></Field>
      <Field label="Description" htmlFor="sd"><input id="sd" className={inputCls} required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      {err && <ErrorBox error={err} />}
      <div className="flex gap-2"><Button variant="primary" type="submit" disabled={busy}>Save record</Button><Button onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}

function EditAsset({ asset, districtId, onDone }: { asset: Asset; districtId: string; onDone: () => void }) {
  const { adapter } = useSession();
  const [a, setA] = useState<Asset>(() => structuredClone(asset));
  const { busy, err, run } = useSubmit(onDone);
  const units: Unit[] = ['SF', 'SY', 'LF', 'EA', 'LS'];
  return (
    <Card title="Edit surface (administrators)">
      <div className="space-y-4 text-sm">
        <div>
          <div className="mb-1 font-medium">Quantities</div>
          {a.quantities.map((q, i) => (
            <div key={i} className="mb-2 flex items-center gap-2">
              <div className="w-40"><NumberInput ariaLabel="Quantity" value={q.value} onChange={(v) => { const qs = [...a.quantities]; if (v !== null && v > 0) qs[i] = { ...q, value: v, status: 'approved' }; setA({ ...a, quantities: qs }); }} /></div>
              <select aria-label="Unit" className={`${inputCls} w-24`} value={q.unit} onChange={(e) => { const qs = [...a.quantities]; qs[i] = { ...q, unit: e.target.value as Unit }; setA({ ...a, quantities: qs }); }}>{units.map((u) => <option key={u}>{u}</option>)}</select>
              <StatusBadge status={q.status} />
              <Button variant="ghost" onClick={() => setA({ ...a, quantities: a.quantities.filter((_, j) => j !== i) })}>Remove</Button>
            </div>
          ))}
          <Button variant="ghost" onClick={() => setA({ ...a, quantities: [...a.quantities, { value: 1, unit: 'SF', status: 'approved', sourceRef: 'Entered by administrator' }] })}>Add measured quantity</Button>
        </div>
        <div>
          <div className="mb-1 font-medium">Components</div>
          {a.components.map((c, i) => (
            <div key={c.key} className="mb-2 grid items-center gap-2 sm:grid-cols-[12rem_8rem_8rem_auto]">
              <span>{c.label}</span>
              <NumberInput ariaLabel={`${c.label} installed year`} value={c.installedYear} onChange={(v) => { const cs = [...a.components]; cs[i] = { ...c, installedYear: v }; setA({ ...a, components: cs }); }} />
              <NumberInput ariaLabel={`${c.label} life years`} value={c.lifeYears} onChange={(v) => { const cs = [...a.components]; cs[i] = { ...c, lifeYears: v, lifeStatus: v === null ? 'unknown' : c.lifeStatus }; setA({ ...a, components: cs }); }} />
              <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={c.lifeStatus === 'approved'} onChange={(e) => { const cs = [...a.components]; cs[i] = { ...c, lifeStatus: e.target.checked ? 'approved' : 'placeholder' }; setA({ ...a, components: cs }); }} /> Life confirmed</label>
            </div>
          ))}
          <p className="text-xs text-slate-500">Columns: installed year, life in years. Leave blank when unknown; blank is never treated as zero.</p>
        </div>
        {err && <ErrorBox error={err} />}
        <div className="flex gap-2"><Button variant="primary" disabled={busy} onClick={() => run(() => adapter.updateAsset(districtId, a))}>Save surface</Button><Button onClick={() => setA(structuredClone(asset))}>Undo changes</Button></div>
      </div>
    </Card>
  );
}
