import { computeDistanceKm } from '@/engine/demand/geo';
import type { AirportNode } from '@/engine/demand/types';
import { computeBlockMinutes } from '@/engine/fleet/lifecycle';
import type { AircraftModelSeed, FleetState, RouteDirectionMode } from '@/engine/fleet/types';
import { MAX_AIRFRAME_UTILIZATION_MINUTES, WEEKS_PER_TURN } from '@/engine/routes/config';
import type { AirframeUtilization } from '@/engine/routes/types';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';
import type { ResolvedWorld } from '@/engine/world/types';

function readModel(
  modelsById: Readonly<Record<string, AircraftModelSeed>>,
  modelId: string,
): AircraftModelSeed | undefined {
  if (FORBIDDEN_RECORD_KEYS.includes(modelId)) {
    return undefined;
  }
  if (!Object.prototype.hasOwnProperty.call(modelsById, modelId)) {
    return undefined;
  }
  return modelsById[modelId];
}

function indexAirports(airports: readonly AirportNode[]): ReadonlyMap<string, AirportNode> {
  const byId = new Map<string, AirportNode>();
  for (const airport of airports) {
    if (!FORBIDDEN_RECORD_KEYS.includes(airport.id) && !byId.has(airport.id)) {
      byId.set(airport.id, airport);
    }
  }
  return byId;
}

export function getDirectionLegMultiplier(directionMode: RouteDirectionMode): 1 | 2 {
  switch (directionMode) {
    case 'round_trip':
      return 2;
    case 'one_way':
      return 1;
  }
}

export function computeRouteBlockMinutes(
  distanceKm: number,
  cruiseSpeedKts: number,
  directionMode: RouteDirectionMode,
  frequencyPerTurn: number,
): number {
  if (!Number.isFinite(frequencyPerTurn) || frequencyPerTurn <= 0) {
    return 0;
  }
  return (
    computeBlockMinutes(distanceKm, cruiseSpeedKts) *
    getDirectionLegMultiplier(directionMode) *
    frequencyPerTurn
  );
}

export function weeklyFrequencyToPerTurn(weeklyFrequency: number): number | null {
  if (!Number.isSafeInteger(weeklyFrequency) || weeklyFrequency <= 0) {
    return null;
  }
  const frequencyPerTurn = weeklyFrequency * WEEKS_PER_TURN;
  return Number.isSafeInteger(frequencyPerTurn) ? frequencyPerTurn : null;
}

export function computeAirframeUtilization(
  fleet: Readonly<FleetState>,
  airframeId: string,
  resolvedWorld: Readonly<ResolvedWorld>,
  excludedAssignmentId?: string,
): AirframeUtilization {
  const airframe = fleet.airframes.find((entry) => entry.airframeId === airframeId);
  if (airframe === undefined) {
    return {
      usedMinutes: 0,
      maxMinutes: MAX_AIRFRAME_UTILIZATION_MINUTES,
      remainingMinutes: MAX_AIRFRAME_UTILIZATION_MINUTES,
      utilizationRatio: 0,
    };
  }
  const model = readModel(resolvedWorld.aircraftModelsById, airframe.modelId);
  if (model === undefined) {
    return {
      usedMinutes: 0,
      maxMinutes: MAX_AIRFRAME_UTILIZATION_MINUTES,
      remainingMinutes: MAX_AIRFRAME_UTILIZATION_MINUTES,
      utilizationRatio: 0,
    };
  }

  const airportsById = indexAirports(resolvedWorld.demandInput.airports);
  let usedMinutes = 0;
  for (const route of fleet.routeAssignments) {
    if (
      route.airframeId !== airframeId ||
      route.assignmentId === excludedAssignmentId ||
      route.status !== 'active'
    ) {
      continue;
    }
    const origin = airportsById.get(route.originAirportId);
    const destination = airportsById.get(route.destinationAirportId);
    if (origin === undefined || destination === undefined) {
      continue;
    }
    const distanceKm = computeDistanceKm(origin, destination);
    usedMinutes += computeRouteBlockMinutes(
      distanceKm,
      model.cruiseSpeedKts,
      route.directionMode,
      route.frequencyPerTurn,
    );
  }

  return {
    usedMinutes,
    maxMinutes: MAX_AIRFRAME_UTILIZATION_MINUTES,
    remainingMinutes: Math.max(0, MAX_AIRFRAME_UTILIZATION_MINUTES - usedMinutes),
    utilizationRatio: usedMinutes / MAX_AIRFRAME_UTILIZATION_MINUTES,
  };
}

export function computeMaxWeeklyRouteFrequency(
  fleet: Readonly<FleetState>,
  airframeId: string,
  originAirportId: string,
  destinationAirportId: string,
  directionMode: RouteDirectionMode,
  resolvedWorld: Readonly<ResolvedWorld>,
  excludedAssignmentId?: string,
): number {
  const airframe = fleet.airframes.find((entry) => entry.airframeId === airframeId);
  if (airframe === undefined) {
    return 0;
  }
  const model = readModel(resolvedWorld.aircraftModelsById, airframe.modelId);
  if (model === undefined) {
    return 0;
  }
  const airportsById = indexAirports(resolvedWorld.demandInput.airports);
  const origin = airportsById.get(originAirportId);
  const destination = airportsById.get(destinationAirportId);
  if (
    origin === undefined ||
    destination === undefined ||
    originAirportId === destinationAirportId
  ) {
    return 0;
  }

  const utilization = computeAirframeUtilization(
    fleet,
    airframeId,
    resolvedWorld,
    excludedAssignmentId,
  );
  const weeklyFrequency = weeklyFrequencyToPerTurn(1);
  if (weeklyFrequency === null) {
    return 0;
  }
  const blockMinutes = computeRouteBlockMinutes(
    computeDistanceKm(origin, destination),
    model.cruiseSpeedKts,
    directionMode,
    weeklyFrequency,
  );
  if (!Number.isFinite(blockMinutes) || blockMinutes <= 0) {
    return 0;
  }
  return Math.max(0, Math.floor(utilization.remainingMinutes / blockMinutes));
}
