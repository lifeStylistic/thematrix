import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PlanResult } from '../engine/types';
import { COST_COLORS, money, moneyShort } from './format';

const axis = { fontSize: 11, fill: '#64748b' };
const tipFmt = (v: unknown) => money(typeof v === 'number' ? v : Number(v));

export function CostByYearChart({ result, onYear }: { result: PlanResult; onYear?: (y: number) => void }) {
  const data = result.years.map((y) => ({ year: y.year, Capital: y.capital, Maintenance: y.maintenance, Operating: y.operating, Allowances: y.allowance, unpriced: y.unpricedCount }));
  return (
    <figure>
      <figcaption className="sr-only">Expected cost by year and category, {result.startYear} to {result.endYear}</figcaption>
      <ResponsiveContainer width="100%" height={280}>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }} onClick={(e) => { const y = Number((e as { activeLabel?: unknown } | null)?.activeLabel); if (onYear && Number.isFinite(y)) onYear(y); }}>
          <CartesianGrid vertical={false} stroke="#e2e8f0" />
          <XAxis dataKey="year" tick={axis} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={axis} tickLine={false} axisLine={false} tickFormatter={(v: number) => moneyShort(v)} width={64} />
          <Tooltip formatter={tipFmt} cursor={{ fill: '#f1f5f9' }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar isAnimationActive={false} dataKey="Capital" stackId="c" fill={COST_COLORS.capital} />
          <Bar isAnimationActive={false} dataKey="Maintenance" stackId="c" fill={COST_COLORS.maintenance} />
          <Bar isAnimationActive={false} dataKey="Operating" stackId="c" fill={COST_COLORS.operating} />
          <Bar isAnimationActive={false} dataKey="Allowances" stackId="c" fill={COST_COLORS.allowance} radius={[2, 2, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </figure>
  );
}

export function ReserveChart({ result }: { result: PlanResult }) {
  const data = result.years.map((y) => ({ year: y.year, 'Ending reserve': y.reserveEnding, Shortfall: -y.shortfall, 'Debt service': y.debtService, 'Net rental': y.rentalNet }));
  return (
    <figure>
      <figcaption className="sr-only">Reserve balance, shortfalls, debt service and rental income by year</figcaption>
      <ResponsiveContainer width="100%" height={280}>
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#e2e8f0" />
          <XAxis dataKey="year" tick={axis} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={axis} tickLine={false} axisLine={false} tickFormatter={(v: number) => moneyShort(v)} width={64} />
          <Tooltip formatter={tipFmt} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <ReferenceLine y={0} stroke="#94a3b8" />
          <Bar isAnimationActive={false} dataKey="Shortfall" fill="#dc2626" />
          <Line isAnimationActive={false} type="monotone" dataKey="Ending reserve" stroke={COST_COLORS.capital} strokeWidth={2} dot={false} />
          <Line isAnimationActive={false} type="monotone" dataKey="Debt service" stroke="#c2410c" strokeDasharray="4 3" dot={false} />
          <Line isAnimationActive={false} type="monotone" dataKey="Net rental" stroke={COST_COLORS.maintenance} strokeDasharray="2 2" dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </figure>
  );
}

const SERIES = ['#145a7f', '#00a19a', '#c2410c', '#8a6fd1', '#c99a2e'];
export function CumulativeCompareChart({ runs }: { runs: { name: string; result: PlanResult }[] }) {
  const years = runs[0]?.result.years.map((y) => y.year) ?? [];
  const data = years.map((year, i) => Object.fromEntries([['year', year], ...runs.map((r) => [r.name, r.result.years[i]?.cumulative ?? null])]));
  return (
    <figure>
      <figcaption className="sr-only">Cumulative cost of ownership by scenario</figcaption>
      <ResponsiveContainer width="100%" height={300}>
        <LineChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#e2e8f0" />
          <XAxis dataKey="year" tick={axis} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={axis} tickLine={false} axisLine={false} tickFormatter={(v: number) => moneyShort(v)} width={64} />
          <Tooltip formatter={tipFmt} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {runs.map((r, i) => <Line isAnimationActive={false} key={r.name} type="monotone" dataKey={r.name} stroke={SERIES[i % SERIES.length]} strokeWidth={2} dot={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </figure>
  );
}
