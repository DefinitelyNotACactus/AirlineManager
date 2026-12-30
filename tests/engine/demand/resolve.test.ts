import { describe, expect, it } from 'vitest';
import { computeOdPotentialDemand, computeOdPotentialTotal } from '@/engine/demand/potential';
import {
  CABIN_RANK,
  compareUtf16,
  resolveDemandTurn,
  type AirportNode,
  type DemandEngineInput,
  type FlightEdge,
  type GroundBridge,
  type RegionNode,
} from '@/engine/index';

function makeRegion(
  id: string,
  lat: number,
  lon: number,
  overrides?: Partial<RegionNode>,
): RegionNode {
  return {
    id,
    lat,
    lon,
    population: 4_000_000,
    gdpPerCapita: 45_000,
    tourismAppeal: 0.7,
    businessIndex: 0.75,
    seasonalityFactor: 1,
    ...overrides,
  };
}

function makeAirport(
  id: string,
  lat: number,
  lon: number,
  overrides?: Partial<AirportNode>,
): AirportNode {
  return {
    id,
    lat,
    lon,
    active: true,
    minConnectionMinutes: 45,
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

function makeEdge(
  id: string,
  airlineId: string,
  originAirportId: string,
  destinationAirportId: string,
  overrides?: Partial<FlightEdge>,
): FlightEdge {
  return {
    id,
    airlineId,
    originAirportId,
    destinationAirportId,
    frequencyPerTurn: 30,
    flightMinutes: 180,
    reliability: 0.94,
    groundQuality: 0.8,
    cabins: [
      { cabin: 'economy', seatsOffered: 2_000, fare: 180, quality: 0.7 },
      { cabin: 'business', seatsOffered: 400, fare: 620, quality: 0.9 },
    ],
    ...overrides,
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      const record = value as Record<string, unknown>;
      deepFreeze(record[key]);
    }
  }
  return value;
}

describe('resolveDemandTurn', () => {
  it('returns calm validation errors without mutating input', () => {
    const badInput: DemandEngineInput = {
      regions: [makeRegion('reg-a', 95, 0)],
      airports: [],
      groundBridges: [],
      flightEdges: [],
    };
    const frozen = deepFreeze(badInput);
    const result = resolveDemandTurn(frozen);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message.length).toBeGreaterThan(0);
      expect(result.message).not.toMatch(/stack|exception|error:/i);
    }
  });

  it('resolves an empty world cleanly with zero diagnostics', () => {
    const result = resolveDemandTurn({
      regions: [],
      airports: [],
      groundBridges: [],
      flightEdges: [],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.snapshot.flightCabins).toEqual([]);
    expect(result.snapshot.odMarkets).toEqual([]);
    expect(result.snapshot.regionAirlines).toEqual([]);
    expect(result.snapshot.diagnostics).toEqual({
      totalSystemPotentialDemand: 0,
      reachablePotentialDemand: 0,
      evaluatedOdPairs: 0,
      reachablePaths: 0,
      candidateItineraries: 0,
      iterationsRun: 0,
      residualSpill: 0,
      totalBoardedTrips: 0,
      totalDoNotFlyDemand: 0,
    });
  });

  it('assembles sorted, JSON-serializable snapshots with exact breakdowns and revenue', () => {
    const input: DemandEngineInput = {
      regions: [makeRegion('reg-b', 48.85, 2.35), makeRegion('reg-a', 40.71, -74.0)],
      airports: [makeAirport('CDG', 49.0, 2.55), makeAirport('JFK', 40.64, -73.78)],
      groundBridges: [makeBridge('reg-a', 'JFK'), makeBridge('reg-b', 'CDG')],
      flightEdges: [
        makeEdge('edge-ba', 'air-z', 'CDG', 'JFK', {
          flightMinutes: 480,
          cabins: [
            { cabin: 'first', seatsOffered: 200, fare: 2_800, quality: 0.96 },
            { cabin: 'economy', seatsOffered: 3_000, fare: 380, quality: 0.72 },
            { cabin: 'business', seatsOffered: 600, fare: 1_500, quality: 0.9 },
          ],
        }),
        makeEdge('edge-ab', 'air-a', 'JFK', 'CDG', {
          flightMinutes: 420,
          cabins: [
            { cabin: 'business', seatsOffered: 600, fare: 1_450, quality: 0.9 },
            { cabin: 'economy', seatsOffered: 3_000, fare: 360, quality: 0.74 },
            { cabin: 'premium_economy', seatsOffered: 500, fare: 760, quality: 0.82 },
          ],
        }),
        makeEdge('edge-ab-z', 'air-z', 'JFK', 'CDG', {
          flightMinutes: 430,
          cabins: [{ cabin: 'economy', seatsOffered: 2_500, fare: 340, quality: 0.68 }],
        }),
        makeEdge('edge-ba-a', 'air-a', 'CDG', 'JFK', {
          flightMinutes: 470,
          cabins: [
            { cabin: 'economy', seatsOffered: 3_000, fare: 360, quality: 0.74 },
            { cabin: 'business', seatsOffered: 600, fare: 1_450, quality: 0.9 },
          ],
        }),
      ],
      brandMemories: [
        { airlineId: 'air-a', regionId: 'reg-a', awareness: 0.95, reputation: 0.8, ffpLockIn: 0.6 },
        { airlineId: 'air-z', regionId: 'reg-b', awareness: 0.9, reputation: 0.75, ffpLockIn: 0.5 },
        {
          airlineId: 'ghost-air',
          regionId: 'reg-a',
          awareness: 0.4,
          reputation: 0.5,
          ffpLockIn: 0.1,
        },
      ],
    };

    const frozen = deepFreeze(input);
    const firstRun = resolveDemandTurn(frozen);
    const secondRun = resolveDemandTurn(frozen);

    expect(firstRun).toEqual(secondRun);
    expect(firstRun.ok).toBe(true);
    if (!firstRun.ok) {
      return;
    }

    const { snapshot } = firstRun;
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);

    for (let i = 1; i < snapshot.flightCabins.length; i += 1) {
      const prev = snapshot.flightCabins[i - 1];
      const curr = snapshot.flightCabins[i];
      if (prev !== undefined && curr !== undefined) {
        const edgeCmp = compareUtf16(prev.flightEdgeId, curr.flightEdgeId);
        expect(edgeCmp <= 0).toBe(true);
        if (edgeCmp === 0) {
          expect(CABIN_RANK[prev.cabin]).toBeLessThan(CABIN_RANK[curr.cabin]);
        }
      }
    }

    const edgeFareByKey = new Map<string, number>();
    for (const edge of input.flightEdges) {
      for (const offer of edge.cabins) {
        edgeFareByKey.set(`${edge.id}:${offer.cabin}`, offer.fare);
      }
    }

    for (const fc of snapshot.flightCabins) {
      expect(fc.passengersBoarded).toBeGreaterThanOrEqual(0);
      expect(fc.passengersBoarded).toBeLessThanOrEqual(fc.seatsOffered);
      expect(Number.isInteger(fc.passengersBoarded)).toBe(true);
      expect(fc.localPassengers + fc.connectingPassengers).toBe(fc.passengersBoarded);
      expect(fc.roundTripPassengers + fc.oneWayPassengers).toBe(fc.passengersBoarded);
      expect(
        fc.passengersBySegment.budget +
          fc.passengersBySegment.leisure +
          fc.passengersBySegment.business +
          fc.passengersBySegment.first,
      ).toBe(fc.passengersBoarded);
      expect(fc.loadFactor).toBeCloseTo(fc.passengersBoarded / fc.seatsOffered, 12);
      expect(fc.loadFactor).toBeGreaterThanOrEqual(0);
      expect(fc.loadFactor).toBeLessThanOrEqual(1);
      const fare = edgeFareByKey.get(`${fc.flightEdgeId}:${fc.cabin}`) ?? 0;
      expect(fc.revenue).toBe(fc.passengersBoarded * fare);
      expect(Number.isSafeInteger(fc.revenue)).toBe(true);
      expect(fc.spilledDemand).toBeGreaterThanOrEqual(0);
    }

    expect(snapshot.odMarkets.map((m) => `${m.originRegionId}>${m.destinationRegionId}`)).toEqual([
      'reg-a>reg-b',
      'reg-b>reg-a',
    ]);

    for (const od of snapshot.odMarkets) {
      expect(od.boardedDemand).toBeLessThanOrEqual(od.potentialDemand);
      expect(od.doNotFlyDemand).toBeCloseTo(od.potentialDemand - od.boardedDemand, 9);
      const segBoarded =
        od.bySegment.budget.boardedDemand +
        od.bySegment.leisure.boardedDemand +
        od.bySegment.business.boardedDemand +
        od.bySegment.first.boardedDemand;
      expect(segBoarded).toBe(od.boardedDemand);
      expect(od.directShare + od.connectingShare).toBeCloseTo(od.boardedDemand > 0 ? 1 : 0, 12);
      const shareSum = od.airlineShares.reduce((sum, entry) => sum + entry.marketShare, 0);
      expect(shareSum).toBeCloseTo(od.boardedDemand > 0 ? 1 : 0, 12);
    }

    const ghostEntry = snapshot.regionAirlines.find(
      (entry) => entry.regionId === 'reg-a' && entry.airlineId === 'ghost-air',
    );
    expect(ghostEntry).toEqual({
      regionId: 'reg-a',
      airlineId: 'ghost-air',
      originPassengersBoarded: 0,
      marketShare: 0,
      awareness: 0.4,
      reputation: 0.5,
      ffpLockIn: 0.1,
    });

    const diag = snapshot.diagnostics;
    expect(diag.evaluatedOdPairs).toBe(2);
    expect(diag.reachablePotentialDemand).toBeCloseTo(diag.totalSystemPotentialDemand, 9);
    expect(diag.reachablePotentialDemand).toBeCloseTo(
      diag.totalBoardedTrips + diag.totalDoNotFlyDemand,
      9,
    );
  });

  it('keeps inactive-airport flight cabins at zero boarded and absent from odMarkets', () => {
    const result = resolveDemandTurn({
      regions: [makeRegion('reg-a', 40, -74), makeRegion('reg-b', 41, -87)],
      airports: [makeAirport('AAA', 40, -74, { active: false }), makeAirport('BBB', 41, -87)],
      groundBridges: [makeBridge('reg-a', 'AAA'), makeBridge('reg-b', 'BBB')],
      flightEdges: [makeEdge('edge-inactive', 'air-a', 'AAA', 'BBB')],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.snapshot.odMarkets).toEqual([]);
    expect(result.snapshot.flightCabins).toHaveLength(2);
    for (const fc of result.snapshot.flightCabins) {
      expect(fc.passengersBoarded).toBe(0);
      expect(fc.localPassengers).toBe(0);
      expect(fc.connectingPassengers).toBe(0);
      expect(fc.roundTripPassengers).toBe(0);
      expect(fc.oneWayPassengers).toBe(0);
      expect(fc.loadFactor).toBe(0);
      expect(fc.revenue).toBe(0);
      expect(fc.spilledDemand).toBe(0);
    }
    expect(result.snapshot.diagnostics.totalSystemPotentialDemand).toBeGreaterThan(0);
    expect(result.snapshot.diagnostics.reachablePotentialDemand).toBe(0);
    expect(result.snapshot.diagnostics.iterationsRun).toBe(0);
  });

  it('classifies local outbound and connecting return legs accurately on mixed round trips', () => {
    const result = resolveDemandTurn({
      regions: [makeRegion('reg-a', 40, -80), makeRegion('reg-b', 40, -70)],
      airports: [
        makeAirport('AAA', 40, -80),
        makeAirport('HUB', 41, -75),
        makeAirport('BBB', 40, -70),
      ],
      groundBridges: [makeBridge('reg-a', 'AAA'), makeBridge('reg-b', 'BBB')],
      flightEdges: [
        makeEdge('out-direct', 'air-a', 'AAA', 'BBB', {
          frequencyPerTurn: 120,
          flightMinutes: 110,
          cabins: [{ cabin: 'economy', seatsOffered: 20_000, fare: 150, quality: 0.75 }],
        }),
        makeEdge('ret-leg-1', 'air-a', 'BBB', 'HUB', {
          frequencyPerTurn: 120,
          flightMinutes: 70,
          cabins: [{ cabin: 'economy', seatsOffered: 20_000, fare: 90, quality: 0.75 }],
        }),
        makeEdge('ret-leg-2', 'air-a', 'HUB', 'AAA', {
          frequencyPerTurn: 120,
          flightMinutes: 70,
          cabins: [{ cabin: 'economy', seatsOffered: 20_000, fare: 90, quality: 0.75 }],
        }),
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const outCabin = result.snapshot.flightCabins.find((fc) => fc.flightEdgeId === 'out-direct');
    const ret1Cabin = result.snapshot.flightCabins.find((fc) => fc.flightEdgeId === 'ret-leg-1');
    const ret2Cabin = result.snapshot.flightCabins.find((fc) => fc.flightEdgeId === 'ret-leg-2');

    expect(outCabin).toBeDefined();
    expect(ret1Cabin).toBeDefined();
    expect(ret2Cabin).toBeDefined();
    if (outCabin === undefined || ret1Cabin === undefined || ret2Cabin === undefined) {
      return;
    }

    expect(outCabin.localPassengers).toBe(outCabin.passengersBoarded);
    expect(outCabin.connectingPassengers).toBe(0);
    expect(outCabin.roundTripPassengers).toBeGreaterThan(0);

    expect(ret1Cabin.localPassengers).toBe(0);
    expect(ret1Cabin.connectingPassengers).toBe(ret1Cabin.passengersBoarded);
    expect(ret2Cabin.localPassengers).toBe(0);
    expect(ret2Cabin.connectingPassengers).toBe(ret2Cabin.passengersBoarded);
    expect(ret1Cabin.roundTripPassengers).toBe(ret2Cabin.roundTripPassengers);
    expect(outCabin.roundTripPassengers).toBe(ret1Cabin.roundTripPassengers);
  });

  it('handles unboarded OD markets with zero shares and safe Object.prototype IDs', () => {
    const result = resolveDemandTurn({
      regions: [makeRegion('__proto__', 40, -74), makeRegion('constructor', 41, -87)],
      airports: [makeAirport('toString', 40, -74), makeAirport('hasOwnProperty', 41, -87)],
      groundBridges: [
        makeBridge('__proto__', 'toString'),
        makeBridge('constructor', 'hasOwnProperty'),
      ],
      flightEdges: [
        makeEdge('__proto__', 'constructor', 'toString', 'hasOwnProperty', {
          cabins: [{ cabin: 'economy', seatsOffered: 1_000, fare: 1_000_000, quality: 0.5 }],
        }),
        makeEdge('valueOf', 'constructor', 'hasOwnProperty', 'toString', {
          cabins: [{ cabin: 'economy', seatsOffered: 1_000, fare: 1_000_000, quality: 0.5 }],
        }),
      ],
      brandMemories: [
        {
          airlineId: 'constructor',
          regionId: '__proto__',
          awareness: 0.8,
          reputation: 0.6,
          ffpLockIn: 0.2,
        },
        {
          airlineId: 'toString',
          regionId: 'constructor',
          awareness: 0.5,
          reputation: 0.5,
          ffpLockIn: 0,
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    for (const od of result.snapshot.odMarkets) {
      expect(od.boardedDemand).toBe(0);
      expect(od.directShare).toBe(0);
      expect(od.connectingShare).toBe(0);
      expect(od.airlineShares).toEqual([
        { airlineId: 'constructor', boardedDemand: 0, marketShare: 0 },
      ]);
      expect(od.spilledDemand).toBe(0);
    }

    expect(result.snapshot.regionAirlines).toHaveLength(2);
    for (const entry of result.snapshot.regionAirlines) {
      expect(entry.originPassengersBoarded).toBe(0);
      expect(entry.marketShare).toBe(0);
    }
    expect(JSON.parse(JSON.stringify(result.snapshot))).toEqual(result.snapshot);
  });

  it('includes explicit railCompetitionFactor when provided in affinities', () => {
    const baseInput: DemandEngineInput = {
      regions: [makeRegion('reg-a', 48.85, 2.35), makeRegion('reg-b', 51.5, -0.12)],
      airports: [makeAirport('PAR', 49.0, 2.55), makeAirport('LON', 51.47, -0.45)],
      groundBridges: [makeBridge('reg-a', 'PAR'), makeBridge('reg-b', 'LON')],
      flightEdges: [
        makeEdge('par-lon', 'air-a', 'PAR', 'LON', {
          flightMinutes: 75,
          cabins: [{ cabin: 'economy', seatsOffered: 20_000, fare: 140, quality: 0.75 }],
        }),
        makeEdge('lon-par', 'air-a', 'LON', 'PAR', {
          flightMinutes: 75,
          cabins: [{ cabin: 'economy', seatsOffered: 20_000, fare: 140, quality: 0.75 }],
        }),
      ],
    };

    const withHighRail = resolveDemandTurn({
      ...baseInput,
      affinities: [
        {
          regionAId: 'reg-a',
          regionBId: 'reg-b',
          affinityMultiplier: 1,
          railCompetitionFactor: 0.9,
        },
      ],
    });
    const withZeroRail = resolveDemandTurn({
      ...baseInput,
      affinities: [
        {
          regionAId: 'reg-a',
          regionBId: 'reg-b',
          affinityMultiplier: 1,
          railCompetitionFactor: 0,
        },
      ],
    });

    expect(withHighRail.ok && withZeroRail.ok).toBe(true);
    if (!withHighRail.ok || !withZeroRail.ok) {
      return;
    }

    expect(withZeroRail.snapshot.diagnostics.totalBoardedTrips).toBeGreaterThan(
      withHighRail.snapshot.diagnostics.totalBoardedTrips,
    );
  });

  it('populates default brand memory for unrecorded active airlines and reports constrained OD spill', () => {
    const result = resolveDemandTurn({
      regions: [
        makeRegion('reg-a', 40.71, -74.0, { population: 8_000_000 }),
        makeRegion('reg-b', 41.88, -87.63, { population: 8_000_000 }),
      ],
      airports: [makeAirport('JFK', 40.64, -73.78), makeAirport('ORD', 41.97, -87.9)],
      groundBridges: [makeBridge('reg-a', 'JFK'), makeBridge('reg-b', 'ORD')],
      flightEdges: [
        makeEdge('tight-ab', 'air-untracked', 'JFK', 'ORD', {
          cabins: [{ cabin: 'economy', seatsOffered: 200, fare: 150, quality: 0.75 }],
        }),
        makeEdge('tight-ba', 'air-untracked', 'ORD', 'JFK', {
          cabins: [{ cabin: 'economy', seatsOffered: 200, fare: 150, quality: 0.75 }],
        }),
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const regAEntry = result.snapshot.regionAirlines.find(
      (entry) => entry.regionId === 'reg-a' && entry.airlineId === 'air-untracked',
    );
    expect(regAEntry).toBeDefined();
    expect(regAEntry?.awareness).toBe(1);
    expect(regAEntry?.reputation).toBe(0.5);
    expect(regAEntry?.ffpLockIn).toBe(0);
    expect(regAEntry?.marketShare).toBe(1);

    const abMarket = result.snapshot.odMarkets.find(
      (m) => m.originRegionId === 'reg-a' && m.destinationRegionId === 'reg-b',
    );
    expect(abMarket).toBeDefined();
    if (abMarket === undefined) {
      return;
    }
    expect(abMarket.spilledDemand).toBeGreaterThan(0);
    const segmentSpillSum =
      abMarket.bySegment.budget.spilledDemand +
      abMarket.bySegment.leisure.spilledDemand +
      abMarket.bySegment.business.spilledDemand +
      abMarket.bySegment.first.spilledDemand;
    expect(abMarket.spilledDemand).toBeCloseTo(segmentSpillSum, 9);
  });

  it('is bit-exact permutation-invariant across all input collections and affinity orientations', () => {
    const canonical: DemandEngineInput = {
      regions: [
        makeRegion('REG-Z', 40.71, -74.0, { population: 6_000_000 }),
        makeRegion('reg-a', 41.88, -87.63, { population: 5_000_000 }),
        makeRegion('reg-m', 33.75, -84.39, { population: 4_500_000 }),
        makeRegion('reg-isolated', -33.86, 151.21, { population: 3_000_000 }),
      ],
      affinities: [
        {
          regionAId: 'REG-Z',
          regionBId: 'reg-a',
          affinityMultiplier: 1.25,
          railCompetitionFactor: 0.15,
          oneWayShareOverride: 0.25,
        },
        {
          regionAId: 'reg-a',
          regionBId: 'reg-m',
          affinityMultiplier: 1.1,
        },
      ],
      airports: [
        makeAirport('JFK', 40.64, -73.78),
        makeAirport('ORD', 41.97, -87.9),
        makeAirport('ATL', 33.64, -84.43),
        makeAirport('HUB', 38.85, -77.04),
      ],
      groundBridges: [
        makeBridge('REG-Z', 'JFK', 35, 18),
        makeBridge('reg-a', 'ORD', 30, 14),
        makeBridge('reg-m', 'ATL', 25, 12),
      ],
      flightEdges: [
        makeEdge('EDGE-Z', 'AIR-Z', 'JFK', 'ORD', {
          cabins: [
            { cabin: 'economy', seatsOffered: 350, fare: 165, quality: 0.74 },
            { cabin: 'business', seatsOffered: 90, fare: 540, quality: 0.9 },
            { cabin: 'first', seatsOffered: 30, fare: 1_200, quality: 0.96 },
          ],
        }),
        makeEdge('edge-a', 'AIR-Z', 'ORD', 'JFK', {
          cabins: [
            { cabin: 'first', seatsOffered: 30, fare: 1_200, quality: 0.96 },
            { cabin: 'business', seatsOffered: 90, fare: 540, quality: 0.9 },
            { cabin: 'economy', seatsOffered: 350, fare: 165, quality: 0.74 },
          ],
        }),
        makeEdge('hub-1', 'air-a', 'JFK', 'HUB', {
          flightMinutes: 75,
          cabins: [
            { cabin: 'economy', seatsOffered: 600, fare: 95, quality: 0.72 },
            { cabin: 'premium_economy', seatsOffered: 150, fare: 190, quality: 0.8 },
          ],
        }),
        makeEdge('hub-2', 'air-partner', 'HUB', 'ATL', {
          flightMinutes: 105,
          cabins: [{ cabin: 'economy', seatsOffered: 500, fare: 110, quality: 0.72 }],
        }),
        makeEdge('hub-3', 'air-partner', 'ATL', 'HUB', {
          flightMinutes: 105,
          cabins: [{ cabin: 'economy', seatsOffered: 500, fare: 110, quality: 0.72 }],
        }),
        makeEdge('hub-4', 'air-a', 'HUB', 'JFK', {
          flightMinutes: 75,
          cabins: [{ cabin: 'economy', seatsOffered: 600, fare: 95, quality: 0.72 }],
        }),
        makeEdge('ord-atl', 'air-partner', 'ORD', 'ATL', {
          flightMinutes: 115,
          cabins: [{ cabin: 'economy', seatsOffered: 900, fare: 140, quality: 0.75 }],
        }),
      ],
      brandMemories: [
        { airlineId: 'AIR-Z', regionId: 'REG-Z', awareness: 0.9, reputation: 0.8, ffpLockIn: 0.5 },
        { airlineId: 'air-a', regionId: 'REG-Z', awareness: 0.85, reputation: 0.7, ffpLockIn: 0.3 },
        {
          airlineId: 'air-partner',
          regionId: 'reg-a',
          awareness: 0.8,
          reputation: 0.75,
          ffpLockIn: 0.25,
        },
      ],
      alliances: [
        { id: 'ALLIANCE-B', airlineIds: ['AIR-Z'] },
        { id: 'alliance-a', airlineIds: ['air-a', 'air-partner'] },
      ],
      eraConfig: {
        maxSpilloverIterations: 2,
      },
    };

    const shuffled: DemandEngineInput = {
      regions: [...canonical.regions].reverse(),
      affinities: [...(canonical.affinities ?? [])].reverse().map((affinity) => ({
        ...affinity,
        regionAId: affinity.regionBId,
        regionBId: affinity.regionAId,
      })),
      airports: [...canonical.airports].reverse(),
      groundBridges: [...canonical.groundBridges].reverse(),
      flightEdges: [...canonical.flightEdges].reverse().map((edge) => ({
        ...edge,
        cabins: [...edge.cabins].reverse(),
      })),
      brandMemories: [...(canonical.brandMemories ?? [])].reverse(),
      alliances: [...(canonical.alliances ?? [])].reverse().map((alliance) => ({
        ...alliance,
        airlineIds: [...alliance.airlineIds].reverse(),
      })),
      eraConfig: {
        maxSpilloverIterations: 2,
      },
    };

    const first = resolveDemandTurn(deepFreeze(canonical));
    const second = resolveDemandTurn(deepFreeze(shuffled));

    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    if (!first.ok) {
      return;
    }

    const { snapshot } = first;
    expect(snapshot.flightCabins[0]?.flightEdgeId).toBe('EDGE-Z');
    expect(snapshot.odMarkets[0]?.originRegionId).toBe('REG-Z');
    expect(snapshot.regionAirlines[0]?.regionId).toBe('REG-Z');
    expect(snapshot.regionAirlines[0]?.airlineId).toBe('AIR-Z');
    expect(snapshot.regionAirlines[1]?.regionId).toBe('REG-Z');
    expect(snapshot.regionAirlines[1]?.airlineId).toBe('air-a');
  });

  it('attributes alliance connecting trips to primaryAirlineId while boarding partner legs and retaining zero-boarded OD candidates', () => {
    const result = resolveDemandTurn({
      regions: [makeRegion('reg-a', 40, -80), makeRegion('reg-b', 40, -70)],
      airports: [
        makeAirport('AAA', 40, -80),
        makeAirport('HUB', 40.5, -75),
        makeAirport('BBB', 40, -70),
      ],
      groundBridges: [makeBridge('reg-a', 'AAA'), makeBridge('reg-b', 'BBB')],
      flightEdges: [
        makeEdge('leg-1', 'air-primary', 'AAA', 'HUB', {
          frequencyPerTurn: 90,
          flightMinutes: 70,
          cabins: [{ cabin: 'economy', seatsOffered: 15_000, fare: 85, quality: 0.78 }],
        }),
        makeEdge('leg-2', 'air-partner', 'HUB', 'BBB', {
          frequencyPerTurn: 90,
          flightMinutes: 70,
          cabins: [{ cabin: 'economy', seatsOffered: 15_000, fare: 90, quality: 0.78 }],
        }),
        makeEdge('rival-gouge', 'AIR-RIVAL', 'AAA', 'BBB', {
          frequencyPerTurn: 5,
          flightMinutes: 130,
          cabins: [{ cabin: 'economy', seatsOffered: 5_000, fare: 950_000, quality: 0.2 }],
        }),
      ],
      alliances: [{ id: 'sky', airlineIds: ['air-primary', 'air-partner'] }],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const { snapshot } = result;
    const partnerCabin = snapshot.flightCabins.find((fc) => fc.flightEdgeId === 'leg-2');
    const primaryCabin = snapshot.flightCabins.find((fc) => fc.flightEdgeId === 'leg-1');
    const rivalCabin = snapshot.flightCabins.find((fc) => fc.flightEdgeId === 'rival-gouge');

    expect(primaryCabin?.passengersBoarded).toBeGreaterThan(0);
    expect(partnerCabin?.passengersBoarded).toBe(primaryCabin?.passengersBoarded);
    expect(partnerCabin?.connectingPassengers).toBe(partnerCabin?.passengersBoarded);
    expect(partnerCabin?.localPassengers).toBe(0);
    expect(partnerCabin?.oneWayPassengers).toBe(partnerCabin?.passengersBoarded);
    expect(partnerCabin?.roundTripPassengers).toBe(0);
    expect(partnerCabin?.revenue).toBe((partnerCabin?.passengersBoarded ?? 0) * 90);
    expect(rivalCabin?.passengersBoarded).toBe(0);

    expect(snapshot.odMarkets).toHaveLength(1);
    const od = snapshot.odMarkets[0];
    expect(od).toBeDefined();
    if (od === undefined) {
      return;
    }

    expect(od.boardedDemand).toBe(primaryCabin?.passengersBoarded);
    expect(od.directShare).toBe(0);
    expect(od.connectingShare).toBe(1);
    expect(od.spilledDemand).toBe(0);
    expect(od.bySegment.budget.spilledDemand).toBe(0);
    expect(od.bySegment.leisure.spilledDemand).toBe(0);
    expect(od.bySegment.business.spilledDemand).toBe(0);
    expect(od.bySegment.first.spilledDemand).toBe(0);
    expect(od.airlineShares).toEqual([
      { airlineId: 'AIR-RIVAL', boardedDemand: 0, marketShare: 0 },
      { airlineId: 'air-primary', boardedDemand: od.boardedDemand, marketShare: 1 },
    ]);

    expect(snapshot.regionAirlines).toEqual([
      {
        regionId: 'reg-a',
        airlineId: 'air-primary',
        originPassengersBoarded: od.boardedDemand,
        marketShare: 1,
        awareness: 1,
        reputation: 0.5,
        ffpLockIn: 0,
      },
    ]);

    expect(snapshot.diagnostics.reachablePotentialDemand).toBeLessThan(
      snapshot.diagnostics.totalSystemPotentialDemand,
    );
    expect(snapshot.diagnostics.reachablePotentialDemand).toBeCloseTo(
      snapshot.diagnostics.totalBoardedTrips + snapshot.diagnostics.totalDoNotFlyDemand,
      9,
    );
  });

  it('absorbs post-iteration residual spill into doNotFlyDemand and boards Object.prototype IDs safely', () => {
    const result = resolveDemandTurn({
      regions: [
        makeRegion('__proto__', 40.71, -74.0, { population: 12_000_000 }),
        makeRegion('constructor', 41.88, -87.63, { population: 12_000_000 }),
      ],
      airports: [makeAirport('toString', 40.64, -73.78), makeAirport('valueOf', 41.97, -87.9)],
      groundBridges: [makeBridge('__proto__', 'toString'), makeBridge('constructor', 'valueOf')],
      flightEdges: [
        makeEdge('__proto__', 'constructor', 'toString', 'valueOf', {
          cabins: [{ cabin: 'economy', seatsOffered: 50, fare: 110, quality: 0.8 }],
        }),
        makeEdge('hasOwnProperty', 'toString', 'toString', 'valueOf', {
          cabins: [{ cabin: 'economy', seatsOffered: 10_000, fare: 150, quality: 0.75 }],
        }),
      ],
      eraConfig: {
        maxSpilloverIterations: 1,
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const { snapshot } = result;
    expect(snapshot.diagnostics.iterationsRun).toBe(1);
    expect(snapshot.diagnostics.residualSpill).toBeGreaterThan(0);
    expect(snapshot.diagnostics.totalBoardedTrips).toBeGreaterThan(50);
    expect(snapshot.diagnostics.reachablePotentialDemand).toBeCloseTo(
      snapshot.diagnostics.totalBoardedTrips + snapshot.diagnostics.totalDoNotFlyDemand,
      9,
    );

    const tightCabin = snapshot.flightCabins.find((fc) => fc.flightEdgeId === '__proto__');
    expect(tightCabin?.passengersBoarded).toBe(50);
    expect(tightCabin?.spilledDemand).toBeGreaterThan(0);

    expect(snapshot.regionAirlines).toHaveLength(2);
    const shareSum = snapshot.regionAirlines.reduce((sum, entry) => sum + entry.marketShare, 0);
    expect(shareSum).toBeCloseTo(1, 12);
    for (const entry of snapshot.regionAirlines) {
      expect(entry.awareness).toBe(1);
      expect(entry.reputation).toBe(0.5);
      expect(entry.ffpLockIn).toBe(0);
      expect(entry.originPassengersBoarded).toBeGreaterThan(0);
    }

    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  });

  it('resolves a synthetic 400-region, 1,200-airport, 200-edge world cleanly', () => {
    const regionCount = 400;
    const airportsPerRegion = 3;
    const servedRegionCount = 30;
    const dualAirportServedRegions = 15;
    const unbridgedTailRegions = 50;
    const targetEdgeCount = 200;

    const regions: RegionNode[] = [];
    const airports: AirportNode[] = [];
    const groundBridges: GroundBridge[] = [];
    const activeAirportIds: string[] = [];

    for (let r = 0; r < regionCount; r += 1) {
      const lat = -55 + ((r * 37) % 111);
      const lon = -175 + ((r * 73) % 350);
      const regionId = `reg-${String(r).padStart(3, '0')}`;
      regions.push(
        makeRegion(regionId, lat, lon, {
          population: 1_500_000 + (r % 10) * 500_000,
          gdpPerCapita: 20_000 + (r % 8) * 6_000,
          tourismAppeal: 0.35 + (r % 7) * 0.08,
          businessIndex: 0.3 + (r % 9) * 0.07,
        }),
      );

      for (let slot = 0; slot < airportsPerRegion; slot += 1) {
        const aIdx = r * airportsPerRegion + slot;
        const airportId = `AP${String(aIdx).padStart(4, '0')}`;
        const isActive =
          r < servedRegionCount && (slot === 0 || (slot === 1 && r < dualAirportServedRegions));
        airports.push(
          makeAirport(airportId, lat + slot * 0.15, lon + slot * 0.15, {
            active: isActive,
            minConnectionMinutes: 45,
            transferFrictionMinutes: 15,
          }),
        );
        if (isActive) {
          activeAirportIds.push(airportId);
        }
        if (r < regionCount - unbridgedTailRegions) {
          groundBridges.push(makeBridge(regionId, airportId, 25 + slot * 15, 12 + slot * 8));
        }
      }
    }

    const activeCount = activeAirportIds.length;
    const hubCount = 4;
    const flightEdges: FlightEdge[] = [];
    const seenDirectedPairs = new Set<string>();
    const addEdgeIfNew = (originIdx: number, destIdx: number, airlineId: string): void => {
      if (flightEdges.length >= targetEdgeCount || originIdx === destIdx) {
        return;
      }
      const originId = activeAirportIds[originIdx];
      const destId = activeAirportIds[destIdx];
      if (originId === undefined || destId === undefined) {
        return;
      }
      const pairKey = `${airlineId}:${originId}>${destId}`;
      if (seenDirectedPairs.has(pairKey)) {
        return;
      }
      seenDirectedPairs.add(pairKey);
      const edgeIdx = flightEdges.length;
      flightEdges.push(
        makeEdge(`edge-${String(edgeIdx).padStart(3, '0')}`, airlineId, originId, destId, {
          frequencyPerTurn: 28,
          flightMinutes: 140 + (edgeIdx % 6) * 40,
          cabins: [
            {
              cabin: 'economy',
              seatsOffered: 1_200,
              fare: 190 + (edgeIdx % 5) * 35,
              quality: 0.72,
            },
            {
              cabin: 'business',
              seatsOffered: 240,
              fare: 640 + (edgeIdx % 5) * 90,
              quality: 0.88,
            },
          ],
        }),
      );
    };

    for (let h1 = 0; h1 < hubCount; h1 += 1) {
      for (let h2 = 0; h2 < hubCount; h2 += 1) {
        addEdgeIfNew(h1, h2, 'air-00');
        addEdgeIfNew(h1, h2, 'air-01');
      }
    }
    for (let a = hubCount; a < activeCount; a += 1) {
      const hubA = a % hubCount;
      const airlineId = a % 2 === 0 ? 'air-00' : 'air-01';
      addEdgeIfNew(hubA, a, airlineId);
      addEdgeIfNew(a, hubA, airlineId);
    }
    let step = 1;
    let cursor = 0;
    while (flightEdges.length < targetEdgeCount) {
      const originIdx = cursor % activeCount;
      const destIdx = (originIdx + step) % activeCount;
      cursor += 1;
      if (cursor % activeCount === 0) {
        step += 1;
      }
      addEdgeIfNew(originIdx, destIdx, flightEdges.length % 2 === 0 ? 'air-00' : 'air-01');
    }

    expect(regions).toHaveLength(400);
    expect(airports).toHaveLength(1_200);
    expect(activeAirportIds).toHaveLength(45);
    expect(flightEdges).toHaveLength(200);

    const result = resolveDemandTurn({
      regions,
      airports,
      groundBridges,
      flightEdges,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const { diagnostics } = result.snapshot;
    expect(diagnostics.totalSystemPotentialDemand).toBeGreaterThanOrEqual(
      diagnostics.reachablePotentialDemand,
    );
    expect(diagnostics.reachablePotentialDemand).toBeCloseTo(
      diagnostics.totalBoardedTrips + diagnostics.totalDoNotFlyDemand,
      6,
    );
    expect(diagnostics.evaluatedOdPairs).toBeGreaterThan(0);
    expect(diagnostics.evaluatedOdPairs).toBeLessThanOrEqual(
      servedRegionCount * (servedRegionCount - 1),
    );

    const sampleOrigin = regions[0];
    const sampleDest = regions[399];
    expect(sampleOrigin).toBeDefined();
    expect(sampleDest).toBeDefined();
    if (sampleOrigin !== undefined && sampleDest !== undefined) {
      expect(computeOdPotentialTotal(sampleOrigin, sampleDest)).toBe(
        computeOdPotentialDemand(sampleOrigin, sampleDest).totalDemand,
      );
      const sampleAffinity = {
        regionAId: sampleOrigin.id,
        regionBId: sampleDest.id,
        affinityMultiplier: 1.35,
      };
      expect(computeOdPotentialTotal(sampleOrigin, sampleDest, sampleAffinity)).toBe(
        computeOdPotentialDemand(sampleOrigin, sampleDest, sampleAffinity).totalDemand,
      );
    }
  });

  it('preserves exact totalSystemPotentialDemand with affinities on unreachable pairs', () => {
    const regions: RegionNode[] = [
      makeRegion('reg-c', 51.5, -0.12, { population: 5_000_000 }),
      makeRegion('reg-a', 40.71, -74.0, { population: 6_000_000 }),
      makeRegion('reg-d', 35.68, 139.69, { population: 7_000_000 }),
      makeRegion('reg-b', 48.85, 2.35, { population: 4_000_000 }),
    ];
    const affinities = [
      { regionAId: 'reg-c', regionBId: 'reg-a', affinityMultiplier: 2.5 },
      { regionAId: 'reg-d', regionBId: 'reg-b', affinityMultiplier: 0.25 },
    ];
    const input: DemandEngineInput = {
      regions,
      affinities,
      airports: [makeAirport('JFK', 40.64, -73.78), makeAirport('CDG', 49.0, 2.55)],
      groundBridges: [makeBridge('reg-a', 'JFK'), makeBridge('reg-b', 'CDG')],
      flightEdges: [
        makeEdge('jfk-cdg', 'air-a', 'JFK', 'CDG', {
          flightMinutes: 420,
          cabins: [{ cabin: 'economy', seatsOffered: 2_000, fare: 360, quality: 0.75 }],
        }),
      ],
    };
    const reversedAffinitiesInput: DemandEngineInput = {
      ...input,
      affinities: affinities.map((affinity) => ({
        ...affinity,
        regionAId: affinity.regionBId,
        regionBId: affinity.regionAId,
      })),
    };

    const sortedRegions = [...regions].sort((a, b) => compareUtf16(a.id, b.id));
    let expectedTotal = 0;
    for (const origin of sortedRegions) {
      for (const destination of sortedRegions) {
        if (origin.id === destination.id) {
          continue;
        }
        const affinity = affinities.find(
          (entry) =>
            (entry.regionAId === origin.id && entry.regionBId === destination.id) ||
            (entry.regionAId === destination.id && entry.regionBId === origin.id),
        );
        expectedTotal += computeOdPotentialDemand(origin, destination, affinity).totalDemand;
      }
    }

    const first = resolveDemandTurn(deepFreeze(input));
    const second = resolveDemandTurn(deepFreeze(reversedAffinitiesInput));

    expect(first.ok).toBe(true);
    expect(second).toEqual(first);
    if (!first.ok) {
      return;
    }

    expect(first.snapshot.diagnostics.evaluatedOdPairs).toBe(1);
    expect(first.snapshot.diagnostics.reachablePotentialDemand).toBeLessThan(
      first.snapshot.diagnostics.totalSystemPotentialDemand,
    );
    expect(first.snapshot.diagnostics.totalSystemPotentialDemand).toBe(expectedTotal);
  });
});
