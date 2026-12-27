import { nextRandom } from '@/engine/rng';
import type { SimulationState } from '@/engine/state';

export function advanceTurn(state: SimulationState): SimulationState {
  const { nextState } = nextRandom(state.rngState);
  return {
    seed: state.seed,
    rngState: nextState,
    turn: state.turn + 1,
  };
}
