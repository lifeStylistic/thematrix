/**
 * Picks the data adapter for a section of the app and exposes the signed-in user.
 *   /demo/*  → DemoAdapter (synthetic data in this browser only)
 *   /app/*   → SupabaseAdapter when VITE_SUPABASE_URL/ANON_KEY are set and this is not a
 *              demo-only build (Deploy Previews); otherwise the app sends people to /demo.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { DataAdapter, Who } from '../data/adapter';
import { DemoAdapter } from '../data/demoAdapter';

export const demoOnly = import.meta.env.VITE_DFP_DEMO_ONLY === 'true';
export const liveConfigured = !demoOnly && !!import.meta.env.VITE_SUPABASE_URL && !!import.meta.env.VITE_SUPABASE_ANON_KEY;

let demoSingleton: DemoAdapter | null = null;
export function demoAdapter(): DemoAdapter {
  demoSingleton ??= new DemoAdapter();
  return demoSingleton;
}
let liveSingleton: Promise<DataAdapter> | null = null;
export function liveAdapter(): Promise<DataAdapter> {
  liveSingleton ??= import('../data/supabaseAdapter').then((m) => new m.SupabaseAdapter(import.meta.env.VITE_SUPABASE_URL!, import.meta.env.VITE_SUPABASE_ANON_KEY!));
  return liveSingleton;
}

interface SessionValue {
  adapter: DataAdapter;
  who: Who | null;
  loading: boolean;
  /** URL prefix for this section: "/demo" or "/app". */
  base: string;
  refresh: () => Promise<void>;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ adapter, base, children }: { adapter: DataAdapter; base: string; children: ReactNode }) {
  const [who, setWho] = useState<Who | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try {
      setWho(await adapter.who());
    } catch {
      setWho(null);
    } finally {
      setLoading(false);
    }
  }, [adapter]);
  useEffect(() => {
    void refresh();
    return adapter.onAuthChange(() => void refresh());
  }, [adapter, refresh]);
  const value = useMemo(() => ({ adapter, who, loading, base, refresh }), [adapter, who, loading, base, refresh]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

/** Small async loader with error + reload. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => live && setState({ data, error: null, loading: false }),
      (e: unknown) => live && setState({ data: null, error: e instanceof Error ? e.message : String(e), loading: false }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}
