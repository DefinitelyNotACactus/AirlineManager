import {
  CABIN_RANK,
  compareUtf16,
  DEFAULT_BRAND_MEMORY,
  PASSENGER_SEGMENTS,
} from '@/engine/demand/config';
import { buildCandidateItineraries } from '@/engine/demand/itineraries';
import { discoverPhysicalPaths } from '@/engine/demand/paths';
import { computeOdPotentialDemand, computeOdPotentialTotal } from '@/engine/demand/potential';
import { allocateCapacityWithSpillover, formatLegCabinKey } from '@/engine/demand/spillover';
import type {
  AirlineShareSnapshot,
  BrandMemoryLookup,
  CabinClass,
  CandidateItinerary,
  DemandEngineInput,
  DemandEngineResult,
  FlightCabinSnapshot,
  NormalizedDemandInput,
  OdCandidateSet,
  OdMarketSnapshot,
  OdPotentialMarket,
  OdSegmentSnapshot,
  PassengerSegment,
  RegionAffinity,
  RegionAirlineSnapshot,
  RegionNode,
  SelectedLegCabin,
  SpilloverPoolInput,
  SpilloverPoolOutcome,
  TripType,
} from '@/engine/demand/types';
import { validateDemandInput } from '@/engine/demand/validate';

const SORTED_SEGMENTS: readonly PassengerSegment[] = [...PASSENGER_SEGMENTS].sort(compareUtf16);
const SORTED_TRIP_TYPES: readonly TripType[] = ['one_way', 'round_trip'];

interface SegmentAccumulator {
  potentialDemand: number;
  boardedDemand: number;
  unconstrainedPass1FlyDemand: number;
  continuousCommittedFlyDemand: number;
  capBlockedRemainders: number;
}

interface FlightCabinAccumulator {
  readonly flightEdgeId: string;
  readonly airlineId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly cabin: CabinClass;
  readonly seatsOffered: number;
  readonly fare: number;
  passengersBoarded: number;
  localPassengers: number;
  connectingPassengers: number;
  roundTripPassengers: number;
  oneWayPassengers: number;
  budget: number;
  leisure: number;
  business: number;
  first: number;
}

interface OdMarketAccumulator {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly distanceKm: number;
  readonly potentialDemand: number;
  readonly bySegment: Readonly<Record<PassengerSegment, SegmentAccumulator>>;
  readonly boardedByAirline: Map<string, number>;
  boardedDemand: number;
  directBoarded: number;
  connectingBoarded: number;
  unconstrainedPass1FlyDemand: number;
  continuousCommittedFlyDemand: number;
  capBlockedRemainders: number;
}

function unorderedPairKey(a: string, b: string): string {
  return compareUtf16(a, b) <= 0 ? JSON.stringify([a, b]) : JSON.stringify([b, a]);
}

function getOrCreateNestedMap<V>(outer: Map<string, Map<string, V>>, key: string): Map<string, V> {
  const existing = outer.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const created = new Map<string, V>();
  outer.set(key, created);
  return created;
}

function incrementCount(map: Map<string, number>, key: string, delta: number): void {
  map.set(key, (map.get(key) ?? 0) + delta);
}

function incrementNestedCount(
  outer: Map<string, Map<string, number>>,
  outerKey: string,
  innerKey: string,
  delta: number,
): void {
  incrementCount(getOrCreateNestedMap(outer, outerKey), innerKey, delta);
}

function addToSetMap(outer: Map<string, Set<string>>, outerKey: string, value: string): void {
  const existing = outer.get(outerKey);
  if (existing !== undefined) {
    existing.add(value);
    return;
  }
  outer.set(outerKey, new Set<string>([value]));
}

function buildAffinityMap(
  affinities: readonly RegionAffinity[],
): ReadonlyMap<string, RegionAffinity> {
  const map = new Map<string, RegionAffinity>();
  for (const affinity of affinities) {
    map.set(unorderedPairKey(affinity.regionAId, affinity.regionBId), affinity);
  }
  return map;
}

function buildBrandMemoryIndices(normalized: NormalizedDemandInput): {
  readonly byRegionMap: ReadonlyMap<string, ReadonlyMap<string, BrandMemoryLookup>>;
  readonly byRegionRecord: ReadonlyMap<string, Readonly<Record<string, BrandMemoryLookup>>>;
  readonly observedAirlinesByRegion: Map<string, Set<string>>;
} {
  const byRegionMap = new Map<string, Map<string, BrandMemoryLookup>>();
  const byRegionRecord = new Map<string, Record<string, BrandMemoryLookup>>();
  const observedAirlinesByRegion = new Map<string, Set<string>>();

  for (const memory of normalized.brandMemories) {
    const entry: BrandMemoryLookup = {
      awareness: memory.awareness,
      reputation: memory.reputation,
      ffpLockIn: memory.ffpLockIn,
    };
    getOrCreateNestedMap(byRegionMap, memory.regionId).set(memory.airlineId, entry);
    addToSetMap(observedAirlinesByRegion, memory.regionId, memory.airlineId);

    let record = byRegionRecord.get(memory.regionId);
    if (record === undefined) {
      record = {};
      byRegionRecord.set(memory.regionId, record);
    }
    Object.defineProperty(record, memory.airlineId, {
      value: entry,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }

  return { byRegionMap, byRegionRecord, observedAirlinesByRegion };
}

function computePotentialMarkets(
  regions: readonly RegionNode[],
  affinityByPair: ReadonlyMap<string, RegionAffinity>,
  reachableByOrigin: ReadonlyMap<string, ReadonlySet<string>>,
): {
  readonly totalSystemPotentialDemand: number;
  readonly reachablePotentialByOd: ReadonlyMap<string, ReadonlyMap<string, OdPotentialMarket>>;
} {
  const sortedRegions = [...regions].sort((a, b) => compareUtf16(a.id, b.id));
  const reachablePotentialByOd = new Map<string, Map<string, OdPotentialMarket>>();
  let totalSystemPotentialDemand = 0;

  for (const origin of sortedRegions) {
    const reachableDests = reachableByOrigin.get(origin.id);
    for (const destination of sortedRegions) {
      if (origin.id === destination.id) {
        continue;
      }
      const affinity =
        affinityByPair.size > 0
          ? affinityByPair.get(unorderedPairKey(origin.id, destination.id))
          : undefined;
      if (reachableDests !== undefined && reachableDests.has(destination.id)) {
        const market = computeOdPotentialDemand(origin, destination, affinity);
        totalSystemPotentialDemand += market.totalDemand;
        getOrCreateNestedMap(reachablePotentialByOd, origin.id).set(destination.id, market);
      } else {
        totalSystemPotentialDemand += computeOdPotentialTotal(origin, destination, affinity);
      }
    }
  }

  return { totalSystemPotentialDemand, reachablePotentialByOd };
}

function createFlightCabinAccumulators(
  normalized: NormalizedDemandInput,
): Map<string, FlightCabinAccumulator> {
  const map = new Map<string, FlightCabinAccumulator>();
  for (const edge of normalized.flightEdges) {
    for (const offer of edge.cabins) {
      const key = formatLegCabinKey(edge.id, offer.cabin);
      map.set(key, {
        flightEdgeId: edge.id,
        airlineId: edge.airlineId,
        originAirportId: edge.originAirportId,
        destinationAirportId: edge.destinationAirportId,
        cabin: offer.cabin,
        seatsOffered: offer.seatsOffered,
        fare: offer.fare,
        passengersBoarded: 0,
        localPassengers: 0,
        connectingPassengers: 0,
        roundTripPassengers: 0,
        oneWayPassengers: 0,
        budget: 0,
        leisure: 0,
        business: 0,
        first: 0,
      });
    }
  }
  return map;
}

function createSegmentAccumulator(potentialDemand: number): SegmentAccumulator {
  return {
    potentialDemand,
    boardedDemand: 0,
    unconstrainedPass1FlyDemand: 0,
    continuousCommittedFlyDemand: 0,
    capBlockedRemainders: 0,
  };
}

function createOdAccumulator(
  odSet: OdCandidateSet,
  market: OdPotentialMarket,
): OdMarketAccumulator {
  const boardedByAirline = new Map<string, number>();
  for (const candidate of odSet.oneWay) {
    boardedByAirline.set(candidate.primaryAirlineId, 0);
  }
  for (const candidate of odSet.roundTrip) {
    boardedByAirline.set(candidate.primaryAirlineId, 0);
  }

  return {
    originRegionId: odSet.originRegionId,
    destinationRegionId: odSet.destinationRegionId,
    distanceKm: market.distanceKm,
    potentialDemand: market.totalDemand,
    bySegment: {
      budget: createSegmentAccumulator(market.bySegment.budget.total),
      leisure: createSegmentAccumulator(market.bySegment.leisure.total),
      business: createSegmentAccumulator(market.bySegment.business.total),
      first: createSegmentAccumulator(market.bySegment.first.total),
    },
    boardedByAirline,
    boardedDemand: 0,
    directBoarded: 0,
    connectingBoarded: 0,
    unconstrainedPass1FlyDemand: 0,
    continuousCommittedFlyDemand: 0,
    capBlockedRemainders: 0,
  };
}

function recordLegBoardings(
  legs: readonly SelectedLegCabin[],
  isLocal: boolean,
  tripType: TripType,
  segment: PassengerSegment,
  settledTrips: number,
  flightCabinAccByKey: ReadonlyMap<string, FlightCabinAccumulator>,
): void {
  for (const leg of legs) {
    const acc = flightCabinAccByKey.get(formatLegCabinKey(leg.flightEdgeId, leg.cabin));
    if (acc === undefined) {
      continue;
    }
    acc.passengersBoarded += settledTrips;
    if (isLocal) {
      acc.localPassengers += settledTrips;
    } else {
      acc.connectingPassengers += settledTrips;
    }
    if (tripType === 'round_trip') {
      acc.roundTripPassengers += settledTrips;
    } else {
      acc.oneWayPassengers += settledTrips;
    }
    acc[segment] += settledTrips;
  }
}

function buildSpilloverPools(
  candidateSets: readonly OdCandidateSet[],
  reachablePotentialByOd: ReadonlyMap<string, ReadonlyMap<string, OdPotentialMarket>>,
  affinityByPair: ReadonlyMap<string, RegionAffinity>,
  brandByRegionRecord: ReadonlyMap<string, Readonly<Record<string, BrandMemoryLookup>>>,
): {
  readonly spilloverPools: readonly SpilloverPoolInput[];
  readonly itineraryByKey: ReadonlyMap<string, CandidateItinerary>;
  readonly odAccByPair: ReadonlyMap<string, ReadonlyMap<string, OdMarketAccumulator>>;
  readonly candidateItineraries: number;
} {
  const emptyBrandMemories: Readonly<Record<string, BrandMemoryLookup>> = {};
  const spilloverPools: SpilloverPoolInput[] = [];
  const itineraryByKey = new Map<string, CandidateItinerary>();
  const odAccByPair = new Map<string, Map<string, OdMarketAccumulator>>();
  let candidateItineraries = 0;

  for (const odSet of candidateSets) {
    const market = reachablePotentialByOd.get(odSet.originRegionId)?.get(odSet.destinationRegionId);
    if (market === undefined) {
      continue;
    }

    candidateItineraries += odSet.oneWay.length + odSet.roundTrip.length;
    for (const candidate of odSet.oneWay) {
      itineraryByKey.set(candidate.itineraryKey, candidate);
    }
    for (const candidate of odSet.roundTrip) {
      itineraryByKey.set(candidate.itineraryKey, candidate);
    }

    getOrCreateNestedMap(odAccByPair, odSet.originRegionId).set(
      odSet.destinationRegionId,
      createOdAccumulator(odSet, market),
    );

    const affinity = affinityByPair.get(
      unorderedPairKey(odSet.originRegionId, odSet.destinationRegionId),
    );
    const brandMemoriesByAirline =
      brandByRegionRecord.get(odSet.originRegionId) ?? emptyBrandMemories;

    for (const segment of SORTED_SEGMENTS) {
      const segDemand = market.bySegment[segment];
      for (const tripType of SORTED_TRIP_TYPES) {
        const candidates = tripType === 'one_way' ? odSet.oneWay : odSet.roundTrip;
        const potentialDemand = tripType === 'one_way' ? segDemand.oneWay : segDemand.roundTrip;
        const basePool = {
          originRegionId: odSet.originRegionId,
          destinationRegionId: odSet.destinationRegionId,
          odDistanceKm: odSet.odDistanceKm,
          segment,
          tripType,
          potentialDemand,
          candidates,
          brandMemoriesByAirline,
        };
        if (affinity?.railCompetitionFactor !== undefined) {
          spilloverPools.push({
            ...basePool,
            railCompetitionFactor: affinity.railCompetitionFactor,
          });
        } else {
          spilloverPools.push(basePool);
        }
      }
    }
  }

  return { spilloverPools, itineraryByKey, odAccByPair, candidateItineraries };
}

function accumulatePoolOutcomes(
  poolOutcomes: readonly SpilloverPoolOutcome[],
  itineraryByKey: ReadonlyMap<string, CandidateItinerary>,
  flightCabinAccByKey: ReadonlyMap<string, FlightCabinAccumulator>,
  odAccByPair: ReadonlyMap<string, ReadonlyMap<string, OdMarketAccumulator>>,
  originBoardedByRegionAirline: Map<string, Map<string, number>>,
  regionTotalBoarded: Map<string, number>,
  observedAirlinesByRegion: Map<string, Set<string>>,
): void {
  for (const outcome of poolOutcomes) {
    const odAcc = odAccByPair.get(outcome.originRegionId)?.get(outcome.destinationRegionId);
    if (odAcc === undefined) {
      continue;
    }
    const segAcc = odAcc.bySegment[outcome.segment];
    segAcc.boardedDemand += outcome.poolSettledInt;
    segAcc.unconstrainedPass1FlyDemand += outcome.unconstrainedPass1FlyDemand;
    segAcc.continuousCommittedFlyDemand += outcome.continuousCommittedFlyDemand;
    segAcc.capBlockedRemainders += outcome.capBlockedRemainders;

    odAcc.boardedDemand += outcome.poolSettledInt;
    odAcc.unconstrainedPass1FlyDemand += outcome.unconstrainedPass1FlyDemand;
    odAcc.continuousCommittedFlyDemand += outcome.continuousCommittedFlyDemand;
    odAcc.capBlockedRemainders += outcome.capBlockedRemainders;

    for (const [itineraryKey, settledTrips] of Object.entries(outcome.settledTripsByItinerary)) {
      if (settledTrips <= 0) {
        continue;
      }
      const itinerary = itineraryByKey.get(itineraryKey);
      if (itinerary === undefined) {
        continue;
      }

      recordLegBoardings(
        itinerary.outboundLegs,
        itinerary.outboundStops === 0,
        itinerary.tripType,
        outcome.segment,
        settledTrips,
        flightCabinAccByKey,
      );
      recordLegBoardings(
        itinerary.returnLegs,
        itinerary.returnStops === 0,
        itinerary.tripType,
        outcome.segment,
        settledTrips,
        flightCabinAccByKey,
      );

      if (itinerary.isNonStop) {
        odAcc.directBoarded += settledTrips;
      } else {
        odAcc.connectingBoarded += settledTrips;
      }

      incrementCount(odAcc.boardedByAirline, itinerary.primaryAirlineId, settledTrips);
      incrementNestedCount(
        originBoardedByRegionAirline,
        outcome.originRegionId,
        itinerary.primaryAirlineId,
        settledTrips,
      );
      incrementCount(regionTotalBoarded, outcome.originRegionId, settledTrips);
      addToSetMap(observedAirlinesByRegion, outcome.originRegionId, itinerary.primaryAirlineId);
    }
  }
}

function buildFlightCabinSnapshots(
  flightCabinAccByKey: ReadonlyMap<string, FlightCabinAccumulator>,
  legCabinSpilledDemand: Readonly<Record<string, number>>,
): readonly FlightCabinSnapshot[] {
  const spilledByLegKey = new Map<string, number>(Object.entries(legCabinSpilledDemand));
  const snapshots: FlightCabinSnapshot[] = [];

  for (const [legKey, acc] of flightCabinAccByKey.entries()) {
    const spilledDemand = spilledByLegKey.get(legKey) ?? 0;
    snapshots.push({
      flightEdgeId: acc.flightEdgeId,
      airlineId: acc.airlineId,
      originAirportId: acc.originAirportId,
      destinationAirportId: acc.destinationAirportId,
      cabin: acc.cabin,
      seatsOffered: acc.seatsOffered,
      passengersBoarded: acc.passengersBoarded,
      localPassengers: acc.localPassengers,
      connectingPassengers: acc.connectingPassengers,
      roundTripPassengers: acc.roundTripPassengers,
      oneWayPassengers: acc.oneWayPassengers,
      passengersBySegment: {
        budget: acc.budget,
        leisure: acc.leisure,
        business: acc.business,
        first: acc.first,
      },
      loadFactor: acc.passengersBoarded / acc.seatsOffered,
      revenue: acc.passengersBoarded * acc.fare,
      spilledDemand,
    });
  }

  snapshots.sort((a, b) => {
    const edgeCmp = compareUtf16(a.flightEdgeId, b.flightEdgeId);
    if (edgeCmp !== 0) {
      return edgeCmp;
    }
    return CABIN_RANK[a.cabin] - CABIN_RANK[b.cabin];
  });

  return snapshots;
}

function buildSegmentSnapshot(acc: Readonly<SegmentAccumulator>): OdSegmentSnapshot {
  return {
    potentialDemand: acc.potentialDemand,
    boardedDemand: acc.boardedDemand,
    doNotFlyDemand: acc.potentialDemand - acc.boardedDemand,
    spilledDemand:
      Math.max(0, acc.unconstrainedPass1FlyDemand - acc.continuousCommittedFlyDemand) +
      acc.capBlockedRemainders,
  };
}

function buildOdMarketSnapshots(
  odAccByPair: ReadonlyMap<string, ReadonlyMap<string, OdMarketAccumulator>>,
): readonly OdMarketSnapshot[] {
  const snapshots: OdMarketSnapshot[] = [];

  const sortedOrigins = Array.from(odAccByPair.entries()).sort(([a], [b]) => compareUtf16(a, b));
  for (const [, destMap] of sortedOrigins) {
    const sortedDests = Array.from(destMap.entries()).sort(([a], [b]) => compareUtf16(a, b));
    for (const [, acc] of sortedDests) {
      const airlineShares: AirlineShareSnapshot[] = Array.from(acc.boardedByAirline.entries())
        .sort(([a], [b]) => compareUtf16(a, b))
        .map(([airlineId, boardedDemand]) => ({
          airlineId,
          boardedDemand,
          marketShare: acc.boardedDemand > 0 ? boardedDemand / acc.boardedDemand : 0,
        }));

      snapshots.push({
        originRegionId: acc.originRegionId,
        destinationRegionId: acc.destinationRegionId,
        distanceKm: acc.distanceKm,
        potentialDemand: acc.potentialDemand,
        boardedDemand: acc.boardedDemand,
        doNotFlyDemand: acc.potentialDemand - acc.boardedDemand,
        spilledDemand:
          Math.max(0, acc.unconstrainedPass1FlyDemand - acc.continuousCommittedFlyDemand) +
          acc.capBlockedRemainders,
        directShare: acc.boardedDemand > 0 ? acc.directBoarded / acc.boardedDemand : 0,
        connectingShare: acc.boardedDemand > 0 ? acc.connectingBoarded / acc.boardedDemand : 0,
        bySegment: {
          budget: buildSegmentSnapshot(acc.bySegment.budget),
          leisure: buildSegmentSnapshot(acc.bySegment.leisure),
          business: buildSegmentSnapshot(acc.bySegment.business),
          first: buildSegmentSnapshot(acc.bySegment.first),
        },
        airlineShares,
      });
    }
  }

  return snapshots;
}

function buildRegionAirlineSnapshots(
  observedAirlinesByRegion: ReadonlyMap<string, ReadonlySet<string>>,
  originBoardedByRegionAirline: ReadonlyMap<string, ReadonlyMap<string, number>>,
  regionTotalBoarded: ReadonlyMap<string, number>,
  brandByRegionMap: ReadonlyMap<string, ReadonlyMap<string, BrandMemoryLookup>>,
): readonly RegionAirlineSnapshot[] {
  const snapshots: RegionAirlineSnapshot[] = [];

  const sortedRegions = Array.from(observedAirlinesByRegion.entries()).sort(([a], [b]) =>
    compareUtf16(a, b),
  );
  for (const [regionId, airlineSet] of sortedRegions) {
    const totalBoarded = regionTotalBoarded.get(regionId) ?? 0;
    const regionBrandMap = brandByRegionMap.get(regionId);
    const regionBoardedMap = originBoardedByRegionAirline.get(regionId);

    const sortedAirlines = Array.from(airlineSet).sort(compareUtf16);
    for (const airlineId of sortedAirlines) {
      const originPassengersBoarded = regionBoardedMap?.get(airlineId) ?? 0;
      const memory = regionBrandMap?.get(airlineId) ?? DEFAULT_BRAND_MEMORY;
      snapshots.push({
        regionId,
        airlineId,
        originPassengersBoarded,
        marketShare: totalBoarded > 0 ? originPassengersBoarded / totalBoarded : 0,
        awareness: memory.awareness,
        reputation: memory.reputation,
        ffpLockIn: memory.ffpLockIn,
      });
    }
  }

  return snapshots;
}

export function resolveDemandTurn(input: DemandEngineInput): DemandEngineResult {
  const validation = validateDemandInput(input);
  if (!validation.ok) {
    return validation;
  }
  const normalized = validation.normalized;

  const paths = discoverPhysicalPaths(normalized);
  const candidateSets = buildCandidateItineraries(paths, normalized);

  const reachableByOrigin = new Map<string, Set<string>>();
  for (const odSet of candidateSets) {
    addToSetMap(reachableByOrigin, odSet.originRegionId, odSet.destinationRegionId);
  }

  const affinityByPair = buildAffinityMap(normalized.affinities);
  const { totalSystemPotentialDemand, reachablePotentialByOd } = computePotentialMarkets(
    normalized.regions,
    affinityByPair,
    reachableByOrigin,
  );
  const brandIndices = buildBrandMemoryIndices(normalized);

  const { spilloverPools, itineraryByKey, odAccByPair, candidateItineraries } = buildSpilloverPools(
    candidateSets,
    reachablePotentialByOd,
    affinityByPair,
    brandIndices.byRegionRecord,
  );

  const allocation = allocateCapacityWithSpillover(spilloverPools, normalized);

  const flightCabinAccByKey = createFlightCabinAccumulators(normalized);
  const originBoardedByRegionAirline = new Map<string, Map<string, number>>();
  const regionTotalBoarded = new Map<string, number>();

  accumulatePoolOutcomes(
    allocation.poolOutcomes,
    itineraryByKey,
    flightCabinAccByKey,
    odAccByPair,
    originBoardedByRegionAirline,
    regionTotalBoarded,
    brandIndices.observedAirlinesByRegion,
  );

  const flightCabins = buildFlightCabinSnapshots(
    flightCabinAccByKey,
    allocation.legCabinSpilledDemand,
  );
  const odMarkets = buildOdMarketSnapshots(odAccByPair);
  const regionAirlines = buildRegionAirlineSnapshots(
    brandIndices.observedAirlinesByRegion,
    originBoardedByRegionAirline,
    regionTotalBoarded,
    brandIndices.byRegionMap,
  );

  let reachablePotentialDemand = 0;
  let totalBoardedTrips = 0;
  let totalDoNotFlyDemand = 0;
  for (const market of odMarkets) {
    reachablePotentialDemand += market.potentialDemand;
    totalBoardedTrips += market.boardedDemand;
    totalDoNotFlyDemand += market.doNotFlyDemand;
  }

  return {
    ok: true,
    snapshot: {
      flightCabins,
      odMarkets,
      regionAirlines,
      diagnostics: {
        totalSystemPotentialDemand,
        reachablePotentialDemand,
        evaluatedOdPairs: odMarkets.length,
        reachablePaths: paths.length,
        candidateItineraries,
        iterationsRun: allocation.iterationsRun,
        residualSpill: allocation.residualSpill,
        totalBoardedTrips,
        totalDoNotFlyDemand,
      },
    },
  };
}
