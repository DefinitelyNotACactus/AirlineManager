import { describe, expect, it } from 'vitest';
import { buildAwarenessStrata, evaluateVisibleStratumChoices } from '@/engine/demand/choice';
import type { AwarenessStratum } from '@/engine/demand/choice';
import {
  buildCandidateItineraries,
  compareUtf16,
  DEFAULT_ERA_CONFIG,
  discoverPhysicalPaths,
  evaluateSegmentChoices,
  validateDemandInput,
} from '@/engine/index';
import type {
  BrandMemoryLookup,
  CabinClass,
  CandidateItinerary,
  ChoicePoolInput,
  DemandEngineInput,
  EraConfig,
  PassengerSegment,
  TripType,
} from '@/engine/index';

function makeCandidate(overrides: Partial<CandidateItinerary> = {}): CandidateItinerary {
  const tripType: TripType = overrides.tripType ?? 'one_way';
  const dirFactor = tripType === 'round_trip' ? 2 : 1;
  const primaryAirlineId = overrides.primaryAirlineId ?? 'AA';
  const originAirportId = overrides.outboundOriginAirportId ?? 'JFK';
  const destAirportId = overrides.outboundDestinationAirportId ?? 'ORD';
  const targetCabin = overrides.targetCabin ?? 'economy';
  const itineraryKey =
    overrides.itineraryKey ??
    `${tripType}|REG_A>REG_B|${targetCabin}|${primaryAirlineId}_${originAirportId}_${destAirportId}:${targetCabin}|`;

  return {
    itineraryKey,
    tripType,
    originRegionId: 'REG_A',
    destinationRegionId: 'REG_B',
    targetCabin,
    primaryAirlineId,
    outboundOriginAirportId: originAirportId,
    outboundDestinationAirportId: destAirportId,
    outboundLegs: [],
    returnLegs: [],
    isNonStop: true,
    outboundStops: 0,
    returnStops: 0,
    averageStops: 0,
    allianceTransfers: 0,
    airFare: 120 * dirFactor,
    totalCost: 145 * dirFactor,
    elapsedMinutes: 165 * dirFactor,
    cabinQuality: 0.65,
    effectiveCabinRank: 0,
    groundQuality: 0.65,
    effectiveFrequency: 30,
    reliability: 0.92,
    baseDisutility: 2 * dirFactor,
    outboundGroundAccessMinutes: 45,
    returnGroundAccessMinutes: tripType === 'round_trip' ? 45 : 0,
    ...overrides,
  };
}

function makePool(overrides: Partial<ChoicePoolInput> = {}): ChoicePoolInput {
  return {
    originRegionId: 'REG_A',
    destinationRegionId: 'REG_B',
    odDistanceKm: 1000,
    segment: 'leisure',
    tripType: 'one_way',
    candidates: [],
    brandMemoriesByAirline: {},
    ...overrides,
  };
}

function shareByAirline(
  result: ReturnType<typeof evaluateSegmentChoices>,
  candidates: readonly CandidateItinerary[],
): Map<string, number> {
  const airlineByKey = new Map<string, string>();
  for (const candidate of candidates) {
    airlineByKey.set(candidate.itineraryKey, candidate.primaryAirlineId);
  }
  const totals = new Map<string, number>();
  for (const entry of result.probabilities) {
    const airline = airlineByKey.get(entry.itineraryKey);
    if (airline !== undefined) {
      totals.set(airline, (totals.get(airline) ?? 0) + entry.probability);
    }
  }
  return totals;
}

describe('evaluateSegmentChoices', () => {
  it('handles empty candidate pools cleanly', () => {
    const result = evaluateSegmentChoices(makePool(), DEFAULT_ERA_CONFIG);
    expect(result.probabilities).toEqual([]);
    expect(result.doNotFlyProbability).toBe(1);
    expect(result.flyProbability).toBe(0);
    expect(result.inclusiveValueFly).toBe(0);
    expect(result.strataCount).toBe(0);
  });

  it('returns 100% do-not-fly when all carriers have zero effective awareness', () => {
    const candidate = makeCandidate({ primaryAirlineId: 'AA', targetCabin: 'business' });
    const result = evaluateSegmentChoices(
      makePool({
        segment: 'business',
        candidates: [candidate],
        brandMemoriesByAirline: {
          AA: { awareness: 0, reputation: 0.9, ffpLockIn: 0.5 },
        },
      }),
      DEFAULT_ERA_CONFIG,
    );

    expect(result.probabilities).toEqual([]);
    expect(result.doNotFlyProbability).toBe(1);
    expect(result.flyProbability).toBe(0);
    expect(result.inclusiveValueFly).toBe(0);
    expect(result.strataCount).toBe(0);
  });

  it('handles missing brand memory entries and prototype-property airline IDs safely', () => {
    const c1 = makeCandidate({ primaryAirlineId: 'constructor', itineraryKey: 'k1' });
    const c2 = makeCandidate({ primaryAirlineId: 'toString', itineraryKey: 'k2' });
    const result = evaluateSegmentChoices(
      makePool({
        candidates: [c1, c2],
        brandMemoriesByAirline: {},
      }),
      DEFAULT_ERA_CONFIG,
    );

    expect(result.strataCount).toBe(1);
    expect(result.probabilities).toHaveLength(2);
    expect(result.flyProbability + result.doNotFlyProbability).toBeCloseTo(1, 12);
    expect(result.probabilities[0]?.probability).toBeCloseTo(
      result.probabilities[1]?.probability ?? -1,
      12,
    );
  });

  it('enforces the ordered awareness ceiling on monopoly business and first segments (AC4)', () => {
    const segments: readonly PassengerSegment[] = ['business', 'first'];
    for (const segment of segments) {
      const targetCabin = segment === 'first' ? 'first' : 'business';
      const fare = segment === 'first' ? 650 : 290;
      const candidate = makeCandidate({
        primaryAirlineId: 'MONO',
        targetCabin,
        effectiveCabinRank: segment === 'first' ? 3 : 2,
        cabinQuality: 0.9,
        groundQuality: 0.9,
        totalCost: fare,
        airFare: fare - 25,
        effectiveFrequency: 60,
        reliability: 0.96,
      });

      const result = evaluateSegmentChoices(
        makePool({
          segment,
          candidates: [candidate],
          brandMemoriesByAirline: {
            MONO: { awareness: 0.4, reputation: 0.8, ffpLockIn: 0.5 },
          },
        }),
        DEFAULT_ERA_CONFIG,
      );

      expect(result.flyProbability).toBeLessThanOrEqual(0.4 + 1e-12);
      expect(result.doNotFlyProbability).toBeGreaterThanOrEqual(0.6 - 1e-12);
      expect(result.flyProbability).toBeGreaterThan(0.3);
      expect(result.strataCount).toBe(1);
      expect(result.flyProbability + result.doNotFlyProbability).toBeCloseTo(1, 12);
    }
  });

  it('coalesces equal-awareness carriers and emits exact strata count for distinct tiers', () => {
    const a = makeCandidate({ primaryAirlineId: 'AA', itineraryKey: 'a' });
    const b = makeCandidate({ primaryAirlineId: 'BB', itineraryKey: 'b' });
    const c = makeCandidate({ primaryAirlineId: 'CC', itineraryKey: 'c' });

    const tied = evaluateSegmentChoices(
      makePool({
        segment: 'business',
        candidates: [a, b, c],
        brandMemoriesByAirline: {
          AA: { awareness: 0.8, reputation: 0.5, ffpLockIn: 0 },
          BB: { awareness: 0.8, reputation: 0.5, ffpLockIn: 0 },
          CC: { awareness: 0.3, reputation: 0.5, ffpLockIn: 0 },
        },
      }),
      DEFAULT_ERA_CONFIG,
    );
    expect(tied.strataCount).toBe(2);
    expect(tied.flyProbability + tied.doNotFlyProbability).toBeCloseTo(1, 12);

    const distinct = evaluateSegmentChoices(
      makePool({
        segment: 'business',
        candidates: [a, b, c],
        brandMemoriesByAirline: {
          AA: { awareness: 0.8, reputation: 0.5, ffpLockIn: 0 },
          BB: { awareness: 0.5, reputation: 0.5, ffpLockIn: 0 },
          CC: { awareness: 0.2, reputation: 0.5, ffpLockIn: 0 },
        },
      }),
      DEFAULT_ERA_CONFIG,
    );
    expect(distinct.strataCount).toBe(3);
    expect(distinct.doNotFlyProbability).toBeGreaterThanOrEqual(0.2 - 1e-12);
    expect(distinct.flyProbability + distinct.doNotFlyProbability).toBeCloseTo(1, 12);
  });

  it('relaxes budget and leisure visibility via OTA era floors while keeping unfamiliarity penalty (AC4)', () => {
    const known = makeCandidate({ primaryAirlineId: 'KNOWN', itineraryKey: 'known' });
    const unknown = makeCandidate({ primaryAirlineId: 'UNKNOWN', itineraryKey: 'unknown' });
    const memories: Readonly<Record<string, BrandMemoryLookup>> = {
      KNOWN: { awareness: 0.5, reputation: 0.5, ffpLockIn: 0 },
      UNKNOWN: { awareness: 0, reputation: 0.5, ffpLockIn: 0 },
    };

    const budget = evaluateSegmentChoices(
      makePool({
        segment: 'budget',
        candidates: [known, unknown],
        brandMemoriesByAirline: memories,
      }),
      DEFAULT_ERA_CONFIG,
    );
    const budgetShares = shareByAirline(budget, [known, unknown]);
    expect(budget.strataCount).toBe(1);
    expect(budgetShares.get('UNKNOWN') ?? 0).toBeGreaterThan(0);
    expect(budgetShares.get('KNOWN') ?? 0).toBeGreaterThan(budgetShares.get('UNKNOWN') ?? 0);

    const leisureOnlyZero = evaluateSegmentChoices(
      makePool({
        segment: 'leisure',
        candidates: [unknown],
        brandMemoriesByAirline: {
          UNKNOWN: { awareness: 0, reputation: 0.5, ffpLockIn: 0 },
        },
      }),
      DEFAULT_ERA_CONFIG,
    );
    expect(leisureOnlyZero.flyProbability).toBeGreaterThan(0);
    expect(leisureOnlyZero.flyProbability).toBeLessThanOrEqual(
      DEFAULT_ERA_CONFIG.otaAwarenessFloorLeisure + 1e-12,
    );

    const noOtaConfig: EraConfig = {
      ...DEFAULT_ERA_CONFIG,
      otaAwarenessFloorBudget: 0,
      otaAwarenessFloorLeisure: 0,
    };
    const budgetNoOta = evaluateSegmentChoices(
      makePool({
        segment: 'budget',
        candidates: [unknown],
        brandMemoriesByAirline: {
          UNKNOWN: { awareness: 0, reputation: 0.5, ffpLockIn: 0 },
        },
      }),
      noOtaConfig,
    );
    expect(budgetNoOta.flyProbability).toBe(0);
    expect(budgetNoOta.doNotFlyProbability).toBe(1);
  });

  it('splits share smoothly between close competitors (No Winner-Take-All, AC5)', () => {
    const carrierA = makeCandidate({
      primaryAirlineId: 'AA',
      itineraryKey: 'aa',
      totalCost: 145,
      airFare: 120,
    });
    const carrierB = makeCandidate({
      primaryAirlineId: 'BB',
      itineraryKey: 'bb',
      totalCost: 155,
      airFare: 130,
    });

    const result = evaluateSegmentChoices(
      makePool({ segment: 'leisure', candidates: [carrierA, carrierB] }),
      DEFAULT_ERA_CONFIG,
    );
    const shares = shareByAirline(result, [carrierA, carrierB]);
    const shareA = (shares.get('AA') ?? 0) / result.flyProbability;
    const shareB = (shares.get('BB') ?? 0) / result.flyProbability;

    expect(shareA).toBeGreaterThan(shareB);
    expect(shareA).toBeLessThan(0.75);
    expect(shareB).toBeGreaterThan(0.25);
  });

  it('gives sharply diminishing marginal share to cloned parallel edges (No Clone-Flight Exploit, AC5)', () => {
    const rival = makeCandidate({
      primaryAirlineId: 'RIVAL',
      itineraryKey: 'rival',
    });
    const clone1 = makeCandidate({
      primaryAirlineId: 'CLONER',
      itineraryKey: 'cloner_1',
    });
    const clone2 = makeCandidate({
      primaryAirlineId: 'CLONER',
      itineraryKey: 'cloner_2',
    });
    const extraClones = [3, 4, 5].map((idx) =>
      makeCandidate({
        primaryAirlineId: 'CLONER',
        itineraryKey: `cloner_${String(idx)}`,
      }),
    );

    const base = evaluateSegmentChoices(
      makePool({ segment: 'leisure', candidates: [rival, clone1] }),
      DEFAULT_ERA_CONFIG,
    );
    const doubled = evaluateSegmentChoices(
      makePool({ segment: 'leisure', candidates: [rival, clone1, clone2] }),
      DEFAULT_ERA_CONFIG,
    );
    const fiveX = evaluateSegmentChoices(
      makePool({ segment: 'leisure', candidates: [rival, clone1, clone2, ...extraClones] }),
      DEFAULT_ERA_CONFIG,
    );

    const baseClonerShare =
      (shareByAirline(base, [rival, clone1]).get('CLONER') ?? 0) / base.flyProbability;
    const doubleClonerShare =
      (shareByAirline(doubled, [rival, clone1, clone2]).get('CLONER') ?? 0) /
      doubled.flyProbability;
    const fiveClonerShare =
      (shareByAirline(fiveX, [rival, clone1, clone2, ...extraClones]).get('CLONER') ?? 0) /
      fiveX.flyProbability;

    expect(baseClonerShare).toBeCloseTo(0.5, 10);
    expect(doubleClonerShare).toBeGreaterThan(0.5);
    expect(doubleClonerShare).toBeLessThan(0.6);
    expect(fiveClonerShare).toBeLessThan(0.7);
    const gainFrom2nd = doubleClonerShare - baseClonerShare;
    const avgGainFrom3To5 = (fiveClonerShare - doubleClonerShare) / 3;
    expect(avgGainFrom3To5).toBeLessThan(gainFrom2nd * 0.6);
  });

  it('shifts monopoly demand monotonically into do-not-fly under price gouging without NaN (AC5)', () => {
    const scenarios: readonly {
      readonly segment: PassengerSegment;
      readonly normalFare: number;
      readonly targetCabin: CandidateItinerary['targetCabin'];
      readonly effectiveCabinRank: number;
    }[] = [
      { segment: 'budget', normalFare: 145, targetCabin: 'economy', effectiveCabinRank: 0 },
      { segment: 'leisure', normalFare: 145, targetCabin: 'economy', effectiveCabinRank: 0 },
      { segment: 'business', normalFare: 290, targetCabin: 'business', effectiveCabinRank: 2 },
      { segment: 'first', normalFare: 650, targetCabin: 'first', effectiveCabinRank: 3 },
    ];

    for (const scenario of scenarios) {
      const multipliers = [1, 2, 5, 10];
      const flyProbs: number[] = [];

      for (const mult of multipliers) {
        const fare = scenario.normalFare * mult;
        const candidate = makeCandidate({
          targetCabin: scenario.targetCabin,
          effectiveCabinRank: scenario.effectiveCabinRank,
          cabinQuality: 0.85,
          groundQuality: 0.85,
          totalCost: fare,
          airFare: Math.max(1, fare - 25),
          effectiveFrequency: 45,
          reliability: 0.95,
        });
        const result = evaluateSegmentChoices(
          makePool({
            segment: scenario.segment,
            candidates: [candidate],
          }),
          DEFAULT_ERA_CONFIG,
        );
        expect(Number.isFinite(result.flyProbability)).toBe(true);
        expect(Number.isFinite(result.doNotFlyProbability)).toBe(true);
        expect(Number.isFinite(result.inclusiveValueFly)).toBe(true);
        flyProbs.push(result.flyProbability);
      }

      expect(flyProbs[0] ?? 0).toBeGreaterThan(0.7);
      expect(flyProbs[1] ?? 1).toBeLessThan(flyProbs[0] ?? 0);
      expect(flyProbs[2] ?? 1).toBeLessThan(flyProbs[1] ?? 0);
      expect(flyProbs[3] ?? 1).toBeLessThan(0.02);

      const extreme = evaluateSegmentChoices(
        makePool({
          segment: scenario.segment,
          candidates: [
            makeCandidate({
              targetCabin: scenario.targetCabin,
              effectiveCabinRank: scenario.effectiveCabinRank,
              totalCost: 1_000_000,
              airFare: 999_975,
            }),
          ],
        }),
        DEFAULT_ERA_CONFIG,
      );
      expect(extreme.flyProbability).toBe(0);
      expect(extreme.doNotFlyProbability).toBe(1);
      expect(extreme.probabilities).toEqual([]);
      expect(Number.isFinite(extreme.inclusiveValueFly)).toBe(true);
    }
  });

  it('discards ghost leakage while guarding fragmented competitive markets (AC5)', () => {
    const great = makeCandidate({
      primaryAirlineId: 'GOOD',
      itineraryKey: 'good',
      isNonStop: true,
      averageStops: 0,
      totalCost: 140,
    });
    const terrible = makeCandidate({
      primaryAirlineId: 'BAD',
      itineraryKey: 'bad',
      isNonStop: false,
      averageStops: 2,
      outboundStops: 2,
      allianceTransfers: 2,
      elapsedMinutes: 900,
      totalCost: 1200,
    });

    const filtered = evaluateSegmentChoices(
      makePool({ segment: 'leisure', candidates: [great, terrible] }),
      DEFAULT_ERA_CONFIG,
    );
    expect(filtered.probabilities.map((entry) => entry.itineraryKey)).toEqual(['good']);
    expect(filtered.flyProbability + filtered.doNotFlyProbability).toBeCloseTo(1, 12);

    const fragmentedCandidates: CandidateItinerary[] = [];
    for (let i = 0; i < 60; i += 1) {
      fragmentedCandidates.push(
        makeCandidate({
          primaryAirlineId: `AIR_${String(i).padStart(2, '0')}`,
          itineraryKey: `frag_${String(i).padStart(2, '0')}`,
          outboundOriginAirportId: `O_${String(i).padStart(2, '0')}`,
        }),
      );
    }
    const fragmented = evaluateSegmentChoices(
      makePool({ segment: 'leisure', candidates: fragmentedCandidates }),
      DEFAULT_ERA_CONFIG,
    );
    expect(fragmented.probabilities).toHaveLength(60);
    expect(fragmented.flyProbability).toBeGreaterThan(0.9);
    expect(fragmented.flyProbability + fragmented.doNotFlyProbability).toBeCloseTo(1, 12);
  });

  it('retains the single highest-probability candidate when all fall below cutoff but fly probability qualifies', () => {
    const candidates: CandidateItinerary[] = [];
    for (let i = 0; i < 200; i += 1) {
      candidates.push(
        makeCandidate({
          primaryAirlineId: `C_${String(i).padStart(3, '0')}`,
          itineraryKey: `key_${String(i).padStart(3, '0')}`,
          totalCost: 446,
        }),
      );
    }
    const guarded = evaluateSegmentChoices(
      makePool({
        segment: 'budget',
        candidates,
        railCompetitionFactor: 1,
      }),
      {
        ...DEFAULT_ERA_CONFIG,
        minShareCutoff: 0.05,
      },
    );

    expect(guarded.probabilities).toHaveLength(1);
    expect(guarded.probabilities[0]?.itineraryKey).toBe('key_000');
    expect(guarded.flyProbability + guarded.doNotFlyProbability).toBeCloseTo(1, 12);
  });

  it('routes secondary LCC to budget/leisure and central high-frequency legacy to business (AC5)', () => {
    const secondaryLcc = makeCandidate({
      primaryAirlineId: 'LCC',
      itineraryKey: 'lcc',
      outboundOriginAirportId: 'SECONDARY',
      totalCost: 100,
      airFare: 80,
      elapsedMinutes: 210,
      outboundGroundAccessMinutes: 100,
      effectiveFrequency: 15,
      reliability: 0.88,
      cabinQuality: 0.5,
      groundQuality: 0.5,
    });
    const centralLegacy = makeCandidate({
      primaryAirlineId: 'LEGACY',
      itineraryKey: 'legacy',
      outboundOriginAirportId: 'CENTRAL',
      totalCost: 220,
      airFare: 200,
      elapsedMinutes: 130,
      outboundGroundAccessMinutes: 30,
      effectiveFrequency: 90,
      reliability: 0.96,
      cabinQuality: 0.8,
      groundQuality: 0.85,
    });

    const budget = evaluateSegmentChoices(
      makePool({ segment: 'budget', candidates: [secondaryLcc, centralLegacy] }),
      DEFAULT_ERA_CONFIG,
    );
    const leisure = evaluateSegmentChoices(
      makePool({ segment: 'leisure', candidates: [secondaryLcc, centralLegacy] }),
      DEFAULT_ERA_CONFIG,
    );
    const business = evaluateSegmentChoices(
      makePool({ segment: 'business', candidates: [secondaryLcc, centralLegacy] }),
      DEFAULT_ERA_CONFIG,
    );

    const budgetShares = shareByAirline(budget, [secondaryLcc, centralLegacy]);
    const leisureShares = shareByAirline(leisure, [secondaryLcc, centralLegacy]);
    const businessShares = shareByAirline(business, [secondaryLcc, centralLegacy]);

    expect(budgetShares.get('LCC') ?? 0).toBeGreaterThan(budgetShares.get('LEGACY') ?? 0);
    expect(leisureShares.get('LCC') ?? 0).toBeGreaterThan(leisureShares.get('LEGACY') ?? 0);
    expect(businessShares.get('LEGACY') ?? 0).toBeGreaterThan(businessShares.get('LCC') ?? 0);
  });

  it('disables HSR on short over-water corridors when railCompetitionFactor is 0 (AC5)', () => {
    const flight = makeCandidate({ totalCost: 110, airFare: 85, elapsedMinutes: 115 });

    const withDefaultHsr = evaluateSegmentChoices(
      makePool({
        odDistanceKm: 350,
        segment: 'budget',
        candidates: [flight],
      }),
      DEFAULT_ERA_CONFIG,
    );
    const withZeroRailOverride = evaluateSegmentChoices(
      makePool({
        odDistanceKm: 350,
        segment: 'budget',
        candidates: [flight],
        railCompetitionFactor: 0,
      }),
      DEFAULT_ERA_CONFIG,
    );
    const longHaulDefault = evaluateSegmentChoices(
      makePool({
        odDistanceKm: 1500,
        segment: 'budget',
        candidates: [makeCandidate({ totalCost: 185, airFare: 160, elapsedMinutes: 205 })],
      }),
      DEFAULT_ERA_CONFIG,
    );
    const longHaulZeroRail = evaluateSegmentChoices(
      makePool({
        odDistanceKm: 1500,
        segment: 'budget',
        candidates: [makeCandidate({ totalCost: 185, airFare: 160, elapsedMinutes: 205 })],
        railCompetitionFactor: 0,
      }),
      DEFAULT_ERA_CONFIG,
    );

    expect(withZeroRailOverride.flyProbability).toBeGreaterThan(withDefaultHsr.flyProbability);
    expect(longHaulDefault.flyProbability).toBeCloseTo(longHaulZeroRail.flyProbability, 12);
  });

  it('stimulates demand organically through IV_fly when launching non-stop or cutting fares (AC5)', () => {
    const connecting = makeCandidate({
      itineraryKey: 'conn',
      isNonStop: false,
      averageStops: 1,
      outboundStops: 1,
      elapsedMinutes: 300,
      totalCost: 180,
    });
    const nonStopSameFare = makeCandidate({
      itineraryKey: 'direct',
      isNonStop: true,
      averageStops: 0,
      outboundStops: 0,
      elapsedMinutes: 160,
      totalCost: 180,
    });
    const nonStopLowerFare = makeCandidate({
      itineraryKey: 'direct_cheap',
      isNonStop: true,
      averageStops: 0,
      outboundStops: 0,
      elapsedMinutes: 160,
      totalCost: 120,
    });

    const onlyConnecting = evaluateSegmentChoices(
      makePool({ segment: 'leisure', candidates: [connecting] }),
      DEFAULT_ERA_CONFIG,
    );
    const withNonStop = evaluateSegmentChoices(
      makePool({ segment: 'leisure', candidates: [connecting, nonStopSameFare] }),
      DEFAULT_ERA_CONFIG,
    );
    const withLowerFare = evaluateSegmentChoices(
      makePool({ segment: 'leisure', candidates: [nonStopLowerFare] }),
      DEFAULT_ERA_CONFIG,
    );
    const withBaseDirect = evaluateSegmentChoices(
      makePool({ segment: 'leisure', candidates: [nonStopSameFare] }),
      DEFAULT_ERA_CONFIG,
    );

    expect(withNonStop.inclusiveValueFly).toBeGreaterThan(onlyConnecting.inclusiveValueFly);
    expect(withNonStop.flyProbability).toBeGreaterThan(onlyConnecting.flyProbability);
    expect(withLowerFare.inclusiveValueFly).toBeGreaterThan(withBaseDirect.inclusiveValueFly);
    expect(withLowerFare.flyProbability).toBeGreaterThan(withBaseDirect.flyProbability);
  });

  it('normalizes round-trip metrics per direction to match equivalent one-way probabilities', () => {
    const oneWay = makeCandidate({
      tripType: 'one_way',
      itineraryKey: 'ow',
      totalCost: 180,
      airFare: 155,
      elapsedMinutes: 200,
      allianceTransfers: 1,
      outboundGroundAccessMinutes: 60,
      returnGroundAccessMinutes: 0,
      averageStops: 1,
      outboundStops: 1,
      returnStops: 0,
      isNonStop: false,
    });
    const roundTrip = makeCandidate({
      tripType: 'round_trip',
      itineraryKey: 'rt',
      totalCost: 360,
      airFare: 310,
      elapsedMinutes: 400,
      allianceTransfers: 2,
      outboundGroundAccessMinutes: 60,
      returnGroundAccessMinutes: 60,
      averageStops: 1,
      outboundStops: 1,
      returnStops: 1,
      isNonStop: false,
    });

    for (const segment of ['budget', 'leisure', 'business', 'first'] as const) {
      const owResult = evaluateSegmentChoices(
        makePool({ segment, tripType: 'one_way', candidates: [oneWay] }),
        DEFAULT_ERA_CONFIG,
      );
      const rtResult = evaluateSegmentChoices(
        makePool({ segment, tripType: 'round_trip', candidates: [roundTrip] }),
        DEFAULT_ERA_CONFIG,
      );
      expect(rtResult.flyProbability).toBeCloseTo(owResult.flyProbability, 12);
      expect(rtResult.doNotFlyProbability).toBeCloseTo(owResult.doNotFlyProbability, 12);
      expect(rtResult.inclusiveValueFly).toBeCloseTo(owResult.inclusiveValueFly, 12);
    }
  });

  it('is permutation-invariant, sorts output keys by UTF-16, and handles co-located 0 km OD pairs', () => {
    const c1 = makeCandidate({ primaryAirlineId: 'AA', itineraryKey: 'B_key', isNonStop: true });
    const c2 = makeCandidate({
      primaryAirlineId: 'BB',
      itineraryKey: 'a_key',
      isNonStop: false,
      averageStops: 1,
      outboundStops: 1,
    });
    const c3 = makeCandidate({
      primaryAirlineId: 'CC',
      itineraryKey: 'A_key',
      isNonStop: true,
      outboundOriginAirportId: 'ALT',
    });

    const forward = evaluateSegmentChoices(
      makePool({ odDistanceKm: 0, candidates: [c1, c2, c3] }),
      DEFAULT_ERA_CONFIG,
    );
    const reversed = evaluateSegmentChoices(
      makePool({ odDistanceKm: 0, candidates: [c3, c2, c1] }),
      DEFAULT_ERA_CONFIG,
    );

    const keys = forward.probabilities.map((entry) => entry.itineraryKey);
    expect(keys).toEqual([...keys].sort(compareUtf16));
    expect(reversed.probabilities).toEqual(forward.probabilities);
    expect(reversed.doNotFlyProbability).toBeCloseTo(forward.doNotFlyProbability, 12);
    expect(reversed.flyProbability).toBeCloseTo(forward.flyProbability, 12);
    expect(reversed.inclusiveValueFly).toBeCloseTo(forward.inclusiveValueFly, 12);
  });

  it('rewards frequency and ffpLockIn for business and cabin luxury/reputation for first', () => {
    const lowFreqNoFfp = makeCandidate({
      primaryAirlineId: 'LOW',
      itineraryKey: 'low',
      targetCabin: 'business',
      effectiveCabinRank: 2,
      effectiveFrequency: 5,
      totalCost: 290,
    });
    const highFreqWithFfp = makeCandidate({
      primaryAirlineId: 'HIGH',
      itineraryKey: 'high',
      targetCabin: 'business',
      effectiveCabinRank: 2,
      effectiveFrequency: 90,
      totalCost: 290,
    });

    const business = evaluateSegmentChoices(
      makePool({
        segment: 'business',
        candidates: [lowFreqNoFfp, highFreqWithFfp],
        brandMemoriesByAirline: {
          LOW: { awareness: 1, reputation: 0.5, ffpLockIn: 0 },
          HIGH: { awareness: 1, reputation: 0.5, ffpLockIn: 0.9 },
        },
      }),
      DEFAULT_ERA_CONFIG,
    );
    const bizShares = shareByAirline(business, [lowFreqNoFfp, highFreqWithFfp]);
    expect(bizShares.get('HIGH') ?? 0).toBeGreaterThan((bizShares.get('LOW') ?? 0) * 3);

    const economySeat = makeCandidate({
      primaryAirlineId: 'ECON',
      itineraryKey: 'econ',
      targetCabin: 'economy',
      effectiveCabinRank: 0,
      cabinQuality: 0.4,
      groundQuality: 0.4,
      totalCost: 145,
    });
    const firstSuite = makeCandidate({
      primaryAirlineId: 'LUX',
      itineraryKey: 'lux',
      targetCabin: 'first',
      effectiveCabinRank: 3,
      cabinQuality: 0.95,
      groundQuality: 0.95,
      totalCost: 650,
    });

    const firstResult = evaluateSegmentChoices(
      makePool({
        segment: 'first',
        candidates: [economySeat, firstSuite],
        brandMemoriesByAirline: {
          ECON: { awareness: 1, reputation: 0.4, ffpLockIn: 0 },
          LUX: { awareness: 1, reputation: 0.95, ffpLockIn: 0 },
        },
      }),
      DEFAULT_ERA_CONFIG,
    );
    const firstShares = shareByAirline(firstResult, [economySeat, firstSuite]);
    expect(firstShares.get('LUX') ?? 0).toBeGreaterThan(0.8);
  });

  it('prevents cabin-cloning exploits on the same flight while routing each segment to its natural cabin tier', () => {
    const rivalEcon = makeCandidate({
      primaryAirlineId: 'RIVAL',
      itineraryKey: 'rival_econ',
      targetCabin: 'economy',
      effectiveCabinRank: 0,
      totalCost: 145,
      airFare: 120,
    });
    const cabinTiers: readonly { readonly cabin: CabinClass; readonly rank: number }[] = [
      { cabin: 'economy', rank: 0 },
      { cabin: 'premium_economy', rank: 1 },
      { cabin: 'business', rank: 2 },
      { cabin: 'first', rank: 3 },
    ];
    const clonedCabins = cabinTiers.map(({ cabin, rank }) =>
      makeCandidate({
        primaryAirlineId: 'CLONER',
        itineraryKey: `cloner_${cabin}`,
        targetCabin: cabin,
        effectiveCabinRank: rank,
        totalCost: 145,
        airFare: 120,
      }),
    );

    const oneCabin = evaluateSegmentChoices(
      makePool({
        segment: 'budget',
        candidates: [rivalEcon, ...clonedCabins.slice(0, 1)],
      }),
      DEFAULT_ERA_CONFIG,
    );
    const twoCabins = evaluateSegmentChoices(
      makePool({
        segment: 'budget',
        candidates: [rivalEcon, ...clonedCabins.slice(0, 2)],
      }),
      DEFAULT_ERA_CONFIG,
    );
    const fourCabins = evaluateSegmentChoices(
      makePool({
        segment: 'budget',
        candidates: [rivalEcon, ...clonedCabins],
      }),
      DEFAULT_ERA_CONFIG,
    );

    const share1 =
      (shareByAirline(oneCabin, [rivalEcon, ...clonedCabins.slice(0, 1)]).get('CLONER') ?? 0) /
      oneCabin.flyProbability;
    const share2 =
      (shareByAirline(twoCabins, [rivalEcon, ...clonedCabins.slice(0, 2)]).get('CLONER') ?? 0) /
      twoCabins.flyProbability;
    const share4 =
      (shareByAirline(fourCabins, [rivalEcon, ...clonedCabins]).get('CLONER') ?? 0) /
      fourCabins.flyProbability;

    expect(share1).toBeCloseTo(0.5, 10);
    expect(share4).toBeLessThan(0.66);
    expect((share4 - share2) / 2).toBeLessThan((share2 - share1) * 0.6);

    const realisticFourCabins: readonly CandidateItinerary[] = [
      makeCandidate({
        itineraryKey: 'cab_econ',
        targetCabin: 'economy',
        effectiveCabinRank: 0,
        cabinQuality: 0.6,
        totalCost: 145,
        airFare: 120,
      }),
      makeCandidate({
        itineraryKey: 'cab_prem',
        targetCabin: 'premium_economy',
        effectiveCabinRank: 1,
        cabinQuality: 0.72,
        totalCost: 225,
        airFare: 200,
      }),
      makeCandidate({
        itineraryKey: 'cab_biz',
        targetCabin: 'business',
        effectiveCabinRank: 2,
        cabinQuality: 0.88,
        totalCost: 445,
        airFare: 420,
      }),
      makeCandidate({
        itineraryKey: 'cab_first',
        targetCabin: 'first',
        effectiveCabinRank: 3,
        cabinQuality: 0.96,
        totalCost: 875,
        airFare: 850,
      }),
    ];

    const expectedTopKeyBySegment: Readonly<Record<PassengerSegment, string>> = {
      budget: 'cab_econ',
      leisure: 'cab_econ',
      business: 'cab_biz',
      first: 'cab_first',
    };

    for (const segment of ['budget', 'leisure', 'business', 'first'] as const) {
      const outcome = evaluateSegmentChoices(
        makePool({ segment, candidates: realisticFourCabins }),
        DEFAULT_ERA_CONFIG,
      );
      const topEntry = [...outcome.probabilities].sort((a, b) => b.probability - a.probability)[0];
      expect(topEntry?.itineraryKey).toBe(expectedTopKeyBySegment[segment]);
    }
  });

  it('enforces nested multi-carrier awareness ceilings and handles minShareCutoff=0 and delimiter IDs', () => {
    const cHigh = makeCandidate({
      primaryAirlineId: 'HIGH_A',
      itineraryKey: 'high_a',
      targetCabin: 'business',
      effectiveCabinRank: 2,
      totalCost: 420,
    });
    const cMid = makeCandidate({
      primaryAirlineId: 'MID_B',
      itineraryKey: 'mid_b',
      targetCabin: 'business',
      effectiveCabinRank: 2,
      totalCost: 260,
    });
    const cLow = makeCandidate({
      primaryAirlineId: 'LOW_C',
      itineraryKey: 'low_c',
      targetCabin: 'business',
      effectiveCabinRank: 2,
      totalCost: 120,
    });

    const stratified = evaluateSegmentChoices(
      makePool({
        segment: 'business',
        candidates: [cHigh, cMid, cLow],
        brandMemoriesByAirline: {
          HIGH_A: { awareness: 0.7, reputation: 0.8, ffpLockIn: 0.3 },
          MID_B: { awareness: 0.4, reputation: 0.8, ffpLockIn: 0.3 },
          LOW_C: { awareness: 0.15, reputation: 0.8, ffpLockIn: 0.3 },
        },
      }),
      DEFAULT_ERA_CONFIG,
    );
    const shares = shareByAirline(stratified, [cHigh, cMid, cLow]);

    expect(stratified.strataCount).toBe(3);
    expect(stratified.flyProbability).toBeLessThanOrEqual(0.7 + 1e-12);
    expect(stratified.doNotFlyProbability).toBeGreaterThanOrEqual(0.3 - 1e-12);
    expect((shares.get('MID_B') ?? 0) + (shares.get('LOW_C') ?? 0)).toBeLessThanOrEqual(
      0.4 + 1e-12,
    );
    expect(shares.get('LOW_C') ?? 0).toBeLessThanOrEqual(0.15 + 1e-12);
    expect(stratified.flyProbability + stratified.doNotFlyProbability).toBeCloseTo(1, 12);

    const zeroCutoff = evaluateSegmentChoices(
      makePool({
        segment: 'budget',
        candidates: [
          makeCandidate({ primaryAirlineId: 'NORM', itineraryKey: 'norm', totalCost: 130 }),
          makeCandidate({
            primaryAirlineId: 'ABSURD',
            itineraryKey: 'absurd',
            totalCost: Number.MAX_SAFE_INTEGER,
            airFare: Number.MAX_SAFE_INTEGER - 25,
          }),
        ],
      }),
      { ...DEFAULT_ERA_CONFIG, minShareCutoff: 0 },
    );
    expect(zeroCutoff.probabilities.map((entry) => entry.itineraryKey)).toEqual(['norm']);
    expect(zeroCutoff.flyProbability + zeroCutoff.doNotFlyProbability).toBeCloseTo(1, 12);

    const delimA1 = makeCandidate({
      primaryAirlineId: 'A|B',
      outboundOriginAirportId: 'C',
      itineraryKey: 'delim_a1',
    });
    const delimA2 = makeCandidate({
      primaryAirlineId: 'A|B',
      outboundOriginAirportId: 'C',
      itineraryKey: 'delim_a2',
    });
    const delimB1 = makeCandidate({
      primaryAirlineId: 'A',
      outboundOriginAirportId: 'B|C',
      itineraryKey: 'delim_b1',
    });
    const delimOutcome = evaluateSegmentChoices(
      makePool({
        segment: 'leisure',
        candidates: [delimA1, delimA2, delimB1],
      }),
      DEFAULT_ERA_CONFIG,
    );
    const delimShares = shareByAirline(delimOutcome, [delimA1, delimA2, delimB1]);
    expect(delimShares.get('A') ?? 0).toBeGreaterThan((delimShares.get('A|B') ?? 0) * 0.65);
  });

  it('prevents NaN and Infinity under extreme finite bridge transit costs and extreme finite itinerary metrics (R6)', () => {
    const rawInput: DemandEngineInput = {
      regions: [
        {
          id: 'REG_A',
          lat: 0,
          lon: 0,
          population: 2_000_000,
          gdpPerCapita: 45_000,
          tourismAppeal: 0.6,
          businessIndex: 0.6,
          seasonalityFactor: 1,
        },
        {
          id: 'REG_B',
          lat: 0,
          lon: 1,
          population: 2_000_000,
          gdpPerCapita: 45_000,
          tourismAppeal: 0.6,
          businessIndex: 0.6,
          seasonalityFactor: 1,
        },
      ],
      airports: [
        {
          id: 'APT_A',
          lat: 0,
          lon: 0,
          active: true,
          minConnectionMinutes: 30,
          transferFrictionMinutes: 10,
        },
        {
          id: 'APT_B',
          lat: 0,
          lon: 1,
          active: true,
          minConnectionMinutes: 30,
          transferFrictionMinutes: 10,
        },
      ],
      groundBridges: [
        { regionId: 'REG_A', airportId: 'APT_A', travelMinutes: 20, transitCost: 1e308 },
        { regionId: 'REG_B', airportId: 'APT_B', travelMinutes: 20, transitCost: 1e308 },
      ],
      flightEdges: [
        {
          id: 'F1',
          airlineId: 'AA',
          originAirportId: 'APT_A',
          destinationAirportId: 'APT_B',
          frequencyPerTurn: 30,
          flightMinutes: 60,
          reliability: 0.95,
          groundQuality: 0.8,
          cabins: [
            { cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.7 },
            { cabin: 'business', seatsOffered: 20, fare: 300, quality: 0.9 },
          ],
        },
      ],
    };

    const validated = validateDemandInput(rawInput);
    expect(validated.ok).toBe(true);
    if (!validated.ok) {
      return;
    }

    const paths = discoverPhysicalPaths(validated.normalized);
    const candidateSets = buildCandidateItineraries(paths, validated.normalized);
    const candidateSet = candidateSets[0];
    expect(candidateSet).toBeDefined();
    expect(candidateSet?.oneWay.length).toBe(2);

    const bridgeOverflowResult = evaluateSegmentChoices(
      {
        originRegionId: 'REG_A',
        destinationRegionId: 'REG_B',
        odDistanceKm: candidateSet?.odDistanceKm ?? 111,
        segment: 'budget',
        tripType: 'one_way',
        candidates: candidateSet?.oneWay ?? [],
        brandMemoriesByAirline: {},
      },
      validated.normalized.eraConfig,
    );

    expect(Number.isFinite(bridgeOverflowResult.doNotFlyProbability)).toBe(true);
    expect(Number.isFinite(bridgeOverflowResult.flyProbability)).toBe(true);
    expect(Number.isFinite(bridgeOverflowResult.inclusiveValueFly)).toBe(true);
    expect(bridgeOverflowResult.doNotFlyProbability).toBe(1);
    expect(bridgeOverflowResult.flyProbability).toBe(0);
    expect(bridgeOverflowResult.probabilities).toEqual([]);

    const singleCandidateOverflow = evaluateSegmentChoices(
      {
        originRegionId: 'REG_A',
        destinationRegionId: 'REG_B',
        odDistanceKm: candidateSet?.odDistanceKm ?? 111,
        segment: 'budget',
        tripType: 'one_way',
        candidates: candidateSet !== undefined ? candidateSet.oneWay.slice(0, 1) : [],
        brandMemoriesByAirline: {},
      },
      validated.normalized.eraConfig,
    );
    expect(Number.isFinite(singleCandidateOverflow.doNotFlyProbability)).toBe(true);
    expect(Number.isFinite(singleCandidateOverflow.inclusiveValueFly)).toBe(true);
    expect(singleCandidateOverflow.doNotFlyProbability).toBe(1);

    const directStageResult = evaluateSegmentChoices(
      makePool({
        segment: 'first',
        odDistanceKm: Number.MAX_VALUE,
        brandMemoriesByAirline: {
          AA: { awareness: 0.7, reputation: 0.5, ffpLockIn: 0 },
          BB: { awareness: 0.3, reputation: 0.5, ffpLockIn: 0 },
        },
        candidates: [
          makeCandidate({
            primaryAirlineId: 'AA',
            itineraryKey: 'ext_1',
            outboundGroundAccessMinutes: 1e308,
            returnGroundAccessMinutes: 1e308,
            averageStops: 1e308,
          }),
          makeCandidate({
            primaryAirlineId: 'BB',
            itineraryKey: 'ext_2',
            outboundGroundAccessMinutes: 1e308,
            returnGroundAccessMinutes: 1e308,
            averageStops: 1e308,
          }),
        ],
      }),
      DEFAULT_ERA_CONFIG,
    );

    expect(Number.isFinite(directStageResult.doNotFlyProbability)).toBe(true);
    expect(Number.isFinite(directStageResult.flyProbability)).toBe(true);
    expect(Number.isFinite(directStageResult.inclusiveValueFly)).toBe(true);
    expect(directStageResult.flyProbability + directStageResult.doNotFlyProbability).toBeCloseTo(
      1,
      12,
    );
  });

  it('exposes internal stratum helpers without re-applying awareness drops and clamps upper utility bounds', () => {
    const known = makeCandidate({ primaryAirlineId: 'KNOWN', itineraryKey: 'known' });
    const zeroAware = makeCandidate({ primaryAirlineId: 'ZERO', itineraryKey: 'zero' });
    const pool = makePool({
      segment: 'business',
      candidates: [known, zeroAware],
      brandMemoriesByAirline: {
        KNOWN: { awareness: 0.8, reputation: 0.5, ffpLockIn: 0 },
        ZERO: { awareness: 0, reputation: 0.5, ffpLockIn: 0 },
      },
    });

    const { strata, residualDoNotFlyWeight } = buildAwarenessStrata(pool, DEFAULT_ERA_CONFIG);
    const typedStrata: readonly AwarenessStratum[] = strata;
    expect(typedStrata).toHaveLength(1);
    expect(typedStrata[0]?.weight).toBeCloseTo(0.8, 12);
    expect(typedStrata[0]?.visibleAirlines.has('KNOWN')).toBe(true);
    expect(typedStrata[0]?.visibleAirlines.has('ZERO')).toBe(false);
    expect(residualDoNotFlyWeight).toBeCloseTo(0.2, 12);

    const emptyStratum = evaluateVisibleStratumChoices([], pool, DEFAULT_ERA_CONFIG);
    expect(emptyStratum.probabilities).toEqual([]);
    expect(emptyStratum.doNotFlyProbability).toBe(1);
    expect(emptyStratum.flyProbability).toBe(0);
    expect(emptyStratum.inclusiveValueFly).toBe(0);
    expect(emptyStratum.strataCount).toBe(0);

    const directStratum = evaluateVisibleStratumChoices(
      [known, zeroAware],
      pool,
      DEFAULT_ERA_CONFIG,
    );
    expect(directStratum.strataCount).toBe(1);
    const directShares = shareByAirline(directStratum, [known, zeroAware]);
    expect(directShares.get('ZERO') ?? 0).toBeGreaterThan(0);
    expect(directShares.get('KNOWN') ?? 0).toBeGreaterThan(directShares.get('ZERO') ?? 0);

    const ultraPositive = evaluateVisibleStratumChoices(
      [
        makeCandidate({
          itineraryKey: 'ultra_pos',
          totalCost: 1,
          elapsedMinutes: 1,
          cabinQuality: 1e8,
        }),
      ],
      makePool({ segment: 'leisure' }),
      DEFAULT_ERA_CONFIG,
    );
    expect(ultraPositive.inclusiveValueFly).toBe(1e6);
    expect(ultraPositive.flyProbability).toBe(1);
    expect(ultraPositive.doNotFlyProbability).toBe(0);
  });

  it('produces bitwise-identical results regardless of leaf order inside a corridor nest', () => {
    const leaves = ['l1', 'l2', 'l3', 'l4', 'l5'].map((key, idx) =>
      makeCandidate({
        primaryAirlineId: 'AA',
        outboundOriginAirportId: 'JFK',
        outboundDestinationAirportId: 'ORD',
        itineraryKey: key,
        totalCost: 130 + idx * 7,
        airFare: 105 + idx * 7,
      }),
    );
    const forward = evaluateSegmentChoices(makePool({ candidates: leaves }), DEFAULT_ERA_CONFIG);
    const shuffled = evaluateSegmentChoices(
      makePool({
        candidates: [leaves[3], leaves[0], leaves[4], leaves[2], leaves[1]].filter(
          (item): item is CandidateItinerary => item !== undefined,
        ),
      }),
      DEFAULT_ERA_CONFIG,
    );

    expect(shuffled.probabilities).toEqual(forward.probabilities);
    expect(shuffled.doNotFlyProbability).toBe(forward.doNotFlyProbability);
    expect(shuffled.flyProbability).toBe(forward.flyProbability);
    expect(shuffled.inclusiveValueFly).toBe(forward.inclusiveValueFly);
  });
});
