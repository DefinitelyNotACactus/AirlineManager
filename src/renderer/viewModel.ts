import {
  compareUtf16,
  FORBIDDEN_RECORD_KEYS,
  type AirlineDisplayMeta,
  type AirportNode,
  type CabinClass,
  type CargoSnapshot,
  type DemandSnapshot,
  type FlightCabinSnapshot,
  type FlightEdge,
  type FlightCargoSnapshot,
  type PassengerSegment,
  type RegionAirlineSnapshot,
  type RegionNode,
  type ResolvedWorld,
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
  type RouteCorridorVM,
  type RouteLegVM,
  type Vec3,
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

function getOrCreateList<K, T>(map: Map<K, T[]>, key: K): T[] {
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
  world: ResolvedWorld,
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

const CABIN_ORDER: readonly CabinClass[] = ['economy', 'premium_economy', 'business', 'first'];

const ZERO_BY_SEGMENT: Readonly<Record<PassengerSegment, number>> = {
  budget: 0,
  leisure: 0,
  business: 0,
  first: 0,
};

interface MutableCabinAcc {
  seatsOffered: number;
  passengersBoarded: number;
  localPassengers: number;
  connectingPassengers: number;
  roundTripPassengers: number;
  oneWayPassengers: number;
  budget: number;
  leisure: number;
  business: number;
  first: number;
  revenue: number;
  spilledDemand: number;
}

function getEdgeCabinSnapshot(
  edgeAcc: EdgeAccumulator,
  cabin: CabinClass,
): FlightCabinSnapshot | undefined {
  switch (cabin) {
    case 'economy':
      return edgeAcc.economy;
    case 'premium_economy':
      return edgeAcc.premiumEconomy;
    case 'business':
      return edgeAcc.business;
    case 'first':
      return edgeAcc.first;
  }
}

function addCabinSnapshot(acc: MutableCabinAcc, entry: FlightCabinSnapshot): void {
  acc.seatsOffered += entry.seatsOffered;
  acc.passengersBoarded += entry.passengersBoarded;
  acc.localPassengers += entry.localPassengers;
  acc.connectingPassengers += entry.connectingPassengers;
  acc.roundTripPassengers += entry.roundTripPassengers;
  acc.oneWayPassengers += entry.oneWayPassengers;
  acc.budget += entry.passengersBySegment.budget;
  acc.leisure += entry.passengersBySegment.leisure;
  acc.business += entry.passengersBySegment.business;
  acc.first += entry.passengersBySegment.first;
  acc.revenue += entry.revenue;
  acc.spilledDemand += entry.spilledDemand;
}

function finalizeCabinSlice(cabin: CabinClass, acc: MutableCabinAcc): CabinSliceVM {
  const loadFactor = acc.seatsOffered > 0 ? acc.passengersBoarded / acc.seatsOffered : 0;
  return {
    cabin,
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
    loadFactor,
    revenue: acc.revenue,
    spilledDemand: acc.spilledDemand,
    colorHex: getRouteLoadColorHex(loadFactor, acc.spilledDemand),
  };
}

function mergeTwoCabinSlices(fwd: CabinSliceVM, rev: CabinSliceVM): CabinSliceVM {
  const seatsOffered = fwd.seatsOffered + rev.seatsOffered;
  const passengersBoarded = fwd.passengersBoarded + rev.passengersBoarded;
  const spilledDemand = fwd.spilledDemand + rev.spilledDemand;
  const loadFactor = Math.max(fwd.loadFactor, rev.loadFactor);
  return {
    cabin: fwd.cabin,
    seatsOffered,
    passengersBoarded,
    localPassengers: fwd.localPassengers + rev.localPassengers,
    connectingPassengers: fwd.connectingPassengers + rev.connectingPassengers,
    roundTripPassengers: fwd.roundTripPassengers + rev.roundTripPassengers,
    oneWayPassengers: fwd.oneWayPassengers + rev.oneWayPassengers,
    passengersBySegment: {
      budget: fwd.passengersBySegment.budget + rev.passengersBySegment.budget,
      leisure: fwd.passengersBySegment.leisure + rev.passengersBySegment.leisure,
      business: fwd.passengersBySegment.business + rev.passengersBySegment.business,
      first: fwd.passengersBySegment.first + rev.passengersBySegment.first,
    },
    loadFactor,
    revenue: fwd.revenue + rev.revenue,
    spilledDemand,
    colorHex: getRouteLoadColorHex(loadFactor, spilledDemand),
  };
}

function buildSingleEdgeLeg(
  originAirportId: string,
  destinationAirportId: string,
  edge: FlightEdge,
  edgeAcc: EdgeAccumulator | undefined,
): RouteLegVM {
  let cabinMask = 0;
  const cabins: Partial<Record<CabinClass, CabinSliceVM>> = {};
  let seatsOffered = 0;
  let passengersBoarded = 0;
  let localPassengers = 0;
  let connectingPassengers = 0;
  let roundTripPassengers = 0;
  let oneWayPassengers = 0;
  let passengersBySegment: Readonly<Record<PassengerSegment, number>> = ZERO_BY_SEGMENT;
  let revenue = 0;
  let spilledDemand = 0;

  if (edgeAcc !== undefined) {
    if (
      edgeAcc.economy !== undefined &&
      edgeAcc.premiumEconomy === undefined &&
      edgeAcc.business === undefined &&
      edgeAcc.first === undefined
    ) {
      const slice = toCabinSlice(edgeAcc.economy);
      return {
        originAirportId,
        destinationAirportId,
        flightEdgeIds: [edge.id],
        cabinMask: CABIN_BIT_MASK.economy,
        seatsOffered: slice.seatsOffered,
        passengersBoarded: slice.passengersBoarded,
        localPassengers: slice.localPassengers,
        connectingPassengers: slice.connectingPassengers,
        roundTripPassengers: slice.roundTripPassengers,
        oneWayPassengers: slice.oneWayPassengers,
        passengersBySegment: slice.passengersBySegment,
        loadFactor: slice.loadFactor,
        revenue: slice.revenue,
        spilledDemand: slice.spilledDemand,
        colorHex: slice.colorHex,
        cabins: { economy: slice },
      };
    }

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
      return {
        originAirportId,
        destinationAirportId,
        flightEdgeIds: [edge.id],
        cabinMask,
        seatsOffered: singleSlice.seatsOffered,
        passengersBoarded: singleSlice.passengersBoarded,
        localPassengers: singleSlice.localPassengers,
        connectingPassengers: singleSlice.connectingPassengers,
        roundTripPassengers: singleSlice.roundTripPassengers,
        oneWayPassengers: singleSlice.oneWayPassengers,
        passengersBySegment: singleSlice.passengersBySegment,
        loadFactor: singleSlice.loadFactor,
        revenue: singleSlice.revenue,
        spilledDemand: singleSlice.spilledDemand,
        colorHex: singleSlice.colorHex,
        cabins,
      };
    }
    if (cabinCount > 1) {
      passengersBySegment = { budget, leisure, business, first };
    }
  }

  const loadFactor = seatsOffered > 0 ? passengersBoarded / seatsOffered : 0;
  return {
    originAirportId,
    destinationAirportId,
    flightEdgeIds: [edge.id],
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
}

function buildMultiEdgeLeg(
  originAirportId: string,
  destinationAirportId: string,
  firstEdge: FlightEdge,
  extraEdges: readonly FlightEdge[],
  edgeAccById: ReadonlyMap<string, EdgeAccumulator>,
): RouteLegVM {
  const orderedEdges = [firstEdge, ...extraEdges];
  if (!isSortedById(orderedEdges)) {
    orderedEdges.sort(compareEdgesById);
  }
  const flightEdgeIds = orderedEdges.map((edge) => edge.id);
  const cabinAccByClass = new Map<CabinClass, MutableCabinAcc>();

  for (const edge of orderedEdges) {
    const edgeAcc = edgeAccById.get(edge.id);
    if (edgeAcc === undefined) {
      continue;
    }
    for (const cabin of CABIN_ORDER) {
      const slot = getEdgeCabinSnapshot(edgeAcc, cabin);
      if (slot === undefined) {
        continue;
      }
      let acc = cabinAccByClass.get(cabin);
      if (acc === undefined) {
        acc = {
          seatsOffered: 0,
          passengersBoarded: 0,
          localPassengers: 0,
          connectingPassengers: 0,
          roundTripPassengers: 0,
          oneWayPassengers: 0,
          budget: 0,
          leisure: 0,
          business: 0,
          first: 0,
          revenue: 0,
          spilledDemand: 0,
        };
        cabinAccByClass.set(cabin, acc);
      }
      addCabinSnapshot(acc, slot);
    }
  }

  let cabinMask = 0;
  const cabins: Partial<Record<CabinClass, CabinSliceVM>> = {};
  let seatsOffered = 0;
  let passengersBoarded = 0;
  let localPassengers = 0;
  let connectingPassengers = 0;
  let roundTripPassengers = 0;
  let oneWayPassengers = 0;
  let budget = 0;
  let leisure = 0;
  let business = 0;
  let first = 0;
  let revenue = 0;
  let spilledDemand = 0;

  for (const cabin of CABIN_ORDER) {
    const acc = cabinAccByClass.get(cabin);
    if (acc === undefined) {
      continue;
    }
    const slice = finalizeCabinSlice(cabin, acc);
    cabins[cabin] = slice;
    cabinMask |= CABIN_BIT_MASK[cabin];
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

  const loadFactor = seatsOffered > 0 ? passengersBoarded / seatsOffered : 0;
  return {
    originAirportId,
    destinationAirportId,
    flightEdgeIds,
    cabinMask,
    seatsOffered,
    passengersBoarded,
    localPassengers,
    connectingPassengers,
    roundTripPassengers,
    oneWayPassengers,
    passengersBySegment: { budget, leisure, business, first },
    loadFactor,
    revenue,
    spilledDemand,
    colorHex: getRouteLoadColorHex(loadFactor, spilledDemand),
    cabins,
  };
}

interface MutableCorridor {
  readonly id: string;
  readonly airlineId: string;
  readonly airlineName: string;
  readonly minAirportId: string;
  readonly maxAirportId: string;
  readonly startUnit: Vec3;
  readonly endUnit: Vec3;
  readonly distanceKm: number;
  readonly angularSeparationRad: number;
  readonly archHeight: number;
  readonly apexRadius: number;
  laneRank: number;
  readonly forwardLeg: RouteLegVM | null;
  readonly reverseLeg: RouteLegVM | null;
  readonly cabinMask: number;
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
  readonly cabins: Readonly<Partial<Record<CabinClass, CabinSliceVM>>>;
  readonly cargoCarriedTons?: number;
  readonly cargoCapacityTons?: number;
  readonly cargoSpilledTons?: number;
  readonly cargoLoadFactor?: number;
}

interface CargoLegAcc {
  carriedTons: number;
  capacityTons: number;
  spilledTons: number;
}

interface CargoMetrics {
  readonly cargoCarriedTons: number;
  readonly cargoCapacityTons: number;
  readonly cargoSpilledTons: number;
  readonly cargoLoadFactor: number;
}

interface CargoCorridorAcc {
  readonly id: string;
  readonly airlineId: string;
  readonly minRecord: ActiveAirportRecord;
  readonly maxRecord: ActiveAirportRecord;
  readonly omega: number;
  forward: CargoLegAcc | null;
  reverse: CargoLegAcc | null;
}

function compareFlightCargosById(a: FlightCargoSnapshot, b: FlightCargoSnapshot): number {
  return compareUtf16(a.cargoEdgeId, b.cargoEdgeId);
}

function finalizeCargoMetrics(acc: CargoLegAcc): CargoMetrics {
  return {
    cargoCarriedTons: acc.carriedTons,
    cargoCapacityTons: acc.capacityTons,
    cargoSpilledTons: acc.spilledTons,
    cargoLoadFactor: acc.capacityTons > 0 ? acc.carriedTons / acc.capacityTons : 0,
  };
}

function attachCargoToLeg(leg: RouteLegVM, cargo: CargoMetrics): RouteLegVM {
  return {
    ...leg,
    cargoCarriedTons: cargo.cargoCarriedTons,
    cargoCapacityTons: cargo.cargoCapacityTons,
    cargoSpilledTons: cargo.cargoSpilledTons,
    cargoLoadFactor: cargo.cargoLoadFactor,
  };
}

function buildCargoOnlyLeg(
  originAirportId: string,
  destinationAirportId: string,
  cargo: CargoMetrics,
): RouteLegVM {
  return {
    originAirportId,
    destinationAirportId,
    flightEdgeIds: [],
    cabinMask: 0,
    seatsOffered: 0,
    passengersBoarded: 0,
    localPassengers: 0,
    connectingPassengers: 0,
    roundTripPassengers: 0,
    oneWayPassengers: 0,
    passengersBySegment: ZERO_BY_SEGMENT,
    loadFactor: 0,
    revenue: 0,
    spilledDemand: 0,
    colorHex: getRouteLoadColorHex(cargo.cargoLoadFactor, cargo.cargoSpilledTons),
    cabins: {},
    cargoCarriedTons: cargo.cargoCarriedTons,
    cargoCapacityTons: cargo.cargoCapacityTons,
    cargoSpilledTons: cargo.cargoSpilledTons,
    cargoLoadFactor: cargo.cargoLoadFactor,
  };
}

function aggregateCargoMetrics(
  fwdCargo: CargoMetrics | null,
  revCargo: CargoMetrics | null,
): CargoMetrics | null {
  if (fwdCargo !== null && revCargo !== null) {
    return {
      cargoCarriedTons: fwdCargo.cargoCarriedTons + revCargo.cargoCarriedTons,
      cargoCapacityTons: fwdCargo.cargoCapacityTons + revCargo.cargoCapacityTons,
      cargoSpilledTons: fwdCargo.cargoSpilledTons + revCargo.cargoSpilledTons,
      cargoLoadFactor: Math.max(fwdCargo.cargoLoadFactor, revCargo.cargoLoadFactor),
    };
  }
  return fwdCargo ?? revCargo;
}

function buildCargoOnlyCorridor(
  acc: CargoCorridorAcc,
  airlineName: string,
  fwdCargo: CargoMetrics | null,
  revCargo: CargoMetrics | null,
  corridorCargo: CargoMetrics,
): MutableCorridor {
  const scaledArch = ROUTE_ARCH_SLOPE * acc.omega;
  const archHeight = scaledArch < ROUTE_MAX_ARCH_HEIGHT ? scaledArch : ROUTE_MAX_ARCH_HEIGHT;
  const minAirportId = acc.minRecord.airport.id;
  const maxAirportId = acc.maxRecord.airport.id;
  return {
    id: acc.id,
    airlineId: acc.airlineId,
    airlineName,
    minAirportId,
    maxAirportId,
    startUnit: acc.minRecord.unitPos,
    endUnit: acc.maxRecord.unitPos,
    distanceKm: acc.omega * EARTH_RADIUS_KM,
    angularSeparationRad: acc.omega,
    archHeight,
    apexRadius: ROUTE_BASE_RADIUS + archHeight,
    laneRank: 0,
    forwardLeg: fwdCargo !== null ? buildCargoOnlyLeg(minAirportId, maxAirportId, fwdCargo) : null,
    reverseLeg: revCargo !== null ? buildCargoOnlyLeg(maxAirportId, minAirportId, revCargo) : null,
    cabinMask: 0,
    seatsOffered: 0,
    passengersBoarded: 0,
    localPassengers: 0,
    connectingPassengers: 0,
    roundTripPassengers: 0,
    oneWayPassengers: 0,
    passengersBySegment: ZERO_BY_SEGMENT,
    loadFactor: 0,
    revenue: 0,
    spilledDemand: 0,
    colorHex: getRouteLoadColorHex(corridorCargo.cargoLoadFactor, corridorCargo.cargoSpilledTons),
    cabins: {},
    cargoCarriedTons: corridorCargo.cargoCarriedTons,
    cargoCapacityTons: corridorCargo.cargoCapacityTons,
    cargoSpilledTons: corridorCargo.cargoSpilledTons,
    cargoLoadFactor: corridorCargo.cargoLoadFactor,
  };
}

function mergeCargoIntoCorridor(
  existing: MutableCorridor,
  fwdCargo: CargoMetrics | null,
  revCargo: CargoMetrics | null,
  corridorCargo: CargoMetrics,
): MutableCorridor {
  const forwardLeg =
    fwdCargo === null
      ? existing.forwardLeg
      : existing.forwardLeg === null
        ? buildCargoOnlyLeg(existing.minAirportId, existing.maxAirportId, fwdCargo)
        : attachCargoToLeg(existing.forwardLeg, fwdCargo);
  const reverseLeg =
    revCargo === null
      ? existing.reverseLeg
      : existing.reverseLeg === null
        ? buildCargoOnlyLeg(existing.maxAirportId, existing.minAirportId, revCargo)
        : attachCargoToLeg(existing.reverseLeg, revCargo);
  return {
    ...existing,
    forwardLeg,
    reverseLeg,
    cargoCarriedTons: corridorCargo.cargoCarriedTons,
    cargoCapacityTons: corridorCargo.cargoCapacityTons,
    cargoSpilledTons: corridorCargo.cargoSpilledTons,
    cargoLoadFactor: corridorCargo.cargoLoadFactor,
  };
}

function readOwnAirlineMeta(
  airlinesMeta: Readonly<Record<string, AirlineDisplayMeta>>,
  airlineId: string,
): AirlineDisplayMeta | undefined {
  if (FORBIDDEN_RECORD_KEYS.includes(airlineId)) {
    return undefined;
  }
  if (!Object.prototype.hasOwnProperty.call(airlinesMeta, airlineId)) {
    return undefined;
  }
  return airlinesMeta[airlineId];
}

function applyCargoSnapshot(
  world: ResolvedWorld,
  flightCargos: readonly FlightCargoSnapshot[],
  activeById: ReadonlyMap<string, ActiveAirportRecord>,
  airportCount: number,
  routes: MutableCorridor[],
  routesById: Record<string, MutableCorridor>,
  baseAirlineIds: readonly string[],
  baseAirlinesById: Readonly<Record<string, AirlineDisplayMeta>>,
  warnings: string[],
): {
  readonly airlineIds: readonly string[];
  readonly airlinesById: Readonly<Record<string, AirlineDisplayMeta>>;
} {
  const orderedCargos = [...flightCargos].sort(compareFlightCargosById);
  const cargoCorridors = new Map<string, CargoCorridorAcc>();
  const airlineIdSet = new Set<string>(baseAirlineIds);
  let airlinesById: Record<string, AirlineDisplayMeta> | null = null;

  for (const cargo of orderedCargos) {
    if (FORBIDDEN_RECORD_KEYS.includes(cargo.airlineId)) {
      continue;
    }
    const originRecord = activeById.get(cargo.originAirportId);
    const destRecord = activeById.get(cargo.destinationAirportId);
    if (originRecord === undefined || destRecord === undefined) {
      continue;
    }
    const isForward = originRecord.index < destRecord.index;
    const minRecord = isForward ? originRecord : destRecord;
    const maxRecord = isForward ? destRecord : originRecord;
    const startUnit = minRecord.unitPos;
    const endUnit = maxRecord.unitPos;
    const rawDot = startUnit.x * endUnit.x + startUnit.y * endUnit.y + startUnit.z * endUnit.z;
    const dot = rawDot < -1 ? -1 : rawDot > 1 ? 1 : rawDot;
    const omega = Math.acos(dot);
    if (Math.sin(omega) < COINCIDENT_SIN_EPSILON && dot > 0) {
      warnings.push(
        `Route ${cargo.cargoEdgeId} has coincident endpoints and was omitted from the map.`,
      );
      continue;
    }

    if (!airlineIdSet.has(cargo.airlineId)) {
      airlineIdSet.add(cargo.airlineId);
      if (airlinesById === null) {
        airlinesById = { ...baseAirlinesById };
      }
      const meta = readOwnAirlineMeta(world.airlinesMeta, cargo.airlineId);
      airlinesById[cargo.airlineId] =
        meta !== undefined
          ? meta
          : {
              id: cargo.airlineId,
              name: cargo.airlineId,
              iataCode: cargo.airlineId.slice(0, 2).toUpperCase(),
              colorHex: DEFAULT_AIRLINE_COLOR_HEX,
            };
    }

    const corridorId = `${cargo.airlineId}|${minRecord.airport.id}|${maxRecord.airport.id}`;
    let acc = cargoCorridors.get(corridorId);
    if (acc === undefined) {
      acc = {
        id: corridorId,
        airlineId: cargo.airlineId,
        minRecord,
        maxRecord,
        omega,
        forward: null,
        reverse: null,
      };
      cargoCorridors.set(corridorId, acc);
    }
    const legAcc = isForward ? acc.forward : acc.reverse;
    if (legAcc === null) {
      const created: CargoLegAcc = {
        carriedTons: cargo.carriedTons,
        capacityTons: cargo.capacityTons,
        spilledTons: cargo.spilledTons,
      };
      if (isForward) {
        acc.forward = created;
      } else {
        acc.reverse = created;
      }
    } else {
      legAcc.carriedTons += cargo.carriedTons;
      legAcc.capacityTons += cargo.capacityTons;
      legAcc.spilledTons += cargo.spilledTons;
    }
  }

  if (cargoCorridors.size === 0) {
    return { airlineIds: baseAirlineIds, airlinesById: baseAirlinesById };
  }

  const routeIndexById = new Map<string, number>();
  const pairMembers = new Map<number, number[]>();
  for (let i = 0; i < routes.length; i += 1) {
    const route = routes[i];
    if (route === undefined) {
      continue;
    }
    routeIndexById.set(route.id, i);
    const minRecord = activeById.get(route.minAirportId);
    const maxRecord = activeById.get(route.maxAirportId);
    if (minRecord !== undefined && maxRecord !== undefined) {
      const pairKey = minRecord.index * airportCount + maxRecord.index;
      getOrCreateList(pairMembers, pairKey).push(i);
    }
  }

  const sortedCargoCorridors = Array.from(cargoCorridors.values()).sort((a, b) =>
    compareUtf16(a.id, b.id),
  );
  const dirtyPairs = new Set<number>();

  const resolvedAirlinesById = airlinesById ?? baseAirlinesById;

  for (const acc of sortedCargoCorridors) {
    const fwdCargo = acc.forward !== null ? finalizeCargoMetrics(acc.forward) : null;
    const revCargo = acc.reverse !== null ? finalizeCargoMetrics(acc.reverse) : null;
    const corridorCargo = aggregateCargoMetrics(fwdCargo, revCargo);
    if (corridorCargo === null) {
      continue;
    }
    const existingIdx = routeIndexById.get(acc.id);
    if (existingIdx !== undefined) {
      const existing = routes[existingIdx];
      if (existing === undefined) {
        continue;
      }
      const merged = mergeCargoIntoCorridor(existing, fwdCargo, revCargo, corridorCargo);
      routes[existingIdx] = merged;
      routesById[merged.id] = merged;
      continue;
    }

    const airlineMeta = readOwnAirlineMeta(resolvedAirlinesById, acc.airlineId);
    const airlineName = airlineMeta !== undefined ? airlineMeta.name : acc.airlineId;
    const created = buildCargoOnlyCorridor(acc, airlineName, fwdCargo, revCargo, corridorCargo);
    const newIndex = routes.length;
    routes.push(created);
    routesById[created.id] = created;
    routeIndexById.set(created.id, newIndex);
    acc.minRecord.acc.routeCount += 1;
    acc.minRecord.acc.airlineIds.add(acc.airlineId);
    acc.maxRecord.acc.routeCount += 1;
    acc.maxRecord.acc.airlineIds.add(acc.airlineId);
    const pairKey = acc.minRecord.index * airportCount + acc.maxRecord.index;
    getOrCreateList(pairMembers, pairKey).push(newIndex);
    dirtyPairs.add(pairKey);
  }

  for (const pairKey of dirtyPairs) {
    const indices = pairMembers.get(pairKey);
    if (indices === undefined || indices.length <= 1) {
      continue;
    }
    const ordered = [...indices].sort((idxA, idxB) => {
      const a = routes[idxA];
      const b = routes[idxB];
      if (a === undefined || b === undefined) {
        return 0;
      }
      return compareUtf16(a.airlineId, b.airlineId);
    });
    const count = ordered.length;
    for (let pos = 0; pos < count; pos += 1) {
      const routeIdx = ordered[pos];
      if (routeIdx === undefined) {
        continue;
      }
      const route = routes[routeIdx];
      if (route !== undefined) {
        route.laneRank = pos - (count - 1) / 2;
      }
    }
  }

  return {
    airlineIds:
      airlinesById !== null ? Array.from(airlineIdSet).sort(compareUtf16) : baseAirlineIds,
    airlinesById: resolvedAirlinesById,
  };
}

interface MultiEdgeCorridorAcc {
  readonly index: number;
  readonly id: string;
  readonly airlineId: string;
  readonly minAirportId: string;
  readonly maxAirportId: string;
  readonly startUnit: Vec3;
  readonly endUnit: Vec3;
  readonly omega: number;
  forwardEdge: FlightEdge | null;
  extraForwardEdges: FlightEdge[] | null;
  reverseEdge: FlightEdge | null;
  extraReverseEdges: FlightEdge[] | null;
}

function assignLaneRanksToGroups(multiGroups: readonly (readonly MutableCorridor[])[]): void {
  for (const siblings of multiGroups) {
    const ordered = [...siblings].sort((a, b) => compareUtf16(a.airlineId, b.airlineId));
    const count = ordered.length;
    for (let idx = 0; idx < count; idx += 1) {
      const sibling = ordered[idx];
      if (sibling === undefined) {
        continue;
      }
      sibling.laneRank = idx - (count - 1) / 2;
    }
  }
}

function buildSingleEdgeCorridor(
  id: string,
  airlineId: string,
  airlineName: string,
  minAirportId: string,
  maxAirportId: string,
  startUnit: Vec3,
  endUnit: Vec3,
  omega: number,
  isForward: boolean,
  edge: FlightEdge,
  edgeAcc: EdgeAccumulator | undefined,
): MutableCorridor {
  const scaledArch = ROUTE_ARCH_SLOPE * omega;
  const archHeight = scaledArch < ROUTE_MAX_ARCH_HEIGHT ? scaledArch : ROUTE_MAX_ARCH_HEIGHT;
  const originAirportId = isForward ? minAirportId : maxAirportId;
  const destinationAirportId = isForward ? maxAirportId : minAirportId;
  const leg = buildSingleEdgeLeg(originAirportId, destinationAirportId, edge, edgeAcc);
  return {
    id,
    airlineId,
    airlineName,
    minAirportId,
    maxAirportId,
    startUnit,
    endUnit,
    distanceKm: omega * EARTH_RADIUS_KM,
    angularSeparationRad: omega,
    archHeight,
    apexRadius: ROUTE_BASE_RADIUS + archHeight,
    laneRank: 0,
    forwardLeg: isForward ? leg : null,
    reverseLeg: isForward ? null : leg,
    cabinMask: leg.cabinMask,
    seatsOffered: leg.seatsOffered,
    passengersBoarded: leg.passengersBoarded,
    localPassengers: leg.localPassengers,
    connectingPassengers: leg.connectingPassengers,
    roundTripPassengers: leg.roundTripPassengers,
    oneWayPassengers: leg.oneWayPassengers,
    passengersBySegment: leg.passengersBySegment,
    loadFactor: leg.loadFactor,
    revenue: leg.revenue,
    spilledDemand: leg.spilledDemand,
    colorHex: leg.colorHex,
    cabins: leg.cabins,
  };
}

function appendEdgeToMultiAcc(
  acc: MultiEdgeCorridorAcc,
  edge: FlightEdge,
  isForward: boolean,
): void {
  if (isForward) {
    if (acc.forwardEdge === null) {
      acc.forwardEdge = edge;
    } else if (acc.extraForwardEdges === null) {
      acc.extraForwardEdges = [edge];
    } else {
      acc.extraForwardEdges.push(edge);
    }
  } else if (acc.reverseEdge === null) {
    acc.reverseEdge = edge;
  } else if (acc.extraReverseEdges === null) {
    acc.extraReverseEdges = [edge];
  } else {
    acc.extraReverseEdges.push(edge);
  }
}

function buildCorridorFromMultiAcc(
  acc: MultiEdgeCorridorAcc,
  airlineName: string,
  laneRank: number,
  edgeAccById: ReadonlyMap<string, EdgeAccumulator>,
): MutableCorridor {
  const scaledArch = ROUTE_ARCH_SLOPE * acc.omega;
  const archHeight = scaledArch < ROUTE_MAX_ARCH_HEIGHT ? scaledArch : ROUTE_MAX_ARCH_HEIGHT;
  const apexRadius = ROUTE_BASE_RADIUS + archHeight;
  const distanceKm = acc.omega * EARTH_RADIUS_KM;

  const forwardLeg =
    acc.forwardEdge === null
      ? null
      : acc.extraForwardEdges === null
        ? buildSingleEdgeLeg(
            acc.minAirportId,
            acc.maxAirportId,
            acc.forwardEdge,
            edgeAccById.get(acc.forwardEdge.id),
          )
        : buildMultiEdgeLeg(
            acc.minAirportId,
            acc.maxAirportId,
            acc.forwardEdge,
            acc.extraForwardEdges,
            edgeAccById,
          );
  const reverseLeg =
    acc.reverseEdge === null
      ? null
      : acc.extraReverseEdges === null
        ? buildSingleEdgeLeg(
            acc.maxAirportId,
            acc.minAirportId,
            acc.reverseEdge,
            edgeAccById.get(acc.reverseEdge.id),
          )
        : buildMultiEdgeLeg(
            acc.maxAirportId,
            acc.minAirportId,
            acc.reverseEdge,
            acc.extraReverseEdges,
            edgeAccById,
          );

  if (forwardLeg !== null && reverseLeg !== null) {
    const cabins: Partial<Record<CabinClass, CabinSliceVM>> = {};
    for (const cabin of CABIN_ORDER) {
      const fwd = forwardLeg.cabins[cabin];
      const rev = reverseLeg.cabins[cabin];
      if (fwd !== undefined && rev !== undefined) {
        cabins[cabin] = mergeTwoCabinSlices(fwd, rev);
      } else if (fwd !== undefined) {
        cabins[cabin] = fwd;
      } else if (rev !== undefined) {
        cabins[cabin] = rev;
      }
    }
    const spilledDemand = forwardLeg.spilledDemand + reverseLeg.spilledDemand;
    const loadFactor = Math.max(forwardLeg.loadFactor, reverseLeg.loadFactor);
    return {
      id: acc.id,
      airlineId: acc.airlineId,
      airlineName,
      minAirportId: acc.minAirportId,
      maxAirportId: acc.maxAirportId,
      startUnit: acc.startUnit,
      endUnit: acc.endUnit,
      distanceKm,
      angularSeparationRad: acc.omega,
      archHeight,
      apexRadius,
      laneRank,
      forwardLeg,
      reverseLeg,
      cabinMask: forwardLeg.cabinMask | reverseLeg.cabinMask,
      seatsOffered: forwardLeg.seatsOffered + reverseLeg.seatsOffered,
      passengersBoarded: forwardLeg.passengersBoarded + reverseLeg.passengersBoarded,
      localPassengers: forwardLeg.localPassengers + reverseLeg.localPassengers,
      connectingPassengers: forwardLeg.connectingPassengers + reverseLeg.connectingPassengers,
      roundTripPassengers: forwardLeg.roundTripPassengers + reverseLeg.roundTripPassengers,
      oneWayPassengers: forwardLeg.oneWayPassengers + reverseLeg.oneWayPassengers,
      passengersBySegment: {
        budget: forwardLeg.passengersBySegment.budget + reverseLeg.passengersBySegment.budget,
        leisure: forwardLeg.passengersBySegment.leisure + reverseLeg.passengersBySegment.leisure,
        business: forwardLeg.passengersBySegment.business + reverseLeg.passengersBySegment.business,
        first: forwardLeg.passengersBySegment.first + reverseLeg.passengersBySegment.first,
      },
      loadFactor,
      revenue: forwardLeg.revenue + reverseLeg.revenue,
      spilledDemand,
      colorHex: getRouteLoadColorHex(loadFactor, spilledDemand),
      cabins,
    };
  }

  const single = forwardLeg ?? reverseLeg;
  if (single === null) {
    throw new Error(`Corridor ${acc.id} has no flight edges.`);
  }
  return {
    id: acc.id,
    airlineId: acc.airlineId,
    airlineName,
    minAirportId: acc.minAirportId,
    maxAirportId: acc.maxAirportId,
    startUnit: acc.startUnit,
    endUnit: acc.endUnit,
    distanceKm,
    angularSeparationRad: acc.omega,
    archHeight,
    apexRadius,
    laneRank,
    forwardLeg,
    reverseLeg,
    cabinMask: single.cabinMask,
    seatsOffered: single.seatsOffered,
    passengersBoarded: single.passengersBoarded,
    localPassengers: single.localPassengers,
    connectingPassengers: single.connectingPassengers,
    roundTripPassengers: single.roundTripPassengers,
    oneWayPassengers: single.oneWayPassengers,
    passengersBySegment: single.passengersBySegment,
    loadFactor: single.loadFactor,
    revenue: single.revenue,
    spilledDemand: single.spilledDemand,
    colorHex: single.colorHex,
    cabins: single.cabins,
  };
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
  world: ResolvedWorld,
  snapshot: DemandSnapshot,
  turnNumber: number,
  cargoSnapshot?: CargoSnapshot,
): GlobeViewModel {
  const warnings: string[] = [...world.warnings];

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
    airlineIds: baseAirlineIds,
    airlinesById: baseAirlinesById,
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
  const airportCount = activeAirports.length;
  const byPair = new Map<number, MutableCorridor | MutableCorridor[]>();
  const multiGroups: MutableCorridor[][] = [];
  const routes: MutableCorridor[] = [];
  const routesById: Record<string, MutableCorridor> = {};
  const firstEdgeByIndex: FlightEdge[] = [];
  let multiEdgeById: Map<string, MultiEdgeCorridorAcc> | null = null;

  for (const edge of sortedEdges) {
    const originRecord = activeById.get(edge.originAirportId);
    const destRecord = activeById.get(edge.destinationAirportId);
    if (originRecord === undefined || destRecord === undefined) {
      continue;
    }
    const isForward = originRecord.index < destRecord.index;
    const minRecord = isForward ? originRecord : destRecord;
    const maxRecord = isForward ? destRecord : originRecord;
    const startUnit = minRecord.unitPos;
    const endUnit = maxRecord.unitPos;
    const rawDot = startUnit.x * endUnit.x + startUnit.y * endUnit.y + startUnit.z * endUnit.z;
    const dot = rawDot < -1 ? -1 : rawDot > 1 ? 1 : rawDot;
    const omega = Math.acos(dot);
    if (Math.sin(omega) < COINCIDENT_SIN_EPSILON && dot > 0) {
      warnings.push(`Route ${edge.id} has coincident endpoints and was omitted from the map.`);
      continue;
    }

    const pairKey = minRecord.index * airportCount + maxRecord.index;
    const existing = byPair.get(pairKey);
    let corridor: MutableCorridor | undefined;
    if (existing !== undefined) {
      if (Array.isArray(existing)) {
        for (const candidate of existing) {
          if (candidate.airlineId === edge.airlineId) {
            corridor = candidate;
            break;
          }
        }
      } else if (existing.airlineId === edge.airlineId) {
        corridor = existing;
      }
    }

    if (corridor === undefined) {
      const corridorId = `${edge.airlineId}|${minRecord.airport.id}|${maxRecord.airport.id}`;
      const airlineMeta = baseAirlinesById[edge.airlineId];
      const airlineName = airlineMeta !== undefined ? airlineMeta.name : edge.airlineId;
      corridor = buildSingleEdgeCorridor(
        corridorId,
        edge.airlineId,
        airlineName,
        minRecord.airport.id,
        maxRecord.airport.id,
        startUnit,
        endUnit,
        omega,
        isForward,
        edge,
        edgeAccById.get(edge.id),
      );
      routes.push(corridor);
      routesById[corridorId] = corridor;
      firstEdgeByIndex.push(edge);
      if (existing === undefined) {
        byPair.set(pairKey, corridor);
      } else if (Array.isArray(existing)) {
        existing.push(corridor);
      } else {
        const group: MutableCorridor[] = [existing, corridor];
        byPair.set(pairKey, group);
        multiGroups.push(group);
      }
      minRecord.acc.routeCount += 1;
      minRecord.acc.airlineIds.add(edge.airlineId);
      maxRecord.acc.routeCount += 1;
      maxRecord.acc.airlineIds.add(edge.airlineId);
      continue;
    }

    if (multiEdgeById === null) {
      multiEdgeById = new Map<string, MultiEdgeCorridorAcc>();
    }
    let multiAcc = multiEdgeById.get(corridor.id);
    if (multiAcc === undefined) {
      const index = routes.indexOf(corridor);
      const firstEdge = firstEdgeByIndex[index];
      if (firstEdge === undefined) {
        continue;
      }
      const firstIsForward = corridor.forwardLeg !== null;
      multiAcc = {
        index,
        id: corridor.id,
        airlineId: corridor.airlineId,
        minAirportId: corridor.minAirportId,
        maxAirportId: corridor.maxAirportId,
        startUnit: corridor.startUnit,
        endUnit: corridor.endUnit,
        omega: corridor.angularSeparationRad,
        forwardEdge: firstIsForward ? firstEdge : null,
        extraForwardEdges: null,
        reverseEdge: firstIsForward ? null : firstEdge,
        extraReverseEdges: null,
      };
      multiEdgeById.set(corridor.id, multiAcc);
    }
    appendEdgeToMultiAcc(multiAcc, edge, isForward);
  }

  if (multiGroups.length > 0) {
    assignLaneRanksToGroups(multiGroups);
  }
  if (multiEdgeById !== null) {
    for (const multiAcc of multiEdgeById.values()) {
      const prev = routes[multiAcc.index];
      const laneRank = prev !== undefined ? prev.laneRank : 0;
      const airlineMeta = baseAirlinesById[multiAcc.airlineId];
      const airlineName = airlineMeta !== undefined ? airlineMeta.name : multiAcc.airlineId;
      const rebuilt = buildCorridorFromMultiAcc(multiAcc, airlineName, laneRank, edgeAccById);
      routes[multiAcc.index] = rebuilt;
      routesById[rebuilt.id] = rebuilt;
    }
  }

  let airlineIds = baseAirlineIds;
  let airlinesById = baseAirlinesById;
  if (cargoSnapshot !== undefined && cargoSnapshot.flightCargos.length > 0) {
    const mergedAirlines = applyCargoSnapshot(
      world,
      cargoSnapshot.flightCargos,
      activeById,
      airportCount,
      routes,
      routesById,
      baseAirlineIds,
      baseAirlinesById,
      warnings,
    );
    airlineIds = mergedAirlines.airlineIds;
    airlinesById = mergedAirlines.airlinesById;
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

function resolveSliceFromContainer(
  item: RouteSliceMetrics & {
    readonly cabins: Readonly<Partial<Record<CabinClass, CabinSliceVM>>>;
  },
  cabinFilter: CabinClass | 'ALL',
): RouteSliceMetrics | null {
  if (cabinFilter === 'ALL') {
    return {
      seatsOffered: item.seatsOffered,
      passengersBoarded: item.passengersBoarded,
      localPassengers: item.localPassengers,
      connectingPassengers: item.connectingPassengers,
      roundTripPassengers: item.roundTripPassengers,
      oneWayPassengers: item.oneWayPassengers,
      passengersBySegment: item.passengersBySegment,
      loadFactor: item.loadFactor,
      revenue: item.revenue,
      spilledDemand: item.spilledDemand,
      colorHex: item.colorHex,
    };
  }
  const slice = item.cabins[cabinFilter];
  if (slice === undefined) {
    return null;
  }
  return slice;
}

export function resolveLegSlice(
  leg: RouteLegVM,
  cabinFilter: CabinClass | 'ALL',
): RouteSliceMetrics | null {
  return resolveSliceFromContainer(leg, cabinFilter);
}

export function resolveRouteSlice(
  route: RouteCorridorVM,
  cabinFilter: CabinClass | 'ALL',
): RouteSliceMetrics | null {
  return resolveSliceFromContainer(route, cabinFilter);
}

export function isRouteVisible(route: RouteCorridorVM, filters: GlobeFilters): boolean {
  if (filters.airlineId !== 'ALL' && route.airlineId !== filters.airlineId) {
    return false;
  }
  const slice = resolveRouteSlice(route, filters.cabinClass);
  if (slice === null) {
    return false;
  }
  if (filters.spillOnly) {
    const hasPassengerSpill = slice.spilledDemand > 0;
    const hasCargoSpill = filters.cabinClass === 'ALL' && (route.cargoSpilledTons ?? 0) > 0;
    if (!hasPassengerSpill && !hasCargoSpill) {
      return false;
    }
  }
  return true;
}

export function filterVisibleRoutes(
  routes: readonly RouteCorridorVM[],
  filters: GlobeFilters,
): readonly RouteCorridorVM[] {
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
