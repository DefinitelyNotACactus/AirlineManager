import { advanceFleetTurn } from '@/engine/fleet/lifecycle';
import type { FleetTurnContext } from '@/engine/fleet/types';
import { nextRandom } from '@/engine/rng';
import type { SimulationState } from '@/engine/state';
import type { CampaignWorldDelta } from '@/engine/world/types';

function pruneExpiredModifiers(
  worldDelta: CampaignWorldDelta,
  nextTurn: number,
): CampaignWorldDelta {
  const activeModifiers = worldDelta.modifiers.filter(
    (modifier) => modifier.expiresTurn >= nextTurn,
  );
  if (activeModifiers.length === worldDelta.modifiers.length) {
    return worldDelta;
  }
  return {
    regions: worldDelta.regions,
    airports: worldDelta.airports,
    bridges: worldDelta.bridges,
    affinities: worldDelta.affinities,
    modifiers: activeModifiers,
  };
}

export function advanceTurn(
  state: Readonly<SimulationState>,
  fleetContext?: Readonly<FleetTurnContext>,
): SimulationState {
  const { nextState } = nextRandom(state.rngState);
  const nextTurn = state.turn + 1;
  const nextFleet =
    fleetContext !== undefined
      ? advanceFleetTurn(state.fleet, nextTurn, fleetContext).fleet
      : state.fleet;
  return {
    seed: state.seed,
    rngState: nextState,
    turn: nextTurn,
    datasetVersion: state.datasetVersion,
    scenarioId: state.scenarioId,
    worldDelta: pruneExpiredModifiers(state.worldDelta, nextTurn),
    fleet: nextFleet,
    cashByAirline: state.cashByAirline,
  };
}
