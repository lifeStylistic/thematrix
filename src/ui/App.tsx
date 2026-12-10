import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import type { DataAdapter } from '../data/adapter';
import { Button, Loading, Notice, SyntheticBanner, cx } from './kit';
import { demoAdapter, demoOnly, liveAdapter, liveConfigured, SessionProvider, useSession } from './session';
import { Landing } from './pages/Landing';
import { Login, SetPassword } from './pages/Login';
import { Home } from './pages/Home';
import { DistrictOverview } from './pages/DistrictOverview';
import { FacilityDetail } from './pages/FacilityDetail';
import { ScenarioBuilder } from './pages/ScenarioBuilder';
import { Compare } from './pages/Compare';
import { Admin } from './pages/Admin';

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={liveConfigured ? <LiveSection><Login /></LiveSection> : <Navigate to="/demo" replace />} />
      <Route path="/demo/*" element={<SessionProvider adapter={demoAdapter()} base="/demo"><Section /></SessionProvider>} />
      <Route path="/app/*" element={liveConfigured ? <LiveSection><Section /></LiveSection> : <NotConfigured />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

function LiveSection({ children }: { children: ReactNode }) {
  const [adapter, setAdapter] = useState<DataAdapter | null>(null);
  useEffect(() => {
    void liveAdapter().then(setAdapter);
  }, []);
  if (!adapter) return <Loading />;
  return <SessionProvider adapter={adapter} base="/app">{children}</SessionProvider>;
}

function NotConfigured() {
  return (
    <Shell>
      <div className="mx-auto max-w-xl p-8">
        <Notice tone="info" title={demoOnly ? 'This is a preview build' : 'The planner database is not connected yet'}>
          {demoOnly ? 'Preview builds never connect to district data. Use the demonstration instead.' : 'Sign-in opens once the planner database is configured for this site. The demonstration works now.'}
        </Notice>
        <div className="mt-4"><Link className="text-brand-700 underline" to="/demo">Open the demonstration</Link></div>
      </div>
    </Shell>
  );
}

function NotFound() {
  return (
    <Shell>
      <div className="p-8 text-center">
        <h1 className="text-2xl">Page not found</h1>
        <Link className="mt-3 inline-block text-brand-700 underline" to="/">Go to the start page</Link>
      </div>
    </Shell>
  );
}

export function Shell({ children, nav, right }: { children: ReactNode; nav?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="no-print border-b border-line bg-white">
        <div className="h-1 bg-brand-700" aria-hidden />
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link to="/" className="flex items-center gap-4" aria-label="District Facility Planner home">
            <img src="/brand/tarkett-sports-logo.png" alt="Tarkett Sports, FieldTurf and Beynon" width={1200} height={368} className="h-12 w-auto" />
            <span aria-hidden className="hidden h-9 w-px bg-line sm:block" />
            <span className="hidden font-display text-[15px] leading-tight text-ink sm:block">District Facility<br />Planner</span>
          </Link>
          <nav className="flex flex-wrap gap-1 text-sm">{nav}</nav>
          <div className="ml-auto flex items-center gap-3 text-sm">{right}</div>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="no-print border-t border-line bg-white py-5 text-center text-xs text-muted">
        <div className="font-bold tracking-wide text-tsgray">Tarkett Sports &nbsp;·&nbsp; FieldTurf &nbsp;·&nbsp; Beynon Sports</div>
        <div className="mt-1">Planning estimates only, not quotations. Prices come from the published Tarkett Sports price revision shown on each page.</div>
      </footer>
    </div>
  );
}

function navCls({ isActive }: { isActive: boolean }) {
  return cx('border-b-2 px-2.5 py-1.5 font-bold', isActive ? 'border-brand-700 text-ink' : 'border-transparent text-muted hover:text-ink');
}

function Section() {
  const { who, loading, base, adapter } = useSession();
  const navigate = useNavigate();
  const isDemo = adapter.mode === 'demo';
  const nav = who && (
    <>
      {who.role === 'district' && who.districtSlug && <NavLink className={navCls} to={`${base}/d/${who.districtSlug}`} end>{who.districtName ?? 'My district'}</NavLink>}
      {who.role === 'admin' && <NavLink className={navCls} to={base} end>Districts</NavLink>}
      {who.role === 'admin' && <NavLink className={navCls} to={`${base}/admin`}>Admin</NavLink>}
    </>
  );
  const right = who && (
    <>
      <span className="hidden text-muted md:inline">{who.email}{isDemo && ` · ${who.role === 'admin' ? 'administrator' : 'district user'}`}</span>
      {!isDemo && <Link className="text-muted hover:text-ink" to={`${base}/account`}>Account</Link>}
      <Button
        onClick={async () => {
          await adapter.signOut();
          navigate(isDemo ? '/demo' : '/login');
        }}
      >
        {isDemo ? 'Switch role' : 'Sign out'}
      </Button>
    </>
  );
  return (
    <>
      {isDemo && <SyntheticBanner />}
      <Shell nav={nav} right={right}>
        {loading ? (
          <Loading />
        ) : (
          <Routes>
            <Route index element={<Home />} />
            <Route path="account" element={<Guard><SetPassword /></Guard>} />
            <Route path="admin" element={<Guard admin><Admin /></Guard>} />
            <Route path="d/:slug" element={<Guard><DistrictOverview /></Guard>} />
            <Route path="d/:slug/f/:assetId" element={<Guard><FacilityDetail /></Guard>} />
            <Route path="d/:slug/s/:scenarioId" element={<Guard><ScenarioBuilder /></Guard>} />
            <Route path="d/:slug/compare" element={<Guard><Compare /></Guard>} />
            <Route path="*" element={<Navigate to={base} replace />} />
          </Routes>
        )}
      </Shell>
    </>
  );
}

function Guard({ children, admin }: { children: ReactNode; admin?: boolean }) {
  const { who, base, adapter } = useSession();
  if (!who) return <Navigate to={adapter.mode === 'demo' ? base : '/login'} replace />;
  if (admin && who.role !== 'admin') return <div className="p-8"><Notice tone="error" title="Administrators only">This page is only available to Tarkett Sports administrators.</Notice></div>;
  return <>{children}</>;
}
