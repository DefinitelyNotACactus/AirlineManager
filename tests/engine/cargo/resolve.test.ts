import { describe, expect, it } from 'vitest';
import {
  CARGO_DEMAND_SCALE,
  CARGO_DISTANCE_DECAY_KM,
  CARGO_DISTANCE_REF_KM,
  CARGO_MAX_DISTANCE_FACTOR,
  CARGO_MIN_DISTANCE_FACTOR,
  CARGO_MIN_DISTANCE_KM,
  computeDistanceKm,
  resolveCargoTurn,
} from '@/engine';
import type {
  AirportNode,
  CargoEdge,
  CargoServiceMode,
  GroundBridge,
  RegionAffinity,
  RegionNode,
  ResolvedWorld,
} from '@/engine';

const REG_NYC: RegionNode = {
  id: 'reg_nyc',
  lat: 40.7128,
  lon: -74.006,
  population: 20_000_000,
  gdpPerCapita: 85_000,
  tourismAppeal: 0.9,
  businessIndex: 0.95,
  seasonalityFactor: 1,
};

const REG_LON: RegionNode = {
  id: 'reg_lon',
  lat: 51.5072,
  lon: -0.1276,
  population: 14_000_000,
  gdpPerCapita: 72_000,
  tourismAppeal: 0.88,
  businessIndex: 0.92,
  seasonalityFactor: 1,
};

const REG_TYO: RegionNode = {
  id: 'reg_tyo',
  lat: 35.6762,
  lon: 139.6503,
  population: 37_000_000,
  gdpPerCapita: 55_000,
  tourismAppeal: 0.85,
  businessIndex: 0.9,
  seasonalityFactor: 1,
};

const REG_NJ: RegionNode = {
  id: 'reg_nj',
  lat: 40.7357,
  lon: -74.1724,
  population: 5_000_000,
  gdpPerCapita: 70_000,
  tourismAppeal: 0.4,
  businessIndex: 0.7,
  seasonalityFactor: 1,
};

const JFK: AirportNode = {
  id: 'JFK',
  lat: 40.6413,
  lon: -73.7781,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const LHR: AirportNode = {
  id: 'LHR',
  lat: 51.47,
  lon: -0.4543,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const NRT: AirportNode = {
  id: 'NRT',
  lat: 35.7647,
  lon: 140.3864,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const HUB: AirportNode = {
  id: 'HUB',
  lat: 64.13,
  lon: -21.94,
  active: true,
  minConnectionMinutes: 45,
  transferFrictionMinutes: 10,
};

const CLOSED: AirportNode = {
  id: 'OLD',
  lat: 41.0,
  lon: -74.0,
  active: false,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const BRIDGES: readonly GroundBridge[] = [
  { regionId: 'reg_nyc', airportId: 'JFK', travelMinutes: 45, transitCost: 20 },
  { regionId: 'reg_nj', airportId: 'JFK', travelMinutes: 60, transitCost: 25 },
  { regionId: 'reg_lon', airportId: 'LHR', travelMinutes: 40, transitCost: 22 },
  { regionId: 'reg_tyo', airportId: 'NRT', travelMinutes: 55, transitCost: 28 },
];

function makeWorld(
  overrides: {
    regions?: readonly RegionNode[];
    airports?: readonly AirportNode[];
    bridges?: readonly GroundBridge[];
    affinities?: readonly RegionAffinity[];
  } = {},
): ResolvedWorld {
  return {
    asOf: '2026-01-01',
    datasetVersion: 'test',
    scenarioId: 'test',
    startYear: 2026,
    startMonthIndex: 0,
    playerAirlineId: 'air_1',
    demandInput: {
      regions: overrides.regions ?? [REG_NYC, REG_NJ, REG_LON, REG_TYO],
      airports: overrides.airports ?? [JFK, LHR, NRT, HUB, CLOSED],
      groundBridges: overrides.bridges ?? BRIDGES,
      ...(overrides.affinities !== undefined ? { affinities: overrides.affinities } : {}),
      flightEdges: [],
    },
    airportsMeta: {},
    regionsMeta: {},
    bridgesMeta: {},
    airlinesMeta: {},
    manufacturersById: {},
    aircraftModelsById: {},
    previewBaseline: { cash: 0, profitLoss: 0, debt: 0, cargoTons: 0 },
    warnings: [],
  };
}

function makeEdge(overrides: Partial<CargoEdge> = {}): CargoEdge {
  return {
    id: 'ce-1',
    airlineId: 'air_1',
    originAirportId: 'JFK',
    destinationAirportId: 'LHR',
    serviceMode: 'cargo',
    cargoCapacityTons: 1000,
    frequencyPerTurn: 10,
    flightMinutes: 420,
    reliability: 0.9,
    ...overrides,
  };
}

function expectedPotential(
  origin: RegionNode,
  dest: RegionNode,
  affinityMul: number,
): { distanceKm: number; potentialTons: number } {
  const distanceKm = computeDistanceKm(origin, dest);
  const economicMass =
    Math.sqrt((origin.population * origin.gdpPerCapita) / 1e9) *
    Math.sqrt((dest.population * dest.gdpPerCapita) / 1e9);
  const businessFactor = 0.4 + 0.6 * ((origin.businessIndex + dest.businessIndex) / 2);
  const rawDistanceFactor =
    Math.pow(Math.max(distanceKm, CARGO_MIN_DISTANCE_KM) / CARGO_DISTANCE_REF_KM, 0.25) *
    Math.exp(-distanceKm / CARGO_DISTANCE_DECAY_KM);
  const distanceFactor = Math.max(
    CARGO_MIN_DISTANCE_FACTOR,
    Math.min(CARGO_MAX_DISTANCE_FACTOR, rawDistanceFactor),
  );
  return {
    distanceKm,
    potentialTons:
      CARGO_DEMAND_SCALE * economicMass * businessFactor * distanceFactor * affinityMul,
  };
}

describe('resolveCargoTurn validation', () => {
  it('rejects invalid cargo edges with calm messages', () => {
    const world = makeWorld();
    const invalidMode = 'passenger' as unknown as CargoServiceMode;
    const cases: readonly { name: string; edges: readonly CargoEdge[] }[] = [
      { name: 'blank id', edges: [makeEdge({ id: '   ' })] },
      { name: 'forbidden id', edges: [makeEdge({ id: '__proto__' })] },
      { name: 'duplicate id', edges: [makeEdge({ id: 'dup' }), makeEdge({ id: 'dup' })] },
      { name: 'invalid airlineId', edges: [makeEdge({ airlineId: '' })] },
      { name: 'unknown origin', edges: [makeEdge({ originAirportId: 'ZZZ' })] },
      { name: 'unknown destination', edges: [makeEdge({ destinationAirportId: 'ZZZ' })] },
      {
        name: 'self loop',
        edges: [makeEdge({ originAirportId: 'JFK', destinationAirportId: 'JFK' })],
      },
      { name: 'invalid serviceMode', edges: [makeEdge({ serviceMode: invalidMode })] },
      { name: 'zero capacity', edges: [makeEdge({ cargoCapacityTons: 0 })] },
      { name: 'non-finite capacity', edges: [makeEdge({ cargoCapacityTons: Number.NaN })] },
      { name: 'zero frequency', edges: [makeEdge({ frequencyPerTurn: 0 })] },
      { name: 'negative duration', edges: [makeEdge({ flightMinutes: -10 })] },
      { name: 'reliability below 0', edges: [makeEdge({ reliability: -0.01 })] },
      { name: 'reliability above 1', edges: [makeEdge({ reliability: 1.01 })] },
      { name: 'non-finite reliability', edges: [makeEdge({ reliability: Number.NaN })] },
    ];

    for (const testCase of cases) {
      const result = resolveCargoTurn(world, testCase.edges);
      expect(result.ok, testCase.name).toBe(false);
      if (!result.ok) {
        expect(result.message.length, testCase.name).toBeGreaterThan(10);
        expect(result.message, testCase.name).not.toMatch(/__proto__|stack|error:/i);
      }
    }
  });
});

describe('resolveCargoTurn behavior', () => {
  it('returns an empty snapshot when given zero cargo edges', () => {
    const result = resolveCargoTurn(makeWorld(), []);
    expect(result).toEqual({
      ok: true,
      snapshot: {
        flightCargos: [],
        odCargoMarkets: [],
        diagnostics: {
          totalPotentialTons: 0,
          totalCarriedTons: 0,
          totalSpilledTons: 0,
          evaluatedOdPairs: 0,
          activeCargoEdges: 0,
        },
      },
    });
  });

  it('ignores inactive airports and keeps unbridged pure-airside hub edges at zero demand', () => {
    const world = makeWorld({
      bridges: [
        { regionId: 'reg_nyc', airportId: 'JFK', travelMinutes: 45, transitCost: 20 },
        { regionId: 'reg_nyc', airportId: 'OLD', travelMinutes: 30, transitCost: 10 },
        { regionId: 'unknown_reg', airportId: 'HUB', travelMinutes: 15, transitCost: 5 },
      ],
    });
    const result = resolveCargoTurn(world, [
      makeEdge({ id: 'inactive-leg', originAirportId: 'OLD', destinationAirportId: 'LHR' }),
      makeEdge({ id: 'hub-leg', originAirportId: 'HUB', destinationAirportId: 'JFK' }),
    ]);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.snapshot.flightCargos).toHaveLength(1);
    expect(result.snapshot.flightCargos[0]).toMatchObject({
      cargoEdgeId: 'hub-leg',
      demandTons: 0,
      carriedTons: 0,
      spilledTons: 0,
      loadFactor: 0,
    });
    expect(result.snapshot.odCargoMarkets).toHaveLength(0);
    expect(result.snapshot.diagnostics).toEqual({
      totalPotentialTons: 0,
      totalCarriedTons: 0,
      totalSpilledTons: 0,
      evaluatedOdPairs: 0,
      activeCargoEdges: 1,
    });
  });

  it('deduplicates ground bridges and looks up affinities symmetrically', () => {
    const world = makeWorld({
      regions: [REG_NYC, REG_LON],
      airports: [JFK, LHR],
      bridges: [
        { regionId: 'reg_nyc', airportId: 'JFK', travelMinutes: 45, transitCost: 20 },
        { regionId: 'reg_nyc', airportId: 'JFK', travelMinutes: 30, transitCost: 10 },
        { regionId: 'reg_lon', airportId: 'LHR', travelMinutes: 40, transitCost: 22 },
        { regionId: 'reg_lon', airportId: 'LHR', travelMinutes: 25, transitCost: 12 },
      ],
      affinities: [{ regionAId: 'reg_nyc', regionBId: 'reg_lon', affinityMultiplier: 1.8 }],
    });

    const result = resolveCargoTurn(world, [
      makeEdge({ id: 'outbound', originAirportId: 'JFK', destinationAirportId: 'LHR' }),
      makeEdge({ id: 'inbound', originAirportId: 'LHR', destinationAirportId: 'JFK' }),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const expectedOut = expectedPotential(REG_NYC, REG_LON, 1.8);
    const expectedIn = expectedPotential(REG_LON, REG_NYC, 1.8);

    expect(
      result.snapshot.odCargoMarkets.map((m) => [m.originRegionId, m.destinationRegionId]),
    ).toEqual([
      ['reg_lon', 'reg_nyc'],
      ['reg_nyc', 'reg_lon'],
    ]);
    expect(result.snapshot.odCargoMarkets[0]?.potentialTons).toBeCloseTo(
      expectedIn.potentialTons,
      10,
    );
    expect(result.snapshot.odCargoMarkets[1]?.potentialTons).toBeCloseTo(
      expectedOut.potentialTons,
      10,
    );
  });

  it('skips same-region pairs when a single region bridges both endpoints', () => {
    const world = makeWorld({
      regions: [REG_NYC, REG_LON],
      airports: [JFK, LHR],
      bridges: [
        { regionId: 'reg_nyc', airportId: 'JFK', travelMinutes: 20, transitCost: 10 },
        { regionId: 'reg_nyc', airportId: 'LHR', travelMinutes: 30, transitCost: 15 },
      ],
    });
    const result = resolveCargoTurn(world, [
      makeEdge({ id: 'intra', originAirportId: 'JFK', destinationAirportId: 'LHR' }),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.snapshot.odCargoMarkets).toHaveLength(0);
    expect(result.snapshot.flightCargos[0]?.demandTons).toBe(0);
  });

  it('conserves mass exactly under both unconstrained and heavily congested multi-edge competition', () => {
    const world = makeWorld({
      affinities: [
        { regionAId: 'reg_lon', regionBId: 'reg_nyc', affinityMultiplier: 1.4 },
        { regionAId: 'reg_lon', regionBId: 'reg_nj', affinityMultiplier: 0.9 },
      ],
    });

    const unconstrained = resolveCargoTurn(world, [
      makeEdge({
        id: 'e-fast-high-rel',
        cargoCapacityTons: 10_000,
        flightMinutes: 400,
        reliability: 0.98,
      }),
      makeEdge({
        id: 'e-slow-low-rel',
        serviceMode: 'both',
        cargoCapacityTons: 5_000,
        flightMinutes: 500,
        reliability: 0.6,
      }),
    ]);
    expect(unconstrained.ok).toBe(true);
    if (!unconstrained.ok) {
      return;
    }

    const totalOdCarriedU = unconstrained.snapshot.odCargoMarkets.reduce(
      (sum, m) => sum + m.carriedTons,
      0,
    );
    const totalEdgeCarriedU = unconstrained.snapshot.flightCargos.reduce(
      (sum, f) => sum + f.carriedTons,
      0,
    );
    expect(unconstrained.snapshot.diagnostics.totalSpilledTons).toBeCloseTo(0, 9);
    expect(totalOdCarriedU).toBeCloseTo(totalEdgeCarriedU, 9);
    expect(unconstrained.snapshot.flightCargos[0]?.demandTons ?? 0).toBeGreaterThan(
      unconstrained.snapshot.flightCargos[1]?.demandTons ?? 0,
    );

    const congested = resolveCargoTurn(world, [
      makeEdge({
        id: 'e-tiny',
        cargoCapacityTons: 10,
        flightMinutes: 20,
        reliability: 0.95,
      }),
      makeEdge({
        id: 'e-medium',
        serviceMode: 'both',
        cargoCapacityTons: 40,
        flightMinutes: 420,
        reliability: 0.8,
      }),
      makeEdge({
        id: 'e-jfk-nrt',
        originAirportId: 'JFK',
        destinationAirportId: 'NRT',
        cargoCapacityTons: 15,
        flightMinutes: 840,
        reliability: 0.85,
      }),
    ]);
    expect(congested.ok).toBe(true);
    if (!congested.ok) {
      return;
    }

    for (const market of congested.snapshot.odCargoMarkets) {
      expect(market.carriedTons + market.spilledTons).toBeCloseTo(market.potentialTons, 9);
      expect(market.carriedTons).toBeGreaterThanOrEqual(0);
      expect(market.spilledTons).toBeGreaterThanOrEqual(0);
    }

    const sumOdPotential = congested.snapshot.odCargoMarkets.reduce(
      (sum, m) => sum + m.potentialTons,
      0,
    );
    const sumOdCarried = congested.snapshot.odCargoMarkets.reduce(
      (sum, m) => sum + m.carriedTons,
      0,
    );
    const sumOdSpilled = congested.snapshot.odCargoMarkets.reduce(
      (sum, m) => sum + m.spilledTons,
      0,
    );
    const sumEdgeCarried = congested.snapshot.flightCargos.reduce(
      (sum, f) => sum + f.carriedTons,
      0,
    );
    const sumEdgeSpilled = congested.snapshot.flightCargos.reduce(
      (sum, f) => sum + f.spilledTons,
      0,
    );

    expect(sumOdCarried).toBeCloseTo(sumEdgeCarried, 9);
    expect(sumOdSpilled).toBeCloseTo(sumEdgeSpilled, 9);
    expect(sumOdCarried + sumOdSpilled).toBeCloseTo(sumOdPotential, 9);
    expect(congested.snapshot.diagnostics.totalPotentialTons).toBeCloseTo(sumOdPotential, 9);
    expect(congested.snapshot.diagnostics.totalCarriedTons).toBeCloseTo(sumOdCarried, 9);
    expect(congested.snapshot.diagnostics.totalSpilledTons).toBeCloseTo(sumOdSpilled, 9);
    expect(congested.snapshot.diagnostics.evaluatedOdPairs).toBe(
      congested.snapshot.odCargoMarkets.length,
    );
    expect(congested.snapshot.diagnostics.activeCargoEdges).toBe(3);

    for (const edge of congested.snapshot.flightCargos) {
      expect(edge.carriedTons).toBeLessThanOrEqual(edge.capacityTons + 1e-9);
      expect(edge.loadFactor).toBeCloseTo(edge.carriedTons / edge.capacityTons, 10);
      expect(edge.carriedTons + edge.spilledTons).toBeCloseTo(edge.demandTons, 9);
    }
  });

  it('produces identical snapshots regardless of input permutations', () => {
    const affinities: readonly RegionAffinity[] = [
      { regionAId: 'reg_nyc', regionBId: 'reg_lon', affinityMultiplier: 1.5 },
      { regionAId: 'reg_tyo', regionBId: 'reg_nyc', affinityMultiplier: 1.2 },
    ];
    const edges: readonly CargoEdge[] = [
      makeEdge({
        id: 'c-1',
        originAirportId: 'JFK',
        destinationAirportId: 'LHR',
        cargoCapacityTons: 60,
      }),
      makeEdge({
        id: 'c-2',
        originAirportId: 'JFK',
        destinationAirportId: 'LHR',
        cargoCapacityTons: 90,
        serviceMode: 'both',
      }),
      makeEdge({
        id: 'c-3',
        originAirportId: 'LHR',
        destinationAirportId: 'JFK',
        cargoCapacityTons: 50,
      }),
      makeEdge({
        id: 'c-4',
        originAirportId: 'JFK',
        destinationAirportId: 'NRT',
        cargoCapacityTons: 40,
      }),
    ];

    const worldA = makeWorld({
      regions: [REG_NYC, REG_NJ, REG_LON, REG_TYO],
      airports: [JFK, LHR, NRT, HUB, CLOSED],
      bridges: BRIDGES,
      affinities,
    });
    const worldB = makeWorld({
      regions: [...[REG_NYC, REG_NJ, REG_LON, REG_TYO]].reverse(),
      airports: [...[JFK, LHR, NRT, HUB, CLOSED]].reverse(),
      bridges: [...BRIDGES].reverse(),
      affinities: [...affinities].reverse(),
    });

    const resultA = resolveCargoTurn(worldA, edges);
    const resultB = resolveCargoTurn(worldB, [...edges].reverse());

    expect(resultA.ok).toBe(true);
    expect(resultB.ok).toBe(true);
    expect(resultB).toEqual(resultA);
  });

  it('handles duplicate regions, airports, and affinities deterministically without throwing', () => {
    const world = makeWorld({
      regions: [REG_NYC, REG_NYC, REG_LON, { ...REG_LON, id: '__proto__' }],
      airports: [JFK, JFK, LHR, { ...LHR, id: '__proto__' }],
      bridges: [
        { regionId: 'reg_nyc', airportId: 'JFK', travelMinutes: 30, transitCost: 10 },
        { regionId: 'reg_lon', airportId: 'LHR', travelMinutes: 30, transitCost: 10 },
      ],
      affinities: [
        { regionAId: 'reg_nyc', regionBId: 'reg_lon', affinityMultiplier: 1.3 },
        { regionAId: 'reg_lon', regionBId: 'reg_nyc', affinityMultiplier: 9.9 },
      ],
    });
    const result = resolveCargoTurn(world, [makeEdge({ id: 'e-1' })]);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.snapshot.odCargoMarkets).toHaveLength(1);
    expect(result.snapshot.odCargoMarkets[0]?.potentialTons).toBeCloseTo(
      expectedPotential(REG_NYC, REG_LON, 1.3).potentialTons,
      10,
    );
  });

  it('conserves mass across mixed congested and uncongested multi-airport edges with a shared-airport hub', () => {
    const EWR: AirportNode = {
      id: 'EWR',
      lat: 40.6895,
      lon: -74.1745,
      active: true,
      minConnectionMinutes: 50,
      transferFrictionMinutes: 12,
    };
    const world = makeWorld({
      regions: [REG_NYC, REG_NJ, REG_LON],
      airports: [JFK, EWR, LHR],
      bridges: [
        { regionId: 'reg_nyc', airportId: 'JFK', travelMinutes: 45, transitCost: 20 },
        { regionId: 'reg_nj', airportId: 'JFK', travelMinutes: 60, transitCost: 25 },
        { regionId: 'reg_nyc', airportId: 'EWR', travelMinutes: 50, transitCost: 18 },
        { regionId: 'reg_nj', airportId: 'EWR', travelMinutes: 25, transitCost: 10 },
        { regionId: 'reg_lon', airportId: 'LHR', travelMinutes: 40, transitCost: 22 },
      ],
      affinities: [{ regionAId: 'reg_nyc', regionBId: 'reg_lon', affinityMultiplier: 1.0 }],
    });

    const result = resolveCargoTurn(world, [
      makeEdge({
        id: 'edge-congested-jfk',
        originAirportId: 'JFK',
        destinationAirportId: 'LHR',
        cargoCapacityTons: 10,
        flightMinutes: 30,
        reliability: 0.9,
      }),
      makeEdge({
        id: 'edge-uncongested-ewr',
        originAirportId: 'EWR',
        destinationAirportId: 'LHR',
        serviceMode: 'both',
        cargoCapacityTons: 2000,
        flightMinutes: 600,
        reliability: 0.85,
      }),
    ]);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const { flightCargos, odCargoMarkets, diagnostics } = result.snapshot;
    expect(flightCargos.map((edge) => edge.cargoEdgeId)).toEqual([
      'edge-congested-jfk',
      'edge-uncongested-ewr',
    ]);
    expect(odCargoMarkets.map((m) => [m.originRegionId, m.destinationRegionId])).toEqual([
      ['reg_nj', 'reg_lon'],
      ['reg_nyc', 'reg_lon'],
    ]);

    const congestedEdge = flightCargos[0];
    const uncongestedEdge = flightCargos[1];
    expect(congestedEdge?.loadFactor).toBeCloseTo(1, 10);
    expect(congestedEdge?.spilledTons ?? 0).toBeGreaterThan(0);
    expect(uncongestedEdge?.loadFactor ?? 1).toBeLessThan(1);
    expect(uncongestedEdge?.spilledTons).toBeCloseTo(0, 10);

    const sumOdPotential = odCargoMarkets.reduce((sum, m) => sum + m.potentialTons, 0);
    const sumOdCarried = odCargoMarkets.reduce((sum, m) => sum + m.carriedTons, 0);
    const sumOdSpilled = odCargoMarkets.reduce((sum, m) => sum + m.spilledTons, 0);
    const sumEdgeCarried = flightCargos.reduce((sum, f) => sum + f.carriedTons, 0);
    const sumEdgeSpilled = flightCargos.reduce((sum, f) => sum + f.spilledTons, 0);

    for (const market of odCargoMarkets) {
      expect(market.carriedTons + market.spilledTons).toBeCloseTo(market.potentialTons, 9);
      expect(market.spilledTons).toBeGreaterThan(0);
      expect(market.carriedTons).toBeGreaterThan(0);
    }

    expect(sumOdCarried).toBeCloseTo(sumEdgeCarried, 9);
    expect(sumOdSpilled).toBeCloseTo(sumEdgeSpilled, 9);
    expect(sumOdCarried + sumOdSpilled).toBeCloseTo(sumOdPotential, 9);
    expect(diagnostics.totalCarriedTons).toBeCloseTo(sumEdgeCarried, 9);
    expect(diagnostics.totalSpilledTons).toBeCloseTo(sumEdgeSpilled, 9);
  });

  it('handles zero-potential OD pairs without NaN or spurious spill', () => {
    const world = makeWorld({
      regions: [{ ...REG_NYC, population: 0 }, REG_LON],
      airports: [JFK, LHR],
      bridges: [
        { regionId: 'reg_nyc', airportId: 'JFK', travelMinutes: 30, transitCost: 10 },
        { regionId: 'reg_lon', airportId: 'LHR', travelMinutes: 30, transitCost: 10 },
      ],
    });

    const result = resolveCargoTurn(world, [makeEdge({ id: 'zero-demand-edge' })]);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.snapshot.odCargoMarkets).toHaveLength(1);
    expect(result.snapshot.odCargoMarkets[0]).toMatchObject({
      potentialTons: 0,
      carriedTons: 0,
      spilledTons: 0,
    });
    expect(result.snapshot.flightCargos[0]).toMatchObject({
      demandTons: 0,
      carriedTons: 0,
      spilledTons: 0,
      loadFactor: 0,
    });
  });

  it('scales extreme edge weights without NaN or Infinity and skips zero-weight allocations', () => {
    const world = makeWorld({
      regions: [REG_NYC, REG_LON],
      airports: [JFK, LHR],
      bridges: [
        { regionId: 'reg_nyc', airportId: 'JFK', travelMinutes: 30, transitCost: 10 },
        { regionId: 'reg_lon', airportId: 'LHR', travelMinutes: 30, transitCost: 10 },
      ],
    });

    const maxWeightRes = resolveCargoTurn(world, [
      makeEdge({ id: 'max-1', cargoCapacityTons: Number.MAX_VALUE, flightMinutes: 420 }),
      makeEdge({ id: 'max-2', cargoCapacityTons: Number.MAX_VALUE, flightMinutes: 420 }),
    ]);
    expect(maxWeightRes.ok).toBe(true);
    if (!maxWeightRes.ok) {
      return;
    }
    const maxPotential = maxWeightRes.snapshot.diagnostics.totalPotentialTons;
    expect(maxWeightRes.snapshot.flightCargos[0]?.demandTons).toBeCloseTo(maxPotential / 2, 9);
    expect(maxWeightRes.snapshot.flightCargos[1]?.demandTons).toBeCloseTo(maxPotential / 2, 9);
    expect(maxWeightRes.snapshot.diagnostics.totalCarriedTons).toBeCloseTo(maxPotential, 9);

    const underflowRes = resolveCargoTurn(world, [
      makeEdge({
        id: 'tiny-1',
        cargoCapacityTons: Number.MIN_VALUE,
        flightMinutes: Number.MAX_VALUE,
      }),
    ]);
    expect(underflowRes.ok).toBe(true);
    if (!underflowRes.ok) {
      return;
    }
    expect(underflowRes.snapshot.flightCargos[0]?.demandTons).toBe(0);
    expect(underflowRes.snapshot.flightCargos[0]?.carriedTons).toBe(0);
    expect(underflowRes.snapshot.diagnostics.totalCarriedTons).toBe(0);
  });
});
