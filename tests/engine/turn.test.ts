import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  advanceTurn,
  createEmptyFleetState,
  createEmptyWorldDelta,
  createInitialState,
  nextRandom,
} from '@/engine';
import type {
  AircraftModelSeed,
  CampaignWorldDelta,
  FleetState,
  FleetTurnContext,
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
