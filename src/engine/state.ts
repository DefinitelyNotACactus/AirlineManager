import { createEmptyFleetState } from '@/engine/fleet/types';
import type { FleetState } from '@/engine/fleet/types';
import { normalizeSeed } from '@/engine/rng';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  createEmptyWorldDelta,
} from '@/engine/world/types';
import type { CampaignWorldDelta } from '@/engine/world/types';

export interface CreateInitialStateOptions {
  readonly datasetVersion?: string;
  readonly scenarioId?: string;
  readonly worldDelta?: CampaignWorldDelta;
  readonly fleet?: FleetState;
  readonly cashByAirline?: Readonly<Record<string, number>>;
}

export interface SimulationState {
  readonly seed: number;
  readonly rngState: number;
  readonly turn: number;
  readonly datasetVersion: string;
  readonly scenarioId: string;
  readonly worldDelta: CampaignWorldDelta;
  readonly fleet: FleetState;
  readonly cashByAirline: Readonly<Record<string, number>>;
}

export function createInitialState(
  seed: number,
  options?: CreateInitialStateOptions,
): SimulationState {
  const normalizedSeed = normalizeSeed(seed);
  return {
    seed: normalizedSeed,
    rngState: normalizedSeed,
    turn: 0,
    datasetVersion: options?.datasetVersion ?? DEFAULT_DATASET_VERSION,
    scenarioId: options?.scenarioId ?? DEFAULT_SCENARIO_ID,
    worldDelta: options?.worldDelta ?? createEmptyWorldDelta(),
    fleet: options?.fleet ?? createEmptyFleetState(),
    cashByAirline: options?.cashByAirline ?? {},
  };
}
