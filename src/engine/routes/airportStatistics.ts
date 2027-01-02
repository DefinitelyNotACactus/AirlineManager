import type { DemandSnapshot } from '@/engine/demand/types';
import type { FleetState } from '@/engine/fleet/types';
import type { ResolvedWorld } from '@/engine/world/types';

export interface AirportRegionStatistics {
  readonly regionId: string;
  readonly population: number | null;
  readonly outboundPotential: number | null;
  readonly playerBoarded: number | null;
  readonly playerMarketShare: number | null;
  readonly playerAwareness: number | null;
  readonly playerReputation: number | null;
}

export interface AirportRouteStatistics {
  readonly activeAssignmentCount: number;
  readonly pausedAssignmentCount: number;
  readonly totalAssignmentCount: number;
  readonly regions: readonly AirportRegionStatistics[];
}

export function deriveAirportRouteStatistics(
  fleet: Readonly<FleetState>,
  airportId: string,
  snapshot: Readonly<DemandSnapshot> | null,
  world: Readonly<ResolvedWorld>,
): AirportRouteStatistics {
  let activeAssignmentCount = 0;
  let pausedAssignmentCount = 0;
  for (const assignment of fleet.routeAssignments) {
    if (
      assignment.airlineId !== world.playerAirlineId ||
      (assignment.originAirportId !== airportId && assignment.destinationAirportId !== airportId)
    ) {
      continue;
    }
    if (assignment.status === 'active') {
      activeAssignmentCount += 1;
    } else {
      pausedAssignmentCount += 1;
    }
  }

  const regionIds = new Set(
    world.demandInput.groundBridges
      .filter((bridge) => bridge.airportId === airportId)
      .map((bridge) => bridge.regionId),
  );
  const regions = [...regionIds].map((regionId): AirportRegionStatistics => {
    const region = world.demandInput.regions.find((item) => item.id === regionId);
    const regionalAirline = snapshot?.regionAirlines.find(
      (item) => item.regionId === regionId && item.airlineId === world.playerAirlineId,
    );
    const marketsByDestination = new Map<string, number>();
    for (const market of snapshot?.odMarkets ?? []) {
      if (market.originRegionId !== regionId || market.destinationRegionId === regionId) {
        continue;
      }
      if (!marketsByDestination.has(market.destinationRegionId)) {
        marketsByDestination.set(market.destinationRegionId, Math.max(0, market.potentialDemand));
      }
    }
    return {
      regionId,
      population: region?.population ?? null,
      outboundPotential:
        snapshot === null
          ? null
          : [...marketsByDestination.values()].reduce((total, demand) => total + demand, 0),
      playerBoarded: regionalAirline?.originPassengersBoarded ?? null,
      playerMarketShare: regionalAirline?.marketShare ?? null,
      playerAwareness: regionalAirline?.awareness ?? null,
      playerReputation: regionalAirline?.reputation ?? null,
    };
  });

  return {
    activeAssignmentCount,
    pausedAssignmentCount,
    totalAssignmentCount: activeAssignmentCount + pausedAssignmentCount,
    regions,
  };
}
