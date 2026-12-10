import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { AssetStatus } from '../../engine/types';
import type { SavedScenario } from '../../data/adapter';
import { Badge, Button, Card, ErrorBox, inputCls, Loading, Notice, Stat, StatusBadge } from '../kit';
import { CATEGORY_LABEL, dateOnly, dateTime, money, moneyShort } from '../format';
import { useSession } from '../session';
import { blankScenario, runLocal, useDistrict, type DistrictData } from '../useDistrict';

export function DistrictOverview() {
  const { slug = '' } = useParams();
  const { data, error, loading, reload } = useDistrict(slug);
  if (loading && !data) return <Loading />;
  if (error) return <div className="p-6"><ErrorBox error={error} onRetry={reload} /></div>;
  if (!data) return null;
  return <Overview data={data} reload={reload} />;
}

function Overview({ data, reload }: { data: DistrictData; reload: () => void }) {
  const { base, adapter, who } = useSession();
  const navigate = useNavigate();
  const { district, book, scenarios } = data;
  const active = scenarios.filter((s) => !s.archived);
  const baselineBody = active[0]?.body ?? blankScenario();
  const baseline = useMemo(() => runLocal(data, baselineBody, active[0]?.id ?? 'baseline', active[0]?.name ?? 'Baseline'), [data, baselineBody, active]);
  const statusById = new Map(baseline.assets.map((a) => [a.assetId, a]));
  const stale = baseline.assets.filter((a) => a.stale).length;
  const next5 = baseline.years.slice(0, 5).reduce((s, y) => s + y.total, 0);
  const top = [...baseline.assets].filter((a) => a.priorityRank !== null).sort((a, b) => a.priorityRank! - b.priorityRank!).slice(0, 5);
  const [showArchived, setShowArchived] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const newScenario = () => act(async () => {
    const s = await adapter.createScenario(district.id, `New scenario ${new Date().toLocaleDateString()}`, blankScenario());
    navigate(`${base}/d/${district.slug}/s/${s.id}`);
  });
  const duplicate = (s: SavedScenario) => act(() => adapter.createScenario(district.id, `${s.name} (copy)`, structuredClone(s.body)));

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold">{district.name}{district.synthetic && <Badge tone="violet">Synthetic</Badge>}</h1>
          <p className="text-sm text-slate-600">Price revision {book.revision}, published {dateOnly(book.publishedAt)}. Figures below use “{active[0]?.name ?? 'replace as due'}”.</p>
        </div>
        <div className="flex gap-2">
          {active.length >= 2 && <Link to={`${base}/d/${district.slug}/compare`} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50">Compare scenarios</Link>}
          <Button variant="primary" onClick={newScenario} disabled={busy}>New scenario</Button>
        </div>
      </div>
      {err && <ErrorBox error={err} />}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Campuses / surfaces" value={`${district.campuses.length} / ${district.assets.filter((a) => a.status === 'active').length}`} />
        <Stat label="Next 5 years of work" value={moneyShort(next5)} sub={`${baseline.startYear}–${baseline.startYear + 4}, expected, escalated`} />
        <Stat label="30-year cost of ownership" value={moneyShort(baseline.totals.ownershipNominal.base)} sub={`Range ${moneyShort(baseline.totals.ownershipNominal.low)} – ${moneyShort(baseline.totals.ownershipNominal.high)}`} />
        <Stat label="Inspections out of date" value={stale} tone={stale ? 'warn' : 'good'} sub="Older than the freshness limit, or never inspected" />
      </div>
      {!baseline.totals.complete && (
        <Notice tone="warn" title="Some planned work has no price yet">
          {baseline.totals.unpricedCount} planned events are missing an approved price or a measured quantity, so totals are understated. Open a facility to see what is missing.
        </Notice>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Scenarios" className="lg:col-span-2" actions={<label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived</label>}>
          {scenarios.length === 0 && <p className="text-sm text-slate-600">No scenarios yet. Start one to plan work, financing and rentals.</p>}
          <ul className="divide-y divide-slate-100">
            {scenarios.filter((s) => showArchived || !s.archived).map((s) => (
              <ScenarioRow key={s.id} s={s} currentRevision={book.revision} href={`${base}/d/${district.slug}/s/${s.id}`} busy={busy}
                onRename={(name) => act(() => adapter.renameScenario(s.id, name))}
                onDuplicate={() => duplicate(s)}
                onArchive={() => act(() => adapter.archiveScenario(s.id, !s.archived))}
                onDismiss={() => act(() => adapter.dismissNotice(s.id))} />
            ))}
          </ul>
        </Card>
        <Card title="Highest priority surfaces">
          <ol className="space-y-2 text-sm">
            {top.map((a) => (
              <li key={a.assetId} className="flex items-start gap-2">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-800 text-[11px] font-semibold text-white">{a.priorityRank}</span>
                <span>
                  <Link className="font-medium text-brand-700 hover:underline" to={`${base}/d/${district.slug}/f/${a.assetId}`}>{a.name}</Link>
                  <span className="block text-xs text-slate-500">{district.campuses.find((c) => c.id === a.campusId)?.name} · {a.condition ?? 'condition unknown'}{a.projectedRenewalYear ? ` · renewal ${a.projectedRenewalYear}` : ''}</span>
                </span>
              </li>
            ))}
            {top.length === 0 && <li className="text-slate-500">No priority scores yet.</li>}
          </ol>
        </Card>
      </div>

      {district.campuses.map((c) => {
        const assets = district.assets.filter((a) => a.campusId === c.id && a.status === 'active');
        if (!assets.length) return null;
        return (
          <Card key={c.id} title={<>{c.name}{district.campusAddresses[c.id] && <span className="ml-2 font-normal text-slate-500">{district.campusAddresses[c.id]}</span>}</>}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-sm">
                <thead className="text-left text-xs text-slate-500 uppercase">
                  <tr><th className="py-2 pr-3">Surface</th><th className="pr-3">Condition</th><th className="pr-3">Last inspected</th><th className="pr-3">Surfaced</th><th className="pr-3">Age / life</th><th className="pr-3">Remaining</th><th className="pr-3">Next renewal</th><th className="pr-3">Priority</th><th>Priced</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {assets.map((a) => <AssetRowView key={a.id} s={statusById.get(a.id)} href={`${base}/d/${district.slug}/f/${a.id}`} name={a.name} category={CATEGORY_LABEL[a.category]} />)}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}
      {who?.role === 'admin' && <p className="text-xs text-slate-500">Administrators can edit surfaces, inspections and service records from each facility page.</p>}
    </div>
  );
}

function AssetRowView({ s, href, name, category }: { s: AssetStatus | undefined; href: string; name: string; category: string }) {
  const condTone = { Good: 'green', Fair: 'amber', Poor: 'red', Critical: 'red' } as const;
  return (
    <tr>
      <td className="py-2 pr-3"><Link to={href} className="font-medium text-brand-700 hover:underline">{name}</Link><div className="text-xs text-slate-500">{category}</div></td>
      <td className="pr-3">{s?.condition ? <Badge tone={condTone[s.condition]}>{s.condition}</Badge> : <span className="text-slate-400">Unknown</span>}</td>
      <td className="pr-3">{dateOnly(s?.lastInspectedOn)} {s?.stale && <Badge tone="amber">Out of date</Badge>}</td>
      <td className="pr-3 tabular-nums">{s?.surfaceYear ?? '—'}</td>
      <td className="pr-3 tabular-nums">{s?.age ?? '—'} / {s?.expectedLife ?? '—'} {s && <StatusBadge status={s.lifeStatus} />}</td>
      <td className="pr-3 tabular-nums">{s?.remainingLife === null || s?.remainingLife === undefined ? '—' : s.remainingLife < 0 ? <span className="text-red-700">{-s.remainingLife} yrs past</span> : `${s.remainingLife} yrs`}</td>
      <td className="pr-3 tabular-nums">{s?.projectedRenewalYear ?? '—'}</td>
      <td className="pr-3 tabular-nums">{s?.priorityRank ? `#${s.priorityRank}` : '—'}</td>
      <td className="tabular-nums">{s ? `${Math.round(s.estimateCompleteness * 100)}%` : '—'}</td>
    </tr>
  );
}

function ScenarioRow({ s, href, currentRevision, busy, onRename, onDuplicate, onArchive, onDismiss }: { s: SavedScenario; href: string; currentRevision: number; busy: boolean; onRename: (n: string) => void; onDuplicate: () => void; onArchive: () => void; onDismiss: () => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(s.name);
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-3">
        {editing ? (
          <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onRename(name.trim()); setEditing(false); }}>
            <input aria-label="Scenario name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            <Button type="submit" variant="primary">Save</Button>
            <Button onClick={() => { setName(s.name); setEditing(false); }}>Cancel</Button>
          </form>
        ) : (
          <div className="min-w-0 flex-1">
            <Link to={href} className="font-medium text-brand-700 hover:underline">{s.name}</Link>
            {s.archived && <Badge>Archived</Badge>}
            <div className="text-xs text-slate-500">
              Saved {dateTime(s.updatedAt)}
              {s.lastCalc && <> · 30-yr {money(s.lastCalc.totals.ownership)} at revision {s.lastCalc.revision}{!s.lastCalc.totals.complete && ' (incomplete)'}</>}
            </div>
          </div>
        )}
        {!editing && (
          <div className="flex gap-1">
            <Button variant="ghost" onClick={() => setEditing(true)} disabled={busy}>Rename</Button>
            <Button variant="ghost" onClick={onDuplicate} disabled={busy}>Duplicate</Button>
            <Button variant="ghost" onClick={onArchive} disabled={busy}>{s.archived ? 'Restore' : 'Archive'}</Button>
          </div>
        )}
      </div>
      {s.calcNotice && (
        <div className="mt-2">
          <Notice tone="info" title={`Prices updated: revision ${s.calcNotice.fromRevision} → ${s.calcNotice.toRevision}`} actions={<Button onClick={onDismiss}>Dismiss</Button>}>
            Recalculated {dateTime(s.calcNotice.recalculatedAt)}. 30-year total moved from {money(s.calcNotice.previousTotal)} to {money(s.calcNotice.newTotal)}.
          </Notice>
        </div>
      )}
      {!s.calcNotice && s.lastCalc && s.lastCalc.revision !== currentRevision && (
        <p className="mt-1 text-xs text-amber-700">Last calculated with price revision {s.lastCalc.revision}; revision {currentRevision} is now published. Open it to see the new figures.</p>
      )}
    </li>
  );
}
