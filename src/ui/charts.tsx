import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { PlanResult } from '../engine/types';
import { COST_COLORS, money, moneyShort } from './format';

const axis = { fontSize: 11, fill: '#575757' };
// Legend text stays in the text ink; the swatch beside it carries the series colour.
const legendFmt = (v: unknown) => <span style={{ color: '#262626' }}>{String(v)}</span>;
const tipFmt = (v: unknown) => money(typeof v === 'number' ? v : Number(v));

export function CostByYearChart({ result, onYear }: { result: PlanResult; onYear?: (y: number) => void }) {
  const data = result.years.map((y) => ({ year: y.year, Capital: y.capital, Maintenance: y.maintenance, Operating: y.operating, Allowances: y.allowance, unpriced: y.unpricedCount }));
  return (
    <figure>
      <figcaption className="sr-only">Expected cost by year and category, {result.startYear} to {result.endYear}</figcaption>
      <ResponsiveContainer width="100%" height={280}>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }} onClick={(e) => { const y = Number((e as { activeLabel?: unknown } | null)?.activeLabel); if (onYear && Number.isFinite(y)) onYear(y); }}>
          <CartesianGrid vertical={false} stroke="#ececec" />
          <XAxis dataKey="year" tick={axis} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={axis} tickLine={false} axisLine={false} tickFormatter={(v: number) => moneyShort(v)} width={64} />
          <Tooltip formatter={tipFmt} cursor={{ fill: '#f2f3f1' }} />
          <Legend wrapperStyle={{ fontSize: 12 }} formatter={legendFmt} />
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
          <CartesianGrid vertical={false} stroke="#ececec" />
          <XAxis dataKey="year" tick={axis} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={axis} tickLine={false} axisLine={false} tickFormatter={(v: number) => moneyShort(v)} width={64} />
          <Tooltip formatter={tipFmt} />
          <Legend wrapperStyle={{ fontSize: 12 }} formatter={legendFmt} />
          <ReferenceLine y={0} stroke="#9a9a9c" />
          <Bar isAnimationActive={false} dataKey="Shortfall" fill="#B20838" />
          <Line isAnimationActive={false} type="monotone" dataKey="Ending reserve" stroke="#1F6FD1" strokeWidth={2} dot={false} />
          <Line isAnimationActive={false} type="monotone" dataKey="Debt service" stroke="#313134" strokeDasharray="4 3" dot={false} />
          <Line isAnimationActive={false} type="monotone" dataKey="Net rental" stroke="#007E2D" strokeDasharray="2 2" dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </figure>
  );
}

// Same validated order as COST_COLORS, plus a fifth slot (all adjacent pairs pass the CVD check).
const SERIES = ['#B20838', '#1F6FD1', '#007E2D', '#8E5BC8', '#B8740F'];
export function CumulativeCompareChart({ runs }: { runs: { name: string; result: PlanResult }[] }) {
  const years = runs[0]?.result.years.map((y) => y.year) ?? [];
  const data = years.map((year, i) => Object.fromEntries([['year', year], ...runs.map((r) => [r.name, r.result.years[i]?.cumulative ?? null])]));
  return (
    <figure>
      <figcaption className="sr-only">Cumulative cost of ownership by scenario</figcaption>
      <ResponsiveContainer width="100%" height={300}>
        <LineChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#ececec" />
          <XAxis dataKey="year" tick={axis} tickLine={false} interval="preserveStartEnd" />
          <YAxis tick={axis} tickLine={false} axisLine={false} tickFormatter={(v: number) => moneyShort(v)} width={64} />
          <Tooltip formatter={tipFmt} />
          <Legend wrapperStyle={{ fontSize: 12 }} formatter={legendFmt} />
          {runs.map((r, i) => <Line isAnimationActive={false} key={r.name} type="monotone" dataKey={r.name} stroke={SERIES[i % SERIES.length]} strokeWidth={2} dot={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </figure>
  );
}
