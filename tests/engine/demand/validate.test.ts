import { describe, expect, it } from 'vitest';
import {
  CABIN_CLASSES,
  CABIN_RANK,
  compareUtf16,
  DEFAULT_BRAND_MEMORY,
  DEFAULT_ERA_CONFIG,
  MAX_CANDIDATES_PER_CARRIER_CABIN,
  PASSENGER_SEGMENTS,
  TURN_DURATION_MINUTES,
  validateDemandInput,
} from '@/engine';
import type {
  AirportNode,
  AllianceGroup,
  CabinOffer,
  DemandEngineInput,
  EraConfig,
  FlightEdge,
  GroundBridge,
  RegionAffinity,
  RegionalBrandMemory,
  RegionNode,
} from '@/engine';

function createValidInput(): DemandEngineInput {
  return {
    regions: [
      {
        id: 'reg-nyc',
        lat: 40.7128,
        lon: -74.006,
        population: 8_500_000,
        gdpPerCapita: 85_000,
        tourismAppeal: 0.9,
        businessIndex: 0.95,
        seasonalityFactor: 1.0,
      },
      {
        id: 'reg-lon',
        lat: 51.5074,
        lon: -0.1278,
        population: 9_000_000,
        gdpPerCapita: 68_000,
        tourismAppeal: 0.85,
        businessIndex: 0.9,
        seasonalityFactor: 1.1,
      },
    ],
    affinities: [
      {
        regionAId: 'reg-nyc',
        regionBId: 'reg-lon',
        affinityMultiplier: 1.5,
        railCompetitionFactor: 0,
        oneWayShareOverride: 0.12,
      },
    ],
    airports: [
      {
        id: 'JFK',
        lat: 40.6413,
        lon: -73.7781,
        active: true,
        minConnectionMinutes: 45,
        transferFrictionMinutes: 15,
      },
      {
        id: 'LHR',
        lat: 51.47,
        lon: -0.4543,
        active: true,
        minConnectionMinutes: 60,
        transferFrictionMinutes: 20,
      },
    ],
    groundBridges: [
      {
        regionId: 'reg-nyc',
        airportId: 'JFK',
        travelMinutes: 50,
        transitCost: 25,
      },
      {
        regionId: 'reg-lon',
        airportId: 'LHR',
        travelMinutes: 40,
        transitCost: 30,
      },
    ],
    flightEdges: [
      {
        id: 'fl-1',
        airlineId: 'AA',
        originAirportId: 'JFK',
        destinationAirportId: 'LHR',
        frequencyPerTurn: 30,
        flightMinutes: 420,
        reliability: 0.95,
        groundQuality: 0.8,
        cabins: [
          { cabin: 'economy', seatsOffered: 3000, fare: 450, quality: 0.65 },
          { cabin: 'business', seatsOffered: 900, fare: 2400, quality: 0.9 },
        ],
      },
    ],
    brandMemories: [
      {
        airlineId: 'AA',
        regionId: 'reg-nyc',
        awareness: 0.9,
        reputation: 0.8,
        ffpLockIn: 0.4,
      },
      {
        airlineId: 'IDLE_CARRIER',
        regionId: 'reg-lon',
        awareness: 0.2,
        reputation: 0.5,
        ffpLockIn: 0,
      },
    ],
    alliances: [
      {
        id: 'oneworld',
        airlineIds: ['AA', 'BA'],
      },
    ],
    eraConfig: {
      maxStops: 2,
      hsrMaxDistanceKm: 600,
    },
  };
}

function assertCalmMessage(message: string): void {
  expect(message.trim().length).toBeGreaterThan(0);
  expect(message).toMatch(/^[A-Z].*\.$/);
  expect(message).not.toMatch(/ERR_|EXCEPTION|STACK|NaN|undefined|TypeError|RangeError|\n/i);
}

function expectFailure(input: DemandEngineInput): string {
  const result = validateDemandInput(input);
  expect(result.ok).toBe(false);
  if (result.ok) {
    throw new Error('Expected validation failure');
  }
  assertCalmMessage(result.message);
  return result.message;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      deepFreeze(nested);
    }
    Object.freeze(value);
  }
  return value;
}

describe('demand engine config constants', () => {
  it('exports canonical turn, segment, cabin, and era defaults', () => {
    expect(TURN_DURATION_MINUTES).toBe(43_200);
    expect(MAX_CANDIDATES_PER_CARRIER_CABIN).toBe(4);
    expect(PASSENGER_SEGMENTS).toEqual(['budget', 'leisure', 'business', 'first']);
    expect(CABIN_CLASSES).toEqual(['economy', 'premium_economy', 'business', 'first']);
    expect(CABIN_RANK).toEqual({
      economy: 0,
      premium_economy: 1,
      business: 2,
      first: 3,
    });
    expect(DEFAULT_BRAND_MEMORY).toEqual({
      awareness: 1,
      reputation: 0.5,
      ffpLockIn: 0,
    });
    expect(DEFAULT_ERA_CONFIG).toEqual({
      maxStops: 1,
      ultraRemoteDistanceKm: 9_000,
      maxCircuityRatio: 1.6,
      maxElapsedTimeRatio: 2.5,
      otaAwarenessFloorBudget: 0.5,
      otaAwarenessFloorLeisure: 0.25,
      hsrMaxDistanceKm: 800,
      hsrCompetitiveness: 0.45,
      minShareCutoff: 0.005,
      maxSpilloverIterations: 10,
      spilloverResidualThreshold: 0.01,
    });
  });

  it('sorts deterministically using UTF-16 code units', () => {
    expect(compareUtf16('a', 'b')).toBe(-1);
    expect(compareUtf16('b', 'a')).toBe(1);
    expect(compareUtf16('same', 'same')).toBe(0);
    expect(compareUtf16('Z', 'a')).toBe(-1);
  });
});

describe('validateDemandInput', () => {
  it('accepts valid input, merges eraConfig, defaults optional arrays, and preserves immutability', () => {
    const input = createValidInput();
    const snapshotBefore = structuredClone(input);
    const result = validateDemandInput(input);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.message);
    }
    expect(input).toEqual(snapshotBefore);
    expect(result.normalized.eraConfig).toEqual({
      ...DEFAULT_ERA_CONFIG,
      maxStops: 2,
      hsrMaxDistanceKm: 600,
    });
    expect(result.normalized.regions).not.toBe(input.regions);
    expect(result.normalized.regions[0]).not.toBe(input.regions[0]);
    expect(result.normalized.flightEdges[0]?.cabins).not.toBe(input.flightEdges[0]?.cabins);
    expect(result.normalized.alliances[0]?.airlineIds).not.toBe(input.alliances?.[0]?.airlineIds);

    const minimalInput: DemandEngineInput = {
      regions: input.regions,
      airports: input.airports,
      groundBridges: input.groundBridges,
      flightEdges: input.flightEdges,
    };
    const minimalResult = validateDemandInput(minimalInput);
    expect(minimalResult.ok).toBe(true);
    if (!minimalResult.ok) {
      throw new Error(minimalResult.message);
    }
    expect(minimalResult.normalized.affinities).toEqual([]);
    expect(minimalResult.normalized.brandMemories).toEqual([]);
    expect(minimalResult.normalized.alliances).toEqual([]);
    expect(minimalResult.normalized.eraConfig).toEqual(DEFAULT_ERA_CONFIG);
  });

  it('accepts valid boundary coordinates, zero-cost bridges, and delimiter-containing IDs', () => {
    const regions: RegionNode[] = [
      {
        id: 'A|B',
        lat: -90,
        lon: -180,
        population: 1,
        gdpPerCapita: 1,
        tourismAppeal: 0,
        businessIndex: 1,
        seasonalityFactor: 0.1,
      },
      {
        id: 'C',
        lat: 90,
        lon: 180,
        population: 100,
        gdpPerCapita: 100,
        tourismAppeal: 1,
        businessIndex: 0,
        seasonalityFactor: 2.5,
      },
      {
        id: 'A',
        lat: 0,
        lon: 0,
        population: 500,
        gdpPerCapita: 500,
        tourismAppeal: 0.5,
        businessIndex: 0.5,
        seasonalityFactor: 1,
      },
      {
        id: 'B|C',
        lat: 10,
        lon: 20,
        population: 500,
        gdpPerCapita: 500,
        tourismAppeal: 0.5,
        businessIndex: 0.5,
        seasonalityFactor: 1,
      },
    ];
    const result = validateDemandInput({
      regions,
      affinities: [
        { regionAId: 'A|B', regionBId: 'C', affinityMultiplier: 1 },
        { regionAId: 'A', regionBId: 'B|C', affinityMultiplier: 1 },
      ],
      airports: [
        {
          id: 'AP1',
          lat: -90,
          lon: -180,
          active: false,
          minConnectionMinutes: 0,
          transferFrictionMinutes: 0,
        },
      ],
      groundBridges: [
        {
          regionId: 'A|B',
          airportId: 'AP1',
          travelMinutes: 0,
          transitCost: 0,
        },
      ],
      flightEdges: [],
      eraConfig: {
        maxStops: 1,
        ultraRemoteDistanceKm: 1,
        maxCircuityRatio: 1,
        maxElapsedTimeRatio: 1,
        otaAwarenessFloorBudget: 0,
        otaAwarenessFloorLeisure: 1,
        hsrMaxDistanceKm: 0,
        hsrCompetitiveness: 0,
        minShareCutoff: 0.05,
        maxSpilloverIterations: 50,
        spilloverResidualThreshold: 0,
      },
    });
    expect(result.ok).toBe(true);
  });

  it('rejects invalid regions', () => {
    const base = createValidInput();
    const first = base.regions[0];
    const second = base.regions[1];
    if (first === undefined || second === undefined) {
      throw new Error('Fixture missing regions');
    }

    expectFailure({ ...base, regions: [{ ...first, id: '   ' }] });
    expectFailure({ ...base, regions: [first, { ...first }] });
    expectFailure({ ...base, regions: [{ ...first, lat: -91 }, second] });
    expectFailure({ ...base, regions: [{ ...first, lat: Number.NaN }, second] });
    expectFailure({ ...base, regions: [{ ...first, lon: 181 }, second] });
    expectFailure({ ...base, regions: [{ ...first, lon: Number.POSITIVE_INFINITY }, second] });
    expectFailure({ ...base, regions: [{ ...first, population: 0 }, second] });
    expectFailure({
      ...base,
      regions: [{ ...first, population: Number.NEGATIVE_INFINITY }, second],
    });
    expectFailure({ ...base, regions: [{ ...first, gdpPerCapita: -100 }, second] });
    expectFailure({ ...base, regions: [{ ...first, seasonalityFactor: 0 }, second] });
    expectFailure({ ...base, regions: [{ ...first, tourismAppeal: 1.01 }, second] });
    expectFailure({ ...base, regions: [{ ...first, tourismAppeal: -0.01 }, second] });
    expectFailure({ ...base, regions: [{ ...first, businessIndex: 1.1 }, second] });
  });

  it('rejects invalid affinities including unordered duplicates', () => {
    const base = createValidInput();
    expectFailure({
      ...base,
      affinities: [{ regionAId: 'reg-nyc', regionBId: 'reg-nyc', affinityMultiplier: 1 }],
    });
    expectFailure({
      ...base,
      affinities: [{ regionAId: 'missing', regionBId: 'reg-lon', affinityMultiplier: 1 }],
    });
    expectFailure({
      ...base,
      affinities: [{ regionAId: 'reg-nyc', regionBId: 'missing', affinityMultiplier: 1 }],
    });
    expectFailure({
      ...base,
      affinities: [
        { regionAId: 'reg-nyc', regionBId: 'reg-lon', affinityMultiplier: 1 },
        { regionAId: 'reg-lon', regionBId: 'reg-nyc', affinityMultiplier: 2 },
      ],
    });
    expectFailure({
      ...base,
      affinities: [{ regionAId: 'reg-nyc', regionBId: 'reg-lon', affinityMultiplier: 0 }],
    });
    expectFailure({
      ...base,
      affinities: [
        {
          regionAId: 'reg-nyc',
          regionBId: 'reg-lon',
          affinityMultiplier: 1,
          railCompetitionFactor: 1.2,
        },
      ],
    });
    expectFailure({
      ...base,
      affinities: [
        {
          regionAId: 'reg-nyc',
          regionBId: 'reg-lon',
          affinityMultiplier: 1,
          oneWayShareOverride: -0.1,
        },
      ],
    });
  });

  it('rejects invalid airports', () => {
    const base = createValidInput();
    const first = base.airports[0];
    const second = base.airports[1];
    if (first === undefined || second === undefined) {
      throw new Error('Fixture missing airports');
    }

    expectFailure({ ...base, airports: [{ ...first, id: '' }, second] });
    expectFailure({ ...base, airports: [first, { ...first }] });
    expectFailure({ ...base, airports: [{ ...first, lat: 90.5 }, second] });
    expectFailure({ ...base, airports: [{ ...first, lon: -180.5 }, second] });
    expectFailure({ ...base, airports: [{ ...first, minConnectionMinutes: -1 }, second] });
    expectFailure({
      ...base,
      airports: [{ ...first, transferFrictionMinutes: Number.NaN }, second],
    });
  });

  it('rejects invalid ground bridges', () => {
    const base = createValidInput();
    expectFailure({
      ...base,
      groundBridges: [
        { regionId: 'unknown', airportId: 'JFK', travelMinutes: 20, transitCost: 10 },
      ],
    });
    expectFailure({
      ...base,
      groundBridges: [
        { regionId: 'reg-nyc', airportId: 'unknown', travelMinutes: 20, transitCost: 10 },
      ],
    });
    expectFailure({
      ...base,
      groundBridges: [
        { regionId: 'reg-nyc', airportId: 'JFK', travelMinutes: 20, transitCost: 10 },
        { regionId: 'reg-nyc', airportId: 'JFK', travelMinutes: 30, transitCost: 15 },
      ],
    });
    expectFailure({
      ...base,
      groundBridges: [
        { regionId: 'reg-nyc', airportId: 'JFK', travelMinutes: -5, transitCost: 10 },
      ],
    });
    expectFailure({
      ...base,
      groundBridges: [
        { regionId: 'reg-nyc', airportId: 'JFK', travelMinutes: 10, transitCost: -1 },
      ],
    });
  });

  it('rejects invalid flight edges and cabin offers', () => {
    const base = createValidInput();
    const edge = base.flightEdges[0];
    if (edge === undefined) {
      throw new Error('Fixture missing flight edge');
    }

    expectFailure({ ...base, flightEdges: [{ ...edge, id: ' ' }] });
    expectFailure({ ...base, flightEdges: [edge, { ...edge }] });
    expectFailure({ ...base, flightEdges: [{ ...edge, airlineId: '' }] });
    expectFailure({ ...base, flightEdges: [{ ...edge, originAirportId: 'XXX' }] });
    expectFailure({ ...base, flightEdges: [{ ...edge, destinationAirportId: 'XXX' }] });
    expectFailure({
      ...base,
      flightEdges: [{ ...edge, destinationAirportId: edge.originAirportId }],
    });
    expectFailure({ ...base, flightEdges: [{ ...edge, frequencyPerTurn: 0 }] });
    expectFailure({ ...base, flightEdges: [{ ...edge, flightMinutes: -10 }] });
    expectFailure({ ...base, flightEdges: [{ ...edge, reliability: 1.5 }] });
    expectFailure({ ...base, flightEdges: [{ ...edge, groundQuality: -0.2 }] });
    expectFailure({ ...base, flightEdges: [{ ...edge, cabins: [] }] });
    expectFailure({
      ...base,
      flightEdges: [
        {
          ...edge,
          cabins: [
            { cabin: 'economy', seatsOffered: 100, fare: 200, quality: 0.5 },
            { cabin: 'economy', seatsOffered: 50, fare: 250, quality: 0.6 },
          ],
        },
      ],
    });
    expectFailure({
      ...base,
      flightEdges: [
        { ...edge, cabins: [{ cabin: 'economy', seatsOffered: 0, fare: 200, quality: 0.5 }] },
      ],
    });
    expectFailure({
      ...base,
      flightEdges: [
        { ...edge, cabins: [{ cabin: 'economy', seatsOffered: 10.5, fare: 200, quality: 0.5 }] },
      ],
    });
    expectFailure({
      ...base,
      flightEdges: [
        {
          ...edge,
          cabins: [
            {
              cabin: 'economy',
              seatsOffered: Number.MAX_SAFE_INTEGER + 1,
              fare: 200,
              quality: 0.5,
            },
          ],
        },
      ],
    });
    expectFailure({
      ...base,
      flightEdges: [
        { ...edge, cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 0, quality: 0.5 }] },
      ],
    });
    expectFailure({
      ...base,
      flightEdges: [
        { ...edge, cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 199.99, quality: 0.5 }] },
      ],
    });
    expectFailure({
      ...base,
      flightEdges: [
        { ...edge, cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 200, quality: 1.01 }] },
      ],
    });
  });

  it('rejects invalid brand memories', () => {
    const base = createValidInput();
    expectFailure({
      ...base,
      brandMemories: [
        { airlineId: '  ', regionId: 'reg-nyc', awareness: 0.5, reputation: 0.5, ffpLockIn: 0 },
      ],
    });
    expectFailure({
      ...base,
      brandMemories: [
        { airlineId: 'AA', regionId: 'missing', awareness: 0.5, reputation: 0.5, ffpLockIn: 0 },
      ],
    });
    expectFailure({
      ...base,
      brandMemories: [
        { airlineId: 'AA', regionId: 'reg-nyc', awareness: 0.5, reputation: 0.5, ffpLockIn: 0 },
        { airlineId: 'AA', regionId: 'reg-nyc', awareness: 0.8, reputation: 0.7, ffpLockIn: 0.2 },
      ],
    });
    expectFailure({
      ...base,
      brandMemories: [
        { airlineId: 'AA', regionId: 'reg-nyc', awareness: -0.1, reputation: 0.5, ffpLockIn: 0 },
      ],
    });
    expectFailure({
      ...base,
      brandMemories: [
        { airlineId: 'AA', regionId: 'reg-nyc', awareness: 0.5, reputation: 1.1, ffpLockIn: 0 },
      ],
    });
    expectFailure({
      ...base,
      brandMemories: [
        {
          airlineId: 'AA',
          regionId: 'reg-nyc',
          awareness: 0.5,
          reputation: 0.5,
          ffpLockIn: Number.NaN,
        },
      ],
    });
  });

  it('rejects invalid alliances', () => {
    const base = createValidInput();
    expectFailure({ ...base, alliances: [{ id: '', airlineIds: ['AA'] }] });
    expectFailure({
      ...base,
      alliances: [
        { id: 'a1', airlineIds: ['AA'] },
        { id: 'a1', airlineIds: ['BA'] },
      ],
    });
    expectFailure({ ...base, alliances: [{ id: 'a1', airlineIds: [] }] });
    expectFailure({ ...base, alliances: [{ id: 'a1', airlineIds: ['  '] }] });
    expectFailure({ ...base, alliances: [{ id: 'a1', airlineIds: ['AA', 'AA'] }] });
    expectFailure({
      ...base,
      alliances: [
        { id: 'a1', airlineIds: ['AA', 'BA'] },
        { id: 'a2', airlineIds: ['BA', 'JL'] },
      ],
    });
  });

  it('rejects invalid era configuration overrides', () => {
    const base = createValidInput();
    expectFailure({ ...base, eraConfig: { maxStops: 3 as 1 | 2 } });
    expectFailure({ ...base, eraConfig: { ultraRemoteDistanceKm: 0 } });
    expectFailure({ ...base, eraConfig: { maxCircuityRatio: 0.99 } });
    expectFailure({ ...base, eraConfig: { maxElapsedTimeRatio: 0.5 } });
    expectFailure({ ...base, eraConfig: { otaAwarenessFloorBudget: 1.1 } });
    expectFailure({ ...base, eraConfig: { otaAwarenessFloorLeisure: -0.1 } });
    expectFailure({ ...base, eraConfig: { hsrMaxDistanceKm: -1 } });
    expectFailure({ ...base, eraConfig: { hsrCompetitiveness: 1.2 } });
    expectFailure({ ...base, eraConfig: { minShareCutoff: 0.06 } });
    expectFailure({ ...base, eraConfig: { minShareCutoff: -0.001 } });
    expectFailure({ ...base, eraConfig: { maxSpilloverIterations: 0 } });
    expectFailure({ ...base, eraConfig: { maxSpilloverIterations: 51 } });
    expectFailure({ ...base, eraConfig: { maxSpilloverIterations: 2.5 } });
    expectFailure({ ...base, eraConfig: { spilloverResidualThreshold: -0.01 } });
  });

  it('freezes exported config constants and handles deeply frozen valid and invalid inputs deterministically', () => {
    expect(Object.isFrozen(PASSENGER_SEGMENTS)).toBe(true);
    expect(Object.isFrozen(CABIN_CLASSES)).toBe(true);
    expect(Object.isFrozen(CABIN_RANK)).toBe(true);
    expect(Object.isFrozen(DEFAULT_ERA_CONFIG)).toBe(true);
    expect(Object.isFrozen(DEFAULT_BRAND_MEMORY)).toBe(true);

    const frozenValid = deepFreeze(createValidInput());
    const firstRun = validateDemandInput(frozenValid);
    const secondRun = validateDemandInput(frozenValid);
    expect(firstRun.ok).toBe(true);
    expect(secondRun).toEqual(firstRun);

    const frozenInvalid = deepFreeze({
      ...createValidInput(),
      eraConfig: { minShareCutoff: 0.0500001 },
    });
    const invalidFirst = validateDemandInput(frozenInvalid);
    const invalidSecond = validateDemandInput(frozenInvalid);
    expect(invalidFirst.ok).toBe(false);
    expect(invalidSecond).toEqual(invalidFirst);
  });

  it('isolates NormalizedDemandInput from subsequent mutations to original input arrays and nested objects', () => {
    const regions: RegionNode[] = [
      {
        id: 'reg-1',
        lat: 35,
        lon: 139,
        population: 12_000_000,
        gdpPerCapita: 50_000,
        tourismAppeal: 0.8,
        businessIndex: 0.85,
        seasonalityFactor: 1.0,
      },
      {
        id: 'reg-2',
        lat: 37.5,
        lon: 127,
        population: 10_000_000,
        gdpPerCapita: 45_000,
        tourismAppeal: 0.75,
        businessIndex: 0.8,
        seasonalityFactor: 1.05,
      },
    ];
    const affinities: RegionAffinity[] = [
      {
        regionAId: 'reg-1',
        regionBId: 'reg-2',
        affinityMultiplier: 1.3,
        railCompetitionFactor: 0,
      },
    ];
    const airports: AirportNode[] = [
      {
        id: 'HND',
        lat: 35.5494,
        lon: 139.7798,
        active: true,
        minConnectionMinutes: 40,
        transferFrictionMinutes: 10,
      },
      {
        id: 'ICN',
        lat: 37.4602,
        lon: 126.4407,
        active: true,
        minConnectionMinutes: 45,
        transferFrictionMinutes: 15,
      },
    ];
    const groundBridges: GroundBridge[] = [
      { regionId: 'reg-1', airportId: 'HND', travelMinutes: 35, transitCost: 12 },
      { regionId: 'reg-2', airportId: 'ICN', travelMinutes: 55, transitCost: 18 },
    ];
    const cabins: CabinOffer[] = [
      { cabin: 'economy', seatsOffered: 5400, fare: 220, quality: 0.7 },
    ];
    const flightEdges: FlightEdge[] = [
      {
        id: 'fl-hnd-icn',
        airlineId: 'NH',
        originAirportId: 'HND',
        destinationAirportId: 'ICN',
        frequencyPerTurn: 30,
        flightMinutes: 145,
        reliability: 0.96,
        groundQuality: 0.88,
        cabins,
      },
    ];
    const brandMemories: RegionalBrandMemory[] = [
      { airlineId: 'NH', regionId: 'reg-1', awareness: 0.95, reputation: 0.9, ffpLockIn: 0.5 },
    ];
    const memberAirlines: string[] = ['NH', 'OZ'];
    const alliances: AllianceGroup[] = [{ id: 'star', airlineIds: memberAirlines }];
    const eraOverrides: Partial<EraConfig> = { maxStops: 2 };

    const result = validateDemandInput({
      regions,
      affinities,
      airports,
      groundBridges,
      flightEdges,
      brandMemories,
      alliances,
      eraConfig: eraOverrides,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.message);
    }

    const expectedSnapshot = structuredClone(result.normalized);

    (regions[0] as { population: number }).population = 1;
    regions.push({
      id: 'reg-3',
      lat: 0,
      lon: 0,
      population: 100,
      gdpPerCapita: 100,
      tourismAppeal: 0.5,
      businessIndex: 0.5,
      seasonalityFactor: 1,
    });
    (affinities[0] as { affinityMultiplier: number }).affinityMultiplier = 99;
    affinities.pop();
    (airports[0] as { active: boolean }).active = false;
    airports.pop();
    (groundBridges[0] as { transitCost: number }).transitCost = 9999;
    groundBridges.pop();
    (cabins[0] as { fare: number }).fare = 99999;
    cabins.push({ cabin: 'business', seatsOffered: 600, fare: 900, quality: 0.9 });
    (flightEdges[0] as { frequencyPerTurn: number }).frequencyPerTurn = 1;
    flightEdges.pop();
    (brandMemories[0] as { awareness: number }).awareness = 0.01;
    brandMemories.pop();
    memberAirlines.push('UA');
    (alliances[0] as { id: string }).id = 'mutated';
    alliances.pop();
    (eraOverrides as { maxStops: 1 | 2 }).maxStops = 1;

    expect(result.normalized).toEqual(expectedSnapshot);
  });

  it('probes exact numeric boundaries, MAX_SAFE_INTEGER limits, negative zero, and non-finite values', () => {
    const base = createValidInput();
    const edge = base.flightEdges[0];
    const firstRegion = base.regions[0];
    const secondRegion = base.regions[1];
    if (edge === undefined || firstRegion === undefined || secondRegion === undefined) {
      throw new Error('Fixture missing entities');
    }

    const maxSafeResult = validateDemandInput({
      ...base,
      flightEdges: [
        {
          ...edge,
          cabins: [
            {
              cabin: 'economy',
              seatsOffered: Number.MAX_SAFE_INTEGER,
              fare: Number.MAX_SAFE_INTEGER,
              quality: 0,
            },
            { cabin: 'premium_economy', seatsOffered: 1, fare: 1, quality: 1 },
            { cabin: 'business', seatsOffered: 1, fare: 1, quality: 0.5 },
            { cabin: 'first', seatsOffered: 1, fare: 1, quality: 1 },
          ],
        },
      ],
      eraConfig: {
        minShareCutoff: 0,
        maxSpilloverIterations: 1,
      },
    });
    expect(maxSafeResult.ok).toBe(true);

    expectFailure({
      ...base,
      flightEdges: [
        {
          ...edge,
          cabins: [
            {
              cabin: 'economy',
              seatsOffered: 100,
              fare: Number.MAX_SAFE_INTEGER + 1,
              quality: 0.5,
            },
          ],
        },
      ],
    });
    expectFailure({
      ...base,
      flightEdges: [
        {
          ...edge,
          cabins: [{ cabin: 'economy', seatsOffered: -0, fare: 100, quality: 0.5 }],
        },
      ],
    });
    expectFailure({
      ...base,
      flightEdges: [
        {
          ...edge,
          cabins: [{ cabin: 'economy', seatsOffered: 100, fare: -10, quality: 0.5 }],
        },
      ],
    });
    expectFailure({
      ...base,
      regions: [{ ...firstRegion, population: -0 }, secondRegion],
    });
    expectFailure({
      ...base,
      regions: [{ ...firstRegion, gdpPerCapita: -0 }, secondRegion],
    });
    expectFailure({
      ...base,
      regions: [{ ...firstRegion, seasonalityFactor: -0 }, secondRegion],
    });
    expectFailure({
      ...base,
      affinities: [{ regionAId: 'reg-nyc', regionBId: 'reg-lon', affinityMultiplier: -0 }],
    });
    expectFailure({
      ...base,
      flightEdges: [{ ...edge, frequencyPerTurn: -0 }],
    });
    expectFailure({
      ...base,
      flightEdges: [{ ...edge, flightMinutes: Number.POSITIVE_INFINITY }],
    });
    expectFailure({
      ...base,
      eraConfig: { minShareCutoff: 0.0500001 },
    });
    expectFailure({
      ...base,
      eraConfig: { maxSpilloverIterations: 1.5 },
    });
    expectFailure({
      ...base,
      eraConfig: { maxSpilloverIterations: Number.POSITIVE_INFINITY },
    });
    expectFailure({
      ...base,
      eraConfig: { maxStops: 0 as 1 | 2 },
    });
    expectFailure({
      ...base,
      eraConfig: { maxStops: 1.5 as 1 | 2 },
    });
    expectFailure({
      ...base,
      eraConfig: { maxCircuityRatio: Number.POSITIVE_INFINITY },
    });
    expectFailure({
      ...base,
      eraConfig: { maxElapsedTimeRatio: Number.NaN },
    });
    expectFailure({
      ...base,
      eraConfig: { hsrMaxDistanceKm: Number.POSITIVE_INFINITY },
    });
    expectFailure({
      ...base,
      eraConfig: { spilloverResidualThreshold: Number.NaN },
    });
  });

  it('rejects unicode whitespace-only IDs and enforces exact UTF-16 matching on padded IDs', () => {
    const base = createValidInput();
    const firstRegion = base.regions[0];
    const secondRegion = base.regions[1];
    const firstAirport = base.airports[0];
    const secondAirport = base.airports[1];
    const edge = base.flightEdges[0];
    if (
      firstRegion === undefined ||
      secondRegion === undefined ||
      firstAirport === undefined ||
      secondAirport === undefined ||
      edge === undefined
    ) {
      throw new Error('Fixture missing entities');
    }

    for (const blank of ['\t\n\r', '\u00a0', ' \t\u00a0 ']) {
      expectFailure({ ...base, regions: [{ ...firstRegion, id: blank }, secondRegion] });
      expectFailure({ ...base, airports: [{ ...firstAirport, id: blank }, secondAirport] });
      expectFailure({ ...base, flightEdges: [{ ...edge, id: blank }] });
      expectFailure({ ...base, flightEdges: [{ ...edge, airlineId: blank }] });
      expectFailure({
        ...base,
        brandMemories: [
          {
            airlineId: blank,
            regionId: 'reg-nyc',
            awareness: 0.5,
            reputation: 0.5,
            ffpLockIn: 0,
          },
        ],
      });
      expectFailure({ ...base, alliances: [{ id: blank, airlineIds: ['AA'] }] });
      expectFailure({ ...base, alliances: [{ id: 'a1', airlineIds: [blank] }] });
    }

    expectFailure({
      ...base,
      groundBridges: [
        { regionId: ' reg-nyc ', airportId: 'JFK', travelMinutes: 30, transitCost: 10 },
      ],
    });

    const paddedResult = validateDemandInput({
      regions: [{ ...firstRegion, id: ' reg-1 ' }],
      airports: [firstAirport],
      groundBridges: [{ regionId: ' reg-1 ', airportId: 'JFK', travelMinutes: 20, transitCost: 5 }],
      flightEdges: [],
    });
    expect(paddedResult.ok).toBe(true);
    if (paddedResult.ok) {
      expect(paddedResult.normalized.regions[0]?.id).toBe(' reg-1 ');
    }
  });

  it('accepts empty world, pure connecting hubs, shared-catchment bridges, inactive airport edges, and parallel flights', () => {
    const emptyWorld = validateDemandInput({
      regions: [],
      airports: [],
      groundBridges: [],
      flightEdges: [],
    });
    expect(emptyWorld.ok).toBe(true);

    const base = createValidInput();
    const edge = base.flightEdges[0];
    if (edge === undefined) {
      throw new Error('Fixture missing flight edge');
    }

    const richTopology = validateDemandInput({
      ...base,
      airports: [
        ...base.airports,
        {
          id: 'EWR',
          lat: 40.6895,
          lon: -74.1745,
          active: true,
          minConnectionMinutes: 40,
          transferFrictionMinutes: 10,
        },
        {
          id: 'KEF_HUB',
          lat: 63.985,
          lon: -22.6056,
          active: true,
          minConnectionMinutes: 35,
          transferFrictionMinutes: 5,
        },
        {
          id: 'CLOSED_AP',
          lat: 51.885,
          lon: 0.235,
          active: false,
          minConnectionMinutes: 30,
          transferFrictionMinutes: 10,
        },
      ],
      groundBridges: [
        ...base.groundBridges,
        { regionId: 'reg-nyc', airportId: 'EWR', travelMinutes: 45, transitCost: 22 },
        { regionId: 'reg-lon', airportId: 'EWR', travelMinutes: 400, transitCost: 200 },
      ],
      flightEdges: [
        edge,
        { ...edge, id: 'fl-1-clone' },
        {
          ...edge,
          id: 'fl-inactive',
          originAirportId: 'JFK',
          destinationAirportId: 'CLOSED_AP',
        },
      ],
    });
    expect(richTopology.ok).toBe(true);
  });

  it('merges explicit undefined values in Partial<EraConfig> over DEFAULT_ERA_CONFIG while rejecting null', () => {
    const base = createValidInput();
    const partialWithUndefined = {
      maxStops: undefined,
      ultraRemoteDistanceKm: undefined,
      hsrMaxDistanceKm: 500,
      minShareCutoff: undefined,
    } as unknown as Partial<EraConfig>;

    const mergedResult = validateDemandInput({
      ...base,
      eraConfig: partialWithUndefined,
    });
    expect(mergedResult.ok).toBe(true);
    if (mergedResult.ok) {
      expect(mergedResult.normalized.eraConfig).toEqual({
        ...DEFAULT_ERA_CONFIG,
        hsrMaxDistanceKm: 500,
      });
    }

    expectFailure({
      ...base,
      eraConfig: {
        maxStops: null,
      } as unknown as Partial<EraConfig>,
    });
  });

  it('drops unknown eraConfig keys, omits undefined affinity optional fields, and rejects unsupported cabin classes', () => {
    const base = createValidInput();
    const edge = base.flightEdges[0];
    if (edge === undefined) {
      throw new Error('Fixture missing flight edge');
    }

    const withExtras = validateDemandInput({
      ...base,
      affinities: [
        {
          regionAId: 'reg-nyc',
          regionBId: 'reg-lon',
          affinityMultiplier: 1.2,
          railCompetitionFactor: undefined,
          oneWayShareOverride: undefined,
        } as unknown as RegionAffinity,
      ],
      eraConfig: {
        maxStops: 2,
        ultraRemoteDistanceKm: 10_000,
        maxCircuityRatio: 1.8,
        maxElapsedTimeRatio: 2.8,
        otaAwarenessFloorBudget: 0.4,
        otaAwarenessFloorLeisure: 0.2,
        hsrMaxDistanceKm: 700,
        hsrCompetitiveness: 0.3,
        minShareCutoff: 0.01,
        maxSpilloverIterations: 15,
        spilloverResidualThreshold: 0.05,
        unexpectedKey: 123,
      } as unknown as Partial<EraConfig>,
    });
    expect(withExtras.ok).toBe(true);
    if (withExtras.ok) {
      const affinity = withExtras.normalized.affinities[0];
      expect(affinity).toBeDefined();
      if (affinity !== undefined) {
        expect(Object.hasOwn(affinity, 'railCompetitionFactor')).toBe(false);
        expect(Object.hasOwn(affinity, 'oneWayShareOverride')).toBe(false);
      }
      expect(Object.hasOwn(withExtras.normalized.eraConfig, 'unexpectedKey')).toBe(false);
    }

    expectFailure({
      ...base,
      flightEdges: [
        {
          ...edge,
          cabins: [
            {
              cabin: 'sleeper' as CabinOffer['cabin'],
              seatsOffered: 100,
              fare: 500,
              quality: 0.8,
            },
          ],
        },
      ],
    });
  });
});
