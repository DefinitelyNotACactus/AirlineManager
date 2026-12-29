import {
  CABIN_CLASSES,
  CABIN_RANK,
  compareUtf16,
  MAX_CANDIDATES_PER_CARRIER_CABIN,
} from '@/engine/demand/config';
import type {
  CabinClass,
  CabinOffer,
  CandidateItinerary,
  DirectedExpansion,
  FlightEdge,
  NormalizedDemandInput,
  OdCandidateSet,
  PhysicalPath,
  SelectedLegCabin,
} from '@/engine/demand/types';

const COST_DIVISOR = 200;
const TIME_DIVISOR = 120;
const STOP_PENALTY = 0.75;
const ALLIANCE_TRANSFER_PENALTY = 0.4;

interface WeightedLegMetrics {
  readonly cabinQuality: number;
  readonly effectiveCabinRank: number;
  readonly groundQuality: number;
}

interface PathExpansions {
  readonly path: PhysicalPath;
  readonly expansions: readonly DirectedExpansion[];
}

interface OdCandidateBuckets {
  readonly odDistanceKm: number;
  readonly oneWay: CandidateItinerary[];
  readonly roundTrip: CandidateItinerary[];
}

function getOrCreateMap<K, V>(outer: Map<K, Map<string, V>>, key: K): Map<string, V> {
  const existing = outer.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const created = new Map<string, V>();
  outer.set(key, created);
  return created;
}

function selectCabinOfferForTier(
  cabins: readonly CabinOffer[],
  targetCabin: CabinClass,
): CabinOffer | undefined {
  const targetRank = CABIN_RANK[targetCabin];
  let bestAtOrBelow: CabinOffer | undefined;
  let lowestAvailable: CabinOffer | undefined;

  for (const offer of cabins) {
    const offerRank = CABIN_RANK[offer.cabin];
    if (lowestAvailable === undefined || offerRank < CABIN_RANK[lowestAvailable.cabin]) {
      lowestAvailable = offer;
    }
    if (
      offerRank <= targetRank &&
      (bestAtOrBelow === undefined || offerRank > CABIN_RANK[bestAtOrBelow.cabin])
    ) {
      bestAtOrBelow = offer;
    }
  }

  return bestAtOrBelow ?? lowestAvailable;
}

function formatLegCabinsKey(legs: readonly SelectedLegCabin[]): string {
  return legs.map((leg) => `${leg.flightEdgeId}:${leg.cabin}`).join('>');
}

function formatItineraryKey(
  tripType: CandidateItinerary['tripType'],
  originRegionId: string,
  destinationRegionId: string,
  targetCabin: CabinClass,
  outboundLegCabinsKey: string,
  returnLegCabinsKey: string,
): string {
  return `${tripType}|${originRegionId}>${destinationRegionId}|${targetCabin}|${outboundLegCabinsKey}|${returnLegCabinsKey}`;
}

function computeWeightedMetrics(legs: readonly SelectedLegCabin[]): WeightedLegMetrics {
  let totalWeight = 0;
  let weightedCabinQuality = 0;
  let weightedEffectiveCabinRank = 0;
  let weightedGroundQuality = 0;

  for (const leg of legs) {
    const weight = Math.max(1, leg.flightDistanceKm);
    totalWeight += weight;
    weightedCabinQuality += weight * leg.quality;
    weightedEffectiveCabinRank += weight * CABIN_RANK[leg.cabin];
    weightedGroundQuality += weight * leg.groundQuality;
  }

  return {
    cabinQuality: weightedCabinQuality / totalWeight,
    effectiveCabinRank: weightedEffectiveCabinRank / totalWeight,
    groundQuality: weightedGroundQuality / totalWeight,
  };
}

function buildDirectedExpansion(
  path: PhysicalPath,
  targetCabin: CabinClass,
  edgeById: ReadonlyMap<string, FlightEdge>,
): DirectedExpansion | undefined {
  const firstPathLeg = path.legs[0];
  if (firstPathLeg === undefined) {
    return undefined;
  }

  const selectedLegs: SelectedLegCabin[] = [];
  let airFare = 0;
  let effectiveFrequency = Number.POSITIVE_INFINITY;
  let reliability = 1;

  for (const leg of path.legs) {
    const edge = edgeById.get(leg.flightEdgeId);
    if (edge === undefined) {
      return undefined;
    }
    const offer = selectCabinOfferForTier(edge.cabins, targetCabin);
    if (offer === undefined) {
      return undefined;
    }
    selectedLegs.push({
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
    airFare += offer.fare;
    if (leg.frequencyPerTurn < effectiveFrequency) {
      effectiveFrequency = leg.frequencyPerTurn;
    }
    reliability *= leg.reliability;
  }

  const weighted = computeWeightedMetrics(selectedLegs);
  const totalCost = path.originBridgeCost + airFare + path.destinationBridgeCost;
  const elapsedMinutes = path.totalElapsedMinutes;
  const baseDisutility =
    totalCost / COST_DIVISOR +
    elapsedMinutes / TIME_DIVISOR +
    path.stops * STOP_PENALTY +
    path.allianceTransfers * ALLIANCE_TRANSFER_PENALTY;

  return {
    originRegionId: path.originRegionId,
    destinationRegionId: path.destinationRegionId,
    originAirportId: path.originAirportId,
    destinationAirportId: path.destinationAirportId,
    targetCabin,
    primaryAirlineId: firstPathLeg.airlineId,
    legs: selectedLegs,
    legCabinsKey: formatLegCabinsKey(selectedLegs),
    stops: path.stops,
    allianceTransfers: path.allianceTransfers,
    airFare,
    totalCost,
    elapsedMinutes,
    cabinQuality: weighted.cabinQuality,
    effectiveCabinRank: weighted.effectiveCabinRank,
    groundQuality: weighted.groundQuality,
    effectiveFrequency,
    reliability,
    baseDisutility,
    path,
  };
}

function buildOneWayCandidate(expansion: DirectedExpansion): CandidateItinerary {
  const itineraryKey = formatItineraryKey(
    'one_way',
    expansion.originRegionId,
    expansion.destinationRegionId,
    expansion.targetCabin,
    expansion.legCabinsKey,
    '',
  );

  return {
    itineraryKey,
    tripType: 'one_way',
    originRegionId: expansion.originRegionId,
    destinationRegionId: expansion.destinationRegionId,
    targetCabin: expansion.targetCabin,
    primaryAirlineId: expansion.primaryAirlineId,
    outboundOriginAirportId: expansion.originAirportId,
    outboundDestinationAirportId: expansion.destinationAirportId,
    outboundLegs: expansion.legs,
    returnLegs: [],
    isNonStop: expansion.stops === 0,
    outboundStops: expansion.stops,
    returnStops: 0,
    averageStops: expansion.stops,
    allianceTransfers: expansion.allianceTransfers,
    airFare: expansion.airFare,
    totalCost: expansion.totalCost,
    elapsedMinutes: expansion.elapsedMinutes,
    cabinQuality: expansion.cabinQuality,
    effectiveCabinRank: expansion.effectiveCabinRank,
    groundQuality: expansion.groundQuality,
    effectiveFrequency: expansion.effectiveFrequency,
    reliability: expansion.reliability,
    baseDisutility: expansion.baseDisutility,
    outboundGroundAccessMinutes:
      expansion.path.originBridgeMinutes + expansion.path.destinationBridgeMinutes,
    returnGroundAccessMinutes: 0,
  };
}

function buildRoundTripCandidate(
  outbound: DirectedExpansion,
  inbound: DirectedExpansion,
): CandidateItinerary {
  const combinedLegs: readonly SelectedLegCabin[] = [...outbound.legs, ...inbound.legs];
  const weighted = computeWeightedMetrics(combinedLegs);
  const airFare = outbound.airFare + inbound.airFare;
  const totalCost = outbound.totalCost + inbound.totalCost;
  const elapsedMinutes = outbound.elapsedMinutes + inbound.elapsedMinutes;
  const allianceTransfers = outbound.allianceTransfers + inbound.allianceTransfers;
  const baseDisutility =
    totalCost / COST_DIVISOR +
    elapsedMinutes / TIME_DIVISOR +
    (outbound.stops + inbound.stops) * STOP_PENALTY +
    allianceTransfers * ALLIANCE_TRANSFER_PENALTY;
  const itineraryKey = formatItineraryKey(
    'round_trip',
    outbound.originRegionId,
    outbound.destinationRegionId,
    outbound.targetCabin,
    outbound.legCabinsKey,
    inbound.legCabinsKey,
  );

  return {
    itineraryKey,
    tripType: 'round_trip',
    originRegionId: outbound.originRegionId,
    destinationRegionId: outbound.destinationRegionId,
    targetCabin: outbound.targetCabin,
    primaryAirlineId: outbound.primaryAirlineId,
    outboundOriginAirportId: outbound.originAirportId,
    outboundDestinationAirportId: outbound.destinationAirportId,
    outboundLegs: outbound.legs,
    returnLegs: inbound.legs,
    isNonStop: outbound.stops === 0 && inbound.stops === 0,
    outboundStops: outbound.stops,
    returnStops: inbound.stops,
    averageStops: (outbound.stops + inbound.stops) / 2,
    allianceTransfers,
    airFare,
    totalCost,
    elapsedMinutes,
    cabinQuality: weighted.cabinQuality,
    effectiveCabinRank: weighted.effectiveCabinRank,
    groundQuality: weighted.groundQuality,
    effectiveFrequency: Math.min(outbound.effectiveFrequency, inbound.effectiveFrequency),
    reliability: Math.sqrt(outbound.reliability * inbound.reliability),
    baseDisutility,
    outboundGroundAccessMinutes:
      outbound.path.originBridgeMinutes + outbound.path.destinationBridgeMinutes,
    returnGroundAccessMinutes:
      inbound.path.originBridgeMinutes + inbound.path.destinationBridgeMinutes,
  };
}

function isBetterCandidate(candidate: CandidateItinerary, current: CandidateItinerary): boolean {
  if (candidate.baseDisutility !== current.baseDisutility) {
    return candidate.baseDisutility < current.baseDisutility;
  }
  const rankDiff = CABIN_RANK[candidate.targetCabin] - CABIN_RANK[current.targetCabin];
  if (rankDiff !== 0) {
    return rankDiff < 0;
  }
  return compareUtf16(candidate.itineraryKey, current.itineraryKey) < 0;
}

function compareReturnExpansions(a: DirectedExpansion, b: DirectedExpansion): number {
  const disutilityDiff = a.baseDisutility - b.baseDisutility;
  if (disutilityDiff !== 0) {
    return disutilityDiff;
  }
  const keyCmp = compareUtf16(a.legCabinsKey, b.legCabinsKey);
  if (keyCmp !== 0) {
    return keyCmp;
  }
  const originCmp = compareUtf16(a.originAirportId, b.originAirportId);
  if (originCmp !== 0) {
    return originCmp;
  }
  return compareUtf16(a.destinationAirportId, b.destinationAirportId);
}

function isReturnCompatible(
  outbound: DirectedExpansion,
  inbound: DirectedExpansion,
  airlineToAlliance: ReadonlyMap<string, string>,
): boolean {
  const primaryAirlineId = outbound.primaryAirlineId;
  const primaryAlliance = airlineToAlliance.get(primaryAirlineId);

  for (const returnLeg of inbound.legs) {
    const legAirlineId = returnLeg.airlineId;
    if (legAirlineId !== primaryAirlineId) {
      if (
        primaryAlliance === undefined ||
        airlineToAlliance.get(legAirlineId) !== primaryAlliance
      ) {
        return false;
      }
    }
    for (const outLeg of outbound.legs) {
      if (outLeg.flightEdgeId === returnLeg.flightEdgeId) {
        return false;
      }
    }
  }

  return true;
}

function findBestCompatibleReturn(
  outbound: DirectedExpansion,
  returnCandidates: readonly DirectedExpansion[] | undefined,
  airlineToAlliance: ReadonlyMap<string, string>,
): DirectedExpansion | undefined {
  if (returnCandidates === undefined) {
    return undefined;
  }
  for (const candidate of returnCandidates) {
    if (isReturnCompatible(outbound, candidate, airlineToAlliance)) {
      return candidate;
    }
  }
  return undefined;
}

function capAndSortCandidates(
  candidates: readonly CandidateItinerary[],
): readonly CandidateItinerary[] {
  const byCarrierAndCabin = new Map<string, Map<CabinClass, CandidateItinerary[]>>();

  for (const candidate of candidates) {
    let byCabin = byCarrierAndCabin.get(candidate.primaryAirlineId);
    if (byCabin === undefined) {
      byCabin = new Map<CabinClass, CandidateItinerary[]>();
      byCarrierAndCabin.set(candidate.primaryAirlineId, byCabin);
    }
    let group = byCabin.get(candidate.targetCabin);
    if (group === undefined) {
      group = [];
      byCabin.set(candidate.targetCabin, group);
    }
    group.push(candidate);
  }

  const retained: CandidateItinerary[] = [];
  for (const byCabin of byCarrierAndCabin.values()) {
    for (const group of byCabin.values()) {
      group.sort((a, b) => {
        const disutilityDiff = a.baseDisutility - b.baseDisutility;
        if (disutilityDiff !== 0) {
          return disutilityDiff;
        }
        return compareUtf16(a.itineraryKey, b.itineraryKey);
      });
      retained.push(...group.slice(0, MAX_CANDIDATES_PER_CARRIER_CABIN));
    }
  }

  retained.sort((a, b) => compareUtf16(a.itineraryKey, b.itineraryKey));
  return retained;
}

function buildAirlineToAllianceMap(input: NormalizedDemandInput): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const alliance of input.alliances) {
    for (const airlineId of alliance.airlineIds) {
      map.set(airlineId, alliance.id);
    }
  }
  return map;
}

function buildEdgeByIdMap(input: NormalizedDemandInput): ReadonlyMap<string, FlightEdge> {
  const map = new Map<string, FlightEdge>();
  for (const edge of input.flightEdges) {
    map.set(edge.id, edge);
  }
  return map;
}

export function buildCandidateItineraries(
  paths: readonly PhysicalPath[],
  input: NormalizedDemandInput,
): readonly OdCandidateSet[] {
  const edgeById = buildEdgeByIdMap(input);
  const airlineToAlliance = buildAirlineToAllianceMap(input);

  const pathExpansions: PathExpansions[] = [];
  const returnsByOdAndTier = new Map<string, Map<string, Map<CabinClass, DirectedExpansion[]>>>();

  for (const path of paths) {
    const expansions: DirectedExpansion[] = [];
    for (const targetCabin of CABIN_CLASSES) {
      const expansion = buildDirectedExpansion(path, targetCabin, edgeById);
      if (expansion === undefined) {
        continue;
      }
      expansions.push(expansion);

      const destMap = getOrCreateMap(returnsByOdAndTier, path.originRegionId);
      let tierMap = destMap.get(path.destinationRegionId);
      if (tierMap === undefined) {
        tierMap = new Map<CabinClass, DirectedExpansion[]>();
        destMap.set(path.destinationRegionId, tierMap);
      }
      let bucket = tierMap.get(targetCabin);
      if (bucket === undefined) {
        bucket = [];
        tierMap.set(targetCabin, bucket);
      }
      bucket.push(expansion);
    }

    if (expansions.length > 0) {
      pathExpansions.push({ path, expansions });
    }
  }

  for (const destMap of returnsByOdAndTier.values()) {
    for (const tierMap of destMap.values()) {
      for (const bucket of tierMap.values()) {
        bucket.sort(compareReturnExpansions);
      }
    }
  }

  const odBucketsByPair = new Map<string, Map<string, OdCandidateBuckets>>();

  for (const entry of pathExpansions) {
    const { path, expansions } = entry;
    const destMap = getOrCreateMap(odBucketsByPair, path.originRegionId);
    let buckets = destMap.get(path.destinationRegionId);
    if (buckets === undefined) {
      buckets = {
        odDistanceKm: path.odDistanceKm,
        oneWay: [],
        roundTrip: [],
      };
      destMap.set(path.destinationRegionId, buckets);
    }

    const bestOneWayByLegCabins = new Map<string, CandidateItinerary>();
    const bestRoundTripByReturnPath = new Map<
      PhysicalPath,
      Map<string, Map<string, CandidateItinerary>>
    >();
    const reverseTierMap = returnsByOdAndTier
      .get(path.destinationRegionId)
      ?.get(path.originRegionId);

    for (const expansion of expansions) {
      const oneWayCandidate = buildOneWayCandidate(expansion);
      const existingOneWay = bestOneWayByLegCabins.get(expansion.legCabinsKey);
      if (existingOneWay === undefined || isBetterCandidate(oneWayCandidate, existingOneWay)) {
        bestOneWayByLegCabins.set(expansion.legCabinsKey, oneWayCandidate);
      }

      const bestReturn = findBestCompatibleReturn(
        expansion,
        reverseTierMap?.get(expansion.targetCabin),
        airlineToAlliance,
      );
      if (bestReturn === undefined) {
        continue;
      }

      const roundTripCandidate = buildRoundTripCandidate(expansion, bestReturn);
      let byOutboundKey = bestRoundTripByReturnPath.get(bestReturn.path);
      if (byOutboundKey === undefined) {
        byOutboundKey = new Map<string, Map<string, CandidateItinerary>>();
        bestRoundTripByReturnPath.set(bestReturn.path, byOutboundKey);
      }
      let byReturnKey = byOutboundKey.get(expansion.legCabinsKey);
      if (byReturnKey === undefined) {
        byReturnKey = new Map<string, CandidateItinerary>();
        byOutboundKey.set(expansion.legCabinsKey, byReturnKey);
      }
      const existingRoundTrip = byReturnKey.get(bestReturn.legCabinsKey);
      if (
        existingRoundTrip === undefined ||
        isBetterCandidate(roundTripCandidate, existingRoundTrip)
      ) {
        byReturnKey.set(bestReturn.legCabinsKey, roundTripCandidate);
      }
    }

    for (const candidate of bestOneWayByLegCabins.values()) {
      buckets.oneWay.push(candidate);
    }
    for (const byOutboundKey of bestRoundTripByReturnPath.values()) {
      for (const byReturnKey of byOutboundKey.values()) {
        for (const candidate of byReturnKey.values()) {
          buckets.roundTrip.push(candidate);
        }
      }
    }
  }

  const results: OdCandidateSet[] = [];
  const sortedOrigins = [...odBucketsByPair.entries()].sort(([a], [b]) => compareUtf16(a, b));
  for (const [originRegionId, destMap] of sortedOrigins) {
    const sortedDests = [...destMap.entries()].sort(([a], [b]) => compareUtf16(a, b));
    for (const [destinationRegionId, buckets] of sortedDests) {
      results.push({
        originRegionId,
        destinationRegionId,
        odDistanceKm: buckets.odDistanceKm,
        oneWay: capAndSortCandidates(buckets.oneWay),
        roundTrip: capAndSortCandidates(buckets.roundTrip),
      });
    }
  }

  return results;
}
