import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ConflictError, type SavedScenario } from '../../data/adapter';
import { lastCalcOf } from '../../data/demoAdapter';
import type { PlanResult } from '../../engine/types';
import type { ScenarioBody } from '../../schema';
import { downloadExcel, downloadPdf } from '../../export/download';
import { CostByYearChart, ReserveChart } from '../charts';
import { Badge, Button, Card, cx, ErrorBox, inputCls, Loading, Notice, NumberInput, Stat, Tabs } from '../kit';
import { dateOnly, dateTime, money, moneyShort } from '../format';
import { useSession } from '../session';
import { useDistrict, useLocalPlan, type DistrictData } from '../useDistrict';
import { Timeline } from '../scenario/Timeline';
import { BundlesPanel, FinancingPanel, ProductsPanel, RentalPanel } from '../scenario/Panels';

type Tab = 'results' | 'timeline' | 'products' | 'bundles' | 'financing' | 'rental';

export function ScenarioBuilder() {
  const { slug = '', scenarioId = '' } = useParams();
  const { data, error, loading, reload } = useDistrict(slug);
  if (loading && !data) return <Loading />;
  if (error) return <div className="p-6"><ErrorBox error={error} onRetry={reload} /></div>;
  if (!data) return null;
  const saved = data.scenarios.find((s) => s.id === scenarioId);
  if (!saved) return <div className="p-6"><Notice tone="error" title="Scenario not found">It may have been removed. <Link className="underline" to="..">Back</Link></Notice></div>;
  return <Builder key={saved.id + ':' + saved.version} data={data} saved={saved} reload={reload} />;
}

function Builder({ data, saved: initial, reload }: { data: DistrictData; saved: SavedScenario; reload: () => void }) {
  const { adapter, base } = useSession();
  const navigate = useNavigate();
  const [saved, setSaved] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [body, setBody] = useState<ScenarioBody>(() => structuredClone(initial.body));
  const [tab, setTab] = useState<Tab>('results');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dirty = name !== saved.name || JSON.stringify(body) !== JSON.stringify(saved.body);
  const { result, error: calcError } = useLocalPlan(data, body, saved.id, name);
  const { district, book } = data;

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const scopeLabel = useMemo(() => {
    const m = new Map(book.scopes.map((s) => [s.id, s.label]));
    return (id: string) => m.get(id) ?? id;
  }, [book]);

  async function run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(label);
    setErr(null);
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ConflictError) setConflict(true);
      else setErr(e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  const save = () => run('save', async () => {
    const next = await adapter.saveScenario(saved, name.trim() || saved.name, body);
    const calc = await adapter.authoritativeCalc(district.id, next.id, next.body, next.name);
    if (adapter.mode === 'demo') await adapter.recordCalc(next.id, lastCalcOf(calc.result, calc.calculatedAt));
    setSaved(next);
    setConflict(false);
    setToast(`Saved ${dateTime(new Date().toISOString())}`);
  });
  const saveAsCopy = () => run('copy', async () => {
    const s = await adapter.createScenario(district.id, `${name.trim() || saved.name} (copy)`, body);
    navigate(`${base}/d/${district.slug}/s/${s.id}`);
    reload();
  });
  const exportAs = (kind: 'pdf' | 'xlsx') => run(kind, async () => {
    // Exports always use the server's authoritative calculation (published prices, stored inputs).
    const calc = await adapter.authoritativeCalc(district.id, dirty ? null : saved.id, body, name);
    const input = { result: calc.result, district, book: { ...book, revision: calc.priceRevision, publishedAt: calc.publishedAt }, scenarioName: name, body, calculatedAt: calc.calculatedAt };
    if (kind === 'pdf') await downloadPdf(input);
    else await downloadExcel(input);
    if (result && calc.result.checksum !== result.checksum) setToast('Note: prices changed since this page loaded. The export uses the latest published revision; reload to see the same figures here.');
  });

  const priceChanged = saved.lastCalc && saved.lastCalc.revision !== book.revision;

  return (
    <div className="mx-auto max-w-[1400px] space-y-4 px-4 py-6">
      <nav className="text-sm text-slate-500"><Link className="text-brand-700 hover:underline" to={`${base}/d/${district.slug}`}>{district.name}</Link> / Scenario</nav>
      <div className="flex flex-wrap items-center gap-3">
        <input aria-label="Scenario name" className={cx(inputCls, 'max-w-md text-lg font-semibold')} value={name} onChange={(e) => setName(e.target.value)} />
        <label className="flex items-center gap-2 text-sm">Start year <span className="w-24"><NumberInput ariaLabel="Planning start year" value={body.planningStartYear} onChange={(v) => v && v >= 2000 && v <= 2100 && setBody({ ...body, planningStartYear: Math.round(v) })} /></span></label>
        {dirty ? <Badge tone="amber">Unsaved changes</Badge> : <span className="text-xs text-slate-500">Saved {dateTime(saved.updatedAt)}</span>}
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="primary" onClick={save} disabled={!!busy || !dirty}>{busy === 'save' ? 'Saving…' : 'Save'}</Button>
          <Button onClick={saveAsCopy} disabled={!!busy}>Save as copy</Button>
          {dirty && <Button variant="ghost" onClick={() => { setBody(structuredClone(saved.body)); setName(saved.name); }}>Discard changes</Button>}
          <Button onClick={() => exportAs('pdf')} disabled={!!busy}>{busy === 'pdf' ? 'Preparing…' : 'Board PDF'}</Button>
          <Button onClick={() => exportAs('xlsx')} disabled={!!busy}>{busy === 'xlsx' ? 'Preparing…' : 'Excel'}</Button>
        </div>
      </div>

      {toast && <Notice tone="success" actions={<Button variant="ghost" onClick={() => setToast(null)}>OK</Button>}>{toast}</Notice>}
      {err && <ErrorBox error={err} />}
      {conflict && (
        <Notice tone="warn" title="Someone else saved this scenario since you opened it" actions={<>
          <Button onClick={() => { setConflict(false); reload(); }}>Load their version (discard mine)</Button>
          <Button variant="primary" onClick={saveAsCopy}>Keep mine as a new scenario</Button>
        </>}>
          Your changes were not saved, so nothing was overwritten.
        </Notice>
      )}
      {saved.calcNotice && (
        <Notice tone="info" title={`Prices updated: revision ${saved.calcNotice.fromRevision} → ${saved.calcNotice.toRevision}`} actions={<Button onClick={() => run('dismiss', async () => { await adapter.dismissNotice(saved.id); setSaved({ ...saved, calcNotice: null }); })}>Dismiss</Button>}>
          This scenario was recalculated {dateTime(saved.calcNotice.recalculatedAt)}. The 30-year total moved from {money(saved.calcNotice.previousTotal)} to {money(saved.calcNotice.newTotal)}.
        </Notice>
      )}
      {!saved.calcNotice && priceChanged && <Notice tone="info">Figures use price revision {book.revision} (published {dateOnly(book.publishedAt)}). This scenario was last saved with revision {saved.lastCalc!.revision}.</Notice>}
      {calcError && <ErrorBox error={`The calculation could not run: ${calcError}`} />}

      <Tabs<Tab> value={tab} onChange={setTab} tabs={[
        { id: 'results', label: 'Results' }, { id: 'timeline', label: '30-year timeline' }, { id: 'products', label: 'Products' },
        { id: 'bundles', label: `Bundles${body.bundles.length ? ` (${body.bundles.length})` : ''}` }, { id: 'financing', label: 'Financing' }, { id: 'rental', label: 'Rentals' },
      ]} />

      {result && (
        <div role="tabpanel">
          {tab === 'results' && <Results result={result} scopeLabel={scopeLabel} onYear={() => setTab('timeline')} />}
          {tab === 'timeline' && <Timeline result={result} body={body} district={district} scopeLabel={scopeLabel} onChange={setBody} />}
          {tab === 'products' && <ProductsPanel body={body} onChange={setBody} result={result} book={book} district={district} />}
          {tab === 'bundles' && <BundlesPanel body={body} onChange={setBody} result={result} book={book} district={district} />}
          {tab === 'financing' && <FinancingPanel body={body} onChange={setBody} result={result} book={book} district={district} />}
          {tab === 'rental' && <RentalPanel body={body} onChange={setBody} result={result} book={book} district={district} />}
        </div>
      )}
      <p className="text-xs text-slate-500">Price revision {result?.priceRevision} · checksum {result?.checksum} · the same figures appear in exports made from the saved scenario.</p>
    </div>
  );
}

function Results({ result: r, scopeLabel, onYear }: { result: PlanResult; scopeLabel: (id: string) => string; onYear: (y: number) => void }) {
  const t = r.totals;
  const errors = r.warnings.filter((w) => w.severity !== 'info' && w.code !== 'incomplete_estimate');
  return (
    <div className="space-y-4 pt-4">
      {!t.complete && <Notice tone="warn" title="Incomplete estimate">{t.unpricedCount} planned events have no approved price or measured quantity. They are listed below and are not in any total, so the figures here are understated.</Notice>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="30-year cost of ownership" value={moneyShort(t.ownershipNominal.base)} sub={`Range ${moneyShort(t.ownershipNominal.low)} – ${moneyShort(t.ownershipNominal.high)} · ${moneyShort(t.ownershipConstant)} in today's dollars`} />
        <Stat label="Capital projects" value={moneyShort(t.capital)} sub={`Maintenance ${moneyShort(t.maintenance)} · allowances ${moneyShort(t.allowance)}`} />
        <Stat label="Shortfall" value={t.cumulativeShortfall > 0 ? moneyShort(t.cumulativeShortfall) : 'None'} tone={t.cumulativeShortfall > 0 ? 'bad' : 'good'} sub={t.firstShortfallYear ? `Starts ${t.firstShortfallYear}` : `Reserve ends at ${moneyShort(t.endingReserve)}`} />
        <Stat label="Contribution to avoid shortfalls" value={t.requiredLevelContribution === null ? 'None needed' : `${moneyShort(t.requiredLevelContribution)}/yr`} sub={t.rentalNet ? `Net rentals ${moneyShort(t.rentalNet)} over 30 years` : 'Rental income not included'} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Cost by year"><CostByYearChart result={r} onYear={onYear} /></Card>
        <Card title="Reserve, debt and rentals"><ReserveChart result={r} /></Card>
      </div>
      {(t.debtInterest > 0 || t.outstandingDebtAfterHorizon > 0) && <p className="text-sm text-slate-600">Debt interest {money(t.debtInterest)} and fees {money(t.financingFees)} over the horizon{t.outstandingDebtAfterHorizon > 0 ? `; ${money(t.outstandingDebtAfterHorizon)} is still owed after ${r.endYear}` : ''}.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Unpriced work (${r.unpriced.length})`}>
          {r.unpriced.length === 0 ? <p className="text-sm text-slate-600">Everything planned is priced.</p> : (
            <ul className="max-h-72 space-y-1 overflow-auto text-sm">{r.unpriced.map((u) => <li key={u.eventKey}><span className="tabular-nums">{u.year}</span> · {u.label} <span className="text-xs text-amber-800">({u.reason})</span></li>)}</ul>
          )}
        </Card>
        <Card title={`Things to check (${errors.length})`}>
          {errors.length === 0 ? <p className="text-sm text-slate-600">No warnings.</p> : (
            <ul className="max-h-72 space-y-1 overflow-auto text-sm">{errors.map((w) => <li key={w.code + w.message} className={w.severity === 'error' ? 'text-red-800' : 'text-amber-900'}>{w.message}</li>)}</ul>
          )}
        </Card>
      </div>
      <Card title="Capital projects in the next 10 years">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500 uppercase"><tr><th className="py-1">Year</th><th>Work</th><th className="text-right">Expected</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {r.events.filter((e) => e.costCategory === 'capital' && e.year < r.startYear + 10).map((e) => {
              const c = r.lineItems.filter((l) => l.eventKey === e.key).reduce((s, l) => s + (l.amount?.base ?? 0), 0);
              return <tr key={e.key}><td className="py-1.5 tabular-nums">{e.year}</td><td>{e.label}<span className="ml-1 text-xs text-slate-500">{scopeLabel(e.scopeId)}</span></td><td className="text-right tabular-nums">{e.flags.includes('unpriced') ? <Badge tone="amber">Unpriced</Badge> : money(c)}</td></tr>;
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
