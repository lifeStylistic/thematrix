import { useMemo, useState, type DragEvent } from 'react';
import type { CostCategory, PlanEvent, PlanResult, SurfaceCategory } from '../../engine/types';
import type { DistrictDetail } from '../../data/adapter';
import type { ScenarioBody } from '../../schema';
import { Badge, Button, Card, cx, inputCls } from '../kit';
import { CATEGORY_LABEL, COST_COLORS, money, moneyShort, WORK_LABEL } from '../format';
import { overrideOf, withOverride } from './body';

interface Props {
  result: PlanResult;
  body: ScenarioBody;
  district: DistrictDetail;
  scopeLabel: (id: string) => string;
  onChange: (b: ScenarioBody) => void;
}

const FLAG_TEXT: Record<string, string> = {
  backlog: 'Backlog', overdue: 'Overdue', deferred: 'Deferred past end of life', advanced: 'Done early', user_moved: 'Moved in this scenario',
  placeholder_life: 'Placeholder life span', unpriced: 'Unpriced', synthetic_price: 'Synthetic price', covered_by_replacement: 'Covered by replacement', inspection_estimate: 'From inspection',
};

export function Timeline({ result, body, district, scopeLabel, onChange }: Props) {
  const [campus, setCampus] = useState('all');
  const [category, setCategory] = useState<'all' | SurfaceCategory>('all');
  const [cost, setCost] = useState<'all' | CostCategory>('capital');
  const [selected, setSelected] = useState<string | null>(null);
  const [yearOpen, setYearOpen] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const years = result.years.map((y) => y.year);
  const yearTotals = new Map(result.years.map((y) => [y.year, y]));

  const assets = district.assets.filter((a) => a.status === 'active' && (campus === 'all' || a.campusId === campus) && (category === 'all' || a.category === category));
  const events = result.events.filter((e) => cost === 'all' || e.costCategory === cost);
  const byCell = useMemo(() => {
    const m = new Map<string, PlanEvent[]>();
    for (const e of events) {
      const k = `${e.assetId}|${e.year}`;
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    return m;
  }, [events]);
  const costOf = (key: string) => result.lineItems.filter((l) => l.eventKey === key).reduce((s, l) => s + (l.amount?.base ?? 0), 0);
  const sel = selected ? result.events.find((e) => e.key === selected) ?? null : null;

  const move = (ev: PlanEvent, year: number) => {
    if (year === ev.year) return;
    onChange(withOverride(body, ev.assetId, ev.key, year === ev.dueYear && !ev.flags.includes('backlog') ? null : { action: 'move', year }));
  };
  const onDrop = (assetId: string, year: number) => (e: DragEvent) => {
    e.preventDefault();
    setDragOver(null);
    const key = e.dataTransfer.getData('text/plain');
    const ev = result.events.find((x) => x.key === key);
    if (ev && ev.assetId === assetId) move(ev, year);
  };

  const skipped = Object.entries(body.assetPlans).flatMap(([assetId, p]) => p.overrides.filter((o) => o.action === 'skip').map((o) => ({ assetId, o })));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label>Campus <select className={cx(inputCls, 'mt-1 w-56')} value={campus} onChange={(e) => setCampus(e.target.value)}><option value="all">All campuses</option>{district.campuses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Surface <select className={cx(inputCls, 'mt-1 w-44')} value={category} onChange={(e) => setCategory(e.target.value as typeof category)}><option value="all">All surfaces</option>{Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Work <select className={cx(inputCls, 'mt-1 w-48')} value={cost} onChange={(e) => setCost(e.target.value as typeof cost)}><option value="capital">Capital projects</option><option value="maintenance">Maintenance</option><option value="operating">Operating</option><option value="all">All work</option></select></label>
        <p className="text-xs text-slate-500">Drag a project to another year, or select it and choose a year. Select a year heading to see every cost in that year.</p>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="table-fixed border-collapse text-xs" style={{ width: 224 + years.length * 88 }}>
          <colgroup><col style={{ width: 224 }} />{years.map((y) => <col key={y} style={{ width: 88 }} />)}</colgroup>
          <thead>
            <tr className="bg-slate-50">
              <th scope="col" className="sticky left-0 z-10 border-b border-r border-slate-200 bg-slate-50 px-3 py-2 text-left font-semibold">Surface</th>
              {years.map((y) => {
                const row = yearTotals.get(y)!;
                return (
                  <th key={y} scope="col" className="border-b border-slate-200 px-1 py-1 text-center font-medium">
                    <button type="button" onClick={() => setYearOpen(yearOpen === y ? null : y)} className={cx('w-full rounded px-1 py-0.5 hover:bg-brand-50', yearOpen === y && 'bg-brand-100')} aria-expanded={yearOpen === y}>
                      <div>{y}</div>
                      <div className={cx('tabular-nums font-normal', row.shortfall > 0 ? 'text-red-700' : 'text-slate-500')}>{row.total ? moneyShort(row.total) : '·'}</div>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {assets.map((a) => (
              <tr key={a.id} className="border-b border-slate-100">
                <th scope="row" className="sticky left-0 z-10 border-r border-slate-200 bg-white px-3 py-2 text-left font-normal">
                  <div className="font-medium text-slate-800">{a.name}</div>
                  <div className="text-slate-500">{district.campuses.find((c) => c.id === a.campusId)?.name}</div>
                </th>
                {years.map((y) => {
                  const cellKey = `${a.id}|${y}`;
                  const evs = byCell.get(cellKey) ?? [];
                  return (
                    <td key={y} className={cx('h-14 border-l border-slate-100 p-0.5 align-top', dragOver === cellKey && 'bg-accent-500/10')}
                      onDragOver={(e) => { e.preventDefault(); setDragOver(cellKey); }} onDragLeave={() => setDragOver(null)} onDrop={onDrop(a.id, y)}>
                      {evs.map((ev) => {
                        const unpriced = ev.flags.includes('unpriced');
                        return (
                          <button key={ev.key} type="button" draggable
                            onDragStart={(e) => { e.dataTransfer.setData('text/plain', ev.key); e.dataTransfer.effectAllowed = 'move'; }}
                            onClick={() => setSelected(ev.key === selected ? null : ev.key)}
                            title={scopeLabel(ev.scopeId)}
                            aria-label={`${ev.label}, ${ev.year}${unpriced ? ', unpriced' : `, ${money(costOf(ev.key))}`}`}
                            className={cx('mb-0.5 block w-full cursor-grab truncate rounded px-1 py-0.5 text-left text-[11px] leading-tight text-white', ev.key === selected && 'ring-2 ring-offset-1 ring-slate-900', unpriced && 'border border-dashed border-amber-500 !bg-amber-50 !text-amber-900', ev.flags.includes('user_moved') && 'italic')}
                            style={{ backgroundColor: COST_COLORS[ev.costCategory] }}>
                            {WORK_LABEL[ev.workType]}
                            <span className="block tabular-nums opacity-80">{unpriced ? 'unpriced' : moneyShort(costOf(ev.key))}</span>
                          </button>
                        );
                      })}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {sel && <EventPanel ev={sel} result={result} body={body} years={years} scopeLabel={scopeLabel} onClose={() => setSelected(null)} onChange={onChange} onMove={(y) => move(sel, y)} />}
      {yearOpen !== null && <YearPanel year={yearOpen} result={result} district={district} onClose={() => setYearOpen(null)} onPick={(k) => setSelected(k)} />}

      {skipped.length > 0 && (
        <Card title="Skipped work">
          <ul className="space-y-1 text-sm">
            {skipped.map(({ assetId, o }) => (
              <li key={o.eventKey} className="flex items-center gap-2">
                <span>{district.assets.find((a) => a.id === assetId)?.name}: {o.eventKey.split(':').slice(1).join(' · ')}</span>
                <Button variant="ghost" onClick={() => onChange(withOverride(body, assetId, o.eventKey, null))}>Restore</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function EventPanel({ ev, result, body, years, scopeLabel, onClose, onChange, onMove }: { ev: PlanEvent; result: PlanResult; body: ScenarioBody; years: number[]; scopeLabel: (id: string) => string; onClose: () => void; onChange: (b: ScenarioBody) => void; onMove: (y: number) => void }) {
  const lines = result.lineItems.filter((l) => l.eventKey === ev.key);
  const ov = overrideOf(body, ev.assetId, ev.key);
  const warn = result.warnings.filter((w) => w.eventKey === ev.key);
  const unpriced = result.unpriced.find((u) => u.eventKey === ev.key);
  return (
    <Card title={ev.label} actions={<Button variant="ghost" onClick={onClose}>Close</Button>}>
      <div className="grid gap-4 text-sm lg:grid-cols-[18rem_1fr]">
        <div className="space-y-3">
          <div className="text-slate-600">{scopeLabel(ev.scopeId)} · due {ev.dueYear}{ev.originalDueYear && ev.originalDueYear !== ev.dueYear ? ` (originally ${ev.originalDueYear})` : ''}</div>
          <label className="block">
            <span className="font-medium">Year of work</span>
            <select className={cx(inputCls, 'mt-1')} value={ev.year} onChange={(e) => onMove(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}{y === ev.dueYear ? ' (due)' : ''}</option>)}</select>
          </label>
          <div className="flex flex-wrap gap-2">
            {ov && <Button onClick={() => onChange(withOverride(body, ev.assetId, ev.key, null))}>Reset to due year</Button>}
            <Button variant="danger" onClick={() => { onChange(withOverride(body, ev.assetId, ev.key, { action: 'skip' })); onClose(); }}>Skip this work</Button>
          </div>
          <div className="flex flex-wrap gap-1">{ev.flags.map((f) => <Badge key={f} tone={f === 'unpriced' || f === 'deferred' || f === 'overdue' ? 'amber' : f === 'synthetic_price' ? 'violet' : 'slate'}>{FLAG_TEXT[f] ?? f}</Badge>)}</div>
          {ev.notes.map((n) => <p key={n} className="text-xs text-slate-600">{n}</p>)}
          {warn.map((w) => <p key={w.message} className="text-xs text-amber-800">{w.message}</p>)}
        </div>
        <div>
          {unpriced ? <p className="text-amber-800">Not priced: {unpriced.reason}.</p> : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500 uppercase"><tr><th className="py-1">Line</th><th className="text-right">Low</th><th className="text-right">Expected</th><th className="text-right">High</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td className="py-1.5">{l.label}{l.quantity !== null && <span className="text-slate-500"> · {Math.round(l.quantity).toLocaleString()} {l.unit}</span>}{l.explanation.length > 0 && <details className="text-xs text-slate-500"><summary className="cursor-pointer">How this was priced</summary><ul className="list-disc pl-4">{l.explanation.map((x) => <li key={x}>{x}</li>)}</ul></details>}</td>
                    <td className="text-right tabular-nums">{money(l.amount?.low)}</td>
                    <td className="text-right tabular-nums font-medium">{money(l.amount?.base)}</td>
                    <td className="text-right tabular-nums">{money(l.amount?.high)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Card>
  );
}

function YearPanel({ year, result, district, onClose, onPick }: { year: number; result: PlanResult; district: DistrictDetail; onClose: () => void; onPick: (k: string) => void }) {
  const row = result.years.find((y) => y.year === year)!;
  const lines = result.lineItems.filter((l) => l.year === year);
  const name = (id: string) => district.assets.find((a) => a.id === id)?.name ?? '';
  return (
    <Card title={`${year} in detail`} actions={<Button variant="ghost" onClick={onClose}>Close</Button>}>
      <div className="mb-3 grid gap-2 text-sm sm:grid-cols-4">
        <div>Work and allowances <div className="font-semibold tabular-nums">{money(row.total)}</div></div>
        <div>Debt service <div className="font-semibold tabular-nums">{money(row.debtService)}</div></div>
        <div>Net rental <div className="font-semibold tabular-nums">{money(row.rentalNet)}</div></div>
        <div>Reserve at year end <div className={cx('font-semibold tabular-nums', row.reserveEnding < 0 && 'text-red-700')}>{money(row.reserveEnding)}</div></div>
      </div>
      {row.unpricedCount > 0 && <p className="mb-2 text-xs text-amber-800">{row.unpricedCount} event(s) this year are unpriced and not in the total.</p>}
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-slate-500 uppercase"><tr><th className="py-1">Surface</th><th>Line</th><th className="text-right">Expected</th></tr></thead>
        <tbody className="divide-y divide-slate-100">
          {lines.map((l) => (
            <tr key={l.id}>
              <td className="py-1.5">{name(l.assetId)}</td>
              <td><button type="button" className="text-left text-brand-700 hover:underline" onClick={() => onPick(l.eventKey)}>{l.label}</button></td>
              <td className="text-right tabular-nums">{money(l.amount?.base)}</td>
            </tr>
          ))}
          {lines.length === 0 && <tr><td colSpan={3} className="py-2 text-slate-500">No priced work this year.</td></tr>}
        </tbody>
      </table>
    </Card>
  );
}
