import { nextRandom } from './rng';
import type { SimulationState } from './state';

export function advanceTurn(state: SimulationState): SimulationState {
  const { nextState } = nextRandom(state.rngState);
  return {
    seed: state.seed,
    rngState: nextState,
    turn: state.turn + 1,
  };
}
