import { PAYLOAD_RANGE_KNEE_RATIO, PAYLOAD_RANGE_MAX_TAPER } from '@/engine/cargo/config';
import type { CargoEdge } from '@/engine/cargo/types';
import { compareUtf16 } from '@/engine/demand/config';
import { computeDistanceKm } from '@/engine/demand/geo';
import type { AirportNode } from '@/engine/demand/types';
import { computeBlockMinutes } from '@/engine/fleet/lifecycle';
import type {
  AircraftModelSeed,
  AirframeInstance,
  FleetState,
  RouteAssignment,
  RouteServiceMode,
} from '@/engine/fleet/types';
import { ROUTE_RETURN_EDGE_SUFFIX } from '@/engine/routes/config';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';
import type { ResolvedWorld } from '@/engine/world/types';

function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function isValidId(value: string): boolean {
  return value.trim().length > 0 && !FORBIDDEN_RECORD_KEYS.includes(value);
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isSupportedDirectionMode(value: unknown): value is 'one_way' | 'round_trip' {
  return value === 'one_way' || value === 'round_trip';
}

function readOwnRecordValue<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  if (FORBIDDEN_RECORD_KEYS.includes(key)) {
    return undefined;
  }
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    return undefined;
  }
  return record[key];
}

function indexAirframes(
  airframes: readonly AirframeInstance[],
): ReadonlyMap<string, AirframeInstance> {
  const byId = new Map<string, AirframeInstance>();
  for (const airframe of airframes) {
    if (!byId.has(airframe.airframeId)) {
      byId.set(airframe.airframeId, airframe);
    }
  }
  return byId;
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

function computeReliability(
  airframe: Readonly<AirframeInstance>,
  model: Readonly<AircraftModelSeed>,
): number {
  const lifespanTurns = Math.max(
    1,
    Number.isFinite(model.expectedLifespanTurns) ? model.expectedLifespanTurns : 1,
  );
  const ageRatio = clamp(airframe.ageTurns / lifespanTurns, 0, 1);
  return clamp(0.65 + 0.34 * airframe.condition - 0.1 * ageRatio, 0.5, 0.99);
}

export function computeEffectiveCargoTons(
  model: Readonly<AircraftModelSeed>,
  serviceMode: RouteServiceMode,
  distanceKm: number,
): number {
  if (
    !Number.isFinite(distanceKm) ||
    distanceKm < 0 ||
    !Number.isFinite(model.rangeKm) ||
    model.rangeKm <= 0 ||
    distanceKm > model.rangeKm
  ) {
    return 0;
  }
  if (serviceMode === 'passenger') {
    return 0;
  }
  if (model.role === 'freighter' && serviceMode !== 'cargo') {
    return 0;
  }
  if (model.role === 'passenger' && serviceMode !== 'both') {
    return 0;
  }
  const baseTons =
    model.role === 'freighter'
      ? model.totalCargoTons
      : serviceMode === 'cargo'
        ? model.totalCargoTons
        : model.bellyCargoTons;
  if (!Number.isFinite(baseTons) || baseTons <= 0) {
    return 0;
  }
  const rangeRatio = distanceKm / model.rangeKm;
  if (rangeRatio <= PAYLOAD_RANGE_KNEE_RATIO) {
    return baseTons;
  }
  const taperFraction = (rangeRatio - PAYLOAD_RANGE_KNEE_RATIO) / (1 - PAYLOAD_RANGE_KNEE_RATIO);
  return baseTons * (1 - taperFraction * PAYLOAD_RANGE_MAX_TAPER);
}

function isCargoRouteAssignment(
  assignment: Readonly<RouteAssignment>,
): assignment is Readonly<RouteAssignment> & { readonly serviceMode: 'cargo' | 'both' } {
  return assignment.serviceMode === 'cargo' || assignment.serviceMode === 'both';
}

export function projectFleetToCargoEdges(
  fleet: Readonly<FleetState>,
  resolvedWorld: Readonly<ResolvedWorld>,
): readonly CargoEdge[] {
  const airframesById = indexAirframes(fleet.airframes);
  const airportsById = indexAirports(resolvedWorld.demandInput.airports);

  const candidates = fleet.routeAssignments
    .filter(isCargoRouteAssignment)
    .sort((left, right) => compareUtf16(left.assignmentId, right.assignmentId));

  const edges: CargoEdge[] = [];
  const emittedIds = new Set<string>();

  for (const assignment of candidates) {
    if (assignment.status !== 'active') {
      continue;
    }
    if (!isSupportedDirectionMode(assignment.directionMode)) {
      continue;
    }
    if (!isValidId(assignment.assignmentId) || !isValidId(assignment.airlineId)) {
      continue;
    }
    if (assignment.assignmentId.endsWith(ROUTE_RETURN_EDGE_SUFFIX)) {
      continue;
    }
    const outboundId = assignment.assignmentId;
    const isRoundTrip = assignment.directionMode === 'round_trip';
    const returnId = isRoundTrip ? `${outboundId}${ROUTE_RETURN_EDGE_SUFFIX}` : null;
    if (emittedIds.has(outboundId) || (returnId !== null && emittedIds.has(returnId))) {
      continue;
    }
    if (!isPositiveSafeInteger(assignment.frequencyPerTurn)) {
      continue;
    }
    if (!isPositiveSafeInteger(assignment.cargoRatePerTon)) {
      continue;
    }

    const airframe = airframesById.get(assignment.airframeId);
    if (
      airframe === undefined ||
      airframe.status !== 'active' ||
      assignment.airlineId !== airframe.ownerId
    ) {
      continue;
    }

    const model = readOwnRecordValue(resolvedWorld.aircraftModelsById, airframe.modelId);
    if (model === undefined) {
      continue;
    }

    if (assignment.originAirportId === assignment.destinationAirportId) {
      continue;
    }
    const origin = airportsById.get(assignment.originAirportId);
    const destination = airportsById.get(assignment.destinationAirportId);
    if (
      origin === undefined ||
      destination === undefined ||
      !origin.active ||
      !destination.active
    ) {
      continue;
    }

    const distanceKm = computeDistanceKm(origin, destination);
    const effectiveTons = computeEffectiveCargoTons(model, assignment.serviceMode, distanceKm);
    if (!Number.isFinite(effectiveTons) || effectiveTons <= 0) {
      continue;
    }

    const cargoCapacityTons = effectiveTons * assignment.frequencyPerTurn;
    if (!Number.isFinite(cargoCapacityTons) || cargoCapacityTons <= 0) {
      continue;
    }

    const flightMinutes = computeBlockMinutes(distanceKm, model.cruiseSpeedKts);
    if (!Number.isFinite(flightMinutes) || flightMinutes <= 0) {
      continue;
    }

    const reliability = computeReliability(airframe, model);
    const cargoRatePerTon = assignment.cargoRatePerTon;

    emittedIds.add(outboundId);
    edges.push({
      id: outboundId,
      airlineId: assignment.airlineId,
      originAirportId: assignment.originAirportId,
      destinationAirportId: assignment.destinationAirportId,
      serviceMode: assignment.serviceMode,
      cargoCapacityTons,
      frequencyPerTurn: assignment.frequencyPerTurn,
      flightMinutes,
      reliability,
      cargoRatePerTon,
    });

    if (returnId !== null) {
      emittedIds.add(returnId);
      edges.push({
        id: returnId,
        airlineId: assignment.airlineId,
        originAirportId: assignment.destinationAirportId,
        destinationAirportId: assignment.originAirportId,
        serviceMode: assignment.serviceMode,
        cargoCapacityTons,
        frequencyPerTurn: assignment.frequencyPerTurn,
        flightMinutes,
        reliability,
        cargoRatePerTon,
      });
    }
  }

  edges.sort((left, right) => compareUtf16(left.id, right.id));
  return edges;
}
