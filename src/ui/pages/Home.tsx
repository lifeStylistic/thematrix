import { Link, Navigate } from 'react-router-dom';
import type { DemoAdapter } from '../../data/demoAdapter';
import { Badge, Button, Card, ErrorBox, Loading } from '../kit';
import { useAsync, useSession } from '../session';

export function Home() {
  const { who, base, adapter, refresh } = useSession();
  if (!who) {
    if (adapter.mode !== 'demo') return <Navigate to="/login" replace />;
    const demo = adapter as DemoAdapter;
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <h1 className="text-2xl font-semibold">Try the planner with a fictional district</h1>
        <p className="mt-2 text-slate-600">Northfield Unified is made up, and so are its prices. Choose how you want to look around. Changes stay in this browser.</p>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <Card title="As a district facilities lead">
            <p className="text-sm text-slate-600">See your campuses and surfaces, build scenarios, compare them and export a board report.</p>
            <Button className="mt-4" variant="primary" onClick={async () => { await demo.enterAs('district'); await refresh(); }}>Enter as district user</Button>
          </Card>
          <Card title="As a Tarkett Sports administrator">
            <p className="text-sm text-slate-600">Also manage price revisions, the product catalog, imports, access and the data audit.</p>
            <Button className="mt-4" onClick={async () => { await demo.enterAs('admin'); await refresh(); }}>Enter as administrator</Button>
          </Card>
        </div>
        <Button variant="ghost" className="mt-6" onClick={() => { demo.reset(); void refresh(); }}>Reset the demonstration to its starting data</Button>
      </div>
    );
  }
  if (who.role === 'district' && who.districtSlug) return <Navigate to={`${base}/d/${who.districtSlug}`} replace />;
  return <DistrictList />;
}

function DistrictList() {
  const { adapter, base } = useSession();
  const { data, error, loading, reload } = useAsync(() => adapter.listDistricts(), [adapter]);
  if (loading) return <Loading />;
  if (error) return <div className="p-6"><ErrorBox error={error} onRetry={reload} /></div>;
  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Districts</h1>
        <Link to={`${base}/admin`} className="text-sm text-brand-700 underline">Admin dashboard</Link>
      </div>
      {data && data.length === 0 && <p className="mt-6 text-slate-600">No districts yet. Import one from the Admin dashboard.</p>}
      <ul className="mt-6 grid gap-4 sm:grid-cols-2">
        {data?.map((d) => (
          <li key={d.id}>
            <Link to={`${base}/d/${d.slug}`} className="block rounded-lg border border-slate-200 bg-white p-5 shadow-sm hover:border-accent-500">
              <div className="flex items-center gap-2 font-semibold text-brand-800">{d.name}{d.synthetic && <Badge tone="violet">Synthetic</Badge>}</div>
              <div className="mt-1 text-sm text-slate-600">{d.campuses} campuses · {d.assets} surfaces</div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
