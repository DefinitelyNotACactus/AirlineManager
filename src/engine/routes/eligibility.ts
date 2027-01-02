import { CABIN_CLASSES } from '@/engine/demand/config';
import type { CabinClass } from '@/engine/demand/types';
import type { AircraftModelSeed, RouteServiceMode } from '@/engine/fleet/types';
import { createRoute, rebaseAirframe } from '@/engine/routes/commands';
import { WEEKS_PER_TURN } from '@/engine/routes/config';
import type { SimulationState } from '@/engine/state';
import type { ResolvedWorld } from '@/engine/world/types';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';
import type { RouteEligibilityInput, RouteEligibilityResult } from '@/engine/routes/types';

function readModel(
  modelsById: Readonly<Record<string, AircraftModelSeed>>,
  modelId: string,
): AircraftModelSeed | undefined {
  if (
    FORBIDDEN_RECORD_KEYS.includes(modelId) ||
    !Object.prototype.hasOwnProperty.call(modelsById, modelId)
  ) {
    return undefined;
  }
  return modelsById[modelId];
}

export function resolveServiceMode(role: AircraftModelSeed['role']): RouteServiceMode {
  switch (role) {
    case 'passenger':
    case 'combi':
      return 'both';
    case 'freighter':
      return 'cargo';
  }
}

export function preflightRouteEligibility(
  state: Readonly<SimulationState>,
  resolvedWorld: Readonly<ResolvedWorld>,
  input: Readonly<RouteEligibilityInput>,
): RouteEligibilityResult {
  const airframe = state.fleet.airframes.find(
    (candidate) => candidate.airframeId === input.airframeId,
  );
  if (airframe === undefined) {
    return {
      ok: false,
      message: `Airframe ${input.airframeId} is not available for route assignment.`,
    };
  }
  const model = readModel(resolvedWorld.aircraftModelsById, airframe.modelId);
  if (model === undefined) {
    return { ok: false, message: `Aircraft model for ${airframe.airframeId} is unavailable.` };
  }

  let stagedState: Readonly<SimulationState> = state;
  if (airframe.homeBaseAirportId === null && input.stagedHomeBaseAirportId !== undefined) {
    if (
      input.stagedHomeBaseAirportId !== input.originAirportId &&
      input.stagedHomeBaseAirportId !== input.destinationAirportId
    ) {
      return {
        ok: false,
        message: 'Choose one of the route airports as the staged home base.',
      };
    }
    const rebaseResult = rebaseAirframe(
      state,
      resolvedWorld,
      input.airframeId,
      input.stagedHomeBaseAirportId,
    );
    if (!rebaseResult.ok) {
      return rebaseResult;
    }
    stagedState = rebaseResult.state;
  }

  const fares: Partial<Record<CabinClass, number>> = {};
  for (const cabin of CABIN_CLASSES) {
    fares[cabin] = 1;
  }
  const result = createRoute(stagedState, resolvedWorld, {
    airframeId: input.airframeId,
    airlineId: airframe.ownerId,
    originAirportId: input.originAirportId,
    destinationAirportId: input.destinationAirportId,
    directionMode: input.directionMode,
    serviceMode: resolveServiceMode(model.role),
    frequencyPerTurn: WEEKS_PER_TURN,
    fares,
    cargoRatePerTon: 1,
  });
  if (!result.ok) {
    return result;
  }
  return { ok: true, stagedState };
}
