import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { DataStatus } from '../engine/types';
import { STATUS_LABEL } from './format';

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({ variant = 'secondary', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const v: Record<Variant, string> = {
    primary: 'bg-brand-800 text-white hover:bg-brand-700 border-brand-800',
    secondary: 'bg-white text-slate-800 hover:bg-slate-50 border-slate-300',
    ghost: 'bg-transparent text-brand-700 hover:bg-brand-50 border-transparent',
    danger: 'bg-white text-red-700 hover:bg-red-50 border-red-300',
  };
  return <button type="button" {...p} className={cx('inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50', v[variant], className)} />;
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-lg border border-slate-200 bg-white shadow-sm', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          {title && <h2 className="text-sm font-semibold text-slate-800">{title}</h2>}
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, tone = 'default' }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'default' | 'bad' | 'good' | 'warn' }) {
  const t = { default: 'text-slate-900', bad: 'text-red-700', good: 'text-emerald-700', warn: 'text-amber-700' }[tone];
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={cx('mt-1 text-2xl font-semibold tabular-nums', t)}>{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export function Notice({ tone = 'info', title, children, actions }: { tone?: 'info' | 'warn' | 'error' | 'success'; title?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  const t = {
    info: 'border-sky-200 bg-sky-50 text-sky-900',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
    error: 'border-red-200 bg-red-50 text-red-900',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('rounded-md border px-4 py-3 text-sm', t)}>
      {title && <div className="font-semibold">{title}</div>}
      {children && <div className={title ? 'mt-1' : ''}>{children}</div>}
      {actions && <div className="mt-2 flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function StatusBadge({ status }: { status: DataStatus }) {
  if (status === 'approved') return null;
  const t = { placeholder: 'bg-amber-100 text-amber-800', historical: 'bg-slate-200 text-slate-700', synthetic: 'bg-violet-100 text-violet-800', unknown: 'bg-slate-100 text-slate-600', approved: '' }[status];
  return <span className={cx('rounded px-1.5 py-0.5 text-[11px] font-medium', t)}>{STATUS_LABEL[status]}</span>;
}

export function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'red' | 'amber' | 'green' | 'blue' | 'violet' }) {
  const t = { slate: 'bg-slate-100 text-slate-700', red: 'bg-red-100 text-red-800', amber: 'bg-amber-100 text-amber-800', green: 'bg-emerald-100 text-emerald-800', blue: 'bg-sky-100 text-sky-800', violet: 'bg-violet-100 text-violet-800' }[tone];
  return <span className={cx('inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium', t)}>{children}</span>;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div className="p-8 text-center text-sm text-slate-500" role="status">{label}</div>;
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return <Notice tone="error" title="Something went wrong" actions={onRetry && <Button onClick={onRetry}>Try again</Button>}>{error}</Notice>;
}

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <label className="block text-sm" htmlFor={htmlFor}>
      <span className="font-medium text-slate-700">{label}</span>
      <div className="mt-1">{children}</div>
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export const inputCls = 'w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm shadow-xs focus:border-accent-500 focus:outline-none';

/** Number input. Empty means "not provided" and is reported as null, never as zero. */
export function NumberInput({ value, onChange, step, min, max, id, ariaLabel, percent }: { value: number | null; onChange: (v: number | null) => void; step?: number; min?: number; max?: number; id?: string; ariaLabel?: string; percent?: boolean }) {
  const shown = value === null ? '' : percent ? +(value * 100).toFixed(4) : value;
  return (
    <div className="relative">
      <input
        id={id}
        aria-label={ariaLabel}
        type="number"
        inputMode="decimal"
        className={cx(inputCls, percent && 'pr-7')}
        value={shown}
        step={step ?? (percent ? 0.1 : 1)}
        min={min}
        max={max}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') return onChange(null);
          const n = Number(raw);
          if (Number.isFinite(n)) onChange(percent ? n / 100 : n);
        }}
      />
      {percent && <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-sm text-slate-400">%</span>}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div role="tablist" className="flex flex-wrap gap-1 border-b border-slate-200">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx('-mb-px border-b-2 px-3 py-2 text-sm font-medium', value === t.id ? 'border-accent-500 text-brand-800' : 'border-transparent text-slate-500 hover:text-slate-800')}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function SyntheticBanner() {
  return (
    <div className="bg-violet-700 px-4 py-1.5 text-center text-xs font-medium text-white">
      Demonstration only: Northfield Unified is a fictional district and every price, product and forecast here is synthetic. Nothing is saved beyond this browser.
    </div>
  );
}
