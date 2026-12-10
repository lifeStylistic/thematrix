import { Link } from 'react-router-dom';
import { Shell } from '../App';
import { liveConfigured } from '../session';

export function Landing() {
  return (
    <Shell right={liveConfigured && <Link className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-brand-800" to="/login">Sign in</Link>}>
      <section className="bg-gradient-to-b from-brand-800 to-brand-700 text-white">
        <div className="mx-auto max-w-5xl px-4 py-16">
          <p className="text-sm font-medium tracking-wide text-accent-500 uppercase">For school districts</p>
          <h1 className="mt-2 max-w-3xl text-4xl font-semibold leading-tight">Plan 30 years of tracks, turf, courts and gym floors in one place.</h1>
          <p className="mt-4 max-w-2xl text-lg text-white/80">
            See the condition and age of every athletic surface, when each one needs work, what it is likely to cost, and how reserves, bonds and facility rentals cover it. Build scenarios, compare them side by side and take a board-ready report to your next meeting.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {liveConfigured && <Link to="/login" className="rounded-md bg-accent-500 px-5 py-2.5 font-medium text-white hover:bg-accent-600">Sign in to your district</Link>}
            <Link to="/demo" className="rounded-md border border-white/40 px-5 py-2.5 font-medium text-white hover:bg-white/10">Try the demonstration</Link>
          </div>
        </div>
      </section>
      <section className="mx-auto grid max-w-5xl gap-6 px-4 py-12 md:grid-cols-3">
        {[
          ['Know where you stand', 'Every campus and surface with its last inspection, condition, age, remaining life and priority, with stale inspections flagged rather than trusted.'],
          ['Build and compare plans', 'Choose products, move work between years, bundle projects across campuses for contract pricing, and add reserves, grants, loans, bonds and rental income.'],
          ['Bring it to the board', 'Export a PDF or Excel workbook straight from the same calculation, stamped with the price revision, date and a checksum so the numbers always match.'],
        ].map(([t, d]) => (
          <div key={t} className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="font-semibold text-brand-800">{t}</h2>
            <p className="mt-2 text-sm text-slate-600">{d}</p>
          </div>
        ))}
      </section>
      <section className="mx-auto max-w-5xl px-4 pb-12 text-sm text-slate-600">
        <h2 className="font-semibold text-slate-800">What the numbers are, and are not</h2>
        <p className="mt-2">
          Estimates are planning ranges (low, expected, high) from Tarkett Sports' published price revision, escalated to the year of work. They are not quotations. Where a price, quantity or life span is missing, the planner says so and leaves it out of the totals instead of guessing.
        </p>
      </section>
    </Shell>
  );
}
