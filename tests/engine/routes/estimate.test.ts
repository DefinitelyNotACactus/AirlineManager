import { describe, expect, it } from 'vitest';
import {
  createInitialState,
  estimateRoute,
  grantStarterAircraft,
  projectFleetToCargoEdges,
  projectFleetToFlightEdges,
  type DemandSnapshot,
  type RouteAssignment,
} from '@/engine';
import { resolveDiskWorld } from '@tests/helpers/loadDiskDataset';

const world = resolveDiskWorld();
const initialState = createInitialState(41);
const starter = grantStarterAircraft(initialState, world);
if (starter === null) {
  throw new Error('Expected a starter airframe');
}
const airframe = starter.fleet.airframes[0];
if (airframe === undefined) {
  throw new Error('Expected an airframe');
}
const airframeId = airframe.airframeId;

function assignment(overrides: Partial<RouteAssignment> = {}): RouteAssignment {
  return {
    assignmentId: 'draft-route',
    airframeId,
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
    regionAirlines: [],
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

function market(originRegionId: string, destinationRegionId: string, potentialDemand: number) {
  return {
    originRegionId,
    destinationRegionId,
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

describe('estimateRoute', () => {
  it('projects the draft alone, sums distinct catchment markets, and computes proportional cabin totals', () => {
    const draft = assignment();
    const fleet = { ...starter.fleet, routeAssignments: [draft] };
    const edges = projectFleetToFlightEdges(fleet, world);
    const seats = edges.reduce(
      (total, edge) => total + edge.cabins.reduce((sum, cabin) => sum + cabin.seatsOffered, 0),
      0,
    );
    const originRegions = new Set(
      world.demandInput.groundBridges
        .filter((bridge) => bridge.airportId === 'GRU')
        .map((bridge) => bridge.regionId),
    );
    const destinationRegions = new Set(
      world.demandInput.groundBridges
        .filter((bridge) => bridge.airportId === 'GIG')
        .map((bridge) => bridge.regionId),
    );
    const origin = [...originRegions][0];
    const destination = [...destinationRegions][0];
    if (origin === undefined || destination === undefined) {
      throw new Error('Expected airport catchment regions');
    }
    const demand = 35;
    const result = estimateRoute(
      fleet,
      draft,
      snapshot([
        market(origin, destination, 20),
        market(origin, destination, 15),
        market(destination, origin, demand),
      ]),
      world,
    );
    expect(result.passengers?.center).toBeCloseTo(Math.min(seats, demand + 20));
    expect(result.load?.center).toBeCloseTo(Math.min(1, (demand + 20) / seats));
    expect(result.revenue.center).toBeCloseTo((result.passengers?.center ?? 0) * 100);
    expect(result.serviceCost.center).toBe(0);
    expect(result.grossContribution.center).toBe(result.revenue.center);
    const other = assignment({ assignmentId: 'existing-route', fares: { economy: 9_000 } });
    const withOtherAssignment = estimateRoute(
      { ...fleet, routeAssignments: [draft, other] },
      draft,
      snapshot([
        market(origin, destination, 20),
        market(origin, destination, 15),
        market(destination, origin, demand),
      ]),
      world,
    );
    expect(withOtherAssignment).toEqual(result);
  });

  it('saturates demand at offered seats and orders negative contribution bounds', () => {
    const draft = assignment({
      fares: { economy: 1 },
      serviceByCabin: {
        economy: {
          light_snack: 'free',
          hot_meal: 'free',
          non_alcoholic_beverages: 'free',
          alcoholic_beverages: 'free',
          headphones: 'free',
          blanket_and_pillow: 'free',
          amenity_kit: 'free',
        },
      },
    });
    const fleet = { ...starter.fleet, routeAssignments: [draft] };
    const edges = projectFleetToFlightEdges(fleet, world);
    const markets = edges.map((edge) => {
      const origin = world.demandInput.groundBridges.find(
        (bridge) => bridge.airportId === edge.originAirportId,
      )?.regionId;
      const destination = world.demandInput.groundBridges.find(
        (bridge) => bridge.airportId === edge.destinationAirportId,
      )?.regionId;
      if (origin === undefined || destination === undefined) throw new Error('Expected catchments');
      return market(origin, destination, 1_000_000);
    });
    const result = estimateRoute(fleet, draft, snapshot(markets), world);
    expect(result.load?.center).toBe(1);
    expect(result.passengers?.center).toBe(result.passengers?.high);
    expect(result.grossContribution.center).toBeLessThan(0);
    expect(result.grossContribution.low).toBeLessThan(result.grossContribution.center);
    expect(result.grossContribution.high).toBeGreaterThan(result.grossContribution.center);
  });

  it('returns zero for absent demand and capacity, and does not mutate the fleet', () => {
    const paused = assignment({ status: 'paused' });
    const fleet = { ...starter.fleet, routeAssignments: [paused] };
    const before = structuredClone(fleet);
    const result = estimateRoute(fleet, paused, snapshot([]), world);
    expect(result.passengers?.center).toBe(0);
    expect(result.load?.center).toBe(0);
    expect(result.cargoTons.center).toBe(0);
    expect(fleet).toEqual(before);

    const zeroFrequency = assignment({ frequencyPerTurn: 0 });
    const zeroResult = estimateRoute(
      { ...fleet, routeAssignments: [zeroFrequency] },
      zeroFrequency,
      snapshot([]),
      world,
    );
    expect(zeroResult.passengers?.center).toBe(0);
    expect(zeroResult.load?.center).toBe(0);
    expect(zeroResult.revenue.center).toBe(0);
  });

  it('estimates freighter cargo at half projected ton capacity and omits passenger metrics', () => {
    const sourceModel = world.aircraftModelsById[airframe.modelId];
    if (sourceModel === undefined) throw new Error('Expected starter model');
    const freighterWorld = {
      ...world,
      aircraftModelsById: {
        ...world.aircraftModelsById,
        estimateFreighter: { ...sourceModel, id: 'estimateFreighter', role: 'freighter' as const },
      },
    };
    const freighter = { ...airframe, modelId: 'estimateFreighter' };
    const draft = assignment({
      airframeId: freighter.airframeId,
      serviceMode: 'cargo',
      cargoRatePerTon: 10,
    });
    const fleet = { ...starter.fleet, airframes: [freighter], routeAssignments: [draft] };
    const projectedCapacity = projectFleetToCargoEdges(fleet, freighterWorld).reduce(
      (total, edge) => total + edge.cargoCapacityTons,
      0,
    );
    const result = estimateRoute(fleet, draft, snapshot([]), freighterWorld);
    expect(result.passengers).toBeNull();
    expect(result.load).toBeNull();
    expect(projectedCapacity).toBeGreaterThan(0);
    expect(result.cargoTons.center).toBeCloseTo(projectedCapacity / 2);
    expect(result.revenue.center).toBe(result.cargoTons.center * 10);
  });

  it('combines combi cabin fares with cargo revenue', () => {
    const sourceModel = world.aircraftModelsById[airframe.modelId];
    const template = starter.fleet.cabinTemplates.find(
      (entry) => entry.templateId === airframe.cabinTemplateId,
    );
    const economySection = template?.sections.find((section) => section.cabin === 'economy');
    if (sourceModel === undefined || template === undefined || economySection === undefined) {
      throw new Error('Expected starter cabin data');
    }
    const combiWorld = {
      ...world,
      aircraftModelsById: {
        ...world.aircraftModelsById,
        estimateCombi: { ...sourceModel, id: 'estimateCombi', role: 'combi' as const },
      },
    };
    const combiAirframe = { ...airframe, modelId: 'estimateCombi' };
    const combiTemplate = {
      ...template,
      modelId: 'estimateCombi',
      sections: [
        { ...economySection, lengthShare: 0.7 },
        {
          ...economySection,
          cabin: 'business' as const,
          abreastLayout: '2-2',
          pitchIn: 44,
          lengthShare: 0.3,
        },
      ],
    };
    const draft = assignment({
      airframeId: combiAirframe.airframeId,
      serviceMode: 'both',
      fares: { economy: 100, business: 400 },
      cargoRatePerTon: 20,
    });
    const fleet = {
      ...starter.fleet,
      airframes: [combiAirframe],
      cabinTemplates: [combiTemplate],
      routeAssignments: [draft],
    };
    const edges = projectFleetToFlightEdges(fleet, combiWorld);
    const origin = world.demandInput.groundBridges.find(
      (bridge) => bridge.airportId === 'GRU',
    )?.regionId;
    const destination = world.demandInput.groundBridges.find(
      (bridge) => bridge.airportId === 'GIG',
    )?.regionId;
    if (origin === undefined || destination === undefined) throw new Error('Expected catchments');
    const demand = 20;
    const demandSnapshot = snapshot([
      market(origin, destination, demand),
      market(destination, origin, demand),
    ]);
    const result = estimateRoute(fleet, draft, demandSnapshot, combiWorld);
    const passengerRevenue = edges.reduce((total, edge) => {
      const seats = edge.cabins.reduce((sum, cabin) => sum + cabin.seatsOffered, 0);
      const load = Math.min(1, demand / seats);
      return (
        total + edge.cabins.reduce((sum, cabin) => sum + cabin.seatsOffered * load * cabin.fare, 0)
      );
    }, 0);
    expect(edges.some((edge) => edge.cabins.some((cabin) => cabin.cabin === 'business'))).toBe(
      true,
    );
    expect(result.passengers?.center).toBeGreaterThan(0);
    expect(result.cargoTons.center).toBeGreaterThan(0);
    expect(result.revenue.center).toBeCloseTo(passengerRevenue + result.cargoTons.center * 20);
  });
});
