import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CumulativeCompareChart } from '../charts';
import { Card, ErrorBox, Loading, Notice } from '../kit';
import { money } from '../format';
import { useSession } from '../session';
import { runLocal, useDistrict } from '../useDistrict';

const MAX = 5;

export function Compare() {
  const { slug = '' } = useParams();
  const { base } = useSession();
  const { data, error, loading, reload } = useDistrict(slug);
  const active = useMemo(() => data?.scenarios.filter((s) => !s.archived) ?? [], [data]);
  const [picked, setPicked] = useState<string[] | null>(null);
  const ids = picked ?? active.slice(0, MAX).map((s) => s.id);
  const runs = useMemo(() => (data ? active.filter((s) => ids.includes(s.id)).map((s) => ({ name: s.name, result: runLocal(data, s.body, s.id, s.name) })) : []), [data, active, ids]);
  if (loading && !data) return <Loading />;
  if (error) return <div className="p-6"><ErrorBox error={error} onRetry={reload} /></div>;
  if (!data) return null;

  const rows: [string, (r: (typeof runs)[number]['result']) => string, 'low' | 'high' | null][] = [
    ['30-year cost (expected)', (r) => money(r.totals.ownershipNominal.base), 'low'],
    ['Planning range', (r) => `${money(r.totals.ownershipNominal.low)} – ${money(r.totals.ownershipNominal.high)}`, null],
    ['In today’s dollars', (r) => money(r.totals.ownershipConstant), 'low'],
    ['Present value', (r) => money(r.totals.ownershipPresentValue), 'low'],
    ['Capital projects', (r) => money(r.totals.capital), null],
    ['Maintenance', (r) => money(r.totals.maintenance), null],
    ['Debt interest + fees', (r) => money(r.totals.debtInterest + r.totals.financingFees), 'low'],
    ['Net rental income', (r) => money(r.totals.rentalNet), 'high'],
    ['Funding counted', (r) => money(r.totals.fundingSources), null],
    ['Cumulative shortfall', (r) => money(r.totals.cumulativeShortfall), 'low'],
    ['First shortfall year', (r) => String(r.totals.firstShortfallYear ?? 'None'), null],
    ['Level contribution needed', (r) => (r.totals.requiredLevelContribution === null ? 'None' : `${money(r.totals.requiredLevelContribution)}/yr`), 'low'],
    ['Ending reserve', (r) => money(r.totals.endingReserve), 'high'],
    ['Debt owed after horizon', (r) => money(r.totals.outstandingDebtAfterHorizon), 'low'],
    ['Unpriced events', (r) => String(r.totals.unpricedCount), 'low'],
  ];
  const numeric = (s: string) => Number(s.replace(/[^0-9.-]/g, ''));

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-6">
      <nav className="text-sm text-slate-500"><Link className="text-brand-700 hover:underline" to={`${base}/d/${data.district.slug}`}>{data.district.name}</Link> / Compare</nav>
      <h1 className="text-2xl font-semibold">Compare scenarios</h1>
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="mb-1 w-full text-slate-600">Choose up to {MAX} saved scenarios</legend>
        {active.map((s) => (
          <label key={s.id} className="flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1">
            <input type="checkbox" checked={ids.includes(s.id)} disabled={!ids.includes(s.id) && ids.length >= MAX} onChange={(e) => setPicked(e.target.checked ? [...ids, s.id] : ids.filter((i) => i !== s.id))} />
            {s.name}
          </label>
        ))}
      </fieldset>
      {runs.length < 2 ? <Notice tone="info">Pick at least two scenarios.</Notice> : (
        <>
          {runs.some((r) => !r.result.totals.complete) && <Notice tone="warn">Some scenarios have unpriced work, so their totals are understated. Compare those rows with care.</Notice>}
          <Card title="Side by side">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead><tr className="text-left"><th className="py-2 pr-4 text-xs text-slate-500 uppercase">Measure</th>{runs.map((r) => <th key={r.name} className="pr-4 text-right font-semibold">{r.name}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map(([label, get, better]) => {
                    const vals = runs.map((r) => get(r.result));
                    const nums = vals.map(numeric).filter((n) => Number.isFinite(n));
                    const best = better && nums.length === vals.length ? (better === 'low' ? Math.min(...nums) : Math.max(...nums)) : null;
                    return (
                      <tr key={label}>
                        <th scope="row" className="py-1.5 pr-4 text-left font-normal text-slate-600">{label}</th>
                        {vals.map((v, i) => <td key={i} className={`pr-4 text-right tabular-nums ${best !== null && numeric(v) === best && new Set(nums).size > 1 ? 'font-semibold text-emerald-700' : ''}`}>{v}</td>)}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-500">Green marks the most favorable value where scenarios differ. All scenarios use price revision {data.book.revision}.</p>
          </Card>
          <Card title="Cumulative cost over 30 years"><CumulativeCompareChart runs={runs} /></Card>
        </>
      )}
    </div>
  );
}
