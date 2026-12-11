import type { Config } from '@netlify/functions';
import { checkRunnerSecret, kickRunner, serviceClient, supabaseRunnerDeps } from '../../src/server/takeoffRunner';
import { drain } from '../../src/takeoff/auto/runner';

/**
 * Background runner (up to 15 minutes; Netlify answers 202 at once). Works through queued
 * campuses for about 12 minutes, then starts a fresh run if work remains. Only our own
 * functions can start it (shared secret).
 */
export default async (req: Request) => {
  try {
    checkRunnerSecret(req);
  } catch {
    return;
  }
  const deps = supabaseRunnerDeps(serviceClient());
  const r = await drain(deps, 12 * 60 * 1000);
  console.log(`takeoff runner: ${r.campuses} campus(es), ${r.steps} step(s), more work: ${r.moreWork}`);
  if (r.moreWork) await kickRunner(new URL(req.url).origin);
};

export const config: Config = { background: true };
