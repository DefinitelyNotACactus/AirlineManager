import { computeDistanceKm } from '@/engine/demand/geo';
import type { AirportNode, DemandSnapshot } from '@/engine/demand/types';
import { computeBlockMinutes } from '@/engine/fleet/lifecycle';
import type { AircraftModelSeed, FleetState, RouteAssignment } from '@/engine/fleet/types';
import { resolveRouteAssignmentId, WEEKS_PER_TURN } from '@/engine/routes/config';
import type { RouteFinancialRecord, TurnFinancialSnapshot } from '@/engine/routes/types';
import {
  FORBIDDEN_RECORD_KEYS,
  type AirportDisplayMeta,
  type ResolvedWorld,
} from '@/engine/world/types';

export interface RouteAssignmentHistory {
  readonly demandSnapshot: Pick<DemandSnapshot, 'flightCabins'>;
  readonly financials: Pick<TurnFinancialSnapshot, 'byRoute'>;
}

export interface RouteAssignmentEndpoint {
  readonly node: AirportNode;
  readonly metadata: AirportDisplayMeta | null;
}

export interface RouteAssignmentMetrics {
  readonly passengersBoarded: number | null;
  readonly cargoCarriedTons: number | null;
  readonly revenue: number | null;
  readonly serviceCost: number | null;
  readonly grossContribution: number | null;
  readonly loadFactor: number | null;
  readonly hasSpill: boolean | null;
}

export interface RouteAssignmentRow {
  readonly assignment: RouteAssignment;
  readonly origin: RouteAssignmentEndpoint | null;
  readonly destination: RouteAssignmentEndpoint | null;
  readonly homeBase: AirportDisplayMeta | null;
  readonly model: AircraftModelSeed | null;
  readonly weeklyFrequency: number;
  readonly blockMinutes: number | null;
  readonly hasRequiredRouteData: boolean;
  readonly lastTurn: RouteAssignmentMetrics | null;
}

interface CabinTotals {
  seats: number;
  boarded: number;
  hasSpill: boolean;
}

function readRecordValue<T>(record: Readonly<Record<string, T>>, key: string): T | null {
  return !FORBIDDEN_RECORD_KEYS.includes(key) && Object.hasOwn(record, key)
    ? (record[key] ?? null)
    : null;
}

function indexCabinTotals(
  flightCabins: DemandSnapshot['flightCabins'],
  playerAirlineId: string,
): ReadonlyMap<string, CabinTotals> {
  const totalsById = new Map<string, CabinTotals>();
  for (const cabin of flightCabins) {
    if (cabin.airlineId !== playerAirlineId) {
      continue;
    }
    const assignmentId = resolveRouteAssignmentId(cabin.flightEdgeId);
    const totals = totalsById.get(assignmentId) ?? { seats: 0, boarded: 0, hasSpill: false };
    totals.seats += cabin.seatsOffered;
    totals.boarded += cabin.passengersBoarded;
    totals.hasSpill ||= cabin.spilledDemand > 0;
    totalsById.set(assignmentId, totals);
  }
  return totalsById;
}

function deriveLastTurnMetrics(
  assignment: Readonly<RouteAssignment>,
  financials: Readonly<RouteFinancialRecord> | undefined,
  cabinTotals: Readonly<CabinTotals> | undefined,
): RouteAssignmentMetrics | null {
  if (financials === undefined && cabinTotals === undefined) {
    return null;
  }
  const carriesPassengers = assignment.serviceMode !== 'cargo';
  return {
    passengersBoarded: carriesPassengers ? (financials?.passengersBoarded ?? null) : null,
    cargoCarriedTons:
      assignment.serviceMode !== 'passenger' ? (financials?.cargoCarriedTons ?? null) : null,
    revenue:
      financials === undefined ? null : financials.passengerRevenue + financials.cargoRevenue,
    serviceCost: carriesPassengers ? (financials?.serviceCost ?? null) : null,
    grossContribution: financials?.grossContribution ?? null,
    loadFactor:
      cabinTotals !== undefined && cabinTotals.seats > 0
        ? cabinTotals.boarded / cabinTotals.seats
        : null,
    hasSpill: cabinTotals?.hasSpill ?? null,
  };
}

export function deriveAssignmentRows(
  fleet: Readonly<FleetState>,
  world: Readonly<ResolvedWorld>,
  lastTurn: Readonly<RouteAssignmentHistory> | null = null,
  invalidatedAssignmentIds?: ReadonlySet<string>,
): readonly RouteAssignmentRow[] {
  const { playerAirlineId, airportsMeta, aircraftModelsById } = world;
  const endpointsById = new Map<string, RouteAssignmentEndpoint>();
  for (const node of world.demandInput.airports) {
    if (!endpointsById.has(node.id) && !FORBIDDEN_RECORD_KEYS.includes(node.id)) {
      endpointsById.set(node.id, { node, metadata: readRecordValue(airportsMeta, node.id) });
    }
  }
  const airframesById = new Map(fleet.airframes.map((airframe) => [airframe.airframeId, airframe]));
  const financialsById = new Map<string, RouteFinancialRecord>();
  for (const financials of lastTurn?.financials.byRoute ?? []) {
    if (financials.airlineId === playerAirlineId) {
      financialsById.set(financials.assignmentId, financials);
    }
  }
  const totalsById = indexCabinTotals(lastTurn?.demandSnapshot.flightCabins ?? [], playerAirlineId);
  const rows: RouteAssignmentRow[] = [];
  for (const assignment of fleet.routeAssignments) {
    if (assignment.airlineId !== playerAirlineId) {
      continue;
    }
    const { assignmentId } = assignment;
    const origin = endpointsById.get(assignment.originAirportId) ?? null;
    const destination = endpointsById.get(assignment.destinationAirportId) ?? null;
    const airframe = airframesById.get(assignment.airframeId);
    const homeBaseId = airframe?.homeBaseAirportId ?? null;
    const model =
      airframe === undefined ? null : readRecordValue(aircraftModelsById, airframe.modelId);
    rows.push({
      assignment,
      origin,
      destination,
      homeBase: homeBaseId === null ? null : readRecordValue(airportsMeta, homeBaseId),
      model,
      weeklyFrequency: assignment.frequencyPerTurn / WEEKS_PER_TURN,
      blockMinutes:
        model !== null && origin !== null && destination !== null
          ? computeBlockMinutes(
              computeDistanceKm(origin.node, destination.node),
              model.cruiseSpeedKts,
            )
          : null,
      hasRequiredRouteData:
        model !== null && origin?.metadata != null && destination?.metadata != null,
      lastTurn: invalidatedAssignmentIds?.has(assignmentId)
        ? null
        : deriveLastTurnMetrics(
            assignment,
            financialsById.get(assignmentId),
            totalsById.get(assignmentId),
          ),
    });
  }
  return rows;
}
