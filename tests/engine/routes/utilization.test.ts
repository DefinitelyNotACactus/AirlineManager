import { describe, expect, it } from 'vitest';
import {
  computeAirframeUtilization,
  computeBlockMinutes,
  computeDistanceKm,
  computeMaxWeeklyRouteFrequency,
  computeRouteBlockMinutes,
  createEmptyFleetState,
  getDirectionLegMultiplier,
  MAX_AIRFRAME_UTILIZATION_MINUTES,
  MAX_UTILIZATION_HOURS_PER_TURN,
} from '@/engine';
import type {
  AircraftModelSeed,
  AirframeInstance,
  AirportNode,
  FleetState,
  ResolvedWorld,
  RouteAssignment,
} from '@/engine';

const A320NEO: AircraftModelSeed = {
  id: 'a320neo',
  manufacturerId: 'airbus',
  family: 'A320neo',
  name: 'Airbus A320neo',
  role: 'passenger',
  launchYear: 2016,
  endOfProductionYear: null,
  cruiseSpeedKts: 447,
  rangeKm: 6300,
  minRunwayFt: 6800,
  certifications: ['FAA', 'EASA'],
  cabinLengthIn: 1080,
  cabinWidthIn: 126,
  aisleCount: 1,
  aisleWidthIn: 18,
  galleyLavLengthIn: 180,
  maxExitLimit: 194,
  bellyCargoTons: 16.5,
  totalCargoTons: 16.5,
  listPrice: 110_600_000,
  fuelBurnPerHour: 2400,
  baseMaintenancePerTurn: 180_000,
  baseMaintenancePerFlightHour: 620,
  expectedLifespanTurns: 300,
  baseLeadTurns: 6,
  monthlyProductionRate: 12,
};

const JFK: AirportNode = {
  id: 'JFK',
  lat: 40.6413,
  lon: -73.7781,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const LAX: AirportNode = {
  id: 'LAX',
  lat: 33.9416,
  lon: -118.4085,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const ORD: AirportNode = {
  id: 'ORD',
  lat: 41.9742,
  lon: -87.9073,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

function makeWorld(
  airports: readonly AirportNode[] = [JFK, LAX, ORD],
  modelsById: Readonly<Record<string, AircraftModelSeed>> = { [A320NEO.id]: A320NEO },
): ResolvedWorld {
  return {
    asOf: '2026-01-01',
    datasetVersion: 'test',
    scenarioId: 'test',
    startYear: 2026,
    startMonthIndex: 0,
    playerAirlineId: 'air_1',
    demandInput: {
      regions: [],
      airports,
      groundBridges: [],
      flightEdges: [],
    },
    airportsMeta: {},
    regionsMeta: {},
    bridgesMeta: {},
    airlinesMeta: {},
    manufacturersById: {},
    aircraftModelsById: modelsById,
    previewBaseline: { cash: 0, profitLoss: 0, debt: 0, cargoTons: 0 },
    warnings: [],
  };
}

function makeAirframe(overrides: Partial<AirframeInstance> = {}): AirframeInstance {
  return {
    airframeId: 'af-000001',
    modelId: A320NEO.id,
    ownerId: 'air_1',
    ownershipType: 'owned',
    status: 'active',
    orderTurn: 0,
    deliveryTurn: 6,
    ageTurns: 0,
    flightHours: 0,
    condition: 1,
    cabinTemplateId: 'tpl-1',
    homeBaseAirportId: 'JFK',
    ...overrides,
  };
}

function makeRoute(overrides: Partial<RouteAssignment> = {}): RouteAssignment {
  return {
    assignmentId: 'rt-000001',
    airframeId: 'af-000001',
    airlineId: 'air_1',
    originAirportId: 'JFK',
    destinationAirportId: 'LAX',
    directionMode: 'round_trip',
    status: 'active',
    serviceMode: 'passenger',
    frequencyPerTurn: 10,
    fares: { economy: 300 },
    cargoRatePerTon: null,
    serviceByCabin: {},
    groundQuality: 0.7,
    ...overrides,
  };
}

function makeFleet(
  airframes: readonly AirframeInstance[] = [makeAirframe()],
  routeAssignments: readonly RouteAssignment[] = [],
): FleetState {
  return {
    ...createEmptyFleetState(),
    airframes,
    routeAssignments,
  };
}

describe('route utilization constants and direction multiplier', () => {
  it('unifies MAX_AIRFRAME_UTILIZATION_MINUTES with MAX_UTILIZATION_HOURS_PER_TURN', () => {
    expect(MAX_UTILIZATION_HOURS_PER_TURN).toBe(600);
    expect(MAX_AIRFRAME_UTILIZATION_MINUTES).toBe(36_000);
  });

  it('returns 2 for round_trip and 1 for one_way', () => {
    expect(getDirectionLegMultiplier('round_trip')).toBe(2);
    expect(getDirectionLegMultiplier('one_way')).toBe(1);
  });
});

describe('computeRouteBlockMinutes', () => {
  it('scales single-leg block minutes by direction multiplier and frequency', () => {
    const distanceKm = computeDistanceKm(JFK, LAX);
    const singleLeg = computeBlockMinutes(distanceKm, A320NEO.cruiseSpeedKts);

    expect(computeRouteBlockMinutes(distanceKm, A320NEO.cruiseSpeedKts, 'one_way', 1)).toBe(
      singleLeg,
    );
    expect(computeRouteBlockMinutes(distanceKm, A320NEO.cruiseSpeedKts, 'round_trip', 1)).toBe(
      singleLeg * 2,
    );
    expect(computeRouteBlockMinutes(distanceKm, A320NEO.cruiseSpeedKts, 'one_way', 7)).toBe(
      singleLeg * 7,
    );
    expect(computeRouteBlockMinutes(distanceKm, A320NEO.cruiseSpeedKts, 'round_trip', 7)).toBe(
      singleLeg * 2 * 7,
    );
  });

  it('returns 0 for non-positive or non-finite frequencyPerTurn', () => {
    expect(computeRouteBlockMinutes(1000, 450, 'round_trip', 0)).toBe(0);
    expect(computeRouteBlockMinutes(1000, 450, 'one_way', -4)).toBe(0);
    expect(computeRouteBlockMinutes(1000, 450, 'round_trip', Number.NaN)).toBe(0);
    expect(computeRouteBlockMinutes(1000, 450, 'round_trip', Number.POSITIVE_INFINITY)).toBe(0);
    expect(computeRouteBlockMinutes(1000, 450, 'one_way', Number.NEGATIVE_INFINITY)).toBe(0);
  });
});

describe('computeAirframeUtilization', () => {
  it('returns zero utilization summary when airframe or model is missing or forbidden', () => {
    const world = makeWorld();
    const zero = {
      usedMinutes: 0,
      maxMinutes: MAX_AIRFRAME_UTILIZATION_MINUTES,
      remainingMinutes: MAX_AIRFRAME_UTILIZATION_MINUTES,
      utilizationRatio: 0,
    };

    expect(computeAirframeUtilization(makeFleet([]), 'af-missing', world)).toEqual(zero);
    expect(
      computeAirframeUtilization(
        makeFleet([makeAirframe({ modelId: 'unknown_model' })]),
        'af-000001',
        world,
      ),
    ).toEqual(zero);
    expect(
      computeAirframeUtilization(
        makeFleet([makeAirframe({ modelId: '__proto__' })]),
        'af-000001',
        world,
      ),
    ).toEqual(zero);
  });

  it('sums active routes on the target airframe only, ignoring paused, other airframes, excluded id, and missing/forbidden airports', () => {
    const world = makeWorld([
      JFK,
      LAX,
      ORD,
      { ...JFK, id: 'constructor' },
      { ...JFK, id: 'JFK', lat: 0, lon: 0 },
    ]);
    const fleet = makeFleet(
      [makeAirframe({ airframeId: 'af-000001' }), makeAirframe({ airframeId: 'af-000002' })],
      [
        makeRoute({
          assignmentId: 'rt-active-rt',
          originAirportId: 'JFK',
          destinationAirportId: 'LAX',
          directionMode: 'round_trip',
          frequencyPerTurn: 10,
        }),
        makeRoute({
          assignmentId: 'rt-active-ow',
          originAirportId: 'JFK',
          destinationAirportId: 'ORD',
          directionMode: 'one_way',
          frequencyPerTurn: 5,
        }),
        makeRoute({
          assignmentId: 'rt-paused',
          originAirportId: 'JFK',
          destinationAirportId: 'LAX',
          status: 'paused',
          frequencyPerTurn: 20,
        }),
        makeRoute({
          assignmentId: 'rt-excluded',
          originAirportId: 'JFK',
          destinationAirportId: 'LAX',
          frequencyPerTurn: 15,
        }),
        makeRoute({
          assignmentId: 'rt-other-af',
          airframeId: 'af-000002',
          originAirportId: 'JFK',
          destinationAirportId: 'LAX',
          frequencyPerTurn: 30,
        }),
        makeRoute({
          assignmentId: 'rt-missing-apt',
          originAirportId: 'JFK',
          destinationAirportId: 'ZZZ',
          frequencyPerTurn: 10,
        }),
        makeRoute({
          assignmentId: 'rt-forbidden-apt',
          originAirportId: 'constructor',
          destinationAirportId: 'LAX',
          frequencyPerTurn: 10,
        }),
      ],
    );

    const expectedRt = computeRouteBlockMinutes(
      computeDistanceKm(JFK, LAX),
      A320NEO.cruiseSpeedKts,
      'round_trip',
      10,
    );
    const expectedOw = computeRouteBlockMinutes(
      computeDistanceKm(JFK, ORD),
      A320NEO.cruiseSpeedKts,
      'one_way',
      5,
    );
    const expectedUsed = expectedRt + expectedOw;

    expect(computeAirframeUtilization(fleet, 'af-000001', world, 'rt-excluded')).toEqual({
      usedMinutes: expectedUsed,
      maxMinutes: 36_000,
      remainingMinutes: 36_000 - expectedUsed,
      utilizationRatio: expectedUsed / 36_000,
    });
  });

  it('handles exact 36_000-minute boundary and clamps remainingMinutes at 0 when over budget', () => {
    const world = makeWorld([
      { ...JFK, id: 'AAA', lat: 0, lon: 0 },
      { ...JFK, id: 'BBB', lat: 0, lon: 0 },
    ]);
    const exactSingleLeg = computeBlockMinutes(0, A320NEO.cruiseSpeedKts);
    expect(exactSingleLeg).toBe(30);

    const atCapFleet = makeFleet(
      [makeAirframe()],
      [
        makeRoute({
          assignmentId: 'rt-cap',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          directionMode: 'round_trip',
          frequencyPerTurn: 600,
        }),
      ],
    );
    expect(computeAirframeUtilization(atCapFleet, 'af-000001', world)).toEqual({
      usedMinutes: 36_000,
      maxMinutes: 36_000,
      remainingMinutes: 0,
      utilizationRatio: 1,
    });

    const overCapFleet = makeFleet(
      [makeAirframe()],
      [
        makeRoute({
          assignmentId: 'rt-over-a',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          directionMode: 'round_trip',
          frequencyPerTurn: 400,
        }),
        makeRoute({
          assignmentId: 'rt-over-b',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          directionMode: 'round_trip',
          frequencyPerTurn: 215,
        }),
        makeRoute({
          assignmentId: 'rt-bad-zero',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          frequencyPerTurn: 0,
        }),
        makeRoute({
          assignmentId: 'rt-bad-neg',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          frequencyPerTurn: -5,
        }),
        makeRoute({
          assignmentId: 'rt-bad-nan',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          frequencyPerTurn: Number.NaN,
        }),
        makeRoute({
          assignmentId: 'rt-bad-inf',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          frequencyPerTurn: Number.POSITIVE_INFINITY,
        }),
      ],
    );
    expect(computeAirframeUtilization(overCapFleet, 'af-000001', world)).toEqual({
      usedMinutes: 36_900,
      maxMinutes: 36_000,
      remainingMinutes: 0,
      utilizationRatio: 36_900 / 36_000,
    });
  });
});

describe('computeMaxWeeklyRouteFrequency', () => {
  it('accounts for direction, excludes the edited assignment, and includes the exact utilization boundary', () => {
    const origin: AirportNode = { ...JFK, id: 'AAA', lat: 0, lon: 0 };
    const destination: AirportNode = { ...JFK, id: 'BBB', lat: 0, lon: 0 };
    const world = makeWorld([origin, destination]);
    const fleet = makeFleet(
      [makeAirframe()],
      [
        makeRoute({
          assignmentId: 'rt-cap',
          originAirportId: origin.id,
          destinationAirportId: destination.id,
          directionMode: 'round_trip',
          frequencyPerTurn: 600,
        }),
      ],
    );

    expect(
      computeMaxWeeklyRouteFrequency(
        fleet,
        'af-000001',
        origin.id,
        destination.id,
        'one_way',
        world,
      ),
    ).toBe(0);
    expect(
      computeMaxWeeklyRouteFrequency(
        fleet,
        'af-000001',
        origin.id,
        destination.id,
        'one_way',
        world,
        'rt-cap',
      ),
    ).toBe(300);
    expect(
      computeMaxWeeklyRouteFrequency(
        fleet,
        'af-000001',
        origin.id,
        destination.id,
        'round_trip',
        world,
        'rt-cap',
      ),
    ).toBe(150);

    const exactWeeklyBlock = computeRouteBlockMinutes(
      computeDistanceKm(origin, destination),
      A320NEO.cruiseSpeedKts,
      'round_trip',
      4,
    );
    expect(exactWeeklyBlock * 150).toBe(MAX_AIRFRAME_UTILIZATION_MINUTES);
  });

  it('returns zero when route or aircraft data is unavailable', () => {
    const world = makeWorld();
    expect(
      computeMaxWeeklyRouteFrequency(
        makeFleet([]),
        'af-missing',
        JFK.id,
        LAX.id,
        'round_trip',
        world,
      ),
    ).toBe(0);
    expect(
      computeMaxWeeklyRouteFrequency(
        makeFleet(),
        'af-000001',
        JFK.id,
        'missing',
        'round_trip',
        world,
      ),
    ).toBe(0);
  });
});
