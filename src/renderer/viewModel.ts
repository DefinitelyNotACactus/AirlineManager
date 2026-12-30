import {
  compareUtf16,
  type AirlineDisplayMeta,
  type AirportNode,
  type CabinClass,
  type DemandSnapshot,
  type FlightCabinSnapshot,
  type FlightEdge,
  type PassengerSegment,
  type RegionAirlineSnapshot,
  type RegionNode,
} from '@/engine';
import { getRouteLoadColorHex } from '@/renderer/math/colors';
import {
  COINCIDENT_SIN_EPSILON,
  EARTH_RADIUS_KM,
  haversineKm,
  latLonToUnitVec3,
  ROUTE_ARCH_SLOPE,
} from '@/renderer/math/spherical';
import {
  ROUTE_BASE_RADIUS,
  ROUTE_MAX_ARCH_HEIGHT,
  type AirportNodeVM,
  type CabinSliceVM,
  type GlobeFilters,
  type GlobeViewModel,
  type GroundBridgeVM,
  type OdChordVM,
  type RegionCatchmentVM,
  type RouteArcVM,
  type Vec3,
  type WorldSnapshot,
} from '@/renderer/types';

export const MAX_GLOBAL_OD_CHORDS = 25;
export const MAX_REGION_OD_CHORDS = 12;

export const CABIN_BIT_MASK: Readonly<Record<CabinClass, number>> = {
  economy: 1,
  premium_economy: 2,
  business: 4,
  first: 8,
};

const DEFAULT_AIRLINE_COLOR_HEX = 0x94a3b8;

export interface RouteSliceMetrics {
  readonly seatsOffered: number;
  readonly passengersBoarded: number;
  readonly localPassengers: number;
  readonly connectingPassengers: number;
  readonly roundTripPassengers: number;
  readonly oneWayPassengers: number;
  readonly passengersBySegment: Readonly<Record<PassengerSegment, number>>;
  readonly loadFactor: number;
  readonly revenue: number;
  readonly spilledDemand: number;
  readonly colorHex: number;
}

interface OdAccumulator {
  readonly id: string;
  readonly regionAId: string;
  readonly regionBId: string;
  readonly startUnit: Vec3;
  readonly endUnit: Vec3;
  readonly distanceKm: number;
  potentialDemand: number;
  boardedDemand: number;
  spilledDemand: number;
  doNotFlyDemand: number;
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

function makeChordId(regionAId: string, regionBId: string): string {
  return `${regionAId}|${regionBId}`;
}

function getOrCreateSet(map: Map<string, Set<string>>, key: string): Set<string> {
  const existing = map.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const created = new Set<string>();
  map.set(key, created);
  return created;
}

function toSortedArray(set: ReadonlySet<string> | undefined): readonly string[] {
  if (set === undefined || set.size === 0) {
    return [];
  }
  return Array.from(set).sort(compareUtf16);
}

function getOrCreateList<T>(map: Map<string, T[]>, key: string): T[] {
  const existing = map.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const created: T[] = [];
  map.set(key, created);
  return created;
}

function compareRegionsById(a: RegionNode, b: RegionNode): number {
  return compareUtf16(a.id, b.id);
}

function compareAirportsById(a: AirportNode, b: AirportNode): number {
  return compareUtf16(a.id, b.id);
}

function compareEdgesById(a: FlightEdge, b: FlightEdge): number {
  if (a.id < b.id) {
    return -1;
  }
  if (a.id > b.id) {
    return 1;
  }
  return 0;
}

function compareRegionAirlines(a: RegionAirlineSnapshot, b: RegionAirlineSnapshot): number {
  if (a.originPassengersBoarded !== b.originPassengersBoarded) {
    return b.originPassengersBoarded - a.originPassengersBoarded;
  }
  return compareUtf16(a.airlineId, b.airlineId);
}

function compareOdChords(a: OdChordVM, b: OdChordVM): number {
  if (a.potentialDemand !== b.potentialDemand) {
    return b.potentialDemand - a.potentialDemand;
  }
  return compareUtf16(a.id, b.id);
}

function isSortedById(items: readonly { readonly id: string }[]): boolean {
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1];
    const curr = items[i];
    if (prev !== undefined && curr !== undefined && prev.id > curr.id) {
      return false;
    }
  }
  return true;
}

function toCabinSlice(entry: FlightCabinSnapshot): CabinSliceVM {
  const loadFactor = entry.seatsOffered > 0 ? entry.passengersBoarded / entry.seatsOffered : 0;
  return {
    cabin: entry.cabin,
    seatsOffered: entry.seatsOffered,
    passengersBoarded: entry.passengersBoarded,
    localPassengers: entry.localPassengers,
    connectingPassengers: entry.connectingPassengers,
    roundTripPassengers: entry.roundTripPassengers,
    oneWayPassengers: entry.oneWayPassengers,
    passengersBySegment: entry.passengersBySegment,
    loadFactor,
    revenue: entry.revenue,
    spilledDemand: entry.spilledDemand,
    colorHex: getRouteLoadColorHex(loadFactor, entry.spilledDemand),
  };
}

interface AirportAccumulator {
  boardedTotal: number;
  spilledTotal: number;
  routeCount: number;
  readonly airlineIds: Set<string>;
}

function getOrCreateAirportAcc(
  map: Map<string, AirportAccumulator>,
  airportId: string,
): AirportAccumulator {
  const existing = map.get(airportId);
  if (existing !== undefined) {
    return existing;
  }
  const created: AirportAccumulator = {
    boardedTotal: 0,
    spilledTotal: 0,
    routeCount: 0,
    airlineIds: new Set<string>(),
  };
  map.set(airportId, created);
  return created;
}

interface EdgeAccumulator {
  economy: FlightCabinSnapshot | undefined;
  premiumEconomy: FlightCabinSnapshot | undefined;
  business: FlightCabinSnapshot | undefined;
  first: FlightCabinSnapshot | undefined;
  originAirportId: string;
  destinationAirportId: string;
  airlineId: string;
}

function scanFlightCabins(
  world: WorldSnapshot,
  flightCabins: readonly FlightCabinSnapshot[],
  flightEdges: readonly FlightEdge[],
  airportAccById: Map<string, AirportAccumulator>,
): {
  readonly airlineIds: readonly string[];
  readonly airlinesById: Readonly<Record<string, AirlineDisplayMeta>>;
  readonly edgeAccById: ReadonlyMap<string, EdgeAccumulator>;
  readonly playerBoardedTotal: number;
  readonly playerRevenueTotal: number;
  readonly playerSpilledTotal: number;
} {
  const idSet = new Set<string>();
  idSet.add(world.playerAirlineId);
  for (const airlineId of Object.keys(world.airlinesMeta)) {
    idSet.add(airlineId);
  }
  for (const edge of flightEdges) {
    idSet.add(edge.airlineId);
  }

  const edgeAccById = new Map<string, EdgeAccumulator>();
  const edgeIds: string[] = [];
  let edgeIdsSorted = true;
  let lastEdgeId = '';

  for (const entry of flightCabins) {
    if (!idSet.has(entry.airlineId)) {
      idSet.add(entry.airlineId);
    }
    let edgeAcc = edgeAccById.get(entry.flightEdgeId);
    if (edgeAcc === undefined) {
      edgeAcc = {
        economy: undefined,
        premiumEconomy: undefined,
        business: undefined,
        first: undefined,
        originAirportId: entry.originAirportId,
        destinationAirportId: entry.destinationAirportId,
        airlineId: entry.airlineId,
      };
      edgeAccById.set(entry.flightEdgeId, edgeAcc);
      if (edgeIds.length > 0 && lastEdgeId > entry.flightEdgeId) {
        edgeIdsSorted = false;
      }
      lastEdgeId = entry.flightEdgeId;
      edgeIds.push(entry.flightEdgeId);
    }
    switch (entry.cabin) {
      case 'economy':
        edgeAcc.economy = entry;
        break;
      case 'premium_economy':
        edgeAcc.premiumEconomy = entry;
        break;
      case 'business':
        edgeAcc.business = entry;
        break;
      case 'first':
        edgeAcc.first = entry;
        break;
    }
  }

  if (!edgeIdsSorted) {
    edgeIds.sort();
  }

  let playerBoardedTotal = 0;
  let playerRevenueTotal = 0;
  let playerSpilledTotal = 0;
  const playerAirlineId = world.playerAirlineId;

  const commitSlotTotals = (
    originAcc: AirportAccumulator,
    destAcc: AirportAccumulator,
    isPlayer: boolean,
    slot: FlightCabinSnapshot | undefined,
  ): void => {
    if (slot === undefined) {
      return;
    }
    originAcc.boardedTotal += slot.passengersBoarded;
    originAcc.spilledTotal += slot.spilledDemand;
    destAcc.boardedTotal += slot.passengersBoarded;
    destAcc.spilledTotal += slot.spilledDemand;
    if (isPlayer) {
      playerBoardedTotal += slot.passengersBoarded;
      playerRevenueTotal += slot.revenue;
      playerSpilledTotal += slot.spilledDemand;
    }
  };

  for (const edgeId of edgeIds) {
    const edgeAcc = edgeAccById.get(edgeId);
    if (edgeAcc === undefined) {
      continue;
    }
    const originAcc = getOrCreateAirportAcc(airportAccById, edgeAcc.originAirportId);
    const destAcc = getOrCreateAirportAcc(airportAccById, edgeAcc.destinationAirportId);
    const isPlayer = edgeAcc.airlineId === playerAirlineId;
    commitSlotTotals(originAcc, destAcc, isPlayer, edgeAcc.economy);
    commitSlotTotals(originAcc, destAcc, isPlayer, edgeAcc.premiumEconomy);
    commitSlotTotals(originAcc, destAcc, isPlayer, edgeAcc.business);
    commitSlotTotals(originAcc, destAcc, isPlayer, edgeAcc.first);
  }

  const airlineIds = Array.from(idSet).sort();
  const airlinesById: Record<string, AirlineDisplayMeta> = {};
  for (const airlineId of airlineIds) {
    const meta = world.airlinesMeta[airlineId];
    if (meta !== undefined) {
      airlinesById[airlineId] = meta;
    } else {
      airlinesById[airlineId] = {
        id: airlineId,
        name: airlineId,
        iataCode: airlineId.slice(0, 2).toUpperCase(),
        colorHex: DEFAULT_AIRLINE_COLOR_HEX,
      };
    }
  }

  return {
    airlineIds,
    airlinesById,
    edgeAccById,
    playerBoardedTotal,
    playerRevenueTotal,
    playerSpilledTotal,
  };
}

interface ValidEdgeEntry {
  readonly edge: FlightEdge;
  readonly originIdx: number;
  readonly destIdx: number;
  readonly startUnit: Vec3;
  readonly endUnit: Vec3;
  readonly omega: number;
  laneRank: number;
}

function assignRouteLaneRanks(entries: readonly ValidEdgeEntry[], airportCount: number): void {
  const byPair = new Map<number, ValidEdgeEntry | ValidEdgeEntry[]>();
  const multiGroups: ValidEdgeEntry[][] = [];

  for (const item of entries) {
    const forward = item.originIdx <= item.destIdx;
    const key = forward
      ? item.originIdx * airportCount + item.destIdx
      : item.destIdx * airportCount + item.originIdx;
    const existing = byPair.get(key);
    if (existing === undefined) {
      byPair.set(key, item);
    } else if (Array.isArray(existing)) {
      existing.push(item);
    } else {
      const group: ValidEdgeEntry[] = [existing, item];
      byPair.set(key, group);
      multiGroups.push(group);
    }
  }

  for (const siblings of multiGroups) {
    const count = siblings.length;
    for (let idx = 0; idx < count; idx += 1) {
      const sibling = siblings[idx];
      if (sibling === undefined) {
        continue;
      }
      const baseRank = idx - (count - 1) / 2;
      const dirSign = sibling.originIdx <= sibling.destIdx ? 1 : -1;
      sibling.laneRank = baseRank === 0 ? 0 : baseRank * dirSign;
    }
  }
}

function buildOdChordsData(
  odMarkets: DemandSnapshot['odMarkets'],
  sortedRegions: readonly RegionNode[],
  regionById: ReadonlyMap<string, RegionNode>,
  regionUnitById: ReadonlyMap<string, Vec3>,
): {
  readonly odChords: readonly OdChordVM[];
  readonly allOdChords: readonly OdChordVM[];
  readonly odChordsByRegion: Readonly<Record<string, readonly OdChordVM[]>>;
} {
  const accumulators = new Map<string, Map<string, OdAccumulator>>();
  const allAccumulators: OdAccumulator[] = [];

  for (const market of odMarkets) {
    const originRegion = regionById.get(market.originRegionId);
    const destRegion = regionById.get(market.destinationRegionId);
    const originUnit = regionUnitById.get(market.originRegionId);
    const destUnit = regionUnitById.get(market.destinationRegionId);
    if (
      originRegion === undefined ||
      destRegion === undefined ||
      originUnit === undefined ||
      destUnit === undefined
    ) {
      continue;
    }

    const forwardOrder = compareUtf16(market.originRegionId, market.destinationRegionId) <= 0;
    const regionAId = forwardOrder ? market.originRegionId : market.destinationRegionId;
    const regionBId = forwardOrder ? market.destinationRegionId : market.originRegionId;
    const inner = getOrCreateNestedMap(accumulators, regionAId);
    const existing = inner.get(regionBId);

    if (existing !== undefined) {
      existing.potentialDemand += market.potentialDemand;
      existing.boardedDemand += market.boardedDemand;
      existing.spilledDemand += market.spilledDemand;
      existing.doNotFlyDemand += market.doNotFlyDemand;
    } else {
      const startUnit = forwardOrder ? originUnit : destUnit;
      const endUnit = forwardOrder ? destUnit : originUnit;
      const regionA = forwardOrder ? originRegion : destRegion;
      const regionB = forwardOrder ? destRegion : originRegion;
      const created: OdAccumulator = {
        id: makeChordId(regionAId, regionBId),
        regionAId,
        regionBId,
        startUnit,
        endUnit,
        distanceKm: haversineKm(regionA, regionB),
        potentialDemand: market.potentialDemand,
        boardedDemand: market.boardedDemand,
        spilledDemand: market.spilledDemand,
        doNotFlyDemand: market.doNotFlyDemand,
      };
      inner.set(regionBId, created);
      allAccumulators.push(created);
    }
  }

  const allOdChords: OdChordVM[] = allAccumulators.map((acc) => ({
    id: acc.id,
    regionAId: acc.regionAId,
    regionBId: acc.regionBId,
    startUnit: acc.startUnit,
    endUnit: acc.endUnit,
    distanceKm: acc.distanceKm,
    potentialDemand: acc.potentialDemand,
    boardedDemand: acc.boardedDemand,
    spilledDemand: acc.spilledDemand,
    doNotFlyDemand: acc.doNotFlyDemand,
  }));
  allOdChords.sort(compareOdChords);

  const regionChordLists = new Map<string, OdChordVM[]>();
  for (const chord of allOdChords) {
    const listA = getOrCreateList(regionChordLists, chord.regionAId);
    if (listA.length < MAX_REGION_OD_CHORDS) {
      listA.push(chord);
    }
    if (chord.regionBId !== chord.regionAId) {
      const listB = getOrCreateList(regionChordLists, chord.regionBId);
      if (listB.length < MAX_REGION_OD_CHORDS) {
        listB.push(chord);
      }
    }
  }

  const odChordsByRegion: Record<string, readonly OdChordVM[]> = {};
  for (const region of sortedRegions) {
    odChordsByRegion[region.id] = regionChordLists.get(region.id) ?? [];
  }

  return {
    odChords: allOdChords.slice(0, MAX_GLOBAL_OD_CHORDS),
    allOdChords,
    odChordsByRegion,
  };
}

interface ActiveAirportRecord {
  readonly index: number;
  readonly airport: AirportNode;
  readonly unitPos: Vec3;
  readonly acc: AirportAccumulator;
}

export function buildGlobeViewModel(
  world: WorldSnapshot,
  snapshot: DemandSnapshot,
  turnNumber: number,
): GlobeViewModel {
  const warnings: string[] = [...(world.warnings ?? [])];

  const rawRegions = world.demandInput.regions;
  const sortedRegions = isSortedById(rawRegions)
    ? rawRegions
    : [...rawRegions].sort(compareRegionsById);
  const regionById = new Map<string, RegionNode>();
  const regionUnitById = new Map<string, Vec3>();
  for (const region of sortedRegions) {
    regionById.set(region.id, region);
    regionUnitById.set(region.id, latLonToUnitVec3(region));
  }

  const activeAirports = world.demandInput.airports.filter((airport) => airport.active);
  if (!isSortedById(activeAirports)) {
    activeAirports.sort(compareAirportsById);
  }
  const activeRecords: ActiveAirportRecord[] = [];
  const activeById = new Map<string, ActiveAirportRecord>();
  const mutableAirportAcc = new Map<string, AirportAccumulator>();
  for (const airport of activeAirports) {
    const acc: AirportAccumulator = {
      boardedTotal: 0,
      spilledTotal: 0,
      routeCount: 0,
      airlineIds: new Set<string>(),
    };
    const record: ActiveAirportRecord = {
      index: activeRecords.length,
      airport,
      unitPos: latLonToUnitVec3(airport),
      acc,
    };
    activeRecords.push(record);
    activeById.set(airport.id, record);
    mutableAirportAcc.set(airport.id, acc);
  }

  const regionIdsByAirport = new Map<string, Set<string>>();
  const airportIdsByRegion = new Map<string, Set<string>>();
  const sortedBridges = [...world.demandInput.groundBridges].sort((a, b) => {
    const regionCmp = compareUtf16(a.regionId, b.regionId);
    if (regionCmp !== 0) {
      return regionCmp;
    }
    return compareUtf16(a.airportId, b.airportId);
  });

  const bridges: GroundBridgeVM[] = [];
  const seenBridges = new Map<string, Set<string>>();
  for (const bridge of sortedBridges) {
    const regionUnit = regionUnitById.get(bridge.regionId);
    const airportRecord = activeById.get(bridge.airportId);
    if (regionUnit === undefined || airportRecord === undefined) {
      continue;
    }
    const seenForRegion = getOrCreateSet(seenBridges, bridge.regionId);
    if (seenForRegion.has(bridge.airportId)) {
      continue;
    }
    seenForRegion.add(bridge.airportId);
    getOrCreateSet(regionIdsByAirport, bridge.airportId).add(bridge.regionId);
    getOrCreateSet(airportIdsByRegion, bridge.regionId).add(bridge.airportId);
    bridges.push({
      id: `${bridge.regionId}|${bridge.airportId}`,
      regionId: bridge.regionId,
      airportId: bridge.airportId,
      regionUnit,
      airportUnit: airportRecord.unitPos,
      travelMinutes: bridge.travelMinutes,
      transitCost: bridge.transitCost,
    });
  }

  const {
    airlineIds,
    airlinesById,
    edgeAccById,
    playerBoardedTotal,
    playerRevenueTotal,
    playerSpilledTotal,
  } = scanFlightCabins(
    world,
    snapshot.flightCabins,
    world.demandInput.flightEdges,
    mutableAirportAcc,
  );

  const rawEdges = world.demandInput.flightEdges;
  const sortedEdges = isSortedById(rawEdges) ? rawEdges : [...rawEdges].sort(compareEdgesById);
  const validEntries: ValidEdgeEntry[] = [];

  for (const edge of sortedEdges) {
    const originRecord = activeById.get(edge.originAirportId);
    const destRecord = activeById.get(edge.destinationAirportId);
    if (originRecord === undefined || destRecord === undefined) {
      continue;
    }
    const startUnit = originRecord.unitPos;
    const endUnit = destRecord.unitPos;
    const rawDot = startUnit.x * endUnit.x + startUnit.y * endUnit.y + startUnit.z * endUnit.z;
    const dot = rawDot < -1 ? -1 : rawDot > 1 ? 1 : rawDot;
    const omega = Math.acos(dot);
    if (Math.sin(omega) < COINCIDENT_SIN_EPSILON && dot > 0) {
      warnings.push(`Route ${edge.id} has coincident endpoints and was omitted from the map.`);
      continue;
    }
    validEntries.push({
      edge,
      originIdx: originRecord.index,
      destIdx: destRecord.index,
      startUnit,
      endUnit,
      omega,
      laneRank: 0,
    });
    originRecord.acc.routeCount += 1;
    originRecord.acc.airlineIds.add(edge.airlineId);
    destRecord.acc.routeCount += 1;
    destRecord.acc.airlineIds.add(edge.airlineId);
  }

  assignRouteLaneRanks(validEntries, activeAirports.length);
  const routes: RouteArcVM[] = [];
  const routesById: Record<string, RouteArcVM> = {};
  const zeroBySegment: Readonly<Record<PassengerSegment, number>> = {
    budget: 0,
    leisure: 0,
    business: 0,
    first: 0,
  };

  for (const item of validEntries) {
    const { edge, startUnit, endUnit, omega, laneRank } = item;

    const edgeAcc = edgeAccById.get(edge.id);
    let cabinMask = 0;
    const cabins: Partial<Record<CabinClass, CabinSliceVM>> = {};
    let seatsOffered = 0;
    let passengersBoarded = 0;
    let localPassengers = 0;
    let connectingPassengers = 0;
    let roundTripPassengers = 0;
    let oneWayPassengers = 0;
    let passengersBySegment: Readonly<Record<PassengerSegment, number>> = zeroBySegment;
    let revenue = 0;
    let spilledDemand = 0;

    if (edgeAcc !== undefined) {
      let cabinCount = 0;
      let singleSlice: CabinSliceVM | undefined;
      let budget = 0;
      let leisure = 0;
      let business = 0;
      let first = 0;

      if (edgeAcc.economy !== undefined) {
        const slice = toCabinSlice(edgeAcc.economy);
        cabins.economy = slice;
        cabinMask |= CABIN_BIT_MASK.economy;
        cabinCount += 1;
        singleSlice = slice;
        seatsOffered += slice.seatsOffered;
        passengersBoarded += slice.passengersBoarded;
        localPassengers += slice.localPassengers;
        connectingPassengers += slice.connectingPassengers;
        roundTripPassengers += slice.roundTripPassengers;
        oneWayPassengers += slice.oneWayPassengers;
        budget += slice.passengersBySegment.budget;
        leisure += slice.passengersBySegment.leisure;
        business += slice.passengersBySegment.business;
        first += slice.passengersBySegment.first;
        revenue += slice.revenue;
        spilledDemand += slice.spilledDemand;
      }
      if (edgeAcc.premiumEconomy !== undefined) {
        const slice = toCabinSlice(edgeAcc.premiumEconomy);
        cabins.premium_economy = slice;
        cabinMask |= CABIN_BIT_MASK.premium_economy;
        cabinCount += 1;
        singleSlice = slice;
        seatsOffered += slice.seatsOffered;
        passengersBoarded += slice.passengersBoarded;
        localPassengers += slice.localPassengers;
        connectingPassengers += slice.connectingPassengers;
        roundTripPassengers += slice.roundTripPassengers;
        oneWayPassengers += slice.oneWayPassengers;
        budget += slice.passengersBySegment.budget;
        leisure += slice.passengersBySegment.leisure;
        business += slice.passengersBySegment.business;
        first += slice.passengersBySegment.first;
        revenue += slice.revenue;
        spilledDemand += slice.spilledDemand;
      }
      if (edgeAcc.business !== undefined) {
        const slice = toCabinSlice(edgeAcc.business);
        cabins.business = slice;
        cabinMask |= CABIN_BIT_MASK.business;
        cabinCount += 1;
        singleSlice = slice;
        seatsOffered += slice.seatsOffered;
        passengersBoarded += slice.passengersBoarded;
        localPassengers += slice.localPassengers;
        connectingPassengers += slice.connectingPassengers;
        roundTripPassengers += slice.roundTripPassengers;
        oneWayPassengers += slice.oneWayPassengers;
        budget += slice.passengersBySegment.budget;
        leisure += slice.passengersBySegment.leisure;
        business += slice.passengersBySegment.business;
        first += slice.passengersBySegment.first;
        revenue += slice.revenue;
        spilledDemand += slice.spilledDemand;
      }
      if (edgeAcc.first !== undefined) {
        const slice = toCabinSlice(edgeAcc.first);
        cabins.first = slice;
        cabinMask |= CABIN_BIT_MASK.first;
        cabinCount += 1;
        singleSlice = slice;
        seatsOffered += slice.seatsOffered;
        passengersBoarded += slice.passengersBoarded;
        localPassengers += slice.localPassengers;
        connectingPassengers += slice.connectingPassengers;
        roundTripPassengers += slice.roundTripPassengers;
        oneWayPassengers += slice.oneWayPassengers;
        budget += slice.passengersBySegment.budget;
        leisure += slice.passengersBySegment.leisure;
        business += slice.passengersBySegment.business;
        first += slice.passengersBySegment.first;
        revenue += slice.revenue;
        spilledDemand += slice.spilledDemand;
      }

      if (cabinCount === 1 && singleSlice !== undefined) {
        passengersBySegment = singleSlice.passengersBySegment;
      } else {
        passengersBySegment = { budget, leisure, business, first };
      }
    }

    const loadFactor = seatsOffered > 0 ? passengersBoarded / seatsOffered : 0;
    const scaledArch = ROUTE_ARCH_SLOPE * omega;
    const archHeight = scaledArch < ROUTE_MAX_ARCH_HEIGHT ? scaledArch : ROUTE_MAX_ARCH_HEIGHT;
    const airlineMeta = airlinesById[edge.airlineId];
    const route: RouteArcVM = {
      id: edge.id,
      airlineId: edge.airlineId,
      airlineName: airlineMeta !== undefined ? airlineMeta.name : edge.airlineId,
      originAirportId: edge.originAirportId,
      destinationAirportId: edge.destinationAirportId,
      startUnit,
      endUnit,
      distanceKm: omega * EARTH_RADIUS_KM,
      angularSeparationRad: omega,
      archHeight,
      apexRadius: ROUTE_BASE_RADIUS + archHeight,
      laneRank,
      cabinMask,
      seatsOffered,
      passengersBoarded,
      localPassengers,
      connectingPassengers,
      roundTripPassengers,
      oneWayPassengers,
      passengersBySegment,
      loadFactor,
      revenue,
      spilledDemand,
      colorHex: getRouteLoadColorHex(loadFactor, spilledDemand),
      cabins,
    };

    routes.push(route);
    routesById[route.id] = route;
  }

  const airports: AirportNodeVM[] = [];
  const airportsById: Record<string, AirportNodeVM> = {};
  for (const record of activeRecords) {
    const { airport, unitPos, acc } = record;
    const meta = world.airportsMeta[airport.id];
    const regionIds = toSortedArray(regionIdsByAirport.get(airport.id));
    const node: AirportNodeVM = {
      id: airport.id,
      name: meta !== undefined ? meta.name : airport.id,
      city: meta !== undefined ? meta.city : airport.id,
      countryCode: meta !== undefined ? meta.countryCode : '',
      lat: airport.lat,
      lon: airport.lon,
      unitPos,
      regionIds,
      isPureAirsideHub: regionIds.length === 0,
      boardedTotal: acc.boardedTotal,
      spilledTotal: acc.spilledTotal,
      routeCount: acc.routeCount,
      airlineIds: toSortedArray(acc.airlineIds),
    };
    airports.push(node);
    airportsById[node.id] = node;
  }

  const regionAirlinesMap = new Map<string, RegionAirlineSnapshot[]>();
  for (const entry of snapshot.regionAirlines) {
    getOrCreateList(regionAirlinesMap, entry.regionId).push(entry);
  }
  const regionsById: Record<string, RegionCatchmentVM> = {};
  for (const region of sortedRegions) {
    const unitPos = regionUnitById.get(region.id);
    if (unitPos === undefined) {
      continue;
    }
    const meta = world.regionsMeta[region.id];
    const airlines = [...(regionAirlinesMap.get(region.id) ?? [])].sort(compareRegionAirlines);
    regionsById[region.id] = {
      id: region.id,
      name: meta !== undefined ? meta.name : region.id,
      countryCode: meta !== undefined ? meta.countryCode : '',
      lat: region.lat,
      lon: region.lon,
      unitPos,
      airportIds: Array.from(airportIdsByRegion.get(region.id) ?? []).sort(compareUtf16),
      airlines,
    };
  }

  const { odChords, allOdChords, odChordsByRegion } = buildOdChordsData(
    snapshot.odMarkets,
    sortedRegions,
    regionById,
    regionUnitById,
  );

  return {
    turnNumber,
    airports,
    airportsById,
    routes,
    routesById,
    odChords,
    allOdChords,
    odChordsByRegion,
    bridges,
    regionsById,
    airlineIds,
    airlinesById,
    playerAirlineId: world.playerAirlineId,
    playerBoardedTotal,
    playerRevenueTotal,
    playerSpilledTotal,
    diagnostics: snapshot.diagnostics,
    warnings,
  };
}

export function resolveRouteSlice(
  route: RouteArcVM,
  cabinFilter: CabinClass | 'ALL',
): RouteSliceMetrics | null {
  if (cabinFilter === 'ALL') {
    return {
      seatsOffered: route.seatsOffered,
      passengersBoarded: route.passengersBoarded,
      localPassengers: route.localPassengers,
      connectingPassengers: route.connectingPassengers,
      roundTripPassengers: route.roundTripPassengers,
      oneWayPassengers: route.oneWayPassengers,
      passengersBySegment: route.passengersBySegment,
      loadFactor: route.loadFactor,
      revenue: route.revenue,
      spilledDemand: route.spilledDemand,
      colorHex: route.colorHex,
    };
  }
  const slice = route.cabins[cabinFilter];
  if (slice === undefined) {
    return null;
  }
  return slice;
}

export function isRouteVisible(route: RouteArcVM, filters: GlobeFilters): boolean {
  if (filters.airlineId !== 'ALL' && route.airlineId !== filters.airlineId) {
    return false;
  }
  const slice = resolveRouteSlice(route, filters.cabinClass);
  if (slice === null) {
    return false;
  }
  if (filters.spillOnly && slice.spilledDemand <= 0) {
    return false;
  }
  return true;
}

export function filterVisibleRoutes(
  routes: readonly RouteArcVM[],
  filters: GlobeFilters,
): readonly RouteArcVM[] {
  return routes.filter((route) => isRouteVisible(route, filters));
}

export function getSelectedAirportOdChords(
  vm: GlobeViewModel,
  airportId: string,
  limit = MAX_REGION_OD_CHORDS,
): readonly OdChordVM[] {
  const airport = vm.airportsById[airportId];
  if (airport === undefined || airport.regionIds.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const merged: OdChordVM[] = [];
  for (const regionId of airport.regionIds) {
    const chords = vm.odChordsByRegion[regionId] ?? [];
    for (const chord of chords) {
      if (seen.has(chord.id)) {
        continue;
      }
      seen.add(chord.id);
      merged.push(chord);
    }
  }
  merged.sort(compareOdChords);
  return merged.slice(0, Math.max(0, limit));
}
