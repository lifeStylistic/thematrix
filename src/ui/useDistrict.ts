import { useMemo } from 'react';
import { calculatePlan } from '../engine';
import type { PlanResult, PriceBook } from '../engine/types';
import type { DistrictDetail, SavedScenario } from '../data/adapter';
import { toScenario, type ScenarioBody } from '../schema';
import { defaultScenarioBody } from '../demo/demoData';
import { useAsync, useSession } from './session';

export interface DistrictData {
  district: DistrictDetail;
  book: PriceBook;
  scenarios: SavedScenario[];
}

export function useDistrict(slug: string) {
  const { adapter } = useSession();
  return useAsync<DistrictData>(async () => {
    const district = await adapter.loadDistrict(slug);
    const [book, scenarios] = await Promise.all([adapter.loadPublishedPriceBook(), adapter.listScenarios(district.id)]);
    return { district, book, scenarios };
  }, [adapter, slug]);
}

export const todayIso = (): string => new Date().toISOString().slice(0, 10);
export const nextPlanningYear = (): number => new Date().getFullYear() + 1;
export const blankScenario = (): ScenarioBody => defaultScenarioBody(nextPlanningYear());

/** Calculates a scenario in the browser with the same engine the server uses. */
export function runLocal(data: DistrictData, body: ScenarioBody, id = 'draft', name = 'Draft'): PlanResult {
  return calculatePlan({ priceBook: data.book, district: data.district, scenario: toScenario(id, data.district.id, name, body), asOf: todayIso() });
}

export function useLocalPlan(data: DistrictData | null, body: ScenarioBody | null, id?: string, name?: string): { result: PlanResult | null; error: string | null } {
  return useMemo(() => {
    if (!data || !body) return { result: null, error: null };
    try {
      return { result: runLocal(data, body, id, name), error: null };
    } catch (e) {
      return { result: null, error: e instanceof Error ? e.message : String(e) };
    }
  }, [data, body, id, name]);
}
