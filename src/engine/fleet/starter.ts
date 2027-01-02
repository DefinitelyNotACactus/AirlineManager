import { buildDefaultCabinTemplate } from '@/engine/fleet/cabin';
import { formatAirframeId } from '@/engine/fleet/config';
import type { AirframeInstance } from '@/engine/fleet/types';
import type { SimulationState } from '@/engine/state';
import { DEFAULT_SCENARIO_ID, type ResolvedWorld } from '@/engine/world/types';

export function grantStarterAircraft(
  state: Readonly<SimulationState>,
  world: Readonly<ResolvedWorld>,
): SimulationState | null {
  const { fleet, turn } = state;
  if (
    state.scenarioId !== DEFAULT_SCENARIO_ID ||
    world.scenarioId !== DEFAULT_SCENARIO_ID ||
    fleet.nextAirframeSeq !== 1 ||
    fleet.nextRouteSeq !== 1 ||
    fleet.airframes.length > 0 ||
    fleet.cabinTemplates.length > 0 ||
    fleet.routeAssignments.length > 0 ||
    Object.values(fleet.manufacturerBacklog).some(({ queuedUnits }) => queuedUnits !== 0)
  ) {
    return null;
  }

  const model = world.aircraftModelsById.a320neo;
  if (model === undefined) {
    return null;
  }

  const ownerId = world.playerAirlineId;
  const cabinTemplate = buildDefaultCabinTemplate(ownerId, model);
  if (cabinTemplate === null) {
    return null;
  }

  const airframe: AirframeInstance = {
    airframeId: formatAirframeId(fleet.nextAirframeSeq),
    modelId: model.id,
    ownerId,
    ownershipType: 'owned',
    status: 'active',
    orderTurn: turn,
    deliveryTurn: turn,
    ageTurns: 0,
    flightHours: 0,
    condition: 1,
    cabinTemplateId: cabinTemplate.templateId,
    homeBaseAirportId: null,
  };

  return {
    ...state,
    fleet: {
      ...fleet,
      nextAirframeSeq: fleet.nextAirframeSeq + 1,
      airframes: [airframe],
      cabinTemplates: [cabinTemplate],
    },
  };
}
