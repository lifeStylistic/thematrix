import { useState } from 'react';
import type { FundingSource, Loan, PlanResult, PriceBook } from '../../engine/types';
import type { DistrictDetail } from '../../data/adapter';
import type { ScenarioBody } from '../../schema';
import { Badge, Button, Card, cx, Field, inputCls, Notice, NumberInput, StatusBadge } from '../kit';
import { CATEGORY_LABEL, money, pct } from '../format';

interface P {
  body: ScenarioBody;
  onChange: (b: ScenarioBody) => void;
  result: PlanResult;
  book: PriceBook;
  district: DistrictDetail;
}

const clone = <T,>(v: T): T => structuredClone(v);
const uid = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : String(Date.now()));

// ------------------------------------------------------------------ products

export function ProductsPanel({ body, onChange, book, district }: P) {
  const approved = book.products.filter((p) => p.approvedForFutureWork);
  return (
    <Card title="Products for future work">
      <p className="mb-3 text-sm text-slate-600">Choose which approved Tarkett Sports product goes in at each surface's next renewal. Existing products keep their recorded names. Excluding a surface removes it from this scenario.</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="text-left text-xs text-slate-500 uppercase"><tr><th className="py-1">Surface</th><th>Existing product</th><th>Next renewal installs</th><th>Include</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {district.assets.filter((a) => a.status === 'active').map((a) => {
              const plan = body.assetPlans[a.id];
              const options = approved.filter((p) => p.category === a.category);
              const set = (patch: Partial<NonNullable<typeof plan>>) => {
                const next = clone(body);
                next.assetPlans[a.id] = { overrides: [], ...next.assetPlans[a.id], ...patch };
                onChange(next);
              };
              return (
                <tr key={a.id} className={cx(plan?.excluded && 'opacity-60')}>
                  <td className="py-2"><div className="font-medium">{a.name}</div><div className="text-xs text-slate-500">{district.campuses.find((c) => c.id === a.campusId)?.name} · {CATEGORY_LABEL[a.category]}</div></td>
                  <td>{a.existing.productName ?? '—'}<div className="text-xs text-slate-500">{a.existing.manufacturer}</div></td>
                  <td>
                    <select aria-label={`Future product for ${a.name}`} className={inputCls} value={plan?.futureProductId ?? ''} onChange={(e) => set({ futureProductId: e.target.value || null })} disabled={!options.length}>
                      <option value="">{options.length ? 'Keep current / like-for-like' : 'No approved products for this surface yet'}</option>
                      {options.map((p) => <option key={p.id} value={p.id}>{p.name}{p.status !== 'approved' ? ` (${p.status})` : ''}</option>)}
                    </select>
                  </td>
                  <td><label className="flex items-center gap-1.5"><input type="checkbox" checked={!plan?.excluded} onChange={(e) => set({ excluded: !e.target.checked })} /> Plan</label></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {approved.map((p) => (
          <div key={p.id} className="rounded-md border border-slate-200 p-3 text-sm">
            <div className="flex items-center gap-2 font-medium">{p.name}<StatusBadge status={p.status} /></div>
            <div className="text-xs text-slate-500">{p.manufacturer} · {CATEGORY_LABEL[p.category]}</div>
            <ul className="mt-1 text-xs text-slate-600">{p.components.map((c) => <li key={c.key}>{c.label}: {c.lifeYears ? `${c.lifeYears}-year planning life` : 'life not set'} <StatusBadge status={c.lifeStatus} /></li>)}</ul>
          </div>
        ))}
        {approved.length === 0 && <Notice tone="info">No products are approved for future work in the current price revision yet.</Notice>}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ bundles

export function BundlesPanel({ body, onChange, result, book, district }: P) {
  const [ruleId, setRuleId] = useState(book.bundleRules[0]?.id ?? '');
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState('');
  const rule = book.bundleRules.find((r) => r.id === ruleId);
  const inBundle = new Set(body.bundles.flatMap((b) => b.eventKeys));
  const eligible = rule ? result.events.filter((e) => rule.eligibleScopeIds.includes(e.scopeId) && (!rule.eligibleProductIds || (e.productId && rule.eligibleProductIds.includes(e.productId))) && !inBundle.has(e.key)) : [];
  const assetName = (id: string) => district.assets.find((a) => a.id === id)?.name ?? id;
  const campusName = (id: string) => district.campuses.find((c) => c.id === id)?.name ?? id;

  if (!book.bundleRules.length) return <Card title="Bundled projects"><p className="text-sm text-slate-600">The current price revision has no multi-site contract rules, so projects are priced individually.</p></Card>;
  return (
    <div className="space-y-4">
      {body.bundles.map((b) => {
        const lines = result.lineItems.filter((l) => l.bundleId === b.id);
        const saving = -lines.filter((l) => l.kind === 'discount').reduce((s, l) => s + (l.amount?.base ?? 0), 0);
        const total = lines.reduce((s, l) => s + (l.amount?.base ?? 0), 0);
        const ws = result.warnings.filter((w) => w.message.includes(`"${b.name}"`) || (w.eventKey && b.eventKeys.includes(w.eventKey) && w.code.startsWith('bundle')));
        const r = book.bundleRules.find((x) => x.id === b.ruleId);
        const explanation = [...new Set(lines.flatMap((l) => l.explanation))];
        return (
          <Card key={b.id} title={b.name} actions={<Button variant="danger" onClick={() => onChange({ ...clone(body), bundles: body.bundles.filter((x) => x.id !== b.id) })}>Remove bundle</Button>}>
            <p className="text-sm text-slate-600">{r?.label ?? 'Contract rule no longer published'} · {b.eventKeys.length} projects · {money(total)} expected{saving > 0 && <> · <span className="font-medium text-emerald-700">saves {money(saving)}</span></>}</p>
            <ul className="mt-2 text-sm">
              {b.eventKeys.map((k) => {
                const ev = result.events.find((e) => e.key === k);
                return <li key={k}>{ev ? `${ev.year} · ${assetName(ev.assetId)} (${campusName(ev.campusId)})` : <span className="text-slate-500">Work no longer in the plan ({k})</span>}</li>;
              })}
            </ul>
            {explanation.length > 0 && <details className="mt-2 text-xs text-slate-600"><summary className="cursor-pointer">How the bundle was priced</summary><ul className="list-disc pl-5">{explanation.map((x) => <li key={x}>{x}</li>)}</ul></details>}
            {ws.map((w) => <p key={w.message} className="mt-1 text-xs text-amber-800">{w.message}</p>)}
          </Card>
        );
      })}

      <Card title="Bundle projects into one contract">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Contract rule" htmlFor="br"><select id="br" className={inputCls} value={ruleId} onChange={(e) => { setRuleId(e.target.value); setPicked([]); }}>{book.bundleRules.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></Field>
          <Field label="Bundle name" htmlFor="bn"><input id="bn" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder={rule?.label} /></Field>
        </div>
        {rule && (
          <p className="mt-2 text-xs text-slate-600">
            Projects must be {rule.maxSpanYears === 0 ? 'in the same year' : `within ${rule.maxSpanYears} year(s) of each other`}{rule.maxSites ? `, up to ${rule.maxSites} sites` : ''}.
            {rule.combineQuantityForSizeBand && ' Combined quantity sets the price band.'}
            {rule.volumeTiers.map((t) => ` ${pct(t.discountPct, 0)} off at ${t.minQty.toLocaleString()} ${rule.unit}+.`).join('')}
            {rule.sharedMobilization && ' One mobilization for the whole bundle.'}
            {!rule.allowStacking && ' Band savings and volume discounts do not stack; the better one applies.'}
            {rule.status !== 'approved' && <> <StatusBadge status={rule.status} /></>}
          </p>
        )}
        <fieldset className="mt-3">
          <legend className="text-sm font-medium">Eligible projects in this scenario</legend>
          {eligible.length === 0 && <p className="text-sm text-slate-500">No unbundled projects match this rule.</p>}
          <ul className="mt-1 grid gap-1 sm:grid-cols-2">
            {eligible.map((e) => (
              <li key={e.key}><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={picked.includes(e.key)} onChange={(x) => setPicked(x.target.checked ? [...picked, e.key] : picked.filter((k) => k !== e.key))} />{e.year} · {assetName(e.assetId)} <span className="text-xs text-slate-500">{campusName(e.campusId)}</span>{e.flags.includes('unpriced') && <Badge tone="amber">Unpriced</Badge>}</label></li>
            ))}
          </ul>
        </fieldset>
        <Button className="mt-3" variant="primary" disabled={picked.length < 2 || !rule} onClick={() => {
          onChange({ ...clone(body), bundles: [...body.bundles, { id: `b-${uid()}`, name: name.trim() || rule!.label, ruleId, eventKeys: picked }] });
          setPicked([]);
          setName('');
        }}>Create bundle ({picked.length})</Button>
        <p className="mt-2 text-xs text-slate-500">Pick at least two. If you later move a project out of the allowed window, the planner warns you and prices it on its own.</p>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ financing

export function FinancingPanel({ body, onChange, result }: P) {
  const f = body.financial;
  const set = (patch: Partial<ScenarioBody['financial']>) => onChange({ ...clone(body), financial: { ...clone(f), ...patch } });
  const setFs = (i: number, patch: Partial<FundingSource>) => set({ fundingSources: f.fundingSources.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const setLoan = (i: number, patch: Partial<Loan>) => set({ loans: f.loans.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const nn = (v: number | null, d = 0) => v ?? d;
  return (
    <div className="space-y-4">
      <Card title="Reserve and contributions">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Opening reserve" htmlFor="or"><NumberInput id="or" value={f.openingReserve} step={1000} onChange={(v) => set({ openingReserve: nn(v) })} /></Field>
          <Field label="Annual contribution" htmlFor="ac"><NumberInput id="ac" value={f.annualContribution} step={1000} min={0} onChange={(v) => set({ annualContribution: Math.max(0, nn(v)) })} /></Field>
          <Field label="Contribution growth" htmlFor="cg"><NumberInput id="cg" percent value={f.contributionGrowth} onChange={(v) => set({ contributionGrowth: nn(v) })} /></Field>
          <Field label="Reserve interest" htmlFor="rr"><NumberInput id="rr" percent value={f.reserveReturnRate} onChange={(v) => set({ reserveReturnRate: nn(v) })} /></Field>
          <Field label="General inflation" htmlFor="inf" hint="For constant-dollar figures"><NumberInput id="inf" percent value={f.inflationRate} onChange={(v) => set({ inflationRate: nn(v) })} /></Field>
          <Field label="Discount rate" htmlFor="dr" hint="For present value"><NumberInput id="dr" percent value={f.discountRate} onChange={(v) => set({ discountRate: nn(v) })} /></Field>
        </div>
        <p className="mt-3 text-sm text-slate-700">
          {result.totals.requiredLevelContribution !== null
            ? <>A level contribution of <strong>{money(result.totals.requiredLevelContribution)}</strong> a year (growing {pct(f.contributionGrowth)}) would avoid every shortfall{body.rental.enabled && f.applyRentalToReserve ? `; ${money(result.totals.requiredLevelContributionBeforeRental)} without rental income` : ''}.</>
            : 'No level contribution is needed to avoid shortfalls.'}
        </p>
      </Card>

      <Card title="Grants and other funding" actions={<Button onClick={() => set({ fundingSources: [...f.fundingSources, { id: `f-${uid()}`, label: 'New funding source', year: body.planningStartYear, amount: 0, status: 'assumed', include: false }] })}>Add funding</Button>}>
        {f.fundingSources.length === 0 && <p className="text-sm text-slate-500">None. Assumed or applied-for funding only counts when you tick “Count it”.</p>}
        {f.fundingSources.map((s, i) => (
          <div key={s.id} className="mb-3 grid items-end gap-2 sm:grid-cols-[1fr_6rem_9rem_9rem_auto_auto]">
            <Field label="Source"><input className={inputCls} value={s.label} onChange={(e) => setFs(i, { label: e.target.value })} /></Field>
            <Field label="Year"><NumberInput value={s.year} onChange={(v) => setFs(i, { year: nn(v, s.year) })} /></Field>
            <Field label="Amount"><NumberInput value={s.amount} step={1000} min={0} onChange={(v) => setFs(i, { amount: Math.max(0, nn(v)) })} /></Field>
            <Field label="Status"><select className={inputCls} value={s.status} onChange={(e) => setFs(i, { status: e.target.value as FundingSource['status'] })}>{['assumed', 'applied', 'awarded', 'received'].map((x) => <option key={x}>{x}</option>)}</select></Field>
            <label className="flex items-center gap-1.5 pb-2 text-sm"><input type="checkbox" checked={s.include || s.status === 'awarded' || s.status === 'received'} disabled={s.status === 'awarded' || s.status === 'received'} onChange={(e) => setFs(i, { include: e.target.checked })} /> Count it</label>
            <Button variant="ghost" className="mb-1" onClick={() => set({ fundingSources: f.fundingSources.filter((_, j) => j !== i) })}>Remove</Button>
          </div>
        ))}
      </Card>

      <Card title="Loans and bonds" actions={<Button onClick={() => set({ loans: [...f.loans, { id: `l-${uid()}`, label: 'New bond', kind: 'bond', year: body.planningStartYear, principal: 0, annualRate: 0.04, termYears: 20, feesPct: 0.01, balloonPct: 0 }] })}>Add loan or bond</Button>}>
        {f.loans.length === 0 && <p className="text-sm text-slate-500">None.</p>}
        {f.loans.map((l, i) => {
          const d = result.debt.find((x) => x.loanId === l.id);
          return (
            <div key={l.id} className="mb-4 rounded-md border border-slate-200 p-3">
              <div className="grid items-end gap-2 sm:grid-cols-4 lg:grid-cols-8">
                <div className="sm:col-span-2"><Field label="Name"><input className={inputCls} value={l.label} onChange={(e) => setLoan(i, { label: e.target.value })} /></Field></div>
                <Field label="Type"><select className={inputCls} value={l.kind} onChange={(e) => setLoan(i, { kind: e.target.value as Loan['kind'] })}><option value="bond">Bond</option><option value="loan">Loan</option></select></Field>
                <Field label="Year"><NumberInput value={l.year} onChange={(v) => setLoan(i, { year: nn(v, l.year) })} /></Field>
                <Field label="Principal"><NumberInput value={l.principal} step={10000} min={0} onChange={(v) => setLoan(i, { principal: Math.max(0, nn(v)) })} /></Field>
                <Field label="Rate"><NumberInput percent value={l.annualRate} onChange={(v) => setLoan(i, { annualRate: nn(v) })} /></Field>
                <Field label="Term (yrs)"><NumberInput value={l.termYears} min={1} max={40} onChange={(v) => setLoan(i, { termYears: Math.min(40, Math.max(1, Math.round(nn(v, 1)))) })} /></Field>
                <Field label="Fees"><NumberInput percent value={l.feesPct} onChange={(v) => setLoan(i, { feesPct: nn(v) })} /></Field>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                <label className="flex items-center gap-1.5">Balloon at maturity <span className="w-24"><NumberInput percent value={l.balloonPct} onChange={(v) => setLoan(i, { balloonPct: nn(v) })} /></span></label>
                {d && <span>Total interest {money(d.totalInterest)} · fees {money(d.fees)}{d.outstandingAfterHorizon > 0 && ` · ${money(d.outstandingAfterHorizon)} still owed after the planning horizon`}</span>}
                <Button variant="ghost" onClick={() => set({ loans: f.loans.filter((_, j) => j !== i) })}>Remove</Button>
              </div>
            </div>
          );
        })}
        <p className="text-xs text-slate-500">Financing terms here are your assumptions, not offers. Debt service is shown separately from the cost of the work.</p>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ rental

export function RentalPanel({ body, onChange, result, district }: P) {
  const r = body.rental;
  const set = (patch: Partial<ScenarioBody['rental']>) => onChange({ ...clone(body), rental: { ...clone(r), ...patch } });
  const setOv = (id: string, patch: Record<string, unknown>) => set({ profileOverrides: { ...r.profileOverrides, [id]: { ...r.profileOverrides[id], ...patch } } });
  return (
    <div className="space-y-4">
      <Card title="Facility rentals">
        <div className="flex flex-wrap items-center gap-6 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={r.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Include rental income</label>
          <label className="flex items-center gap-2">Case <select className={cx(inputCls, 'w-40')} value={r.case} onChange={(e) => set({ case: e.target.value as typeof r.case })} disabled={!r.enabled}><option value="conservative">Conservative</option><option value="base">Base</option><option value="optimistic">Optimistic</option></select></label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={body.financial.applyRentalToReserve} disabled={!r.enabled} onChange={(e) => onChange({ ...clone(body), financial: { ...clone(body.financial), applyRentalToReserve: e.target.checked } })} /> Put net rental income into the reserve</label>
        </div>
        <p className="mt-2 text-xs text-slate-500">Rentals happen only after school and team use. Hours are lost while a surface is closed for work. Costs already in the facility budget are left out so they are not counted twice.</p>
      </Card>
      {district.rentalProfiles.length === 0 && <Notice tone="info">No rental profiles are set up for this district yet.</Notice>}
      {district.rentalProfiles.map((p) => {
        const ov = r.profileOverrides[p.id] ?? {};
        const util = { ...p.utilization, ...(ov.utilization ?? {}) };
        const res = result.rental.find((x) => x.profileId === p.id);
        const gross = res?.rows.reduce((s, x) => s + x.gross, 0) ?? 0;
        const net = res?.rows.reduce((s, x) => s + x.net, 0) ?? 0;
        return (
          <Card key={p.id} title={<span className="flex items-center gap-2">{p.name}<StatusBadge status={p.status} /></span>}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <Field label="Hourly rate"><NumberInput value={ov.hourlyRate ?? p.hourlyRate} min={0} onChange={(v) => setOv(p.id, { hourlyRate: Math.max(0, v ?? p.hourlyRate) })} /></Field>
              {(['conservative', 'base', 'optimistic'] as const).map((k) => (
                <Field key={k} label={`${k[0]!.toUpperCase()}${k.slice(1)} use`}><NumberInput percent value={util[k]} onChange={(v) => setOv(p.id, { utilization: { ...util, [k]: Math.min(1, Math.max(0, v ?? 0)) } })} /></Field>
              ))}
              <Field label="Rate growth"><NumberInput percent value={ov.annualRateGrowth ?? p.annualRateGrowth} onChange={(v) => setOv(p.id, { annualRateGrowth: v ?? 0 })} /></Field>
            </div>
            <div className="mt-3 text-xs text-slate-600">{p.seasons.map((s) => `${s.label}: ${s.weeks} wks × ${s.rentableHoursPerWeek} rentable hrs`).join(' · ')} · closed {p.closureWeeks} wks/yr · assumptions as of {p.assumptionDate}</div>
            {r.enabled && res && (
              <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
                <div>30-year gross <div className="font-semibold tabular-nums">{money(gross)}</div></div>
                <div>30-year net of rental costs <div className="font-semibold tabular-nums">{money(net)}</div></div>
                <div>Use needed to cover costs <div className="font-semibold tabular-nums">{res.breakEvenUtilization === null ? 'Cannot break even' : pct(res.breakEvenUtilization)}</div></div>
              </div>
            )}
            {ov && Object.keys(ov).length > 0 && <Button variant="ghost" className="mt-2" onClick={() => { const o = { ...r.profileOverrides }; delete o[p.id]; set({ profileOverrides: o }); }}>Reset to district defaults</Button>}
          </Card>
        );
      })}
    </div>
  );
}
