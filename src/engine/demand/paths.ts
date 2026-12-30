import { compareUtf16, TURN_DURATION_MINUTES } from '@/engine/demand/config';
import { computeDistanceKm } from '@/engine/demand/geo';
import type {
  AirportNode,
  EraConfig,
  FlightEdge,
  GroundBridge,
  NormalizedDemandInput,
  PhysicalPath,
  PhysicalPathLeg,
  RegionNode,
} from '@/engine/demand/types';

const MIN_EXPECTED_WAIT_MINUTES = 20;
const MAX_EXPECTED_WAIT_MINUTES = 360;
const WAIT_INTERVAL_FACTOR = 0.25;
const IDEAL_FIXED_MINUTES = 90;
const IDEAL_CRUISE_KM_PER_HOUR = 800;
const MINUTES_PER_HOUR = 60;
const MIN_CIRCUITY_DISTANCE_KM = 100;

interface ResolvedFlightEdge {
  readonly edge: FlightEdge;
  readonly destinationAirport: AirportNode;
  readonly flightDistanceKm: number;
}

interface ResolvedOriginBridge {
  readonly bridge: GroundBridge;
  readonly airport: AirportNode;
}

interface ResolvedDestBridge {
  readonly bridge: GroundBridge;
  readonly region: RegionNode;
}

interface OriginBounds {
  readonly maxDistanceCap: number;
  readonly maxElapsedCap: number;
  readonly hasUltraRemoteDest: boolean;
}

interface PathGraphIndex {
  readonly airlineToAlliance: ReadonlyMap<string, string>;
  readonly outgoingEdgesByAirport: ReadonlyMap<string, readonly ResolvedFlightEdge[]>;
  readonly originBridgesByRegion: ReadonlyMap<string, readonly ResolvedOriginBridge[]>;
  readonly destBridgesByAirport: ReadonlyMap<string, readonly ResolvedDestBridge[]>;
  readonly servedOriginRegions: readonly RegionNode[];
  readonly servedDestRegions: readonly RegionNode[];
}

interface EmitPathParams {
  readonly originRegion: RegionNode;
  readonly originBridge: GroundBridge;
  readonly edge1: ResolvedFlightEdge;
  readonly edge2?: ResolvedFlightEdge;
  readonly edge3?: ResolvedFlightEdge;
  readonly layover1: number;
  readonly layover2: number;
  readonly isAlliance12: boolean;
  readonly isAlliance23: boolean;
  readonly totalFlightDistanceKm: number;
  readonly airAndLayoverMinutes: number;
  readonly allianceTransfers: number;
  readonly stops: number;
  readonly destBridges: readonly ResolvedDestBridge[] | undefined;
  readonly distanceCache: Map<string, Map<string, number>>;
  readonly eraConfig: EraConfig;
}

function pushToMapArray<T>(map: Map<string, T[]>, key: string, value: T): void {
  const existing = map.get(key);
  if (existing !== undefined) {
    existing.push(value);
  } else {
    map.set(key, [value]);
  }
}

function computeIdealDirectMinutes(odDistanceKm: number): number {
  return IDEAL_FIXED_MINUTES + (odDistanceKm / IDEAL_CRUISE_KM_PER_HOUR) * MINUTES_PER_HOUR;
}

function computeExpectedWaitMinutes(frequencyPerTurn: number): number {
  const rawWait = (TURN_DURATION_MINUTES / frequencyPerTurn) * WAIT_INTERVAL_FACTOR;
  return Math.min(MAX_EXPECTED_WAIT_MINUTES, Math.max(MIN_EXPECTED_WAIT_MINUTES, rawWait));
}

function computeLayoverMinutes(airport: AirportNode, nextFrequencyPerTurn: number): number {
  return (
    airport.minConnectionMinutes +
    airport.transferFrictionMinutes +
    computeExpectedWaitMinutes(nextFrequencyPerTurn)
  );
}

function getTransferType(
  prevAirlineId: string,
  nextAirlineId: string,
  airlineToAlliance: ReadonlyMap<string, string>,
): 'online' | 'alliance' | 'blocked' {
  if (prevAirlineId === nextAirlineId) {
    return 'online';
  }
  const prevAlliance = airlineToAlliance.get(prevAirlineId);
  if (prevAlliance !== undefined && prevAlliance === airlineToAlliance.get(nextAirlineId)) {
    return 'alliance';
  }
  return 'blocked';
}

function getOdDistanceKm(
  origin: RegionNode,
  destination: RegionNode,
  cache: Map<string, Map<string, number>>,
): number {
  const isOriginFirst = compareUtf16(origin.id, destination.id) <= 0;
  const firstId = isOriginFirst ? origin.id : destination.id;
  const secondId = isOriginFirst ? destination.id : origin.id;

  let inner = cache.get(firstId);
  if (inner === undefined) {
    inner = new Map<string, number>();
    cache.set(firstId, inner);
  }
  const cached = inner.get(secondId);
  if (cached !== undefined) {
    return cached;
  }
  const distance = computeDistanceKm(origin, destination);
  inner.set(secondId, distance);
  return distance;
}

function buildPathGraphIndex(input: NormalizedDemandInput): PathGraphIndex {
  const regionById = new Map<string, RegionNode>();
  for (const region of input.regions) {
    regionById.set(region.id, region);
  }

  const activeAirportById = new Map<string, AirportNode>();
  for (const airport of input.airports) {
    if (airport.active) {
      activeAirportById.set(airport.id, airport);
    }
  }

  const airlineToAlliance = new Map<string, string>();
  for (const alliance of input.alliances) {
    for (const airlineId of alliance.airlineIds) {
      airlineToAlliance.set(airlineId, alliance.id);
    }
  }

  const outgoingEdgesByAirport = new Map<string, ResolvedFlightEdge[]>();
  const incomingAirportIds = new Set<string>();
  for (const edge of input.flightEdges) {
    const originAirport = activeAirportById.get(edge.originAirportId);
    const destinationAirport = activeAirportById.get(edge.destinationAirportId);
    if (originAirport === undefined || destinationAirport === undefined) {
      continue;
    }
    const flightDistanceKm = computeDistanceKm(originAirport, destinationAirport);
    pushToMapArray(outgoingEdgesByAirport, edge.originAirportId, {
      edge,
      destinationAirport,
      flightDistanceKm,
    });
    incomingAirportIds.add(edge.destinationAirportId);
  }
  for (const edges of outgoingEdgesByAirport.values()) {
    edges.sort((a, b) => compareUtf16(a.edge.id, b.edge.id));
  }

  const originBridgesByRegion = new Map<string, ResolvedOriginBridge[]>();
  const destBridgesByAirport = new Map<string, ResolvedDestBridge[]>();
  for (const bridge of input.groundBridges) {
    const region = regionById.get(bridge.regionId);
    const airport = activeAirportById.get(bridge.airportId);
    if (region === undefined || airport === undefined) {
      continue;
    }
    pushToMapArray(originBridgesByRegion, bridge.regionId, { bridge, airport });
    pushToMapArray(destBridgesByAirport, bridge.airportId, { bridge, region });
  }
  for (const bridges of originBridgesByRegion.values()) {
    bridges.sort((a, b) => compareUtf16(a.bridge.airportId, b.bridge.airportId));
  }
  for (const bridges of destBridgesByAirport.values()) {
    bridges.sort((a, b) => compareUtf16(a.bridge.regionId, b.bridge.regionId));
  }

  const servedOriginRegions: RegionNode[] = [];
  for (const [regionId, bridges] of originBridgesByRegion) {
    if (!bridges.some((entry) => outgoingEdgesByAirport.has(entry.bridge.airportId))) {
      continue;
    }
    const region = regionById.get(regionId);
    if (region !== undefined) {
      servedOriginRegions.push(region);
    }
  }
  servedOriginRegions.sort((a, b) => compareUtf16(a.id, b.id));

  const servedDestRegionMap = new Map<string, RegionNode>();
  for (const airportId of incomingAirportIds) {
    const destBridges = destBridgesByAirport.get(airportId);
    if (destBridges === undefined) {
      continue;
    }
    for (const entry of destBridges) {
      servedDestRegionMap.set(entry.region.id, entry.region);
    }
  }
  const servedDestRegions = Array.from(servedDestRegionMap.values());
  servedDestRegions.sort((a, b) => compareUtf16(a.id, b.id));

  return {
    airlineToAlliance,
    outgoingEdgesByAirport,
    originBridgesByRegion,
    destBridgesByAirport,
    servedOriginRegions,
    servedDestRegions,
  };
}

function computeOriginBounds(
  originRegion: RegionNode,
  servedDestRegions: readonly RegionNode[],
  distanceCache: Map<string, Map<string, number>>,
  eraConfig: EraConfig,
): OriginBounds {
  let maxDistanceCap = 0;
  let maxElapsedCap = 0;
  let hasUltraRemoteDest = false;

  for (const destRegion of servedDestRegions) {
    if (destRegion.id === originRegion.id) {
      continue;
    }
    const odDistanceKm = getOdDistanceKm(originRegion, destRegion, distanceCache);
    const distanceCap =
      Math.max(odDistanceKm, MIN_CIRCUITY_DISTANCE_KM) * eraConfig.maxCircuityRatio;
    const elapsedCap = computeIdealDirectMinutes(odDistanceKm) * eraConfig.maxElapsedTimeRatio;
    if (distanceCap > maxDistanceCap) {
      maxDistanceCap = distanceCap;
    }
    if (elapsedCap > maxElapsedCap) {
      maxElapsedCap = elapsedCap;
    }
    if (odDistanceKm >= eraConfig.ultraRemoteDistanceKm) {
      hasUltraRemoteDest = true;
    }
  }

  return { maxDistanceCap, maxElapsedCap, hasUltraRemoteDest };
}

function createLeg(
  resolved: ResolvedFlightEdge,
  layoverMinutesAfter: number,
  isAllianceTransferAfter: boolean,
): PhysicalPathLeg {
  const { edge, flightDistanceKm } = resolved;
  return {
    flightEdgeId: edge.id,
    airlineId: edge.airlineId,
    originAirportId: edge.originAirportId,
    destinationAirportId: edge.destinationAirportId,
    flightDistanceKm,
    flightMinutes: edge.flightMinutes,
    layoverMinutesAfter,
    frequencyPerTurn: edge.frequencyPerTurn,
    reliability: edge.reliability,
    groundQuality: edge.groundQuality,
    isAllianceTransferAfter,
  };
}

function buildLegs(params: EmitPathParams): readonly PhysicalPathLeg[] {
  if (params.edge2 === undefined) {
    return [createLeg(params.edge1, 0, false)];
  }
  if (params.edge3 === undefined) {
    return [
      createLeg(params.edge1, params.layover1, params.isAlliance12),
      createLeg(params.edge2, 0, false),
    ];
  }
  return [
    createLeg(params.edge1, params.layover1, params.isAlliance12),
    createLeg(params.edge2, params.layover2, params.isAlliance23),
    createLeg(params.edge3, 0, false),
  ];
}

function collectMatchingPaths(params: EmitPathParams): readonly PhysicalPath[] {
  const { destBridges, originRegion, originBridge, distanceCache, eraConfig } = params;
  if (destBridges === undefined) {
    return [];
  }

  const matched: PhysicalPath[] = [];
  const allowShortOd = params.stops < 2 || eraConfig.maxStops === 2;
  for (const destEntry of destBridges) {
    if (destEntry.region.id === originRegion.id) {
      continue;
    }
    const odDistanceKm = getOdDistanceKm(originRegion, destEntry.region, distanceCache);
    if (!allowShortOd && odDistanceKm < eraConfig.ultraRemoteDistanceKm) {
      continue;
    }
    const maxDistanceKm =
      Math.max(odDistanceKm, MIN_CIRCUITY_DISTANCE_KM) * eraConfig.maxCircuityRatio;
    if (params.totalFlightDistanceKm > maxDistanceKm) {
      continue;
    }
    const totalElapsedMinutes =
      originBridge.travelMinutes + params.airAndLayoverMinutes + destEntry.bridge.travelMinutes;
    const maxElapsedMinutes =
      computeIdealDirectMinutes(odDistanceKm) * eraConfig.maxElapsedTimeRatio;
    if (totalElapsedMinutes > maxElapsedMinutes) {
      continue;
    }

    matched.push({
      originRegionId: originRegion.id,
      destinationRegionId: destEntry.region.id,
      originAirportId: originBridge.airportId,
      destinationAirportId: destEntry.bridge.airportId,
      originBridgeMinutes: originBridge.travelMinutes,
      originBridgeCost: originBridge.transitCost,
      destinationBridgeMinutes: destEntry.bridge.travelMinutes,
      destinationBridgeCost: destEntry.bridge.transitCost,
      odDistanceKm,
      totalFlightDistanceKm: params.totalFlightDistanceKm,
      totalElapsedMinutes,
      stops: params.stops,
      allianceTransfers: params.allianceTransfers,
      legs: buildLegs(params),
    });
  }
  return matched;
}

function compareFlightEdgeSequence(
  a: readonly PhysicalPathLeg[],
  b: readonly PhysicalPathLeg[],
): number {
  const minLength = Math.min(a.length, b.length);
  for (let i = 0; i < minLength; i += 1) {
    const legA = a[i];
    const legB = b[i];
    if (legA !== undefined && legB !== undefined) {
      const legCmp = compareUtf16(legA.flightEdgeId, legB.flightEdgeId);
      if (legCmp !== 0) {
        return legCmp;
      }
    }
  }
  return a.length - b.length;
}

function comparePhysicalPaths(a: PhysicalPath, b: PhysicalPath): number {
  const originCmp = compareUtf16(a.originRegionId, b.originRegionId);
  if (originCmp !== 0) {
    return originCmp;
  }
  const destCmp = compareUtf16(a.destinationRegionId, b.destinationRegionId);
  if (destCmp !== 0) {
    return destCmp;
  }
  const originAirportCmp = compareUtf16(a.originAirportId, b.originAirportId);
  if (originAirportCmp !== 0) {
    return originAirportCmp;
  }
  const destAirportCmp = compareUtf16(a.destinationAirportId, b.destinationAirportId);
  if (destAirportCmp !== 0) {
    return destAirportCmp;
  }
  return compareFlightEdgeSequence(a.legs, b.legs);
}

export function discoverPhysicalPaths(input: NormalizedDemandInput): readonly PhysicalPath[] {
  const index = buildPathGraphIndex(input);
  const { eraConfig } = input;
  const distanceCache = new Map<string, Map<string, number>>();
  const results: PhysicalPath[] = [];

  for (const originRegion of index.servedOriginRegions) {
    const bounds = computeOriginBounds(
      originRegion,
      index.servedDestRegions,
      distanceCache,
      eraConfig,
    );
    if (bounds.maxDistanceCap === 0) {
      continue;
    }
    const originBridges = index.originBridgesByRegion.get(originRegion.id);
    if (originBridges === undefined) {
      continue;
    }
    const allowThreeLegs = eraConfig.maxStops === 2 || bounds.hasUltraRemoteDest;

    for (const originEntry of originBridges) {
      const originBridge = originEntry.bridge;
      const originAirportId = originBridge.airportId;
      const firstEdges = index.outgoingEdgesByAirport.get(originAirportId);
      if (firstEdges === undefined) {
        continue;
      }

      for (const edge1 of firstEdges) {
        const dist1 = edge1.flightDistanceKm;
        const air1 = edge1.edge.flightMinutes;
        if (
          dist1 > bounds.maxDistanceCap ||
          originBridge.travelMinutes + air1 > bounds.maxElapsedCap
        ) {
          continue;
        }
        const hub1Id = edge1.edge.destinationAirportId;

        results.push(
          ...collectMatchingPaths({
            originRegion,
            originBridge,
            edge1,
            layover1: 0,
            layover2: 0,
            isAlliance12: false,
            isAlliance23: false,
            totalFlightDistanceKm: dist1,
            airAndLayoverMinutes: air1,
            allianceTransfers: 0,
            stops: 0,
            destBridges: index.destBridgesByAirport.get(hub1Id),
            distanceCache,
            eraConfig,
          }),
        );

        const secondEdges = index.outgoingEdgesByAirport.get(hub1Id);
        if (secondEdges === undefined) {
          continue;
        }

        for (const edge2 of secondEdges) {
          const hub2Id = edge2.edge.destinationAirportId;
          if (hub2Id === originAirportId) {
            continue;
          }
          const transfer12 = getTransferType(
            edge1.edge.airlineId,
            edge2.edge.airlineId,
            index.airlineToAlliance,
          );
          if (transfer12 === 'blocked') {
            continue;
          }
          const layover1 = computeLayoverMinutes(
            edge1.destinationAirport,
            edge2.edge.frequencyPerTurn,
          );
          const dist2 = dist1 + edge2.flightDistanceKm;
          const air2 = air1 + layover1 + edge2.edge.flightMinutes;
          if (
            dist2 > bounds.maxDistanceCap ||
            originBridge.travelMinutes + air2 > bounds.maxElapsedCap
          ) {
            continue;
          }
          const isAlliance12 = transfer12 === 'alliance';
          const allianceCount2 = isAlliance12 ? 1 : 0;

          results.push(
            ...collectMatchingPaths({
              originRegion,
              originBridge,
              edge1,
              edge2,
              layover1,
              layover2: 0,
              isAlliance12,
              isAlliance23: false,
              totalFlightDistanceKm: dist2,
              airAndLayoverMinutes: air2,
              allianceTransfers: allianceCount2,
              stops: 1,
              destBridges: index.destBridgesByAirport.get(hub2Id),
              distanceCache,
              eraConfig,
            }),
          );

          if (!allowThreeLegs) {
            continue;
          }
          const thirdEdges = index.outgoingEdgesByAirport.get(hub2Id);
          if (thirdEdges === undefined) {
            continue;
          }

          for (const edge3 of thirdEdges) {
            const destAirportId = edge3.edge.destinationAirportId;
            if (destAirportId === originAirportId || destAirportId === hub1Id) {
              continue;
            }
            const transfer23 = getTransferType(
              edge2.edge.airlineId,
              edge3.edge.airlineId,
              index.airlineToAlliance,
            );
            if (transfer23 === 'blocked') {
              continue;
            }
            const layover2 = computeLayoverMinutes(
              edge2.destinationAirport,
              edge3.edge.frequencyPerTurn,
            );
            const dist3 = dist2 + edge3.flightDistanceKm;
            const air3 = air2 + layover2 + edge3.edge.flightMinutes;
            if (
              dist3 > bounds.maxDistanceCap ||
              originBridge.travelMinutes + air3 > bounds.maxElapsedCap
            ) {
              continue;
            }
            const isAlliance23 = transfer23 === 'alliance';

            results.push(
              ...collectMatchingPaths({
                originRegion,
                originBridge,
                edge1,
                edge2,
                edge3,
                layover1,
                layover2,
                isAlliance12,
                isAlliance23,
                totalFlightDistanceKm: dist3,
                airAndLayoverMinutes: air3,
                allianceTransfers: allianceCount2 + (isAlliance23 ? 1 : 0),
                stops: 2,
                destBridges: index.destBridgesByAirport.get(destAirportId),
                distanceCache,
                eraConfig,
              }),
            );
          }
        }
      }
    }
  }

  results.sort(comparePhysicalPaths);
  return results;
}
