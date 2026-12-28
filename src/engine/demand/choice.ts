import { compareUtf16, DEFAULT_BRAND_MEMORY } from '@/engine/demand/config';
import type {
  BrandMemoryLookup,
  CandidateItinerary,
  ChoicePoolInput,
  ChoiceProbabilityEntry,
  EraConfig,
  PassengerSegment,
  SegmentChoiceResult,
} from '@/engine/demand/types';

const BASE_REF_FARE_OFFSET = 65;
const BASE_REF_FARE_PER_KM = 0.08;
const BASE_REF_HOURS_OFFSET = 1.5;
const BASE_REF_SPEED_KMH = 800;
const MIN_EFFECTIVE_DISTANCE_KM = 50;
const MINUTES_PER_HOUR = 60;

const LAMBDA_CORRIDOR = 0.3;
const LAMBDA_STOP = 0.65;
const LAMBDA_FLY = 0.85;

const FRAGMENTED_CUTOFF_NUMERATOR = 0.25;
const MIN_UTILITY = -1e6;
const MAX_UTILITY = 1e6;

interface SegmentUtilityParams {
  readonly refFareMultiplier: number;
  readonly costWeight: number;
  readonly timeWeight: number;
  readonly groundAccessWeight: number;
  readonly stopPenalty: number;
  readonly allianceTransferPenalty: number;
  readonly frequencyWeight: number;
  readonly frequencySlope: number;
  readonly frequencyMidpoint: number;
  readonly reliabilityWeight: number;
  readonly cabinCapRank: number;
  readonly cabinRankWeight: number;
  readonly cabinQualityWeight: number;
  readonly groundQualityWeight: number;
  readonly reputationWeight: number;
  readonly ffpLockInWeight: number;
  readonly unfamiliarityPenalty: number;
  readonly dnfBaseUtility: number;
  readonly dnfRailWeight: number;
}

const SEGMENT_PARAMS: Readonly<Record<PassengerSegment, SegmentUtilityParams>> = Object.freeze({
  budget: Object.freeze({
    refFareMultiplier: 1.0,
    costWeight: 2.5,
    timeWeight: 0.18,
    groundAccessWeight: 0.12,
    stopPenalty: 0.55,
    allianceTransferPenalty: 0.25,
    frequencyWeight: 0.1,
    frequencySlope: 0.08,
    frequencyMidpoint: 25,
    reliabilityWeight: 0.4,
    cabinCapRank: 0,
    cabinRankWeight: 0,
    cabinQualityWeight: 0.35,
    groundQualityWeight: 0.1,
    reputationWeight: 0.2,
    ffpLockInWeight: 0.1,
    unfamiliarityPenalty: 0.65,
    dnfBaseUtility: -1.2,
    dnfRailWeight: 2.2,
  }),
  leisure: Object.freeze({
    refFareMultiplier: 1.0,
    costWeight: 1.65,
    timeWeight: 0.28,
    groundAccessWeight: 0.16,
    stopPenalty: 0.95,
    allianceTransferPenalty: 0.45,
    frequencyWeight: 0.2,
    frequencySlope: 0.08,
    frequencyMidpoint: 25,
    reliabilityWeight: 0.65,
    cabinCapRank: 1,
    cabinRankWeight: 0.45,
    cabinQualityWeight: 0.75,
    groundQualityWeight: 0.25,
    reputationWeight: 0.45,
    ffpLockInWeight: 0.25,
    unfamiliarityPenalty: 0.85,
    dnfBaseUtility: -0.8,
    dnfRailWeight: 2.0,
  }),
  business: Object.freeze({
    refFareMultiplier: 2.0,
    costWeight: 1.25,
    timeWeight: 0.55,
    groundAccessWeight: 0.75,
    stopPenalty: 1.8,
    allianceTransferPenalty: 0.8,
    frequencyWeight: 1.8,
    frequencySlope: 0.08,
    frequencyMidpoint: 30,
    reliabilityWeight: 1.4,
    cabinCapRank: 2,
    cabinRankWeight: 1.25,
    cabinQualityWeight: 1.1,
    groundQualityWeight: 0.6,
    reputationWeight: 0.7,
    ffpLockInWeight: 1.35,
    unfamiliarityPenalty: 1.1,
    dnfBaseUtility: 4.0,
    dnfRailWeight: 1.6,
  }),
  first: Object.freeze({
    refFareMultiplier: 4.5,
    costWeight: 1.0,
    timeWeight: 0.45,
    groundAccessWeight: 0.55,
    stopPenalty: 2.0,
    allianceTransferPenalty: 0.9,
    frequencyWeight: 0.8,
    frequencySlope: 0.08,
    frequencyMidpoint: 25,
    reliabilityWeight: 1.5,
    cabinCapRank: 3,
    cabinRankWeight: 1.6,
    cabinQualityWeight: 1.8,
    groundQualityWeight: 1.2,
    reputationWeight: 1.2,
    ffpLockInWeight: 0.8,
    unfamiliarityPenalty: 1.25,
    dnfBaseUtility: 7.2,
    dnfRailWeight: 0.8,
  }),
});

export interface AwarenessStratum {
  readonly weight: number;
  readonly visibleAirlines: ReadonlySet<string>;
}

interface AwarenessStrataResult {
  readonly strata: readonly AwarenessStratum[];
  readonly residualDoNotFlyWeight: number;
}

interface CarrierAwareness {
  readonly airlineId: string;
  readonly effectiveAwareness: number;
}

interface CandidateUtility {
  readonly candidate: CandidateItinerary;
  readonly utility: number;
}

interface WeightedNode<T> {
  readonly item: T;
  readonly weight: number;
}

interface NestResult<T> {
  readonly inclusiveValue: number;
  readonly weighted: readonly WeightedNode<T>[];
}

interface EvaluatedCorridorNest {
  readonly inclusiveValue: number;
  readonly leaves: readonly WeightedNode<CandidateUtility>[];
}

interface EvaluatedStopNest {
  readonly inclusiveValue: number;
  readonly corridors: readonly WeightedNode<EvaluatedCorridorNest>[];
}

function clampUtility(value: number): number {
  if (value < MIN_UTILITY) {
    return MIN_UTILITY;
  }
  if (value > MAX_UTILITY) {
    return MAX_UTILITY;
  }
  return value;
}

function lookupBrandMemory(
  brandMemoriesByAirline: Readonly<Record<string, BrandMemoryLookup>>,
  airlineId: string,
): BrandMemoryLookup {
  if (Object.prototype.hasOwnProperty.call(brandMemoriesByAirline, airlineId)) {
    const entry = brandMemoriesByAirline[airlineId];
    if (entry !== undefined) {
      return entry;
    }
  }
  return DEFAULT_BRAND_MEMORY;
}

function getOtaAwarenessFloor(segment: PassengerSegment, eraConfig: EraConfig): number {
  if (segment === 'budget') {
    return eraConfig.otaAwarenessFloorBudget;
  }
  if (segment === 'leisure') {
    return eraConfig.otaAwarenessFloorLeisure;
  }
  return 0;
}

function computeFrequencySCurve(frequencyPerTurn: number, params: SegmentUtilityParams): number {
  const exponent = -params.frequencySlope * (frequencyPerTurn - params.frequencyMidpoint);
  return 1 / (1 + Math.exp(exponent));
}

function computeBaseReferenceFare(odDistanceKm: number): number {
  const effectiveDistanceKm = Math.max(odDistanceKm, MIN_EFFECTIVE_DISTANCE_KM);
  return BASE_REF_FARE_OFFSET + BASE_REF_FARE_PER_KM * effectiveDistanceKm;
}

function computeReferenceHours(odDistanceKm: number): number {
  const effectiveDistanceKm = Math.max(odDistanceKm, MIN_EFFECTIVE_DISTANCE_KM);
  return BASE_REF_HOURS_OFFSET + effectiveDistanceKm / BASE_REF_SPEED_KMH;
}

function computeRailFactor(pool: ChoicePoolInput, eraConfig: EraConfig): number {
  if (pool.railCompetitionFactor !== undefined) {
    return pool.railCompetitionFactor;
  }
  if (pool.odDistanceKm <= eraConfig.hsrMaxDistanceKm) {
    return eraConfig.hsrCompetitiveness;
  }
  return 0;
}

function computeCandidateUtility(
  candidate: CandidateItinerary,
  odDistanceKm: number,
  params: SegmentUtilityParams,
  brandMemory: BrandMemoryLookup,
): number {
  const directionDivisor = candidate.tripType === 'round_trip' ? 2 : 1;
  const costPerDir = candidate.totalCost / directionDivisor;
  const elapsedHoursPerDir = candidate.elapsedMinutes / (directionDivisor * MINUTES_PER_HOUR);
  const groundDivisor = directionDivisor * MINUTES_PER_HOUR;
  const groundAccessHoursPerDir =
    candidate.outboundGroundAccessMinutes / groundDivisor +
    candidate.returnGroundAccessMinutes / groundDivisor;
  const allianceTransfersPerDir = candidate.allianceTransfers / directionDivisor;

  if (
    !Number.isFinite(costPerDir) ||
    !Number.isFinite(elapsedHoursPerDir) ||
    !Number.isFinite(groundAccessHoursPerDir) ||
    !Number.isFinite(candidate.averageStops) ||
    !Number.isFinite(allianceTransfersPerDir)
  ) {
    return MIN_UTILITY;
  }

  const baseRefFare = computeBaseReferenceFare(odDistanceKm);
  const costRatio = costPerDir / baseRefFare / params.refFareMultiplier;
  const frequencyScore = computeFrequencySCurve(candidate.effectiveFrequency, params);
  const cappedCabinRank = Math.min(candidate.effectiveCabinRank, params.cabinCapRank);
  const unfamiliarity = 1 - brandMemory.awareness;

  return clampUtility(
    -params.costWeight * costRatio -
      params.timeWeight * elapsedHoursPerDir -
      params.groundAccessWeight * groundAccessHoursPerDir -
      params.stopPenalty * candidate.averageStops -
      params.allianceTransferPenalty * allianceTransfersPerDir +
      params.frequencyWeight * frequencyScore +
      params.reliabilityWeight * candidate.reliability +
      params.cabinRankWeight * cappedCabinRank +
      params.cabinQualityWeight * candidate.cabinQuality +
      params.groundQualityWeight * candidate.groundQuality +
      params.reputationWeight * brandMemory.reputation +
      params.ffpLockInWeight * brandMemory.ffpLockIn -
      params.unfamiliarityPenalty * unfamiliarity,
  );
}

function computeDoNotFlyUtility(
  pool: ChoicePoolInput,
  eraConfig: EraConfig,
  params: SegmentUtilityParams,
): number {
  const railFactor = computeRailFactor(pool, eraConfig);
  const refHours = computeReferenceHours(pool.odDistanceKm);

  return clampUtility(
    params.dnfBaseUtility +
      params.dnfRailWeight * railFactor -
      params.costWeight / params.refFareMultiplier -
      params.timeWeight * refHours,
  );
}

export function buildAwarenessStrata(
  pool: ChoicePoolInput,
  eraConfig: EraConfig,
): AwarenessStrataResult {
  const otaFloor = getOtaAwarenessFloor(pool.segment, eraConfig);
  const seenAirlines = new Map<string, number>();

  for (const candidate of pool.candidates) {
    if (!seenAirlines.has(candidate.primaryAirlineId)) {
      const brandMemory = lookupBrandMemory(
        pool.brandMemoriesByAirline,
        candidate.primaryAirlineId,
      );
      seenAirlines.set(candidate.primaryAirlineId, Math.max(brandMemory.awareness, otaFloor));
    }
  }

  const carriers: CarrierAwareness[] = Array.from(seenAirlines.entries())
    .map(([airlineId, effectiveAwareness]) => ({ airlineId, effectiveAwareness }))
    .sort((a, b) => {
      if (a.effectiveAwareness !== b.effectiveAwareness) {
        return b.effectiveAwareness - a.effectiveAwareness;
      }
      return compareUtf16(a.airlineId, b.airlineId);
    });

  const maxAwareness = carriers[0]?.effectiveAwareness ?? 0;
  const residualDoNotFlyWeight = 1 - maxAwareness;
  const strata: AwarenessStratum[] = [];
  const cumulativeAirlines = new Set<string>();

  for (const [index, carrier] of carriers.entries()) {
    cumulativeAirlines.add(carrier.airlineId);
    const nextAwareness = carriers[index + 1]?.effectiveAwareness ?? 0;
    const weight = carrier.effectiveAwareness - nextAwareness;
    if (weight > 0) {
      strata.push({
        weight,
        visibleAirlines: new Set(cumulativeAirlines),
      });
    }
  }

  return { strata, residualDoNotFlyWeight };
}

function resolveNest<T>(
  items: readonly T[],
  getValue: (item: T) => number,
  scale: number,
): NestResult<T> {
  const first = items[0];
  if (items.length === 1 && first !== undefined) {
    return {
      inclusiveValue: getValue(first),
      weighted: [{ item: first, weight: 1 }],
    };
  }

  let maxVal = -Infinity;
  const values: number[] = [];
  for (const item of items) {
    const val = getValue(item);
    values.push(val);
    if (val > maxVal) {
      maxVal = val;
    }
  }

  const exps: number[] = [];
  let sumExp = 0;
  for (const val of values) {
    const expVal = Math.exp((val - maxVal) / scale);
    exps.push(expVal);
    sumExp += expVal;
  }

  const weighted: WeightedNode<T>[] = items.map((item, idx) => ({
    item,
    weight: (exps[idx] ?? 0) / sumExp,
  }));

  return {
    inclusiveValue: maxVal + scale * Math.log(sumExp),
    weighted,
  };
}

function formatCorridorKey(candidate: CandidateItinerary): string {
  const airline = candidate.primaryAirlineId;
  const origin = candidate.outboundOriginAirportId;
  const dest = candidate.outboundDestinationAirportId;
  return `${String(airline.length)}:${airline}|${String(origin.length)}:${origin}|${String(dest.length)}:${dest}`;
}

function evaluateStopNest(entries: readonly CandidateUtility[]): EvaluatedStopNest {
  const byCorridor = new Map<string, CandidateUtility[]>();
  for (const entry of entries) {
    const key = formatCorridorKey(entry.candidate);
    const group = byCorridor.get(key);
    if (group !== undefined) {
      group.push(entry);
    } else {
      byCorridor.set(key, [entry]);
    }
  }

  const corridorEntries = Array.from(byCorridor.entries()).sort((a, b) => compareUtf16(a[0], b[0]));
  const corridors: EvaluatedCorridorNest[] = [];

  for (const [, leaves] of corridorEntries) {
    leaves.sort((a, b) => compareUtf16(a.candidate.itineraryKey, b.candidate.itineraryKey));
    const leafNest = resolveNest(leaves, (leaf) => leaf.utility, LAMBDA_CORRIDOR);
    corridors.push({
      inclusiveValue: leafNest.inclusiveValue,
      leaves: leafNest.weighted,
    });
  }

  const corridorNest = resolveNest(corridors, (corridor) => corridor.inclusiveValue, LAMBDA_STOP);
  return {
    inclusiveValue: corridorNest.inclusiveValue,
    corridors: corridorNest.weighted,
  };
}

function applyGuardedCutoff(
  rawEntries: readonly ChoiceProbabilityEntry[],
  flyProbability: number,
  doNotFlyProbability: number,
  minShareCutoff: number,
): {
  readonly probabilities: readonly ChoiceProbabilityEntry[];
  readonly doNotFlyProbability: number;
} {
  const effectiveCutoff = Math.min(minShareCutoff, FRAGMENTED_CUTOFF_NUMERATOR / rawEntries.length);
  const kept: ChoiceProbabilityEntry[] = [];
  let bestEntry: ChoiceProbabilityEntry | undefined;

  for (const entry of rawEntries) {
    if (
      bestEntry === undefined ||
      entry.probability > bestEntry.probability ||
      (entry.probability === bestEntry.probability &&
        compareUtf16(entry.itineraryKey, bestEntry.itineraryKey) < 0)
    ) {
      bestEntry = entry;
    }
    if (entry.probability >= effectiveCutoff) {
      kept.push(entry);
    }
  }

  if (kept.length === 0 && bestEntry !== undefined && flyProbability >= minShareCutoff) {
    kept.push(bestEntry);
  }

  let remainingMass = doNotFlyProbability;
  for (const entry of kept) {
    remainingMass += entry.probability;
  }

  if (remainingMass <= 0) {
    return { probabilities: [], doNotFlyProbability: 1 };
  }

  return {
    probabilities: kept.map((entry) => ({
      itineraryKey: entry.itineraryKey,
      probability: entry.probability / remainingMass,
    })),
    doNotFlyProbability: doNotFlyProbability / remainingMass,
  };
}

export function evaluateVisibleStratumChoices(
  candidates: readonly CandidateItinerary[],
  pool: ChoicePoolInput,
  eraConfig: EraConfig,
): SegmentChoiceResult {
  if (candidates.length === 0) {
    return {
      probabilities: [],
      doNotFlyProbability: 1,
      flyProbability: 0,
      inclusiveValueFly: 0,
      strataCount: 0,
    };
  }

  const params = SEGMENT_PARAMS[pool.segment];
  const doNotFlyUtility = computeDoNotFlyUtility(pool, eraConfig, params);
  const nonStopEntries: CandidateUtility[] = [];
  const connectingEntries: CandidateUtility[] = [];

  for (const candidate of candidates) {
    const brandMemory = lookupBrandMemory(pool.brandMemoriesByAirline, candidate.primaryAirlineId);
    const entry: CandidateUtility = {
      candidate,
      utility: computeCandidateUtility(candidate, pool.odDistanceKm, params, brandMemory),
    };
    if (candidate.isNonStop) {
      nonStopEntries.push(entry);
    } else {
      connectingEntries.push(entry);
    }
  }

  const stopNests: EvaluatedStopNest[] = [];
  if (nonStopEntries.length > 0) {
    stopNests.push(evaluateStopNest(nonStopEntries));
  }
  if (connectingEntries.length > 0) {
    stopNests.push(evaluateStopNest(connectingEntries));
  }

  const flyNest = resolveNest(stopNests, (nest) => nest.inclusiveValue, LAMBDA_FLY);
  const topMax = Math.max(flyNest.inclusiveValue, doNotFlyUtility);
  const expFly = Math.exp(flyNest.inclusiveValue - topMax);
  const expDnf = Math.exp(doNotFlyUtility - topMax);
  const topDenom = expFly + expDnf;
  const rawFlyProbability = expFly / topDenom;
  const rawDoNotFlyProbability = expDnf / topDenom;

  const rawEntries: ChoiceProbabilityEntry[] = [];
  for (const stopNode of flyNest.weighted) {
    const stopProb = rawFlyProbability * stopNode.weight;
    for (const corridorNode of stopNode.item.corridors) {
      const corridorProb = stopProb * corridorNode.weight;
      for (const leafNode of corridorNode.item.leaves) {
        rawEntries.push({
          itineraryKey: leafNode.item.candidate.itineraryKey,
          probability: corridorProb * leafNode.weight,
        });
      }
    }
  }

  const filtered = applyGuardedCutoff(
    rawEntries,
    rawFlyProbability,
    rawDoNotFlyProbability,
    eraConfig.minShareCutoff,
  );
  const sortedProbabilities = filtered.probabilities
    .filter((entry) => entry.probability > 0)
    .sort((a, b) => compareUtf16(a.itineraryKey, b.itineraryKey));

  let flyProbability = 0;
  for (const entry of sortedProbabilities) {
    flyProbability += entry.probability;
  }

  return {
    probabilities: sortedProbabilities,
    doNotFlyProbability: filtered.doNotFlyProbability,
    flyProbability,
    inclusiveValueFly: flyNest.inclusiveValue,
    strataCount: 1,
  };
}

export function evaluateSegmentChoices(
  pool: ChoicePoolInput,
  eraConfig: EraConfig,
): SegmentChoiceResult {
  if (pool.candidates.length === 0) {
    return {
      probabilities: [],
      doNotFlyProbability: 1,
      flyProbability: 0,
      inclusiveValueFly: 0,
      strataCount: 0,
    };
  }

  const { strata, residualDoNotFlyWeight } = buildAwarenessStrata(pool, eraConfig);
  if (strata.length === 0) {
    return {
      probabilities: [],
      doNotFlyProbability: 1,
      flyProbability: 0,
      inclusiveValueFly: 0,
      strataCount: 0,
    };
  }

  const aggregated = new Map<string, number>();
  let totalDoNotFly = residualDoNotFlyWeight;
  let weightedIvSum = 0;
  let activeWeightSum = 0;

  for (const stratum of strata) {
    const stratumCandidates = pool.candidates.filter((candidate) =>
      stratum.visibleAirlines.has(candidate.primaryAirlineId),
    );
    const outcome = evaluateVisibleStratumChoices(stratumCandidates, pool, eraConfig);
    weightedIvSum += stratum.weight * outcome.inclusiveValueFly;
    activeWeightSum += stratum.weight;
    totalDoNotFly += stratum.weight * outcome.doNotFlyProbability;

    for (const entry of outcome.probabilities) {
      aggregated.set(
        entry.itineraryKey,
        (aggregated.get(entry.itineraryKey) ?? 0) + stratum.weight * entry.probability,
      );
    }
  }

  const sortedEntries = Array.from(aggregated.entries()).sort((a, b) => compareUtf16(a[0], b[0]));
  const probabilities: ChoiceProbabilityEntry[] = [];
  let flyProbability = 0;

  for (const [itineraryKey, probability] of sortedEntries) {
    if (probability > 0) {
      probabilities.push({ itineraryKey, probability });
      flyProbability += probability;
    }
  }

  return {
    probabilities,
    doNotFlyProbability: totalDoNotFly,
    flyProbability,
    inclusiveValueFly: weightedIvSum / activeWeightSum,
    strataCount: strata.length,
  };
}
