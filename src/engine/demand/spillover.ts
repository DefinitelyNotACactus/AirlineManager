import { buildAwarenessStrata, evaluateVisibleStratumChoices } from '@/engine/demand/choice';
import { compareUtf16 } from '@/engine/demand/config';
import type {
  CabinClass,
  CandidateItinerary,
  ChoicePoolInput,
  NormalizedDemandInput,
  SpilloverAllocationResult,
  SpilloverPoolInput,
  SpilloverPoolOutcome,
} from '@/engine/demand/types';

const EPSILON_CAP = 1e-9;
const EPSILON_RATIO = 1e-12;

interface PoolAccumulator {
  readonly pool: SpilloverPoolInput;
  readonly poolIdx: number;
  readonly choicePool: ChoicePoolInput;
  readonly legKeysByItin: ReadonlyMap<string, readonly string[]>;
  readonly pass1DemandByItin: Map<string, number>;
  readonly continuousCommittedByItin: Map<string, number>;
  residualSpill: number;
}

interface StratumAccumulator {
  readonly poolAcc: PoolAccumulator;
  readonly visibleCandidates: readonly CandidateItinerary[];
  unplacedDemand: number;
}

interface PoolSettlementInput {
  readonly pool: SpilloverPoolInput;
  readonly poolIdx: number;
  readonly residualSpill: number;
  readonly pass1DemandByItin: ReadonlyMap<string, number>;
  readonly continuousCommittedByItin: ReadonlyMap<string, number>;
  readonly legKeysByItin: ReadonlyMap<string, readonly string[]>;
}

interface PoolSettlementState {
  readonly input: PoolSettlementInput;
  readonly settledMap: Map<string, number>;
  readonly unconstrainedPass1FlyDemand: number;
  readonly poolContinuousCommitted: number;
  readonly poolTargetInt: number;
  budget: number;
}

interface ActiveTentativeEntry {
  readonly poolIdx: number;
  readonly stratumIdx: number;
  readonly itineraryKey: string;
  readonly legKeys: readonly string[];
  readonly tentative: number;
}

interface CommittedDelta {
  readonly poolIdx: number;
  readonly itineraryKey: string;
  readonly amount: number;
}

interface BottleneckResolutionResult {
  readonly anyOverflow: boolean;
  readonly remCapByKey: ReadonlyMap<string, number>;
  readonly saturated: ReadonlySet<string>;
  readonly spilledByKey: ReadonlyMap<string, number>;
  readonly committedDeltas: readonly CommittedDelta[];
  readonly spilledByStratum: ReadonlyMap<number, number>;
}

interface RemainderCandidate {
  readonly poolState: PoolSettlementState;
  readonly itineraryKey: string;
  readonly legKeys: readonly string[];
  readonly fractionalPart: number;
}

export function formatLegCabinKey(flightEdgeId: string, cabin: CabinClass): string {
  return `${flightEdgeId}:${cabin}`;
}

function getCount<K>(map: ReadonlyMap<K, number>, key: K): number {
  return map.get(key) ?? 0;
}

function incrementCount<K>(map: Map<K, number>, key: K, delta: number): void {
  map.set(key, getCount(map, key) + delta);
}

function getLegKeys(
  map: ReadonlyMap<string, readonly string[]>,
  itineraryKey: string,
): readonly string[] {
  return map.get(itineraryKey) ?? [];
}

function collectItineraryLegCabinKeys(candidate: CandidateItinerary): readonly string[] {
  const seen = new Set<string>();
  const keys: string[] = [];

  for (const leg of candidate.outboundLegs) {
    const key = formatLegCabinKey(leg.flightEdgeId, leg.cabin);
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }

  for (const leg of candidate.returnLegs) {
    const key = formatLegCabinKey(leg.flightEdgeId, leg.cabin);
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }

  return keys;
}

function buildChoicePool(pool: SpilloverPoolInput): ChoicePoolInput {
  if (pool.railCompetitionFactor !== undefined) {
    return {
      originRegionId: pool.originRegionId,
      destinationRegionId: pool.destinationRegionId,
      odDistanceKm: pool.odDistanceKm,
      segment: pool.segment,
      tripType: pool.tripType,
      candidates: pool.candidates,
      railCompetitionFactor: pool.railCompetitionFactor,
      brandMemoriesByAirline: pool.brandMemoriesByAirline,
    };
  }

  return {
    originRegionId: pool.originRegionId,
    destinationRegionId: pool.destinationRegionId,
    odDistanceKm: pool.odDistanceKm,
    segment: pool.segment,
    tripType: pool.tripType,
    candidates: pool.candidates,
    brandMemoriesByAirline: pool.brandMemoriesByAirline,
  };
}

function comparePoolIdentity(a: SpilloverPoolInput, b: SpilloverPoolInput): number {
  const pairs: readonly (readonly [string, string])[] = [
    [a.originRegionId, b.originRegionId],
    [a.destinationRegionId, b.destinationRegionId],
    [a.segment, b.segment],
    [a.tripType, b.tripType],
  ];
  for (const [left, right] of pairs) {
    const order = compareUtf16(left, right);
    if (order !== 0) {
      return order;
    }
  }
  return 0;
}

function toSortedRecord(
  map: ReadonlyMap<string, number>,
  includeZero: boolean,
): Readonly<Record<string, number>> {
  const result: Record<string, number> = {};
  const keys = Array.from(map.keys()).sort(compareUtf16);
  for (const key of keys) {
    const value = getCount(map, key);
    if (includeZero || value > 0) {
      Object.defineProperty(result, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }
  return result;
}

function hasSaturatedLeg(legKeys: readonly string[], saturated: ReadonlySet<string>): boolean {
  for (const legKey of legKeys) {
    if (saturated.has(legKey)) {
      return true;
    }
  }
  return false;
}

function createZeroOutcome(pool: SpilloverPoolInput): SpilloverPoolOutcome {
  return {
    originRegionId: pool.originRegionId,
    destinationRegionId: pool.destinationRegionId,
    segment: pool.segment,
    tripType: pool.tripType,
    potentialDemand: pool.potentialDemand,
    unconstrainedPass1FlyDemand: 0,
    continuousCommittedFlyDemand: 0,
    poolTargetInt: 0,
    poolSettledInt: 0,
    capBlockedRemainders: 0,
    residualSpill: 0,
    settledTripsByItinerary: {},
  };
}

function resolveCoupledBottlenecks(
  initialEntries: readonly ActiveTentativeEntry[],
  remCapInput: ReadonlyMap<string, number>,
  saturatedInput: ReadonlySet<string>,
  spilledInput: ReadonlyMap<string, number>,
): BottleneckResolutionResult {
  const remCapByKey = new Map(remCapInput);
  const saturated = new Set(saturatedInput);
  const spilledByKey = new Map(spilledInput);
  const committedDeltas: CommittedDelta[] = [];
  const spilledByStratum = new Map<number, number>();
  let anyOverflow = false;
  let remainingActive: readonly ActiveTentativeEntry[] = initialEntries;

  while (remainingActive.length > 0) {
    const activeLoad = new Map<string, number>();
    for (const entry of remainingActive) {
      for (const legKey of entry.legKeys) {
        incrementCount(activeLoad, legKey, entry.tentative);
      }
    }

    let rMin = Infinity;
    const overflowingLegs: { readonly legKey: string; readonly ratio: number }[] = [];

    for (const [legKey, load] of activeLoad.entries()) {
      const remCap = getCount(remCapByKey, legKey);
      if (load > remCap + EPSILON_CAP) {
        const ratio = remCap / load;
        overflowingLegs.push({ legKey, ratio });
        if (ratio < rMin) {
          rMin = ratio;
        }
      }
    }

    if (overflowingLegs.length === 0) {
      break;
    }

    anyOverflow = true;
    const clampedRMin = Math.max(0, Math.min(1, rMin));
    const tightestBottlenecks = new Set<string>();
    for (const overflow of overflowingLegs) {
      if (overflow.ratio <= rMin + EPSILON_RATIO) {
        tightestBottlenecks.add(overflow.legKey);
      }
    }

    const nextActive: ActiveTentativeEntry[] = [];
    for (const entry of remainingActive) {
      let touchedCount = 0;
      for (const legKey of entry.legKeys) {
        if (tightestBottlenecks.has(legKey)) {
          touchedCount += 1;
        }
      }

      if (touchedCount === 0) {
        nextActive.push(entry);
        continue;
      }

      const accepted = entry.tentative * clampedRMin;
      const spilled = entry.tentative - accepted;

      if (accepted > 0) {
        committedDeltas.push({
          poolIdx: entry.poolIdx,
          itineraryKey: entry.itineraryKey,
          amount: accepted,
        });
      }

      for (const legKey of entry.legKeys) {
        remCapByKey.set(legKey, Math.max(0, getCount(remCapByKey, legKey) - accepted));
      }

      if (spilled > 0) {
        incrementCount(spilledByStratum, entry.stratumIdx, spilled);
        const perBottleneckSpill = spilled / touchedCount;
        for (const legKey of entry.legKeys) {
          if (tightestBottlenecks.has(legKey)) {
            incrementCount(spilledByKey, legKey, perBottleneckSpill);
          }
        }
      }
    }

    for (const legKey of tightestBottlenecks) {
      remCapByKey.set(legKey, 0);
      saturated.add(legKey);
    }

    remainingActive = nextActive;
  }

  for (const entry of remainingActive) {
    committedDeltas.push({
      poolIdx: entry.poolIdx,
      itineraryKey: entry.itineraryKey,
      amount: entry.tentative,
    });
    for (const legKey of entry.legKeys) {
      remCapByKey.set(legKey, getCount(remCapByKey, legKey) - entry.tentative);
    }
  }

  for (const [legKey, remCap] of remCapByKey.entries()) {
    if (remCap <= EPSILON_CAP) {
      remCapByKey.set(legKey, 0);
      saturated.add(legKey);
    }
  }

  return {
    anyOverflow,
    remCapByKey,
    saturated,
    spilledByKey,
    committedDeltas,
    spilledByStratum,
  };
}

function settleIntegerTrips(
  settlementInputs: readonly PoolSettlementInput[],
  seatsOfferedByKey: ReadonlyMap<string, number>,
): {
  readonly poolOutcomes: readonly SpilloverPoolOutcome[];
  readonly committedTripsByItinerary: Readonly<Record<string, number>>;
} {
  const usedSeatsByKey = new Map<string, number>();
  const poolStates: PoolSettlementState[] = [];
  const remainderCandidates: RemainderCandidate[] = [];

  for (const poolInput of settlementInputs) {
    const settledMap = new Map<string, number>();

    let rawPass1Total = 0;
    for (const value of poolInput.pass1DemandByItin.values()) {
      rawPass1Total += value;
    }
    const unconstrainedPass1FlyDemand = Math.min(rawPass1Total, poolInput.pool.potentialDemand);

    let rawTotal = 0;
    for (const value of poolInput.continuousCommittedByItin.values()) {
      rawTotal += value;
    }

    const scaledEntries = new Map<string, number>();
    let poolContinuousCommitted = rawTotal;
    if (rawTotal > poolInput.pool.potentialDemand) {
      const scale = poolInput.pool.potentialDemand / rawTotal;
      for (const [itinKey, value] of poolInput.continuousCommittedByItin.entries()) {
        scaledEntries.set(itinKey, value * scale);
      }
      poolContinuousCommitted = poolInput.pool.potentialDemand;
    } else {
      for (const [itinKey, value] of poolInput.continuousCommittedByItin.entries()) {
        scaledEntries.set(itinKey, value);
      }
    }

    const poolTargetInt = Math.min(
      Math.floor(poolInput.pool.potentialDemand),
      Math.floor(poolContinuousCommitted),
    );

    const state: PoolSettlementState = {
      input: poolInput,
      settledMap,
      unconstrainedPass1FlyDemand,
      poolContinuousCommitted,
      poolTargetInt,
      budget: 0,
    };
    poolStates.push(state);

    const itinKeys = Array.from(scaledEntries.keys()).sort(compareUtf16);
    let baseIntSum = 0;

    for (const itineraryKey of itinKeys) {
      const continuousVal = getCount(scaledEntries, itineraryKey);
      const baseInt = Math.floor(continuousVal);
      const fractionalPart = continuousVal - baseInt;
      const legKeys = getLegKeys(poolInput.legKeysByItin, itineraryKey);

      if (baseInt > 0) {
        settledMap.set(itineraryKey, baseInt);
        baseIntSum += baseInt;
        for (const legKey of legKeys) {
          incrementCount(usedSeatsByKey, legKey, baseInt);
        }
      }

      if (fractionalPart > 0) {
        remainderCandidates.push({
          poolState: state,
          itineraryKey,
          legKeys,
          fractionalPart,
        });
      }
    }

    state.budget = Math.max(0, poolTargetInt - baseIntSum);
  }

  remainderCandidates.sort((a, b) => {
    if (a.fractionalPart !== b.fractionalPart) {
      return b.fractionalPart - a.fractionalPart;
    }
    const keyOrder = compareUtf16(a.itineraryKey, b.itineraryKey);
    if (keyOrder !== 0) {
      return keyOrder;
    }
    const poolOrder = comparePoolIdentity(a.poolState.input.pool, b.poolState.input.pool);
    if (poolOrder !== 0) {
      return poolOrder;
    }
    return a.poolState.input.poolIdx - b.poolState.input.poolIdx;
  });

  for (const item of remainderCandidates) {
    if (item.poolState.budget < 1) {
      continue;
    }

    let canBoard = true;
    for (const legKey of item.legKeys) {
      if (getCount(usedSeatsByKey, legKey) + 1 > getCount(seatsOfferedByKey, legKey)) {
        canBoard = false;
        break;
      }
    }

    if (!canBoard) {
      continue;
    }

    item.poolState.budget -= 1;
    for (const legKey of item.legKeys) {
      incrementCount(usedSeatsByKey, legKey, 1);
    }
    incrementCount(item.poolState.settledMap, item.itineraryKey, 1);
  }

  const aggregatedCommitted = new Map<string, number>();
  const poolOutcomes: SpilloverPoolOutcome[] = [];

  for (const state of poolStates) {
    let poolSettledInt = 0;

    for (const [itinKey, settledCount] of state.settledMap.entries()) {
      poolSettledInt += settledCount;
      incrementCount(aggregatedCommitted, itinKey, settledCount);
    }

    poolOutcomes.push({
      originRegionId: state.input.pool.originRegionId,
      destinationRegionId: state.input.pool.destinationRegionId,
      segment: state.input.pool.segment,
      tripType: state.input.pool.tripType,
      potentialDemand: state.input.pool.potentialDemand,
      unconstrainedPass1FlyDemand: state.unconstrainedPass1FlyDemand,
      continuousCommittedFlyDemand: state.poolContinuousCommitted,
      poolTargetInt: state.poolTargetInt,
      poolSettledInt,
      capBlockedRemainders: Math.max(0, state.poolTargetInt - poolSettledInt),
      residualSpill: state.input.residualSpill,
      settledTripsByItinerary: toSortedRecord(state.settledMap, false),
    });
  }

  return {
    poolOutcomes,
    committedTripsByItinerary: toSortedRecord(aggregatedCommitted, false),
  };
}

export function allocateCapacityWithSpillover(
  pools: readonly SpilloverPoolInput[],
  input: NormalizedDemandInput,
): SpilloverAllocationResult {
  const seatsOfferedByKey = new Map<string, number>();
  const initialRemCap = new Map<string, number>();
  const initialSpilled = new Map<string, number>();

  for (const edge of input.flightEdges) {
    for (const offer of edge.cabins) {
      const legKey = formatLegCabinKey(edge.id, offer.cabin);
      seatsOfferedByKey.set(legKey, offer.seatsOffered);
      initialRemCap.set(legKey, offer.seatsOffered);
      initialSpilled.set(legKey, 0);
    }
  }

  let remCapByKey: ReadonlyMap<string, number> = initialRemCap;
  let spilledByKey: ReadonlyMap<string, number> = initialSpilled;

  const poolAccs: PoolAccumulator[] = [];
  const activeStrata: StratumAccumulator[] = [];

  for (const [poolIdx, pool] of pools.entries()) {
    const choicePool = buildChoicePool(pool);
    const legKeysByItin = new Map<string, readonly string[]>();

    for (const candidate of pool.candidates) {
      legKeysByItin.set(candidate.itineraryKey, collectItineraryLegCabinKeys(candidate));
    }

    const poolAcc: PoolAccumulator = {
      pool,
      poolIdx,
      choicePool,
      legKeysByItin,
      pass1DemandByItin: new Map<string, number>(),
      continuousCommittedByItin: new Map<string, number>(),
      residualSpill: 0,
    };
    poolAccs.push(poolAcc);

    if (pool.potentialDemand <= 0 || pool.candidates.length === 0) {
      continue;
    }

    const strataResult = buildAwarenessStrata(choicePool, input.eraConfig);
    for (const stratum of strataResult.strata) {
      const unplacedDemand = pool.potentialDemand * stratum.weight;
      const visibleCandidates = pool.candidates.filter((candidate) =>
        stratum.visibleAirlines.has(candidate.primaryAirlineId),
      );
      if (unplacedDemand > 0 && visibleCandidates.length > 0) {
        activeStrata.push({
          poolAcc,
          visibleCandidates,
          unplacedDemand,
        });
      }
    }
  }

  if (activeStrata.length === 0) {
    return {
      committedTripsByItinerary: {},
      legCabinSpilledDemand: toSortedRecord(spilledByKey, true),
      poolOutcomes: pools.map((pool) => createZeroOutcome(pool)),
      iterationsRun: 0,
      residualSpill: 0,
    };
  }

  let saturated: ReadonlySet<string> = new Set<string>();
  let iterationsRun = 0;

  for (let pass = 1; pass <= input.eraConfig.maxSpilloverIterations; pass += 1) {
    iterationsRun = pass;
    const activeItins: ActiveTentativeEntry[] = [];

    for (const [stratumIdx, stratum] of activeStrata.entries()) {
      const unplaced = stratum.unplacedDemand;
      if (unplaced <= 0) {
        continue;
      }

      stratum.unplacedDemand = 0;

      const availableCandidates = stratum.visibleCandidates.filter(
        (candidate) =>
          !hasSaturatedLeg(
            getLegKeys(stratum.poolAcc.legKeysByItin, candidate.itineraryKey),
            saturated,
          ),
      );

      if (availableCandidates.length === 0) {
        continue;
      }

      const choice = evaluateVisibleStratumChoices(
        availableCandidates,
        stratum.poolAcc.choicePool,
        input.eraConfig,
      );

      for (const entry of choice.probabilities) {
        const tentative = unplaced * entry.probability;
        if (tentative > 0) {
          if (pass === 1) {
            incrementCount(stratum.poolAcc.pass1DemandByItin, entry.itineraryKey, tentative);
          }
          activeItins.push({
            poolIdx: stratum.poolAcc.poolIdx,
            stratumIdx,
            itineraryKey: entry.itineraryKey,
            legKeys: getLegKeys(stratum.poolAcc.legKeysByItin, entry.itineraryKey),
            tentative,
          });
        }
      }
    }

    const resolution = resolveCoupledBottlenecks(activeItins, remCapByKey, saturated, spilledByKey);
    remCapByKey = resolution.remCapByKey;
    saturated = resolution.saturated;
    spilledByKey = resolution.spilledByKey;

    for (const delta of resolution.committedDeltas) {
      const poolAcc = poolAccs[delta.poolIdx];
      if (poolAcc !== undefined) {
        incrementCount(poolAcc.continuousCommittedByItin, delta.itineraryKey, delta.amount);
      }
    }

    let totalRemainingUnplaced = 0;
    for (const [stratumIdx, spilled] of resolution.spilledByStratum.entries()) {
      const stratum = activeStrata[stratumIdx];
      if (stratum !== undefined) {
        stratum.unplacedDemand += spilled;
      }
      totalRemainingUnplaced += spilled;
    }

    if (
      !resolution.anyOverflow ||
      totalRemainingUnplaced < input.eraConfig.spilloverResidualThreshold
    ) {
      break;
    }
  }

  let totalResidualSpill = 0;
  for (const stratum of activeStrata) {
    if (stratum.unplacedDemand > 0) {
      stratum.poolAcc.residualSpill += stratum.unplacedDemand;
      totalResidualSpill += stratum.unplacedDemand;
    }
  }

  const settled = settleIntegerTrips(poolAccs, seatsOfferedByKey);

  return {
    committedTripsByItinerary: settled.committedTripsByItinerary,
    legCabinSpilledDemand: toSortedRecord(spilledByKey, true),
    poolOutcomes: settled.poolOutcomes,
    iterationsRun,
    residualSpill: totalResidualSpill,
  };
}
