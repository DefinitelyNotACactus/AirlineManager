import { describe, expect, it } from 'vitest';
import {
  buildCandidateItineraries,
  CABIN_CLASSES,
  CABIN_RANK,
  compareUtf16,
  DEFAULT_ERA_CONFIG,
  discoverPhysicalPaths,
  MAX_CANDIDATES_PER_CARRIER_CABIN,
  nextRandom,
  normalizeSeed,
  validateDemandInput,
} from '@/engine/index';
import type {
  AirportNode,
  AllianceGroup,
  CabinClass,
  CabinOffer,
  CandidateItinerary,
  DemandEngineInput,
  FlightEdge,
  GroundBridge,
  NormalizedDemandInput,
  OdCandidateSet,
  PhysicalPath,
  PhysicalPathLeg,
  RegionNode,
  SelectedLegCabin,
} from '@/engine/index';

function makeLeg(
  overrides: Partial<PhysicalPathLeg> & { readonly flightEdgeId: string },
): PhysicalPathLeg {
  return {
    airlineId: 'AA',
    originAirportId: 'JFK',
    destinationAirportId: 'LHR',
    flightDistanceKm: 1000,
    flightMinutes: 120,
    layoverMinutesAfter: 0,
    frequencyPerTurn: 30,
    reliability: 0.9,
    groundQuality: 0.8,
    isAllianceTransferAfter: false,
    ...overrides,
  };
}

function makePath(
  overrides: Partial<PhysicalPath> & { readonly legs: readonly PhysicalPathLeg[] },
): PhysicalPath {
  const firstLeg = overrides.legs[0];
  const lastLeg = overrides.legs[overrides.legs.length - 1];
  const totalFlightDistanceKm = overrides.legs.reduce((sum, leg) => sum + leg.flightDistanceKm, 0);
  const flightMinutes = overrides.legs.reduce(
    (sum, leg) => sum + leg.flightMinutes + leg.layoverMinutesAfter,
    0,
  );
  const originBridgeMinutes = overrides.originBridgeMinutes ?? 30;
  const destinationBridgeMinutes = overrides.destinationBridgeMinutes ?? 25;

  return {
    originRegionId: 'R1',
    destinationRegionId: 'R2',
    originAirportId: firstLeg?.originAirportId ?? 'JFK',
    destinationAirportId: lastLeg?.destinationAirportId ?? 'LHR',
    originBridgeMinutes,
    originBridgeCost: 20,
    destinationBridgeMinutes,
    destinationBridgeCost: 15,
    odDistanceKm: totalFlightDistanceKm,
    totalFlightDistanceKm,
    totalElapsedMinutes: originBridgeMinutes + flightMinutes + destinationBridgeMinutes,
    stops: Math.max(0, overrides.legs.length - 1),
    allianceTransfers: overrides.legs.filter((leg) => leg.isAllianceTransferAfter).length,
    ...overrides,
  };
}

function makeEdge(
  overrides: Partial<FlightEdge> & {
    readonly id: string;
    readonly cabins: readonly CabinOffer[];
  },
): FlightEdge {
  return {
    airlineId: 'AA',
    originAirportId: 'JFK',
    destinationAirportId: 'LHR',
    frequencyPerTurn: 30,
    flightMinutes: 120,
    reliability: 0.9,
    groundQuality: 0.8,
    ...overrides,
  };
}

function makeInput(
  flightEdges: readonly FlightEdge[],
  alliances: readonly AllianceGroup[] = [],
): NormalizedDemandInput {
  return {
    regions: [],
    affinities: [],
    airports: [],
    groundBridges: [],
    flightEdges,
    brandMemories: [],
    alliances,
    eraConfig: DEFAULT_ERA_CONFIG,
  };
}

describe('buildCandidateItineraries', () => {
  it('returns an empty array when given no physical paths', () => {
    const input = makeInput([]);
    expect(buildCandidateItineraries([], input)).toEqual([]);
  });

  it('safely skips paths with empty legs, missing edges, or empty cabin offers', () => {
    const emptyLegsPath = makePath({ legs: [] });
    const missingEdgePath = makePath({ legs: [makeLeg({ flightEdgeId: 'MISSING' })] });
    const emptyCabinsEdge = makeEdge({ id: 'EMPTY', cabins: [] });
    const emptyCabinsPath = makePath({ legs: [makeLeg({ flightEdgeId: 'EMPTY' })] });
    const validEdge = makeEdge({
      id: 'E1',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 150, quality: 0.6 }],
    });
    const validPath = makePath({ legs: [makeLeg({ flightEdgeId: 'E1' })] });

    const result = buildCandidateItineraries(
      [emptyLegsPath, missingEdgePath, emptyCabinsPath, validPath],
      makeInput([emptyCabinsEdge, validEdge]),
    );

    expect(result).toHaveLength(1);
    expect(result[0]?.oneWay).toHaveLength(1);
    expect(result[0]?.oneWay[0]?.itineraryKey).toBe('one_way|R1>R2|economy|E1:economy|');
  });

  it('collapses single-cabin and higher-only cabin legs via canonical tier selection', () => {
    const econOnly = makeEdge({
      id: 'E1',
      cabins: [{ cabin: 'economy', seatsOffered: 200, fare: 120, quality: 0.5 }],
    });
    const premiumOnly = makeEdge({
      id: 'E2',
      originAirportId: 'LGA',
      destinationAirportId: 'LGW',
      cabins: [
        { cabin: 'first', seatsOffered: 20, fare: 1200, quality: 0.95 },
        { cabin: 'business', seatsOffered: 40, fare: 700, quality: 0.85 },
      ],
    });
    const twoCabin = makeEdge({
      id: 'E3',
      originAirportId: 'EWR',
      destinationAirportId: 'STN',
      cabins: [
        { cabin: 'business', seatsOffered: 40, fare: 500, quality: 0.9 },
        { cabin: 'economy', seatsOffered: 150, fare: 100, quality: 0.6 },
      ],
    });

    const result = buildCandidateItineraries(
      [
        makePath({ legs: [makeLeg({ flightEdgeId: 'E1' })] }),
        makePath({
          legs: [
            makeLeg({ flightEdgeId: 'E2', originAirportId: 'LGA', destinationAirportId: 'LGW' }),
          ],
        }),
        makePath({
          legs: [
            makeLeg({ flightEdgeId: 'E3', originAirportId: 'EWR', destinationAirportId: 'STN' }),
          ],
        }),
      ],
      makeInput([econOnly, premiumOnly, twoCabin]),
    );

    expect(result).toHaveLength(1);
    const oneWay = result[0]?.oneWay ?? [];
    expect(oneWay.map((c) => c.itineraryKey)).toEqual([
      'one_way|R1>R2|business|E3:business|',
      'one_way|R1>R2|economy|E1:economy|',
      'one_way|R1>R2|economy|E2:business|',
      'one_way|R1>R2|economy|E3:economy|',
      'one_way|R1>R2|first|E2:first|',
    ]);

    const e2Lowest = oneWay.find((c) => c.itineraryKey === 'one_way|R1>R2|economy|E2:business|');
    expect(e2Lowest?.outboundLegs[0]?.cabin).toBe('business');
    expect(e2Lowest?.effectiveCabinRank).toBe(CABIN_RANK.business);
    expect(e2Lowest?.cabinQuality).toBeCloseTo(0.85, 10);
  });

  it('computes exact sum-of-legs fares and distance-weighted multi-leg metrics', () => {
    const leg1Edge = makeEdge({
      id: 'L1',
      originAirportId: 'A',
      destinationAirportId: 'H',
      airlineId: 'AA',
      frequencyPerTurn: 40,
      flightMinutes: 60,
      reliability: 0.9,
      groundQuality: 0.5,
      cabins: [
        { cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.4 },
        { cabin: 'business', seatsOffered: 20, fare: 400, quality: 0.8 },
      ],
    });
    const leg2Edge = makeEdge({
      id: 'L2',
      originAirportId: 'H',
      destinationAirportId: 'B',
      airlineId: 'AL',
      frequencyPerTurn: 15,
      flightMinutes: 180,
      reliability: 0.8,
      groundQuality: 0.9,
      cabins: [
        { cabin: 'economy', seatsOffered: 100, fare: 200, quality: 0.5 },
        { cabin: 'premium_economy', seatsOffered: 30, fare: 350, quality: 0.6 },
      ],
    });

    const path = makePath({
      originBridgeMinutes: 30,
      originBridgeCost: 25,
      destinationBridgeMinutes: 20,
      destinationBridgeCost: 15,
      legs: [
        makeLeg({
          flightEdgeId: 'L1',
          airlineId: 'AA',
          originAirportId: 'A',
          destinationAirportId: 'H',
          flightDistanceKm: 1000,
          flightMinutes: 60,
          layoverMinutesAfter: 45,
          frequencyPerTurn: 40,
          reliability: 0.9,
          groundQuality: 0.5,
          isAllianceTransferAfter: true,
        }),
        makeLeg({
          flightEdgeId: 'L2',
          airlineId: 'AL',
          originAirportId: 'H',
          destinationAirportId: 'B',
          flightDistanceKm: 3000,
          flightMinutes: 180,
          layoverMinutesAfter: 0,
          frequencyPerTurn: 15,
          reliability: 0.8,
          groundQuality: 0.9,
          isAllianceTransferAfter: false,
        }),
      ],
    });

    const result = buildCandidateItineraries(
      [path],
      makeInput([leg1Edge, leg2Edge], [{ id: 'STAR', airlineIds: ['AA', 'AL'] }]),
    );

    const biz = result[0]?.oneWay.find(
      (c) => c.itineraryKey === 'one_way|R1>R2|business|L1:business>L2:premium_economy|',
    );
    expect(biz).toBeDefined();
    expect(biz?.airFare).toBe(750);
    expect(biz?.totalCost).toBe(790);
    expect(biz?.elapsedMinutes).toBe(335);
    expect(biz?.isNonStop).toBe(false);
    expect(biz?.outboundStops).toBe(1);
    expect(biz?.returnStops).toBe(0);
    expect(biz?.averageStops).toBe(1);
    expect(biz?.allianceTransfers).toBe(1);
    expect(biz?.effectiveFrequency).toBe(15);
    expect(biz?.reliability).toBeCloseTo(0.72, 10);
    expect(biz?.cabinQuality).toBeCloseTo((1000 * 0.8 + 3000 * 0.6) / 4000, 10);
    expect(biz?.effectiveCabinRank).toBeCloseTo(
      (1000 * CABIN_RANK.business + 3000 * CABIN_RANK.premium_economy) / 4000,
      10,
    );
    expect(biz?.groundQuality).toBeCloseTo((1000 * 0.5 + 3000 * 0.9) / 4000, 10);
    expect(biz?.outboundGroundAccessMinutes).toBe(50);
    expect(biz?.returnGroundAccessMinutes).toBe(0);
    expect(biz?.baseDisutility).toBeCloseTo(790 / 200 + 335 / 120 + 0.75 + 0.4, 10);
  });

  it('weights co-located zero-distance airports safely without NaN', () => {
    const leg1Edge = makeEdge({
      id: 'C1',
      originAirportId: 'A1',
      destinationAirportId: 'A2',
      groundQuality: 0.4,
      cabins: [{ cabin: 'economy', seatsOffered: 50, fare: 80, quality: 0.2 }],
    });
    const leg2Edge = makeEdge({
      id: 'C2',
      originAirportId: 'A2',
      destinationAirportId: 'A3',
      groundQuality: 0.8,
      cabins: [{ cabin: 'business', seatsOffered: 50, fare: 240, quality: 0.9 }],
    });

    const path = makePath({
      legs: [
        makeLeg({
          flightEdgeId: 'C1',
          originAirportId: 'A1',
          destinationAirportId: 'A2',
          flightDistanceKm: 0,
          groundQuality: 0.4,
        }),
        makeLeg({
          flightEdgeId: 'C2',
          originAirportId: 'A2',
          destinationAirportId: 'A3',
          flightDistanceKm: 0,
          groundQuality: 0.8,
        }),
      ],
    });

    const result = buildCandidateItineraries([path], makeInput([leg1Edge, leg2Edge]));
    const cand = result[0]?.oneWay[0];
    expect(cand).toBeDefined();
    expect(Number.isFinite(cand?.cabinQuality)).toBe(true);
    expect(cand?.cabinQuality).toBeCloseTo(0.55, 10);
    expect(cand?.effectiveCabinRank).toBeCloseTo(1, 10);
    expect(cand?.groundQuality).toBeCloseTo(0.6, 10);
  });

  it('pairs asymmetric outbound business and all-economy return before deduplication', () => {
    const outEdge = makeEdge({
      id: 'OUT',
      originAirportId: 'JFK',
      destinationAirportId: 'LHR',
      frequencyPerTurn: 30,
      reliability: 0.81,
      groundQuality: 0.7,
      cabins: [
        { cabin: 'economy', seatsOffered: 100, fare: 200, quality: 0.5 },
        { cabin: 'business', seatsOffered: 20, fare: 600, quality: 0.9 },
      ],
    });
    const retEdge = makeEdge({
      id: 'RET',
      originAirportId: 'LHR',
      destinationAirportId: 'JFK',
      frequencyPerTurn: 20,
      reliability: 1.0,
      groundQuality: 0.9,
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 250, quality: 0.6 }],
    });

    const outPath = makePath({
      originRegionId: 'R1',
      destinationRegionId: 'R2',
      originBridgeMinutes: 30,
      originBridgeCost: 20,
      destinationBridgeMinutes: 25,
      destinationBridgeCost: 15,
      legs: [
        makeLeg({
          flightEdgeId: 'OUT',
          flightDistanceKm: 1000,
          flightMinutes: 100,
          frequencyPerTurn: 30,
          reliability: 0.81,
          groundQuality: 0.7,
        }),
      ],
    });
    const retPath = makePath({
      originRegionId: 'R2',
      destinationRegionId: 'R1',
      originBridgeMinutes: 15,
      originBridgeCost: 10,
      destinationBridgeMinutes: 35,
      destinationBridgeCost: 20,
      legs: [
        makeLeg({
          flightEdgeId: 'RET',
          originAirportId: 'LHR',
          destinationAirportId: 'JFK',
          flightDistanceKm: 3000,
          flightMinutes: 140,
          frequencyPerTurn: 20,
          reliability: 1.0,
          groundQuality: 0.9,
        }),
      ],
    });

    const result = buildCandidateItineraries([outPath, retPath], makeInput([outEdge, retEdge]));
    const r1r2 = result.find((s) => s.originRegionId === 'R1' && s.destinationRegionId === 'R2');
    const r2r1 = result.find((s) => s.originRegionId === 'R2' && s.destinationRegionId === 'R1');

    expect(r1r2?.roundTrip.map((c) => c.itineraryKey)).toEqual([
      'round_trip|R1>R2|business|OUT:business|RET:economy',
      'round_trip|R1>R2|economy|OUT:economy|RET:economy',
    ]);
    expect(r2r1?.roundTrip.map((c) => c.itineraryKey)).toEqual([
      'round_trip|R2>R1|business|RET:economy|OUT:business',
      'round_trip|R2>R1|economy|RET:economy|OUT:economy',
    ]);

    const mixedRt = r1r2?.roundTrip[0];
    expect(mixedRt?.airFare).toBe(850);
    expect(mixedRt?.totalCost).toBe(915);
    expect(mixedRt?.elapsedMinutes).toBe(345);
    expect(mixedRt?.isNonStop).toBe(true);
    expect(mixedRt?.outboundStops).toBe(0);
    expect(mixedRt?.returnStops).toBe(0);
    expect(mixedRt?.averageStops).toBe(0);
    expect(mixedRt?.allianceTransfers).toBe(0);
    expect(mixedRt?.effectiveFrequency).toBe(20);
    expect(mixedRt?.reliability).toBeCloseTo(Math.sqrt(0.81 * 1.0), 10);
    expect(mixedRt?.cabinQuality).toBeCloseTo((1000 * 0.9 + 3000 * 0.6) / 4000, 10);
    expect(mixedRt?.effectiveCabinRank).toBeCloseTo(
      (1000 * CABIN_RANK.business + 3000 * CABIN_RANK.economy) / 4000,
      10,
    );
    expect(mixedRt?.groundQuality).toBeCloseTo((1000 * 0.7 + 3000 * 0.9) / 4000, 10);
    expect(mixedRt?.outboundGroundAccessMinutes).toBe(55);
    expect(mixedRt?.returnGroundAccessMinutes).toBe(50);
    expect(mixedRt?.baseDisutility).toBeCloseTo(915 / 200 + 345 / 120, 10);
  });

  it('enforces same-airline or alliance compatibility and excludes one-way-only carriers', () => {
    const outAA = makeEdge({
      id: 'OUT_AA',
      airlineId: 'AA',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 200, quality: 0.6 }],
    });
    const retAlliance = makeEdge({
      id: 'RET_AL',
      airlineId: 'AL',
      originAirportId: 'LHR',
      destinationAirportId: 'JFK',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 220, quality: 0.6 }],
    });
    const outMixed = makeEdge({
      id: 'OUT_MX1',
      airlineId: 'M1',
      originAirportId: 'JFK',
      destinationAirportId: 'HUB',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.5 }],
    });
    const outMixed2 = makeEdge({
      id: 'OUT_MX2',
      airlineId: 'M1',
      originAirportId: 'HUB',
      destinationAirportId: 'LHR',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.5 }],
    });
    const retMixed1 = makeEdge({
      id: 'RET_MX1',
      airlineId: 'M1',
      originAirportId: 'LHR',
      destinationAirportId: 'HUB',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.5 }],
    });
    const retMixed2 = makeEdge({
      id: 'RET_MX2',
      airlineId: 'UNREL',
      originAirportId: 'HUB',
      destinationAirportId: 'JFK',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 50, quality: 0.5 }],
    });
    const oneWayOnly = makeEdge({
      id: 'OW_ONLY',
      airlineId: 'OW',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 90, quality: 0.5 }],
    });

    const paths: readonly PhysicalPath[] = [
      makePath({
        originRegionId: 'R1',
        destinationRegionId: 'R2',
        legs: [makeLeg({ flightEdgeId: 'OUT_AA', airlineId: 'AA' })],
      }),
      makePath({
        originRegionId: 'R2',
        destinationRegionId: 'R1',
        legs: [
          makeLeg({
            flightEdgeId: 'RET_AL',
            airlineId: 'AL',
            originAirportId: 'LHR',
            destinationAirportId: 'JFK',
          }),
        ],
      }),
      makePath({
        originRegionId: 'R1',
        destinationRegionId: 'R2',
        legs: [
          makeLeg({
            flightEdgeId: 'OUT_MX1',
            airlineId: 'M1',
            originAirportId: 'JFK',
            destinationAirportId: 'HUB',
            flightDistanceKm: 500,
          }),
          makeLeg({
            flightEdgeId: 'OUT_MX2',
            airlineId: 'M1',
            originAirportId: 'HUB',
            destinationAirportId: 'LHR',
            flightDistanceKm: 500,
          }),
        ],
      }),
      makePath({
        originRegionId: 'R2',
        destinationRegionId: 'R1',
        legs: [
          makeLeg({
            flightEdgeId: 'RET_MX1',
            airlineId: 'M1',
            originAirportId: 'LHR',
            destinationAirportId: 'HUB',
            flightDistanceKm: 500,
          }),
          makeLeg({
            flightEdgeId: 'RET_MX2',
            airlineId: 'UNREL',
            originAirportId: 'HUB',
            destinationAirportId: 'JFK',
            flightDistanceKm: 500,
          }),
        ],
      }),
      makePath({
        originRegionId: 'R1',
        destinationRegionId: 'R2',
        legs: [makeLeg({ flightEdgeId: 'OW_ONLY', airlineId: 'OW' })],
      }),
    ];

    const result = buildCandidateItineraries(
      paths,
      makeInput(
        [outAA, retAlliance, outMixed, outMixed2, retMixed1, retMixed2, oneWayOnly],
        [{ id: 'SKY', airlineIds: ['AA', 'AL'] }],
      ),
    );
    const r1r2 = result.find((s) => s.originRegionId === 'R1' && s.destinationRegionId === 'R2');

    expect(r1r2?.oneWay.map((c) => c.primaryAirlineId).sort()).toEqual(['AA', 'M1', 'OW']);
    expect(r1r2?.roundTrip.map((c) => c.itineraryKey)).toEqual([
      'round_trip|R1>R2|economy|OUT_AA:economy|RET_AL:economy',
    ]);
  });

  it('rejects round-trip pairing that reuses a flight edge and falls back to a disjoint edge', () => {
    const sharedEdge = makeEdge({
      id: 'SHARED',
      airlineId: 'AA',
      originAirportId: 'X',
      destinationAirportId: 'Y',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.7 }],
    });
    const disjointReturn = makeEdge({
      id: 'DISJOINT',
      airlineId: 'AA',
      originAirportId: 'Y',
      destinationAirportId: 'X',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 180, quality: 0.7 }],
    });

    const outPath = makePath({
      originRegionId: 'R1',
      destinationRegionId: 'R2',
      legs: [
        makeLeg({
          flightEdgeId: 'SHARED',
          airlineId: 'AA',
          originAirportId: 'X',
          destinationAirportId: 'Y',
        }),
      ],
    });
    const overlappingRetPath = makePath({
      originRegionId: 'R2',
      destinationRegionId: 'R1',
      legs: [
        makeLeg({
          flightEdgeId: 'SHARED',
          airlineId: 'AA',
          originAirportId: 'X',
          destinationAirportId: 'Y',
        }),
      ],
    });
    const disjointRetPath = makePath({
      originRegionId: 'R2',
      destinationRegionId: 'R1',
      legs: [
        makeLeg({
          flightEdgeId: 'DISJOINT',
          airlineId: 'AA',
          originAirportId: 'Y',
          destinationAirportId: 'X',
        }),
      ],
    });

    const blockedOnly = buildCandidateItineraries(
      [outPath, overlappingRetPath],
      makeInput([sharedEdge]),
    );
    expect(blockedOnly.find((s) => s.originRegionId === 'R1')?.roundTrip).toEqual([]);

    const withFallback = buildCandidateItineraries(
      [outPath, overlappingRetPath, disjointRetPath],
      makeInput([sharedEdge, disjointReturn]),
    );
    const rt = withFallback.find((s) => s.originRegionId === 'R1')?.roundTrip ?? [];
    expect(rt.map((c) => c.itineraryKey)).toEqual([
      'round_trip|R1>R2|economy|SHARED:economy|DISJOINT:economy',
    ]);
  });

  it('picks the best return deterministically by baseDisutility, legCabinsKey, and airports', () => {
    const outEdge = makeEdge({
      id: 'OUT',
      airlineId: 'AA',
      originAirportId: 'A',
      destinationAirportId: 'B',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.6 }],
    });
    const retB = makeEdge({
      id: 'RET_B',
      airlineId: 'AA',
      originAirportId: 'B',
      destinationAirportId: 'A',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 150, quality: 0.6 }],
    });
    const retA = makeEdge({
      id: 'RET_A',
      airlineId: 'AA',
      originAirportId: 'B',
      destinationAirportId: 'A',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 150, quality: 0.6 }],
    });
    const retAltDest = makeEdge({
      id: 'RET_A',
      airlineId: 'AA',
      originAirportId: 'B',
      destinationAirportId: 'C',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 150, quality: 0.6 }],
    });

    const outPath = makePath({
      originRegionId: 'R1',
      destinationRegionId: 'R2',
      legs: [
        makeLeg({
          flightEdgeId: 'OUT',
          airlineId: 'AA',
          originAirportId: 'A',
          destinationAirportId: 'B',
        }),
      ],
    });
    const retPathB = makePath({
      originRegionId: 'R2',
      destinationRegionId: 'R1',
      legs: [
        makeLeg({
          flightEdgeId: 'RET_B',
          airlineId: 'AA',
          originAirportId: 'B',
          destinationAirportId: 'A',
        }),
      ],
    });
    const retPathA = makePath({
      originRegionId: 'R2',
      destinationRegionId: 'R1',
      legs: [
        makeLeg({
          flightEdgeId: 'RET_A',
          airlineId: 'AA',
          originAirportId: 'B',
          destinationAirportId: 'A',
        }),
      ],
    });
    const retPathAltOrigin = makePath({
      originRegionId: 'R2',
      destinationRegionId: 'R1',
      originAirportId: 'D',
      destinationAirportId: 'A',
      legs: [
        makeLeg({
          flightEdgeId: 'RET_A',
          airlineId: 'AA',
          originAirportId: 'D',
          destinationAirportId: 'A',
        }),
      ],
    });
    const retPathAltDest = makePath({
      originRegionId: 'R2',
      destinationRegionId: 'R1',
      originAirportId: 'B',
      destinationAirportId: 'C',
      legs: [
        makeLeg({
          flightEdgeId: 'RET_A',
          airlineId: 'AA',
          originAirportId: 'B',
          destinationAirportId: 'C',
        }),
      ],
    });

    const byKey = buildCandidateItineraries(
      [outPath, retPathB, retPathA],
      makeInput([outEdge, retB, retA]),
    );
    expect(byKey.find((s) => s.originRegionId === 'R1')?.roundTrip[0]?.itineraryKey).toBe(
      'round_trip|R1>R2|economy|OUT:economy|RET_A:economy',
    );

    const byAirport = buildCandidateItineraries(
      [outPath, retPathAltOrigin, retPathAltDest, retPathA],
      makeInput([outEdge, retA, retAltDest]),
    );
    const chosen = byAirport.find((s) => s.originRegionId === 'R1')?.roundTrip[0];
    expect(chosen?.returnLegs[0]?.originAirportId).toBe('B');
    expect(chosen?.returnLegs[0]?.destinationAirportId).toBe('A');
  });

  it('caps candidates per carrier and target cabin deterministically by baseDisutility and itineraryKey', () => {
    const fares = [300, 150, 200, 150, 250, 100];
    const edges = fares.map((fare, index) =>
      makeEdge({
        id: `E${String(index)}`,
        airlineId: 'AA',
        cabins: [
          { cabin: 'economy', seatsOffered: 100, fare, quality: 0.6 },
          { cabin: 'business', seatsOffered: 20, fare: fare + 300, quality: 0.9 },
        ],
      }),
    );
    const paths = edges.map((edge) =>
      makePath({
        legs: [makeLeg({ flightEdgeId: edge.id, airlineId: 'AA' })],
      }),
    );

    const result = buildCandidateItineraries(paths, makeInput(edges));
    const oneWay = result[0]?.oneWay ?? [];
    const econ = oneWay.filter((c) => c.targetCabin === 'economy');
    const biz = oneWay.filter((c) => c.targetCabin === 'business');

    expect(econ).toHaveLength(MAX_CANDIDATES_PER_CARRIER_CABIN);
    expect(biz).toHaveLength(MAX_CANDIDATES_PER_CARRIER_CABIN);
    expect(econ.map((c) => c.itineraryKey)).toEqual([
      'one_way|R1>R2|economy|E1:economy|',
      'one_way|R1>R2|economy|E2:economy|',
      'one_way|R1>R2|economy|E3:economy|',
      'one_way|R1>R2|economy|E5:economy|',
    ]);
  });

  it('computes averageStops and isNonStop across asymmetric stop counts in round-trip pairing', () => {
    const out1 = makeEdge({
      id: 'O1',
      originAirportId: 'A',
      destinationAirportId: 'H',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.5 }],
    });
    const out2 = makeEdge({
      id: 'O2',
      originAirportId: 'H',
      destinationAirportId: 'B',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 120, quality: 0.5 }],
    });
    const retDirect = makeEdge({
      id: 'RD',
      originAirportId: 'B',
      destinationAirportId: 'A',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 180, quality: 0.6 }],
    });

    const outPath = makePath({
      originRegionId: 'R1',
      destinationRegionId: 'R2',
      legs: [
        makeLeg({
          flightEdgeId: 'O1',
          originAirportId: 'A',
          destinationAirportId: 'H',
          layoverMinutesAfter: 60,
        }),
        makeLeg({ flightEdgeId: 'O2', originAirportId: 'H', destinationAirportId: 'B' }),
      ],
    });
    const retPath = makePath({
      originRegionId: 'R2',
      destinationRegionId: 'R1',
      legs: [makeLeg({ flightEdgeId: 'RD', originAirportId: 'B', destinationAirportId: 'A' })],
    });

    const result = buildCandidateItineraries(
      [outPath, retPath],
      makeInput([out1, out2, retDirect]),
    );
    const rt = result.find((s) => s.originRegionId === 'R1')?.roundTrip[0];
    expect(rt?.isNonStop).toBe(false);
    expect(rt?.outboundStops).toBe(1);
    expect(rt?.returnStops).toBe(0);
    expect(rt?.averageStops).toBe(0.5);
  });

  it('produces identical output regardless of input order and integrates with discoverPhysicalPaths', () => {
    const validated = validateDemandInput({
      regions: [
        {
          id: 'LON',
          lat: 51.5,
          lon: -0.1,
          population: 9_000_000,
          gdpPerCapita: 50_000,
          tourismAppeal: 0.9,
          businessIndex: 0.95,
          seasonalityFactor: 1,
        },
        {
          id: 'NYC',
          lat: 40.7,
          lon: -74.0,
          population: 8_500_000,
          gdpPerCapita: 70_000,
          tourismAppeal: 0.85,
          businessIndex: 0.95,
          seasonalityFactor: 1,
        },
      ],
      airports: [
        {
          id: 'JFK',
          lat: 40.64,
          lon: -73.78,
          active: true,
          minConnectionMinutes: 45,
          transferFrictionMinutes: 15,
        },
        {
          id: 'DUB',
          lat: 53.42,
          lon: -6.27,
          active: true,
          minConnectionMinutes: 30,
          transferFrictionMinutes: 10,
        },
        {
          id: 'LHR',
          lat: 51.47,
          lon: -0.45,
          active: true,
          minConnectionMinutes: 50,
          transferFrictionMinutes: 20,
        },
      ],
      groundBridges: [
        { regionId: 'NYC', airportId: 'JFK', travelMinutes: 40, transitCost: 15 },
        { regionId: 'LON', airportId: 'LHR', travelMinutes: 35, transitCost: 20 },
      ],
      flightEdges: [
        {
          id: 'AA1',
          airlineId: 'AA',
          originAirportId: 'JFK',
          destinationAirportId: 'DUB',
          frequencyPerTurn: 30,
          flightMinutes: 390,
          reliability: 0.92,
          groundQuality: 0.75,
          cabins: [
            { cabin: 'economy', seatsOffered: 180, fare: 250, quality: 0.6 },
            { cabin: 'business', seatsOffered: 28, fare: 1100, quality: 0.9 },
          ],
        },
        {
          id: 'BA1',
          airlineId: 'BA',
          originAirportId: 'DUB',
          destinationAirportId: 'LHR',
          frequencyPerTurn: 60,
          flightMinutes: 85,
          reliability: 0.94,
          groundQuality: 0.85,
          cabins: [{ cabin: 'economy', seatsOffered: 150, fare: 90, quality: 0.65 }],
        },
        {
          id: 'BA2',
          airlineId: 'BA',
          originAirportId: 'LHR',
          destinationAirportId: 'JFK',
          frequencyPerTurn: 40,
          flightMinutes: 470,
          reliability: 0.93,
          groundQuality: 0.88,
          cabins: [
            { cabin: 'economy', seatsOffered: 200, fare: 380, quality: 0.7 },
            { cabin: 'business', seatsOffered: 40, fare: 1800, quality: 0.92 },
          ],
        },
      ],
      alliances: [{ id: 'OW', airlineIds: ['AA', 'BA'] }],
    });

    expect(validated.ok).toBe(true);
    if (!validated.ok) {
      return;
    }

    const paths = discoverPhysicalPaths(validated.normalized);
    const snapshotBefore = structuredClone(paths);
    const forward = buildCandidateItineraries(paths, validated.normalized);
    const reversed = buildCandidateItineraries([...paths].reverse(), {
      ...validated.normalized,
      flightEdges: [...validated.normalized.flightEdges].reverse(),
      alliances: [...validated.normalized.alliances].reverse(),
    });

    expect(paths).toEqual(snapshotBefore);
    expect(reversed).toEqual(forward);
    expect(forward.map((s) => `${s.originRegionId}>${s.destinationRegionId}`)).toEqual([
      'LON>NYC',
      'NYC>LON',
    ]);
    const nycLon = forward.find((s) => s.originRegionId === 'NYC');
    expect(nycLon?.roundTrip.map((c) => c.itineraryKey)).toEqual([
      'round_trip|NYC>LON|business|AA1:business>BA1:economy|BA2:business',
      'round_trip|NYC>LON|economy|AA1:economy>BA1:economy|BA2:economy',
    ]);
  });

  it('blocks shared-catchment same-edge round-trip loops end-to-end and rejects partial trunk overlap on 2-leg returns', () => {
    const catchmentValidated = validateDemandInput({
      regions: [
        {
          id: 'R1',
          lat: 40.0,
          lon: 0.0,
          population: 2_000_000,
          gdpPerCapita: 45_000,
          tourismAppeal: 0.6,
          businessIndex: 0.7,
          seasonalityFactor: 1,
        },
        {
          id: 'R2',
          lat: 41.0,
          lon: 0.0,
          population: 2_000_000,
          gdpPerCapita: 45_000,
          tourismAppeal: 0.6,
          businessIndex: 0.7,
          seasonalityFactor: 1,
        },
      ],
      airports: [
        {
          id: 'APT_X',
          lat: 40.3,
          lon: 0.0,
          active: true,
          minConnectionMinutes: 30,
          transferFrictionMinutes: 10,
        },
        {
          id: 'APT_Y',
          lat: 40.7,
          lon: 0.0,
          active: true,
          minConnectionMinutes: 30,
          transferFrictionMinutes: 10,
        },
      ],
      groundBridges: [
        { regionId: 'R1', airportId: 'APT_X', travelMinutes: 20, transitCost: 10 },
        { regionId: 'R1', airportId: 'APT_Y', travelMinutes: 45, transitCost: 20 },
        { regionId: 'R2', airportId: 'APT_X', travelMinutes: 45, transitCost: 20 },
        { regionId: 'R2', airportId: 'APT_Y', travelMinutes: 20, transitCost: 10 },
      ],
      flightEdges: [
        {
          id: 'E_XY',
          airlineId: 'AA',
          originAirportId: 'APT_X',
          destinationAirportId: 'APT_Y',
          frequencyPerTurn: 40,
          flightMinutes: 40,
          reliability: 0.95,
          groundQuality: 0.8,
          cabins: [
            { cabin: 'economy', seatsOffered: 150, fare: 90, quality: 0.6 },
            { cabin: 'business', seatsOffered: 30, fare: 250, quality: 0.88 },
          ],
        },
      ],
    });

    expect(catchmentValidated.ok).toBe(true);
    if (!catchmentValidated.ok) {
      return;
    }

    const catchmentPaths = discoverPhysicalPaths(catchmentValidated.normalized);
    expect(catchmentPaths).toHaveLength(2);
    const catchmentSets = buildCandidateItineraries(catchmentPaths, catchmentValidated.normalized);
    expect(catchmentSets).toHaveLength(2);
    for (const set of catchmentSets) {
      expect(set.oneWay).toHaveLength(2);
      expect(set.roundTrip).toEqual([]);
    }

    const outFeeder = makeEdge({
      id: 'OUT_F',
      airlineId: 'AA',
      originAirportId: 'A1',
      destinationAirportId: 'M1',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 60, quality: 0.6 }],
    });
    const sharedTrunk = makeEdge({
      id: 'TRUNK',
      airlineId: 'AA',
      originAirportId: 'M1',
      destinationAirportId: 'M2',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 50, quality: 0.7 }],
    });
    const retFeederOverlap = makeEdge({
      id: 'RET_F_CHEAP',
      airlineId: 'AA',
      originAirportId: 'B1',
      destinationAirportId: 'M1',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 40, quality: 0.6 }],
    });
    const retDisjoint1 = makeEdge({
      id: 'RET_D1',
      airlineId: 'AA',
      originAirportId: 'M2',
      destinationAirportId: 'H2',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 110, quality: 0.6 }],
    });
    const retDisjoint2 = makeEdge({
      id: 'RET_D2',
      airlineId: 'AA',
      originAirportId: 'H2',
      destinationAirportId: 'A1',
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 120, quality: 0.6 }],
    });

    const partialOverlapResult = buildCandidateItineraries(
      [
        makePath({
          originRegionId: 'R1',
          destinationRegionId: 'R2',
          legs: [
            makeLeg({
              flightEdgeId: 'OUT_F',
              originAirportId: 'A1',
              destinationAirportId: 'M1',
              layoverMinutesAfter: 30,
            }),
            makeLeg({ flightEdgeId: 'TRUNK', originAirportId: 'M1', destinationAirportId: 'M2' }),
          ],
        }),
        makePath({
          originRegionId: 'R2',
          destinationRegionId: 'R1',
          legs: [
            makeLeg({
              flightEdgeId: 'RET_F_CHEAP',
              originAirportId: 'B1',
              destinationAirportId: 'M1',
              layoverMinutesAfter: 30,
            }),
            makeLeg({ flightEdgeId: 'TRUNK', originAirportId: 'M1', destinationAirportId: 'M2' }),
          ],
        }),
        makePath({
          originRegionId: 'R2',
          destinationRegionId: 'R1',
          legs: [
            makeLeg({
              flightEdgeId: 'RET_D1',
              originAirportId: 'M2',
              destinationAirportId: 'H2',
              layoverMinutesAfter: 30,
            }),
            makeLeg({ flightEdgeId: 'RET_D2', originAirportId: 'H2', destinationAirportId: 'A1' }),
          ],
        }),
      ],
      makeInput([outFeeder, sharedTrunk, retFeederOverlap, retDisjoint1, retDisjoint2]),
    );

    const r1Set = partialOverlapResult.find((s) => s.originRegionId === 'R1');
    expect(r1Set?.roundTrip.map((c) => c.itineraryKey)).toEqual([
      'round_trip|R1>R2|economy|OUT_F:economy>TRUNK:economy|RET_D1:economy>RET_D2:economy',
    ]);
  });

  it('pairs multi-leg alliance returns with primaryAirlineId attribution while isolating rival alliances', () => {
    const edges: readonly FlightEdge[] = [
      makeEdge({
        id: 'O_A1',
        airlineId: 'A1',
        originAirportId: 'JFK',
        destinationAirportId: 'FRA',
        cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 210, quality: 0.7 }],
      }),
      makeEdge({
        id: 'O_A2',
        airlineId: 'A2',
        originAirportId: 'FRA',
        destinationAirportId: 'SIN',
        cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 320, quality: 0.8 }],
      }),
      makeEdge({
        id: 'R_RIVAL1',
        airlineId: 'OW1',
        originAirportId: 'SIN',
        destinationAirportId: 'LHR',
        cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 50, quality: 0.9 }],
      }),
      makeEdge({
        id: 'R_RIVAL2',
        airlineId: 'A1',
        originAirportId: 'LHR',
        destinationAirportId: 'JFK',
        cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 50, quality: 0.9 }],
      }),
      makeEdge({
        id: 'R_A3',
        airlineId: 'A3',
        originAirportId: 'SIN',
        destinationAirportId: 'ZRH',
        cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 260, quality: 0.75 }],
      }),
      makeEdge({
        id: 'R_A2',
        airlineId: 'A2',
        originAirportId: 'ZRH',
        destinationAirportId: 'JFK',
        cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 240, quality: 0.78 }],
      }),
    ];

    const paths: readonly PhysicalPath[] = [
      makePath({
        originRegionId: 'NYC',
        destinationRegionId: 'SGP',
        legs: [
          makeLeg({
            flightEdgeId: 'O_A1',
            airlineId: 'A1',
            originAirportId: 'JFK',
            destinationAirportId: 'FRA',
            layoverMinutesAfter: 40,
            isAllianceTransferAfter: true,
          }),
          makeLeg({
            flightEdgeId: 'O_A2',
            airlineId: 'A2',
            originAirportId: 'FRA',
            destinationAirportId: 'SIN',
          }),
        ],
      }),
      makePath({
        originRegionId: 'SGP',
        destinationRegionId: 'NYC',
        legs: [
          makeLeg({
            flightEdgeId: 'R_RIVAL1',
            airlineId: 'OW1',
            originAirportId: 'SIN',
            destinationAirportId: 'LHR',
            layoverMinutesAfter: 30,
            isAllianceTransferAfter: true,
          }),
          makeLeg({
            flightEdgeId: 'R_RIVAL2',
            airlineId: 'A1',
            originAirportId: 'LHR',
            destinationAirportId: 'JFK',
          }),
        ],
      }),
      makePath({
        originRegionId: 'SGP',
        destinationRegionId: 'NYC',
        legs: [
          makeLeg({
            flightEdgeId: 'R_A3',
            airlineId: 'A3',
            originAirportId: 'SIN',
            destinationAirportId: 'ZRH',
            layoverMinutesAfter: 45,
            isAllianceTransferAfter: true,
          }),
          makeLeg({
            flightEdgeId: 'R_A2',
            airlineId: 'A2',
            originAirportId: 'ZRH',
            destinationAirportId: 'JFK',
          }),
        ],
      }),
    ];

    const alliances: readonly AllianceGroup[] = [
      { id: 'STAR', airlineIds: ['A1', 'A2', 'A3'] },
      { id: 'ONEWORLD', airlineIds: ['OW1', 'OW2'] },
    ];

    const result = buildCandidateItineraries(paths, makeInput(edges, alliances));
    const nycSgp = result.find((s) => s.originRegionId === 'NYC');
    const sgpNyc = result.find((s) => s.originRegionId === 'SGP');

    expect(nycSgp?.roundTrip).toHaveLength(1);
    expect(nycSgp?.roundTrip[0]?.primaryAirlineId).toBe('A1');
    expect(nycSgp?.roundTrip[0]?.allianceTransfers).toBe(2);
    expect(nycSgp?.roundTrip[0]?.itineraryKey).toBe(
      'round_trip|NYC>SGP|economy|O_A1:economy>O_A2:economy|R_A3:economy>R_A2:economy',
    );

    expect(sgpNyc?.roundTrip).toHaveLength(1);
    expect(sgpNyc?.roundTrip[0]?.primaryAirlineId).toBe('A3');
    expect(sgpNyc?.roundTrip[0]?.itineraryKey).toBe(
      'round_trip|SGP>NYC|economy|R_A3:economy>R_A2:economy|O_A1:economy>O_A2:economy',
    );
  });

  it('expands all 4 target tiers across 3-leg mixed-cabin outbound + 2-leg fallback return with mixed 0 km hop and zero reliability boundary', () => {
    const edges: readonly FlightEdge[] = [
      makeEdge({
        id: 'L1',
        airlineId: 'AA',
        originAirportId: 'A0',
        destinationAirportId: 'A1',
        frequencyPerTurn: 50,
        reliability: 1.0,
        groundQuality: 0.2,
        cabins: [
          { cabin: 'first', seatsOffered: 12, fare: 900, quality: 1.0 },
          { cabin: 'business', seatsOffered: 24, fare: 500, quality: 0.8 },
        ],
      }),
      makeEdge({
        id: 'L2',
        airlineId: 'AA',
        originAirportId: 'A1',
        destinationAirportId: 'A2',
        frequencyPerTurn: 25,
        reliability: 0.8,
        groundQuality: 0.6,
        cabins: [
          { cabin: 'premium_economy', seatsOffered: 40, fare: 260, quality: 0.65 },
          { cabin: 'economy', seatsOffered: 120, fare: 140, quality: 0.45 },
        ],
      }),
      makeEdge({
        id: 'L3',
        airlineId: 'AA',
        originAirportId: 'A2',
        destinationAirportId: 'A3',
        frequencyPerTurn: 35,
        reliability: 0.0,
        groundQuality: 1.0,
        cabins: [
          { cabin: 'economy', seatsOffered: 150, fare: 180, quality: 0.5 },
          { cabin: 'premium_economy', seatsOffered: 35, fare: 310, quality: 0.7 },
          { cabin: 'business', seatsOffered: 28, fare: 640, quality: 0.85 },
          { cabin: 'first', seatsOffered: 10, fare: 1100, quality: 0.98 },
        ],
      }),
      makeEdge({
        id: 'R1',
        airlineId: 'AA',
        originAirportId: 'A3',
        destinationAirportId: 'H9',
        frequencyPerTurn: 18,
        reliability: 0.9,
        groundQuality: 0.9,
        cabins: [{ cabin: 'first', seatsOffered: 16, fare: 800, quality: 0.95 }],
      }),
      makeEdge({
        id: 'R2',
        airlineId: 'AA',
        originAirportId: 'H9',
        destinationAirportId: 'A0',
        frequencyPerTurn: 45,
        reliability: 0.9,
        groundQuality: 0.5,
        cabins: [{ cabin: 'economy', seatsOffered: 160, fare: 150, quality: 0.4 }],
      }),
    ];

    const outPath = makePath({
      originRegionId: 'ORIG',
      destinationRegionId: 'DEST',
      originBridgeMinutes: 0,
      originBridgeCost: 0,
      destinationBridgeMinutes: 0,
      destinationBridgeCost: 0,
      legs: [
        makeLeg({
          flightEdgeId: 'L1',
          originAirportId: 'A0',
          destinationAirportId: 'A1',
          flightDistanceKm: 0,
          flightMinutes: 20,
          layoverMinutesAfter: 30,
          frequencyPerTurn: 50,
          reliability: 1.0,
          groundQuality: 0.2,
        }),
        makeLeg({
          flightEdgeId: 'L2',
          originAirportId: 'A1',
          destinationAirportId: 'A2',
          flightDistanceKm: 999,
          flightMinutes: 100,
          layoverMinutesAfter: 40,
          frequencyPerTurn: 25,
          reliability: 0.8,
          groundQuality: 0.6,
        }),
        makeLeg({
          flightEdgeId: 'L3',
          originAirportId: 'A2',
          destinationAirportId: 'A3',
          flightDistanceKm: 2000,
          flightMinutes: 220,
          layoverMinutesAfter: 0,
          frequencyPerTurn: 35,
          reliability: 0.0,
          groundQuality: 1.0,
        }),
      ],
    });

    const retPath = makePath({
      originRegionId: 'DEST',
      destinationRegionId: 'ORIG',
      originBridgeMinutes: 10,
      originBridgeCost: 5,
      destinationBridgeMinutes: 15,
      destinationBridgeCost: 10,
      legs: [
        makeLeg({
          flightEdgeId: 'R1',
          originAirportId: 'A3',
          destinationAirportId: 'H9',
          flightDistanceKm: 1500,
          flightMinutes: 160,
          layoverMinutesAfter: 35,
          frequencyPerTurn: 18,
          reliability: 0.9,
          groundQuality: 0.9,
        }),
        makeLeg({
          flightEdgeId: 'R2',
          originAirportId: 'H9',
          destinationAirportId: 'A0',
          flightDistanceKm: 1500,
          flightMinutes: 165,
          layoverMinutesAfter: 0,
          frequencyPerTurn: 45,
          reliability: 0.9,
          groundQuality: 0.5,
        }),
      ],
    });

    const result = buildCandidateItineraries([outPath, retPath], makeInput(edges));
    const origDest = result.find((s) => s.originRegionId === 'ORIG');

    expect(origDest?.oneWay.map((c) => c.itineraryKey)).toEqual([
      'one_way|ORIG>DEST|business|L1:business>L2:premium_economy>L3:business|',
      'one_way|ORIG>DEST|economy|L1:business>L2:economy>L3:economy|',
      'one_way|ORIG>DEST|first|L1:first>L2:premium_economy>L3:first|',
      'one_way|ORIG>DEST|premium_economy|L1:business>L2:premium_economy>L3:premium_economy|',
    ]);
    expect(origDest?.roundTrip.map((c) => c.itineraryKey)).toEqual([
      'round_trip|ORIG>DEST|business|L1:business>L2:premium_economy>L3:business|R1:first>R2:economy',
      'round_trip|ORIG>DEST|economy|L1:business>L2:economy>L3:economy|R1:first>R2:economy',
      'round_trip|ORIG>DEST|first|L1:first>L2:premium_economy>L3:first|R1:first>R2:economy',
      'round_trip|ORIG>DEST|premium_economy|L1:business>L2:premium_economy>L3:premium_economy|R1:first>R2:economy',
    ]);

    const econOw = origDest?.oneWay.find((c) => c.targetCabin === 'economy');
    expect(econOw?.airFare).toBe(500 + 140 + 180);
    expect(econOw?.reliability).toBe(0);
    expect(econOw?.cabinQuality).toBeCloseTo((1 * 0.8 + 999 * 0.45 + 2000 * 0.5) / 3000, 10);
    expect(econOw?.effectiveCabinRank).toBeCloseTo(
      (1 * CABIN_RANK.business + 999 * CABIN_RANK.economy + 2000 * CABIN_RANK.economy) / 3000,
      10,
    );
    expect(econOw?.groundQuality).toBeCloseTo((1 * 0.2 + 999 * 0.6 + 2000 * 1.0) / 3000, 10);

    const firstRt = origDest?.roundTrip.find((c) => c.targetCabin === 'first');
    expect(firstRt?.airFare).toBe(900 + 260 + 1100 + 800 + 150);
    expect(firstRt?.totalCost).toBe(900 + 260 + 1100 + 800 + 150 + 15);
    expect(firstRt?.outboundStops).toBe(2);
    expect(firstRt?.returnStops).toBe(1);
    expect(firstRt?.averageStops).toBe(1.5);
    expect(firstRt?.effectiveFrequency).toBe(18);
    expect(firstRt?.reliability).toBe(0);
    expect(firstRt?.cabinQuality).toBeCloseTo(
      (1 * 1.0 + 999 * 0.65 + 2000 * 0.98 + 1500 * 0.95 + 1500 * 0.4) / 6000,
      10,
    );
  });

  it('selects distinct tier-optimal return physical paths per cabin tier, deduplicates before capping, and sorts multi-destination sets by UTF-16 code points', () => {
    const outEdge = makeEdge({
      id: 'OUT_MAIN',
      airlineId: 'AA',
      originAirportId: 'A',
      destinationAirportId: 'B',
      cabins: [
        { cabin: 'economy', seatsOffered: 120, fare: 150, quality: 0.6 },
        { cabin: 'business', seatsOffered: 30, fare: 500, quality: 0.9 },
      ],
    });
    const retCheapEconExpensiveBiz = makeEdge({
      id: 'RET_1',
      airlineId: 'AA',
      originAirportId: 'B',
      destinationAirportId: 'A',
      cabins: [
        { cabin: 'economy', seatsOffered: 120, fare: 120, quality: 0.6 },
        { cabin: 'business', seatsOffered: 30, fare: 950, quality: 0.9 },
      ],
    });
    const retPricierEconCheapBiz = makeEdge({
      id: 'RET_2',
      airlineId: 'AA',
      originAirportId: 'B',
      destinationAirportId: 'A',
      cabins: [
        { cabin: 'economy', seatsOffered: 120, fare: 210, quality: 0.6 },
        { cabin: 'business', seatsOffered: 30, fare: 420, quality: 0.9 },
      ],
    });

    const tierSpecificResult = buildCandidateItineraries(
      [
        makePath({
          originRegionId: 'R1',
          destinationRegionId: 'R2',
          legs: [
            makeLeg({ flightEdgeId: 'OUT_MAIN', originAirportId: 'A', destinationAirportId: 'B' }),
          ],
        }),
        makePath({
          originRegionId: 'R2',
          destinationRegionId: 'R1',
          legs: [
            makeLeg({ flightEdgeId: 'RET_1', originAirportId: 'B', destinationAirportId: 'A' }),
          ],
        }),
        makePath({
          originRegionId: 'R2',
          destinationRegionId: 'R1',
          legs: [
            makeLeg({ flightEdgeId: 'RET_2', originAirportId: 'B', destinationAirportId: 'A' }),
          ],
        }),
      ],
      makeInput([outEdge, retCheapEconExpensiveBiz, retPricierEconCheapBiz]),
    );

    const r1r2Rt = tierSpecificResult.find((s) => s.originRegionId === 'R1')?.roundTrip ?? [];
    expect(r1r2Rt.map((c) => c.itineraryKey)).toEqual([
      'round_trip|R1>R2|business|OUT_MAIN:business|RET_2:business',
      'round_trip|R1>R2|economy|OUT_MAIN:economy|RET_1:economy',
    ]);

    const utf16Ids = ['a_edge', '_edge', 'Z_edge', 'b_edge', '0_edge'];
    const capEdges: FlightEdge[] = [];
    const capPaths: PhysicalPath[] = [];

    for (const id of utf16Ids) {
      capEdges.push(
        makeEdge({
          id,
          airlineId: 'AA',
          originAirportId: 'A',
          destinationAirportId: 'B',
          cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 200, quality: 0.6 }],
        }),
      );
      capPaths.push(
        makePath({
          originRegionId: 'R_orig',
          destinationRegionId: 'dest_a',
          legs: [
            makeLeg({
              flightEdgeId: id,
              airlineId: 'AA',
              originAirportId: 'A',
              destinationAirportId: 'B',
            }),
          ],
        }),
      );
    }

    for (const destId of ['dest_z', 'dest_Z', 'dest__']) {
      const edgeId = `E_${destId}`;
      capEdges.push(
        makeEdge({
          id: edgeId,
          airlineId: 'BA',
          originAirportId: 'A',
          destinationAirportId: 'C',
          cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 180, quality: 0.6 }],
        }),
      );
      capPaths.push(
        makePath({
          originRegionId: 'R_orig',
          destinationRegionId: destId,
          legs: [
            makeLeg({
              flightEdgeId: edgeId,
              airlineId: 'BA',
              originAirportId: 'A',
              destinationAirportId: 'C',
            }),
          ],
        }),
      );
    }

    const capSets = buildCandidateItineraries(
      capPaths,
      makeInput(capEdges, [{ id: 'OW', airlineIds: ['AA', 'BA'] }]),
    );

    expect(capSets.map((s) => `${s.originRegionId}>${s.destinationRegionId}`)).toEqual([
      'R_orig>dest_Z',
      'R_orig>dest__',
      'R_orig>dest_a',
      'R_orig>dest_z',
    ]);

    const destASet = capSets.find((s) => s.destinationRegionId === 'dest_a');
    expect(destASet?.oneWay.map((c) => c.itineraryKey)).toEqual([
      'one_way|R_orig>dest_a|economy|0_edge:economy|',
      'one_way|R_orig>dest_a|economy|Z_edge:economy|',
      'one_way|R_orig>dest_a|economy|_edge:economy|',
      'one_way|R_orig>dest_a|economy|a_edge:economy|',
    ]);
    expect(destASet?.oneWay.every((c) => c.targetCabin === 'economy')).toBe(true);
  });

  it('matches an independent specification oracle and preserves invariants and permutation invariance across 25 seeded random worlds', () => {
    function nextInt(
      state: number,
      maxExclusive: number,
    ): { readonly value: number; readonly state: number } {
      const step = nextRandom(state);
      return { value: Math.floor(step.value * maxExclusive), state: step.nextState };
    }

    function shuffleWithSeed<T>(
      items: readonly T[],
      initialState: number,
    ): {
      readonly shuffled: T[];
      readonly state: number;
    } {
      const arr = [...items];
      let state = initialState;
      for (let i = arr.length - 1; i > 0; i -= 1) {
        const pick = nextInt(state, i + 1);
        state = pick.state;
        const tmp = arr[i];
        const chosen = arr[pick.value];
        if (tmp !== undefined && chosen !== undefined) {
          arr[i] = chosen;
          arr[pick.value] = tmp;
        }
      }
      return { shuffled: arr, state };
    }

    function referenceSelectOffer(
      cabins: readonly CabinOffer[],
      target: CabinClass,
    ): CabinOffer | undefined {
      const leq = cabins.filter((c) => CABIN_RANK[c.cabin] <= CABIN_RANK[target]);
      if (leq.length > 0) {
        return leq.reduce((best, cur) =>
          CABIN_RANK[cur.cabin] > CABIN_RANK[best.cabin] ? cur : best,
        );
      }
      if (cabins.length === 0) {
        return undefined;
      }
      return cabins.reduce((lowest, cur) =>
        CABIN_RANK[cur.cabin] < CABIN_RANK[lowest.cabin] ? cur : lowest,
      );
    }

    interface OracleExpansion {
      readonly pathIndex: number;
      readonly path: PhysicalPath;
      readonly targetCabin: CabinClass;
      readonly primaryAirlineId: string;
      readonly legs: readonly SelectedLegCabin[];
      readonly legCabinsKey: string;
      readonly airFare: number;
      readonly totalCost: number;
      readonly elapsedMinutes: number;
      readonly stops: number;
      readonly allianceTransfers: number;
      readonly effectiveFrequency: number;
      readonly reliability: number;
      readonly cabinQuality: number;
      readonly effectiveCabinRank: number;
      readonly groundQuality: number;
      readonly baseDisutility: number;
    }

    function referenceWeighted(legs: readonly SelectedLegCabin[]): {
      readonly cabinQuality: number;
      readonly effectiveCabinRank: number;
      readonly groundQuality: number;
    } {
      const weights = legs.map((l) => Math.max(1, l.flightDistanceKm));
      const sumW = weights.reduce((acc, w) => acc + w, 0);
      let cq = 0;
      let ecr = 0;
      let gq = 0;
      for (let i = 0; i < legs.length; i += 1) {
        const leg = legs[i];
        const w = weights[i];
        if (leg !== undefined && w !== undefined) {
          cq += w * leg.quality;
          ecr += w * CABIN_RANK[leg.cabin];
          gq += w * leg.groundQuality;
        }
      }
      return {
        cabinQuality: cq / sumW,
        effectiveCabinRank: ecr / sumW,
        groundQuality: gq / sumW,
      };
    }

    function oracleBuildCandidateItineraries(
      paths: readonly PhysicalPath[],
      input: NormalizedDemandInput,
    ): readonly OdCandidateSet[] {
      const edgeMap = new Map(input.flightEdges.map((e) => [e.id, e]));
      const allianceByAirline = new Map<string, string>();
      for (const group of input.alliances) {
        for (const airlineId of group.airlineIds) {
          allianceByAirline.set(airlineId, group.id);
        }
      }

      const expansions: OracleExpansion[] = [];
      for (let pathIndex = 0; pathIndex < paths.length; pathIndex += 1) {
        const path = paths[pathIndex];
        const firstLeg = path?.legs[0];
        if (path === undefined || firstLeg === undefined) {
          continue;
        }
        for (const targetCabin of CABIN_CLASSES) {
          const legs: SelectedLegCabin[] = [];
          let valid = true;
          for (const leg of path.legs) {
            const edge = edgeMap.get(leg.flightEdgeId);
            const offer =
              edge !== undefined ? referenceSelectOffer(edge.cabins, targetCabin) : undefined;
            if (offer === undefined) {
              valid = false;
              break;
            }
            legs.push({
              flightEdgeId: leg.flightEdgeId,
              airlineId: leg.airlineId,
              originAirportId: leg.originAirportId,
              destinationAirportId: leg.destinationAirportId,
              cabin: offer.cabin,
              fare: offer.fare,
              quality: offer.quality,
              flightDistanceKm: leg.flightDistanceKm,
              flightMinutes: leg.flightMinutes,
              frequencyPerTurn: leg.frequencyPerTurn,
              reliability: leg.reliability,
              groundQuality: leg.groundQuality,
            });
          }
          if (!valid) {
            continue;
          }
          const airFare = legs.reduce((s, l) => s + l.fare, 0);
          const totalCost = path.originBridgeCost + airFare + path.destinationBridgeCost;
          const elapsedMinutes = path.totalElapsedMinutes;
          const effectiveFrequency = Math.min(...legs.map((l) => l.frequencyPerTurn));
          const reliability = legs.reduce((p, l) => p * l.reliability, 1);
          const weighted = referenceWeighted(legs);
          const baseDisutility =
            totalCost / 200 +
            elapsedMinutes / 120 +
            path.stops * 0.75 +
            path.allianceTransfers * 0.4;
          expansions.push({
            pathIndex,
            path,
            targetCabin,
            primaryAirlineId: firstLeg.airlineId,
            legs,
            legCabinsKey: legs.map((l) => `${l.flightEdgeId}:${l.cabin}`).join('>'),
            airFare,
            totalCost,
            elapsedMinutes,
            stops: path.stops,
            allianceTransfers: path.allianceTransfers,
            effectiveFrequency,
            reliability,
            cabinQuality: weighted.cabinQuality,
            effectiveCabinRank: weighted.effectiveCabinRank,
            groundQuality: weighted.groundQuality,
            baseDisutility,
          });
        }
      }

      const odPairs = new Map<
        string,
        {
          readonly originRegionId: string;
          readonly destinationRegionId: string;
          readonly odDistanceKm: number;
        }
      >();
      for (const exp of expansions) {
        const pairKey = `${exp.path.originRegionId}\u0000${exp.path.destinationRegionId}`;
        if (!odPairs.has(pairKey)) {
          odPairs.set(pairKey, {
            originRegionId: exp.path.originRegionId,
            destinationRegionId: exp.path.destinationRegionId,
            odDistanceKm: exp.path.odDistanceKm,
          });
        }
      }

      function dedupTieBreak(a: CandidateItinerary, b: CandidateItinerary): number {
        if (a.baseDisutility !== b.baseDisutility) {
          return a.baseDisutility - b.baseDisutility;
        }
        if (CABIN_RANK[a.targetCabin] !== CABIN_RANK[b.targetCabin]) {
          return CABIN_RANK[a.targetCabin] - CABIN_RANK[b.targetCabin];
        }
        return compareUtf16(a.itineraryKey, b.itineraryKey);
      }

      function capCandidates(list: readonly CandidateItinerary[]): readonly CandidateItinerary[] {
        const groups = new Map<string, CandidateItinerary[]>();
        for (const item of list) {
          const k = `${item.primaryAirlineId}\u0000${item.targetCabin}`;
          const arr = groups.get(k);
          if (arr !== undefined) {
            arr.push(item);
          } else {
            groups.set(k, [item]);
          }
        }
        const out: CandidateItinerary[] = [];
        for (const group of groups.values()) {
          group.sort((a, b) =>
            a.baseDisutility !== b.baseDisutility
              ? a.baseDisutility - b.baseDisutility
              : compareUtf16(a.itineraryKey, b.itineraryKey),
          );
          out.push(...group.slice(0, MAX_CANDIDATES_PER_CARRIER_CABIN));
        }
        out.sort((a, b) => compareUtf16(a.itineraryKey, b.itineraryKey));
        return out;
      }

      const sets: OdCandidateSet[] = [];
      for (const pair of odPairs.values()) {
        const outboundExps = expansions.filter(
          (e) =>
            e.path.originRegionId === pair.originRegionId &&
            e.path.destinationRegionId === pair.destinationRegionId,
        );
        const returnExps = expansions.filter(
          (e) =>
            e.path.originRegionId === pair.destinationRegionId &&
            e.path.destinationRegionId === pair.originRegionId,
        );

        const oneWayDedup = new Map<string, CandidateItinerary>();
        const roundTripDedup = new Map<string, CandidateItinerary>();

        for (const out of outboundExps) {
          const ow: CandidateItinerary = {
            itineraryKey: `one_way|${pair.originRegionId}>${pair.destinationRegionId}|${out.targetCabin}|${out.legCabinsKey}|`,
            tripType: 'one_way',
            originRegionId: pair.originRegionId,
            destinationRegionId: pair.destinationRegionId,
            targetCabin: out.targetCabin,
            primaryAirlineId: out.primaryAirlineId,
            outboundOriginAirportId: out.path.originAirportId,
            outboundDestinationAirportId: out.path.destinationAirportId,
            outboundLegs: out.legs,
            returnLegs: [],
            isNonStop: out.stops === 0,
            outboundStops: out.stops,
            returnStops: 0,
            averageStops: out.stops,
            allianceTransfers: out.allianceTransfers,
            airFare: out.airFare,
            totalCost: out.totalCost,
            elapsedMinutes: out.elapsedMinutes,
            cabinQuality: out.cabinQuality,
            effectiveCabinRank: out.effectiveCabinRank,
            groundQuality: out.groundQuality,
            effectiveFrequency: out.effectiveFrequency,
            reliability: out.reliability,
            baseDisutility: out.baseDisutility,
            outboundGroundAccessMinutes:
              out.path.originBridgeMinutes + out.path.destinationBridgeMinutes,
            returnGroundAccessMinutes: 0,
          };
          const owDedupKey = `${String(out.pathIndex)}\u0000${out.legCabinsKey}`;
          const prevOw = oneWayDedup.get(owDedupKey);
          if (prevOw === undefined || dedupTieBreak(ow, prevOw) < 0) {
            oneWayDedup.set(owDedupKey, ow);
          }

          const outAlliance = allianceByAirline.get(out.primaryAirlineId);
          const outEdgeIds = new Set(out.legs.map((l) => l.flightEdgeId));
          const compatibleReturns = returnExps.filter((ret) => {
            if (ret.targetCabin !== out.targetCabin) {
              return false;
            }
            for (const rLeg of ret.legs) {
              if (outEdgeIds.has(rLeg.flightEdgeId)) {
                return false;
              }
              if (rLeg.airlineId !== out.primaryAirlineId) {
                if (
                  outAlliance === undefined ||
                  allianceByAirline.get(rLeg.airlineId) !== outAlliance
                ) {
                  return false;
                }
              }
            }
            return true;
          });

          if (compatibleReturns.length === 0) {
            continue;
          }
          compatibleReturns.sort((a, b) => {
            if (a.baseDisutility !== b.baseDisutility) {
              return a.baseDisutility - b.baseDisutility;
            }
            const keyCmp = compareUtf16(a.legCabinsKey, b.legCabinsKey);
            if (keyCmp !== 0) {
              return keyCmp;
            }
            const origCmp = compareUtf16(a.path.originAirportId, b.path.originAirportId);
            if (origCmp !== 0) {
              return origCmp;
            }
            return compareUtf16(a.path.destinationAirportId, b.path.destinationAirportId);
          });

          const bestRet = compatibleReturns[0];
          if (bestRet === undefined) {
            continue;
          }

          const allLegs = [...out.legs, ...bestRet.legs];
          const weighted = referenceWeighted(allLegs);
          const totalCost = out.totalCost + bestRet.totalCost;
          const elapsedMinutes = out.elapsedMinutes + bestRet.elapsedMinutes;
          const allianceTransfers = out.allianceTransfers + bestRet.allianceTransfers;
          const rt: CandidateItinerary = {
            itineraryKey: `round_trip|${pair.originRegionId}>${pair.destinationRegionId}|${out.targetCabin}|${out.legCabinsKey}|${bestRet.legCabinsKey}`,
            tripType: 'round_trip',
            originRegionId: pair.originRegionId,
            destinationRegionId: pair.destinationRegionId,
            targetCabin: out.targetCabin,
            primaryAirlineId: out.primaryAirlineId,
            outboundOriginAirportId: out.path.originAirportId,
            outboundDestinationAirportId: out.path.destinationAirportId,
            outboundLegs: out.legs,
            returnLegs: bestRet.legs,
            isNonStop: out.stops === 0 && bestRet.stops === 0,
            outboundStops: out.stops,
            returnStops: bestRet.stops,
            averageStops: (out.stops + bestRet.stops) / 2,
            allianceTransfers,
            airFare: out.airFare + bestRet.airFare,
            totalCost,
            elapsedMinutes,
            cabinQuality: weighted.cabinQuality,
            effectiveCabinRank: weighted.effectiveCabinRank,
            groundQuality: weighted.groundQuality,
            effectiveFrequency: Math.min(out.effectiveFrequency, bestRet.effectiveFrequency),
            reliability: Math.sqrt(out.reliability * bestRet.reliability),
            baseDisutility:
              totalCost / 200 +
              elapsedMinutes / 120 +
              (out.stops + bestRet.stops) * 0.75 +
              allianceTransfers * 0.4,
            outboundGroundAccessMinutes:
              out.path.originBridgeMinutes + out.path.destinationBridgeMinutes,
            returnGroundAccessMinutes:
              bestRet.path.originBridgeMinutes + bestRet.path.destinationBridgeMinutes,
          };
          const rtDedupKey = `${String(out.pathIndex)}\u0000${String(bestRet.pathIndex)}\u0000${out.legCabinsKey}\u0000${bestRet.legCabinsKey}`;
          const prevRt = roundTripDedup.get(rtDedupKey);
          if (prevRt === undefined || dedupTieBreak(rt, prevRt) < 0) {
            roundTripDedup.set(rtDedupKey, rt);
          }
        }

        sets.push({
          originRegionId: pair.originRegionId,
          destinationRegionId: pair.destinationRegionId,
          odDistanceKm: pair.odDistanceKm,
          oneWay: capCandidates([...oneWayDedup.values()]),
          roundTrip: capCandidates([...roundTripDedup.values()]),
        });
      }

      sets.sort((a, b) => {
        const c = compareUtf16(a.originRegionId, b.originRegionId);
        return c !== 0 ? c : compareUtf16(a.destinationRegionId, b.destinationRegionId);
      });
      return sets;
    }

    const airlinePool = ['AA', 'BA', 'LH', 'UA', 'IND'];

    for (let worldSeed = 1; worldSeed <= 25; worldSeed += 1) {
      let rng = normalizeSeed(worldSeed * 7919);

      const regions: RegionNode[] = [];
      for (let r = 0; r < 4; r += 1) {
        const latStep = nextRandom(rng);
        const lonStep = nextRandom(latStep.nextState);
        rng = lonStep.nextState;
        regions.push({
          id: r % 2 === 0 ? `Reg_${String(r)}` : `reg_${String(r)}`,
          lat: -20 + latStep.value * 40,
          lon: -20 + lonStep.value * 40,
          population: 1_500_000,
          gdpPerCapita: 40_000,
          tourismAppeal: 0.5,
          businessIndex: 0.5,
          seasonalityFactor: 1,
        });
      }

      const airports: AirportNode[] = [];
      for (let a = 0; a < 6; a += 1) {
        if (a === 5 && airports[0] !== undefined) {
          airports.push({
            id: `apt_${String(a)}`,
            lat: airports[0].lat,
            lon: airports[0].lon,
            active: true,
            minConnectionMinutes: 25,
            transferFrictionMinutes: 10,
          });
          continue;
        }
        const latStep = nextRandom(rng);
        const lonStep = nextRandom(latStep.nextState);
        rng = lonStep.nextState;
        airports.push({
          id: a % 2 === 0 ? `APT_${String(a)}` : `apt_${String(a)}`,
          lat: -20 + latStep.value * 40,
          lon: -20 + lonStep.value * 40,
          active: true,
          minConnectionMinutes: 25,
          transferFrictionMinutes: 10,
        });
      }

      const groundBridges: GroundBridge[] = [];
      for (let r = 0; r < regions.length; r += 1) {
        const region = regions[r];
        const primaryAirport = airports[r];
        const sharedAirport = airports[(r + 1) % airports.length];
        if (region !== undefined && primaryAirport !== undefined) {
          const minStep = nextInt(rng, 40);
          const costStep = nextInt(minStep.state, 30);
          rng = costStep.state;
          groundBridges.push({
            regionId: region.id,
            airportId: primaryAirport.id,
            travelMinutes: minStep.value,
            transitCost: costStep.value,
          });
        }
        if (
          region !== undefined &&
          sharedAirport !== undefined &&
          sharedAirport.id !== primaryAirport?.id
        ) {
          const flag = nextRandom(rng);
          rng = flag.nextState;
          if (flag.value < 0.45) {
            groundBridges.push({
              regionId: region.id,
              airportId: sharedAirport.id,
              travelMinutes: 35,
              transitCost: 18,
            });
          }
        }
      }

      const flightEdges: FlightEdge[] = [];
      for (let e = 0; e < 18; e += 1) {
        const origPick = nextInt(rng, airports.length);
        const destOffset = nextInt(origPick.state, airports.length - 1);
        const airlinePick = nextInt(destOffset.state, airlinePool.length);
        const freqPick = nextInt(airlinePick.state, 60);
        const minPick = nextInt(freqPick.state, 180);
        const relStep = nextRandom(minPick.state);
        const gqStep = nextRandom(relStep.nextState);
        const maskPick = nextInt(gqStep.nextState, 15);
        rng = maskPick.state;

        const orig = airports[origPick.value];
        const dest = airports[(origPick.value + 1 + destOffset.value) % airports.length];
        const airlineId = airlinePool[airlinePick.value];
        if (orig === undefined || dest === undefined || airlineId === undefined) {
          continue;
        }

        const cabinMask = maskPick.value + 1;
        const cabins: CabinOffer[] = [];
        for (let cIdx = 0; cIdx < CABIN_CLASSES.length; cIdx += 1) {
          const cabin = CABIN_CLASSES[cIdx];
          if (cabin !== undefined && (cabinMask & (1 << cIdx)) !== 0) {
            const farePick = nextInt(rng, 400);
            const qualStep = nextRandom(farePick.state);
            rng = qualStep.nextState;
            cabins.push({
              cabin,
              seatsOffered: 50 + cIdx * 20,
              fare: 80 + cIdx * 120 + farePick.value,
              quality: Number(qualStep.value.toFixed(3)),
            });
          }
        }

        flightEdges.push({
          id: e % 2 === 0 ? `F_${String(e)}` : `f_${String(e)}`,
          airlineId,
          originAirportId: orig.id,
          destinationAirportId: dest.id,
          frequencyPerTurn: 10 + freqPick.value,
          flightMinutes: 30 + minPick.value,
          reliability: Number((0.6 + relStep.value * 0.4).toFixed(3)),
          groundQuality: Number(gqStep.value.toFixed(3)),
          cabins,
        });
      }

      const rawInput: DemandEngineInput = {
        regions,
        airports,
        groundBridges,
        flightEdges,
        alliances: [
          { id: 'ONEWORLD', airlineIds: ['AA', 'BA'] },
          { id: 'STAR', airlineIds: ['LH', 'UA'] },
        ],
        eraConfig: { maxCircuityRatio: 2.5, maxElapsedTimeRatio: 4.0 },
      };

      const validated = validateDemandInput(rawInput);
      expect(validated.ok).toBe(true);
      if (!validated.ok) {
        continue;
      }

      const paths = discoverPhysicalPaths(validated.normalized);
      const actual = buildCandidateItineraries(paths, validated.normalized);
      const expected = oracleBuildCandidateItineraries(paths, validated.normalized);
      expect(actual).toEqual(expected);

      const shuffledPaths = shuffleWithSeed(paths, rng);
      const shuffledEdges = shuffleWithSeed(
        validated.normalized.flightEdges.map((edge) => ({
          ...edge,
          cabins: shuffleWithSeed(edge.cabins, shuffledPaths.state).shuffled,
        })),
        shuffledPaths.state,
      );
      const shuffledAlliances = shuffleWithSeed(
        validated.normalized.alliances,
        shuffledEdges.state,
      );
      const permuted = buildCandidateItineraries(shuffledPaths.shuffled, {
        ...validated.normalized,
        flightEdges: shuffledEdges.shuffled,
        alliances: shuffledAlliances.shuffled,
      });
      expect(permuted).toEqual(actual);

      const globalKeys = new Set<string>();
      const allianceByAirline = new Map<string, string>([
        ['AA', 'ONEWORLD'],
        ['BA', 'ONEWORLD'],
        ['LH', 'STAR'],
        ['UA', 'STAR'],
      ]);

      for (const set of actual) {
        for (const list of [set.oneWay, set.roundTrip]) {
          const capCounts = new Map<string, number>();
          for (let i = 0; i < list.length; i += 1) {
            const cand = list[i];
            if (cand === undefined) {
              continue;
            }
            if (i > 0) {
              const prev = list[i - 1];
              if (prev !== undefined) {
                expect(compareUtf16(prev.itineraryKey, cand.itineraryKey)).toBeLessThan(0);
              }
            }
            expect(globalKeys.has(cand.itineraryKey)).toBe(false);
            globalKeys.add(cand.itineraryKey);

            const capKey = `${cand.primaryAirlineId}|${cand.targetCabin}`;
            const nextCount = (capCounts.get(capKey) ?? 0) + 1;
            capCounts.set(capKey, nextCount);
            expect(nextCount).toBeLessThanOrEqual(MAX_CANDIDATES_PER_CARRIER_CABIN);

            const allLegs = [...cand.outboundLegs, ...cand.returnLegs];
            const touchedEdges = new Set(allLegs.map((l) => l.flightEdgeId));
            expect(touchedEdges.size).toBe(allLegs.length);

            const exactAirFare = allLegs.reduce((s, l) => s + l.fare, 0);
            expect(cand.airFare).toBe(exactAirFare);
            expect(Number.isSafeInteger(cand.airFare)).toBe(true);
            expect(Number.isFinite(cand.totalCost)).toBe(true);
            expect(Number.isFinite(cand.elapsedMinutes)).toBe(true);
            expect(Number.isFinite(cand.baseDisutility)).toBe(true);
            expect(cand.cabinQuality).toBeGreaterThanOrEqual(0);
            expect(cand.cabinQuality).toBeLessThanOrEqual(1);
            expect(cand.groundQuality).toBeGreaterThanOrEqual(0);
            expect(cand.groundQuality).toBeLessThanOrEqual(1);
            expect(cand.effectiveCabinRank).toBeGreaterThanOrEqual(0);
            expect(cand.effectiveCabinRank).toBeLessThanOrEqual(3);
            expect(cand.reliability).toBeGreaterThanOrEqual(0);
            expect(cand.reliability).toBeLessThanOrEqual(1);

            const primaryAlliance = allianceByAirline.get(cand.primaryAirlineId);
            for (const retLeg of cand.returnLegs) {
              const sameOrAllied =
                retLeg.airlineId === cand.primaryAirlineId ||
                (primaryAlliance !== undefined &&
                  allianceByAirline.get(retLeg.airlineId) === primaryAlliance);
              expect(sameOrAllied).toBe(true);
            }
          }
        }
      }
    }
  });
});
