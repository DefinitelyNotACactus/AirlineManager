import { describe, expect, it } from 'vitest';
import {
  advanceFleetTurn,
  BASE_CONDITION_DECAY_PER_TURN,
  computeAirframeMarketValue,
  computeAirframeOperatingCost,
  computeBlockMinutes,
  computeDistanceKm,
  createEmptyFleetState,
  FLIGHT_HOUR_CONDITION_DECAY,
  KNOTS_TO_KMH,
  RETIREMENT_CONDITION_THRESHOLD,
  STORAGE_CONDITION_DECAY_FACTOR,
  TURNAROUND_BLOCK_BUFFER_MIN,
} from '@/engine';
import type {
  AircraftModelSeed,
  AirframeInstance,
  FleetState,
  FleetTurnContext,
  ManufacturerBacklogState,
  RouteAssignment,
} from '@/engine';
import type { GeoPoint } from '@/engine/demand/geo';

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
  certifications: ['ANAC', 'CAAC', 'EASA', 'FAA', 'JCAB', 'UK_CAA'],
  cabinLengthIn: 1080,
  cabinWidthIn: 126,
  aisleCount: 1,
  aisleWidthIn: 18,
  galleyLavLengthIn: 180,
  maxExitLimit: 194,
  bellyCargoTons: 16.5,
  totalCargoTons: 16.5,
  listPrice: 110_600_000,
  fuelBurnPerHour: 2_400,
  baseMaintenancePerTurn: 180_000,
  baseMaintenancePerFlightHour: 620,
  expectedLifespanTurns: 300,
  baseLeadTurns: 6,
  monthlyProductionRate: 3,
};

const B787_9: AircraftModelSeed = {
  ...A320NEO,
  id: 'b787_9',
  manufacturerId: 'boeing',
  family: '787',
  name: 'Boeing 787-9',
  cruiseSpeedKts: 488,
  rangeKm: 14140,
  minRunwayFt: 9200,
  aisleCount: 2,
  listPrice: 292_500_000,
  expectedLifespanTurns: 360,
};

const JFK: GeoPoint = { lat: 40.6413, lon: -73.7781 };
const LAX: GeoPoint = { lat: 33.9416, lon: -118.4085 };
const LHR: GeoPoint = { lat: 51.47, lon: -0.4543 };

const AIRPORTS: Readonly<Record<string, GeoPoint>> = {
  JFK,
  LAX,
  LHR,
};

const MODELS: Readonly<Record<string, AircraftModelSeed>> = {
  [A320NEO.id]: A320NEO,
  [B787_9.id]: B787_9,
};

function makeAirframe(overrides: Partial<AirframeInstance>): AirframeInstance {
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
    homeBaseAirportId: null,
    ...overrides,
  };
}

function makeAssignment(overrides: Partial<RouteAssignment>): RouteAssignment {
  return {
    assignmentId: 'asg-1',
    airframeId: 'af-000001',
    airlineId: 'air_1',
    originAirportId: 'JFK',
    destinationAirportId: 'LAX',
    directionMode: 'round_trip',
    status: 'active',
    serviceMode: 'passenger',
    frequencyPerTurn: 10,
    fares: { economy: 250 },
    cargoRatePerTon: null,
    serviceByCabin: {},
    groundQuality: 0.7,
    ...overrides,
  };
}

function deepFreezeFleet(fleet: FleetState): FleetState {
  for (const af of fleet.airframes) {
    Object.freeze(af);
  }
  for (const tpl of fleet.cabinTemplates) {
    Object.freeze(tpl.sections);
    Object.freeze(tpl);
  }
  for (const entry of Object.values(fleet.manufacturerBacklog)) {
    Object.freeze(entry);
  }
  for (const asg of fleet.routeAssignments) {
    Object.freeze(asg.fares);
    Object.freeze(asg);
  }
  Object.freeze(fleet.airframes);
  Object.freeze(fleet.cabinTemplates);
  Object.freeze(fleet.manufacturerBacklog);
  Object.freeze(fleet.routeAssignments);
  return Object.freeze(fleet);
}

function makeContext(overrides: Partial<FleetTurnContext> = {}): FleetTurnContext {
  return {
    modelsById: MODELS,
    airportCoordsById: AIRPORTS,
    currentYear: 2026,
    ...overrides,
  };
}

describe('fleet lifecycle constants', () => {
  it('exports exact R5 lifecycle constants', () => {
    expect(BASE_CONDITION_DECAY_PER_TURN).toBe(0.0015);
    expect(FLIGHT_HOUR_CONDITION_DECAY).toBe(0.000005);
    expect(STORAGE_CONDITION_DECAY_FACTOR).toBe(0.25);
    expect(RETIREMENT_CONDITION_THRESHOLD).toBe(0.25);
    expect(TURNAROUND_BLOCK_BUFFER_MIN).toBe(30);
    expect(KNOTS_TO_KMH).toBe(1.852);
  });
});

describe('computeBlockMinutes', () => {
  it('computes rounded cruise time plus turnaround buffer', () => {
    expect(computeBlockMinutes(1000, 447)).toBe(
      Math.round((1000 / (447 * 1.852)) * 60) + TURNAROUND_BLOCK_BUFFER_MIN,
    );
    const jfkLaxKm = computeDistanceKm(JFK, LAX);
    expect(computeBlockMinutes(jfkLaxKm, A320NEO.cruiseSpeedKts)).toBe(
      Math.round((jfkLaxKm / (A320NEO.cruiseSpeedKts * KNOTS_TO_KMH)) * 60) + 30,
    );
  });

  it('returns turnaround buffer for zero, negative, or non-finite inputs', () => {
    expect(computeBlockMinutes(0, 450)).toBe(TURNAROUND_BLOCK_BUFFER_MIN);
    expect(computeBlockMinutes(-500, 450)).toBe(TURNAROUND_BLOCK_BUFFER_MIN);
    expect(computeBlockMinutes(Number.NaN, 450)).toBe(TURNAROUND_BLOCK_BUFFER_MIN);
    expect(computeBlockMinutes(Number.POSITIVE_INFINITY, 450)).toBe(TURNAROUND_BLOCK_BUFFER_MIN);
    expect(computeBlockMinutes(1000, 0)).toBe(TURNAROUND_BLOCK_BUFFER_MIN);
    expect(computeBlockMinutes(1000, -100)).toBe(TURNAROUND_BLOCK_BUFFER_MIN);
    expect(computeBlockMinutes(1000, Number.NaN)).toBe(TURNAROUND_BLOCK_BUFFER_MIN);
    expect(computeBlockMinutes(1000, Number.POSITIVE_INFINITY)).toBe(TURNAROUND_BLOCK_BUFFER_MIN);
  });
});

describe('advanceFleetTurn deliveries and backlog', () => {
  it('keeps on_order airframes pending before deliveryTurn and delivers at or after deliveryTurn', () => {
    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({ airframeId: 'af-000001', status: 'on_order', deliveryTurn: 5 }),
        makeAirframe({ airframeId: 'af-000002', status: 'on_order', deliveryTurn: 6 }),
        makeAirframe({ airframeId: 'af-000003', status: 'on_order', deliveryTurn: 7 }),
      ],
      manufacturerBacklog: {
        [A320NEO.id]: { queuedUnits: 1 },
      },
    });

    const result = advanceFleetTurn(fleet, 6, makeContext({ fuelPricePerKg: 1.25 }));

    expect(result.deliveredAirframeIds).toEqual(['af-000001', 'af-000002']);
    expect(result.retiredAirframeIds).toEqual([]);
    expect(result.fleet.airframes.map((af) => af.status)).toEqual(['active', 'active', 'on_order']);
    expect(result.fleet.airframes[0]?.ageTurns).toBe(0);
    expect(result.fleet.airframes[0]?.flightHours).toBe(0);
    expect(result.fleet.airframes[0]?.condition).toBe(1);
    expect(result.fleet.manufacturerBacklog[A320NEO.id]).toEqual({ queuedUnits: 0 });
    expect(result.economics.totalOperatingCost).toBe(0);
    expect(result.economics.activeCount).toBe(2);
    expect(result.economics.onOrderCount).toBe(1);
    expect(result.economics.totalMarketValue).toBe(2 * A320NEO.listPrice);
    expect(result.notifications).toEqual([
      {
        kind: 'delivered',
        airframeId: 'af-000001',
        modelId: A320NEO.id,
        message: 'af-000001 (Airbus A320neo) has been delivered and entered active service.',
      },
      {
        kind: 'delivered',
        airframeId: 'af-000002',
        modelId: A320NEO.id,
        message: 'af-000002 (Airbus A320neo) has been delivered and entered active service.',
      },
    ]);
    expect(fleet.manufacturerBacklog[A320NEO.id]?.queuedUnits).toBe(1);
    expect(fleet.airframes[0]?.status).toBe('on_order');
  });

  it('normalizes negative or non-finite nextTurn to 0 and falls back to modelId when model missing on delivery', () => {
    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({
          airframeId: 'af-000001',
          modelId: 'mystery_jet',
          status: 'on_order',
          deliveryTurn: 0,
        }),
      ],
    });

    const result = advanceFleetTurn(fleet, -5, makeContext());
    expect(result.deliveredAirframeIds).toEqual(['af-000001']);
    expect(result.fleet.manufacturerBacklog).toEqual({});
    expect(result.notifications).toEqual([
      {
        kind: 'delivered',
        airframeId: 'af-000001',
        modelId: 'mystery_jet',
        message: 'af-000001 (mystery_jet) has been delivered and entered active service.',
      },
    ]);
    expect(result.economics.totalOperatingCost).toBe(0);
  });

  it('decrements backlog once per delivered airframe of the same model on the same turn', () => {
    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({ airframeId: 'af-000001', status: 'on_order', deliveryTurn: 4 }),
        makeAirframe({ airframeId: 'af-000002', status: 'on_order', deliveryTurn: 5 }),
        makeAirframe({ airframeId: 'af-000003', status: 'on_order', deliveryTurn: 6 }),
      ],
      manufacturerBacklog: {
        [A320NEO.id]: { queuedUnits: 4 },
      },
    });

    const result = advanceFleetTurn(fleet, 5, makeContext());
    expect(result.deliveredAirframeIds).toEqual(['af-000001', 'af-000002']);
    expect(result.fleet.manufacturerBacklog[A320NEO.id]).toEqual({ queuedUnits: 2 });
    expect(fleet.manufacturerBacklog[A320NEO.id]?.queuedUnits).toBe(4);
  });

  it('clamps non-finite and negative backlog queuedUnits safely when delivering', () => {
    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({ airframeId: 'af-nan', status: 'on_order', deliveryTurn: 3 }),
        makeAirframe({
          airframeId: 'af-neg',
          modelId: B787_9.id,
          status: 'on_order',
          deliveryTurn: 3,
        }),
      ],
      manufacturerBacklog: {
        [A320NEO.id]: { queuedUnits: Number.NaN },
        [B787_9.id]: { queuedUnits: -5 },
      },
    });

    const result = advanceFleetTurn(fleet, 3, makeContext());
    expect(result.fleet.manufacturerBacklog[A320NEO.id]).toEqual({ queuedUnits: 0 });
    expect(result.fleet.manufacturerBacklog[B787_9.id]).toEqual({ queuedUnits: 0 });
  });
});

describe('advanceFleetTurn active, stored, retired, and retirement rules', () => {
  it('ages active airframes, sums multi-route flight hours, skips invalid/missing routes, and uses nextAgeTurns in decay', () => {
    const activeAf = makeAirframe({
      airframeId: 'af-000001',
      ageTurns: 50,
      flightHours: 1000,
      condition: 0.9,
    });
    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      airframes: [activeAf],
      routeAssignments: [
        makeAssignment({
          assignmentId: 'asg-1',
          originAirportId: 'JFK',
          destinationAirportId: 'LAX',
          frequencyPerTurn: 12,
        }),
        makeAssignment({
          assignmentId: 'asg-2',
          originAirportId: 'JFK',
          destinationAirportId: 'LHR',
          frequencyPerTurn: 4,
        }),
        makeAssignment({
          assignmentId: 'asg-missing',
          originAirportId: 'JFK',
          destinationAirportId: 'ZZZ',
          frequencyPerTurn: 20,
        }),
        makeAssignment({
          assignmentId: 'asg-zero',
          originAirportId: 'JFK',
          destinationAirportId: 'LAX',
          frequencyPerTurn: 0,
        }),
        makeAssignment({
          assignmentId: 'asg-nan',
          originAirportId: 'JFK',
          destinationAirportId: 'LAX',
          frequencyPerTurn: Number.NaN,
        }),
      ],
    });

    const jfkLaxHours =
      ((computeBlockMinutes(computeDistanceKm(JFK, LAX), A320NEO.cruiseSpeedKts) * 2) / 60) * 12;
    const jfkLhrHours =
      ((computeBlockMinutes(computeDistanceKm(JFK, LHR), A320NEO.cruiseSpeedKts) * 2) / 60) * 4;
    const expectedTurnHours = jfkLaxHours + jfkLhrHours;
    const expectedNextAge = 51;
    const expectedDecay =
      (BASE_CONDITION_DECAY_PER_TURN + FLIGHT_HOUR_CONDITION_DECAY * expectedTurnHours) *
      (1 + 0.5 * (expectedNextAge / A320NEO.expectedLifespanTurns));
    const expectedCondition = 0.9 - expectedDecay;

    const result = advanceFleetTurn(fleet, 51, makeContext({ fuelPricePerKg: 0.9 }));
    const updated = result.fleet.airframes[0];
    expect(updated?.status).toBe('active');
    expect(updated?.ageTurns).toBe(expectedNextAge);
    expect(updated?.flightHours).toBeCloseTo(1000 + expectedTurnHours, 8);
    expect(updated?.condition).toBeCloseTo(expectedCondition, 10);
    expect(result.fleet.routeAssignments).toBe(fleet.routeAssignments);

    const expectedCost = computeAirframeOperatingCost(
      updated ?? activeAf,
      A320NEO,
      expectedTurnHours,
      0.9,
      'active',
    );
    expect(result.economics.totalFuelCost).toBeCloseTo(expectedCost.fuelCost, 8);
    expect(result.economics.totalMaintenanceCost).toBeCloseTo(expectedCost.maintenanceCost, 8);
    expect(result.economics.totalOperatingCost).toBeCloseTo(expectedCost.totalCost, 8);
  });

  it('retires active airframe on lifespan limit, removes its routes, preserves other routes, and charges active cost on retirement turn', () => {
    const retiringByAge = makeAirframe({
      airframeId: 'af-retire',
      ageTurns: A320NEO.expectedLifespanTurns - 1,
      condition: 0.8,
    });
    const stayingActive = makeAirframe({
      airframeId: 'af-keep',
      modelId: B787_9.id,
      ageTurns: 10,
      condition: 0.95,
    });
    const keepAssignment = makeAssignment({
      assignmentId: 'asg-keep',
      airframeId: 'af-keep',
      originAirportId: 'JFK',
      destinationAirportId: 'LHR',
      frequencyPerTurn: 5,
    });
    const dropAssignment = makeAssignment({
      assignmentId: 'asg-drop',
      airframeId: 'af-retire',
      originAirportId: 'JFK',
      destinationAirportId: 'LAX',
      frequencyPerTurn: 8,
    });

    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      nextRouteSeq: 13,
      airframes: [retiringByAge, stayingActive],
      routeAssignments: [dropAssignment, keepAssignment],
    });

    const result = advanceFleetTurn(fleet, 100, makeContext({ fuelPricePerKg: 1.0 }));
    const retired = result.fleet.airframes[0];
    expect(retired?.status).toBe('retired');
    expect(retired?.ageTurns).toBe(A320NEO.expectedLifespanTurns);
    expect(result.retiredAirframeIds).toEqual(['af-retire']);
    expect(result.fleet.nextRouteSeq).toBe(13);
    expect(result.fleet.routeAssignments).toEqual([keepAssignment]);
    expect(result.notifications).toEqual([
      {
        kind: 'retired',
        airframeId: 'af-retire',
        modelId: A320NEO.id,
        message: 'af-retire (Airbus A320neo) reached end of service life and was retired.',
      },
    ]);

    const turnHoursRetired =
      ((computeBlockMinutes(computeDistanceKm(JFK, LAX), A320NEO.cruiseSpeedKts) * 2) / 60) * 8;
    const recRetired = result.economics.byAirframe.find((r) => r.airframeId === 'af-retire');
    expect(recRetired?.status).toBe('retired');
    expect(recRetired?.marketValue).toBe(
      computeAirframeMarketValue(retired ?? retiringByAge, A320NEO, 2026),
    );
    const expectedActiveCost = computeAirframeOperatingCost(
      retired ?? retiringByAge,
      A320NEO,
      turnHoursRetired,
      1.0,
      'active',
    );
    expect(recRetired?.totalOperatingCost).toBeCloseTo(expectedActiveCost.totalCost, 8);
    expect(recRetired?.totalOperatingCost).toBeGreaterThan(0);
    expect(result.economics.retiredCount).toBe(1);
    expect(result.economics.activeCount).toBe(1);
  });

  it('retires active airframe at exact RETIREMENT_CONDITION_THRESHOLD boundary and clamps condition to 0', () => {
    const nextAgeTurns = 1;
    const exactDecay =
      BASE_CONDITION_DECAY_PER_TURN * (1 + 0.5 * (nextAgeTurns / A320NEO.expectedLifespanTurns));
    const atBoundary = makeAirframe({
      airframeId: 'af-boundary',
      ageTurns: 0,
      condition: RETIREMENT_CONDITION_THRESHOLD + exactDecay,
    });
    const belowZero = makeAirframe({
      airframeId: 'af-zero',
      ageTurns: 0,
      condition: 0.0001,
    });

    const result = advanceFleetTurn(
      deepFreezeFleet({
        ...createEmptyFleetState(),
        airframes: [atBoundary, belowZero],
      }),
      1,
      makeContext(),
    );

    expect(result.fleet.airframes[0]?.condition).toBeCloseTo(RETIREMENT_CONDITION_THRESHOLD, 12);
    expect(result.fleet.airframes[0]?.status).toBe('retired');
    expect(result.fleet.airframes[1]?.condition).toBe(0);
    expect(result.fleet.airframes[1]?.status).toBe('retired');
    expect(result.retiredAirframeIds).toEqual(['af-boundary', 'af-zero']);
  });

  it('ages stored airframes with reduced decay, charges stored maintenance, and retires from stored status', () => {
    const storedActive = makeAirframe({
      airframeId: 'af-stored',
      status: 'stored',
      ageTurns: 20,
      condition: 0.8,
    });
    const storedRetiring = makeAirframe({
      airframeId: 'af-stored-retire',
      status: 'stored',
      ageTurns: 50,
      condition:
        RETIREMENT_CONDITION_THRESHOLD +
        BASE_CONDITION_DECAY_PER_TURN * STORAGE_CONDITION_DECAY_FACTOR,
    });
    const storedNoModel = makeAirframe({
      airframeId: 'af-stored-unknown',
      modelId: 'missing_model',
      status: 'stored',
      ageTurns: 500,
      condition: 0.1,
    });
    const storedDropAssignment = makeAssignment({
      assignmentId: 'asg-stored-retire',
      airframeId: 'af-stored-retire',
    });

    const result = advanceFleetTurn(
      deepFreezeFleet({
        ...createEmptyFleetState(),
        airframes: [storedActive, storedRetiring, storedNoModel],
        routeAssignments: [storedDropAssignment],
      }),
      21,
      makeContext(),
    );

    const updatedStored = result.fleet.airframes[0];
    expect(updatedStored?.status).toBe('stored');
    expect(updatedStored?.ageTurns).toBe(21);
    expect(updatedStored?.condition).toBeCloseTo(
      0.8 - BASE_CONDITION_DECAY_PER_TURN * STORAGE_CONDITION_DECAY_FACTOR,
      10,
    );

    const updatedRetired = result.fleet.airframes[1];
    expect(updatedRetired?.status).toBe('retired');
    expect(updatedRetired?.ageTurns).toBe(51);
    expect(updatedRetired?.condition).toBeCloseTo(RETIREMENT_CONDITION_THRESHOLD, 12);
    expect(result.fleet.routeAssignments).toEqual([]);
    expect(result.retiredAirframeIds).toEqual(['af-stored-retire']);

    const unknownUpdated = result.fleet.airframes[2];
    expect(unknownUpdated).toBe(storedNoModel);
    expect(unknownUpdated?.status).toBe('stored');
    expect(unknownUpdated?.ageTurns).toBe(500);

    const recStoredRetired = result.economics.byAirframe.find(
      (r) => r.airframeId === 'af-stored-retire',
    );
    const expectedStoredCost = computeAirframeOperatingCost(
      updatedRetired ?? storedRetiring,
      A320NEO,
      0,
      undefined,
      'stored',
    );
    expect(recStoredRetired?.fuelCost).toBe(0);
    expect(recStoredRetired?.maintenanceCost).toBeCloseTo(expectedStoredCost.maintenanceCost, 8);
  });

  it('keeps already-retired and unknown-model active airframes unchanged with zero operating cost', () => {
    const alreadyRetired = makeAirframe({
      airframeId: 'af-old-retired',
      status: 'retired',
      ageTurns: 305,
      flightHours: 90_000,
      condition: 0.2,
    });
    const missingModelActive = makeAirframe({
      airframeId: 'af-no-model',
      modelId: 'unknown_model',
      status: 'active',
      ageTurns: 12,
      flightHours: 100,
      condition: 0.9,
    });

    const result = advanceFleetTurn(
      deepFreezeFleet({
        ...createEmptyFleetState(),
        airframes: [alreadyRetired, missingModelActive],
      }),
      50,
      makeContext(),
    );

    expect(result.fleet.airframes[0]).toBe(alreadyRetired);
    expect(result.fleet.airframes[1]).toBe(missingModelActive);
    expect(result.economics.totalOperatingCost).toBe(0);
    expect(result.retiredAirframeIds).toEqual([]);
    expect(result.deliveredAirframeIds).toEqual([]);
    expect(result.notifications).toEqual([]);
  });

  it('skips paused routes and applies 2x flight hours for round_trip vs 1x for one_way', () => {
    const oneWayFleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      airframes: [makeAirframe({ airframeId: 'af-ow' })],
      routeAssignments: [
        makeAssignment({
          assignmentId: 'asg-ow',
          airframeId: 'af-ow',
          originAirportId: 'JFK',
          destinationAirportId: 'LAX',
          directionMode: 'one_way',
          status: 'active',
          frequencyPerTurn: 6,
        }),
        makeAssignment({
          assignmentId: 'asg-paused',
          airframeId: 'af-ow',
          originAirportId: 'JFK',
          destinationAirportId: 'LHR',
          directionMode: 'round_trip',
          status: 'paused',
          frequencyPerTurn: 20,
        }),
      ],
    });
    const roundTripFleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      airframes: [makeAirframe({ airframeId: 'af-rt' })],
      routeAssignments: [
        makeAssignment({
          assignmentId: 'asg-rt',
          airframeId: 'af-rt',
          originAirportId: 'JFK',
          destinationAirportId: 'LAX',
          directionMode: 'round_trip',
          status: 'active',
          frequencyPerTurn: 6,
        }),
      ],
    });

    const owResult = advanceFleetTurn(oneWayFleet, 1, makeContext({ fuelPricePerKg: 1.0 }));
    const rtResult = advanceFleetTurn(roundTripFleet, 1, makeContext({ fuelPricePerKg: 1.0 }));
    const owHours = owResult.fleet.airframes[0]?.flightHours ?? 0;
    const rtHours = rtResult.fleet.airframes[0]?.flightHours ?? 0;
    const expectedOneWay =
      (computeBlockMinutes(computeDistanceKm(JFK, LAX), A320NEO.cruiseSpeedKts) / 60) * 6;

    expect(owHours).toBeCloseTo(expectedOneWay, 8);
    expect(rtHours).toBeCloseTo(owHours * 2, 8);
    expect(rtResult.economics.totalFuelCost).toBeCloseTo(owResult.economics.totalFuelCost * 2, 8);
  });

  it('ignores missing origin, forbidden airport keys, and negative or infinite frequencies in flight hours', () => {
    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      airframes: [makeAirframe({ airframeId: 'af-edge' })],
      routeAssignments: [
        makeAssignment({
          assignmentId: 'asg-missing-origin',
          airframeId: 'af-edge',
          originAirportId: 'ZZZ',
          destinationAirportId: 'LAX',
          frequencyPerTurn: 10,
        }),
        makeAssignment({
          assignmentId: 'asg-forbidden-origin',
          airframeId: 'af-edge',
          originAirportId: 'constructor',
          destinationAirportId: 'LAX',
          frequencyPerTurn: 10,
        }),
        makeAssignment({
          assignmentId: 'asg-neg-freq',
          airframeId: 'af-edge',
          frequencyPerTurn: -4,
        }),
        makeAssignment({
          assignmentId: 'asg-inf-freq',
          airframeId: 'af-edge',
          frequencyPerTurn: Number.POSITIVE_INFINITY,
        }),
        makeAssignment({
          assignmentId: 'asg-paused-ow',
          airframeId: 'af-edge',
          directionMode: 'one_way',
          status: 'paused',
          frequencyPerTurn: 12,
        }),
      ],
    });

    const result = advanceFleetTurn(fleet, 1, makeContext({ fuelPricePerKg: 1.0 }));
    expect(result.fleet.airframes[0]?.flightHours).toBe(0);
    expect(result.economics.totalFuelCost).toBe(0);
  });

  it('guards non-finite expectedLifespanTurns without producing NaN condition', () => {
    const badLifespanModel: AircraftModelSeed = {
      ...A320NEO,
      id: 'bad_life',
      expectedLifespanTurns: Number.NaN,
    };
    const af = makeAirframe({
      airframeId: 'af-bad-life',
      modelId: badLifespanModel.id,
      ageTurns: 0,
      condition: 1,
    });

    const result = advanceFleetTurn(
      deepFreezeFleet({ ...createEmptyFleetState(), airframes: [af] }),
      1,
      makeContext({ modelsById: { [badLifespanModel.id]: badLifespanModel } }),
    );
    const updated = result.fleet.airframes[0];
    expect(updated?.condition).toBeCloseTo(1 - BASE_CONDITION_DECAY_PER_TURN * 1.5, 10);
    expect(Number.isFinite(updated?.condition ?? Number.NaN)).toBe(true);
  });

  it('clamps NaN condition to 0 and retires active and stored airframes without propagating NaN', () => {
    const activeNaN = makeAirframe({
      airframeId: 'af-active-nan',
      status: 'active',
      ageTurns: 1,
      condition: Number.NaN,
    });
    const storedNaN = makeAirframe({
      airframeId: 'af-stored-nan',
      status: 'stored',
      ageTurns: 1,
      condition: Number.NaN,
    });

    const result = advanceFleetTurn(
      deepFreezeFleet({
        ...createEmptyFleetState(),
        airframes: [activeNaN, storedNaN],
      }),
      2,
      makeContext(),
    );

    expect(result.fleet.airframes[0]?.condition).toBe(0);
    expect(result.fleet.airframes[0]?.status).toBe('retired');
    expect(result.fleet.airframes[1]?.condition).toBe(0);
    expect(result.fleet.airframes[1]?.status).toBe('retired');
    expect(result.retiredAirframeIds).toEqual(['af-active-nan', 'af-stored-nan']);
  });
});

describe('advanceFleetTurn sorting and prototype safety', () => {
  it('tie-breaks notification sorting by kind when airframeId matches', () => {
    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({
          airframeId: 'af-dup',
          status: 'active',
          ageTurns: A320NEO.expectedLifespanTurns - 1,
        }),
        makeAirframe({
          airframeId: 'af-dup',
          status: 'on_order',
          deliveryTurn: 10,
        }),
      ],
    });

    const result = advanceFleetTurn(fleet, 10, makeContext());
    expect(result.notifications.map((n) => `${n.airframeId}:${n.kind}`)).toEqual([
      'af-dup:delivered',
      'af-dup:retired',
    ]);
  });
  it('sorts deliveredAirframeIds, retiredAirframeIds, and notifications in UTF-16 order', () => {
    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({ airframeId: 'af-a', status: 'on_order', deliveryTurn: 10 }),
        makeAirframe({
          airframeId: 'af-B',
          status: 'active',
          ageTurns: A320NEO.expectedLifespanTurns - 1,
        }),
        makeAirframe({ airframeId: 'af-1', status: 'on_order', deliveryTurn: 10 }),
        makeAirframe({
          airframeId: 'af-Z',
          status: 'stored',
          ageTurns: A320NEO.expectedLifespanTurns - 1,
        }),
      ],
    });

    const result = advanceFleetTurn(fleet, 10, makeContext());
    expect(result.deliveredAirframeIds).toEqual(['af-1', 'af-a']);
    expect(result.retiredAirframeIds).toEqual(['af-B', 'af-Z']);
    expect(result.notifications.map((n) => `${n.airframeId}:${n.kind}`)).toEqual([
      'af-1:delivered',
      'af-B:retired',
      'af-Z:retired',
      'af-a:delivered',
    ]);
  });

  it('ignores forbidden prototype keys in backlog, models, airports, and airframe IDs', () => {
    const backlog = Object.create({
      [A320NEO.id]: { queuedUnits: 10 },
    }) as Record<string, ManufacturerBacklogState>;
    Object.defineProperty(backlog, '__proto__', {
      value: { queuedUnits: 5 },
      enumerable: true,
    });
    backlog[B787_9.id] = { queuedUnits: 2 };

    const fleet: FleetState = {
      nextAirframeSeq: 3,
      nextRouteSeq: 9,
      airframes: [
        makeAirframe({
          airframeId: 'constructor',
          modelId: 'prototype',
          status: 'on_order',
          deliveryTurn: 1,
        }),
        makeAirframe({
          airframeId: 'af-safe',
          modelId: A320NEO.id,
          status: 'on_order',
          deliveryTurn: 1,
        }),
      ],
      cabinTemplates: [],
      manufacturerBacklog: backlog,
      routeAssignments: [],
    };

    const result = advanceFleetTurn(fleet, 1, makeContext());
    expect(result.deliveredAirframeIds).toEqual(['af-safe', 'constructor']);
    expect(result.fleet.nextRouteSeq).toBe(9);
    expect(Object.keys(result.fleet.manufacturerBacklog)).toEqual([B787_9.id]);
    expect(result.fleet.manufacturerBacklog[B787_9.id]).toEqual({ queuedUnits: 2 });
  });

  it('charges zero delivery-turn operating cost when a forbidden airframeId has a valid modelId', () => {
    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({
          airframeId: 'constructor',
          modelId: A320NEO.id,
          status: 'on_order',
          deliveryTurn: 1,
        }),
      ],
    });

    const result = advanceFleetTurn(fleet, 1, makeContext());
    expect(result.deliveredAirframeIds).toEqual(['constructor']);
    expect(result.economics.byAirframe[0]?.totalOperatingCost).toBe(0);
    expect(result.economics.totalOperatingCost).toBe(0);
  });
});
