import { describe, expect, it } from 'vitest';
import {
  allocateCapacityWithSpillover,
  DEFAULT_ERA_CONFIG,
  evaluateSegmentChoices,
} from '@/engine/index';
import { formatLegCabinKey } from '@/engine/demand/spillover';
import type {
  CabinClass,
  CandidateItinerary,
  EraConfig,
  FlightEdge,
  NormalizedDemandInput,
  SelectedLegCabin,
  SpilloverPoolInput,
} from '@/engine/index';

function makeLeg(
  flightEdgeId: string,
  airlineId: string,
  originAirportId: string,
  destinationAirportId: string,
  cabin: CabinClass,
  fare: number,
  options?: Partial<SelectedLegCabin>,
): SelectedLegCabin {
  return {
    flightEdgeId,
    airlineId,
    originAirportId,
    destinationAirportId,
    cabin,
    fare,
    quality: options?.quality ?? 0.7,
    flightDistanceKm: options?.flightDistanceKm ?? 1000,
    flightMinutes: options?.flightMinutes ?? 120,
    frequencyPerTurn: options?.frequencyPerTurn ?? 30,
    reliability: options?.reliability ?? 0.95,
    groundQuality: options?.groundQuality ?? 0.8,
  };
}

function makeEdge(
  id: string,
  airlineId: string,
  originAirportId: string,
  destinationAirportId: string,
  cabins: readonly {
    readonly cabin: CabinClass;
    readonly seatsOffered: number;
    readonly fare: number;
    readonly quality?: number;
  }[],
): FlightEdge {
  return {
    id,
    airlineId,
    originAirportId,
    destinationAirportId,
    frequencyPerTurn: 30,
    flightMinutes: 120,
    reliability: 0.95,
    groundQuality: 0.8,
    cabins: cabins.map((offer) => ({
      cabin: offer.cabin,
      seatsOffered: offer.seatsOffered,
      fare: offer.fare,
      quality: offer.quality ?? 0.7,
    })),
  };
}

function makeCandidate(
  itineraryKey: string,
  outboundLegs: readonly SelectedLegCabin[],
  returnLegs: readonly SelectedLegCabin[] = [],
  overrides?: Partial<CandidateItinerary>,
): CandidateItinerary {
  const firstOut = outboundLegs[0];
  const lastOut = outboundLegs[outboundLegs.length - 1];
  const tripType = returnLegs.length > 0 ? 'round_trip' : 'one_way';
  const outboundStops = Math.max(0, outboundLegs.length - 1);
  const returnStops = returnLegs.length > 0 ? Math.max(0, returnLegs.length - 1) : 0;
  const totalFare = [...outboundLegs, ...returnLegs].reduce((sum, leg) => sum + leg.fare, 0);
  const totalMinutes = [...outboundLegs, ...returnLegs].reduce(
    (sum, leg) => sum + leg.flightMinutes,
    0,
  );
  return {
    itineraryKey,
    tripType,
    originRegionId: overrides?.originRegionId ?? 'R1',
    destinationRegionId: overrides?.destinationRegionId ?? 'R2',
    targetCabin: overrides?.targetCabin ?? firstOut?.cabin ?? 'economy',
    primaryAirlineId: overrides?.primaryAirlineId ?? firstOut?.airlineId ?? 'A1',
    outboundOriginAirportId: firstOut?.originAirportId ?? 'AP1',
    outboundDestinationAirportId: lastOut?.destinationAirportId ?? 'AP2',
    outboundLegs,
    returnLegs,
    isNonStop: outboundStops === 0 && returnStops === 0,
    outboundStops,
    returnStops,
    averageStops: tripType === 'round_trip' ? (outboundStops + returnStops) / 2 : outboundStops,
    allianceTransfers: overrides?.allianceTransfers ?? 0,
    airFare: overrides?.airFare ?? totalFare,
    totalCost: overrides?.totalCost ?? totalFare,
    elapsedMinutes: overrides?.elapsedMinutes ?? totalMinutes,
    cabinQuality: overrides?.cabinQuality ?? 0.7,
    effectiveCabinRank: overrides?.effectiveCabinRank ?? 0,
    groundQuality: overrides?.groundQuality ?? 0.8,
    effectiveFrequency: overrides?.effectiveFrequency ?? 30,
    reliability: overrides?.reliability ?? 0.95,
    baseDisutility: overrides?.baseDisutility ?? 1,
    outboundGroundAccessMinutes: overrides?.outboundGroundAccessMinutes ?? 20,
    returnGroundAccessMinutes:
      overrides?.returnGroundAccessMinutes ?? (tripType === 'round_trip' ? 20 : 0),
  };
}

function makeInput(
  flightEdges: readonly FlightEdge[],
  eraOverrides?: Partial<EraConfig>,
): NormalizedDemandInput {
  return {
    regions: [],
    affinities: [],
    airports: [],
    groundBridges: [],
    flightEdges,
    brandMemories: [],
    alliances: [],
    eraConfig: {
      ...DEFAULT_ERA_CONFIG,
      ...eraOverrides,
    },
  };
}

function makePoolClean(
  segment: SpilloverPoolInput['segment'],
  candidates: readonly CandidateItinerary[],
  potentialDemand: number,
  options?: Partial<Omit<SpilloverPoolInput, 'segment' | 'candidates' | 'potentialDemand'>>,
): SpilloverPoolInput {
  const base: SpilloverPoolInput = {
    originRegionId: options?.originRegionId ?? 'R1',
    destinationRegionId: options?.destinationRegionId ?? 'R2',
    odDistanceKm: options?.odDistanceKm ?? 1000,
    segment,
    tripType: options?.tripType ?? 'one_way',
    potentialDemand,
    candidates,
    brandMemoriesByAirline: options?.brandMemoriesByAirline ?? {
      A1: { awareness: 1, reputation: 0.7, ffpLockIn: 0.2 },
    },
  };
  if (options?.railCompetitionFactor !== undefined) {
    return { ...base, railCompetitionFactor: options.railCompetitionFactor };
  }
  return base;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      const record = value as Record<string, unknown>;
      deepFreeze(record[key]);
    }
  }
  return value;
}

function sumLegSettled(
  committed: Readonly<Record<string, number>>,
  candidates: readonly CandidateItinerary[],
  flightEdgeId: string,
  cabin: CabinClass,
): number {
  let total = 0;
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate.itineraryKey)) {
      continue;
    }
    seen.add(candidate.itineraryKey);
    const touches = [...candidate.outboundLegs, ...candidate.returnLegs].some(
      (leg) => leg.flightEdgeId === flightEdgeId && leg.cabin === cabin,
    );
    if (touches) {
      total += committed[candidate.itineraryKey] ?? 0;
    }
  }
  return total;
}

describe('allocateCapacityWithSpillover', () => {
  it('returns iterationsRun 0 when pools are empty or have no active flight strata', () => {
    const edge = makeEdge('E1', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 100, fare: 100 },
    ]);
    const input = makeInput([edge]);

    const emptyResult = allocateCapacityWithSpillover([], input);
    expect(emptyResult.iterationsRun).toBe(0);
    expect(emptyResult.residualSpill).toBe(0);
    expect(emptyResult.committedTripsByItinerary).toEqual({});
    expect(emptyResult.legCabinSpilledDemand).toEqual({ 'E1:economy': 0 });
    expect(emptyResult.poolOutcomes).toEqual([]);

    const candidate = makeCandidate('OW_E1', [makeLeg('E1', 'A1', 'AP1', 'AP2', 'economy', 100)]);
    const inactiveResult = allocateCapacityWithSpillover(
      [
        makePoolClean('budget', [candidate], 0),
        makePoolClean('leisure', [], 50),
        makePoolClean('business', [candidate], 40, {
          brandMemoriesByAirline: { A1: { awareness: 0, reputation: 0.5, ffpLockIn: 0 } },
        }),
      ],
      input,
    );

    expect(inactiveResult.iterationsRun).toBe(0);
    expect(inactiveResult.residualSpill).toBe(0);
    expect(inactiveResult.committedTripsByItinerary).toEqual({});
    expect(inactiveResult.legCabinSpilledDemand).toEqual({ 'E1:economy': 0 });
    expect(inactiveResult.poolOutcomes).toHaveLength(3);
    for (const outcome of inactiveResult.poolOutcomes) {
      expect(outcome.poolSettledInt).toBe(0);
      expect(outcome.poolTargetInt).toBe(0);
      expect(outcome.capBlockedRemainders).toBe(0);
      expect(outcome.continuousCommittedFlyDemand).toBe(0);
      expect(outcome.unconstrainedPass1FlyDemand).toBe(0);
      expect(outcome.residualSpill).toBe(0);
      expect(outcome.settledTripsByItinerary).toEqual({});
    }
  });

  it('commits unsaturated pools in a single pass with zero spill and sorted keys', () => {
    const e1 = makeEdge('E_Z', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 200, fare: 100 },
    ]);
    const e2 = makeEdge('E_A', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 200, fare: 100 },
    ]);
    const input = makeInput([e1, e2]);
    const cZ = makeCandidate('ITIN_Z', [makeLeg('E_Z', 'A1', 'AP1', 'AP2', 'economy', 100)]);
    const cA = makeCandidate('ITIN_A', [makeLeg('E_A', 'A1', 'AP1', 'AP2', 'economy', 100)]);
    const pools = [makePoolClean('budget', [cZ, cA], 100, { railCompetitionFactor: 0 })];

    const frozenPools = deepFreeze(pools);
    const frozenInput = deepFreeze(input);
    const result = allocateCapacityWithSpillover(frozenPools, frozenInput);

    expect(result.iterationsRun).toBe(1);
    expect(result.residualSpill).toBe(0);
    expect(Object.keys(result.legCabinSpilledDemand)).toEqual(['E_A:economy', 'E_Z:economy']);
    expect(result.legCabinSpilledDemand['E_A:economy']).toBe(0);
    expect(result.legCabinSpilledDemand['E_Z:economy']).toBe(0);
    expect(Object.keys(result.committedTripsByItinerary)).toEqual(['ITIN_A', 'ITIN_Z']);

    const outcome = result.poolOutcomes[0];
    expect(outcome).toBeDefined();
    expect(outcome?.capBlockedRemainders).toBe(0);
    expect(outcome?.poolSettledInt).toBe(outcome?.poolTargetInt);
    expect(outcome?.continuousCommittedFlyDemand).toBeCloseTo(
      outcome?.unconstrainedPass1FlyDemand ?? -1,
      9,
    );
    expect(Object.keys(outcome?.settledTripsByItinerary ?? {})).toEqual(['ITIN_A', 'ITIN_Z']);
  });

  it('prevents phantom spill on an unsaturated trunk leg when a connecting feeder overflows', () => {
    const trunk = makeEdge('TRUNK', 'A1', 'HUB', 'DEST', [
      { cabin: 'economy', seatsOffered: 100, fare: 90 },
    ]);
    const feeder = makeEdge('FEEDER', 'A1', 'ORG', 'HUB', [
      { cabin: 'economy', seatsOffered: 10, fare: 60 },
    ]);
    const input = makeInput([trunk, feeder]);

    const localTrunk = makeCandidate('LOCAL_TRUNK', [
      makeLeg('TRUNK', 'A1', 'HUB', 'DEST', 'economy', 90),
    ]);
    const connecting = makeCandidate('CONN_FEEDER_TRUNK', [
      makeLeg('FEEDER', 'A1', 'ORG', 'HUB', 'economy', 60),
      makeLeg('TRUNK', 'A1', 'HUB', 'DEST', 'economy', 90),
    ]);

    const localPool = makePoolClean('budget', [localTrunk], 85, {
      originRegionId: 'R_HUB',
      destinationRegionId: 'R_DEST',
      railCompetitionFactor: 0,
    });
    const connPool = makePoolClean('budget', [connecting], 60, {
      originRegionId: 'R_ORG',
      destinationRegionId: 'R_DEST',
      railCompetitionFactor: 0,
    });

    const localChoice = evaluateSegmentChoices(
      {
        originRegionId: localPool.originRegionId,
        destinationRegionId: localPool.destinationRegionId,
        odDistanceKm: localPool.odDistanceKm,
        segment: localPool.segment,
        tripType: localPool.tripType,
        candidates: localPool.candidates,
        railCompetitionFactor: 0,
        brandMemoriesByAirline: localPool.brandMemoriesByAirline,
      },
      input.eraConfig,
    );
    const connChoice = evaluateSegmentChoices(
      {
        originRegionId: connPool.originRegionId,
        destinationRegionId: connPool.destinationRegionId,
        odDistanceKm: connPool.odDistanceKm,
        segment: connPool.segment,
        tripType: connPool.tripType,
        candidates: connPool.candidates,
        railCompetitionFactor: 0,
        brandMemoriesByAirline: connPool.brandMemoriesByAirline,
      },
      input.eraConfig,
    );

    const expectedLocalContinuous = 85 * localChoice.flyProbability;
    const expectedConnUnconstrained = 60 * connChoice.flyProbability;
    expect(expectedLocalContinuous).toBeLessThan(90);
    expect(expectedConnUnconstrained).toBeGreaterThan(20);
    expect(expectedLocalContinuous + expectedConnUnconstrained).toBeGreaterThan(100);

    const result = allocateCapacityWithSpillover([localPool, connPool], input);

    expect(result.legCabinSpilledDemand['FEEDER:economy']).toBeGreaterThan(0);
    expect(result.legCabinSpilledDemand['TRUNK:economy']).toBe(0);

    const localOutcome = result.poolOutcomes[0];
    const connOutcome = result.poolOutcomes[1];
    expect(localOutcome?.continuousCommittedFlyDemand).toBeCloseTo(expectedLocalContinuous, 9);
    expect(connOutcome?.continuousCommittedFlyDemand).toBeCloseTo(10, 9);
    expect(result.committedTripsByItinerary['CONN_FEEDER_TRUNK']).toBe(10);
    expect(result.committedTripsByItinerary['LOCAL_TRUNK']).toBe(
      Math.floor(expectedLocalContinuous),
    );
    expect(
      sumLegSettled(result.committedTripsByItinerary, [localTrunk, connecting], 'TRUNK', 'economy'),
    ).toBeLessThanOrEqual(100);
    expect(
      sumLegSettled(
        result.committedTripsByItinerary,
        [localTrunk, connecting],
        'FEEDER',
        'economy',
      ),
    ).toBeLessThanOrEqual(10);
  });

  it('recaptures spilled demand onto an alternate cabin and rival carrier on subsequent passes', () => {
    const primary = makeEdge('E1', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 20, fare: 80, quality: 0.7 },
      { cabin: 'business', seatsOffered: 50, fare: 200, quality: 0.9 },
    ]);
    const rival = makeEdge('E2', 'A2', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 60, fare: 110, quality: 0.65 },
    ]);
    const input = makeInput([primary, rival]);

    const c1Eco = makeCandidate('A1_ECO', [makeLeg('E1', 'A1', 'AP1', 'AP2', 'economy', 80)]);
    const c1Biz = makeCandidate(
      'A1_BIZ',
      [makeLeg('E1', 'A1', 'AP1', 'AP2', 'business', 200, { quality: 0.9 })],
      [],
      { targetCabin: 'business', effectiveCabinRank: 2, cabinQuality: 0.9 },
    );
    const c2Eco = makeCandidate('A2_ECO', [makeLeg('E2', 'A2', 'AP1', 'AP2', 'economy', 110)], [], {
      primaryAirlineId: 'A2',
    });

    const pool = makePoolClean('leisure', [c1Eco, c1Biz, c2Eco], 100, {
      railCompetitionFactor: 0,
      brandMemoriesByAirline: {
        A1: { awareness: 1, reputation: 0.8, ffpLockIn: 0.2 },
        A2: { awareness: 1, reputation: 0.7, ffpLockIn: 0.1 },
      },
    });

    const result = allocateCapacityWithSpillover([pool], input);

    expect(result.iterationsRun).toBeGreaterThanOrEqual(2);
    expect(result.legCabinSpilledDemand['E1:economy']).toBeGreaterThan(0);
    expect(result.committedTripsByItinerary['A1_ECO']).toBeLessThanOrEqual(20);
    expect(
      (result.committedTripsByItinerary['A2_ECO'] ?? 0) +
        (result.committedTripsByItinerary['A1_BIZ'] ?? 0),
    ).toBeGreaterThan(0);
    expect(result.poolOutcomes[0]?.continuousCommittedFlyDemand ?? 0).toBeGreaterThan(20);
  });

  it('releases paired return-leg capacity when an outbound round-trip leg bottlenecks', () => {
    const outEdge = makeEdge('OUT', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 10, fare: 100 },
    ]);
    const retEdge = makeEdge('RET', 'A1', 'AP2', 'AP1', [
      { cabin: 'economy', seatsOffered: 100, fare: 100 },
    ]);
    const input = makeInput([outEdge, retEdge]);

    const rt = makeCandidate(
      'RT_OUT_RET',
      [makeLeg('OUT', 'A1', 'AP1', 'AP2', 'economy', 100)],
      [makeLeg('RET', 'A1', 'AP2', 'AP1', 'economy', 100)],
    );
    const owRet = makeCandidate(
      'OW_RET',
      [makeLeg('RET', 'A1', 'AP2', 'AP1', 'economy', 100)],
      [],
      {
        originRegionId: 'R2',
        destinationRegionId: 'R1',
      },
    );

    const rtPool = makePoolClean('budget', [rt], 80, {
      tripType: 'round_trip',
      railCompetitionFactor: 0,
    });
    const owPool = makePoolClean('budget', [owRet], 80, {
      originRegionId: 'R2',
      destinationRegionId: 'R1',
      tripType: 'one_way',
      railCompetitionFactor: 0,
    });

    const owChoice = evaluateSegmentChoices(
      {
        originRegionId: 'R2',
        destinationRegionId: 'R1',
        odDistanceKm: 1000,
        segment: 'budget',
        tripType: 'one_way',
        candidates: [owRet],
        railCompetitionFactor: 0,
        brandMemoriesByAirline: owPool.brandMemoriesByAirline,
      },
      input.eraConfig,
    );

    const result = allocateCapacityWithSpillover([rtPool, owPool], input);

    expect(result.legCabinSpilledDemand['OUT:economy']).toBeGreaterThan(0);
    expect(result.legCabinSpilledDemand['RET:economy']).toBe(0);
    expect(result.committedTripsByItinerary['RT_OUT_RET']).toBe(10);
    expect(result.poolOutcomes[1]?.continuousCommittedFlyDemand).toBeCloseTo(
      80 * owChoice.flyProbability,
      9,
    );
    expect(
      sumLegSettled(result.committedTripsByItinerary, [rt, owRet], 'RET', 'economy'),
    ).toBeLessThanOrEqual(100);
  });

  it('splits spilled demand evenly across tied bottleneck legs', () => {
    const outEdge = makeEdge('LEG_1', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 15, fare: 90 },
    ]);
    const retEdge = makeEdge('LEG_2', 'A1', 'AP2', 'AP1', [
      { cabin: 'economy', seatsOffered: 15, fare: 90 },
    ]);
    const input = makeInput([outEdge, retEdge]);

    const rt = makeCandidate(
      'RT_TIED',
      [makeLeg('LEG_1', 'A1', 'AP1', 'AP2', 'economy', 90)],
      [makeLeg('LEG_2', 'A1', 'AP2', 'AP1', 'economy', 90)],
    );
    const pool = makePoolClean('budget', [rt], 100, {
      tripType: 'round_trip',
      railCompetitionFactor: 0,
    });

    const choice = evaluateSegmentChoices(
      {
        originRegionId: pool.originRegionId,
        destinationRegionId: pool.destinationRegionId,
        odDistanceKm: pool.odDistanceKm,
        segment: pool.segment,
        tripType: pool.tripType,
        candidates: pool.candidates,
        railCompetitionFactor: 0,
        brandMemoriesByAirline: pool.brandMemoriesByAirline,
      },
      input.eraConfig,
    );
    const expectedSpill = 100 * choice.flyProbability - 15;
    expect(expectedSpill).toBeGreaterThan(0);

    const result = allocateCapacityWithSpillover([pool], input);

    expect(result.legCabinSpilledDemand['LEG_1:economy']).toBeCloseTo(expectedSpill / 2, 9);
    expect(result.legCabinSpilledDemand['LEG_2:economy']).toBeCloseTo(expectedSpill / 2, 9);
    expect(result.committedTripsByItinerary['RT_TIED']).toBe(15);
  });

  it('saturates exact-fill legs (<= 1e-9) post-commit without zombie capacity or negative rMin', () => {
    const exactEdge = makeEdge('EXACT', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 50, fare: 100 },
    ]);
    const overflowEdge = makeEdge('OVER', 'A1', 'AP1', 'AP3', [
      { cabin: 'economy', seatsOffered: 5, fare: 100 },
    ]);
    const input = makeInput([exactEdge, overflowEdge]);

    const exactCandidate = makeCandidate('EXACT_ITIN', [
      makeLeg('EXACT', 'A1', 'AP1', 'AP2', 'economy', 100),
    ]);
    const exactChoice = evaluateSegmentChoices(
      {
        originRegionId: 'R1',
        destinationRegionId: 'R2',
        odDistanceKm: 1000,
        segment: 'budget',
        tripType: 'one_way',
        candidates: [exactCandidate],
        railCompetitionFactor: 0,
        brandMemoriesByAirline: { A1: { awareness: 1, reputation: 0.7, ffpLockIn: 0.2 } },
      },
      input.eraConfig,
    );
    const exactPotential = 50 / exactChoice.flyProbability;

    const overCandidate = makeCandidate(
      'OVER_ITIN',
      [makeLeg('OVER', 'A1', 'AP1', 'AP3', 'economy', 100)],
      [],
      { destinationRegionId: 'R3' },
    );

    const result = allocateCapacityWithSpillover(
      [
        makePoolClean('budget', [exactCandidate], exactPotential, { railCompetitionFactor: 0 }),
        makePoolClean('budget', [overCandidate], 80, {
          destinationRegionId: 'R3',
          railCompetitionFactor: 0,
        }),
      ],
      input,
    );

    expect(result.legCabinSpilledDemand['EXACT:economy']).toBe(0);
    expect(result.legCabinSpilledDemand['OVER:economy']).toBeGreaterThan(0);
    expect(result.committedTripsByItinerary['EXACT_ITIN']).toBe(50);
    expect(result.committedTripsByItinerary['OVER_ITIN']).toBe(5);
    expect(Number.isFinite(result.residualSpill)).toBe(true);
  });

  it('bounds largest-remainder integer settlement to poolTargetInt in fragmented sparse markets', () => {
    const edges: FlightEdge[] = [];
    const candidates: CandidateItinerary[] = [];

    for (let i = 0; i < 12; i += 1) {
      const id = `E${String(i).padStart(2, '0')}`;
      const airlineId = `A${String(i).padStart(2, '0')}`;
      edges.push(
        makeEdge(id, airlineId, `AP${String(i)}`, 'HUB', [
          { cabin: 'economy', seatsOffered: 100, fare: 100 },
        ]),
      );
      candidates.push(
        makeCandidate(
          `ITIN_${String(i).padStart(2, '0')}`,
          [makeLeg(id, airlineId, `AP${String(i)}`, 'HUB', 'economy', 100)],
          [],
          { primaryAirlineId: airlineId },
        ),
      );
    }

    const brandMemoriesByAirline: Record<
      string,
      { awareness: number; reputation: number; ffpLockIn: number }
    > = {};
    for (let i = 0; i < 12; i += 1) {
      brandMemoriesByAirline[`A${String(i).padStart(2, '0')}`] = {
        awareness: 1,
        reputation: 0.7,
        ffpLockIn: 0.1,
      };
    }

    const input = makeInput(edges);
    const pool = makePoolClean('first', candidates, 3.9, {
      railCompetitionFactor: 0,
      brandMemoriesByAirline,
    });
    const result = allocateCapacityWithSpillover([pool], input);

    const outcome = result.poolOutcomes[0];
    expect(outcome).toBeDefined();
    expect(outcome?.poolTargetInt).toBe(
      Math.min(3, Math.floor(outcome?.continuousCommittedFlyDemand ?? 0)),
    );
    expect(outcome?.poolSettledInt).toBe(outcome?.poolTargetInt);
    expect(outcome?.capBlockedRemainders).toBe(0);

    const totalBoarded = Object.values(result.committedTripsByItinerary).reduce(
      (sum, count) => sum + count,
      0,
    );
    expect(totalBoarded).toBe(outcome?.poolTargetInt);
    expect(Object.keys(result.committedTripsByItinerary)).toEqual(
      ['ITIN_00', 'ITIN_01', 'ITIN_02'].slice(0, outcome?.poolTargetInt ?? 0),
    );
  });

  it('activates 1-ULP pre-floor scaling guard without exceeding pool potentialDemand', () => {
    const edges: FlightEdge[] = [];
    const candidates: CandidateItinerary[] = [];
    const brandMemoriesByAirline: Record<
      string,
      { awareness: number; reputation: number; ffpLockIn: number }
    > = {};

    for (let i = 0; i < 6; i += 1) {
      const id = `U${String(i)}`;
      const airlineId = `UA${String(i)}`;
      edges.push(
        makeEdge(id, airlineId, `UAP${String(i)}`, 'UHUB', [
          { cabin: 'first', seatsOffered: 100, fare: 1 },
        ]),
      );
      candidates.push(
        makeCandidate(
          `UITIN_${String(i)}`,
          [makeLeg(id, airlineId, `UAP${String(i)}`, 'UHUB', 'first', 1, { quality: 1 })],
          [],
          {
            primaryAirlineId: airlineId,
            targetCabin: 'first',
            effectiveCabinRank: 3,
            cabinQuality: 1,
            groundQuality: 1,
            reliability: 1,
            totalCost: 1,
            elapsedMinutes: 10,
            outboundGroundAccessMinutes: 0,
          },
        ),
      );
      brandMemoriesByAirline[airlineId] = { awareness: 1, reputation: 1, ffpLockIn: 1 };
    }

    const input = makeInput(edges);
    const pool = makePoolClean('first', candidates, 1, {
      odDistanceKm: 100_000,
      railCompetitionFactor: 0,
      brandMemoriesByAirline,
    });
    const result = allocateCapacityWithSpillover([pool], input);
    const outcome = result.poolOutcomes[0];
    expect(outcome).toBeDefined();
    expect(outcome?.continuousCommittedFlyDemand ?? Infinity).toBeLessThanOrEqual(1);
    expect(outcome?.poolSettledInt).toBe(1);
    expect(outcome?.poolTargetInt).toBe(1);
    expect(outcome?.capBlockedRemainders).toBe(0);
  });

  it('tracks capBlockedRemainders when integer packing blocks a second pool on shared unit-capacity legs', () => {
    const l1 = makeEdge('L1', 'A1', 'X1', 'X2', [{ cabin: 'first', seatsOffered: 1, fare: 1 }]);
    const l2 = makeEdge('L2', 'A1', 'X2', 'X3', [{ cabin: 'first', seatsOffered: 1, fare: 1 }]);
    const l3 = makeEdge('L3', 'A1', 'X3', 'X4', [{ cabin: 'first', seatsOffered: 1, fare: 1 }]);
    const l4 = makeEdge('L4', 'A1', 'X4', 'X5', [{ cabin: 'first', seatsOffered: 10, fare: 1 }]);
    const l5 = makeEdge('L5', 'A1', 'X5', 'X6', [{ cabin: 'first', seatsOffered: 10, fare: 1 }]);
    const input = makeInput([l1, l2, l3, l4, l5]);

    const baseOpts = {
      targetCabin: 'first' as const,
      effectiveCabinRank: 3,
      cabinQuality: 1,
      groundQuality: 1,
      reliability: 1,
      totalCost: 2,
      elapsedMinutes: 20,
      outboundGroundAccessMinutes: 0,
      returnGroundAccessMinutes: 0,
    };

    const i1 = makeCandidate(
      'I1_L1_L2',
      [
        makeLeg('L1', 'A1', 'X1', 'X2', 'first', 1, { quality: 1 }),
        makeLeg('L2', 'A1', 'X2', 'X3', 'first', 1, { quality: 1 }),
      ],
      [],
      baseOpts,
    );
    const i2 = makeCandidate(
      'I2_L3_L4',
      [
        makeLeg('L3', 'A1', 'X3', 'X4', 'first', 1, { quality: 1 }),
        makeLeg('L4', 'A1', 'X4', 'X5', 'first', 1, { quality: 1 }),
      ],
      [],
      baseOpts,
    );
    const i3 = makeCandidate(
      'I3_L1_L3',
      [
        makeLeg('L1', 'A1', 'X1', 'X2', 'first', 1, { quality: 1 }),
        makeLeg('L3', 'A1', 'X3', 'X4', 'first', 1, { quality: 1 }),
      ],
      [],
      baseOpts,
    );
    const i4 = makeCandidate(
      'I4_L2_L5',
      [
        makeLeg('L2', 'A1', 'X2', 'X3', 'first', 1, { quality: 1 }),
        makeLeg('L5', 'A1', 'X5', 'X6', 'first', 1, { quality: 1 }),
      ],
      [],
      baseOpts,
    );

    const highBrand = { A1: { awareness: 1, reputation: 1, ffpLockIn: 1 } };
    const p1 = makePoolClean('first', [i1, i2], 1, {
      originRegionId: 'R1',
      destinationRegionId: 'R2',
      odDistanceKm: 100_000,
      railCompetitionFactor: 0,
      brandMemoriesByAirline: highBrand,
    });
    const p2 = makePoolClean('first', [i3, i4], 1, {
      originRegionId: 'R3',
      destinationRegionId: 'R4',
      odDistanceKm: 100_000,
      railCompetitionFactor: 0,
      brandMemoriesByAirline: highBrand,
    });

    const result = allocateCapacityWithSpillover([p1, p2], input);
    const allItins = [i1, i2, i3, i4];

    expect(
      sumLegSettled(result.committedTripsByItinerary, allItins, 'L1', 'first'),
    ).toBeLessThanOrEqual(1);
    expect(
      sumLegSettled(result.committedTripsByItinerary, allItins, 'L2', 'first'),
    ).toBeLessThanOrEqual(1);
    expect(
      sumLegSettled(result.committedTripsByItinerary, allItins, 'L3', 'first'),
    ).toBeLessThanOrEqual(1);

    expect(result.poolOutcomes[0]?.poolTargetInt).toBe(1);
    expect(result.poolOutcomes[0]?.poolSettledInt).toBe(1);
    expect(result.poolOutcomes[0]?.capBlockedRemainders).toBe(0);
    expect(result.poolOutcomes[1]?.poolTargetInt).toBe(1);
    expect(result.poolOutcomes[1]?.poolSettledInt).toBe(0);
    expect(result.poolOutcomes[1]?.capBlockedRemainders).toBe(1);
  });

  it('caps outer passes at maxSpilloverIterations and reports residualSpill', () => {
    const e1 = makeEdge('E1', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 10, fare: 80 },
    ]);
    const e2 = makeEdge('E2', 'A2', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 10, fare: 85 },
    ]);
    const input = makeInput([e1, e2], { maxSpilloverIterations: 1 });

    const c1 = makeCandidate('C1', [makeLeg('E1', 'A1', 'AP1', 'AP2', 'economy', 80)]);
    const c2 = makeCandidate('C2', [makeLeg('E2', 'A2', 'AP1', 'AP2', 'economy', 85)], [], {
      primaryAirlineId: 'A2',
    });
    const pool = makePoolClean('budget', [c1, c2], 100, {
      railCompetitionFactor: 0,
      brandMemoriesByAirline: {
        A1: { awareness: 1, reputation: 0.7, ffpLockIn: 0.1 },
        A2: { awareness: 1, reputation: 0.7, ffpLockIn: 0.1 },
      },
    });

    const result = allocateCapacityWithSpillover([pool], input);

    expect(result.iterationsRun).toBe(1);
    expect(result.residualSpill).toBeGreaterThan(0);
    expect(result.poolOutcomes[0]?.residualSpill).toBeCloseTo(result.residualSpill, 9);
  });

  it('uses collision-free leg-cabin keys even when flightEdgeId contains colons', () => {
    const keyA = formatLegCabinKey('edge:economy', 'business');
    const keyB = formatLegCabinKey('edge', 'economy');
    expect(keyA).not.toBe(keyB);

    const edgeA = makeEdge('edge:economy', 'A1', 'AP1', 'AP2', [
      { cabin: 'business', seatsOffered: 5, fare: 200 },
    ]);
    const edgeB = makeEdge('edge', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 50, fare: 100 },
    ]);
    const input = makeInput([edgeA, edgeB]);

    const cA = makeCandidate(
      'C_A',
      [makeLeg('edge:economy', 'A1', 'AP1', 'AP2', 'business', 200)],
      [],
      { targetCabin: 'business', effectiveCabinRank: 2 },
    );
    const cB = makeCandidate('C_B', [makeLeg('edge', 'A1', 'AP1', 'AP2', 'economy', 100)]);
    const pool = makePoolClean('leisure', [cA, cB], 40, { railCompetitionFactor: 0 });

    const result = allocateCapacityWithSpillover([pool], input);

    expect(Object.keys(result.legCabinSpilledDemand).sort()).toEqual([keyA, keyB].sort());
    expect(result.committedTripsByItinerary['C_A'] ?? 0).toBeLessThanOrEqual(5);
    expect(result.committedTripsByItinerary['C_B'] ?? 0).toBeLessThanOrEqual(50);
  });

  it('handles pools with omitted railCompetitionFactor and enforces exact consistency with poolOutcomes', () => {
    const edge = makeEdge('E1', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 30, fare: 120 },
    ]);
    const input = makeInput([edge]);
    const candidate = makeCandidate('SHARED_ITIN', [
      makeLeg('E1', 'A1', 'AP1', 'AP2', 'economy', 120),
    ]);

    const result = allocateCapacityWithSpillover(
      [makePoolClean('budget', [candidate], 40), makePoolClean('leisure', [candidate], 40)],
      input,
    );

    const sumFromPools = result.poolOutcomes.reduce(
      (sum, outcome) => sum + (outcome.settledTripsByItinerary['SHARED_ITIN'] ?? 0),
      0,
    );
    expect(result.committedTripsByItinerary['SHARED_ITIN']).toBe(sumFromPools);
    expect(sumFromPools).toBeLessThanOrEqual(30);
    expect(Number.isSafeInteger(sumFromPools)).toBe(true);
  });

  it('breaks tied fractional remainders deterministically by pool order when itineraryKey matches', () => {
    const e1 = makeEdge('T1', 'A1', 'AP1', 'AP2', [{ cabin: 'first', seatsOffered: 1, fare: 1 }]);
    const e2 = makeEdge('T2', 'A2', 'AP1', 'AP2', [{ cabin: 'first', seatsOffered: 10, fare: 1 }]);
    const input = makeInput([e1, e2]);

    const c1 = makeCandidate('SHARED_A', [makeLeg('T1', 'A1', 'AP1', 'AP2', 'first', 1)], [], {
      targetCabin: 'first',
      effectiveCabinRank: 3,
      cabinQuality: 1,
      groundQuality: 1,
      reliability: 1,
      totalCost: 1,
      elapsedMinutes: 10,
      outboundGroundAccessMinutes: 0,
    });
    const c2 = makeCandidate('SHARED_B', [makeLeg('T2', 'A2', 'AP1', 'AP2', 'first', 1)], [], {
      primaryAirlineId: 'A2',
      targetCabin: 'first',
      effectiveCabinRank: 3,
      cabinQuality: 1,
      groundQuality: 1,
      reliability: 1,
      totalCost: 1,
      elapsedMinutes: 10,
      outboundGroundAccessMinutes: 0,
    });

    const brand = {
      A1: { awareness: 1, reputation: 1, ffpLockIn: 1 },
      A2: { awareness: 1, reputation: 1, ffpLockIn: 1 },
    };
    const result = allocateCapacityWithSpillover(
      [
        makePoolClean('first', [c1, c2], 1, {
          odDistanceKm: 100_000,
          railCompetitionFactor: 0,
          brandMemoriesByAirline: brand,
        }),
        makePoolClean('first', [c1, c2], 1, {
          odDistanceKm: 100_000,
          railCompetitionFactor: 0,
          brandMemoriesByAirline: brand,
        }),
      ],
      input,
    );

    expect(result.poolOutcomes[0]?.settledTripsByItinerary['SHARED_A']).toBe(1);
    expect(result.poolOutcomes[0]?.poolSettledInt).toBe(1);
    expect(result.poolOutcomes[1]?.settledTripsByItinerary['SHARED_B']).toBe(1);
    expect(result.poolOutcomes[1]?.poolSettledInt).toBe(1);
    expect(result.committedTripsByItinerary['SHARED_A']).toBe(1);
  });

  it('stops early when remaining unplaced demand falls below spilloverResidualThreshold', () => {
    const e1 = makeEdge('E1', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 10, fare: 80 },
    ]);
    const e2 = makeEdge('E2', 'A2', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 10, fare: 85 },
    ]);
    const input = makeInput([e1, e2], {
      maxSpilloverIterations: 10,
      spilloverResidualThreshold: 1000,
    });

    const c1 = makeCandidate('C1', [makeLeg('E1', 'A1', 'AP1', 'AP2', 'economy', 80)]);
    const c2 = makeCandidate('C2', [makeLeg('E2', 'A2', 'AP1', 'AP2', 'economy', 85)], [], {
      primaryAirlineId: 'A2',
    });
    const pool = makePoolClean('budget', [c1, c2], 50, {
      railCompetitionFactor: 0,
      brandMemoriesByAirline: {
        A1: { awareness: 1, reputation: 0.7, ffpLockIn: 0.1 },
        A2: { awareness: 1, reputation: 0.7, ffpLockIn: 0.1 },
      },
    });

    const result = allocateCapacityWithSpillover([pool], input);

    expect(result.iterationsRun).toBe(1);
    expect(result.residualSpill).toBeGreaterThan(0);
    expect(result.residualSpill).toBeLessThan(1000);
  });

  it('blocks boarding on a candidate referencing an unlisted leg-cabin with zero capacity', () => {
    const input = makeInput([]);
    const ghost = makeCandidate('GHOST', [
      makeLeg('MISSING_EDGE', 'A1', 'AP1', 'AP2', 'economy', 100),
    ]);
    const pool = makePoolClean('budget', [ghost], 50, { railCompetitionFactor: 0 });

    const result = allocateCapacityWithSpillover([pool], input);

    expect(result.committedTripsByItinerary).toEqual({});
    expect(result.legCabinSpilledDemand['MISSING_EDGE:economy']).toBeGreaterThan(0);
    expect(result.poolOutcomes[0]?.poolSettledInt).toBe(0);
  });

  it('deduplicates repeated leg-cabin keys within a hand-crafted itinerary before decrementing capacity', () => {
    const edge = makeEdge('DUP', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 10, fare: 100 },
    ]);
    const input = makeInput([edge]);
    const leg = makeLeg('DUP', 'A1', 'AP1', 'AP2', 'economy', 100);
    const dupCandidate = makeCandidate('DUP_ITIN', [leg, leg], [leg]);
    const pool = makePoolClean('budget', [dupCandidate], 8, { railCompetitionFactor: 0 });

    const result = allocateCapacityWithSpillover([pool], input);

    expect(result.legCabinSpilledDemand['DUP:economy']).toBe(0);
    expect(result.committedTripsByItinerary['DUP_ITIN']).toBeGreaterThan(0);
    expect(result.committedTripsByItinerary['DUP_ITIN']).toBeLessThanOrEqual(8);
  });

  it('enforces multi-stratum brand awareness ceilings across outer spillover passes when high-awareness carrier saturates', () => {
    const highAwareEdge = makeEdge('E_INCUMBENT', 'A1', 'AP1', 'AP2', [
      { cabin: 'business', seatsOffered: 10, fare: 150, quality: 0.9 },
    ]);
    const lowAwareEdge = makeEdge('E_ENTRANT', 'A2', 'AP1', 'AP2', [
      { cabin: 'business', seatsOffered: 200, fare: 150, quality: 0.9 },
    ]);
    const input = makeInput([highAwareEdge, lowAwareEdge]);

    const incumbent = makeCandidate(
      'INCUMBENT_BIZ',
      [makeLeg('E_INCUMBENT', 'A1', 'AP1', 'AP2', 'business', 150, { quality: 0.9 })],
      [],
      {
        primaryAirlineId: 'A1',
        targetCabin: 'business',
        effectiveCabinRank: 2,
        cabinQuality: 0.9,
      },
    );
    const entrant = makeCandidate(
      'ENTRANT_BIZ',
      [makeLeg('E_ENTRANT', 'A2', 'AP1', 'AP2', 'business', 150, { quality: 0.9 })],
      [],
      {
        primaryAirlineId: 'A2',
        targetCabin: 'business',
        effectiveCabinRank: 2,
        cabinQuality: 0.9,
      },
    );

    const pool = makePoolClean('business', [incumbent, entrant], 100, {
      odDistanceKm: 300_000,
      railCompetitionFactor: 0,
      brandMemoriesByAirline: {
        A1: { awareness: 1, reputation: 0.8, ffpLockIn: 0.3 },
        A2: { awareness: 0.3, reputation: 0.8, ffpLockIn: 0.3 },
      },
    });

    const result = allocateCapacityWithSpillover([pool], input);

    expect(result.iterationsRun).toBeGreaterThanOrEqual(2);
    expect(result.committedTripsByItinerary['INCUMBENT_BIZ']).toBe(10);
    expect(result.committedTripsByItinerary['ENTRANT_BIZ'] ?? 0).toBeGreaterThan(0);
    expect(result.committedTripsByItinerary['ENTRANT_BIZ'] ?? 0).toBeLessThanOrEqual(30);
    expect(result.poolOutcomes[0]?.continuousCommittedFlyDemand ?? 0).toBeLessThanOrEqual(
      40 + 1e-9,
    );
  });

  it('resolves a 3-step cascading bottleneck chain without phantom spill on downstream leg that clears after upstream rationing', () => {
    const l1 = makeEdge('L1', 'A1', 'ORG1', 'HUB1', [
      { cabin: 'economy', seatsOffered: 10, fare: 1 },
    ]);
    const l2 = makeEdge('L2', 'A1', 'HUB1', 'HUB2', [
      { cabin: 'economy', seatsOffered: 50, fare: 1 },
    ]);
    const l3 = makeEdge('L3', 'A1', 'HUB2', 'DEST', [
      { cabin: 'economy', seatsOffered: 100, fare: 1 },
    ]);
    const input = makeInput([l1, l2, l3]);

    const i12 = makeCandidate(
      'I_12',
      [
        makeLeg('L1', 'A1', 'ORG1', 'HUB1', 'economy', 1),
        makeLeg('L2', 'A1', 'HUB1', 'HUB2', 'economy', 1),
      ],
      [],
      { originRegionId: 'R_ORG1', destinationRegionId: 'R_HUB2', elapsedMinutes: 20, totalCost: 2 },
    );
    const i23 = makeCandidate(
      'I_23',
      [
        makeLeg('L2', 'A1', 'HUB1', 'HUB2', 'economy', 1),
        makeLeg('L3', 'A1', 'HUB2', 'DEST', 'economy', 1),
      ],
      [],
      { originRegionId: 'R_HUB1', destinationRegionId: 'R_DEST', elapsedMinutes: 20, totalCost: 2 },
    );
    const i3 = makeCandidate('I_3', [makeLeg('L3', 'A1', 'HUB2', 'DEST', 'economy', 1)], [], {
      originRegionId: 'R_HUB2',
      destinationRegionId: 'R_DEST',
      elapsedMinutes: 10,
      totalCost: 1,
    });

    const p12 = makePoolClean('budget', [i12], 100, {
      originRegionId: 'R_ORG1',
      destinationRegionId: 'R_HUB2',
      odDistanceKm: 300_000,
      railCompetitionFactor: 0,
    });
    const p23 = makePoolClean('budget', [i23], 80, {
      originRegionId: 'R_HUB1',
      destinationRegionId: 'R_DEST',
      odDistanceKm: 300_000,
      railCompetitionFactor: 0,
    });
    const p3 = makePoolClean('budget', [i3], 50, {
      originRegionId: 'R_HUB2',
      destinationRegionId: 'R_DEST',
      odDistanceKm: 300_000,
      railCompetitionFactor: 0,
    });

    const result = allocateCapacityWithSpillover([p12, p23, p3], input);

    expect(result.legCabinSpilledDemand['L1:economy']).toBeCloseTo(90, 9);
    expect(result.legCabinSpilledDemand['L2:economy']).toBeCloseTo(40, 9);
    expect(result.legCabinSpilledDemand['L3:economy']).toBe(0);
    expect(result.committedTripsByItinerary['I_12']).toBe(10);
    expect(result.committedTripsByItinerary['I_23']).toBe(40);
    expect(result.committedTripsByItinerary['I_3']).toBe(50);
  });

  it('guarantees strictly zero OD spilledDemand formula on unconstrained multi-stratum and multi-itinerary pools', () => {
    const edges = [
      makeEdge('U1', 'A1', 'AP1', 'AP2', [{ cabin: 'first', seatsOffered: 1000, fare: 1 }]),
      makeEdge('U2', 'A2', 'AP1', 'AP2', [{ cabin: 'first', seatsOffered: 1000, fare: 1 }]),
      makeEdge('U3', 'A3', 'AP1', 'AP2', [{ cabin: 'first', seatsOffered: 1000, fare: 1 }]),
    ];
    const input = makeInput(edges);

    const makeFirstItin = (key: string, edgeId: string, airlineId: string): CandidateItinerary =>
      makeCandidate(
        key,
        [makeLeg(edgeId, airlineId, 'AP1', 'AP2', 'first', 1, { quality: 1 })],
        [],
        {
          primaryAirlineId: airlineId,
          targetCabin: 'first',
          effectiveCabinRank: 3,
          cabinQuality: 1,
          groundQuality: 1,
          reliability: 1,
          totalCost: 1,
          elapsedMinutes: 10,
          outboundGroundAccessMinutes: 0,
        },
      );

    const candidates = [
      makeFirstItin('ITIN_1', 'U1', 'A1'),
      makeFirstItin('ITIN_2', 'U2', 'A2'),
      makeFirstItin('ITIN_3', 'U3', 'A3'),
    ];

    const multiStrataPool = makePoolClean('first', candidates, 1, {
      odDistanceKm: 300_000,
      railCompetitionFactor: 0,
      brandMemoriesByAirline: {
        A1: { awareness: 1, reputation: 1, ffpLockIn: 1 },
        A2: { awareness: 0.9, reputation: 1, ffpLockIn: 1 },
        A3: { awareness: 0.3, reputation: 1, ffpLockIn: 1 },
      },
    });

    const partialFlyPools = [37, 73, 101, 257].map((demand, idx) =>
      makePoolClean('leisure', candidates, demand, {
        originRegionId: `RO_${String(idx)}`,
        destinationRegionId: 'RD',
        odDistanceKm: 800,
        brandMemoriesByAirline: {
          A1: { awareness: 1, reputation: 0.7, ffpLockIn: 0.1 },
          A2: { awareness: 0.85, reputation: 0.65, ffpLockIn: 0.2 },
          A3: { awareness: 0.55, reputation: 0.6, ffpLockIn: 0.05 },
        },
      }),
    );

    const result = allocateCapacityWithSpillover([multiStrataPool, ...partialFlyPools], input);

    for (const outcome of result.poolOutcomes) {
      const odSpilled =
        Math.max(0, outcome.unconstrainedPass1FlyDemand - outcome.continuousCommittedFlyDemand) +
        outcome.capBlockedRemainders;
      expect(odSpilled).toBe(0);
    }
  });

  it('never over-boards beyond seatsOffered at safe-integer boundary and reports positive spill on overflow', () => {
    const maxSeats = Number.MAX_SAFE_INTEGER;
    const halfPlusHalf = 2 ** 52;
    const bigEdge = makeEdge('BIG', 'A1', 'AP1', 'AP2', [
      { cabin: 'first', seatsOffered: maxSeats, fare: 1 },
    ]);
    const input = makeInput([bigEdge]);

    const c1 = makeCandidate(
      'BIG_ITIN_1',
      [makeLeg('BIG', 'A1', 'AP1', 'AP2', 'first', 1, { quality: 1 })],
      [],
      {
        originRegionId: 'R1',
        destinationRegionId: 'R2',
        targetCabin: 'first',
        effectiveCabinRank: 3,
        cabinQuality: 1,
        groundQuality: 1,
        reliability: 1,
        totalCost: 1,
        elapsedMinutes: 10,
        outboundGroundAccessMinutes: 0,
      },
    );
    const c2 = makeCandidate(
      'BIG_ITIN_2',
      [makeLeg('BIG', 'A1', 'AP1', 'AP2', 'first', 1, { quality: 1 })],
      [],
      {
        originRegionId: 'R3',
        destinationRegionId: 'R2',
        targetCabin: 'first',
        effectiveCabinRank: 3,
        cabinQuality: 1,
        groundQuality: 1,
        reliability: 1,
        totalCost: 1,
        elapsedMinutes: 10,
        outboundGroundAccessMinutes: 0,
      },
    );

    const brand = { A1: { awareness: 1, reputation: 1, ffpLockIn: 1 } };
    const p1 = makePoolClean('first', [c1], halfPlusHalf, {
      originRegionId: 'R1',
      destinationRegionId: 'R2',
      odDistanceKm: 300_000,
      railCompetitionFactor: 0,
      brandMemoriesByAirline: brand,
    });
    const p2 = makePoolClean('first', [c2], halfPlusHalf, {
      originRegionId: 'R3',
      destinationRegionId: 'R2',
      odDistanceKm: 300_000,
      railCompetitionFactor: 0,
      brandMemoriesByAirline: brand,
    });

    const result = allocateCapacityWithSpillover([p1, p2], input);
    const boarded = sumLegSettled(result.committedTripsByItinerary, [c1, c2], 'BIG', 'first');

    expect(Number.isSafeInteger(boarded)).toBe(true);
    expect(boarded).toBeLessThanOrEqual(maxSeats);
    expect(result.legCabinSpilledDemand['BIG:first']).toBeGreaterThan(0);
  });

  it('preserves settled counts when itineraryKey matches Object.prototype property names', () => {
    const e1 = makeEdge('E_PROTO', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 50, fare: 50 },
    ]);
    const e2 = makeEdge('E_CTOR', 'A1', 'AP1', 'AP2', [
      { cabin: 'economy', seatsOffered: 50, fare: 50 },
    ]);
    const input = makeInput([e1, e2]);

    const protoItin = makeCandidate('__proto__', [
      makeLeg('E_PROTO', 'A1', 'AP1', 'AP2', 'economy', 50),
    ]);
    const ctorItin = makeCandidate('constructor', [
      makeLeg('E_CTOR', 'A1', 'AP1', 'AP2', 'economy', 50),
    ]);

    const pool = makePoolClean('budget', [protoItin, ctorItin], 40, {
      odDistanceKm: 300_000,
      railCompetitionFactor: 0,
    });

    const result = allocateCapacityWithSpillover([pool], input);
    const outcome = result.poolOutcomes[0];

    expect(outcome).toBeDefined();
    expect(typeof result.committedTripsByItinerary['__proto__']).toBe('number');
    expect(typeof result.committedTripsByItinerary['constructor']).toBe('number');
    const sumCommitted = Object.values(result.committedTripsByItinerary).reduce(
      (sum, val) => sum + val,
      0,
    );
    expect(sumCommitted).toBe(outcome?.poolSettledInt);
    expect(sumCommitted).toBe(40);
  });

  it('breaks largest-remainder ties across distinct segment pools sharing canonical itineraryKey independently of pools array order', () => {
    const e1 = makeEdge('E1', 'A1', 'AP1', 'AP2', [{ cabin: 'economy', seatsOffered: 1, fare: 1 }]);
    const e2 = makeEdge('E2', 'A2', 'AP1', 'AP2', [{ cabin: 'economy', seatsOffered: 1, fare: 1 }]);
    const input = makeInput([e1, e2]);

    const key1 = 'one_way|R1>R2|economy|E1:economy|';
    const key2 = 'one_way|R1>R2|economy|E2:economy|';

    const c1 = makeCandidate(key1, [makeLeg('E1', 'A1', 'AP1', 'AP2', 'economy', 1)], [], {
      primaryAirlineId: 'A1',
      totalCost: 1,
      elapsedMinutes: 10,
      outboundGroundAccessMinutes: 0,
    });
    const c2 = makeCandidate(key2, [makeLeg('E2', 'A2', 'AP1', 'AP2', 'economy', 1)], [], {
      primaryAirlineId: 'A2',
      totalCost: 1,
      elapsedMinutes: 10,
      outboundGroundAccessMinutes: 0,
    });

    const brand = {
      A1: { awareness: 1, reputation: 1, ffpLockIn: 1 },
      A2: { awareness: 1, reputation: 1, ffpLockIn: 1 },
    };

    const budgetPool = makePoolClean('budget', [c1, c2], 1, {
      odDistanceKm: 300_000,
      railCompetitionFactor: 0,
      brandMemoriesByAirline: brand,
    });
    const leisurePool = makePoolClean('leisure', [c1, c2], 1, {
      odDistanceKm: 300_000,
      railCompetitionFactor: 0,
      brandMemoriesByAirline: brand,
    });

    const forward = allocateCapacityWithSpillover([budgetPool, leisurePool], input);
    const reverse = allocateCapacityWithSpillover([leisurePool, budgetPool], input);

    const forwardBudget = forward.poolOutcomes.find((o) => o.segment === 'budget');
    const reverseBudget = reverse.poolOutcomes.find((o) => o.segment === 'budget');
    const forwardLeisure = forward.poolOutcomes.find((o) => o.segment === 'leisure');
    const reverseLeisure = reverse.poolOutcomes.find((o) => o.segment === 'leisure');

    expect(forwardBudget?.settledTripsByItinerary).toEqual(reverseBudget?.settledTripsByItinerary);
    expect(forwardLeisure?.settledTripsByItinerary).toEqual(
      reverseLeisure?.settledTripsByItinerary,
    );
  });
});
