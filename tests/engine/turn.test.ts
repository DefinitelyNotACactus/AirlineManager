import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_FUEL_PRICE_PER_KG,
  DEFAULT_SCENARIO_ID,
  EMPTY_ONBOARD_SERVICE_PROFILE,
  advanceTurn,
  computeAirframeMarketValue,
  computePerPassengerServiceCost,
  createEmptyFleetState,
  createEmptyWorldDelta,
  createInitialState,
  nextRandom,
  resolveSimulationTurn,
} from '@/engine';
import type {
  AircraftModelSeed,
  CabinTemplate,
  CampaignWorldDelta,
  FleetState,
  FleetTurnContext,
  ResolvedWorld,
  RouteAssignment,
  SimulationState,
  TimedWorldModifier,
} from '@/engine';

const MAX_UINT32 = 4294967295;
const SOAK_TURNS = 500;

function makeWorldFields(
  datasetVersion = DEFAULT_DATASET_VERSION,
  scenarioId = DEFAULT_SCENARIO_ID,
  worldDelta: CampaignWorldDelta = createEmptyWorldDelta(),
  fleet: FleetState = createEmptyFleetState(),
  cashByAirline: Readonly<Record<string, number>> = {},
): Pick<
  SimulationState,
  'datasetVersion' | 'scenarioId' | 'worldDelta' | 'fleet' | 'cashByAirline'
> {
  return {
    datasetVersion,
    scenarioId,
    worldDelta,
    fleet,
    cashByAirline,
  };
}

function makeTestModel(): AircraftModelSeed {
  return {
    id: 'a320neo',
    manufacturerId: 'airbus',
    family: 'A320',
    name: 'Airbus A320neo',
    role: 'passenger',
    launchYear: 2016,
    endOfProductionYear: null,
    cruiseSpeedKts: 447,
    rangeKm: 6300,
    minRunwayFt: 6500,
    certifications: ['EASA', 'FAA'],
    cabinLengthIn: 1083,
    cabinWidthIn: 145,
    aisleCount: 1,
    aisleWidthIn: 20,
    galleyLavLengthIn: 150,
    maxExitLimit: 194,
    bellyCargoTons: 16,
    totalCargoTons: 16,
    listPrice: 110_600_000,
    fuelBurnPerHour: 2450,
    baseMaintenancePerTurn: 145_000,
    baseMaintenancePerFlightHour: 520,
    expectedLifespanTurns: 300,
    baseLeadTurns: 6,
    monthlyProductionRate: 50,
  };
}

describe('createInitialState', () => {
  it('initializes turn to 0, defaults world ownership, and normalizes seed and rngState', () => {
    expect(createInitialState(42)).toEqual({
      seed: 42,
      rngState: 42,
      turn: 0,
      ...makeWorldFields(),
    });
    expect(createInitialState(-1)).toEqual({
      seed: MAX_UINT32,
      rngState: MAX_UINT32,
      turn: 0,
      ...makeWorldFields(),
    });
    expect(createInitialState(Number.NaN)).toEqual({
      seed: 0,
      rngState: 0,
      turn: 0,
      ...makeWorldFields(),
    });
    expect(createInitialState(Number.POSITIVE_INFINITY)).toEqual({
      seed: 0,
      rngState: 0,
      turn: 0,
      ...makeWorldFields(),
    });
  });

  it('creates a fresh empty worldDelta and fleet on each default call', () => {
    const first = createInitialState(1);
    const second = createInitialState(1);

    expect(first.worldDelta).not.toBe(second.worldDelta);
    expect(first.worldDelta.modifiers).not.toBe(second.worldDelta.modifiers);
    expect(first.fleet).not.toBe(second.fleet);
    expect(first.fleet.airframes).not.toBe(second.fleet.airframes);
    expect(first.cashByAirline).not.toBe(second.cashByAirline);
  });

  it('applies explicit datasetVersion, scenarioId, worldDelta, fleet, and cashByAirline options', () => {
    const worldDelta: CampaignWorldDelta = {
      regions: { lon: { populationMul: 1.1 } },
      airports: {},
      bridges: {},
      affinities: {},
      modifiers: [],
    };
    const fleet: FleetState = {
      nextAirframeSeq: 2,
      nextRouteSeq: 1,
      airframes: [
        {
          airframeId: 'af-000001',
          modelId: 'a320neo',
          ownerId: 'airline-a',
          ownershipType: 'owned',
          status: 'active',
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 12,
          flightHours: 2400,
          condition: 0.95,
          cabinTemplateId: 'tpl-1',
          homeBaseAirportId: 'lhr',
        },
      ],
      cabinTemplates: [],
      manufacturerBacklog: {},
      routeAssignments: [],
    };
    const cashByAirline: Readonly<Record<string, number>> = {
      'airline-a': 15_000_000,
      'airline-b': -250_000,
    };

    const state = createInitialState(77, {
      datasetVersion: 'world-custom-2027.01',
      scenarioId: 'era-1990',
      worldDelta,
      fleet,
      cashByAirline,
    });

    expect(state).toEqual({
      seed: 77,
      rngState: 77,
      turn: 0,
      datasetVersion: 'world-custom-2027.01',
      scenarioId: 'era-1990',
      worldDelta,
      fleet,
      cashByAirline,
    });
  });
});

describe('advanceTurn', () => {
  it('increments turn, steps rngState via nextRandom, preserves world ownership, and leaves input immutable', () => {
    const initial = Object.freeze(createInitialState(2025));
    const expectedNextRngState = nextRandom(initial.rngState).nextState;

    const next = advanceTurn(initial);

    expect(next).not.toBe(initial);
    expect(initial).toEqual({
      seed: 2025,
      rngState: 2025,
      turn: 0,
      ...makeWorldFields(),
    });
    expect(next).toEqual({
      seed: 2025,
      rngState: expectedNextRngState,
      turn: 1,
      ...makeWorldFields(),
    });
  });

  it('immutably prunes modifiers with expiresTurn < nextTurn and keeps expiresTurn === nextTurn', () => {
    const expiringNow: TimedWorldModifier = {
      id: 'mod-expire-0',
      targetType: 'region',
      targetId: 'lon',
      field: 'tourismAppeal',
      op: 'add',
      value: 0.1,
      expiresTurn: 0,
    };
    const expiringAtNextTurn: TimedWorldModifier = {
      id: 'mod-keep-1',
      targetType: 'country',
      targetId: 'GB',
      field: 'businessIndex',
      op: 'mul',
      value: 1.2,
      expiresTurn: 1,
    };
    const expiringLater: TimedWorldModifier = {
      id: 'mod-keep-3',
      targetType: 'affinity',
      targetId: 'fra|lon',
      field: 'affinityMultiplier',
      op: 'mul',
      value: 1.5,
      expiresTurn: 3,
    };

    const regions = Object.freeze({ lon: Object.freeze({ populationMul: 1.05 }) });
    const airports = Object.freeze({});
    const bridges = Object.freeze({});
    const affinities = Object.freeze({});
    const modifiers = Object.freeze([expiringNow, expiringAtNextTurn, expiringLater]);
    const initialDelta: CampaignWorldDelta = Object.freeze({
      regions,
      airports,
      bridges,
      affinities,
      modifiers,
    });
    const initial = Object.freeze(
      createInitialState(100, {
        datasetVersion: 'ds-v2',
        scenarioId: 'sc-v2',
        worldDelta: initialDelta,
      }),
    );

    const turn1 = advanceTurn(initial);
    expect(turn1.turn).toBe(1);
    expect(turn1.datasetVersion).toBe('ds-v2');
    expect(turn1.scenarioId).toBe('sc-v2');
    expect(turn1.worldDelta).not.toBe(initialDelta);
    expect(turn1.worldDelta.modifiers).not.toBe(modifiers);
    expect(turn1.worldDelta.regions).toBe(regions);
    expect(turn1.worldDelta.modifiers).toEqual([expiringAtNextTurn, expiringLater]);
    expect(initial.worldDelta.modifiers).toHaveLength(3);

    const turn2 = advanceTurn(turn1);
    expect(turn2.turn).toBe(2);
    expect(turn2.worldDelta.modifiers).toEqual([expiringLater]);

    const turn3 = advanceTurn(turn2);
    expect(turn3.turn).toBe(3);
    expect(turn3.worldDelta.modifiers).toEqual([expiringLater]);
    expect(turn3.worldDelta).toBe(turn2.worldDelta);

    const turn4 = advanceTurn(turn3);
    expect(turn4.turn).toBe(4);
    expect(turn4.worldDelta.modifiers).toEqual([]);
  });

  it('produces identical trajectories across 500 turns for the same seed', () => {
    let runA: SimulationState = createInitialState(987654321);
    let runB: SimulationState = createInitialState(987654321);

    for (let turn = 1; turn <= SOAK_TURNS; turn += 1) {
      runA = advanceTurn(runA);
      runB = advanceTurn(runB);
      expect(runA).toEqual(runB);
      expect(runA.turn).toBe(turn);
    }

    expect(runA.turn).toBe(SOAK_TURNS);
  });

  it('maintains uint32 rngState and finite fields over 500 turns across edge-case seeds', () => {
    const seeds = [0, 1, 42, MAX_UINT32, -12345, Number.NaN, Number.POSITIVE_INFINITY];

    for (const seed of seeds) {
      let state = createInitialState(seed);
      const initialSeed = state.seed;

      for (let turn = 1; turn <= SOAK_TURNS; turn += 1) {
        const previousRngState = state.rngState;
        state = advanceTurn(state);

        expect(state.turn).toBe(turn);
        expect(state.seed).toBe(initialSeed);
        expect(Number.isFinite(state.seed)).toBe(true);
        expect(Number.isFinite(state.rngState)).toBe(true);
        expect(Number.isFinite(state.turn)).toBe(true);
        expect(Number.isInteger(state.rngState)).toBe(true);
        expect(state.rngState).toBeGreaterThanOrEqual(0);
        expect(state.rngState).toBeLessThanOrEqual(MAX_UINT32);
        expect(state.rngState).not.toBe(previousRngState);
      }
    }
  });

  it('preserves state.fleet and state.cashByAirline unchanged when fleetContext is omitted', () => {
    const fleet: FleetState = Object.freeze({
      nextAirframeSeq: 2,
      nextRouteSeq: 1,
      airframes: Object.freeze([
        Object.freeze({
          airframeId: 'af-000001',
          modelId: 'a320neo',
          ownerId: 'airline-a',
          ownershipType: 'owned' as const,
          status: 'on_order' as const,
          orderTurn: 0,
          deliveryTurn: 1,
          ageTurns: 0,
          flightHours: 0,
          condition: 1,
          cabinTemplateId: null,
          homeBaseAirportId: null,
        }),
      ]),
      cabinTemplates: Object.freeze([]),
      manufacturerBacklog: Object.freeze({ a320neo: Object.freeze({ queuedUnits: 1 }) }),
      routeAssignments: Object.freeze([]),
    });
    const cashByAirline = Object.freeze({ 'airline-a': -500_000 });
    const initial = Object.freeze(createInitialState(10, { fleet, cashByAirline }));

    const next = advanceTurn(initial);

    expect(next.turn).toBe(1);
    expect(next.fleet).toBe(fleet);
    expect(next.cashByAirline).toBe(cashByAirline);
  });

  it('immutably advances state.fleet when fleetContext is supplied', () => {
    const model = makeTestModel();
    const initialFleet: FleetState = Object.freeze({
      nextAirframeSeq: 3,
      nextRouteSeq: 2,
      airframes: Object.freeze([
        Object.freeze({
          airframeId: 'af-000001',
          modelId: model.id,
          ownerId: 'airline-a',
          ownershipType: 'owned' as const,
          status: 'on_order' as const,
          orderTurn: 0,
          deliveryTurn: 1,
          ageTurns: 0,
          flightHours: 0,
          condition: 1,
          cabinTemplateId: null,
          homeBaseAirportId: 'lhr',
        }),
        Object.freeze({
          airframeId: 'af-000002',
          modelId: model.id,
          ownerId: 'airline-a',
          ownershipType: 'owned' as const,
          status: 'active' as const,
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 5,
          flightHours: 1000,
          condition: 0.98,
          cabinTemplateId: null,
          homeBaseAirportId: 'lhr',
        }),
      ]),
      cabinTemplates: Object.freeze([]),
      manufacturerBacklog: Object.freeze({ [model.id]: Object.freeze({ queuedUnits: 1 }) }),
      routeAssignments: Object.freeze([
        Object.freeze({
          assignmentId: 'rt-1',
          airframeId: 'af-000002',
          airlineId: 'airline-a',
          originAirportId: 'lhr',
          destinationAirportId: 'cdg',
          directionMode: 'round_trip' as const,
          status: 'active' as const,
          serviceMode: 'passenger' as const,
          frequencyPerTurn: 10,
          fares: Object.freeze({ economy: 180 }),
          cargoRatePerTon: null,
          serviceByCabin: Object.freeze({}),
          groundQuality: 0.8,
        }),
      ]),
    });
    const fleetContext: FleetTurnContext = {
      modelsById: { [model.id]: model },
      airportCoordsById: {
        lhr: { lat: 51.47, lon: -0.4543 },
        cdg: { lat: 49.0097, lon: 2.5479 },
      },
      currentYear: 2026,
    };
    const cashByAirline = Object.freeze({ 'airline-a': -123_456.5 });
    const initial = Object.freeze(createInitialState(42, { fleet: initialFleet, cashByAirline }));

    const next = advanceTurn(initial, fleetContext);

    expect(next.turn).toBe(1);
    expect(next.fleet).not.toBe(initialFleet);
    expect(next.cashByAirline).toBe(cashByAirline);
    expect(initial.fleet.airframes[0]?.status).toBe('on_order');
    expect(initial.fleet.airframes[1]?.ageTurns).toBe(5);
    expect(initial.fleet.manufacturerBacklog[model.id]?.queuedUnits).toBe(1);

    expect(next.fleet.airframes[0]?.status).toBe('active');
    expect(next.fleet.manufacturerBacklog[model.id]?.queuedUnits).toBe(0);
    expect(next.fleet.airframes[1]?.ageTurns).toBe(6);
    expect(next.fleet.airframes[1]?.flightHours).toBeGreaterThan(1000);
    expect(next.fleet.airframes[1]?.condition).toBeLessThan(0.98);
  });

  it('diverges across distinct seeds', () => {
    let stateA = createInitialState(1);
    let stateB = createInitialState(2);

    for (let turn = 0; turn < 10; turn += 1) {
      stateA = advanceTurn(stateA);
      stateB = advanceTurn(stateB);
    }

    expect(stateA.rngState).not.toBe(stateB.rngState);
  });
});

function makeEconomyTemplate(airlineId = 'airline-a', modelId = 'a320neo'): CabinTemplate {
  return {
    templateId: 'tpl-eco',
    airlineId,
    modelId,
    name: 'Economy',
    sections: [
      {
        cabin: 'economy',
        lengthShare: 1,
        abreastLayout: '3-3',
        pitchIn: 30,
        seatType: 'standard',
        amenities: { wifi: false, power: false, ife: false },
      },
    ],
  };
}

function makeResolvedWorldFixture(options?: {
  readonly includeInactiveAirport?: boolean;
  readonly startYear?: number;
  readonly startMonthIndex?: number;
  readonly includePhantomEdge?: boolean;
  readonly emptyRegions?: boolean;
  readonly models?: readonly AircraftModelSeed[];
}): ResolvedWorld {
  const paxModel = makeTestModel();
  const models = options?.models ?? [paxModel];
  const modelsById: Record<string, AircraftModelSeed> = {};
  for (const model of models) {
    modelsById[model.id] = model;
  }

  const airports = [
    {
      id: 'LHR',
      lat: 51.47,
      lon: -0.4543,
      active: true,
      minConnectionMinutes: 60,
      transferFrictionMinutes: 15,
    },
    {
      id: 'CDG',
      lat: 49.0097,
      lon: 2.5479,
      active: options?.includeInactiveAirport ? false : true,
      minConnectionMinutes: 60,
      transferFrictionMinutes: 15,
    },
    {
      id: 'AMS',
      lat: 52.3086,
      lon: 4.7639,
      active: true,
      minConnectionMinutes: 60,
      transferFrictionMinutes: 15,
    },
  ];

  const flightEdges = options?.includePhantomEdge
    ? [
        {
          id: 'phantom-edge',
          airlineId: 'phantom-air',
          originAirportId: 'LHR',
          destinationAirportId: 'AMS',
          frequencyPerTurn: 100,
          flightMinutes: 75,
          reliability: 0.99,
          groundQuality: 0.9,
          cabins: [
            {
              cabin: 'economy' as const,
              seatsOffered: 5000,
              fare: 150,
              quality: 0.9,
            },
          ],
        },
      ]
    : [];

  return {
    asOf: '2026-01-01',
    datasetVersion: DEFAULT_DATASET_VERSION,
    scenarioId: DEFAULT_SCENARIO_ID,
    startYear: options?.startYear ?? 2026,
    startMonthIndex: options?.startMonthIndex ?? 0,
    playerAirlineId: 'airline-a',
    demandInput: {
      regions: options?.emptyRegions
        ? []
        : [
            {
              id: 'lon',
              lat: 51.5,
              lon: -0.12,
              population: 14_000_000,
              gdpPerCapita: 62_000,
              tourismAppeal: 0.95,
              businessIndex: 0.95,
              seasonalityFactor: 1,
            },
            {
              id: 'par',
              lat: 48.85,
              lon: 2.35,
              population: 12_000_000,
              gdpPerCapita: 56_000,
              tourismAppeal: 0.95,
              businessIndex: 0.85,
              seasonalityFactor: 1,
            },
            {
              id: 'ams',
              lat: 52.37,
              lon: 4.9,
              population: 6_000_000,
              gdpPerCapita: 64_000,
              tourismAppeal: 0.8,
              businessIndex: 0.9,
              seasonalityFactor: 1,
            },
          ],
      airports,
      groundBridges: [
        { regionId: 'lon', airportId: 'LHR', travelMinutes: 35, transitCost: 20 },
        { regionId: 'par', airportId: 'CDG', travelMinutes: 40, transitCost: 18 },
        { regionId: 'ams', airportId: 'AMS', travelMinutes: 25, transitCost: 12 },
      ],
      flightEdges,
      affinities: [],
      brandMemories: [],
      alliances: [],
    },
    regionsMeta: {},
    airportsMeta: {
      LHR: {
        id: 'LHR',
        iata: 'LHR',
        icao: 'EGLL',
        name: 'Heathrow',
        city: 'London',
        countryCode: 'GB',
        elevationFt: 83,
        maxRunwayFt: 12_799,
        displayTier: 1,
        openedYear: null,
        closedYear: null,
      },
      CDG: {
        id: 'CDG',
        iata: 'CDG',
        icao: 'LFPG',
        name: 'Charles de Gaulle',
        city: 'Paris',
        countryCode: 'FR',
        elevationFt: 392,
        maxRunwayFt: 13_829,
        displayTier: 1,
        openedYear: null,
        closedYear: null,
      },
      AMS: {
        id: 'AMS',
        iata: 'AMS',
        icao: 'EHAM',
        name: 'Schiphol',
        city: 'Amsterdam',
        countryCode: 'NL',
        elevationFt: -11,
        maxRunwayFt: 12_467,
        displayTier: 1,
        openedYear: null,
        closedYear: null,
      },
    },
    bridgesMeta: {},
    airlinesMeta: {},
    manufacturersById: {},
    aircraftModelsById: modelsById,
    previewBaseline: {
      cash: 0,
      profitLoss: 0,
      debt: 0,
      cargoTons: 0,
    },
    warnings: [],
  };
}

function makeRouteAssignment(overrides: Partial<RouteAssignment> = {}): RouteAssignment {
  return {
    assignmentId: 'rt-000001',
    airframeId: 'af-000001',
    airlineId: 'airline-a',
    originAirportId: 'LHR',
    destinationAirportId: 'CDG',
    directionMode: 'round_trip',
    status: 'active',
    serviceMode: 'both',
    frequencyPerTurn: 12,
    fares: { economy: 180 },
    cargoRatePerTon: 450,
    serviceByCabin: {
      economy: {
        ...EMPTY_ONBOARD_SERVICE_PROFILE,
        light_snack: 'free',
        non_alcoholic_beverages: 'free',
      },
    },
    groundQuality: 0.8,
    ...overrides,
  };
}

describe('resolveSimulationTurn', () => {
  it('rejects negative, NaN, and infinite fuelPricePerKg with calm copy', () => {
    const world = makeResolvedWorldFixture();
    const state = createInitialState(10);

    for (const fuelPricePerKg of [
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const result = resolveSimulationTurn(state, world, { fuelPricePerKg });
      expect(result).toEqual({
        ok: false,
        message: 'Fuel price per kilogram must be a non-negative finite number.',
      });
    }
  });

  it('propagates demand engine errors cleanly', () => {
    const world = makeResolvedWorldFixture({ emptyRegions: true });
    const state = createInitialState(10);

    const result = resolveSimulationTurn(state, world);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it('projects fleet edges only, ignores phantom static edges, updates cash immutably, and advances turn state', () => {
    const world = makeResolvedWorldFixture({
      includePhantomEdge: true,
      startYear: 2026,
      startMonthIndex: 11,
    });
    const expiringModifier: TimedWorldModifier = {
      id: 'mod-expire',
      targetType: 'region',
      targetId: 'lon',
      field: 'tourismAppeal',
      op: 'add',
      value: 0.05,
      expiresTurn: 0,
    };
    const fleet: FleetState = Object.freeze({
      nextAirframeSeq: 2,
      nextRouteSeq: 2,
      airframes: Object.freeze([
        Object.freeze({
          airframeId: 'af-000001',
          modelId: 'a320neo',
          ownerId: 'airline-a',
          ownershipType: 'owned' as const,
          status: 'active' as const,
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 5,
          flightHours: 1000,
          condition: 0.95,
          cabinTemplateId: 'tpl-eco',
          homeBaseAirportId: 'LHR',
        }),
      ]),
      cabinTemplates: Object.freeze([makeEconomyTemplate('airline-a', 'a320neo')]),
      manufacturerBacklog: Object.freeze({}),
      routeAssignments: Object.freeze([makeRouteAssignment()]),
    });
    const cashSeed: Record<string, number> = { 'airline-a': 1_000_000 };
    Object.defineProperty(cashSeed, '__proto__', { value: 999, enumerable: true });
    const initialCash = Object.freeze(cashSeed);
    const initial = Object.freeze(
      createInitialState(42, {
        fleet,
        cashByAirline: initialCash,
        worldDelta: {
          regions: {},
          airports: {},
          bridges: {},
          affinities: {},
          modifiers: [expiringModifier],
        },
      }),
    );

    const result = resolveSimulationTurn(initial, world);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(
      result.demandSnapshot.flightCabins.some((snap) => snap.airlineId === 'phantom-air'),
    ).toBe(false);
    expect(result.financials.byAirline.map((entry) => entry.airlineId)).toEqual(['airline-a']);
    expect(result.financials.totalPassengerRevenue).toBeGreaterThan(0);
    expect(result.financials.totalCargoRevenue).toBeGreaterThan(0);
    expect(result.financials.totalServiceCost).toBeGreaterThan(0);
    expect(result.financials.totalOperatingCost).toBeGreaterThan(0);

    const ecoProfile = makeRouteAssignment().serviceByCabin.economy;
    const routeRecord = result.financials.byRoute[0];
    expect(routeRecord).toBeDefined();
    if (routeRecord === undefined) {
      return;
    }
    const expectedServiceCost =
      routeRecord.passengersBoarded * computePerPassengerServiceCost(ecoProfile);
    expect(result.financials.totalServiceCost).toBe(expectedServiceCost);

    const summary = result.financials.byAirline[0];
    expect(summary).toBeDefined();
    if (summary === undefined) {
      return;
    }
    expect(result.state.turn).toBe(1);
    expect(result.state.rngState).toBe(nextRandom(initial.rngState).nextState);
    expect(result.state.worldDelta.modifiers).toEqual([]);
    expect(result.state.cashByAirline['airline-a']).toBe(1_000_000 + summary.netIncome);
    expect(Object.prototype.hasOwnProperty.call(result.state.cashByAirline, '__proto__')).toBe(
      false,
    );
    expect(initial.turn).toBe(0);
    expect(initial.cashByAirline['airline-a']).toBe(1_000_000);
    expect(initial.worldDelta.modifiers).toHaveLength(1);
    expect(result.state).not.toBe(initial);

    const repeated = resolveSimulationTurn(initial, world);
    expect(repeated).toEqual(result);
  });

  it('allows fuelPricePerKg: 0 and records negative cash balances on loss-making turns', () => {
    const world = makeResolvedWorldFixture();
    const fleet: FleetState = {
      nextAirframeSeq: 2,
      nextRouteSeq: 2,
      airframes: [
        {
          airframeId: 'af-000001',
          modelId: 'a320neo',
          ownerId: 'airline-a',
          ownershipType: 'owned',
          status: 'active',
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 1,
          flightHours: 100,
          condition: 0.99,
          cabinTemplateId: 'tpl-eco',
          homeBaseAirportId: 'LHR',
        },
      ],
      cabinTemplates: [makeEconomyTemplate('airline-a', 'a320neo')],
      manufacturerBacklog: {},
      routeAssignments: [
        makeRouteAssignment({
          serviceMode: 'passenger',
          cargoRatePerTon: null,
          frequencyPerTurn: 1,
          fares: { economy: 1 },
          serviceByCabin: {
            economy: {
              ...EMPTY_ONBOARD_SERVICE_PROFILE,
              hot_meal: 'free',
              alcoholic_beverages: 'free',
              amenity_kit: 'free',
            },
          },
        }),
      ],
    };
    const initial = createInitialState(7, { fleet, cashByAirline: { 'airline-a': 0 } });

    const result = resolveSimulationTurn(initial, world, { fuelPricePerKg: 0 });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.financials.byAirline[0]?.fuelCost).toBe(0);
    expect(result.financials.byAirline[0]?.maintenanceCost).toBeGreaterThan(0);
    expect(result.financials.byAirline[0]?.netIncome).toBeLessThan(0);
    expect(result.state.cashByAirline['airline-a']).toBeLessThan(0);
  });

  it('excludes closed airports from flight hours and fuel burn while charging maintenance', () => {
    const world = makeResolvedWorldFixture({ includeInactiveAirport: true });
    const fleet: FleetState = {
      nextAirframeSeq: 2,
      nextRouteSeq: 2,
      airframes: [
        {
          airframeId: 'af-000001',
          modelId: 'a320neo',
          ownerId: 'airline-a',
          ownershipType: 'owned',
          status: 'active',
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 10,
          flightHours: 500,
          condition: 0.9,
          cabinTemplateId: 'tpl-eco',
          homeBaseAirportId: 'LHR',
        },
      ],
      cabinTemplates: [makeEconomyTemplate('airline-a', 'a320neo')],
      manufacturerBacklog: {},
      routeAssignments: [makeRouteAssignment()],
    };
    const initial = createInitialState(11, { fleet });

    const result = resolveSimulationTurn(initial, world);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.demandSnapshot.flightCabins).toEqual([]);
    expect(result.cargoSnapshot.flightCargos).toEqual([]);
    expect(result.state.fleet.airframes[0]?.flightHours).toBe(500);
    expect(result.financials.byAirline[0]?.fuelCost).toBe(0);
    expect(result.financials.byAirline[0]?.maintenanceCost).toBeGreaterThan(0);
    expect(result.financials.totalPassengerRevenue).toBe(0);
    expect(result.financials.totalCargoRevenue).toBe(0);
  });

  it('attributes final-turn revenue and operating cost to owner when an airframe retires', () => {
    const shortLifeModel: AircraftModelSeed = {
      ...makeTestModel(),
      expectedLifespanTurns: 5,
    };
    const world = makeResolvedWorldFixture({ models: [shortLifeModel] });
    const fleet: FleetState = {
      nextAirframeSeq: 2,
      nextRouteSeq: 2,
      airframes: [
        {
          airframeId: 'af-000001',
          modelId: 'a320neo',
          ownerId: 'airline-a',
          ownershipType: 'owned',
          status: 'active',
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 4,
          flightHours: 5000,
          condition: 0.75,
          cabinTemplateId: 'tpl-eco',
          homeBaseAirportId: 'LHR',
        },
      ],
      cabinTemplates: [makeEconomyTemplate('airline-a', 'a320neo')],
      manufacturerBacklog: {},
      routeAssignments: [makeRouteAssignment()],
    };
    const initial = createInitialState(99, { fleet });

    const result = resolveSimulationTurn(initial, world);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.fleetTurn.retiredAirframeIds).toEqual(['af-000001']);
    expect(result.state.fleet.airframes[0]?.status).toBe('retired');
    expect(result.state.fleet.routeAssignments).toEqual([]);
    expect(result.financials.byRoute).toHaveLength(1);
    expect(result.financials.byAirline[0]?.airlineId).toBe('airline-a');
    expect(result.financials.byAirline[0]?.passengerRevenue).toBeGreaterThan(0);
    expect(result.financials.byAirline[0]?.operatingCost).toBeGreaterThan(0);
    expect(result.state.cashByAirline['airline-a']).toBe(result.financials.byAirline[0]?.netIncome);
  });

  it('charges maintenance for stored airframes with zero fuel cost', () => {
    const world = makeResolvedWorldFixture();
    const fleet: FleetState = {
      nextAirframeSeq: 2,
      nextRouteSeq: 1,
      airframes: [
        {
          airframeId: 'af-stored',
          modelId: 'a320neo',
          ownerId: 'airline-s',
          ownershipType: 'owned',
          status: 'stored',
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 5,
          flightHours: 500,
          condition: 0.9,
          cabinTemplateId: null,
          homeBaseAirportId: 'LHR',
        },
      ],
      cabinTemplates: [],
      manufacturerBacklog: {},
      routeAssignments: [],
    };
    const initial = createInitialState(5, { fleet });

    const result = resolveSimulationTurn(initial, world);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.financials.byAirline[0]?.fuelCost).toBe(0);
    expect(result.financials.byAirline[0]?.maintenanceCost).toBeGreaterThan(0);
    expect(result.state.cashByAirline['airline-s']).toBe(
      -(result.financials.byAirline[0]?.maintenanceCost ?? 0),
    );
  });

  it('rolls currentYear to the next year on January turn boundaries for fleet valuation', () => {
    const endingModel: AircraftModelSeed = {
      ...makeTestModel(),
      endOfProductionYear: 2026,
    };
    const decToJanWorld = makeResolvedWorldFixture({
      startYear: 2026,
      startMonthIndex: 11,
      models: [endingModel],
    });
    const novToDecWorld = makeResolvedWorldFixture({
      startYear: 2026,
      startMonthIndex: 10,
      models: [endingModel],
    });
    const fleet: FleetState = {
      nextAirframeSeq: 2,
      nextRouteSeq: 1,
      airframes: [
        {
          airframeId: 'af-val',
          modelId: 'a320neo',
          ownerId: 'airline-a',
          ownershipType: 'owned',
          status: 'stored',
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 10,
          flightHours: 500,
          condition: 0.9,
          cabinTemplateId: null,
          homeBaseAirportId: 'LHR',
        },
      ],
      cabinTemplates: [],
      manufacturerBacklog: {},
      routeAssignments: [],
    };
    const initial = createInitialState(13, { fleet });

    const decResult = resolveSimulationTurn(initial, novToDecWorld);
    const janResult = resolveSimulationTurn(initial, decToJanWorld);
    expect(decResult.ok).toBe(true);
    expect(janResult.ok).toBe(true);
    if (!decResult.ok || !janResult.ok) {
      return;
    }

    const postTurnAirframe = janResult.state.fleet.airframes[0];
    expect(postTurnAirframe).toBeDefined();
    if (postTurnAirframe === undefined) {
      return;
    }
    const expected2026 = computeAirframeMarketValue(postTurnAirframe, endingModel, 2026);
    const expected2027 = computeAirframeMarketValue(postTurnAirframe, endingModel, 2027);
    expect(expected2027).toBeLessThan(expected2026);
    expect(decResult.fleetTurn.economics.byAirframe[0]?.marketValue).toBe(expected2026);
    expect(janResult.fleetTurn.economics.byAirframe[0]?.marketValue).toBe(expected2027);
  });

  it('scales fuel cost by positive fuelPricePerKg and preserves unrelated airline cash', () => {
    const world = makeResolvedWorldFixture();
    const fleet: FleetState = {
      nextAirframeSeq: 2,
      nextRouteSeq: 2,
      airframes: [
        {
          airframeId: 'af-000001',
          modelId: 'a320neo',
          ownerId: 'airline-a',
          ownershipType: 'owned',
          status: 'active',
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 5,
          flightHours: 1000,
          condition: 0.95,
          cabinTemplateId: 'tpl-eco',
          homeBaseAirportId: 'LHR',
        },
      ],
      cabinTemplates: [makeEconomyTemplate('airline-a', 'a320neo')],
      manufacturerBacklog: {},
      routeAssignments: [makeRouteAssignment()],
    };
    const initial = createInitialState(21, {
      fleet,
      cashByAirline: { 'airline-idle': 500_000 },
    });

    const baseResult = resolveSimulationTurn(initial, world);
    const customPrice = DEFAULT_FUEL_PRICE_PER_KG * 2.5;
    const priceyResult = resolveSimulationTurn(initial, world, { fuelPricePerKg: customPrice });
    expect(baseResult.ok).toBe(true);
    expect(priceyResult.ok).toBe(true);
    if (!baseResult.ok || !priceyResult.ok) {
      return;
    }

    const baseFuel = baseResult.financials.byAirline[0]?.fuelCost ?? 0;
    const priceyFuel = priceyResult.financials.byAirline[0]?.fuelCost ?? 0;
    expect(baseFuel).toBeGreaterThan(0);
    expect(priceyFuel).toBeCloseTo(baseFuel * 2.5, 6);
    expect(priceyResult.state.cashByAirline['airline-idle']).toBe(500_000);
  });

  it('handles deeply frozen inputs, nextTurn deliveries/modifiers, and compounding negative cash across turns', () => {
    function deepFreeze<T>(value: T): T {
      if (typeof value === 'object' && value !== null) {
        Object.freeze(value);
        for (const entry of Object.values(value)) {
          deepFreeze(entry);
        }
      }
      return value;
    }

    const shortLifeModel: AircraftModelSeed = {
      ...makeTestModel(),
      expectedLifespanTurns: 5,
    };
    const world = deepFreeze(makeResolvedWorldFixture({ models: [shortLifeModel] }));
    const keepModifier: TimedWorldModifier = {
      id: 'mod-keep-turn-1',
      targetType: 'region',
      targetId: 'lon',
      field: 'tourismAppeal',
      op: 'add',
      value: 0.02,
      expiresTurn: 1,
    };
    const expireModifier: TimedWorldModifier = {
      id: 'mod-expire-turn-0',
      targetType: 'region',
      targetId: 'par',
      field: 'tourismAppeal',
      op: 'add',
      value: 0.02,
      expiresTurn: 0,
    };
    const fleet: FleetState = {
      nextAirframeSeq: 4,
      nextRouteSeq: 2,
      airframes: [
        {
          airframeId: 'af-retiring',
          modelId: 'a320neo',
          ownerId: 'airline-a',
          ownershipType: 'owned',
          status: 'active',
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 4,
          flightHours: 5000,
          condition: 0.75,
          cabinTemplateId: 'tpl-eco',
          homeBaseAirportId: 'LHR',
        },
        {
          airframeId: 'af-deliver-1',
          modelId: 'a320neo',
          ownerId: 'airline-b',
          ownershipType: 'owned',
          status: 'on_order',
          orderTurn: 0,
          deliveryTurn: 1,
          ageTurns: 0,
          flightHours: 0,
          condition: 1,
          cabinTemplateId: null,
          homeBaseAirportId: 'LHR',
        },
        {
          airframeId: 'af-deliver-2',
          modelId: 'a320neo',
          ownerId: 'airline-b',
          ownershipType: 'owned',
          status: 'on_order',
          orderTurn: 0,
          deliveryTurn: 2,
          ageTurns: 0,
          flightHours: 0,
          condition: 1,
          cabinTemplateId: null,
          homeBaseAirportId: 'LHR',
        },
      ],
      cabinTemplates: [makeEconomyTemplate('airline-a', 'a320neo')],
      manufacturerBacklog: { a320neo: { queuedUnits: 2 } },
      routeAssignments: [
        makeRouteAssignment({
          airframeId: 'af-retiring',
          serviceMode: 'passenger',
          cargoRatePerTon: null,
          frequencyPerTurn: 1,
          fares: { economy: 1 },
        }),
      ],
    };
    const initial = deepFreeze(
      createInitialState(33, {
        fleet,
        cashByAirline: { 'airline-a': -10_000 },
        worldDelta: {
          regions: {},
          airports: {},
          bridges: {},
          affinities: {},
          modifiers: [expireModifier, keepModifier],
        },
      }),
    );

    const turn1 = resolveSimulationTurn(initial, world);
    expect(turn1.ok).toBe(true);
    if (!turn1.ok) {
      return;
    }
    expect(turn1.state.turn).toBe(1);
    expect(turn1.state.worldDelta.modifiers).toEqual([keepModifier]);
    expect(turn1.fleetTurn.deliveredAirframeIds).toEqual(['af-deliver-1']);
    expect(turn1.fleetTurn.retiredAirframeIds).toEqual(['af-retiring']);
    const turn1IncomeA = turn1.financials.byAirline.find(
      (a) => a.airlineId === 'airline-a',
    )?.netIncome;
    expect(turn1IncomeA).toBeLessThan(0);
    expect(turn1.state.cashByAirline['airline-a']).toBe(-10_000 + (turn1IncomeA ?? 0));

    const turn2 = resolveSimulationTurn(turn1.state, world);
    expect(turn2.ok).toBe(true);
    if (!turn2.ok) {
      return;
    }
    expect(turn2.state.turn).toBe(2);
    expect(turn2.state.worldDelta.modifiers).toEqual([]);
    expect(turn2.fleetTurn.deliveredAirframeIds).toEqual(['af-deliver-2']);
    expect(turn2.financials.byRoute).toEqual([]);
    expect(turn2.financials.byAirline.find((a) => a.airlineId === 'airline-a')).toEqual({
      airlineId: 'airline-a',
      passengerRevenue: 0,
      cargoRevenue: 0,
      fuelCost: 0,
      maintenanceCost: 0,
      operatingCost: 0,
      serviceCost: 0,
      netIncome: 0,
    });
    expect(turn2.state.cashByAirline['airline-a']).toBe(turn1.state.cashByAirline['airline-a']);
  });
});
