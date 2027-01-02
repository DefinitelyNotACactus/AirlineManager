import { describe, expect, it } from 'vitest';
import {
  createInitialState,
  deriveAirportRouteStatistics,
  type DemandSnapshot,
  type RouteAssignment,
} from '@/engine';
import { resolveDiskWorld } from '@tests/helpers/loadDiskDataset';

const world = resolveDiskWorld();
const originRegionId = world.demandInput.groundBridges.find(
  (bridge) => bridge.airportId === 'GRU',
)?.regionId;
if (originRegionId === undefined) {
  throw new Error('Expected a GRU catchment region');
}
const knownOriginRegionId = originRegionId;

function assignment(overrides: Partial<RouteAssignment> = {}): RouteAssignment {
  return {
    assignmentId: 'route-1',
    airframeId: 'airframe-1',
    airlineId: world.playerAirlineId,
    originAirportId: 'GRU',
    destinationAirportId: 'GIG',
    directionMode: 'round_trip',
    status: 'active',
    serviceMode: 'passenger',
    frequencyPerTurn: 4,
    fares: { economy: 100 },
    cargoRatePerTon: null,
    serviceByCabin: {},
    groundQuality: 0.7,
    ...overrides,
  };
}

function snapshot(odMarkets: DemandSnapshot['odMarkets']): DemandSnapshot {
  return {
    flightCabins: [],
    odMarkets,
    regionAirlines: [
      {
        regionId: knownOriginRegionId,
        airlineId: world.playerAirlineId,
        originPassengersBoarded: 18,
        marketShare: 0.3,
        awareness: 0.7,
        reputation: 0.8,
        ffpLockIn: 0.1,
      },
      {
        regionId: knownOriginRegionId,
        airlineId: 'rival',
        originPassengersBoarded: 50,
        marketShare: 0.7,
        awareness: 0.9,
        reputation: 0.9,
        ffpLockIn: 0.2,
      },
    ],
    diagnostics: {
      totalSystemPotentialDemand: 0,
      reachablePotentialDemand: 0,
      evaluatedOdPairs: 0,
      reachablePaths: 0,
      candidateItineraries: 0,
      iterationsRun: 0,
      residualSpill: 0,
      totalBoardedTrips: 0,
      totalDoNotFlyDemand: 0,
    },
  };
}

function market(origin: string, destination: string, potentialDemand: number) {
  return {
    originRegionId: origin,
    destinationRegionId: destination,
    distanceKm: 1,
    potentialDemand,
    boardedDemand: 0,
    doNotFlyDemand: potentialDemand,
    spilledDemand: 0,
    directShare: 0,
    connectingShare: 0,
    bySegment: {
      budget: {
        potentialDemand,
        boardedDemand: 0,
        doNotFlyDemand: potentialDemand,
        spilledDemand: 0,
      },
      leisure: { potentialDemand: 0, boardedDemand: 0, doNotFlyDemand: 0, spilledDemand: 0 },
      business: { potentialDemand: 0, boardedDemand: 0, doNotFlyDemand: 0, spilledDemand: 0 },
      first: { potentialDemand: 0, boardedDemand: 0, doNotFlyDemand: 0, spilledDemand: 0 },
    },
    airlineShares: [],
  };
}

describe('deriveAirportRouteStatistics', () => {
  it('counts only player assignments touching the airport across both statuses and deduplicates bridged regions', () => {
    const fleet = {
      ...createInitialState(1).fleet,
      routeAssignments: [
        assignment(),
        assignment({
          assignmentId: 'route-2',
          originAirportId: 'GIG',
          destinationAirportId: 'GRU',
          status: 'paused',
        }),
        assignment({
          assignmentId: 'route-3',
          originAirportId: 'BSB',
          destinationAirportId: 'GIG',
        }),
        assignment({ assignmentId: 'route-4', airlineId: 'rival' }),
      ],
    };
    const duplicateBridgeWorld = {
      ...world,
      demandInput: {
        ...world.demandInput,
        groundBridges: [
          ...world.demandInput.groundBridges,
          ...world.demandInput.groundBridges.filter(
            (bridge) => bridge.airportId === 'GRU' && bridge.regionId === knownOriginRegionId,
          ),
        ],
      },
    };
    const result = deriveAirportRouteStatistics(fleet, 'GRU', snapshot([]), duplicateBridgeWorld);

    expect(result.activeAssignmentCount).toBe(1);
    expect(result.pausedAssignmentCount).toBe(1);
    expect(result.totalAssignmentCount).toBe(2);
    expect(result.regions.filter((region) => region.regionId === knownOriginRegionId)).toHaveLength(
      1,
    );
  });

  it('sums unique outbound destination markets and uses only the player regional snapshot', () => {
    const [firstDestination, secondDestination] = world.demandInput.regions.filter(
      (region) => region.id !== knownOriginRegionId,
    );
    if (firstDestination === undefined || secondDestination === undefined) {
      throw new Error('Expected two distinct destination regions');
    }
    const result = deriveAirportRouteStatistics(
      createInitialState(1).fleet,
      'GRU',
      snapshot([
        market(knownOriginRegionId, firstDestination.id, 12),
        market(knownOriginRegionId, secondDestination.id, 23),
        market(knownOriginRegionId, firstDestination.id, 99),
        market(knownOriginRegionId, knownOriginRegionId, 50),
        market(firstDestination.id, knownOriginRegionId, 70),
      ]),
      world,
    );
    const region = result.regions.find((item) => item.regionId === knownOriginRegionId);

    expect(region).toMatchObject({
      population: world.demandInput.regions.find((item) => item.id === knownOriginRegionId)
        ?.population,
      outboundPotential: 35,
      playerBoarded: 18,
      playerMarketShare: 0.3,
      playerAwareness: 0.7,
      playerReputation: 0.8,
    });
  });

  it('returns null for unavailable snapshot and missing regional records', () => {
    const missingRegionWorld = {
      ...world,
      demandInput: {
        ...world.demandInput,
        regions: world.demandInput.regions.filter((region) => region.id !== knownOriginRegionId),
        groundBridges: [
          ...world.demandInput.groundBridges,
          { regionId: 'missing-region', airportId: 'GRU', travelMinutes: 1, transitCost: 1 },
        ],
      },
    };
    const result = deriveAirportRouteStatistics(
      createInitialState(1).fleet,
      'GRU',
      null,
      missingRegionWorld,
    );

    expect(result.regions.find((region) => region.regionId === knownOriginRegionId)).toMatchObject({
      population: null,
      outboundPotential: null,
      playerBoarded: null,
      playerMarketShare: null,
      playerAwareness: null,
      playerReputation: null,
    });
    expect(result.regions.find((region) => region.regionId === 'missing-region')).toMatchObject({
      population: null,
      outboundPotential: null,
    });
  });
});
