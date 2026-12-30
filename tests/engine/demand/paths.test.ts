import { describe, expect, it, vi } from 'vitest';
import * as geo from '@/engine/demand/geo';
import {
  compareUtf16,
  computeDistanceKm,
  DEFAULT_ERA_CONFIG,
  discoverPhysicalPaths,
  nextRandom,
  normalizeSeed,
  TURN_DURATION_MINUTES,
  validateDemandInput,
} from '@/engine';
import type {
  AirportNode,
  AllianceGroup,
  DemandEngineInput,
  EraConfig,
  FlightEdge,
  GroundBridge,
  NormalizedDemandInput,
  PhysicalPath,
  PhysicalPathLeg,
  RegionNode,
} from '@/engine';

function makeRegion(
  id: string,
  lat: number,
  lon: number,
  overrides: Partial<RegionNode> = {},
): RegionNode {
  return {
    id,
    lat,
    lon,
    population: 2_000_000,
    gdpPerCapita: 50_000,
    tourismAppeal: 0.5,
    businessIndex: 0.5,
    seasonalityFactor: 1,
    ...overrides,
  };
}

function makeAirport(
  id: string,
  lat: number,
  lon: number,
  overrides: Partial<AirportNode> = {},
): AirportNode {
  return {
    id,
    lat,
    lon,
    active: true,
    minConnectionMinutes: 30,
    transferFrictionMinutes: 15,
    ...overrides,
  };
}

function makeBridge(
  regionId: string,
  airportId: string,
  travelMinutes = 30,
  transitCost = 15,
): GroundBridge {
  return { regionId, airportId, travelMinutes, transitCost };
}

function makeFlight(
  id: string,
  airlineId: string,
  originAirportId: string,
  destinationAirportId: string,
  overrides: Partial<FlightEdge> = {},
): FlightEdge {
  return {
    id,
    airlineId,
    originAirportId,
    destinationAirportId,
    frequencyPerTurn: 60,
    flightMinutes: 90,
    reliability: 0.95,
    groundQuality: 0.8,
    cabins: [{ cabin: 'economy', seatsOffered: 1000, fare: 150, quality: 0.6 }],
    ...overrides,
  };
}

function normalizeOrThrow(input: DemandEngineInput): NormalizedDemandInput {
  const result = validateDemandInput(input);
  if (!result.ok) {
    throw new Error(`Expected valid input, got: ${result.message}`);
  }
  return result.normalized;
}

describe('discoverPhysicalPaths', () => {
  it('discovers direct paths with exact distance, elapsed time, bridge, and leg metrics', () => {
    const regA = makeRegion('reg-a', 40, 0);
    const regB = makeRegion('reg-b', 45, 0);
    const aptA = makeAirport('apt-a', 40, 0);
    const aptB = makeAirport('apt-b', 45, 0);
    const edge = makeFlight('f-ab', 'air-1', 'apt-a', 'apt-b', {
      flightMinutes: 85,
      frequencyPerTurn: 90,
      reliability: 0.92,
      groundQuality: 0.77,
    });

    const input = normalizeOrThrow({
      regions: [regA, regB],
      airports: [aptA, aptB],
      groundBridges: [makeBridge('reg-a', 'apt-a', 25, 12), makeBridge('reg-b', 'apt-b', 40, 22)],
      flightEdges: [edge],
    });

    const paths = discoverPhysicalPaths(input);
    expect(paths).toHaveLength(1);
    const path = paths[0];
    expect(path).toBeDefined();
    if (path === undefined) {
      return;
    }

    const expectedDistance = computeDistanceKm(regA, regB);
    expect(path).toEqual({
      originRegionId: 'reg-a',
      destinationRegionId: 'reg-b',
      originAirportId: 'apt-a',
      destinationAirportId: 'apt-b',
      originBridgeMinutes: 25,
      originBridgeCost: 12,
      destinationBridgeMinutes: 40,
      destinationBridgeCost: 22,
      odDistanceKm: expectedDistance,
      totalFlightDistanceKm: computeDistanceKm(aptA, aptB),
      totalElapsedMinutes: 25 + 85 + 40,
      stops: 0,
      allianceTransfers: 0,
      legs: [
        {
          flightEdgeId: 'f-ab',
          airlineId: 'air-1',
          originAirportId: 'apt-a',
          destinationAirportId: 'apt-b',
          flightDistanceKm: computeDistanceKm(aptA, aptB),
          flightMinutes: 85,
          layoverMinutesAfter: 0,
          frequencyPerTurn: 90,
          reliability: 0.92,
          groundQuality: 0.77,
          isAllianceTransferAfter: false,
        },
      ],
    });
  });

  it('supports pure airside connecting hubs without ground bridges and skips unreachable regions', () => {
    const regA = makeRegion('reg-a', 40, 0);
    const regB = makeRegion('reg-b', 40, 12);
    const regUnbridged = makeRegion('reg-unbridged', 40, 6);
    const regIsolated = makeRegion('reg-isolated', 55, 10);

    const aptA = makeAirport('apt-a', 40, 0);
    const aptHub = makeAirport('apt-hub', 40, 6, {
      minConnectionMinutes: 40,
      transferFrictionMinutes: 10,
    });
    const aptB = makeAirport('apt-b', 40, 12);
    const aptIsolated = makeAirport('apt-isolated', 55, 10);

    const input = normalizeOrThrow({
      regions: [regA, regB, regUnbridged, regIsolated],
      airports: [aptA, aptHub, aptB, aptIsolated],
      groundBridges: [
        makeBridge('reg-a', 'apt-a', 20, 10),
        makeBridge('reg-b', 'apt-b', 20, 10),
        makeBridge('reg-isolated', 'apt-isolated', 20, 10),
      ],
      flightEdges: [
        makeFlight('f-ah', 'air-1', 'apt-a', 'apt-hub', {
          flightMinutes: 50,
          frequencyPerTurn: 60,
        }),
        makeFlight('f-hb', 'air-1', 'apt-hub', 'apt-b', {
          flightMinutes: 55,
          frequencyPerTurn: 60,
        }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    expect(paths).toHaveLength(1);
    const path = paths[0];
    expect(path?.originRegionId).toBe('reg-a');
    expect(path?.destinationRegionId).toBe('reg-b');
    expect(path?.stops).toBe(1);
    expect(path?.legs.map((leg) => leg.flightEdgeId)).toEqual(['f-ah', 'f-hb']);
    expect(path?.legs[0]?.layoverMinutesAfter).toBe(40 + 10 + 180);
    expect(path?.legs[1]?.layoverMinutesAfter).toBe(0);
    expect(path?.totalElapsedMinutes).toBe(20 + 50 + 230 + 55 + 20);
  });

  it('ignores inactive airports for both flights and ground bridges', () => {
    const regA = makeRegion('reg-a', 40, 0);
    const regB = makeRegion('reg-b', 40, 8);
    const regC = makeRegion('reg-c', 40, 16);

    const aptA = makeAirport('apt-a', 40, 0);
    const aptInactiveHub = makeAirport('apt-hub', 40, 8, { active: false });
    const aptB = makeAirport('apt-b', 40, 8);
    const aptC = makeAirport('apt-c', 40, 16);
    const aptInactiveOrigin = makeAirport('apt-a-old', 40, 0, { active: false });

    const input = normalizeOrThrow({
      regions: [regA, regB, regC],
      airports: [aptA, aptInactiveHub, aptB, aptC, aptInactiveOrigin],
      groundBridges: [
        makeBridge('reg-a', 'apt-a'),
        makeBridge('reg-a', 'apt-a-old'),
        makeBridge('reg-b', 'apt-b'),
        makeBridge('reg-c', 'apt-c'),
      ],
      flightEdges: [
        makeFlight('f-old-b', 'air-1', 'apt-a-old', 'apt-b'),
        makeFlight('f-a-ih', 'air-1', 'apt-a', 'apt-hub'),
        makeFlight('f-ih-c', 'air-1', 'apt-hub', 'apt-c'),
        makeFlight('f-a-b', 'air-1', 'apt-a', 'apt-b', { flightMinutes: 60 }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    expect(paths).toHaveLength(1);
    expect(paths[0]?.legs.map((leg) => leg.flightEdgeId)).toEqual(['f-a-b']);
  });

  it('returns empty array when no pairs are reachable or only one region is bridged', () => {
    const empty = normalizeOrThrow({
      regions: [],
      airports: [],
      groundBridges: [],
      flightEdges: [],
    });
    expect(discoverPhysicalPaths(empty)).toEqual([]);

    const singleBridged = normalizeOrThrow({
      regions: [makeRegion('reg-a', 40, 0), makeRegion('reg-b', 45, 0)],
      airports: [makeAirport('apt-a', 40, 0), makeAirport('apt-b', 45, 0)],
      groundBridges: [makeBridge('reg-a', 'apt-a')],
      flightEdges: [makeFlight('f-ab', 'air-1', 'apt-a', 'apt-b')],
    });
    expect(discoverPhysicalPaths(singleBridged)).toEqual([]);

    const noEdges = normalizeOrThrow({
      regions: [makeRegion('reg-a', 40, 0), makeRegion('reg-b', 45, 0)],
      airports: [makeAirport('apt-a', 40, 0), makeAirport('apt-b', 45, 0)],
      groundBridges: [makeBridge('reg-a', 'apt-a'), makeBridge('reg-b', 'apt-b')],
      flightEdges: [],
    });
    expect(discoverPhysicalPaths(noEdges)).toEqual([]);
  });

  it('enforces online and same-alliance transfer rules and prunes unprotected transfers', () => {
    const regA = makeRegion('reg-a', 40, 0);
    const regB = makeRegion('reg-b', 40, 12);
    const aptA = makeAirport('apt-a', 40, 0);
    const aptH1 = makeAirport('apt-h1', 40, 4, {
      minConnectionMinutes: 20,
      transferFrictionMinutes: 5,
    });
    const aptH2 = makeAirport('apt-h2', 40, 8, {
      minConnectionMinutes: 20,
      transferFrictionMinutes: 5,
    });
    const aptB = makeAirport('apt-b', 40, 12);

    const alliances: readonly AllianceGroup[] = [
      { id: 'star', airlineIds: ['air-1', 'air-2'] },
      { id: 'sky', airlineIds: ['air-3'] },
    ];

    const input = normalizeOrThrow({
      regions: [regA, regB],
      airports: [aptA, aptH1, aptH2, aptB],
      groundBridges: [makeBridge('reg-a', 'apt-a'), makeBridge('reg-b', 'apt-b')],
      alliances,
      eraConfig: { maxStops: 2, maxCircuityRatio: 3, maxElapsedTimeRatio: 5 },
      flightEdges: [
        makeFlight('f1-a1', 'air-1', 'apt-a', 'apt-h1', {
          flightMinutes: 40,
          frequencyPerTurn: 120,
        }),
        makeFlight('f2-a1', 'air-1', 'apt-h1', 'apt-b', {
          flightMinutes: 60,
          frequencyPerTurn: 120,
        }),
        makeFlight('f2-a2', 'air-2', 'apt-h1', 'apt-b', {
          flightMinutes: 60,
          frequencyPerTurn: 120,
        }),
        makeFlight('f2-a3', 'air-3', 'apt-h1', 'apt-b', {
          flightMinutes: 60,
          frequencyPerTurn: 120,
        }),
        makeFlight('f2-a4', 'air-4', 'apt-h1', 'apt-b', {
          flightMinutes: 60,
          frequencyPerTurn: 120,
        }),
        makeFlight('f2-mid-a2', 'air-2', 'apt-h1', 'apt-h2', {
          flightMinutes: 40,
          frequencyPerTurn: 120,
        }),
        makeFlight('f3-a1', 'air-1', 'apt-h2', 'apt-b', {
          flightMinutes: 40,
          frequencyPerTurn: 120,
        }),
        makeFlight('f3-a3', 'air-3', 'apt-h2', 'apt-b', {
          flightMinutes: 40,
          frequencyPerTurn: 120,
        }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    const edgeSequences = paths.map((p) => p.legs.map((l) => l.flightEdgeId));

    expect(edgeSequences).toEqual([
      ['f1-a1', 'f2-a1'],
      ['f1-a1', 'f2-a2'],
      ['f1-a1', 'f2-mid-a2', 'f3-a1'],
    ]);

    expect(paths[0]?.allianceTransfers).toBe(0);
    expect(paths[0]?.legs[0]?.isAllianceTransferAfter).toBe(false);

    expect(paths[1]?.allianceTransfers).toBe(1);
    expect(paths[1]?.legs[0]?.isAllianceTransferAfter).toBe(true);
    expect(paths[1]?.legs[1]?.isAllianceTransferAfter).toBe(false);

    expect(paths[2]?.allianceTransfers).toBe(2);
    expect(paths[2]?.legs[0]?.isAllianceTransferAfter).toBe(true);
    expect(paths[2]?.legs[1]?.isAllianceTransferAfter).toBe(true);
    expect(paths[2]?.legs[2]?.isAllianceTransferAfter).toBe(false);
  });

  it('prevents repeated airports and self-OD paths while allowing transit via another metro airport', () => {
    const regA = makeRegion('reg-a', 40, 0);
    const regB = makeRegion('reg-b', 40, 10);

    const aptA1 = makeAirport('apt-a1', 40, 0);
    const aptA2 = makeAirport('apt-a2', 40, 0.5);
    const aptH = makeAirport('apt-h', 40, 5);
    const aptB = makeAirport('apt-b', 40, 10);

    const input = normalizeOrThrow({
      regions: [regA, regB],
      airports: [aptA1, aptA2, aptH, aptB],
      groundBridges: [
        makeBridge('reg-a', 'apt-a1', 15, 5),
        makeBridge('reg-a', 'apt-a2', 20, 8),
        makeBridge('reg-b', 'apt-b', 15, 5),
      ],
      eraConfig: { maxStops: 2, maxCircuityRatio: 3, maxElapsedTimeRatio: 5 },
      flightEdges: [
        makeFlight('f-a1-a2', 'air-1', 'apt-a1', 'apt-a2', { flightMinutes: 25 }),
        makeFlight('f-a2-b', 'air-1', 'apt-a2', 'apt-b', { flightMinutes: 70 }),
        makeFlight('f-a1-h', 'air-1', 'apt-a1', 'apt-h', { flightMinutes: 45 }),
        makeFlight('f-h-a1', 'air-1', 'apt-h', 'apt-a1', { flightMinutes: 45 }),
        makeFlight('f-h-a2', 'air-1', 'apt-h', 'apt-a2', { flightMinutes: 45 }),
        makeFlight('f-a2-h', 'air-1', 'apt-a2', 'apt-h', { flightMinutes: 45 }),
        makeFlight('f-h-b', 'air-1', 'apt-h', 'apt-b', { flightMinutes: 45 }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    for (const path of paths) {
      expect(path.originRegionId).not.toBe(path.destinationRegionId);
      const visited = [path.originAirportId, ...path.legs.map((l) => l.destinationAirportId)];
      expect(new Set(visited).size).toBe(visited.length);
    }

    const sequences = paths.map((p) => p.legs.map((l) => l.flightEdgeId));
    expect(sequences).toContainEqual(['f-a1-a2', 'f-a2-b']);
    expect(sequences).toContainEqual(['f-a1-h', 'f-h-a2', 'f-a2-b']);
    expect(sequences).toContainEqual(['f-a1-a2', 'f-a2-h', 'f-h-b']);
    expect(sequences).not.toContainEqual(['f-a1-h', 'f-h-a1', 'f-a1-a2']);
    expect(sequences).not.toContainEqual(['f-a1-h', 'f-h-a2', 'f-a2-h']);
  });

  it('enforces era stop limits and unlocks 2-stop paths for ultra-remote ODs or maxStops 2', () => {
    const regA = makeRegion('reg-a', 0, 0);
    const regMid = makeRegion('reg-mid', 0, 30);
    const regFar = makeRegion('reg-far', 0, 90);

    const aptA = makeAirport('apt-a', 0, 0);
    const aptH1 = makeAirport('apt-h1', 0, 10, {
      minConnectionMinutes: 20,
      transferFrictionMinutes: 0,
    });
    const aptH2 = makeAirport('apt-h2', 0, 20, {
      minConnectionMinutes: 20,
      transferFrictionMinutes: 0,
    });
    const aptMid = makeAirport('apt-mid', 0, 30);
    const aptH3 = makeAirport('apt-h3', 0, 60, {
      minConnectionMinutes: 20,
      transferFrictionMinutes: 0,
    });
    const aptFar = makeAirport('apt-far', 0, 90);

    const baseEdges: readonly FlightEdge[] = [
      makeFlight('f-a-h1', 'air-1', 'apt-a', 'apt-h1', {
        flightMinutes: 75,
        frequencyPerTurn: 180,
      }),
      makeFlight('f-h1-h2', 'air-1', 'apt-h1', 'apt-h2', {
        flightMinutes: 75,
        frequencyPerTurn: 180,
      }),
      makeFlight('f-h2-mid', 'air-1', 'apt-h2', 'apt-mid', {
        flightMinutes: 75,
        frequencyPerTurn: 180,
      }),
      makeFlight('f-a-h2', 'air-1', 'apt-a', 'apt-h2', {
        flightMinutes: 150,
        frequencyPerTurn: 180,
      }),
      makeFlight('f-h2-h3', 'air-1', 'apt-h2', 'apt-h3', {
        flightMinutes: 300,
        frequencyPerTurn: 180,
      }),
      makeFlight('f-h3-far', 'air-1', 'apt-h3', 'apt-far', {
        flightMinutes: 225,
        frequencyPerTurn: 180,
      }),
    ];

    const baseInput: DemandEngineInput = {
      regions: [regA, regMid, regFar],
      airports: [aptA, aptH1, aptH2, aptMid, aptH3, aptFar],
      groundBridges: [
        makeBridge('reg-a', 'apt-a'),
        makeBridge('reg-mid', 'apt-mid'),
        makeBridge('reg-far', 'apt-far'),
      ],
      flightEdges: baseEdges,
    };

    const modernPaths = discoverPhysicalPaths(
      normalizeOrThrow({
        ...baseInput,
        eraConfig: { maxStops: 1, ultraRemoteDistanceKm: 9_000 },
      }),
    );
    expect(computeDistanceKm(regA, regMid)).toBeLessThan(9_000);
    expect(computeDistanceKm(regA, regFar)).toBeGreaterThanOrEqual(9_000);

    const midPathsModern = modernPaths.filter((p) => p.destinationRegionId === 'reg-mid');
    const farPathsModern = modernPaths.filter((p) => p.destinationRegionId === 'reg-far');
    expect(midPathsModern.some((p) => p.stops === 1)).toBe(true);
    expect(midPathsModern.some((p) => p.stops === 2)).toBe(false);
    expect(farPathsModern.some((p) => p.stops === 2)).toBe(true);
    expect(farPathsModern[0]?.legs.map((l) => l.flightEdgeId)).toEqual([
      'f-a-h2',
      'f-h2-h3',
      'f-h3-far',
    ]);

    const earlyPaths = discoverPhysicalPaths(
      normalizeOrThrow({
        ...baseInput,
        eraConfig: { maxStops: 2, ultraRemoteDistanceKm: 9_000 },
      }),
    );
    const midPathsEarly = earlyPaths.filter((p) => p.destinationRegionId === 'reg-mid');
    expect(midPathsEarly.some((p) => p.stops === 2)).toBe(true);

    const highThresholdPaths = discoverPhysicalPaths(
      normalizeOrThrow({
        ...baseInput,
        eraConfig: { maxStops: 1, ultraRemoteDistanceKm: 20_000 },
      }),
    );
    expect(highThresholdPaths.some((p) => p.stops === 2)).toBe(false);
  });

  it('clamps frequency-based expected wait time to [20, 360] minutes', () => {
    const regA = makeRegion('reg-a', 40, 0);
    const regB = makeRegion('reg-b', 40, 10);
    const aptA = makeAirport('apt-a', 40, 0);
    const aptH = makeAirport('apt-h', 40, 5, {
      minConnectionMinutes: 35,
      transferFrictionMinutes: 12,
    });
    const aptB = makeAirport('apt-b', 40, 10);

    const input = normalizeOrThrow({
      regions: [regA, regB],
      airports: [aptA, aptH, aptB],
      groundBridges: [makeBridge('reg-a', 'apt-a'), makeBridge('reg-b', 'apt-b')],
      eraConfig: { maxElapsedTimeRatio: 10 },
      flightEdges: [
        makeFlight('f-in', 'air-1', 'apt-a', 'apt-h', { flightMinutes: 40, frequencyPerTurn: 1 }),
        makeFlight('f-low', 'air-1', 'apt-h', 'apt-b', { flightMinutes: 40, frequencyPerTurn: 1 }),
        makeFlight('f-mid', 'air-1', 'apt-h', 'apt-b', {
          flightMinutes: 40,
          frequencyPerTurn: 120,
        }),
        makeFlight('f-high', 'air-1', 'apt-h', 'apt-b', {
          flightMinutes: 40,
          frequencyPerTurn: 1000,
        }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    const bySecondLeg = new Map(paths.map((p) => [p.legs[1]?.flightEdgeId, p]));

    expect(bySecondLeg.get('f-low')?.legs[0]?.layoverMinutesAfter).toBe(35 + 12 + 360);
    expect(bySecondLeg.get('f-mid')?.legs[0]?.layoverMinutesAfter).toBe(
      35 + 12 + (TURN_DURATION_MINUTES / 120) * 0.25,
    );
    expect(bySecondLeg.get('f-high')?.legs[0]?.layoverMinutesAfter).toBe(35 + 12 + 20);
  });

  it('enforces exact circuity and elapsed-time caps including co-located 0 km regions', () => {
    const regA = makeRegion('reg-a', 0, 0);
    const regB = makeRegion('reg-b', 0, 0);
    const aptA = makeAirport('apt-a', 0, 0);
    const aptNear = makeAirport('apt-near', 0, 0.9, {
      minConnectionMinutes: 0,
      transferFrictionMinutes: 0,
    });
    const aptFar = makeAirport('apt-far', 0, 2, {
      minConnectionMinutes: 0,
      transferFrictionMinutes: 0,
    });
    const aptB = makeAirport('apt-b', 0, 0);

    const exactCircuityDist = computeDistanceKm(aptA, aptNear) + computeDistanceKm(aptNear, aptB);
    expect(exactCircuityDist).toBeGreaterThan(100);
    const eraConfig: Partial<EraConfig> = {
      maxCircuityRatio: exactCircuityDist / 100,
      maxElapsedTimeRatio: 2,
    };

    const input = normalizeOrThrow({
      regions: [regA, regB],
      airports: [aptA, aptNear, aptFar, aptB],
      groundBridges: [makeBridge('reg-a', 'apt-a', 30, 5), makeBridge('reg-b', 'apt-b', 30, 5)],
      eraConfig,
      flightEdges: [
        makeFlight('f-a-ok', 'air-1', 'apt-a', 'apt-b', { flightMinutes: 120 }),
        makeFlight('f-a-slow', 'air-1', 'apt-a', 'apt-b', { flightMinutes: 121 }),
        makeFlight('f-a-near', 'air-1', 'apt-a', 'apt-near', {
          flightMinutes: 10,
          frequencyPerTurn: 1000,
        }),
        makeFlight('f-near-b', 'air-1', 'apt-near', 'apt-b', {
          flightMinutes: 10,
          frequencyPerTurn: 1000,
        }),
        makeFlight('f-a-far', 'air-1', 'apt-a', 'apt-far', {
          flightMinutes: 10,
          frequencyPerTurn: 1000,
        }),
        makeFlight('f-far-b', 'air-1', 'apt-far', 'apt-b', {
          flightMinutes: 10,
          frequencyPerTurn: 1000,
        }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    const sequences = paths.map((p) => p.legs.map((l) => l.flightEdgeId));
    expect(sequences).toContainEqual(['f-a-ok']);
    expect(sequences).not.toContainEqual(['f-a-slow']);
    expect(sequences).toContainEqual(['f-a-near', 'f-near-b']);
    expect(sequences).not.toContainEqual(['f-a-far', 'f-far-b']);

    const oneStopPath = paths.find((p) => p.legs[0]?.flightEdgeId === 'f-a-near');
    expect(oneStopPath?.odDistanceKm).toBe(0);
    expect(oneStopPath?.totalFlightDistanceKm).toBe(exactCircuityDist);
  });

  it('prunes paths exceeding per-OD circuity or elapsed caps even when a longer OD exists', () => {
    const regA = makeRegion('reg-a', 0, 0);
    const regB = makeRegion('reg-b', 0, 4);
    const regC = makeRegion('reg-c', 0, 40);

    const aptA = makeAirport('apt-a', 0, 0);
    const aptB = makeAirport('apt-b', 0, 4);
    const aptC = makeAirport('apt-c', 0, 40);
    const aptDetour = makeAirport('apt-detour', 10, 2, {
      minConnectionMinutes: 10,
      transferFrictionMinutes: 0,
    });

    const input = normalizeOrThrow({
      regions: [regA, regB, regC],
      airports: [aptA, aptB, aptC, aptDetour],
      groundBridges: [
        makeBridge('reg-a', 'apt-a', 10, 5),
        makeBridge('reg-b', 'apt-b', 10, 5),
        makeBridge('reg-c', 'apt-c', 10, 5),
      ],
      eraConfig: { maxCircuityRatio: 1.4, maxElapsedTimeRatio: 1.8 },
      flightEdges: [
        makeFlight('f-a-b', 'air-1', 'apt-a', 'apt-b', { flightMinutes: 40 }),
        makeFlight('f-a-d', 'air-1', 'apt-a', 'apt-detour', { flightMinutes: 90 }),
        makeFlight('f-d-b', 'air-1', 'apt-detour', 'apt-b', { flightMinutes: 90 }),
        makeFlight('f-a-c', 'air-1', 'apt-a', 'apt-c', { flightMinutes: 300 }),
        makeFlight('f-a-b-slow', 'air-1', 'apt-a', 'apt-b', { flightMinutes: 250 }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    const abPaths = paths.filter(
      (p) => p.originRegionId === 'reg-a' && p.destinationRegionId === 'reg-b',
    );
    expect(abPaths.map((p) => p.legs.map((l) => l.flightEdgeId))).toEqual([['f-a-b']]);
  });

  it('sorts deterministically by UTF-16 code points across regions, airports, and flight IDs', () => {
    const regB = makeRegion('B', 40, 0);
    const rega = makeRegion('a', 40, 5);
    const aptB = makeAirport('B-apt', 40, 0);
    const apta = makeAirport('a-apt', 40, 0);
    const aptDestB = makeAirport('B-dest', 40, 5);
    const aptDesta = makeAirport('a-dest', 40, 5);

    const input = normalizeOrThrow({
      regions: [rega, regB],
      airports: [apta, aptB, aptDesta, aptDestB],
      groundBridges: [
        makeBridge('a', 'a-dest', 10, 5),
        makeBridge('a', 'B-dest', 10, 5),
        makeBridge('B', 'a-apt', 10, 5),
        makeBridge('B', 'B-apt', 10, 5),
      ],
      flightEdges: [
        makeFlight('f-a', 'air-1', 'B-apt', 'B-dest', { flightMinutes: 60 }),
        makeFlight('f-B', 'air-1', 'B-apt', 'B-dest', { flightMinutes: 60 }),
        makeFlight('f-1', 'air-1', 'B-apt', 'a-dest', { flightMinutes: 60 }),
        makeFlight('f-2', 'air-1', 'a-apt', 'B-dest', { flightMinutes: 60 }),
        makeFlight('f-rev', 'air-1', 'a-dest', 'B-apt', { flightMinutes: 60 }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    const keys = paths.map(
      (p) =>
        `${p.originRegionId}>${p.destinationRegionId}|${p.originAirportId}>${p.destinationAirportId}|${p.legs.map((l) => l.flightEdgeId).join(',')}`,
    );

    expect(keys).toEqual([
      'B>a|B-apt>B-dest|f-B',
      'B>a|B-apt>B-dest|f-a',
      'B>a|B-apt>a-dest|f-1',
      'B>a|a-apt>B-dest|f-2',
      'a>B|a-dest>B-apt|f-rev',
    ]);
  });

  it('keeps inputs immutable and produces identical independent results across calls', () => {
    const input = normalizeOrThrow({
      regions: [makeRegion('reg-a', 40, 0), makeRegion('reg-b', 40, 8)],
      airports: [makeAirport('apt-a', 40, 0), makeAirport('apt-b', 40, 8)],
      groundBridges: [makeBridge('reg-a', 'apt-a'), makeBridge('reg-b', 'apt-b')],
      flightEdges: [makeFlight('f-ab', 'air-1', 'apt-a', 'apt-b', { flightMinutes: 75 })],
      eraConfig: DEFAULT_ERA_CONFIG,
    });

    const snapshotBefore = structuredClone(input);
    const first = discoverPhysicalPaths(input);
    const second = discoverPhysicalPaths(input);

    expect(input).toEqual(snapshotBefore);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first[0]?.legs).not.toBe(second[0]?.legs);
  });

  it('breaks ties by leg count when comparing paths with matching edge prefixes and handles shared-catchment airports', () => {
    const regA = makeRegion('reg-a', 40, 0);
    const regB = makeRegion('reg-b', 40, 6);
    const regC = makeRegion('reg-c', 40, 6.2);
    const aptA = makeAirport('apt-a', 40, 0);
    const aptBC = makeAirport('apt-bc', 40, 6.1);

    const input = normalizeOrThrow({
      regions: [regA, regB, regC],
      airports: [aptA, aptBC],
      groundBridges: [
        makeBridge('reg-a', 'apt-a', 20, 10),
        makeBridge('reg-b', 'apt-bc', 15, 8),
        makeBridge('reg-c', 'apt-bc', 35, 14),
      ],
      flightEdges: [makeFlight('f-ab', 'air-1', 'apt-a', 'apt-bc', { flightMinutes: 65 })],
    });

    const paths = discoverPhysicalPaths(input);
    expect(paths).toHaveLength(2);
    expect(paths[0]?.destinationRegionId).toBe('reg-b');
    expect(paths[0]?.destinationBridgeMinutes).toBe(15);
    expect(paths[1]?.destinationRegionId).toBe('reg-c');
    expect(paths[1]?.destinationBridgeMinutes).toBe(35);
  });

  it('handles zero-cost edge case with 1-stop and 2-stop sorting on same origin and destination airports', () => {
    const regA = makeRegion('reg-a', 40, 0);
    const regB = makeRegion('reg-b', 40, 10);
    const aptA = makeAirport('apt-a', 40, 0);
    const aptH1 = makeAirport('apt-h1', 40, 3, {
      minConnectionMinutes: 10,
      transferFrictionMinutes: 0,
    });
    const aptH2 = makeAirport('apt-h2', 40, 6, {
      minConnectionMinutes: 10,
      transferFrictionMinutes: 0,
    });
    const aptB = makeAirport('apt-b', 40, 10);

    const input = normalizeOrThrow({
      regions: [regA, regB],
      airports: [aptA, aptH1, aptH2, aptB],
      groundBridges: [makeBridge('reg-a', 'apt-a'), makeBridge('reg-b', 'apt-b')],
      eraConfig: { maxStops: 2, maxCircuityRatio: 3, maxElapsedTimeRatio: 5 },
      flightEdges: [
        makeFlight('e-1', 'air-1', 'apt-a', 'apt-h1', { flightMinutes: 30, frequencyPerTurn: 200 }),
        makeFlight('e-2', 'air-1', 'apt-h1', 'apt-b', { flightMinutes: 50, frequencyPerTurn: 200 }),
        makeFlight('e-3', 'air-1', 'apt-h1', 'apt-h2', {
          flightMinutes: 30,
          frequencyPerTurn: 200,
        }),
        makeFlight('e-4', 'air-1', 'apt-h2', 'apt-b', { flightMinutes: 30, frequencyPerTurn: 200 }),
        makeFlight('e-5', 'air-1', 'apt-a', 'apt-h2', { flightMinutes: 50, frequencyPerTurn: 200 }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    expect(paths.map((p) => p.legs.map((l) => l.flightEdgeId))).toEqual([
      ['e-1', 'e-2'],
      ['e-1', 'e-3', 'e-4'],
      ['e-5', 'e-4'],
    ]);
  });

  it('computes distinct intermediate hub layovers and onward frequencies on 2-stop pure airside hub paths', () => {
    const regA = makeRegion('reg-a', 0, 0);
    const regB = makeRegion('reg-b', 0, 18);
    const aptA = makeAirport('apt-a', 0, 0);
    const aptH1 = makeAirport('apt-h1', 0, 6, {
      minConnectionMinutes: 25,
      transferFrictionMinutes: 7,
    });
    const aptH2 = makeAirport('apt-h2', 0, 12, {
      minConnectionMinutes: 45,
      transferFrictionMinutes: 18,
    });
    const aptB = makeAirport('apt-b', 0, 18);

    const input = normalizeOrThrow({
      regions: [regA, regB],
      airports: [aptA, aptH1, aptH2, aptB],
      groundBridges: [makeBridge('reg-a', 'apt-a', 14, 9), makeBridge('reg-b', 'apt-b', 22, 11)],
      eraConfig: { maxStops: 2, maxCircuityRatio: 1.5, maxElapsedTimeRatio: 4 },
      flightEdges: [
        makeFlight('f-1', 'air-1', 'apt-a', 'apt-h1', {
          flightMinutes: 61,
          frequencyPerTurn: 10,
        }),
        makeFlight('f-2', 'air-1', 'apt-h1', 'apt-h2', {
          flightMinutes: 63,
          frequencyPerTurn: 180,
        }),
        makeFlight('f-3', 'air-1', 'apt-h2', 'apt-b', {
          flightMinutes: 67,
          frequencyPerTurn: 90,
        }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    expect(paths).toHaveLength(1);
    const path = paths[0];
    expect(path).toBeDefined();
    if (path === undefined) {
      return;
    }

    const expectedLayover1 = 25 + 7 + (TURN_DURATION_MINUTES / 180) * 0.25;
    const expectedLayover2 = 45 + 18 + (TURN_DURATION_MINUTES / 90) * 0.25;
    expect(path.stops).toBe(2);
    expect(path.legs[0]?.layoverMinutesAfter).toBe(expectedLayover1);
    expect(path.legs[1]?.layoverMinutesAfter).toBe(expectedLayover2);
    expect(path.legs[2]?.layoverMinutesAfter).toBe(0);
    expect(path.totalElapsedMinutes).toBe(
      14 + 61 + expectedLayover1 + 63 + expectedLayover2 + 67 + 22,
    );
  });

  it('enforces exact ultraRemoteDistanceKm threshold (odDistanceKm >= threshold vs < threshold) when maxStops is 1', () => {
    const regA = makeRegion('reg-a', 0, 0);
    const regB = makeRegion('reg-b', 0, 24);
    const aptA = makeAirport('apt-a', 0, 0);
    const aptH1 = makeAirport('apt-h1', 0, 8, {
      minConnectionMinutes: 15,
      transferFrictionMinutes: 5,
    });
    const aptH2 = makeAirport('apt-h2', 0, 16, {
      minConnectionMinutes: 15,
      transferFrictionMinutes: 5,
    });
    const aptB = makeAirport('apt-b', 0, 24);

    const exactOdDistanceKm = computeDistanceKm(regA, regB);
    expect(exactOdDistanceKm).toBeGreaterThan(2_000);

    const base: DemandEngineInput = {
      regions: [regA, regB],
      airports: [aptA, aptH1, aptH2, aptB],
      groundBridges: [makeBridge('reg-a', 'apt-a', 15, 5), makeBridge('reg-b', 'apt-b', 15, 5)],
      flightEdges: [
        makeFlight('f-1', 'air-1', 'apt-a', 'apt-h1', {
          flightMinutes: 90,
          frequencyPerTurn: 300,
        }),
        makeFlight('f-2', 'air-1', 'apt-h1', 'apt-h2', {
          flightMinutes: 90,
          frequencyPerTurn: 300,
        }),
        makeFlight('f-3', 'air-1', 'apt-h2', 'apt-b', {
          flightMinutes: 90,
          frequencyPerTurn: 300,
        }),
        makeFlight('f-1s', 'air-1', 'apt-h1', 'apt-b', {
          flightMinutes: 180,
          frequencyPerTurn: 300,
        }),
      ],
    };

    const atExactThreshold = discoverPhysicalPaths(
      normalizeOrThrow({
        ...base,
        eraConfig: { maxStops: 1, ultraRemoteDistanceKm: exactOdDistanceKm },
      }),
    );
    expect(atExactThreshold.map((p) => p.stops)).toEqual([1, 2]);

    const aboveByOneKm = discoverPhysicalPaths(
      normalizeOrThrow({
        ...base,
        eraConfig: { maxStops: 1, ultraRemoteDistanceKm: exactOdDistanceKm + 1 },
      }),
    );
    expect(aboveByOneKm.map((p) => p.stops)).toEqual([1]);
  });

  it('enforces exact circuity, 800 km/h idealDirectMinutes, and wait clamp boundaries on odDistanceKm > 100', () => {
    const regA = makeRegion('reg-a', 0, 0);
    const regB = makeRegion('reg-b', 0, 8);
    const aptA = makeAirport('apt-a', 0, 0);
    const aptHubExact = makeAirport('apt-hub-exact', 3, 4, {
      minConnectionMinutes: 10,
      transferFrictionMinutes: 5,
    });
    const aptHubOver = makeAirport('apt-hub-over', 3.05, 4, {
      minConnectionMinutes: 10,
      transferFrictionMinutes: 5,
    });
    const aptB = makeAirport('apt-b', 0, 8);

    const odDistanceKm = computeDistanceKm(regA, regB);
    expect(odDistanceKm).toBeGreaterThan(800);

    const exactOneStopDist =
      computeDistanceKm(aptA, aptHubExact) + computeDistanceKm(aptHubExact, aptB);
    const overOneStopDist =
      computeDistanceKm(aptA, aptHubOver) + computeDistanceKm(aptHubOver, aptB);
    expect(overOneStopDist).toBeGreaterThan(exactOneStopDist);

    const maxCircuityRatio = exactOneStopDist / odDistanceKm;
    const maxElapsedTimeRatio = 3.5;
    const idealDirectMinutes = 90 + (odDistanceKm / 800) * 60;
    const maxElapsedMinutes = idealDirectMinutes * maxElapsedTimeRatio;

    const input = normalizeOrThrow({
      regions: [regA, regB],
      airports: [aptA, aptHubExact, aptHubOver, aptB],
      groundBridges: [makeBridge('reg-a', 'apt-a', 0, 10), makeBridge('reg-b', 'apt-b', 0, 10)],
      eraConfig: { maxCircuityRatio, maxElapsedTimeRatio },
      flightEdges: [
        makeFlight('f-direct-exact', 'air-1', 'apt-a', 'apt-b', {
          flightMinutes: maxElapsedMinutes,
        }),
        makeFlight('f-direct-over', 'air-1', 'apt-a', 'apt-b', {
          flightMinutes: maxElapsedMinutes + 0.01,
        }),
        makeFlight('f-a-he', 'air-1', 'apt-a', 'apt-hub-exact', {
          flightMinutes: 45,
          frequencyPerTurn: 0.5,
        }),
        makeFlight('f-he-b-f30', 'air-1', 'apt-hub-exact', 'apt-b', {
          flightMinutes: 60,
          frequencyPerTurn: 30,
        }),
        makeFlight('f-he-b-f540', 'air-1', 'apt-hub-exact', 'apt-b', {
          flightMinutes: 45,
          frequencyPerTurn: 540,
        }),
        makeFlight('f-a-ho', 'air-1', 'apt-a', 'apt-hub-over', {
          flightMinutes: 45,
          frequencyPerTurn: 540,
        }),
        makeFlight('f-ho-b', 'air-1', 'apt-hub-over', 'apt-b', {
          flightMinutes: 45,
          frequencyPerTurn: 540,
        }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    const sequences = paths.map((p) => p.legs.map((l) => l.flightEdgeId));

    expect(sequences).toEqual([
      ['f-a-he', 'f-he-b-f30'],
      ['f-a-he', 'f-he-b-f540'],
      ['f-direct-exact'],
    ]);

    expect(paths[0]?.legs[0]?.layoverMinutesAfter).toBe(10 + 5 + 360);
    expect(paths[0]?.totalFlightDistanceKm).toBe(exactOneStopDist);
    expect(paths[1]?.legs[0]?.layoverMinutesAfter).toBe(10 + 5 + 20);
    expect(paths[2]?.totalElapsedMinutes).toBe(maxElapsedMinutes);
  });

  it('handles all 3-leg online and alliance transfer permutations and blocks pairs of unallied airlines', () => {
    const regA = makeRegion('reg-a', 0, 0);
    const regB = makeRegion('reg-b', 0, 12);
    const aptA = makeAirport('apt-a', 0, 0);
    const aptH1 = makeAirport('apt-h1', 0, 4, {
      minConnectionMinutes: 15,
      transferFrictionMinutes: 5,
    });
    const aptH2 = makeAirport('apt-h2', 0, 8, {
      minConnectionMinutes: 15,
      transferFrictionMinutes: 5,
    });
    const aptB = makeAirport('apt-b', 0, 12);

    const input = normalizeOrThrow({
      regions: [regA, regB],
      airports: [aptA, aptH1, aptH2, aptB],
      groundBridges: [makeBridge('reg-a', 'apt-a', 10, 5), makeBridge('reg-b', 'apt-b', 10, 5)],
      alliances: [{ id: 'oneworld', airlineIds: ['ow-1', 'ow-2', 'ow-3'] }],
      eraConfig: { maxStops: 2, maxCircuityRatio: 2, maxElapsedTimeRatio: 5 },
      flightEdges: [
        makeFlight('l1-ow1', 'ow-1', 'apt-a', 'apt-h1', {
          flightMinutes: 40,
          frequencyPerTurn: 300,
        }),
        makeFlight('l1-un1', 'unallied-1', 'apt-a', 'apt-h1', {
          flightMinutes: 40,
          frequencyPerTurn: 300,
        }),
        makeFlight('l2-ow1', 'ow-1', 'apt-h1', 'apt-h2', {
          flightMinutes: 40,
          frequencyPerTurn: 300,
        }),
        makeFlight('l2-ow2', 'ow-2', 'apt-h1', 'apt-h2', {
          flightMinutes: 40,
          frequencyPerTurn: 300,
        }),
        makeFlight('l2-un2-direct', 'unallied-2', 'apt-h1', 'apt-b', {
          flightMinutes: 60,
          frequencyPerTurn: 300,
        }),
        makeFlight('l2-un1', 'unallied-1', 'apt-h1', 'apt-h2', {
          flightMinutes: 40,
          frequencyPerTurn: 300,
        }),
        makeFlight('l3-ow1', 'ow-1', 'apt-h2', 'apt-b', {
          flightMinutes: 40,
          frequencyPerTurn: 300,
        }),
        makeFlight('l3-ow2', 'ow-2', 'apt-h2', 'apt-b', {
          flightMinutes: 40,
          frequencyPerTurn: 300,
        }),
        makeFlight('l3-ow3', 'ow-3', 'apt-h2', 'apt-b', {
          flightMinutes: 40,
          frequencyPerTurn: 300,
        }),
        makeFlight('l3-un2', 'unallied-2', 'apt-h2', 'apt-b', {
          flightMinutes: 40,
          frequencyPerTurn: 300,
        }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    const summary = paths.map((p) => ({
      edges: p.legs.map((l) => l.flightEdgeId),
      allianceTransfers: p.allianceTransfers,
      flags: p.legs.map((l) => l.isAllianceTransferAfter),
    }));

    expect(summary).toEqual([
      {
        edges: ['l1-ow1', 'l2-ow1', 'l3-ow1'],
        allianceTransfers: 0,
        flags: [false, false, false],
      },
      {
        edges: ['l1-ow1', 'l2-ow1', 'l3-ow2'],
        allianceTransfers: 1,
        flags: [false, true, false],
      },
      {
        edges: ['l1-ow1', 'l2-ow1', 'l3-ow3'],
        allianceTransfers: 1,
        flags: [false, true, false],
      },
      {
        edges: ['l1-ow1', 'l2-ow2', 'l3-ow1'],
        allianceTransfers: 2,
        flags: [true, true, false],
      },
      {
        edges: ['l1-ow1', 'l2-ow2', 'l3-ow2'],
        allianceTransfers: 1,
        flags: [true, false, false],
      },
      {
        edges: ['l1-ow1', 'l2-ow2', 'l3-ow3'],
        allianceTransfers: 2,
        flags: [true, true, false],
      },
    ]);
  });

  it('handles antimeridian 0 km pairs, asymmetric directional layover pruning, and leg-3 early-pruning soundness', () => {
    const regWest = makeRegion('reg-west', 15, 180);
    const regEast = makeRegion('reg-east', 15, -180);
    const regUltra = makeRegion('reg-ultra', 15, 90);

    const aptWest = makeAirport('apt-west', 15, 180);
    const aptEast = makeAirport('apt-east', 15, -180);
    const aptNear = makeAirport('apt-near', 15, 179.7, {
      minConnectionMinutes: 20,
      transferFrictionMinutes: 0,
    });
    const aptH1 = makeAirport('apt-h1', 15, 150, {
      minConnectionMinutes: 20,
      transferFrictionMinutes: 0,
    });
    const aptH2 = makeAirport('apt-h2', 15, 120, {
      minConnectionMinutes: 20,
      transferFrictionMinutes: 0,
    });
    const aptDetour = makeAirport('apt-detour', -15, -60);
    const aptUltra = makeAirport('apt-ultra', 15, 90);

    expect(computeDistanceKm(regWest, regEast)).toBe(0);
    expect(computeDistanceKm(aptWest, aptEast)).toBe(0);
    expect(computeDistanceKm(regWest, regUltra)).toBeGreaterThanOrEqual(9_000);

    const input = normalizeOrThrow({
      regions: [regWest, regEast, regUltra],
      airports: [aptWest, aptEast, aptNear, aptH1, aptH2, aptDetour, aptUltra],
      groundBridges: [
        makeBridge('reg-west', 'apt-west', 10, 5),
        makeBridge('reg-east', 'apt-east', 10, 5),
        makeBridge('reg-ultra', 'apt-ultra', 10, 5),
      ],
      eraConfig: {
        maxStops: 1,
        ultraRemoteDistanceKm: 9_000,
        maxCircuityRatio: 1.5,
        maxElapsedTimeRatio: 2,
      },
      flightEdges: [
        makeFlight('f-we', 'air-1', 'apt-west', 'apt-east', { flightMinutes: 20 }),
        makeFlight('f-w-near', 'air-1', 'apt-west', 'apt-near', {
          flightMinutes: 40,
          frequencyPerTurn: 300,
        }),
        makeFlight('f-near-e-fast', 'air-1', 'apt-near', 'apt-east', {
          flightMinutes: 40,
          frequencyPerTurn: 540,
        }),
        makeFlight('f-e-near', 'air-1', 'apt-east', 'apt-near', {
          flightMinutes: 40,
          frequencyPerTurn: 540,
        }),
        makeFlight('f-near-w-slow', 'air-1', 'apt-near', 'apt-west', {
          flightMinutes: 40,
          frequencyPerTurn: 1,
        }),
        makeFlight('f-w-h1', 'air-1', 'apt-west', 'apt-h1', {
          flightMinutes: 180,
          frequencyPerTurn: 300,
        }),
        makeFlight('f-h1-h2', 'air-1', 'apt-h1', 'apt-h2', {
          flightMinutes: 180,
          frequencyPerTurn: 300,
        }),
        makeFlight('f-h2-ultra-ok', 'air-1', 'apt-h2', 'apt-ultra', {
          flightMinutes: 180,
          frequencyPerTurn: 300,
        }),
        makeFlight('f-h2-ultra-too-slow', 'air-1', 'apt-h2', 'apt-ultra', {
          flightMinutes: 5_000,
          frequencyPerTurn: 300,
        }),
        makeFlight('f-h2-detour-too-far', 'air-1', 'apt-h2', 'apt-detour', {
          flightMinutes: 180,
          frequencyPerTurn: 300,
        }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    const byPairAndEdges = paths.map(
      (p) =>
        `${p.originRegionId}>${p.destinationRegionId}:${p.legs.map((l) => l.flightEdgeId).join('+')}`,
    );

    expect(byPairAndEdges).toEqual([
      'reg-west>reg-east:f-w-near+f-near-e-fast',
      'reg-west>reg-east:f-we',
      'reg-west>reg-ultra:f-w-h1+f-h1-h2+f-h2-ultra-ok',
    ]);

    const antimeridianDirect = paths[1];
    expect(antimeridianDirect?.odDistanceKm).toBe(0);
    expect(antimeridianDirect?.totalFlightDistanceKm).toBe(0);
  });

  it('skips hundreds of unbridged and inactive-bridged regions in a sparse world', () => {
    const regions: RegionNode[] = [];
    const airports: AirportNode[] = [];
    const groundBridges: GroundBridge[] = [];

    for (let i = 0; i < 300; i += 1) {
      const lat = -60 + (i % 120);
      const lon = -170 + ((i * 7) % 340);
      regions.push(makeRegion(`reg-${String(i).padStart(3, '0')}`, lat, lon));
      if (i % 3 === 1) {
        airports.push(
          makeAirport(`apt-inactive-${String(i).padStart(3, '0')}`, lat, lon, { active: false }),
        );
        groundBridges.push(
          makeBridge(
            `reg-${String(i).padStart(3, '0')}`,
            `apt-inactive-${String(i).padStart(3, '0')}`,
          ),
        );
      }
    }

    airports.push(
      makeAirport('apt-active-0', -60, -170),
      makeAirport('apt-hub-pure', -59, -163),
      makeAirport('apt-active-2', -58, -156),
    );
    groundBridges.push(
      makeBridge('reg-000', 'apt-active-0', 20, 10),
      makeBridge('reg-002', 'apt-active-2', 25, 12),
    );

    const input = normalizeOrThrow({
      regions,
      airports,
      groundBridges,
      flightEdges: [
        makeFlight('f-0-h', 'air-1', 'apt-active-0', 'apt-hub-pure', {
          flightMinutes: 75,
          frequencyPerTurn: 120,
        }),
        makeFlight('f-h-2', 'air-1', 'apt-hub-pure', 'apt-active-2', {
          flightMinutes: 80,
          frequencyPerTurn: 120,
        }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    expect(paths).toHaveLength(1);
    expect(paths[0]?.originRegionId).toBe('reg-000');
    expect(paths[0]?.destinationRegionId).toBe('reg-002');
    expect(paths[0]?.stops).toBe(1);
  });

  it('is completely invariant to arbitrary input array permutations, tolerates deep-frozen input, and satisfies all path invariants', () => {
    function shuffleDeterministic<T>(
      items: readonly T[],
      seed: number,
    ): { shuffled: T[]; nextSeed: number } {
      const copy = [...items];
      let rngState = seed;
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const step = nextRandom(rngState);
        rngState = step.nextState;
        const j = Math.floor(step.value * (i + 1));
        const current = copy[i];
        const target = copy[j];
        if (current !== undefined && target !== undefined) {
          copy[i] = target;
          copy[j] = current;
        }
      }
      return { shuffled: copy, nextSeed: rngState };
    }

    function deepFreeze<T>(value: T): T {
      if (value !== null && typeof value === 'object') {
        Object.freeze(value);
        for (const child of Object.values(value)) {
          deepFreeze(child);
        }
      }
      return value;
    }

    const regions: readonly RegionNode[] = [
      makeRegion('R-ny', 40.7, -74.0),
      makeRegion('R-nj', 40.5, -74.3),
      makeRegion('R-lon', 51.5, -0.1),
      makeRegion('R-par', 48.8, 2.3),
      makeRegion('R-syd', -33.9, 151.2),
      makeRegion('R-unbridged', 35.7, 139.7),
    ];

    const airports: readonly AirportNode[] = [
      makeAirport('A-jfk', 40.64, -73.78, {
        minConnectionMinutes: 45,
        transferFrictionMinutes: 15,
      }),
      makeAirport('A-ewr', 40.69, -74.17, {
        minConnectionMinutes: 40,
        transferFrictionMinutes: 10,
      }),
      makeAirport('A-lhr', 51.47, -0.45, { minConnectionMinutes: 50, transferFrictionMinutes: 20 }),
      makeAirport('A-cdg', 49.01, 2.55, { minConnectionMinutes: 45, transferFrictionMinutes: 15 }),
      makeAirport('A-auh', 24.43, 54.65, { minConnectionMinutes: 35, transferFrictionMinutes: 10 }),
      makeAirport('A-sin', 1.36, 103.99, { minConnectionMinutes: 30, transferFrictionMinutes: 5 }),
      makeAirport('A-syd', -33.94, 151.18, {
        minConnectionMinutes: 40,
        transferFrictionMinutes: 10,
      }),
      makeAirport('A-closed', 51.5, 0.05, { active: false }),
    ];

    const groundBridges: readonly GroundBridge[] = [
      makeBridge('R-ny', 'A-jfk', 35, 18),
      makeBridge('R-ny', 'A-ewr', 40, 22),
      makeBridge('R-nj', 'A-ewr', 20, 12),
      makeBridge('R-lon', 'A-lhr', 30, 15),
      makeBridge('R-lon', 'A-closed', 15, 8),
      makeBridge('R-par', 'A-cdg', 35, 16),
      makeBridge('R-syd', 'A-syd', 25, 14),
    ];

    const alliances: readonly AllianceGroup[] = [
      { id: 'AL-atlantic', airlineIds: ['C-us', 'C-uk', 'C-eu'] },
      { id: 'AL-pacific', airlineIds: ['C-me', 'C-au'] },
    ];

    const flightEdges: readonly FlightEdge[] = [
      makeFlight('F-jfk-lhr-us', 'C-us', 'A-jfk', 'A-lhr', {
        flightMinutes: 410,
        frequencyPerTurn: 60,
      }),
      makeFlight('F-jfk-lhr-uk', 'C-uk', 'A-jfk', 'A-lhr', {
        flightMinutes: 415,
        frequencyPerTurn: 90,
      }),
      makeFlight('F-ewr-lhr-us', 'C-us', 'A-ewr', 'A-lhr', {
        flightMinutes: 420,
        frequencyPerTurn: 45,
      }),
      makeFlight('F-lhr-cdg-uk', 'C-uk', 'A-lhr', 'A-cdg', {
        flightMinutes: 65,
        frequencyPerTurn: 120,
      }),
      makeFlight('F-lhr-cdg-eu', 'C-eu', 'A-lhr', 'A-cdg', {
        flightMinutes: 70,
        frequencyPerTurn: 150,
      }),
      makeFlight('F-cdg-lhr-eu', 'C-eu', 'A-cdg', 'A-lhr', {
        flightMinutes: 68,
        frequencyPerTurn: 150,
      }),
      makeFlight('F-lhr-jfk-uk', 'C-uk', 'A-lhr', 'A-jfk', {
        flightMinutes: 445,
        frequencyPerTurn: 90,
      }),
      makeFlight('F-jfk-auh-me', 'C-me', 'A-jfk', 'A-auh', {
        flightMinutes: 760,
        frequencyPerTurn: 30,
      }),
      makeFlight('F-auh-sin-me', 'C-me', 'A-auh', 'A-sin', {
        flightMinutes: 430,
        frequencyPerTurn: 60,
      }),
      makeFlight('F-sin-syd-au', 'C-au', 'A-sin', 'A-syd', {
        flightMinutes: 470,
        frequencyPerTurn: 60,
      }),
      makeFlight('F-lhr-auh-lcc', 'C-lcc', 'A-lhr', 'A-auh', {
        flightMinutes: 415,
        frequencyPerTurn: 30,
      }),
      makeFlight('F-closed-cdg', 'C-uk', 'A-closed', 'A-cdg', {
        flightMinutes: 60,
        frequencyPerTurn: 60,
      }),
    ];

    const baselineInput = deepFreeze(
      normalizeOrThrow({
        regions,
        airports,
        groundBridges,
        flightEdges,
        alliances,
        eraConfig: {
          maxStops: 1,
          ultraRemoteDistanceKm: 9_000,
          maxCircuityRatio: 1.6,
          maxElapsedTimeRatio: 2.5,
        },
      }),
    );

    const baselinePaths = discoverPhysicalPaths(baselineInput);
    expect(baselinePaths.length).toBeGreaterThan(10);
    expect(baselinePaths.some((p) => p.stops === 0)).toBe(true);
    expect(baselinePaths.some((p) => p.stops === 1)).toBe(true);
    expect(baselinePaths.some((p) => p.stops === 2)).toBe(true);

    const activeAirportIds = new Set(airports.filter((a) => a.active).map((a) => a.id));
    const airlineAlliance = new Map<string, string>();
    for (const group of alliances) {
      for (const airlineId of group.airlineIds) {
        airlineAlliance.set(airlineId, group.id);
      }
    }

    function pathOrderKey(path: PhysicalPath): readonly string[] {
      return [
        path.originRegionId,
        path.destinationRegionId,
        path.originAirportId,
        path.destinationAirportId,
        ...path.legs.map((l) => l.flightEdgeId),
      ];
    }

    for (let idx = 0; idx < baselinePaths.length; idx += 1) {
      const path = baselinePaths[idx];
      if (path === undefined) {
        continue;
      }
      expect(path.originRegionId).not.toBe(path.destinationRegionId);
      expect(path.legs.length).toBeGreaterThanOrEqual(1);
      expect(path.legs.length).toBeLessThanOrEqual(3);
      expect(path.stops).toBe(path.legs.length - 1);

      const airportChain = [path.originAirportId, ...path.legs.map((l) => l.destinationAirportId)];
      expect(new Set(airportChain).size).toBe(airportChain.length);
      for (const airportId of airportChain) {
        expect(activeAirportIds.has(airportId)).toBe(true);
      }
      expect(path.legs[0]?.originAirportId).toBe(path.originAirportId);
      expect(path.legs[path.legs.length - 1]?.destinationAirportId).toBe(path.destinationAirportId);

      for (let legIdx = 0; legIdx < path.legs.length - 1; legIdx += 1) {
        const curr = path.legs[legIdx];
        const next = path.legs[legIdx + 1];
        expect(curr?.destinationAirportId).toBe(next?.originAirportId);
        expect(curr?.layoverMinutesAfter).toBeGreaterThanOrEqual(20);
        if (curr !== undefined && next !== undefined) {
          if (curr.airlineId === next.airlineId) {
            expect(curr.isAllianceTransferAfter).toBe(false);
          } else {
            expect(curr.isAllianceTransferAfter).toBe(true);
            expect(airlineAlliance.get(curr.airlineId)).toBeDefined();
            expect(airlineAlliance.get(curr.airlineId)).toBe(airlineAlliance.get(next.airlineId));
          }
        }
      }

      const lastLeg = path.legs[path.legs.length - 1];
      expect(lastLeg?.layoverMinutesAfter).toBe(0);
      expect(lastLeg?.isAllianceTransferAfter).toBe(false);
      expect(path.allianceTransfers).toBe(
        path.legs.filter((l) => l.isAllianceTransferAfter).length,
      );

      if (path.stops === 2) {
        expect(path.odDistanceKm).toBeGreaterThanOrEqual(9_000);
      }

      const sumFlightDist = path.legs.reduce((acc, l) => acc + l.flightDistanceKm, 0);
      expect(path.totalFlightDistanceKm).toBe(sumFlightDist);
      expect(path.totalFlightDistanceKm).toBeLessThanOrEqual(
        Math.max(path.odDistanceKm, 100) * baselineInput.eraConfig.maxCircuityRatio,
      );

      const sumAirAndLayover = path.legs.reduce(
        (acc, l) => acc + l.flightMinutes + l.layoverMinutesAfter,
        0,
      );
      expect(path.totalElapsedMinutes).toBe(
        path.originBridgeMinutes + sumAirAndLayover + path.destinationBridgeMinutes,
      );
      expect(path.totalElapsedMinutes).toBeLessThanOrEqual(
        (90 + (path.odDistanceKm / 800) * 60) * baselineInput.eraConfig.maxElapsedTimeRatio,
      );

      if (idx > 0) {
        const prev = baselinePaths[idx - 1];
        if (prev !== undefined) {
          const prevKey = pathOrderKey(prev);
          const currKey = pathOrderKey(path);
          let orderCmp = 0;
          const minLen = Math.min(prevKey.length, currKey.length);
          for (let k = 0; k < minLen; k += 1) {
            const pk = prevKey[k];
            const ck = currKey[k];
            if (pk !== undefined && ck !== undefined) {
              orderCmp = compareUtf16(pk, ck);
              if (orderCmp !== 0) {
                break;
              }
            }
          }
          if (orderCmp === 0) {
            orderCmp = prevKey.length - currKey.length;
          }
          expect(orderCmp).toBeLessThan(0);
        }
      }
    }

    let seed = normalizeSeed(20261228);
    for (let trial = 0; trial < 25; trial += 1) {
      const sRegions = shuffleDeterministic(regions, seed);
      const sAirports = shuffleDeterministic(airports, sRegions.nextSeed);
      const sBridges = shuffleDeterministic(groundBridges, sAirports.nextSeed);
      const sEdges = shuffleDeterministic(flightEdges, sBridges.nextSeed);
      const sAlliancesOuter = shuffleDeterministic(alliances, sEdges.nextSeed);
      seed = sAlliancesOuter.nextSeed;
      const sAlliances: AllianceGroup[] = [];
      for (const group of sAlliancesOuter.shuffled) {
        const sMembers = shuffleDeterministic(group.airlineIds, seed);
        seed = sMembers.nextSeed;
        sAlliances.push({ id: group.id, airlineIds: sMembers.shuffled });
      }

      const permutedInput = deepFreeze(
        normalizeOrThrow({
          regions: sRegions.shuffled,
          airports: sAirports.shuffled,
          groundBridges: sBridges.shuffled,
          flightEdges: sEdges.shuffled,
          alliances: sAlliances,
          eraConfig: baselineInput.eraConfig,
        }),
      );

      expect(discoverPhysicalPaths(permutedInput)).toEqual(baselinePaths);
    }
  });

  it('enforces minimum legal era caps (1.0) and prunes 0-stop direct flights whose offset airports exceed circuity', () => {
    const regA = makeRegion('reg-a', 0, 0);
    const regB = makeRegion('reg-b', 0, 2);
    const aptAExact = makeAirport('apt-a-exact', 0, 0);
    const aptAOffset = makeAirport('apt-a-offset', 0, -0.5);
    const aptBExact = makeAirport('apt-b-exact', 0, 2);

    const odDistanceKm = computeDistanceKm(regA, regB);
    expect(odDistanceKm).toBeGreaterThan(100);
    expect(computeDistanceKm(aptAExact, aptBExact)).toBe(odDistanceKm);
    expect(computeDistanceKm(aptAOffset, aptBExact)).toBeGreaterThan(odDistanceKm);

    const idealDirectMinutes = 90 + (odDistanceKm / 800) * 60;

    const input = normalizeOrThrow({
      regions: [regA, regB],
      airports: [aptAExact, aptAOffset, aptBExact],
      groundBridges: [
        makeBridge('reg-a', 'apt-a-exact', 15, 5),
        makeBridge('reg-a', 'apt-a-offset', 0, 0),
        makeBridge('reg-b', 'apt-b-exact', 15, 5),
      ],
      eraConfig: { maxCircuityRatio: 1, maxElapsedTimeRatio: 1 },
      flightEdges: [
        makeFlight('f-exact-ok', 'air-1', 'apt-a-exact', 'apt-b-exact', {
          flightMinutes: idealDirectMinutes - 30,
        }),
        makeFlight('f-exact-over-time', 'air-1', 'apt-a-exact', 'apt-b-exact', {
          flightMinutes: idealDirectMinutes - 30 + 1e-6,
        }),
        makeFlight('f-offset-over-circuity', 'air-1', 'apt-a-offset', 'apt-b-exact', {
          flightMinutes: 10,
        }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    expect(paths.map((p) => p.legs.map((l) => l.flightEdgeId))).toEqual([['f-exact-ok']]);
    expect(paths[0]?.totalFlightDistanceKm).toBe(odDistanceKm);
    expect(paths[0]?.totalElapsedMinutes).toBe(idealDirectMinutes);
  });

  it('filters per-destination bridge on a shared multi-region arrival airport and blocks ping-pong loops on shared conurbations', () => {
    const regOrig = makeRegion('reg-orig', 0, 0);
    const regUnder = makeRegion('reg-under', 0, 23.9);
    const regUltraOk = makeRegion('reg-ultra-ok', 0, 24);
    const regUltraSlowBridge = makeRegion('reg-ultra-slow', 0, 24);

    const aptOrig = makeAirport('apt-orig', 0, 0);
    const aptH1 = makeAirport('apt-h1', 0, 8, {
      minConnectionMinutes: 15,
      transferFrictionMinutes: 5,
    });
    const aptH2 = makeAirport('apt-h2', 0, 16, {
      minConnectionMinutes: 15,
      transferFrictionMinutes: 5,
    });
    const aptShared = makeAirport('apt-shared', 0, 24);

    const exactUltraOd = computeDistanceKm(regOrig, regUltraOk);
    const underOd = computeDistanceKm(regOrig, regUnder);
    expect(underOd).toBeLessThan(exactUltraOd);

    const maxElapsedRatio = 2;
    const maxUltraElapsed = (90 + (exactUltraOd / 800) * 60) * maxElapsedRatio;
    const layover = 15 + 5 + 20;
    const airAndLayover = 80 + layover + 80 + layover + 80;
    const originBridgeMinutes = 10;
    const okDestBridgeMinutes = maxUltraElapsed - originBridgeMinutes - airAndLayover;
    expect(okDestBridgeMinutes).toBeGreaterThan(10);

    const sharedDestInput = normalizeOrThrow({
      regions: [regOrig, regUnder, regUltraOk, regUltraSlowBridge],
      airports: [aptOrig, aptH1, aptH2, aptShared],
      groundBridges: [
        makeBridge('reg-orig', 'apt-orig', originBridgeMinutes, 5),
        makeBridge('reg-orig', 'apt-shared', 10, 5),
        makeBridge('reg-under', 'apt-shared', 10, 5),
        makeBridge('reg-ultra-ok', 'apt-shared', okDestBridgeMinutes, 5),
        makeBridge('reg-ultra-slow', 'apt-shared', okDestBridgeMinutes + 0.5, 5),
      ],
      eraConfig: {
        maxStops: 1,
        ultraRemoteDistanceKm: exactUltraOd,
        maxCircuityRatio: 1.5,
        maxElapsedTimeRatio: maxElapsedRatio,
      },
      flightEdges: [
        makeFlight('f-1', 'air-1', 'apt-orig', 'apt-h1', {
          flightMinutes: 80,
          frequencyPerTurn: 540,
        }),
        makeFlight('f-2', 'air-1', 'apt-h1', 'apt-h2', {
          flightMinutes: 80,
          frequencyPerTurn: 540,
        }),
        makeFlight('f-3', 'air-1', 'apt-h2', 'apt-shared', {
          flightMinutes: 80,
          frequencyPerTurn: 540,
        }),
      ],
    });

    const sharedDestPaths = discoverPhysicalPaths(sharedDestInput);
    expect(sharedDestPaths).toHaveLength(1);
    expect(sharedDestPaths[0]?.originRegionId).toBe('reg-orig');
    expect(sharedDestPaths[0]?.destinationRegionId).toBe('reg-ultra-ok');
    expect(sharedDestPaths[0]?.stops).toBe(2);
    expect(sharedDestPaths[0]?.totalElapsedMinutes).toBe(maxUltraElapsed);

    const regNorth = makeRegion('reg-north', 40, 0);
    const regSouth = makeRegion('reg-south', 40, 0.1);
    const apt1 = makeAirport('apt-1', 40, 0);
    const apt2 = makeAirport('apt-2', 40, 0.1);

    const conurbationInput = normalizeOrThrow({
      regions: [regNorth, regSouth],
      airports: [apt1, apt2],
      groundBridges: [
        makeBridge('reg-north', 'apt-1', 10, 5),
        makeBridge('reg-north', 'apt-2', 12, 6),
        makeBridge('reg-south', 'apt-1', 14, 7),
        makeBridge('reg-south', 'apt-2', 8, 4),
      ],
      eraConfig: { maxStops: 2, maxCircuityRatio: 3, maxElapsedTimeRatio: 3 },
      flightEdges: [
        makeFlight('f-12', 'air-1', 'apt-1', 'apt-2', {
          flightMinutes: 20,
          frequencyPerTurn: 300,
        }),
        makeFlight('f-21', 'air-1', 'apt-2', 'apt-1', {
          flightMinutes: 20,
          frequencyPerTurn: 300,
        }),
      ],
    });

    const conurbationPaths = discoverPhysicalPaths(conurbationInput);
    expect(
      conurbationPaths.map(
        (p) =>
          `${p.originRegionId}>${p.destinationRegionId}:${p.legs.map((l) => l.flightEdgeId).join('+')}`,
      ),
    ).toEqual([
      'reg-north>reg-south:f-12',
      'reg-north>reg-south:f-21',
      'reg-south>reg-north:f-12',
      'reg-south>reg-north:f-21',
    ]);
  });

  it('handles Object.prototype key identifiers without prototype collisions and orders UTF-16 surrogate pairs by code unit', () => {
    const rocketId = '\u{1F680}';
    const bmpHighId = '\uFF00';
    expect(compareUtf16(rocketId, bmpHighId)).toBe(-1);

    const regProto = makeRegion('__proto__', 40, 0);
    const regCtor = makeRegion('constructor', 40, 6);
    const regRocket = makeRegion(rocketId, 40, 12);
    const regBmpHigh = makeRegion(bmpHighId, 40, 12);

    const aptProto = makeAirport('__proto__', 40, 0);
    const aptMid = makeAirport('toString', 40, 6, {
      minConnectionMinutes: 20,
      transferFrictionMinutes: 5,
    });
    const aptDest = makeAirport('valueOf', 40, 12);

    const input = normalizeOrThrow({
      regions: [regBmpHigh, regRocket, regCtor, regProto],
      airports: [aptDest, aptMid, aptProto],
      groundBridges: [
        makeBridge('__proto__', '__proto__', 10, 5),
        makeBridge('constructor', 'toString', 10, 5),
        makeBridge(rocketId, 'valueOf', 10, 5),
        makeBridge(bmpHighId, 'valueOf', 10, 5),
      ],
      alliances: [{ id: '__proto__', airlineIds: ['hasOwnProperty', 'isPrototypeOf'] }],
      eraConfig: { maxStops: 1, maxCircuityRatio: 2, maxElapsedTimeRatio: 4 },
      flightEdges: [
        makeFlight(`${bmpHighId}-leg1`, 'toString', '__proto__', 'toString', {
          flightMinutes: 50,
          frequencyPerTurn: 180,
        }),
        makeFlight(`${rocketId}-leg1`, 'hasOwnProperty', '__proto__', 'toString', {
          flightMinutes: 50,
          frequencyPerTurn: 180,
        }),
        makeFlight('leg2-unallied-proto', 'valueOf', 'toString', 'valueOf', {
          flightMinutes: 50,
          frequencyPerTurn: 180,
        }),
        makeFlight('leg2-allied-proto', 'isPrototypeOf', 'toString', 'valueOf', {
          flightMinutes: 50,
          frequencyPerTurn: 180,
        }),
      ],
    });

    const paths = discoverPhysicalPaths(input);
    const keys = paths.map(
      (p) =>
        `${p.originRegionId}>${p.destinationRegionId}|${p.legs.map((l) => l.flightEdgeId).join('+')}|${String(p.allianceTransfers)}`,
    );

    expect(keys).toEqual([
      `__proto__>constructor|${rocketId}-leg1|0`,
      `__proto__>constructor|${bmpHighId}-leg1|0`,
      `__proto__>${rocketId}|${rocketId}-leg1+leg2-allied-proto|1`,
      `__proto__>${bmpHighId}|${rocketId}-leg1+leg2-allied-proto|1`,
      `constructor>${rocketId}|leg2-allied-proto|0`,
      `constructor>${rocketId}|leg2-unallied-proto|0`,
      `constructor>${bmpHighId}|leg2-allied-proto|0`,
      `constructor>${bmpHighId}|leg2-unallied-proto|0`,
    ]);
  });

  it('matches an unpruned brute-force specification oracle across 30 randomized multi-topology worlds', () => {
    function naivePhysicalPathsOracle(input: NormalizedDemandInput): readonly PhysicalPath[] {
      const activeAirports = new Map<string, AirportNode>();
      for (const airport of input.airports) {
        if (airport.active) {
          activeAirports.set(airport.id, airport);
        }
      }

      const airlineAlliance = new Map<string, string>();
      for (const alliance of input.alliances) {
        for (const airlineId of alliance.airlineIds) {
          airlineAlliance.set(airlineId, alliance.id);
        }
      }

      const activeBridges = input.groundBridges.filter((b) => activeAirports.has(b.airportId));
      const activeFlights = input.flightEdges.filter(
        (e) => activeAirports.has(e.originAirportId) && activeAirports.has(e.destinationAirportId),
      );

      function canTransfer(airlineA: string, airlineB: string): { ok: boolean; alliance: boolean } {
        if (airlineA === airlineB) {
          return { ok: true, alliance: false };
        }
        const alA = airlineAlliance.get(airlineA);
        const alB = airlineAlliance.get(airlineB);
        if (alA !== undefined && alA === alB) {
          return { ok: true, alliance: true };
        }
        return { ok: false, alliance: false };
      }

      const chains: (readonly FlightEdge[])[] = [];
      for (const e1 of activeFlights) {
        chains.push([e1]);
        for (const e2 of activeFlights) {
          if (e2.originAirportId !== e1.destinationAirportId) {
            continue;
          }
          if (e2.destinationAirportId === e1.originAirportId) {
            continue;
          }
          if (!canTransfer(e1.airlineId, e2.airlineId).ok) {
            continue;
          }
          chains.push([e1, e2]);
          for (const e3 of activeFlights) {
            if (e3.originAirportId !== e2.destinationAirportId) {
              continue;
            }
            if (
              e3.destinationAirportId === e1.originAirportId ||
              e3.destinationAirportId === e1.destinationAirportId
            ) {
              continue;
            }
            if (!canTransfer(e2.airlineId, e3.airlineId).ok) {
              continue;
            }
            chains.push([e1, e2, e3]);
          }
        }
      }

      const expected: PhysicalPath[] = [];
      for (const originRegion of input.regions) {
        const origBridges = activeBridges.filter((b) => b.regionId === originRegion.id);
        if (origBridges.length === 0) {
          continue;
        }
        for (const destRegion of input.regions) {
          if (destRegion.id === originRegion.id) {
            continue;
          }
          const destBridges = activeBridges.filter((b) => b.regionId === destRegion.id);
          if (destBridges.length === 0) {
            continue;
          }
          const odDistanceKm = computeDistanceKm(originRegion, destRegion);
          const maxLegs =
            input.eraConfig.maxStops === 2 || odDistanceKm >= input.eraConfig.ultraRemoteDistanceKm
              ? 3
              : 2;
          const maxDistanceKm = Math.max(odDistanceKm, 100) * input.eraConfig.maxCircuityRatio;
          const maxElapsedMinutes =
            (90 + (odDistanceKm / 800) * 60) * input.eraConfig.maxElapsedTimeRatio;

          for (const origBridge of origBridges) {
            for (const destBridge of destBridges) {
              for (const chain of chains) {
                if (chain.length > maxLegs) {
                  continue;
                }
                const firstEdge = chain[0];
                const lastEdge = chain[chain.length - 1];
                if (
                  firstEdge === undefined ||
                  lastEdge === undefined ||
                  firstEdge.originAirportId !== origBridge.airportId ||
                  lastEdge.destinationAirportId !== destBridge.airportId
                ) {
                  continue;
                }

                const legs: PhysicalPathLeg[] = [];
                let totalFlightDistanceKm = 0;
                let airAndLayoverMinutes = 0;
                let allianceTransfers = 0;

                for (let idx = 0; idx < chain.length; idx += 1) {
                  const curr = chain[idx];
                  if (curr === undefined) {
                    continue;
                  }
                  const origApt = activeAirports.get(curr.originAirportId);
                  const destApt = activeAirports.get(curr.destinationAirportId);
                  if (origApt === undefined || destApt === undefined) {
                    continue;
                  }
                  const legDist = computeDistanceKm(origApt, destApt);
                  totalFlightDistanceKm += legDist;
                  const next = chain[idx + 1];
                  let layoverMinutesAfter = 0;
                  let isAllianceTransferAfter = false;
                  if (next !== undefined) {
                    const wait = Math.min(
                      360,
                      Math.max(20, (TURN_DURATION_MINUTES / next.frequencyPerTurn) * 0.25),
                    );
                    layoverMinutesAfter =
                      destApt.minConnectionMinutes + destApt.transferFrictionMinutes + wait;
                    isAllianceTransferAfter = canTransfer(curr.airlineId, next.airlineId).alliance;
                    if (isAllianceTransferAfter) {
                      allianceTransfers += 1;
                    }
                  }
                  airAndLayoverMinutes += curr.flightMinutes + layoverMinutesAfter;
                  legs.push({
                    flightEdgeId: curr.id,
                    airlineId: curr.airlineId,
                    originAirportId: curr.originAirportId,
                    destinationAirportId: curr.destinationAirportId,
                    flightDistanceKm: legDist,
                    flightMinutes: curr.flightMinutes,
                    layoverMinutesAfter,
                    frequencyPerTurn: curr.frequencyPerTurn,
                    reliability: curr.reliability,
                    groundQuality: curr.groundQuality,
                    isAllianceTransferAfter,
                  });
                }

                if (totalFlightDistanceKm > maxDistanceKm) {
                  continue;
                }
                const totalElapsedMinutes =
                  origBridge.travelMinutes + airAndLayoverMinutes + destBridge.travelMinutes;
                if (totalElapsedMinutes > maxElapsedMinutes) {
                  continue;
                }

                expected.push({
                  originRegionId: originRegion.id,
                  destinationRegionId: destRegion.id,
                  originAirportId: origBridge.airportId,
                  destinationAirportId: destBridge.airportId,
                  originBridgeMinutes: origBridge.travelMinutes,
                  originBridgeCost: origBridge.transitCost,
                  destinationBridgeMinutes: destBridge.travelMinutes,
                  destinationBridgeCost: destBridge.transitCost,
                  odDistanceKm,
                  totalFlightDistanceKm,
                  totalElapsedMinutes,
                  stops: chain.length - 1,
                  allianceTransfers,
                  legs,
                });
              }
            }
          }
        }
      }

      expected.sort((a, b) => {
        const c1 = compareUtf16(a.originRegionId, b.originRegionId);
        if (c1 !== 0) {
          return c1;
        }
        const c2 = compareUtf16(a.destinationRegionId, b.destinationRegionId);
        if (c2 !== 0) {
          return c2;
        }
        const c3 = compareUtf16(a.originAirportId, b.originAirportId);
        if (c3 !== 0) {
          return c3;
        }
        const c4 = compareUtf16(a.destinationAirportId, b.destinationAirportId);
        if (c4 !== 0) {
          return c4;
        }
        const minLen = Math.min(a.legs.length, b.legs.length);
        for (let i = 0; i < minLen; i += 1) {
          const la = a.legs[i];
          const lb = b.legs[i];
          if (la !== undefined && lb !== undefined) {
            const lc = compareUtf16(la.flightEdgeId, lb.flightEdgeId);
            if (lc !== 0) {
              return lc;
            }
          }
        }
        return a.legs.length - b.legs.length;
      });

      return expected;
    }

    let rng = normalizeSeed(9021042);
    function randFloat(min: number, max: number): number {
      const step = nextRandom(rng);
      rng = step.nextState;
      return min + step.value * (max - min);
    }
    function randInt(minInclusive: number, maxInclusive: number): number {
      const step = nextRandom(rng);
      rng = step.nextState;
      return minInclusive + Math.floor(step.value * (maxInclusive - minInclusive + 1));
    }

    const airlines = ['al-a1', 'al-a2', 'al-b1', 'al-b2', 'al-solo'];
    const alliances: readonly AllianceGroup[] = [
      { id: 'group-1', airlineIds: ['al-a1', 'al-a2'] },
      { id: 'group-2', airlineIds: ['al-b1', 'al-b2'] },
    ];

    let totalDiscoveredAcrossTrials = 0;

    for (let trial = 0; trial < 30; trial += 1) {
      const regions: RegionNode[] = [
        makeRegion('r-antimeridian-w', 10, 180),
        makeRegion('r-antimeridian-e', 10, -180),
        makeRegion('r-remote-isolated', -55, -120),
        makeRegion('r-unbridged', 25, 45),
      ];
      for (let r = 0; r < 5; r += 1) {
        regions.push(makeRegion(`r-${String(r)}`, randFloat(-50, 60), randFloat(-150, 150)));
      }

      const airports: AirportNode[] = [
        makeAirport('apt-am-w', 10, 180, {
          minConnectionMinutes: 0,
          transferFrictionMinutes: 0,
        }),
        makeAirport('apt-am-e', 10, -180, {
          minConnectionMinutes: 20,
          transferFrictionMinutes: 10,
        }),
        makeAirport('apt-remote-iso', -55, -120),
      ];
      for (let a = 0; a < 7; a += 1) {
        const refRegion = regions[3 + (a % 5)];
        const baseLat = refRegion !== undefined ? refRegion.lat : 0;
        const baseLon = refRegion !== undefined ? refRegion.lon : 0;
        airports.push(
          makeAirport(
            `apt-${String(a)}`,
            Math.max(-85, Math.min(85, baseLat + randFloat(-2, 2))),
            Math.max(-179, Math.min(179, baseLon + randFloat(-2, 2))),
            {
              active: a !== 6,
              minConnectionMinutes: randInt(0, 45),
              transferFrictionMinutes: randInt(0, 20),
            },
          ),
        );
      }

      const seenBridgeKeys = new Set<string>();
      const groundBridges: GroundBridge[] = [];
      function addBridge(regionId: string, airportId: string, minutes: number, cost: number): void {
        const key = `${regionId}|${airportId}`;
        if (!seenBridgeKeys.has(key)) {
          seenBridgeKeys.add(key);
          groundBridges.push(makeBridge(regionId, airportId, minutes, cost));
        }
      }

      addBridge('r-antimeridian-w', 'apt-am-w', 10, 5);
      addBridge('r-antimeridian-e', 'apt-am-e', 15, 8);
      addBridge('r-remote-isolated', 'apt-remote-iso', 20, 10);

      for (let r = 0; r < 5; r += 1) {
        addBridge(`r-${String(r)}`, `apt-${String(r)}`, randInt(0, 40), randInt(0, 25));
        if (randInt(0, 2) === 0) {
          const extraApt = `apt-${String((r + 1) % 7)}`;
          addBridge(`r-${String(r)}`, extraApt, randInt(10, 50), randInt(5, 30));
        }
      }

      const flightEdges: FlightEdge[] = [];
      const flightCount = randInt(24, 34);
      for (let f = 0; f < flightCount; f += 1) {
        const origIdx = randInt(0, airports.length - 2);
        let destIdx = randInt(0, airports.length - 2);
        if (destIdx === origIdx) {
          destIdx = (origIdx + 1) % (airports.length - 1);
        }
        const origApt = airports[origIdx];
        const destApt = airports[destIdx];
        const airlineId = airlines[randInt(0, airlines.length - 1)];
        if (origApt === undefined || destApt === undefined || airlineId === undefined) {
          continue;
        }
        const approxKm = computeDistanceKm(origApt, destApt);
        const realisticMinutes = Math.max(
          15,
          Math.round(25 + (approxKm / 800) * 60 * randFloat(0.85, 1.4)),
        );
        const freqChoices = [0.5, 15, 30, 60, 150, 540, 720];
        const frequencyPerTurn = freqChoices[randInt(0, freqChoices.length - 1)] ?? 60;
        flightEdges.push(
          makeFlight(`fl-${String(trial)}-${String(f)}`, airlineId, origApt.id, destApt.id, {
            flightMinutes: realisticMinutes,
            frequencyPerTurn,
          }),
        );
      }

      const maxStops: 1 | 2 = trial % 2 === 0 ? 1 : 2;
      const ultraThresholds = [800, 3_000, 9_000, 15_000];
      const ultraRemoteDistanceKm =
        ultraThresholds[trial % ultraThresholds.length] ?? DEFAULT_ERA_CONFIG.ultraRemoteDistanceKm;

      const world = normalizeOrThrow({
        regions,
        airports,
        groundBridges,
        flightEdges,
        alliances,
        eraConfig: {
          maxStops,
          ultraRemoteDistanceKm,
          maxCircuityRatio: randFloat(1, 2.2),
          maxElapsedTimeRatio: randFloat(1, 3.2),
        },
      });

      const actual = discoverPhysicalPaths(world);
      const oracle = naivePhysicalPathsOracle(world);
      expect(actual).toEqual(oracle);
      totalDiscoveredAcrossTrials += actual.length;
    }

    expect(totalDiscoveredAcrossTrials).toBeGreaterThan(100);
  });

  it('prunes dormant regions and incurs zero extra computeDistanceKm calls', () => {
    const regOrigin = makeRegion('reg-origin', 40, 0);
    const regDest = makeRegion('reg-dest', 45, 5);
    const aptOrigin = makeAirport('apt-origin', 40, 0);
    const aptDest = makeAirport('apt-dest', 45, 5);

    const baseInput = normalizeOrThrow({
      regions: [regOrigin, regDest],
      airports: [aptOrigin, aptDest],
      groundBridges: [makeBridge('reg-origin', 'apt-origin'), makeBridge('reg-dest', 'apt-dest')],
      flightEdges: [makeFlight('f-od', 'air-1', 'apt-origin', 'apt-dest')],
    });

    const extraRegions: RegionNode[] = [];
    const extraAirports: AirportNode[] = [];
    const extraBridges: GroundBridge[] = [];
    for (let i = 0; i < 25; i += 1) {
      const regId = `reg-dormant-${String(i)}`;
      const aptId = `apt-dormant-${String(i)}`;
      extraRegions.push(makeRegion(regId, 10 + i, -30 - i));
      extraAirports.push(makeAirport(aptId, 10 + i, -30 - i));
      extraBridges.push(makeBridge(regId, aptId));
    }

    const withDormantInput = normalizeOrThrow({
      regions: [regOrigin, regDest, ...extraRegions],
      airports: [aptOrigin, aptDest, ...extraAirports],
      groundBridges: [
        makeBridge('reg-origin', 'apt-origin'),
        makeBridge('reg-dest', 'apt-dest'),
        ...extraBridges,
      ],
      flightEdges: [makeFlight('f-od', 'air-1', 'apt-origin', 'apt-dest')],
    });

    const spy = vi.spyOn(geo, 'computeDistanceKm');
    try {
      const basePaths = discoverPhysicalPaths(baseInput);
      const baseCalls = spy.mock.calls.length;

      spy.mockClear();
      const withDormantPaths = discoverPhysicalPaths(withDormantInput);
      const withDormantCalls = spy.mock.calls.length;

      expect(baseCalls).toBe(2);
      expect(withDormantCalls).toBe(baseCalls);
      expect(withDormantPaths).toEqual(basePaths);
    } finally {
      spy.mockRestore();
    }
  });

  it('prunes origin-only and destination-only regions asymmetrically while preserving reachable paths', () => {
    const regOrigA = makeRegion('reg-orig-a', 40, 0);
    const regOrigB = makeRegion('reg-orig-b', 42, -5);
    const regDestA = makeRegion('reg-dest-a', 45, 5);
    const regDestB = makeRegion('reg-dest-b', 48, 8);
    const regHub = makeRegion('reg-hub-unbridged', 43, 2);

    const aptOrigA = makeAirport('apt-orig-a', 40, 0);
    const aptOrigB = makeAirport('apt-orig-b', 42, -5);
    const aptHub = makeAirport('apt-hub', 43, 2);
    const aptDestA = makeAirport('apt-dest-a', 45, 5);
    const aptDestB = makeAirport('apt-dest-b', 48, 8);

    const input = normalizeOrThrow({
      regions: [regOrigA, regOrigB, regDestA, regDestB, regHub],
      airports: [aptOrigA, aptOrigB, aptHub, aptDestA, aptDestB],
      groundBridges: [
        makeBridge('reg-orig-a', 'apt-orig-a'),
        makeBridge('reg-orig-b', 'apt-orig-b'),
        makeBridge('reg-dest-a', 'apt-dest-a'),
        makeBridge('reg-dest-b', 'apt-dest-b'),
      ],
      flightEdges: [
        makeFlight('f-a-d1', 'air-1', 'apt-orig-a', 'apt-dest-a', { flightMinutes: 70 }),
        makeFlight('f-a-h', 'air-1', 'apt-orig-a', 'apt-hub', { flightMinutes: 40 }),
        makeFlight('f-h-d2', 'air-1', 'apt-hub', 'apt-dest-b', { flightMinutes: 45 }),
        makeFlight('f-b-d1', 'air-1', 'apt-orig-b', 'apt-dest-a', { flightMinutes: 85 }),
      ],
    });

    const spy = vi.spyOn(geo, 'computeDistanceKm');
    try {
      const paths = discoverPhysicalPaths(input);
      const distancePairs = spy.mock.calls.map(([a, b]) => ({
        latA: a.lat,
        lonA: a.lon,
        latB: b.lat,
        lonB: b.lon,
      }));

      expect(paths.map((p) => `${p.originRegionId}>${p.destinationRegionId}`)).toEqual([
        'reg-orig-a>reg-dest-a',
        'reg-orig-a>reg-dest-b',
        'reg-orig-b>reg-dest-a',
      ]);

      const origOrigCall = distancePairs.some(
        (c) =>
          (c.latA === regOrigA.lat &&
            c.lonA === regOrigA.lon &&
            c.latB === regOrigB.lat &&
            c.lonB === regOrigB.lon) ||
          (c.latA === regOrigB.lat &&
            c.lonA === regOrigB.lon &&
            c.latB === regOrigA.lat &&
            c.lonB === regOrigA.lon),
      );
      const destDestCall = distancePairs.some(
        (c) =>
          (c.latA === regDestA.lat &&
            c.lonA === regDestA.lon &&
            c.latB === regDestB.lat &&
            c.lonB === regDestB.lon) ||
          (c.latA === regDestB.lat &&
            c.lonA === regDestB.lon &&
            c.latB === regDestA.lat &&
            c.lonB === regDestA.lon),
      );
      expect(origOrigCall).toBe(false);
      expect(destDestCall).toBe(false);
      expect(distancePairs).toHaveLength(8);
    } finally {
      spy.mockRestore();
    }
  });

  it('excludes inactive airports and regions connected solely via inactive-airport edges', () => {
    const regOnlyToInactive = makeRegion('reg-only-to-inactive', 10, 10);
    const regOnlyFromInactive = makeRegion('reg-only-from-inactive', 20, 20);
    const regInactive = makeRegion('reg-inactive', 30, 30);

    const aptActiveOut = makeAirport('apt-active-out', 10, 10);
    const aptActiveIn = makeAirport('apt-active-in', 20, 20);
    const aptInactive = makeAirport('apt-inactive', 30, 30, { active: false });

    const input = normalizeOrThrow({
      regions: [regOnlyToInactive, regOnlyFromInactive, regInactive],
      airports: [aptActiveOut, aptActiveIn, aptInactive],
      groundBridges: [
        makeBridge('reg-only-to-inactive', 'apt-active-out'),
        makeBridge('reg-only-from-inactive', 'apt-active-in'),
        makeBridge('reg-inactive', 'apt-inactive'),
      ],
      flightEdges: [
        makeFlight('f-to-inactive', 'air-1', 'apt-active-out', 'apt-inactive'),
        makeFlight('f-from-inactive', 'air-1', 'apt-inactive', 'apt-active-in'),
      ],
    });

    const spy = vi.spyOn(geo, 'computeDistanceKm');
    try {
      const paths = discoverPhysicalPaths(input);
      expect(paths).toEqual([]);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('short-circuits a self-loop region bridged to both origin and destination airports without OD distance calls', () => {
    const regSelf = makeRegion('reg-self', 40, 0);
    const aptOut = makeAirport('apt-out', 40, 0);
    const aptIn = makeAirport('apt-in', 41, 1);

    const input = normalizeOrThrow({
      regions: [regSelf],
      airports: [aptOut, aptIn],
      groundBridges: [makeBridge('reg-self', 'apt-out'), makeBridge('reg-self', 'apt-in')],
      flightEdges: [makeFlight('f-self', 'air-1', 'apt-out', 'apt-in', { flightMinutes: 45 })],
    });

    const spy = vi.spyOn(geo, 'computeDistanceKm');
    try {
      const paths = discoverPhysicalPaths(input);
      expect(paths).toEqual([]);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('handles multi-airport catchments with dormant siblings and unlocks 2-stop ultra-remote paths via unbridged hubs', () => {
    const regOrig = makeRegion('reg-orig', 0, 0);
    const regDest = makeRegion('reg-dest', 0, 90);
    const regDormant = makeRegion('reg-dormant', 20, -40);
    const regHubUnbridged = makeRegion('reg-hub-unbridged', 0, 30);

    const aptOrigActive = makeAirport('apt-orig-active', 0, 0);
    const aptOrigDormant = makeAirport('apt-orig-dormant', 0.2, 0.2);
    const aptHub1 = makeAirport('apt-hub-1', 0, 30, {
      minConnectionMinutes: 20,
      transferFrictionMinutes: 0,
    });
    const aptHub2 = makeAirport('apt-hub-2', 0, 60, {
      minConnectionMinutes: 20,
      transferFrictionMinutes: 0,
    });
    const aptDestActive = makeAirport('apt-dest-active', 0, 90);
    const aptDestDormant = makeAirport('apt-dest-dormant', 0.2, 90.2);
    const aptDormantOnly = makeAirport('apt-dormant-only', 20, -40);

    const input = normalizeOrThrow({
      regions: [regOrig, regDest, regDormant, regHubUnbridged],
      airports: [
        aptOrigActive,
        aptOrigDormant,
        aptHub1,
        aptHub2,
        aptDestActive,
        aptDestDormant,
        aptDormantOnly,
      ],
      groundBridges: [
        makeBridge('reg-orig', 'apt-orig-active'),
        makeBridge('reg-orig', 'apt-orig-dormant'),
        makeBridge('reg-dest', 'apt-dest-active'),
        makeBridge('reg-dest', 'apt-dest-dormant'),
        makeBridge('reg-dormant', 'apt-dormant-only'),
      ],
      eraConfig: { maxStops: 1, ultraRemoteDistanceKm: 9_000 },
      flightEdges: [
        makeFlight('f-1', 'air-1', 'apt-orig-active', 'apt-hub-1', {
          flightMinutes: 225,
          frequencyPerTurn: 180,
        }),
        makeFlight('f-2', 'air-1', 'apt-hub-1', 'apt-hub-2', {
          flightMinutes: 225,
          frequencyPerTurn: 180,
        }),
        makeFlight('f-3', 'air-1', 'apt-hub-2', 'apt-dest-active', {
          flightMinutes: 225,
          frequencyPerTurn: 180,
        }),
      ],
    });

    const spy = vi.spyOn(geo, 'computeDistanceKm');
    try {
      const paths = discoverPhysicalPaths(input);
      expect(paths).toHaveLength(1);
      expect(paths[0]?.originRegionId).toBe('reg-orig');
      expect(paths[0]?.destinationRegionId).toBe('reg-dest');
      expect(paths[0]?.originAirportId).toBe('apt-orig-active');
      expect(paths[0]?.destinationAirportId).toBe('apt-dest-active');
      expect(paths[0]?.stops).toBe(2);
      expect(spy).toHaveBeenCalledTimes(4);
    } finally {
      spy.mockRestore();
    }
  });

  it('serves a region bridged to separate incoming-only and outgoing-only airports in both directions', () => {
    const regSplit = makeRegion('reg-split', 40, 0);
    const regOther = makeRegion('reg-other', 45, 5);

    const aptSplitOut = makeAirport('apt-split-out', 40, 0);
    const aptSplitIn = makeAirport('apt-split-in', 40.3, 0.3);
    const aptOther = makeAirport('apt-other', 45, 5);
    const aptDormant = makeAirport('apt-dormant', -10, -10);
    const regDormant = makeRegion('reg-dormant', -10, -10);

    const input = normalizeOrThrow({
      regions: [regSplit, regOther, regDormant],
      airports: [aptSplitOut, aptSplitIn, aptOther, aptDormant],
      groundBridges: [
        makeBridge('reg-split', 'apt-split-out'),
        makeBridge('reg-split', 'apt-split-in'),
        makeBridge('reg-other', 'apt-other'),
        makeBridge('reg-dormant', 'apt-dormant'),
      ],
      flightEdges: [
        makeFlight('f-out', 'air-1', 'apt-split-out', 'apt-other', { flightMinutes: 70 }),
        makeFlight('f-in', 'air-1', 'apt-other', 'apt-split-in', { flightMinutes: 70 }),
      ],
    });

    const spy = vi.spyOn(geo, 'computeDistanceKm');
    try {
      const paths = discoverPhysicalPaths(input);
      expect(
        paths.map(
          (p) =>
            `${p.originRegionId}>${p.destinationRegionId}|${p.originAirportId}>${p.destinationAirportId}`,
        ),
      ).toEqual([
        'reg-other>reg-split|apt-other>apt-split-in',
        'reg-split>reg-other|apt-split-out>apt-other',
      ]);
      expect(spy).toHaveBeenCalledTimes(3);
    } finally {
      spy.mockRestore();
    }
  });
});
