import { normalizeSeed } from '@/engine/rng';

export interface SimulationState {
  readonly seed: number;
  readonly rngState: number;
  readonly turn: number;
}

export function createInitialState(seed: number): SimulationState {
  const normalizedSeed = normalizeSeed(seed);
  return {
    seed: normalizedSeed,
    rngState: normalizedSeed,
    turn: 0,
  };
}
