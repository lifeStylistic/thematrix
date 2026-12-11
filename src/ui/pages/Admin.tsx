import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { auditPlan } from '../../audit/checks';
import type { Role } from '../../data/adapter';
import type { ImportPreview } from '../../import/diff';
import { parseFacilityMatrix } from '../../import/facilityMatrix';
import { readXlsx, sha256Hex } from '../../import/xlsx';
import { importBundleSchema, priceBookContentSchema, validatePriceBook, type ImportBundle } from '../../schema';
import type { Product } from '../../engine/types';
import { Badge, Button, Card, ErrorBox, Field, inputCls, Loading, Notice, StatusBadge, Tabs } from '../kit';
import { CATEGORY_LABEL, dateTime } from '../format';
import { useAsync, useSession } from '../session';
import { blankScenario, runLocal } from '../useDistrict';
import { TakeoffsTab } from './Takeoffs';

type Tab = 'overview' | 'pricing' | 'catalog' | 'import' | 'takeoffs' | 'access' | 'log';

export function Admin() {
  const [tab, setTab] = useState<Tab>('overview');
  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-6">
      <h1 className="text-2xl font-semibold">Admin</h1>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'overview', label: 'Data audit' }, { id: 'pricing', label: 'Price revisions' }, { id: 'catalog', label: 'Products' }, { id: 'import', label: 'Import' }, { id: 'takeoffs', label: 'Takeoffs' }, { id: 'access', label: 'Access' }, { id: 'log', label: 'Activity' }]} />
      <div role="tabpanel" className="pt-2">
        {tab === 'overview' && <AuditTab />}
        {tab === 'pricing' && <PricingTab />}
        {tab === 'catalog' && <CatalogTab />}
        {tab === 'import' && <ImportTab />}
        {tab === 'takeoffs' && <TakeoffsTab />}
        {tab === 'access' && <AccessTab />}
        {tab === 'log' && <LogTab />}
      </div>
    </div>
  );
}

function AuditTab() {
  const { adapter, base } = useSession();
  const { data, error, loading, reload } = useAsync(async () => {
    const [ds, book] = await Promise.all([adapter.listDistricts(), adapter.loadPublishedPriceBook()]);
    return Promise.all(ds.map(async (d) => {
      const district = await adapter.loadDistrict(d.slug);
      const scenarios = await adapter.listScenarios(district.id);
      const s = scenarios.find((x) => !x.archived);
      const result = runLocal({ district, book, scenarios }, s?.body ?? blankScenario(), s?.id, s?.name);
      return { d, report: auditPlan(book, district, result), assetName: (id?: string) => district.assets.find((a) => a.id === id)?.name };
    }));
  }, [adapter]);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      {data?.map(({ d, report }) => (
        <Card key={d.id} title={<span className="flex items-center gap-2"><Link className="text-brand-700 hover:underline" to={`${base}/d/${d.slug}`}>{d.name}</Link>{d.synthetic && <Badge tone="violet">Synthetic</Badge>}</span>}
          actions={<span className="flex gap-2 text-xs"><Badge tone="red">{report.counts.error} errors</Badge><Badge tone="amber">{report.counts.warning} warnings</Badge><Badge>{report.counts.info} notes</Badge></span>}>
          <p className="mb-2 text-sm text-slate-600">{report.complete ? 'Every planned event is priced.' : 'Some planned work is unpriced.'} Checksum {report.checksum}.</p>
          <ul className="max-h-80 space-y-1 overflow-auto text-sm">
            {report.findings.map((f, i) => <li key={i} className={f.severity === 'error' ? 'text-red-800' : f.severity === 'warning' ? 'text-amber-900' : 'text-slate-600'}><span className="mr-1 text-xs uppercase text-slate-400">{f.area}</span>{f.message}</li>)}
          </ul>
        </Card>
      ))}
    </div>
  );
}

function PricingTab() {
  const { adapter } = useSession();
  const { data, error, loading, reload } = useAsync(() => adapter.listPriceBooks(), [adapter]);
  const catalog = useAsync(() => adapter.listCatalog(), [adapter]);
  const [editing, setEditing] = useState<{ id: string | null; text: string; notes: string } | null>(null);
  const [summary, setSummary] = useState('');
  const [msg, setMsg] = useState<{ tone: 'error' | 'success' | 'warn'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const published = data?.find((p) => p.status === 'published');

  const check = (text: string): { ok: boolean; errors: string[] } => {
    try {
      const content = priceBookContentSchema.parse(JSON.parse(text));
      const errs = catalog.data ? validatePriceBook({ ...content, ...catalog.data } as never) : [];
      return { ok: errs.length === 0, errors: errs };
    } catch (e) {
      return { ok: false, errors: [e instanceof Error ? e.message.slice(0, 600) : String(e)] };
    }
  };
  const act = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ tone: 'success', text: await fn() });
      reload();
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Notice tone="info">Publishing makes a revision live for every district and recalculates every saved scenario. Districts see a notice with the old and new totals. Never enter prices that are not approved; leave them out and the planner shows the work as unpriced.</Notice>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Card title="Revisions" actions={published && <Button onClick={() => setEditing({ id: null, text: JSON.stringify(published.content, null, 2), notes: `Draft from revision ${published.revision}` })}>New draft from published</Button>}>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500 uppercase"><tr><th className="py-1">Revision</th><th>Status</th><th>Items</th><th>Published</th><th>Notes</th><th /></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {data?.map((p) => (
              <tr key={p.id}>
                <td className="py-1.5">{p.revision ?? 'Draft'}</td>
                <td><Badge tone={p.status === 'published' ? 'green' : p.status === 'draft' ? 'amber' : 'slate'}>{p.status}</Badge></td>
                <td>{p.content.items.length} prices · {p.content.bundleRules.length} bundle rules</td>
                <td>{dateTime(p.publishedAt)}</td>
                <td className="text-xs text-slate-600">{p.notes}{p.changeSummary && typeof p.changeSummary.summary === 'string' && ` · ${p.changeSummary.summary}`}</td>
                <td>{p.status === 'draft' && <Button variant="ghost" onClick={() => setEditing({ id: p.id, text: JSON.stringify(p.content, null, 2), notes: p.notes ?? '' })}>Edit</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {editing && (() => {
        const v = check(editing.text);
        return (
          <Card title={editing.id ? 'Edit draft' : 'New draft'} actions={<Button variant="ghost" onClick={() => setEditing(null)}>Close</Button>}>
            <Field label="Notes"><input className={inputCls} value={editing.notes} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} /></Field>
            <Field label="Price book content (JSON: base year, escalation, items, bundle rules, allowances, deferral rules)" hint="Each price item carries its unit, size bands with low/expected/high, base year, source date and source reference.">
              <textarea aria-label="Price book JSON" className={`${inputCls} h-96 font-mono text-xs`} spellCheck={false} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
            </Field>
            {v.ok ? <p className="mt-2 text-sm text-emerald-700">Valid. Every scope, product and size band checks out.</p> : <Notice tone="error" title="Fix before saving"><ul className="list-disc pl-5">{v.errors.map((e) => <li key={e}>{e}</li>)}</ul></Notice>}
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <Button disabled={!v.ok || busy} onClick={() => act(async () => { const id = await adapter.saveDraft(editing.id, priceBookContentSchema.parse(JSON.parse(editing.text)), editing.notes); setEditing({ ...editing, id }); return 'Draft saved.'; })}>Save draft</Button>
              {editing.id && (
                <>
                  <input aria-label="What changed" className={`${inputCls} max-w-sm`} placeholder="What changed (shown to districts)" value={summary} onChange={(e) => setSummary(e.target.value)} />
                  <Button variant="primary" disabled={!v.ok || busy || !summary.trim()} onClick={() => act(async () => { const r = await adapter.publishDraft(editing.id!, summary.trim()); setEditing(null); setSummary(''); return `Published revision ${r.revision}; recalculated ${r.recalculated} saved scenarios.`; })}>Publish</Button>
                </>
              )}
            </div>
          </Card>
        );
      })()}
    </div>
  );
}

function CatalogTab() {
  const { adapter } = useSession();
  const { data, error, loading, reload } = useAsync(() => adapter.listCatalog(), [adapter]);
  const [err, setErr] = useState<string | null>(null);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const save = async (p: Product) => {
    setErr(null);
    try {
      await adapter.saveProduct(p);
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="space-y-4">
      {err && <ErrorBox error={err} />}
      <Card title={`Products (${data?.products.length ?? 0})`}>
        <p className="mb-2 text-sm text-slate-600">Only products approved for future work can be chosen in scenarios. Life spans and services marked placeholder are shown that way to districts.</p>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500 uppercase"><tr><th className="py-1">Product</th><th>Surface</th><th>Components</th><th>Offer for future work</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {data?.products.map((p) => (
              <tr key={p.id}>
                <td className="py-1.5"><div className="font-medium">{p.name} <StatusBadge status={p.status} /></div><div className="text-xs text-slate-500">{p.manufacturer}</div></td>
                <td>{CATEGORY_LABEL[p.category]}</td>
                <td className="text-xs">{p.components.map((c) => `${c.label}: ${c.lifeYears ?? '?'} yrs`).join('; ') || '—'}</td>
                <td><label className="flex items-center gap-1.5"><input type="checkbox" checked={p.approvedForFutureWork} onChange={(e) => save({ ...p, approvedForFutureWork: e.target.checked })} /> Approved</label></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title={`Work scopes (${data?.scopes.length ?? 0})`}>
        <ul className="grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">{data?.scopes.map((s) => <li key={s.id}>{s.label} <span className="text-xs text-slate-500">· {s.costCategory} · {s.quantityUnit}{s.downtimeWeeks ? ` · ${s.downtimeWeeks} wk closure` : ''}</span></li>)}</ul>
      </Card>
    </div>
  );
}

function ImportTab() {
  const { adapter } = useSession();
  const [slug, setSlug] = useState('');
  const [districtName, setDistrictName] = useState('');
  const [bundle, setBundle] = useState<ImportBundle | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const issues = useMemo(() => bundle?.issues ?? [], [bundle]);

  async function onFile(file: File) {
    setMsg(null);
    setPreview(null);
    setBundle(null);
    if (!/\.xlsx$/i.test(file.name)) return setMsg({ tone: 'error', text: 'Choose an .xlsx workbook. Legacy .xls files must be saved as .xlsx first.' });
    if (!slug.trim()) return setMsg({ tone: 'error', text: 'Enter the district code (for example clovis-usd) first.' });
    setBusy(true);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const b = importBundleSchema.parse(parseFacilityMatrix(readXlsx(buf), { fileName: file.name, sha256: await sha256Hex(buf), districtSlug: slug.trim(), districtName: districtName.trim() || undefined }));
      setBundle(b);
      setPreview(await adapter.previewImport(b));
    } catch (e) {
      setMsg({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <Card title="Import a district facility workbook">
        <p className="mb-3 text-sm text-slate-600">The file is read in your browser and checked before anything is saved. Existing surfaces are matched and updated; blank cells never erase data; inspections and service records are only added, never overwritten.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="District code"><input className={inputCls} value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="clovis-usd" /></Field>
          <Field label="District name (new districts)"><input className={inputCls} value={districtName} onChange={(e) => setDistrictName(e.target.value)} /></Field>
          <Field label="Workbook (.xlsx)"><input type="file" accept=".xlsx" className="text-sm" disabled={busy} onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} /></Field>
        </div>
      </Card>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {issues.length > 0 && <Card title={`Source data issues (${issues.length})`}><ul className="max-h-60 list-disc space-y-1 overflow-auto pl-5 text-sm">{issues.map((i, n) => <li key={n}>{i.message}</li>)}</ul></Card>}
      {preview && bundle && (
        <Card title={`Preview: ${preview.district.name}${preview.district.isNew ? ' (new district)' : ''}`}>
          <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div><div className="font-medium">Campuses</div>{preview.campuses.added.length} new · {preview.campuses.changed.length} changed · {preview.campuses.unchanged} unchanged</div>
            <div><div className="font-medium">Surfaces</div>{preview.assets.added.length} new · {preview.assets.changed.length} changed · {preview.assets.unchanged} unchanged · {preview.assets.keptNotInFile.length} kept (not in file)</div>
            <div><div className="font-medium">Inspections</div>{preview.inspections.added.length} new · {preview.inspections.duplicates.length} duplicates · {preview.inspections.conflicts.length} conflicts</div>
            <div><div className="font-medium">Service records</div>{preview.serviceRecords.added.length} new · {preview.serviceRecords.duplicates.length} duplicates · {preview.serviceRecords.conflicts.length} conflicts</div>
          </div>
          {preview.assets.changed.length > 0 && (
            <details className="mt-3 text-sm"><summary className="cursor-pointer font-medium">Changed surfaces</summary>
              <ul className="mt-1 space-y-1">{preview.assets.changed.map((c) => <li key={c.key}>{c.key}: {c.changes.map((x) => `${x.field} ${JSON.stringify(x.from)} → ${JSON.stringify(x.to)}`).join('; ')}</li>)}</ul>
            </details>
          )}
          {(preview.inspections.conflicts.length > 0 || preview.serviceRecords.conflicts.length > 0) && <Notice tone="warn">Conflicting records keep the version already saved. Review them in the source file.</Notice>}
          <Button className="mt-3" variant="primary" disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              const r = await adapter.commitImport(bundle);
              setMsg({ tone: 'success', text: `Imported. ${JSON.stringify(r)}` });
              setPreview(null);
            } catch (e) {
              setMsg({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
            } finally {
              setBusy(false);
            }
          }}>Import these changes</Button>
        </Card>
      )}
    </div>
  );
}

function AccessTab() {
  const { adapter } = useSession();
  const { data, error, loading, reload } = useAsync(async () => ({ grants: await adapter.listAccess(), districts: await adapter.listDistricts() }), [adapter]);
  const [f, setF] = useState({ email: '', role: 'district' as Role, districtId: '', label: '' });
  const [err, setErr] = useState<string | null>(null);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const act = async (fn: () => Promise<void>) => {
    setErr(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="space-y-4">
      {err && <ErrorBox error={err} />}
      <Card title="Who can sign in">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500 uppercase"><tr><th className="py-1">Email</th><th>Role</th><th>District</th><th>Label</th><th>Signed in yet</th><th /></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {data?.grants.map((g) => (
              <tr key={g.email}>
                <td className="py-1.5">{g.email}</td><td>{g.role}</td><td>{data.districts.find((d) => d.id === g.districtId)?.name ?? '—'}</td><td>{g.label}</td><td>{g.linked ? 'Yes' : 'Not yet'}</td>
                <td><Button variant="danger" onClick={() => act(() => adapter.revokeAccess(g.email))}>Remove</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Give access">
        <form className="grid items-end gap-3 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); void act(async () => { await adapter.grantAccess(f.email.trim(), f.role, f.role === 'district' ? f.districtId || null : null, f.label.trim()); setF({ ...f, email: '', label: '' }); }); }}>
          <Field label="Email"><input type="email" required className={inputCls} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Role"><select className={inputCls} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}><option value="district">District user</option><option value="admin">Administrator</option></select></Field>
          <Field label="District"><select className={inputCls} value={f.districtId} disabled={f.role !== 'district'} required={f.role === 'district'} onChange={(e) => setF({ ...f, districtId: e.target.value })}><option value="">Choose…</option>{data?.districts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
          <Field label="Label"><input className={inputCls} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="e.g. Facilities director" /></Field>
          <Button type="submit" variant="primary">Give access</Button>
        </form>
        <p className="mt-2 text-xs text-slate-500">They sign in with “Email me a sign-in link” the first time, then set a password.</p>
      </Card>
    </div>
  );
}

function LogTab() {
  const { adapter } = useSession();
  const { data, error, loading, reload } = useAsync(() => adapter.auditLog(200), [adapter]);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  return (
    <Card title="Recent administrator activity">
      {data?.length === 0 && <p className="text-sm text-slate-500">Nothing yet.</p>}
      <ul className="divide-y divide-slate-100 text-sm">{data?.map((e, i) => <li key={i} className="py-1.5"><span className="text-slate-500">{dateTime(e.at)}</span> · {e.action.replace(/_/g, ' ')}{e.label && ` · ${e.label}`} <code className="text-xs text-slate-500">{JSON.stringify(e.detail)}</code></li>)}</ul>
    </Card>
  );
}
