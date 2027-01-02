import { projectFleetToCargoEdges } from '@/engine/cargo/project';
import type { DemandSnapshot } from '@/engine/demand/types';
import { projectFleetToFlightEdges } from '@/engine/fleet/projectEdges';
import type { FleetState, RouteAssignment } from '@/engine/fleet/types';
import { computePerPassengerServiceCost } from '@/engine/routes/service';
import type { ResolvedWorld } from '@/engine/world/types';

export interface RouteEstimateRange {
  readonly low: number;
  readonly center: number;
  readonly high: number;
}

export interface RouteEstimate {
  readonly passengers: RouteEstimateRange | null;
  readonly load: RouteEstimateRange | null;
  readonly cargoTons: RouteEstimateRange;
  readonly revenue: RouteEstimateRange;
  readonly serviceCost: RouteEstimateRange;
  readonly grossContribution: RouteEstimateRange;
}

function boundedRange(
  center: number,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
): RouteEstimateRange {
  const margin = Math.abs(center) * 0.2;
  return {
    low: Math.max(min, center - margin),
    center,
    high: Math.min(max, center + margin),
  };
}

function catchmentRegions(world: Readonly<ResolvedWorld>, airportId: string): ReadonlySet<string> {
  return new Set(
    world.demandInput.groundBridges
      .filter((bridge) => bridge.airportId === airportId)
      .map((bridge) => bridge.regionId),
  );
}

function potentialDemand(
  snapshot: Readonly<DemandSnapshot>,
  originRegions: ReadonlySet<string>,
  destinationRegions: ReadonlySet<string>,
): number {
  const pairs = new Set<string>();
  let total = 0;
  for (const market of snapshot.odMarkets) {
    if (
      market.originRegionId === market.destinationRegionId ||
      !originRegions.has(market.originRegionId) ||
      !destinationRegions.has(market.destinationRegionId)
    ) {
      continue;
    }
    const key = JSON.stringify([market.originRegionId, market.destinationRegionId]);
    if (!pairs.has(key)) {
      pairs.add(key);
      total += Math.max(0, market.potentialDemand);
    }
  }
  return total;
}

export function estimateRoute(
  fleet: Readonly<FleetState>,
  assignment: Readonly<RouteAssignment>,
  snapshot: Readonly<DemandSnapshot>,
  world: Readonly<ResolvedWorld>,
): RouteEstimate {
  const draftFleet: FleetState = {
    ...fleet,
    routeAssignments: [assignment],
  };
  const flightEdges = projectFleetToFlightEdges(draftFleet, world);
  const cargoEdges = projectFleetToCargoEdges(draftFleet, world);
  const passengerEstimate =
    assignment.serviceMode === 'cargo'
      ? null
      : (() => {
          let passengers = 0;
          let offeredSeats = 0;
          let revenue = 0;
          let serviceCost = 0;
          for (const edge of flightEdges) {
            const demand = potentialDemand(
              snapshot,
              catchmentRegions(world, edge.originAirportId),
              catchmentRegions(world, edge.destinationAirportId),
            );
            const edgeSeats = edge.cabins.reduce((sum, cabin) => sum + cabin.seatsOffered, 0);
            const edgeLoad = edgeSeats <= 0 ? 0 : Math.min(1, demand / edgeSeats);
            for (const cabin of edge.cabins) {
              const boarded = cabin.seatsOffered * edgeLoad;
              passengers += boarded;
              offeredSeats += cabin.seatsOffered;
              revenue += boarded * cabin.fare;
              serviceCost +=
                boarded * computePerPassengerServiceCost(assignment.serviceByCabin[cabin.cabin]);
            }
          }
          return { passengers, offeredSeats, revenue, serviceCost };
        })();
  const cargoTons = cargoEdges.reduce((total, edge) => total + edge.cargoCapacityTons * 0.5, 0);
  const cargoRevenue = cargoTons * (assignment.cargoRatePerTon ?? 0);
  const passengerRevenue = passengerEstimate?.revenue ?? 0;
  const serviceCost = passengerEstimate?.serviceCost ?? 0;
  const revenue = passengerRevenue + cargoRevenue;
  const grossContribution = revenue - serviceCost;
  const load =
    passengerEstimate === null
      ? null
      : passengerEstimate.offeredSeats <= 0
        ? 0
        : passengerEstimate.passengers / passengerEstimate.offeredSeats;

  return {
    passengers:
      passengerEstimate === null
        ? null
        : boundedRange(passengerEstimate.passengers, 0, passengerEstimate.offeredSeats),
    load: load === null ? null : boundedRange(Math.min(1, Math.max(0, load)), 0, 1),
    cargoTons: boundedRange(cargoTons, 0),
    revenue: boundedRange(revenue, 0),
    serviceCost: boundedRange(serviceCost, 0),
    grossContribution: boundedRange(grossContribution),
  };
}
