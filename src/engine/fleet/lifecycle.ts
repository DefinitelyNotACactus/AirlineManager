import { compareUtf16 } from '@/engine/demand/config';
import { computeDistanceKm } from '@/engine/demand/geo';
import type { GeoPoint } from '@/engine/demand/geo';
import {
  BASE_CONDITION_DECAY_PER_TURN,
  FLIGHT_HOUR_CONDITION_DECAY,
  KNOTS_TO_KMH,
  RETIREMENT_CONDITION_THRESHOLD,
  STORAGE_CONDITION_DECAY_FACTOR,
  TURNAROUND_BLOCK_BUFFER_MIN,
} from '@/engine/fleet/config';
import { summarizeFleetEconomics } from '@/engine/fleet/economics';
import type {
  AircraftModelSeed,
  AirframeInstance,
  AirframeStatus,
  FleetState,
  FleetTurnContext,
  FleetTurnNotification,
  FleetTurnResult,
  ManufacturerBacklogState,
  RouteAssignment,
} from '@/engine/fleet/types';
import { normalizeTurn } from '@/engine/world/calendar';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';

const CONDITION_AGE_DECAY_WEIGHT = 0.5;

function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function readRecordValue<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  if (FORBIDDEN_RECORD_KEYS.includes(key)) {
    return undefined;
  }
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    return undefined;
  }
  return record[key];
}

function cloneBacklog(
  backlog: Readonly<Record<string, ManufacturerBacklogState>>,
): Record<string, ManufacturerBacklogState> {
  const next: Record<string, ManufacturerBacklogState> = {};
  for (const key of Object.keys(backlog)) {
    if (FORBIDDEN_RECORD_KEYS.includes(key)) {
      continue;
    }
    const entry = backlog[key];
    if (entry !== undefined) {
      next[key] = { queuedUnits: entry.queuedUnits };
    }
  }
  return next;
}

function readQueuedUnits(
  backlog: Readonly<Record<string, ManufacturerBacklogState>>,
  modelId: string,
): number {
  const entry = readRecordValue(backlog, modelId);
  if (entry === undefined || !Number.isFinite(entry.queuedUnits)) {
    return 0;
  }
  return Math.max(0, Math.floor(entry.queuedUnits));
}

function groupAssignmentsByAirframe(
  assignments: readonly RouteAssignment[],
): Map<string, RouteAssignment[]> {
  const grouped = new Map<string, RouteAssignment[]>();
  for (const assignment of assignments) {
    const existing = grouped.get(assignment.airframeId);
    if (existing !== undefined) {
      existing.push(assignment);
    } else {
      grouped.set(assignment.airframeId, [assignment]);
    }
  }
  return grouped;
}

function computeTurnFlightHours(
  assignments: readonly RouteAssignment[],
  model: Readonly<AircraftModelSeed>,
  airportCoordsById: Readonly<Record<string, GeoPoint>>,
): number {
  let totalHours = 0;
  for (const assignment of assignments) {
    if (assignment.status === 'paused') {
      continue;
    }
    if (!Number.isFinite(assignment.frequencyPerTurn) || assignment.frequencyPerTurn <= 0) {
      continue;
    }
    const origin = readRecordValue(airportCoordsById, assignment.originAirportId);
    const destination = readRecordValue(airportCoordsById, assignment.destinationAirportId);
    if (origin === undefined || destination === undefined) {
      continue;
    }
    const distanceKm = computeDistanceKm(origin, destination);
    const legMultiplier = assignment.directionMode === 'round_trip' ? 2 : 1;
    const blockMinutes = computeBlockMinutes(distanceKm, model.cruiseSpeedKts) * legMultiplier;
    totalHours += (blockMinutes / 60) * assignment.frequencyPerTurn;
  }
  return totalHours;
}

function formatDeliveredMessage(airframeId: string, modelName: string): string {
  return `${airframeId} (${modelName}) has been delivered and entered active service.`;
}

function formatRetiredMessage(airframeId: string, modelName: string): string {
  return `${airframeId} (${modelName}) reached end of service life and was retired.`;
}

export function computeBlockMinutes(distanceKm: number, cruiseSpeedKts: number): number {
  if (
    !Number.isFinite(distanceKm) ||
    distanceKm <= 0 ||
    !Number.isFinite(cruiseSpeedKts) ||
    cruiseSpeedKts <= 0
  ) {
    return TURNAROUND_BLOCK_BUFFER_MIN;
  }
  const cruiseMinutes = (distanceKm / (cruiseSpeedKts * KNOTS_TO_KMH)) * 60;
  return Math.round(cruiseMinutes) + TURNAROUND_BLOCK_BUFFER_MIN;
}

export function advanceFleetTurn(
  fleet: Readonly<FleetState>,
  nextTurn: number,
  context: Readonly<FleetTurnContext>,
): FleetTurnResult {
  const safeNextTurn = normalizeTurn(nextTurn);
  const nextBacklog = cloneBacklog(fleet.manufacturerBacklog);
  const assignmentsByAirframe = groupAssignmentsByAirframe(fleet.routeAssignments);

  const nextAirframes: AirframeInstance[] = [];
  const deliveredAirframeIds: string[] = [];
  const retiredAirframeIds: string[] = [];
  const retiredSet = new Set<string>();
  const notifications: FleetTurnNotification[] = [];
  const operatingStatusByAirframe: Record<string, AirframeStatus> = {};
  const turnFlightHoursByAirframe: Record<string, number> = {};

  const recordTurnTracking = (
    airframeId: string,
    operatingStatus: AirframeStatus,
    turnFlightHours: number,
  ): void => {
    if (FORBIDDEN_RECORD_KEYS.includes(airframeId)) {
      return;
    }
    operatingStatusByAirframe[airframeId] = operatingStatus;
    turnFlightHoursByAirframe[airframeId] = turnFlightHours;
  };

  for (const airframe of fleet.airframes) {
    const model = readRecordValue(context.modelsById, airframe.modelId);

    switch (airframe.status) {
      case 'on_order': {
        if (safeNextTurn >= airframe.deliveryTurn) {
          if (
            !FORBIDDEN_RECORD_KEYS.includes(airframe.modelId) &&
            Object.prototype.hasOwnProperty.call(nextBacklog, airframe.modelId)
          ) {
            const currentQueued = readQueuedUnits(nextBacklog, airframe.modelId);
            nextBacklog[airframe.modelId] = { queuedUnits: Math.max(0, currentQueued - 1) };
          }
          nextAirframes.push({ ...airframe, status: 'active' });
          recordTurnTracking(airframe.airframeId, 'on_order', 0);
          deliveredAirframeIds.push(airframe.airframeId);
          notifications.push({
            kind: 'delivered',
            airframeId: airframe.airframeId,
            modelId: airframe.modelId,
            message: formatDeliveredMessage(airframe.airframeId, model?.name ?? airframe.modelId),
          });
        } else {
          nextAirframes.push(airframe);
          recordTurnTracking(airframe.airframeId, 'on_order', 0);
        }
        break;
      }
      case 'active': {
        if (model === undefined) {
          nextAirframes.push(airframe);
          recordTurnTracking(airframe.airframeId, 'active', 0);
          break;
        }
        const assignments = assignmentsByAirframe.get(airframe.airframeId) ?? [];
        const turnFlightHours = computeTurnFlightHours(
          assignments,
          model,
          context.airportCoordsById,
        );
        const nextAgeTurns = airframe.ageTurns + 1;
        const nextFlightHours = airframe.flightHours + turnFlightHours;
        const lifespanTurns = Math.max(
          1,
          Number.isFinite(model.expectedLifespanTurns) ? model.expectedLifespanTurns : 1,
        );
        const decay =
          (BASE_CONDITION_DECAY_PER_TURN + FLIGHT_HOUR_CONDITION_DECAY * turnFlightHours) *
          (1 + CONDITION_AGE_DECAY_WEIGHT * (nextAgeTurns / lifespanTurns));
        const nextCondition = clamp(airframe.condition - decay, 0, 1);

        recordTurnTracking(airframe.airframeId, 'active', turnFlightHours);

        const shouldRetire =
          (Number.isFinite(model.expectedLifespanTurns) &&
            nextAgeTurns >= Math.max(1, model.expectedLifespanTurns)) ||
          nextCondition <= RETIREMENT_CONDITION_THRESHOLD;
        if (shouldRetire) {
          nextAirframes.push({
            ...airframe,
            status: 'retired',
            ageTurns: nextAgeTurns,
            flightHours: nextFlightHours,
            condition: nextCondition,
          });
          retiredSet.add(airframe.airframeId);
          retiredAirframeIds.push(airframe.airframeId);
          notifications.push({
            kind: 'retired',
            airframeId: airframe.airframeId,
            modelId: airframe.modelId,
            message: formatRetiredMessage(airframe.airframeId, model.name),
          });
        } else {
          nextAirframes.push({
            ...airframe,
            ageTurns: nextAgeTurns,
            flightHours: nextFlightHours,
            condition: nextCondition,
          });
        }
        break;
      }
      case 'stored': {
        if (model === undefined) {
          nextAirframes.push(airframe);
          recordTurnTracking(airframe.airframeId, 'stored', 0);
          break;
        }
        const nextAgeTurns = airframe.ageTurns + 1;
        const nextCondition = clamp(
          airframe.condition - BASE_CONDITION_DECAY_PER_TURN * STORAGE_CONDITION_DECAY_FACTOR,
          0,
          1,
        );
        recordTurnTracking(airframe.airframeId, 'stored', 0);
        const shouldRetire =
          (Number.isFinite(model.expectedLifespanTurns) &&
            nextAgeTurns >= Math.max(1, model.expectedLifespanTurns)) ||
          nextCondition <= RETIREMENT_CONDITION_THRESHOLD;
        if (shouldRetire) {
          nextAirframes.push({
            ...airframe,
            status: 'retired',
            ageTurns: nextAgeTurns,
            condition: nextCondition,
          });
          retiredSet.add(airframe.airframeId);
          retiredAirframeIds.push(airframe.airframeId);
          notifications.push({
            kind: 'retired',
            airframeId: airframe.airframeId,
            modelId: airframe.modelId,
            message: formatRetiredMessage(airframe.airframeId, model.name),
          });
        } else {
          nextAirframes.push({
            ...airframe,
            ageTurns: nextAgeTurns,
            condition: nextCondition,
          });
        }
        break;
      }
      case 'retired': {
        nextAirframes.push(airframe);
        recordTurnTracking(airframe.airframeId, 'retired', 0);
        break;
      }
    }
  }

  const nextRouteAssignments =
    retiredSet.size > 0
      ? fleet.routeAssignments.filter((assignment) => !retiredSet.has(assignment.airframeId))
      : fleet.routeAssignments;

  const nextFleet: FleetState = {
    nextAirframeSeq: fleet.nextAirframeSeq,
    nextRouteSeq: fleet.nextRouteSeq,
    airframes: nextAirframes,
    cabinTemplates: fleet.cabinTemplates,
    manufacturerBacklog: nextBacklog,
    routeAssignments: nextRouteAssignments,
  };

  const economics = summarizeFleetEconomics(
    nextFleet,
    context.modelsById,
    context.currentYear,
    turnFlightHoursByAirframe,
    context.fuelPricePerKg,
    operatingStatusByAirframe,
  );

  deliveredAirframeIds.sort(compareUtf16);
  retiredAirframeIds.sort(compareUtf16);
  notifications.sort(
    (a, b) => compareUtf16(a.airframeId, b.airframeId) || compareUtf16(a.kind, b.kind),
  );

  return {
    fleet: nextFleet,
    economics,
    deliveredAirframeIds,
    retiredAirframeIds,
    notifications,
  };
}
