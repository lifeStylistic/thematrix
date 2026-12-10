import { Link } from 'react-router-dom';
import { Shell } from '../App';
import { liveConfigured } from '../session';

const STEPS: [string, string][] = [
  ['Know where you stand', 'Every campus and surface with its last inspection, condition, age, remaining life and priority, with stale inspections flagged rather than trusted.'],
  ['Build and compare plans', 'Choose products, move work between years, bundle projects across campuses for contract pricing, and add reserves, grants, loans, bonds and rental income.'],
  ['Bring it to the board', 'Export a PDF or Excel workbook straight from the same calculation, stamped with the price revision, date and a checksum so the numbers always match.'],
];

export function Landing() {
  return (
    <Shell right={liveConfigured && <Link className="rounded-sm border border-brand-700 px-3 py-1.5 text-sm font-bold text-brand-700 hover:bg-brand-700 hover:text-white" to="/login">Sign in</Link>}>
      <section className="bg-white">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 md:grid-cols-[1fr_280px] md:items-end md:py-20">
          <div>
            <p className="eyebrow">For school districts</p>
            <h1 className="mt-4 max-w-3xl text-4xl uppercase md:text-6xl">
              Plan 30 years of <span className="text-brand-700">tracks</span>, <span className="text-turf">turf</span>, courts and <span className="text-tarkett-blue">indoor sports surfacing</span> in one place.
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted">
              See the condition and age of every athletic surface, when each one needs work, what it is likely to cost, and how reserves, bonds and facility rentals cover it. Build scenarios, compare them side by side and take a board-ready report to your next meeting.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              {liveConfigured && <Link to="/login" className="rounded-sm bg-brand-700 px-6 py-3 font-bold text-white hover:bg-charcoal">Sign in to your district</Link>}
              <Link to="/demo" className="rounded-sm border-2 border-ink px-6 py-[10px] font-bold text-ink hover:bg-ink hover:text-white">Try the demonstration</Link>
            </div>
          </div>
          <div className="bg-charcoal p-6 text-white" aria-label="Thirty-year planning horizon">
            <div className="font-display text-7xl leading-none">30</div>
            <div className="mt-2 text-sm font-bold tracking-wide uppercase">year plan</div>
            <p className="mt-3 text-sm text-white/75">Capital, maintenance, reserves, debt and rentals on one timeline.</p>
          </div>
        </div>
      </section>
      <section className="border-t border-line bg-fill">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 md:grid-cols-3">
          {STEPS.map(([t, d], i) => (
            <div key={t} className="border-t-2 border-brand-700 pt-4">
              <div className="font-display text-sm text-brand-700">0{i + 1}</div>
              <h2 className="mt-2 text-xl">{t}</h2>
              <p className="mt-3 text-[15px] leading-relaxed text-muted">{d}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-4 py-12 text-sm text-muted">
        <h2 className="font-sans text-base font-bold text-ink">What the numbers are, and are not</h2>
        <p className="mt-2 max-w-4xl leading-relaxed">
          Estimates are planning ranges (low, expected, high) from Tarkett Sports' published price revision, escalated to the year of work. They are not quotations. Where a price, quantity or life span is missing, the planner says so and leaves it out of the totals instead of guessing.
        </p>
      </section>
    </Shell>
  );
}
