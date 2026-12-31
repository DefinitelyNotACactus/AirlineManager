import {
  CARGO_DEMAND_SCALE,
  CARGO_DISTANCE_DECAY_KM,
  CARGO_DISTANCE_REF_KM,
  CARGO_MAX_DISCOUNT_BOOST,
  CARGO_MAX_DISTANCE_FACTOR,
  CARGO_MIN_DISTANCE_FACTOR,
  CARGO_MIN_DISTANCE_KM,
  CARGO_MIN_WEIGHT_MINUTES,
  CARGO_PRICE_ELASTICITY,
  CARGO_REFERENCE_RATE_BASE,
  CARGO_REFERENCE_RATE_PER_KM,
} from '@/engine/cargo/config';
import type {
  CargoEdge,
  CargoEngineResult,
  CargoServiceMode,
  FlightCargoSnapshot,
  OdCargoMarketSnapshot,
} from '@/engine/cargo/types';
import { compareUtf16 } from '@/engine/demand/config';
import { computeDistanceKm } from '@/engine/demand/geo';
import type { AirportNode, GroundBridge, RegionAffinity, RegionNode } from '@/engine/demand/types';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';
import type { ResolvedWorld } from '@/engine/world/types';

interface EdgeAllocation {
  readonly edgeId: string;
  readonly tons: number;
}

interface EvaluatedOdPair {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly distanceKm: number;
  readonly potentialTons: number;
  readonly allocations: readonly EdgeAllocation[];
}

function isValidId(value: string): boolean {
  return value.trim().length > 0 && !FORBIDDEN_RECORD_KEYS.includes(value);
}

function isCargoServiceMode(value: string): value is CargoServiceMode {
  return value === 'cargo' || value === 'both';
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function canonicalPairKey(a: string, b: string): string {
  return compareUtf16(a, b) < 0 ? `${a}|${b}` : `${b}|${a}`;
}

function indexRegions(regions: readonly RegionNode[]): ReadonlyMap<string, RegionNode> {
  const byId = new Map<string, RegionNode>();
  for (const region of regions) {
    if (!FORBIDDEN_RECORD_KEYS.includes(region.id) && !byId.has(region.id)) {
      byId.set(region.id, region);
    }
  }
  return byId;
}

function indexAirports(airports: readonly AirportNode[]): ReadonlyMap<string, AirportNode> {
  const byId = new Map<string, AirportNode>();
  for (const airport of airports) {
    if (!FORBIDDEN_RECORD_KEYS.includes(airport.id) && !byId.has(airport.id)) {
      byId.set(airport.id, airport);
    }
  }
  return byId;
}

function indexRegionsByActiveAirport(
  bridges: readonly GroundBridge[],
  regionsById: ReadonlyMap<string, RegionNode>,
  airportsById: ReadonlyMap<string, AirportNode>,
): ReadonlyMap<string, readonly string[]> {
  const setsByAirport = new Map<string, Set<string>>();
  for (const bridge of bridges) {
    const airport = airportsById.get(bridge.airportId);
    if (airport === undefined || !airport.active || !regionsById.has(bridge.regionId)) {
      continue;
    }
    const existing = setsByAirport.get(bridge.airportId);
    if (existing !== undefined) {
      existing.add(bridge.regionId);
    } else {
      setsByAirport.set(bridge.airportId, new Set([bridge.regionId]));
    }
  }
  const sortedByAirport = new Map<string, readonly string[]>();
  for (const [airportId, regionSet] of setsByAirport.entries()) {
    sortedByAirport.set(airportId, Array.from(regionSet).sort(compareUtf16));
  }
  return sortedByAirport;
}

function indexAffinities(affinities: readonly RegionAffinity[]): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  for (const affinity of affinities) {
    const key = canonicalPairKey(affinity.regionAId, affinity.regionBId);
    if (!map.has(key)) {
      map.set(key, affinity.affinityMultiplier);
    }
  }
  return map;
}

function validateCargoEdges(
  cargoEdges: readonly Readonly<CargoEdge>[],
  airportsById: ReadonlyMap<string, AirportNode>,
): string | null {
  const seenIds = new Set<string>();
  for (const edge of cargoEdges) {
    if (!isValidId(edge.id)) {
      return 'Every cargo leg must have a valid identifier.';
    }
    if (seenIds.has(edge.id)) {
      return 'Cargo leg identifiers must be unique.';
    }
    if (!isValidId(edge.airlineId)) {
      return 'Every cargo leg must reference a valid airline.';
    }
    if (!airportsById.has(edge.originAirportId) || !airportsById.has(edge.destinationAirportId)) {
      return 'Cargo leg references an unknown airport.';
    }
    if (edge.originAirportId === edge.destinationAirportId) {
      return 'Cargo leg origin and destination airports must be different.';
    }
    if (!isCargoServiceMode(edge.serviceMode)) {
      return 'Cargo leg service mode must be cargo or both.';
    }
    if (!isPositiveFinite(edge.cargoCapacityTons)) {
      return 'Cargo leg capacity must be a positive finite number.';
    }
    if (!isPositiveFinite(edge.frequencyPerTurn)) {
      return 'Cargo leg frequency must be a positive finite number.';
    }
    if (!isPositiveFinite(edge.flightMinutes)) {
      return 'Cargo leg flight duration must be a positive finite number.';
    }
    if (!Number.isFinite(edge.reliability) || edge.reliability < 0 || edge.reliability > 1) {
      return 'Cargo leg reliability must be between 0 and 1.';
    }
    if (edge.cargoRatePerTon !== undefined && !isPositiveFinite(edge.cargoRatePerTon)) {
      return 'Cargo leg rate per ton must be a positive finite number.';
    }
    seenIds.add(edge.id);
  }
  return null;
}

function computeCargoPotentialTons(
  originRegion: Readonly<RegionNode>,
  destRegion: Readonly<RegionNode>,
  distanceKm: number,
  affinityMap: ReadonlyMap<string, number>,
): number {
  const economicMass =
    Math.sqrt((originRegion.population * originRegion.gdpPerCapita) / 1e9) *
    Math.sqrt((destRegion.population * destRegion.gdpPerCapita) / 1e9);
  const businessFactor = 0.4 + 0.6 * ((originRegion.businessIndex + destRegion.businessIndex) / 2);
  const rawDistanceFactor =
    Math.pow(Math.max(distanceKm, CARGO_MIN_DISTANCE_KM) / CARGO_DISTANCE_REF_KM, 0.25) *
    Math.exp(-distanceKm / CARGO_DISTANCE_DECAY_KM);
  const distanceFactor = Math.max(
    CARGO_MIN_DISTANCE_FACTOR,
    Math.min(CARGO_MAX_DISTANCE_FACTOR, rawDistanceFactor),
  );
  const affinityMul = affinityMap.get(canonicalPairKey(originRegion.id, destRegion.id)) ?? 1;
  return CARGO_DEMAND_SCALE * economicMass * businessFactor * distanceFactor * affinityMul;
}

function computeEdgeWeight(edge: Readonly<CargoEdge>): number {
  return (
    (edge.cargoCapacityTons * (0.5 + 0.5 * edge.reliability)) /
    Math.max(CARGO_MIN_WEIGHT_MINUTES, edge.flightMinutes)
  );
}

function computeCargoPriceFactor(
  cargoRatePerTon: number | undefined,
  referenceRate: number,
): number {
  if (cargoRatePerTon === undefined) {
    return 1;
  }
  const rawFactor = Math.min(
    CARGO_MAX_DISCOUNT_BOOST,
    Math.pow(cargoRatePerTon / referenceRate, -CARGO_PRICE_ELASTICITY),
  );
  return Number.isFinite(rawFactor) && rawFactor > 0 ? rawFactor : 0;
}

function computeMarketAdjustedDemand(
  edges: readonly Readonly<CargoEdge>[],
  basePotentialTons: number,
  distanceKm: number,
): {
  readonly potentialTons: number;
  readonly shareWeights: readonly number[];
} {
  const baseWeights = edges.map((edge) => computeEdgeWeight(edge));
  let maxBaseWeight = 0;
  for (const weight of baseWeights) {
    if (Number.isFinite(weight) && weight > maxBaseWeight) {
      maxBaseWeight = weight;
    }
  }
  const normBaseWeights =
    maxBaseWeight > 0 && Number.isFinite(maxBaseWeight)
      ? baseWeights.map((weight) =>
          Number.isFinite(weight) && weight > 0 ? weight / maxBaseWeight : 0,
        )
      : baseWeights.map(() => 0);

  const hasAnyRate = edges.some((edge) => edge.cargoRatePerTon !== undefined);
  if (!hasAnyRate) {
    return { potentialTons: basePotentialTons, shareWeights: normBaseWeights };
  }

  const referenceRate = CARGO_REFERENCE_RATE_BASE + CARGO_REFERENCE_RATE_PER_KM * distanceKm;
  const priceFactors = edges.map((edge) =>
    computeCargoPriceFactor(edge.cargoRatePerTon, referenceRate),
  );

  let normBaseSum = 0;
  let weightedPriceSum = 0;
  const shareWeights: number[] = [];
  for (let index = 0; index < edges.length; index += 1) {
    const normBase = normBaseWeights[index];
    const priceFactor = priceFactors[index];
    if (normBase === undefined || priceFactor === undefined) {
      continue;
    }
    normBaseSum += normBase;
    weightedPriceSum += normBase * priceFactor;
    shareWeights.push(normBase * priceFactor * priceFactor);
  }

  const marketPriceFactor =
    normBaseSum > 0 && Number.isFinite(weightedPriceSum)
      ? Math.max(0, Math.min(CARGO_MAX_DISCOUNT_BOOST, weightedPriceSum / normBaseSum))
      : 0;

  return {
    potentialTons: basePotentialTons * marketPriceFactor,
    shareWeights,
  };
}

function groupEdgesByOdRegionPair(
  activeEdges: readonly Readonly<CargoEdge>[],
  regionsByAirport: ReadonlyMap<string, readonly string[]>,
): readonly {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly edges: readonly Readonly<CargoEdge>[];
}[] {
  const buckets = new Map<string, Map<string, Readonly<CargoEdge>[]>>();

  for (const edge of activeEdges) {
    const originRegions = regionsByAirport.get(edge.originAirportId);
    const destRegions = regionsByAirport.get(edge.destinationAirportId);
    if (originRegions === undefined || destRegions === undefined) {
      continue;
    }
    for (const originRegionId of originRegions) {
      for (const destinationRegionId of destRegions) {
        if (originRegionId === destinationRegionId) {
          continue;
        }
        let destMap = buckets.get(originRegionId);
        if (destMap === undefined) {
          destMap = new Map<string, Readonly<CargoEdge>[]>();
          buckets.set(originRegionId, destMap);
        }
        const existingEdges = destMap.get(destinationRegionId);
        if (existingEdges !== undefined) {
          existingEdges.push(edge);
        } else {
          destMap.set(destinationRegionId, [edge]);
        }
      }
    }
  }

  const pairs: {
    readonly originRegionId: string;
    readonly destinationRegionId: string;
    readonly edges: readonly Readonly<CargoEdge>[];
  }[] = [];

  const sortedOrigins = Array.from(buckets.keys()).sort(compareUtf16);
  for (const originRegionId of sortedOrigins) {
    const destMap = buckets.get(originRegionId);
    if (destMap === undefined) {
      continue;
    }
    const sortedDests = Array.from(destMap.keys()).sort(compareUtf16);
    for (const destinationRegionId of sortedDests) {
      const edges = destMap.get(destinationRegionId);
      if (edges !== undefined) {
        pairs.push({ originRegionId, destinationRegionId, edges });
      }
    }
  }

  return pairs;
}

export function resolveCargoTurn(
  resolvedWorld: Readonly<ResolvedWorld>,
  cargoEdges: readonly Readonly<CargoEdge>[],
): CargoEngineResult {
  const regionsById = indexRegions(resolvedWorld.demandInput.regions);
  const airportsById = indexAirports(resolvedWorld.demandInput.airports);

  const validationError = validateCargoEdges(cargoEdges, airportsById);
  if (validationError !== null) {
    return { ok: false, message: validationError };
  }

  const regionsByAirport = indexRegionsByActiveAirport(
    resolvedWorld.demandInput.groundBridges,
    regionsById,
    airportsById,
  );
  const affinityMap = indexAffinities(resolvedWorld.demandInput.affinities ?? []);

  const activeEdges = cargoEdges
    .filter((edge) => {
      const origin = airportsById.get(edge.originAirportId);
      const destination = airportsById.get(edge.destinationAirportId);
      return (
        origin !== undefined && destination !== undefined && origin.active && destination.active
      );
    })
    .sort((left, right) => compareUtf16(left.id, right.id));

  const odPairs = groupEdgesByOdRegionPair(activeEdges, regionsByAirport);
  const demandByEdgeId = new Map<string, number>();
  const evaluatedOdPairs: EvaluatedOdPair[] = [];

  for (const pair of odPairs) {
    const originRegion = regionsById.get(pair.originRegionId);
    const destRegion = regionsById.get(pair.destinationRegionId);
    if (originRegion === undefined || destRegion === undefined) {
      continue;
    }
    const distanceKm = computeDistanceKm(originRegion, destRegion);
    const basePotentialTons = computeCargoPotentialTons(
      originRegion,
      destRegion,
      distanceKm,
      affinityMap,
    );
    const { potentialTons, shareWeights } = computeMarketAdjustedDemand(
      pair.edges,
      basePotentialTons,
      distanceKm,
    );

    let maxShareWeight = 0;
    for (const weight of shareWeights) {
      if (Number.isFinite(weight) && weight > maxShareWeight) {
        maxShareWeight = weight;
      }
    }

    const allocations: EdgeAllocation[] = [];
    if (maxShareWeight > 0 && Number.isFinite(maxShareWeight)) {
      const scaledWeights = shareWeights.map((weight) =>
        Number.isFinite(weight) && weight > 0 ? weight / maxShareWeight : 0,
      );
      let scaledSum = 0;
      for (const scaled of scaledWeights) {
        scaledSum += scaled;
      }
      if (scaledSum > 0 && Number.isFinite(scaledSum)) {
        for (let index = 0; index < pair.edges.length; index += 1) {
          const edge = pair.edges[index];
          const scaled = scaledWeights[index];
          if (edge === undefined || scaled === undefined) {
            continue;
          }
          const tons = potentialTons * (scaled / scaledSum);
          allocations.push({ edgeId: edge.id, tons });
          demandByEdgeId.set(edge.id, (demandByEdgeId.get(edge.id) ?? 0) + tons);
        }
      }
    }

    evaluatedOdPairs.push({
      originRegionId: pair.originRegionId,
      destinationRegionId: pair.destinationRegionId,
      distanceKm,
      potentialTons,
      allocations,
    });
  }

  const fillRatioByEdgeId = new Map<string, number>();
  const flightCargos: FlightCargoSnapshot[] = [];

  for (const edge of activeEdges) {
    const demandTons = demandByEdgeId.get(edge.id) ?? 0;
    const carriedTons = Math.min(edge.cargoCapacityTons, demandTons);
    const spilledTons = Math.max(0, demandTons - edge.cargoCapacityTons);
    const loadFactor = carriedTons / edge.cargoCapacityTons;
    const fillRatio = demandTons > 0 ? carriedTons / demandTons : 0;

    fillRatioByEdgeId.set(edge.id, fillRatio);
    flightCargos.push({
      cargoEdgeId: edge.id,
      airlineId: edge.airlineId,
      originAirportId: edge.originAirportId,
      destinationAirportId: edge.destinationAirportId,
      serviceMode: edge.serviceMode,
      capacityTons: edge.cargoCapacityTons,
      demandTons,
      carriedTons,
      spilledTons,
      loadFactor,
    });
  }

  const odCargoMarkets: OdCargoMarketSnapshot[] = [];
  let totalPotentialTons = 0;
  let totalCarriedTons = 0;
  let totalSpilledTons = 0;

  for (const evaluated of evaluatedOdPairs) {
    let rawCarried = 0;
    for (const allocation of evaluated.allocations) {
      rawCarried += allocation.tons * (fillRatioByEdgeId.get(allocation.edgeId) ?? 0);
    }
    const carriedTons = Math.min(evaluated.potentialTons, rawCarried);
    const spilledTons = Math.max(0, evaluated.potentialTons - carriedTons);

    totalPotentialTons += evaluated.potentialTons;
    totalCarriedTons += carriedTons;
    totalSpilledTons += spilledTons;

    odCargoMarkets.push({
      originRegionId: evaluated.originRegionId,
      destinationRegionId: evaluated.destinationRegionId,
      distanceKm: evaluated.distanceKm,
      potentialTons: evaluated.potentialTons,
      carriedTons,
      spilledTons,
    });
  }

  return {
    ok: true,
    snapshot: {
      flightCargos,
      odCargoMarkets,
      diagnostics: {
        totalPotentialTons,
        totalCarriedTons,
        totalSpilledTons,
        evaluatedOdPairs: odCargoMarkets.length,
        activeCargoEdges: flightCargos.length,
      },
    },
  };
}
