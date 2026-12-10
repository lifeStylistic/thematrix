import type { EventOverride } from '../../engine/types';
import type { ScenarioBody } from '../../schema';

/** Returns a new body with the override for one event set (or cleared when ov is null). */
export function withOverride(body: ScenarioBody, assetId: string, eventKey: string, ov: Omit<EventOverride, 'eventKey'> | null): ScenarioBody {
  const next = structuredClone(body);
  const plan = (next.assetPlans[assetId] ??= { overrides: [] });
  plan.overrides = plan.overrides.filter((o) => o.eventKey !== eventKey);
  if (ov) plan.overrides.push({ eventKey, ...ov });
  return next;
}

export function overrideOf(body: ScenarioBody, assetId: string, eventKey: string): EventOverride | undefined {
  return body.assetPlans[assetId]?.overrides.find((o) => o.eventKey === eventKey);
}
