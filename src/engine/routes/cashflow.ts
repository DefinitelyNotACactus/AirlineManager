import type { CargoSnapshot } from '@/engine/cargo/types';
import { compareUtf16 } from '@/engine/demand/config';
import type { CabinClass, DemandSnapshot } from '@/engine/demand/types';
import type {
  FleetEconomicsSummary,
  FleetState,
  OnboardServiceProfile,
  RouteAssignment,
} from '@/engine/fleet/types';
import { resolveRouteAssignmentId } from '@/engine/routes/config';
import { computePerPassengerServiceCost } from '@/engine/routes/service';
import type {
  AirlineFinancialSummary,
  RouteFinancialRecord,
  TurnFinancialSnapshot,
} from '@/engine/routes/types';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';

interface RouteAccumulator {
  passengersBoarded: number;
  cargoCarriedTons: number;
  passengerRevenue: number;
  cargoRevenue: number;
  serviceCost: number;
}

interface AirlineAccumulator {
  passengerRevenue: number;
  cargoRevenue: number;
  fuelCost: number;
  maintenanceCost: number;
  serviceCost: number;
}

function isSafeKey(value: string): boolean {
  return !FORBIDDEN_RECORD_KEYS.includes(value);
}

function readOwnCabinService(
  serviceByCabin: Readonly<Partial<Record<CabinClass, OnboardServiceProfile>>>,
  cabin: CabinClass,
): OnboardServiceProfile | undefined {
  if (!Object.prototype.hasOwnProperty.call(serviceByCabin, cabin)) {
    return undefined;
  }
  return serviceByCabin[cabin];
}

function ensureAirlineAccumulator(
  accumulators: Map<string, AirlineAccumulator>,
  airlineId: string,
): AirlineAccumulator {
  const existing = accumulators.get(airlineId);
  if (existing !== undefined) {
    return existing;
  }
  const created: AirlineAccumulator = {
    passengerRevenue: 0,
    cargoRevenue: 0,
    fuelCost: 0,
    maintenanceCost: 0,
    serviceCost: 0,
  };
  accumulators.set(airlineId, created);
  return created;
}

export function resolveTurnCashflow(
  preTurnFleet: Readonly<FleetState>,
  demandSnapshot: Readonly<DemandSnapshot>,
  cargoSnapshot: Readonly<CargoSnapshot>,
  fleetEconomics: Readonly<FleetEconomicsSummary>,
): TurnFinancialSnapshot {
  const airlineAccumulators = new Map<string, AirlineAccumulator>();
  const airframeOwnerById = new Map<string, string>();

  for (const airframe of preTurnFleet.airframes) {
    if (isSafeKey(airframe.ownerId)) {
      ensureAirlineAccumulator(airlineAccumulators, airframe.ownerId);
      if (isSafeKey(airframe.airframeId) && !airframeOwnerById.has(airframe.airframeId)) {
        airframeOwnerById.set(airframe.airframeId, airframe.ownerId);
      }
    }
  }

  const activeRoutesById = new Map<string, RouteAssignment>();
  const routeAccumulators = new Map<string, RouteAccumulator>();

  for (const route of preTurnFleet.routeAssignments) {
    if (isSafeKey(route.airlineId)) {
      ensureAirlineAccumulator(airlineAccumulators, route.airlineId);
    }
    if (route.status === 'active' && !activeRoutesById.has(route.assignmentId)) {
      activeRoutesById.set(route.assignmentId, route);
      routeAccumulators.set(route.assignmentId, {
        passengersBoarded: 0,
        cargoCarriedTons: 0,
        passengerRevenue: 0,
        cargoRevenue: 0,
        serviceCost: 0,
      });
    }
  }

  for (const snap of demandSnapshot.flightCabins) {
    if (isSafeKey(snap.airlineId)) {
      const airlineAcc = ensureAirlineAccumulator(airlineAccumulators, snap.airlineId);
      airlineAcc.passengerRevenue += snap.revenue;
    }
    const assignmentId = resolveRouteAssignmentId(snap.flightEdgeId);
    const route = activeRoutesById.get(assignmentId);
    const routeAcc = routeAccumulators.get(assignmentId);
    if (route !== undefined && routeAcc !== undefined) {
      routeAcc.passengersBoarded += snap.passengersBoarded;
      routeAcc.passengerRevenue += snap.revenue;
      const profile = readOwnCabinService(route.serviceByCabin, snap.cabin);
      routeAcc.serviceCost += snap.passengersBoarded * computePerPassengerServiceCost(profile);
    }
  }

  for (const cargoSnap of cargoSnapshot.flightCargos) {
    if (isSafeKey(cargoSnap.airlineId)) {
      ensureAirlineAccumulator(airlineAccumulators, cargoSnap.airlineId);
    }
    const assignmentId = resolveRouteAssignmentId(cargoSnap.cargoEdgeId);
    const route = activeRoutesById.get(assignmentId);
    const routeAcc = routeAccumulators.get(assignmentId);
    if (route !== undefined && routeAcc !== undefined) {
      routeAcc.cargoCarriedTons += cargoSnap.carriedTons;
      if (route.cargoRatePerTon !== null) {
        routeAcc.cargoRevenue += cargoSnap.carriedTons * route.cargoRatePerTon;
      }
    }
  }

  for (const record of fleetEconomics.byAirframe) {
    const ownerId = airframeOwnerById.get(record.airframeId);
    if (ownerId !== undefined) {
      const airlineAcc = ensureAirlineAccumulator(airlineAccumulators, ownerId);
      airlineAcc.fuelCost += record.fuelCost;
      airlineAcc.maintenanceCost += record.maintenanceCost;
    }
  }

  const sortedRouteIds = Array.from(activeRoutesById.keys()).sort(compareUtf16);
  const byRoute: RouteFinancialRecord[] = [];
  for (const assignmentId of sortedRouteIds) {
    const route = activeRoutesById.get(assignmentId);
    const routeAcc = routeAccumulators.get(assignmentId);
    if (route === undefined || routeAcc === undefined) {
      continue;
    }
    if (isSafeKey(route.airlineId)) {
      const airlineAcc = ensureAirlineAccumulator(airlineAccumulators, route.airlineId);
      airlineAcc.cargoRevenue += routeAcc.cargoRevenue;
      airlineAcc.serviceCost += routeAcc.serviceCost;
    }
    byRoute.push({
      assignmentId: route.assignmentId,
      airframeId: route.airframeId,
      airlineId: route.airlineId,
      originAirportId: route.originAirportId,
      destinationAirportId: route.destinationAirportId,
      passengersBoarded: routeAcc.passengersBoarded,
      cargoCarriedTons: routeAcc.cargoCarriedTons,
      passengerRevenue: routeAcc.passengerRevenue,
      cargoRevenue: routeAcc.cargoRevenue,
      serviceCost: routeAcc.serviceCost,
      grossContribution: routeAcc.passengerRevenue + routeAcc.cargoRevenue - routeAcc.serviceCost,
    });
  }

  const sortedAirlineIds = Array.from(airlineAccumulators.keys()).sort(compareUtf16);
  const byAirline: AirlineFinancialSummary[] = [];
  let totalPassengerRevenue = 0;
  let totalCargoRevenue = 0;
  let totalOperatingCost = 0;
  let totalServiceCost = 0;
  let totalNetIncome = 0;

  for (const airlineId of sortedAirlineIds) {
    const airlineAcc = airlineAccumulators.get(airlineId);
    if (airlineAcc === undefined) {
      continue;
    }
    const operatingCost = airlineAcc.fuelCost + airlineAcc.maintenanceCost;
    const netIncome =
      airlineAcc.passengerRevenue +
      airlineAcc.cargoRevenue -
      operatingCost -
      airlineAcc.serviceCost;
    byAirline.push({
      airlineId,
      passengerRevenue: airlineAcc.passengerRevenue,
      cargoRevenue: airlineAcc.cargoRevenue,
      fuelCost: airlineAcc.fuelCost,
      maintenanceCost: airlineAcc.maintenanceCost,
      operatingCost,
      serviceCost: airlineAcc.serviceCost,
      netIncome,
    });
    totalPassengerRevenue += airlineAcc.passengerRevenue;
    totalCargoRevenue += airlineAcc.cargoRevenue;
    totalOperatingCost += operatingCost;
    totalServiceCost += airlineAcc.serviceCost;
    totalNetIncome += netIncome;
  }

  return {
    byRoute,
    byAirline,
    totalPassengerRevenue,
    totalCargoRevenue,
    totalOperatingCost,
    totalServiceCost,
    totalNetIncome,
  };
}
