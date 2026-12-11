import type { Config } from '@netlify/functions';
import { kickRunner, runnerSetupGaps, serviceClient } from '../../src/server/takeoffRunner';

/**
 * Every 5 minutes: if any campus is queued, or running with an expired lease (a runner that
 * stopped), start the background runner. Scheduled functions stop at 30 seconds, so this
 * never does the work itself.
 */
export default async () => {
  if (runnerSetupGaps().length) return;
  const sb = serviceClient();
  const now = new Date().toISOString();
  const { count } = await sb.from('takeoff_job_campuses').select('id', { count: 'exact', head: true })
    .or(`status.eq.queued,and(status.eq.running,locked_until.lt.${now})`);
  if (count) await kickRunner(process.env.URL ?? '');
};

export const config: Config = { schedule: '*/5 * * * *' };
