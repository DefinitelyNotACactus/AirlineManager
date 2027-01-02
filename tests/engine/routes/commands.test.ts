import { describe, expect, it } from 'vitest';
import {
  computeDistanceKm,
  computeRouteBlockMinutes,
  createEmptyFleetState,
  createInitialState,
  DEFAULT_ROUTE_GROUND_QUALITY,
  EMPTY_ONBOARD_SERVICE_PROFILE,
  ROUTE_ID_PAD_LENGTH,
  createRoute,
  deleteRoute,
  formatRouteRemovalPreviewMessage,
  pauseRoute,
  preflightRouteEligibility,
  rebaseAirframe,
  resumeRoute,
  updateRoute,
  weeklyFrequencyToPerTurn,
} from '@/engine';
import type {
  AircraftModelSeed,
  AirframeInstance,
  AirportDisplayMeta,
  AirportNode,
  CabinTemplate,
  FleetState,
  ResolvedWorld,
  RouteAssignment,
  SimulationState,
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
  certifications: ['FAA', 'EASA', 'ANAC'],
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

const B767F: AircraftModelSeed = {
  ...A320NEO,
  id: 'b767f',
  manufacturerId: 'boeing',
  family: '767F',
  name: 'Boeing 767-300F',
  role: 'freighter',
  totalCargoTons: 52,
  bellyCargoTons: 0,
};

const ECONOMY_TEMPLATE: CabinTemplate = {
  templateId: 'tpl-eco',
  airlineId: 'al-1',
  modelId: 'a320neo',
  name: 'All Economy',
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

function makeAirport(id: string, lat: number, lon: number, active = true): AirportNode {
  return {
    id,
    lat,
    lon,
    active,
    minConnectionMinutes: 60,
    transferFrictionMinutes: 15,
  };
}

function makeMeta(
  id: string,
  countryCode: string,
  maxRunwayFt: number | null = 12_000,
  name = 'Test Airport',
): AirportDisplayMeta {
  return {
    id,
    iata: id,
    icao: `K${id}`,
    name,
    city: 'Test City',
    countryCode,
    elevationFt: 100,
    maxRunwayFt,
    displayTier: 1,
    openedYear: null,
    closedYear: null,
  };
}

const GRU = makeAirport('GRU', -23.4356, -46.4731);
const GIG = makeAirport('GIG', -22.809, -43.2506);
const REC = makeAirport('REC', -8.1265, -34.9236);
const SSA = makeAirport('SSA', -12.9086, -38.3225);
const NAT = makeAirport('NAT', -5.7681, -35.3762);
const FOR = makeAirport('FOR', -3.7763, -38.5326);
const JFK = makeAirport('JFK', 40.6413, -73.7781);
const CLOSED = makeAirport('CLD', -20, -45, false);
const SHORT = makeAirport('SHT', -23, -46);
const UNKN = makeAirport('UNK', -23, -46.5);
const CHINA = makeAirport('PEK', 40.0799, 116.6031);

function makeWorld(
  overrides: {
    readonly airports?: readonly AirportNode[];
    readonly airportsMeta?: Readonly<Record<string, AirportDisplayMeta>>;
    readonly modelsById?: Readonly<Record<string, AircraftModelSeed>>;
  } = {},
): ResolvedWorld {
  return {
    asOf: '2026-01-01',
    datasetVersion: 'test',
    scenarioId: 'test',
    startYear: 2026,
    startMonthIndex: 0,
    playerAirlineId: 'al-1',
    demandInput: {
      regions: [],
      airports: overrides.airports ?? [
        GRU,
        GIG,
        REC,
        SSA,
        NAT,
        FOR,
        JFK,
        CLOSED,
        SHORT,
        UNKN,
        CHINA,
      ],
      groundBridges: [],
      flightEdges: [],
    },
    airportsMeta: overrides.airportsMeta ?? {
      GRU: makeMeta('GRU', 'BR'),
      GIG: makeMeta('GIG', 'BR'),
      REC: makeMeta('REC', 'BR'),
      SSA: makeMeta('SSA', 'BR'),
      NAT: makeMeta('NAT', 'BR'),
      FOR: makeMeta('FOR', 'BR'),
      JFK: makeMeta('JFK', 'US'),
      CLD: makeMeta('CLD', 'BR'),
      SHT: makeMeta('SHT', 'BR', 5000),
      UNK: makeMeta('UNK', 'BR', null),
      PEK: makeMeta('PEK', 'CN', 12_000),
    },
    regionsMeta: {},
    bridgesMeta: {},
    airlinesMeta: {},
    manufacturersById: {},
    aircraftModelsById: overrides.modelsById ?? {
      [A320NEO.id]: A320NEO,
      [B767F.id]: B767F,
    },
    previewBaseline: { cash: 0, profitLoss: 0, debt: 0, cargoTons: 0 },
    warnings: [],
  };
}

function makeAirframe(overrides: Partial<AirframeInstance> = {}): AirframeInstance {
  return {
    airframeId: 'af-000001',
    modelId: 'a320neo',
    ownerId: 'al-1',
    ownershipType: 'owned',
    status: 'active',
    orderTurn: 0,
    deliveryTurn: 0,
    ageTurns: 0,
    flightHours: 0,
    condition: 1,
    cabinTemplateId: 'tpl-eco',
    homeBaseAirportId: 'GRU',
    ...overrides,
  };
}

function makeRoute(overrides: Partial<RouteAssignment> = {}): RouteAssignment {
  return {
    assignmentId: 'rt-000001',
    airframeId: 'af-000001',
    airlineId: 'al-1',
    originAirportId: 'GRU',
    destinationAirportId: 'REC',
    directionMode: 'round_trip',
    status: 'active',
    serviceMode: 'passenger',
    frequencyPerTurn: 10,
    fares: { economy: 250 },
    cargoRatePerTon: null,
    serviceByCabin: {},
    groundQuality: DEFAULT_ROUTE_GROUND_QUALITY,
    ...overrides,
  };
}

function makeState(
  airframes: readonly AirframeInstance[] = [makeAirframe()],
  routeAssignments: readonly RouteAssignment[] = [],
  fleetOverrides: Partial<FleetState> = {},
): SimulationState {
  const fleet: FleetState = {
    ...createEmptyFleetState(),
    airframes,
    cabinTemplates: [ECONOMY_TEMPLATE],
    routeAssignments,
    ...fleetOverrides,
  };
  return createInitialState(42, {
    datasetVersion: 'ds-1',
    scenarioId: 'sc-1',
    fleet,
    cashByAirline: { 'al-1': 5_000_000 },
  });
}

function blockMinutesBetween(
  a: AirportNode,
  b: AirportNode,
  directionMode: 'round_trip' | 'one_way',
  frequencyPerTurn: number,
  cruiseSpeedKts = A320NEO.cruiseSpeedKts,
): number {
  return computeRouteBlockMinutes(
    computeDistanceKm(a, b),
    cruiseSpeedKts,
    directionMode,
    frequencyPerTurn,
  );
}

describe('route command constants', () => {
  it('exports expected padding length and default ground quality', () => {
    expect(ROUTE_ID_PAD_LENGTH).toBe(6);
    expect(DEFAULT_ROUTE_GROUND_QUALITY).toBe(0.7);
  });
});

describe('createRoute', () => {
  it('creates an active route with defaults, deterministic id, utilization, and preserves state immutably', () => {
    const world = makeWorld();
    const state = makeState();
    const snapshotBefore = structuredClone(state);

    const result = createRoute(state, world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      serviceMode: 'passenger',
      frequencyPerTurn: 10,
      fares: { economy: 250 },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const expectedMinutes = blockMinutesBetween(GRU, REC, 'round_trip', 10);
    expect(result.route).toEqual({
      assignmentId: 'rt-000001',
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      status: 'active',
      serviceMode: 'passenger',
      frequencyPerTurn: 10,
      fares: { economy: 250 },
      cargoRatePerTon: null,
      serviceByCabin: {},
      groundQuality: 0.7,
    });
    expect(result.state.fleet.nextRouteSeq).toBe(2);
    expect(result.state.fleet.routeAssignments).toEqual([result.route]);
    expect(result.utilization.usedMinutes).toBe(expectedMinutes);
    expect(result.utilization.remainingMinutes).toBe(36_000 - expectedMinutes);
    expect(result.state.seed).toBe(state.seed);
    expect(result.state.rngState).toBe(state.rngState);
    expect(result.state.turn).toBe(state.turn);
    expect(result.state.datasetVersion).toBe('ds-1');
    expect(result.state.scenarioId).toBe('sc-1');
    expect(result.state.worldDelta).toBe(state.worldDelta);
    expect(result.state.cashByAirline).toBe(state.cashByAirline);
    expect(state).toEqual(snapshotBefore);
  });

  it('normalizes partial serviceByCabin, supports cargo-only routes, and allows chaining from active network', () => {
    const world = makeWorld();
    const state = makeState(
      [
        makeAirframe({ airframeId: 'af-000001' }),
        makeAirframe({ airframeId: 'af-000002', modelId: 'b767f', cabinTemplateId: null }),
      ],
      [
        makeRoute({
          assignmentId: 'rt-000001',
          originAirportId: 'GRU',
          destinationAirportId: 'REC',
        }),
      ],
      { nextRouteSeq: 2 },
    );

    const chained = createRoute(state, world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'REC',
      destinationAirportId: 'SSA',
      directionMode: 'one_way',
      serviceMode: 'passenger',
      frequencyPerTurn: 5,
      fares: { economy: 180 },
      groundQuality: 0.85,
      serviceByCabin: {
        economy: {
          light_snack: 'free',
          non_alcoholic_beverages: 'free',
        },
      },
    });
    expect(chained.ok).toBe(true);
    if (!chained.ok) {
      return;
    }
    expect(chained.route.assignmentId).toBe('rt-000002');
    expect(chained.route.groundQuality).toBe(0.85);
    expect(chained.route.serviceByCabin.economy).toEqual({
      ...EMPTY_ONBOARD_SERVICE_PROFILE,
      light_snack: 'free',
      non_alcoholic_beverages: 'free',
    });

    const cargo = createRoute(chained.state, world, {
      airframeId: 'af-000002',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'GIG',
      directionMode: 'round_trip',
      serviceMode: 'cargo',
      frequencyPerTurn: 8,
      cargoRatePerTon: 600,
    });
    expect(cargo.ok).toBe(true);
    if (!cargo.ok) {
      return;
    }
    expect(cargo.route.assignmentId).toBe('rt-000003');
    expect(cargo.route.cargoRatePerTon).toBe(600);
    expect(cargo.route.fares).toEqual({});
  });

  it('enforces exact airframe, home-base, and connectivity check ordering before fares/service validation', () => {
    const world = makeWorld();
    const malformedFares = { unknown: 'bad' } as unknown as Readonly<Record<string, number>>;

    const missing = createRoute(makeState([]), world, {
      airframeId: 'af-missing',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      serviceMode: 'passenger',
      frequencyPerTurn: 5,
      fares: malformedFares,
    });
    expect(missing).toEqual({
      ok: false,
      message: 'Airframe af-missing is not available for route assignment.',
    });

    const stored = createRoute(makeState([makeAirframe({ status: 'stored' })]), world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      serviceMode: 'passenger',
      frequencyPerTurn: 5,
      fares: malformedFares,
    });
    expect(stored).toEqual({
      ok: false,
      message: 'Airframe af-000001 is not currently in active service.',
    });

    const wrongOwner = createRoute(makeState([makeAirframe({ ownerId: 'al-2' })]), world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      serviceMode: 'passenger',
      frequencyPerTurn: 5,
      fares: malformedFares,
    });
    expect(wrongOwner).toEqual({
      ok: false,
      message: 'Airframe af-000001 is not operated by the selected airline.',
    });

    const unsetBase = createRoute(makeState([makeAirframe({ homeBaseAirportId: null })]), world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      serviceMode: 'passenger',
      frequencyPerTurn: 5,
      fares: malformedFares,
    });
    expect(unsetBase).toEqual({
      ok: false,
      message: 'Assign a home base airport to this aircraft before opening a route.',
    });

    const disconnected = createRoute(makeState(), world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'REC',
      destinationAirportId: 'SSA',
      directionMode: 'round_trip',
      serviceMode: 'passenger',
      frequencyPerTurn: 5,
      fares: malformedFares,
    });
    expect(disconnected).toEqual({
      ok: false,
      message:
        'Cannot assign REC–SSA to this aircraft: neither airport connects to its home base (GRU) or active route network.',
    });
  });

  it('rejects malformed fares shapes while preserving unified required vs. non-required numeric fare copy', () => {
    const world = makeWorld();
    const state = makeState();
    const baseInput = {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip' as const,
      serviceMode: 'passenger' as const,
      frequencyPerTurn: 5,
    };

    const protoObj = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(protoObj, '__proto__', { value: 100, enumerable: false });

    for (const badFares of [
      null,
      [],
      'bad',
      { unknown: 200 },
      { economy: '200' },
      { economy: undefined },
      protoObj,
    ]) {
      const res = createRoute(state, world, {
        ...baseInput,
        fares: badFares as unknown as Readonly<Record<string, number>>,
      });
      expect(res).toEqual({
        ok: false,
        message: 'Ticket fares must be positive whole numbers for valid cabin classes.',
      });
    }

    const nullProtoValid = Object.create(null) as Record<string, number>;
    nullProtoValid['economy'] = 240;
    const validNullProtoRes = createRoute(state, world, { ...baseInput, fares: nullProtoValid });
    expect(validNullProtoRes.ok).toBe(true);

    const inheritedProto = Object.create({ economy: 240 }) as Readonly<Record<string, number>>;
    expect(createRoute(state, world, { ...baseInput, fares: inheritedProto })).toEqual({
      ok: false,
      message: 'Ticket fares must be positive whole numbers for valid cabin classes.',
    });

    const callerFares = { economy: 250 };
    const clonedRes = createRoute(state, world, { ...baseInput, fares: callerFares });
    expect(clonedRes.ok).toBe(true);
    if (clonedRes.ok) {
      callerFares.economy = 999;
      expect(clonedRes.route.fares).toEqual({ economy: 250 });
    }

    for (const badNumeric of [0, -50, 199.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, -0]) {
      const res = createRoute(state, world, { ...baseInput, fares: { economy: badNumeric } });
      expect(res).toEqual({
        ok: false,
        message: 'Set a valid ticket fare for Economy before opening this route.',
      });
    }

    for (const badUnusedNumeric of [0, -50, 199.5]) {
      const badUnused = createRoute(state, world, {
        ...baseInput,
        fares: { economy: 200, business: badUnusedNumeric },
      });
      expect(badUnused).toEqual({
        ok: false,
        message: 'Ticket fares must be positive whole numbers for valid cabin classes.',
      });
    }

    expect(
      createRoute(state, world, { ...baseInput, fares: { economy: 200 }, cargoRatePerTon: 0 }),
    ).toEqual({
      ok: false,
      message: 'Cargo rate per ton cannot be set on a passenger-only route.',
    });

    expect(
      createRoute(state, world, { ...baseInput, fares: { economy: 200 }, cargoRatePerTon: 500 }),
    ).toEqual({
      ok: false,
      message: 'Cargo rate per ton cannot be set on a passenger-only route.',
    });
  });

  it('orders fares/service shape checks before nextRouteSeq and numeric fare checks after nextRouteSeq', () => {
    const world = makeWorld();
    const badSeqState = makeState([makeAirframe()], [], { nextRouteSeq: 0 });
    const baseInput = {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip' as const,
      serviceMode: 'passenger' as const,
      frequencyPerTurn: 5,
    };

    expect(
      createRoute(badSeqState, world, {
        ...baseInput,
        fares: { economy: '200' } as unknown as Readonly<Record<string, number>>,
      }),
    ).toEqual({
      ok: false,
      message: 'Ticket fares must be positive whole numbers for valid cabin classes.',
    });

    expect(
      createRoute(badSeqState, world, {
        ...baseInput,
        fares: { economy: 200 },
        serviceByCabin: { economy: { hot_meal: 'paid' } } as unknown as Record<
          string,
          Record<string, 'free'>
        >,
      }),
    ).toEqual({
      ok: false,
      message:
        'Onboard service settings must map valid cabin classes to supported service options.',
    });

    expect(createRoute(badSeqState, world, { ...baseInput, fares: { economy: -50 } })).toEqual({
      ok: false,
      message: 'Unable to allocate a new route identifier.',
    });
  });

  it('rejects malformed outer and inner serviceByCabin records and invalid tokens', () => {
    const world = makeWorld();
    const state = makeState();
    const baseInput = {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip' as const,
      serviceMode: 'passenger' as const,
      frequencyPerTurn: 5,
      fares: { economy: 250 },
    };

    const outerProto = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(outerProto, '__proto__', { value: {}, enumerable: false });

    const innerProto = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(innerProto, 'constructor', { value: 'free', enumerable: false });

    const expectedMsg =
      'Onboard service settings must map valid cabin classes to supported service options.';

    for (const badService of [
      null,
      [],
      outerProto,
      { cargo: {} },
      { economy: null },
      { economy: [] },
      { economy: innerProto },
      { economy: { champagne: 'free' } },
      { economy: { hot_meal: 'paid' } },
    ]) {
      const res = createRoute(state, world, {
        ...baseInput,
        serviceByCabin: badService as unknown as Record<string, Record<string, 'free'>>,
      });
      expect(res).toEqual({ ok: false, message: expectedMsg });
    }
  });

  it('handles full service item names during serviceByCabin parsing', () => {
    const world = makeWorld();
    const state = makeState();
    const res = createRoute(state, world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      serviceMode: 'passenger',
      frequencyPerTurn: 5,
      fares: { economy: 250 },
      serviceByCabin: {
        economy: {
          light_snack: 'free',
          hot_meal: 'unavailable',
          non_alcoholic_beverages: 'free',
          alcoholic_beverages: 'free',
          headphones: 'free',
          blanket_and_pillow: 'free',
          amenity_kit: 'unavailable',
        },
        premium_economy: { hot_meal: 'free' },
        business: { amenity_kit: 'free' },
        first: { headphones: 'free' },
      },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) {
      return;
    }
    expect(res.route.serviceByCabin.economy?.hot_meal).toBe('unavailable');
    expect(res.route.serviceByCabin.economy?.blanket_and_pillow).toBe('free');
    expect(res.route.serviceByCabin.premium_economy?.hot_meal).toBe('free');
    expect(res.route.serviceByCabin.business?.amenity_kit).toBe('free');
    expect(res.route.serviceByCabin.first?.headphones).toBe('free');
  });

  it('validates nextRouteSeq and skips colliding existing assignment ids', () => {
    const world = makeWorld();
    const baseInput = {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip' as const,
      serviceMode: 'passenger' as const,
      frequencyPerTurn: 5,
      fares: { economy: 250 },
    };

    for (const badSeq of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER]) {
      const res = createRoute(
        makeState([makeAirframe()], [], { nextRouteSeq: badSeq }),
        world,
        baseInput,
      );
      expect(res).toEqual({ ok: false, message: 'Unable to allocate a new route identifier.' });
    }

    const collisionState = makeState(
      [makeAirframe()],
      [makeRoute({ assignmentId: 'rt-000001' }), makeRoute({ assignmentId: 'rt-000002' })],
      { nextRouteSeq: 1 },
    );
    const skipped = createRoute(collisionState, world, baseInput);
    expect(skipped.ok).toBe(true);
    if (!skipped.ok) {
      return;
    }
    expect(skipped.route.assignmentId).toBe('rt-000003');
    expect(skipped.state.fleet.nextRouteSeq).toBe(4);

    const exhaustedState = makeState(
      [makeAirframe()],
      [makeRoute({ assignmentId: `rt-${String(Number.MAX_SAFE_INTEGER - 1)}` })],
      { nextRouteSeq: Number.MAX_SAFE_INTEGER - 1 },
    );
    const exhausted = createRoute(exhaustedState, world, baseInput);
    expect(exhausted).toEqual({ ok: false, message: 'Unable to allocate a new route identifier.' });
  });

  it('rejects routes that exceed the 36,000-minute utilization budget', () => {
    const world = makeWorld();
    const res = createRoute(makeState(), world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      serviceMode: 'passenger',
      frequencyPerTurn: 200,
      fares: { economy: 250 },
    });
    expect(res.ok).toBe(false);
    if (res.ok) {
      return;
    }
    expect(res.message).toContain('Insufficient aircraft hours:');
  });
});

describe('route eligibility preflight', () => {
  it('reports unavailable aircraft and model data before route checks', () => {
    const world = makeWorld();
    const state = makeState([makeAirframe({ modelId: 'unknown-model' })]);

    expect(
      preflightRouteEligibility(state, world, {
        airframeId: 'af-missing',
        originAirportId: 'GRU',
        destinationAirportId: 'REC',
        directionMode: 'round_trip',
      }),
    ).toEqual({
      ok: false,
      message: 'Airframe af-missing is not available for route assignment.',
    });
    expect(
      preflightRouteEligibility(state, world, {
        airframeId: 'af-000001',
        originAirportId: 'GRU',
        destinationAirportId: 'REC',
        directionMode: 'round_trip',
      }),
    ).toEqual({
      ok: false,
      message: 'Aircraft model for af-000001 is unavailable.',
    });
  });

  it('converts only positive safe whole weekly counts into safe per-turn frequencies', () => {
    expect(weeklyFrequencyToPerTurn(1)).toBe(4);
    expect(weeklyFrequencyToPerTurn(4)).toBe(16);
    expect(weeklyFrequencyToPerTurn(0)).toBeNull();
    expect(weeklyFrequencyToPerTurn(-1)).toBeNull();
    expect(weeklyFrequencyToPerTurn(1.5)).toBeNull();
    expect(weeklyFrequencyToPerTurn(Number.MAX_SAFE_INTEGER)).toBeNull();
    expect(weeklyFrequencyToPerTurn(Number.NaN)).toBeNull();
  });

  it('preflights with an endpoint base and keeps the staged base for the eventual route command', () => {
    const world = makeWorld();
    const state = makeState([makeAirframe({ homeBaseAirportId: null })]);
    const preflight = preflightRouteEligibility(state, world, {
      airframeId: 'af-000001',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      stagedHomeBaseAirportId: 'GRU',
    });

    expect(preflight.ok).toBe(true);
    if (!preflight.ok) {
      return;
    }
    expect(state.fleet.airframes[0]?.homeBaseAirportId).toBeNull();
    expect(preflight.stagedState.fleet.airframes[0]?.homeBaseAirportId).toBe('GRU');
    const frequencyPerTurn = weeklyFrequencyToPerTurn(4);
    expect(frequencyPerTurn).toBe(16);
    if (frequencyPerTurn === null) {
      return;
    }
    const created = createRoute(preflight.stagedState, world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      serviceMode: 'both',
      frequencyPerTurn,
      fares: { economy: 1 },
      cargoRatePerTon: 1,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }
    expect(created.route.frequencyPerTurn).toBe(16);
    expect(created.state.fleet.airframes[0]?.homeBaseAirportId).toBe('GRU');
  });

  it('rejects a non-endpoint staged base and forwards base validation failures', () => {
    const world = makeWorld();
    const state = makeState([makeAirframe({ homeBaseAirportId: null })]);
    const invalidEndpoint = preflightRouteEligibility(state, world, {
      airframeId: 'af-000001',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      stagedHomeBaseAirportId: 'GIG',
    });
    expect(invalidEndpoint).toEqual({
      ok: false,
      message: 'Choose one of the route airports as the staged home base.',
    });

    const invalidBase = preflightRouteEligibility(state, world, {
      airframeId: 'af-000001',
      originAirportId: 'GRU',
      destinationAirportId: 'PEK',
      directionMode: 'round_trip',
      stagedHomeBaseAirportId: 'PEK',
    });
    expect(invalidBase).toEqual({
      ok: false,
      message: 'Airbus A320neo lacks regulatory certification for CAAC airspace (PEK).',
    });
  });

  it('requires an explicit stage for an unbased airframe and rejects protected model keys', () => {
    const world = makeWorld();
    const unbasedState = makeState([makeAirframe({ homeBaseAirportId: null })]);
    expect(
      preflightRouteEligibility(unbasedState, world, {
        airframeId: 'af-000001',
        originAirportId: 'GRU',
        destinationAirportId: 'REC',
        directionMode: 'round_trip',
      }),
    ).toEqual({
      ok: false,
      message: 'Assign a home base airport to this aircraft before opening a route.',
    });

    const protectedModelState = makeState([makeAirframe({ modelId: '__proto__' })]);
    expect(
      preflightRouteEligibility(protectedModelState, world, {
        airframeId: 'af-000001',
        originAirportId: 'GRU',
        destinationAirportId: 'REC',
        directionMode: 'round_trip',
      }),
    ).toEqual({
      ok: false,
      message: 'Aircraft model for af-000001 is unavailable.',
    });
  });

  it('uses passenger, combi, and freighter route modes when checking cabin compatibility', () => {
    const passengerWorld = makeWorld();
    const combiWorld = makeWorld({
      modelsById: {
        a320neo: { ...A320NEO, role: 'combi' },
        b767f: B767F,
      },
    });
    const passenger = preflightRouteEligibility(makeState(), passengerWorld, {
      airframeId: 'af-000001',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
    });
    const combi = preflightRouteEligibility(makeState(), combiWorld, {
      airframeId: 'af-000001',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
    });
    const freighterState = makeState([makeAirframe({ modelId: 'b767f', cabinTemplateId: null })]);
    const freighter = preflightRouteEligibility(freighterState, combiWorld, {
      airframeId: 'af-000001',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
    });

    expect(passenger.ok).toBe(true);
    expect(combi.ok).toBe(true);
    expect(freighter.ok).toBe(true);
  });

  it('matches createRoute failures for range, runway, authority, cabin, and connectivity checks', () => {
    const world = makeWorld();
    const cases = [
      { state: makeState(), originAirportId: 'GRU', destinationAirportId: 'JFK' },
      { state: makeState(), originAirportId: 'GRU', destinationAirportId: 'SHT' },
      { state: makeState(), originAirportId: 'SHT', destinationAirportId: 'GRU' },
      { state: makeState(), originAirportId: 'GRU', destinationAirportId: 'PEK' },
      {
        state: makeState([makeAirframe({ cabinTemplateId: null })]),
        originAirportId: 'GRU',
        destinationAirportId: 'REC',
      },
      { state: makeState(), originAirportId: 'REC', destinationAirportId: 'SSA' },
    ] as const;

    for (const candidate of cases) {
      const routeInput = {
        airframeId: 'af-000001',
        airlineId: 'al-1',
        originAirportId: candidate.originAirportId,
        destinationAirportId: candidate.destinationAirportId,
        directionMode: 'round_trip' as const,
        serviceMode: 'both' as const,
        frequencyPerTurn: 4,
        fares: { economy: 1 },
        cargoRatePerTon: 1,
      };
      const commandResult = createRoute(candidate.state, world, routeInput);
      const preflight = preflightRouteEligibility(candidate.state, world, {
        airframeId: routeInput.airframeId,
        originAirportId: routeInput.originAirportId,
        destinationAirportId: routeInput.destinationAirportId,
        directionMode: routeInput.directionMode,
      });
      expect(commandResult.ok).toBe(false);
      expect(preflight).toEqual(
        commandResult.ok ? { ok: true, stagedState: candidate.state } : commandResult,
      );
    }
  });

  it('matches createRoute capacity rejection when existing assignments exhaust utilization', () => {
    const world = makeWorld();
    const state = makeState([makeAirframe()], [makeRoute({ frequencyPerTurn: 10_000 })]);
    const commandResult = createRoute(state, world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      serviceMode: 'both',
      frequencyPerTurn: 4,
      fares: { economy: 1 },
      cargoRatePerTon: 1,
    });
    const preflight = preflightRouteEligibility(state, world, {
      airframeId: 'af-000001',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
    });

    expect(commandResult.ok).toBe(false);
    expect(preflight).toEqual(commandResult);
  });
});

describe('updateRoute', () => {
  it('fails calmly when routeId does not exist', () => {
    const res = updateRoute(makeState(), makeWorld(), 'rt-missing', { frequencyPerTurn: 12 });
    expect(res).toEqual({ ok: false, message: 'Route assignment was not found.' });
  });

  it('replaces fares and serviceByCabin wholesale when provided and preserves them when omitted', () => {
    const world = makeWorld();
    const existing = makeRoute({
      fares: { economy: 250, business: 900 },
      serviceByCabin: {
        economy: { ...EMPTY_ONBOARD_SERVICE_PROFILE, light_snack: 'free' },
      },
      serviceMode: 'both',
      cargoRatePerTon: 500,
    });
    const state = makeState([makeAirframe()], [existing], { nextRouteSeq: 2 });

    const freqOnly = updateRoute(state, world, 'rt-000001', {
      frequencyPerTurn: 12,
      directionMode: 'one_way',
      groundQuality: 0.9,
    });
    expect(freqOnly.ok).toBe(true);
    if (!freqOnly.ok) {
      return;
    }
    expect(freqOnly.route.fares).toEqual({ economy: 250, business: 900 });
    expect(freqOnly.route.serviceByCabin.economy?.light_snack).toBe('free');
    expect(freqOnly.route.directionMode).toBe('one_way');
    expect(freqOnly.route.groundQuality).toBe(0.9);
    expect(freqOnly.route.cargoRatePerTon).toBe(500);
    expect(freqOnly.utilization.usedMinutes).toBe(blockMinutesBetween(GRU, REC, 'one_way', 12));

    const replaced = updateRoute(freqOnly.state, world, 'rt-000001', {
      fares: { economy: 300 },
      serviceByCabin: { economy: { hot_meal: 'free' } },
      serviceMode: 'passenger',
    });
    expect(replaced.ok).toBe(true);
    if (!replaced.ok) {
      return;
    }
    expect(replaced.route.fares).toEqual({ economy: 300 });
    expect(replaced.route.serviceByCabin.economy?.light_snack).toBe('unavailable');
    expect(replaced.route.serviceByCabin.economy?.hot_meal).toBe('free');
    expect(replaced.route.cargoRatePerTon).toBeNull();
    expect(replaced.route.originAirportId).toBe('GRU');
    expect(replaced.route.destinationAirportId).toBe('REC');
    expect(replaced.route.airframeId).toBe('af-000001');
  });

  it('rejects malformed patched fares/serviceByCabin and explicit cargoRatePerTon on passenger mode', () => {
    const world = makeWorld();
    const state = makeState([makeAirframe()], [makeRoute()]);

    expect(
      updateRoute(state, world, 'rt-000001', {
        fares: { economy: 'bad' } as unknown as Readonly<Record<string, number>>,
      }),
    ).toEqual({
      ok: false,
      message: 'Ticket fares must be positive whole numbers for valid cabin classes.',
    });

    expect(
      updateRoute(state, world, 'rt-000001', {
        serviceByCabin: { economy: { hot_meal: 'paid' } } as unknown as Record<
          string,
          Record<string, 'free'>
        >,
      }),
    ).toEqual({
      ok: false,
      message:
        'Onboard service settings must map valid cabin classes to supported service options.',
    });

    expect(
      updateRoute(state, world, 'rt-000001', {
        serviceMode: 'passenger',
        cargoRatePerTon: 400,
      }),
    ).toEqual({
      ok: false,
      message: 'Cargo rate per ton cannot be set on a passenger-only route.',
    });

    expect(
      updateRoute(
        makeState([makeAirframe()], [makeRoute({ serviceMode: 'both', cargoRatePerTon: 500 })]),
        world,
        'rt-000001',
        {
          serviceMode: 'passenger',
          cargoRatePerTon: 500,
        },
      ),
    ).toEqual({
      ok: false,
      message: 'Cargo rate per ton cannot be set on a passenger-only route.',
    });

    const clearedToPassenger = updateRoute(
      makeState([makeAirframe()], [makeRoute({ serviceMode: 'both', cargoRatePerTon: 500 })]),
      world,
      'rt-000001',
      {
        serviceMode: 'passenger',
        cargoRatePerTon: null,
      },
    );
    expect(clearedToPassenger.ok).toBe(true);
    if (clearedToPassenger.ok) {
      expect(clearedToPassenger.route.cargoRatePerTon).toBeNull();
    }

    expect(
      updateRoute(state, world, 'rt-000001', {
        serviceMode: 'both',
      }),
    ).toEqual({
      ok: false,
      message: 'Set a valid cargo rate per ton before opening a cargo route.',
    });

    expect(
      updateRoute(state, world, 'rt-000001', {
        fares: {},
      }),
    ).toEqual({
      ok: false,
      message: 'Set a valid ticket fare for Economy before opening this route.',
    });

    const cargoState = makeState(
      [makeAirframe({ modelId: 'b767f', cabinTemplateId: null })],
      [
        makeRoute({
          serviceMode: 'cargo',
          fares: { economy: 250 },
          cargoRatePerTon: 500,
          serviceByCabin: {
            economy: { ...EMPTY_ONBOARD_SERVICE_PROFILE, light_snack: 'free' },
          },
        }),
      ],
    );
    const clearedMaps = updateRoute(cargoState, world, 'rt-000001', {
      fares: {},
      serviceByCabin: {},
    });
    expect(clearedMaps.ok).toBe(true);
    if (clearedMaps.ok) {
      expect(clearedMaps.route.fares).toEqual({});
      expect(clearedMaps.route.serviceByCabin).toEqual({});
    }

    expect(
      updateRoute(state, world, 'rt-000001', {
        fares: { economy: 200, business: -50 },
      }),
    ).toEqual({
      ok: false,
      message: 'Ticket fares must be positive whole numbers for valid cabin classes.',
    });

    expect(updateRoute(state, world, 'rt-000001', { frequencyPerTurn: 0 })).toEqual({
      ok: false,
      message: 'Route frequency per turn must be a positive whole number.',
    });
  });

  it('preserves paused status and excludes paused route from utilization when updating alongside active routes', () => {
    const world = makeWorld();
    const state = makeState(
      [makeAirframe()],
      [
        makeRoute({
          assignmentId: 'rt-active',
          originAirportId: 'GRU',
          destinationAirportId: 'GIG',
          status: 'active',
          frequencyPerTurn: 4,
        }),
        makeRoute({
          assignmentId: 'rt-paused',
          originAirportId: 'GRU',
          destinationAirportId: 'REC',
          status: 'paused',
          frequencyPerTurn: 10,
        }),
      ],
    );
    const res = updateRoute(state, world, 'rt-paused', { frequencyPerTurn: 999 });
    expect(res.ok).toBe(true);
    if (!res.ok) {
      return;
    }
    expect(res.route.status).toBe('paused');
    expect(res.utilization.usedMinutes).toBe(blockMinutesBetween(GRU, GIG, 'round_trip', 4));
  });
});

describe('pauseRoute and resumeRoute', () => {
  it('fails calmly on missing route or invalid status transitions', () => {
    const world = makeWorld();
    const state = makeState(
      [makeAirframe()],
      [
        makeRoute({ assignmentId: 'rt-active', status: 'active' }),
        makeRoute({ assignmentId: 'rt-paused', status: 'paused' }),
      ],
    );

    expect(pauseRoute(state, world, 'rt-missing')).toEqual({
      ok: false,
      message: 'Route assignment was not found.',
    });
    expect(pauseRoute(state, world, 'rt-paused')).toEqual({
      ok: false,
      message: 'This route is already paused.',
    });
    expect(resumeRoute(state, world, 'rt-missing')).toEqual({
      ok: false,
      message: 'Route assignment was not found.',
    });
    expect(resumeRoute(state, world, 'rt-active')).toEqual({
      ok: false,
      message: 'This route is already active.',
    });
  });

  it('cascades pause across dependent active routes, returns UTF-16 sorted ids, and sums freed minutes', () => {
    const world = makeWorld();
    const state = makeState(
      [makeAirframe()],
      [
        makeRoute({
          assignmentId: 'rt-bridge',
          originAirportId: 'GRU',
          destinationAirportId: 'REC',
          frequencyPerTurn: 10,
        }),
        makeRoute({
          assignmentId: 'rt-z',
          originAirportId: 'REC',
          destinationAirportId: 'SSA',
          frequencyPerTurn: 8,
        }),
        makeRoute({
          assignmentId: 'rt-B',
          originAirportId: 'SSA',
          destinationAirportId: 'FOR',
          frequencyPerTurn: 6,
        }),
        makeRoute({
          assignmentId: 'rt-keep',
          originAirportId: 'GRU',
          destinationAirportId: 'NAT',
          frequencyPerTurn: 4,
        }),
        makeRoute({
          assignmentId: 'rt-already-paused',
          originAirportId: 'REC',
          destinationAirportId: 'GIG',
          status: 'paused',
          frequencyPerTurn: 20,
        }),
      ],
    );

    const paused = pauseRoute(state, world, 'rt-bridge');
    expect(paused.ok).toBe(true);
    if (!paused.ok) {
      return;
    }

    expect(paused.pausedRouteIds).toEqual(['rt-B', 'rt-bridge', 'rt-z']);
    const expectedFreed =
      blockMinutesBetween(GRU, REC, 'round_trip', 10) +
      blockMinutesBetween(REC, SSA, 'round_trip', 8) +
      blockMinutesBetween(SSA, FOR, 'round_trip', 6);
    expect(paused.freedMinutes).toBe(expectedFreed);
    expect(
      paused.state.fleet.routeAssignments.find((r) => r.assignmentId === 'rt-keep')?.status,
    ).toBe('active');
    expect(paused.state.fleet.routeAssignments.find((r) => r.assignmentId === 'rt-z')?.status).toBe(
      'paused',
    );

    const disconnectedResume = resumeRoute(paused.state, world, 'rt-z');
    expect(disconnectedResume).toEqual({
      ok: false,
      message:
        'Cannot assign REC–SSA to this aircraft: neither airport connects to its home base (GRU) or active route network.',
    });

    const resumedBridge = resumeRoute(paused.state, world, 'rt-bridge');
    expect(resumedBridge.ok).toBe(true);
    if (!resumedBridge.ok) {
      return;
    }
    expect(resumedBridge.route.status).toBe('active');
    expect(resumedBridge.utilization.usedMinutes).toBe(
      blockMinutesBetween(GRU, NAT, 'round_trip', 4) +
        blockMinutesBetween(GRU, REC, 'round_trip', 10),
    );
  });

  it('skips missing airframe, model, or airport when computing freed minutes and checks resume validation', () => {
    const world = makeWorld();
    const corruptState = makeState(
      [makeAirframe({ airframeId: 'af-000001' })],
      [
        makeRoute({ assignmentId: 'rt-1', originAirportId: 'GRU', destinationAirportId: 'REC' }),
        makeRoute({
          assignmentId: 'rt-bad-apt',
          originAirportId: 'REC',
          destinationAirportId: 'ZZZ',
        }),
      ],
    );
    const paused = pauseRoute(corruptState, world, 'rt-1');
    expect(paused.ok).toBe(true);
    if (!paused.ok) {
      return;
    }
    expect(paused.freedMinutes).toBe(blockMinutesBetween(GRU, REC, 'round_trip', 10));

    const overBudget = makeState(
      [makeAirframe()],
      [
        makeRoute({
          assignmentId: 'rt-big',
          originAirportId: 'GRU',
          destinationAirportId: 'REC',
          frequencyPerTurn: 90,
        }),
        makeRoute({
          assignmentId: 'rt-paused',
          originAirportId: 'GRU',
          destinationAirportId: 'GIG',
          status: 'paused',
          frequencyPerTurn: 90,
        }),
      ],
    );
    const failResume = resumeRoute(overBudget, world, 'rt-paused');
    expect(failResume.ok).toBe(false);
    if (failResume.ok) {
      return;
    }
    expect(failResume.message).toContain('Insufficient aircraft hours:');
  });

  it('enforces airframe and home-base checks before validating resumed route', () => {
    const world = makeWorld();
    const pausedRoute = makeRoute({ assignmentId: 'rt-paused', status: 'paused' });

    expect(resumeRoute(makeState([], [pausedRoute]), world, 'rt-paused')).toEqual({
      ok: false,
      message: 'Airframe af-000001 is not available for route assignment.',
    });
    expect(
      resumeRoute(
        makeState([makeAirframe({ status: 'stored' })], [pausedRoute]),
        world,
        'rt-paused',
      ),
    ).toEqual({
      ok: false,
      message: 'Airframe af-000001 is not currently in active service.',
    });
    expect(
      resumeRoute(
        makeState([makeAirframe({ ownerId: 'al-2' })], [pausedRoute]),
        world,
        'rt-paused',
      ),
    ).toEqual({
      ok: false,
      message: 'Airframe af-000001 is not operated by the selected airline.',
    });
    expect(
      resumeRoute(
        makeState([makeAirframe({ homeBaseAirportId: null })], [pausedRoute]),
        world,
        'rt-paused',
      ),
    ).toEqual({
      ok: false,
      message: 'Assign a home base airport to this aircraft before opening a route.',
    });
  });
});

describe('deleteRoute', () => {
  it('fails calmly when routeId does not exist', () => {
    expect(deleteRoute(makeState(), makeWorld(), 'rt-missing')).toEqual({
      ok: false,
      message: 'Route assignment was not found.',
    });
  });

  it('atomically prunes orphaned routes, auto-pauses paused-bridged active routes, and computes freed minutes', () => {
    const world = makeWorld();
    const state = makeState(
      [makeAirframe()],
      [
        makeRoute({
          assignmentId: 'rt-bridge',
          originAirportId: 'GRU',
          destinationAirportId: 'REC',
          frequencyPerTurn: 10,
        }),
        makeRoute({
          assignmentId: 'rt-orphan-active',
          originAirportId: 'REC',
          destinationAirportId: 'SSA',
          frequencyPerTurn: 5,
        }),
        makeRoute({
          assignmentId: 'rt-orphan-paused',
          originAirportId: 'SSA',
          destinationAirportId: 'FOR',
          status: 'paused',
          frequencyPerTurn: 30,
        }),
        makeRoute({
          assignmentId: 'rt-paused-alt',
          originAirportId: 'GRU',
          destinationAirportId: 'GIG',
          status: 'paused',
          frequencyPerTurn: 5,
        }),
        makeRoute({
          assignmentId: 'rt-active-via-alt',
          originAirportId: 'GIG',
          destinationAirportId: 'NAT',
          status: 'active',
          frequencyPerTurn: 4,
        }),
        makeRoute({
          assignmentId: 'rt-keep-other-af',
          airframeId: 'af-other',
          originAirportId: 'GRU',
          destinationAirportId: 'GIG',
          frequencyPerTurn: 3,
        }),
      ],
    );

    const deleted = deleteRoute(state, world, 'rt-bridge');
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) {
      return;
    }

    expect(deleted.removedRouteIds).toEqual(['rt-bridge', 'rt-orphan-active', 'rt-orphan-paused']);
    expect(deleted.autoPausedRouteIds).toEqual(['rt-active-via-alt']);
    expect(deleted.freedMinutes).toBe(
      blockMinutesBetween(GRU, REC, 'round_trip', 10) +
        blockMinutesBetween(REC, SSA, 'round_trip', 5) +
        blockMinutesBetween(GIG, NAT, 'round_trip', 4),
    );
    expect(deleted.state.fleet.routeAssignments.map((r) => r.assignmentId)).toEqual([
      'rt-paused-alt',
      'rt-active-via-alt',
      'rt-keep-other-af',
    ]);
    expect(
      deleted.state.fleet.routeAssignments.find((r) => r.assignmentId === 'rt-active-via-alt')
        ?.status,
    ).toBe('paused');
  });

  it('skips freed minutes when deleting a paused leaf route and ignores foreign/missing airframe', () => {
    const world = makeWorld();
    const state = makeState(
      [makeAirframe()],
      [
        makeRoute({
          assignmentId: 'rt-paused',
          originAirportId: 'GRU',
          destinationAirportId: 'REC',
          status: 'paused',
        }),
      ],
    );
    const deleted = deleteRoute(state, world, 'rt-paused');
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) {
      return;
    }
    expect(deleted.removedRouteIds).toEqual(['rt-paused']);
    expect(deleted.autoPausedRouteIds).toEqual([]);
    expect(deleted.freedMinutes).toBe(0);

    const missingAfState = makeState(
      [],
      [makeRoute({ assignmentId: 'rt-orphan-af', airframeId: 'af-ghost' })],
    );
    const deletedGhost = deleteRoute(missingAfState, world, 'rt-orphan-af');
    expect(deletedGhost.ok).toBe(true);
    if (!deletedGhost.ok) {
      return;
    }
    expect(deletedGhost.freedMinutes).toBe(0);
  });

  it('sorts mixed-case removed and auto-paused ids in UTF-16 order and handles null home base', () => {
    const world = makeWorld();
    const mixedState = makeState(
      [makeAirframe()],
      [
        makeRoute({
          assignmentId: 'rt-bridge',
          originAirportId: 'GRU',
          destinationAirportId: 'REC',
          frequencyPerTurn: 2,
        }),
        makeRoute({
          assignmentId: 'rt-z',
          originAirportId: 'REC',
          destinationAirportId: 'SSA',
          frequencyPerTurn: 3,
        }),
        makeRoute({
          assignmentId: 'rt-B',
          originAirportId: 'SSA',
          destinationAirportId: 'FOR',
          frequencyPerTurn: 4,
        }),
        makeRoute({
          assignmentId: 'rt-p',
          originAirportId: 'GRU',
          destinationAirportId: 'GIG',
          status: 'paused',
          frequencyPerTurn: 5,
        }),
        makeRoute({
          assignmentId: 'rt-a',
          originAirportId: 'GIG',
          destinationAirportId: 'NAT',
          status: 'active',
          frequencyPerTurn: 6,
        }),
        makeRoute({
          assignmentId: 'rt-C',
          originAirportId: 'NAT',
          destinationAirportId: 'JFK',
          status: 'active',
          frequencyPerTurn: 1,
        }),
      ],
    );
    const deletedMixed = deleteRoute(mixedState, world, 'rt-bridge');
    expect(deletedMixed.ok).toBe(true);
    if (!deletedMixed.ok) {
      return;
    }
    expect(deletedMixed.removedRouteIds).toEqual(['rt-B', 'rt-bridge', 'rt-z']);
    expect(deletedMixed.autoPausedRouteIds).toEqual(['rt-C', 'rt-a']);

    const nullBaseState = makeState(
      [makeAirframe({ homeBaseAirportId: null })],
      [
        makeRoute({
          assignmentId: 'rt-1',
          originAirportId: 'GRU',
          destinationAirportId: 'REC',
          frequencyPerTurn: 2,
        }),
        makeRoute({
          assignmentId: 'rt-2',
          originAirportId: 'GIG',
          destinationAirportId: 'NAT',
          status: 'paused',
          frequencyPerTurn: 10,
        }),
        makeRoute({
          assignmentId: 'rt-3',
          originAirportId: 'REC',
          destinationAirportId: 'SSA',
          status: 'active',
          frequencyPerTurn: 3,
        }),
      ],
    );
    const deletedNull = deleteRoute(nullBaseState, world, 'rt-1');
    expect(deletedNull.ok).toBe(true);
    if (!deletedNull.ok) {
      return;
    }
    expect(deletedNull.removedRouteIds).toEqual(['rt-1', 'rt-2', 'rt-3']);
    expect(deletedNull.autoPausedRouteIds).toEqual([]);
    expect(deletedNull.freedMinutes).toBe(
      blockMinutesBetween(GRU, REC, 'round_trip', 2) +
        blockMinutesBetween(REC, SSA, 'round_trip', 3),
    );
  });
});

describe('rebaseAirframe', () => {
  it('can stage an unbased aircraft move with route creation without mutating the source state', () => {
    const world = makeWorld();
    const sourceState = makeState([makeAirframe({ homeBaseAirportId: null })]);
    const stagedRebase = rebaseAirframe(sourceState, world, 'af-000001', 'GRU');

    expect(stagedRebase.ok).toBe(true);
    if (!stagedRebase.ok) {
      return;
    }
    expect(sourceState.fleet.airframes[0]?.homeBaseAirportId).toBeNull();
    expect(stagedRebase.state.fleet.airframes[0]?.homeBaseAirportId).toBe('GRU');

    const stagedRoute = createRoute(stagedRebase.state, world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      serviceMode: 'passenger',
      frequencyPerTurn: 1,
      fares: { economy: 100 },
    });

    expect(stagedRoute.ok).toBe(true);
    expect(sourceState.fleet.airframes[0]?.homeBaseAirportId).toBeNull();
    expect(sourceState.fleet.routeAssignments).toEqual([]);
  });

  it('rejects missing, retired, and unknown-model airframes while allowing on_order, active, and stored', () => {
    const world = makeWorld();

    expect(rebaseAirframe(makeState([]), world, 'af-missing', 'GIG')).toEqual({
      ok: false,
      message: 'Airframe af-missing is not available for rebasing.',
    });
    expect(
      rebaseAirframe(makeState([makeAirframe({ status: 'retired' })]), world, 'af-000001', 'GIG'),
    ).toEqual({
      ok: false,
      message: 'Retired aircraft cannot be rebased.',
    });
    expect(
      rebaseAirframe(
        makeState([makeAirframe({ modelId: 'unknown-model' })]),
        world,
        'af-000001',
        'GIG',
      ),
    ).toEqual({
      ok: false,
      message: 'Aircraft model for af-000001 is unavailable.',
    });

    for (const status of ['on_order', 'active', 'stored'] as const) {
      const state = makeState([makeAirframe({ status })]);
      const res = rebaseAirframe(state, world, 'af-000001', 'GIG');
      expect(res.ok).toBe(true);
      if (!res.ok) {
        return;
      }
      expect(res.airframe.homeBaseAirportId).toBe('GIG');
      expect(res.removedRouteIds).toEqual([]);
    }
  });

  it('validates target airport availability, certification, and runway length', () => {
    const world = makeWorld();
    const state = makeState();

    expect(rebaseAirframe(state, world, 'af-000001', 'ZZZ')).toEqual({
      ok: false,
      message: 'Target home base airport is unavailable for service.',
    });
    expect(rebaseAirframe(state, world, 'af-000001', 'CLD')).toEqual({
      ok: false,
      message: 'Target home base airport is unavailable for service.',
    });
    expect(rebaseAirframe(state, world, 'af-000001', 'PEK')).toEqual({
      ok: false,
      message: 'Airbus A320neo lacks regulatory certification for CAAC airspace (PEK).',
    });
    expect(rebaseAirframe(state, world, 'af-000001', 'UNK')).toEqual({
      ok: false,
      message: 'UNK has no verified runway length on record for Airbus A320neo.',
    });
    expect(rebaseAirframe(state, world, 'af-000001', 'SHT')).toEqual({
      ok: false,
      message: 'SHT runway (5000 ft) is shorter than the 6800 ft required for Airbus A320neo.',
    });
  });

  it('handles in-place rebasing, rejected outside rebasing copy variants, and clearOrphaned', () => {
    const world = makeWorld();
    const activeState = makeState(
      [makeAirframe(), makeAirframe({ airframeId: 'af-other' })],
      [
        makeRoute({ assignmentId: 'rt-1', originAirportId: 'GRU', destinationAirportId: 'REC' }),
        makeRoute({
          assignmentId: 'rt-2',
          originAirportId: 'REC',
          destinationAirportId: 'SSA',
          status: 'paused',
        }),
        makeRoute({ assignmentId: 'rt-other', airframeId: 'af-other' }),
      ],
    );

    const inPlace = rebaseAirframe(activeState, world, 'af-000001', 'REC');
    expect(inPlace.ok).toBe(true);
    if (!inPlace.ok) {
      return;
    }
    expect(inPlace.airframe.homeBaseAirportId).toBe('REC');
    expect(inPlace.removedRouteIds).toEqual([]);
    expect(inPlace.state.fleet.routeAssignments).toBe(activeState.fleet.routeAssignments);

    expect(rebaseAirframe(activeState, world, 'af-000001', 'SSA')).toEqual({
      ok: false,
      message: 'Cannot move home base to SSA while active routes are connected to GRU.',
    });

    const cleared = rebaseAirframe(activeState, world, 'af-000001', 'GIG', {
      clearOrphaned: true,
    });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) {
      return;
    }
    expect(cleared.airframe.homeBaseAirportId).toBe('GIG');
    expect(cleared.removedRouteIds).toEqual(['rt-1', 'rt-2']);
    expect(cleared.state.fleet.routeAssignments.map((r) => r.assignmentId)).toEqual(['rt-other']);

    const pausedOnlyState = makeState(
      [makeAirframe()],
      [
        makeRoute({
          assignmentId: 'rt-p',
          originAirportId: 'GRU',
          destinationAirportId: 'REC',
          status: 'paused',
        }),
      ],
    );
    expect(rebaseAirframe(pausedOnlyState, world, 'af-000001', 'GIG')).toEqual({
      ok: false,
      message: 'Cannot move home base to GIG while routes are connected to GRU.',
    });

    const nullBaseState = makeState([makeAirframe({ homeBaseAirportId: null })], [makeRoute()]);
    expect(rebaseAirframe(nullBaseState, world, 'af-000001', 'GIG')).toEqual({
      ok: false,
      message: 'Cannot move home base to GIG while routes are assigned to this aircraft.',
    });

    const exactRunwayWorld = makeWorld({
      airportsMeta: {
        GRU: makeMeta('GRU', 'BR'),
        EXA: makeMeta('EXA', 'BR', A320NEO.minRunwayFt),
      },
      airports: [GRU, makeAirport('EXA', -23, -46)],
    });
    const exactRunway = rebaseAirframe(makeState(), exactRunwayWorld, 'af-000001', 'EXA');
    expect(exactRunway.ok).toBe(true);

    const nullBaseCleared = rebaseAirframe(
      makeState(
        [makeAirframe({ homeBaseAirportId: null })],
        [makeRoute({ assignmentId: 'rt-z' }), makeRoute({ assignmentId: 'rt-B' })],
      ),
      world,
      'af-000001',
      'GIG',
      { clearOrphaned: true },
    );
    expect(nullBaseCleared.ok).toBe(true);
    if (!nullBaseCleared.ok) {
      return;
    }
    expect(nullBaseCleared.airframe.homeBaseAirportId).toBe('GIG');
    expect(nullBaseCleared.removedRouteIds).toEqual(['rt-B', 'rt-z']);
    expect(nullBaseCleared.state.fleet.routeAssignments).toEqual([]);
  });
});

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.getOwnPropertyNames(value)) {
    const record = value as Record<string, unknown>;
    deepFreeze(record[key]);
  }
  return value;
}

describe('input state immutability under Object.freeze', () => {
  it('executes create, update, pause, resume, delete, and rebase without mutating frozen state', () => {
    const world = makeWorld();
    const initial = deepFreeze(makeState());

    const created = createRoute(initial, world, {
      airframeId: 'af-000001',
      airlineId: 'al-1',
      originAirportId: 'GRU',
      destinationAirportId: 'REC',
      directionMode: 'round_trip',
      serviceMode: 'passenger',
      frequencyPerTurn: 6,
      fares: { economy: 250 },
      serviceByCabin: { economy: { light_snack: 'free' } },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    const frozenCreated = deepFreeze(created.state);
    const updated = updateRoute(frozenCreated, world, created.route.assignmentId, {
      frequencyPerTurn: 8,
      fares: { economy: 275 },
      serviceByCabin: {},
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) {
      return;
    }

    const frozenUpdated = deepFreeze(updated.state);
    const paused = pauseRoute(frozenUpdated, world, updated.route.assignmentId);
    expect(paused.ok).toBe(true);
    if (!paused.ok) {
      return;
    }

    const frozenPaused = deepFreeze(paused.state);
    const resumed = resumeRoute(frozenPaused, world, updated.route.assignmentId);
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) {
      return;
    }

    const frozenResumed = deepFreeze(resumed.state);
    const rebased = rebaseAirframe(frozenResumed, world, 'af-000001', 'REC');
    expect(rebased.ok).toBe(true);
    if (!rebased.ok) {
      return;
    }

    const frozenRebased = deepFreeze(rebased.state);
    const deleted = deleteRoute(frozenRebased, world, updated.route.assignmentId);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) {
      return;
    }
    expect(deleted.state.fleet.routeAssignments).toEqual([]);
  });
});

describe('formatRouteRemovalPreviewMessage', () => {
  it('returns null when neither orphans nor auto-paused routes exist', () => {
    expect(
      formatRouteRemovalPreviewMessage('GRU', 'REC', 'GRU', {
        targetRouteId: 'rt-1',
        orphanedRouteIds: [],
        autoPausedRouteIds: [],
      }),
    ).toBeNull();
  });

  it('formats orphans-only messages with singular/plural and nullable homeBaseId', () => {
    expect(
      formatRouteRemovalPreviewMessage('GRU', 'REC', 'GRU', {
        targetRouteId: 'rt-1',
        orphanedRouteIds: ['rt-2'],
        autoPausedRouteIds: [],
      }),
    ).toBe('Removing GRU–REC will also unassign 1 disconnected route unreachable from GRU.');

    expect(
      formatRouteRemovalPreviewMessage('GRU', 'REC', 'GRU', {
        targetRouteId: 'rt-1',
        orphanedRouteIds: ['rt-2', 'rt-3'],
        autoPausedRouteIds: [],
      }),
    ).toBe('Removing GRU–REC will also unassign 2 disconnected routes unreachable from GRU.');

    expect(
      formatRouteRemovalPreviewMessage('GRU', 'REC', null, {
        targetRouteId: 'rt-1',
        orphanedRouteIds: ['rt-2'],
        autoPausedRouteIds: [],
      }),
    ).toBe('Removing GRU–REC will also unassign 1 disconnected route.');

    expect(
      formatRouteRemovalPreviewMessage('GRU', 'REC', null, {
        targetRouteId: 'rt-1',
        orphanedRouteIds: ['rt-2', 'rt-3'],
        autoPausedRouteIds: [],
      }),
    ).toBe('Removing GRU–REC will also unassign 2 disconnected routes.');
  });

  it('formats auto-paused-only messages with singular and plural grammar', () => {
    expect(
      formatRouteRemovalPreviewMessage('GRU', 'REC', 'GRU', {
        targetRouteId: 'rt-1',
        orphanedRouteIds: [],
        autoPausedRouteIds: ['rt-2'],
      }),
    ).toBe('Removing GRU–REC will pause 1 active route no longer connected via active flights.');

    expect(
      formatRouteRemovalPreviewMessage('GRU', 'REC', 'GRU', {
        targetRouteId: 'rt-1',
        orphanedRouteIds: [],
        autoPausedRouteIds: ['rt-2', 'rt-3'],
      }),
    ).toBe('Removing GRU–REC will pause 2 active routes no longer connected via active flights.');
  });

  it('formats combined orphans and auto-paused messages with singular and plural grammar', () => {
    expect(
      formatRouteRemovalPreviewMessage('GRU', 'REC', 'GRU', {
        targetRouteId: 'rt-1',
        orphanedRouteIds: ['rt-2'],
        autoPausedRouteIds: ['rt-3'],
      }),
    ).toBe('Removing GRU–REC will also unassign 1 disconnected route and pause 1 active route.');

    expect(
      formatRouteRemovalPreviewMessage('GRU', 'REC', 'GRU', {
        targetRouteId: 'rt-1',
        orphanedRouteIds: ['rt-2', 'rt-3'],
        autoPausedRouteIds: ['rt-4', 'rt-5'],
      }),
    ).toBe('Removing GRU–REC will also unassign 2 disconnected routes and pause 2 active routes.');
  });
});
