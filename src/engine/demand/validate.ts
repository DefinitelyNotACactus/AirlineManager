import { CABIN_CLASSES, compareUtf16, DEFAULT_ERA_CONFIG } from '@/engine/demand/config';
import type {
  AirportNode,
  AllianceGroup,
  CabinClass,
  CabinOffer,
  DemandEngineInput,
  EraConfig,
  FlightEdge,
  GroundBridge,
  NormalizedDemandInput,
  RegionAffinity,
  RegionalBrandMemory,
  RegionNode,
  ValidationResult,
} from '@/engine/demand/types';

function isNonEmptyId(value: string): boolean {
  return value.trim().length > 0;
}

function isFiniteInRange(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function isNonNegativeFinite(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function isPositiveSafeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function fail(message: string): ValidationResult {
  return { ok: false, message };
}

function unorderedPairKey(a: string, b: string): string {
  return compareUtf16(a, b) <= 0 ? JSON.stringify([a, b]) : JSON.stringify([b, a]);
}

function validateRegions(
  regions: readonly RegionNode[],
):
  | { readonly ok: true; readonly ids: Set<string> }
  | { readonly ok: false; readonly message: string } {
  const ids = new Set<string>();
  for (const region of regions) {
    if (!isNonEmptyId(region.id)) {
      return { ok: false, message: 'Every region must have a non-empty identifier.' };
    }
    if (ids.has(region.id)) {
      return { ok: false, message: 'Region identifiers must be unique.' };
    }
    if (!isFiniteInRange(region.lat, -90, 90) || !isFiniteInRange(region.lon, -180, 180)) {
      return {
        ok: false,
        message: 'Region coordinates must be valid latitude and longitude values.',
      };
    }
    if (!isPositiveFinite(region.population)) {
      return { ok: false, message: 'Region population must be a positive finite number.' };
    }
    if (!isPositiveFinite(region.gdpPerCapita)) {
      return { ok: false, message: 'Region GDP per capita must be a positive finite number.' };
    }
    if (!isPositiveFinite(region.seasonalityFactor)) {
      return { ok: false, message: 'Region seasonality factor must be a positive finite number.' };
    }
    if (!isFiniteInRange(region.tourismAppeal, 0, 1)) {
      return { ok: false, message: 'Region tourism appeal must be between 0 and 1.' };
    }
    if (!isFiniteInRange(region.businessIndex, 0, 1)) {
      return { ok: false, message: 'Region business index must be between 0 and 1.' };
    }
    ids.add(region.id);
  }
  return { ok: true, ids };
}

function validateAffinities(
  affinities: readonly RegionAffinity[],
  regionIds: ReadonlySet<string>,
): string | null {
  const seenPairs = new Set<string>();
  for (const affinity of affinities) {
    if (affinity.regionAId === affinity.regionBId) {
      return 'Region affinities must connect two different regions.';
    }
    if (!regionIds.has(affinity.regionAId) || !regionIds.has(affinity.regionBId)) {
      return 'Region affinity references an unknown region.';
    }
    const pairKey = unorderedPairKey(affinity.regionAId, affinity.regionBId);
    if (seenPairs.has(pairKey)) {
      return 'Duplicate region affinity pair is not allowed.';
    }
    if (!isPositiveFinite(affinity.affinityMultiplier)) {
      return 'Region affinity multiplier must be a positive finite number.';
    }
    if (
      affinity.railCompetitionFactor !== undefined &&
      !isFiniteInRange(affinity.railCompetitionFactor, 0, 1)
    ) {
      return 'Rail competition factor must be between 0 and 1.';
    }
    if (
      affinity.oneWayShareOverride !== undefined &&
      !isFiniteInRange(affinity.oneWayShareOverride, 0, 1)
    ) {
      return 'One-way share override must be between 0 and 1.';
    }
    seenPairs.add(pairKey);
  }
  return null;
}

function validateAirports(
  airports: readonly AirportNode[],
):
  | { readonly ok: true; readonly ids: Set<string> }
  | { readonly ok: false; readonly message: string } {
  const ids = new Set<string>();
  for (const airport of airports) {
    if (!isNonEmptyId(airport.id)) {
      return { ok: false, message: 'Every airport must have a non-empty identifier.' };
    }
    if (ids.has(airport.id)) {
      return { ok: false, message: 'Airport identifiers must be unique.' };
    }
    if (!isFiniteInRange(airport.lat, -90, 90) || !isFiniteInRange(airport.lon, -180, 180)) {
      return {
        ok: false,
        message: 'Airport coordinates must be valid latitude and longitude values.',
      };
    }
    if (!isNonNegativeFinite(airport.minConnectionMinutes)) {
      return { ok: false, message: 'Airport minimum connection time cannot be negative.' };
    }
    if (!isNonNegativeFinite(airport.transferFrictionMinutes)) {
      return { ok: false, message: 'Airport transfer friction time cannot be negative.' };
    }
    ids.add(airport.id);
  }
  return { ok: true, ids };
}

function validateGroundBridges(
  bridges: readonly GroundBridge[],
  regionIds: ReadonlySet<string>,
  airportIds: ReadonlySet<string>,
): string | null {
  const seenPairs = new Set<string>();
  for (const bridge of bridges) {
    if (!regionIds.has(bridge.regionId)) {
      return 'Ground bridge references an unknown region.';
    }
    if (!airportIds.has(bridge.airportId)) {
      return 'Ground bridge references an unknown airport.';
    }
    const pairKey = JSON.stringify([bridge.regionId, bridge.airportId]);
    if (seenPairs.has(pairKey)) {
      return 'Duplicate region-to-airport ground bridge is not allowed.';
    }
    if (!isNonNegativeFinite(bridge.travelMinutes)) {
      return 'Ground bridge travel time cannot be negative.';
    }
    if (!isNonNegativeFinite(bridge.transitCost)) {
      return 'Ground bridge transit cost cannot be negative.';
    }
    seenPairs.add(pairKey);
  }
  return null;
}

function validateCabinOffer(offer: CabinOffer, seenCabins: Set<CabinClass>): string | null {
  if (!CABIN_CLASSES.includes(offer.cabin)) {
    return 'Cabin class must be a supported cabin tier.';
  }
  if (seenCabins.has(offer.cabin)) {
    return 'Duplicate cabin class on the same flight is not allowed.';
  }
  if (!isPositiveSafeInteger(offer.seatsOffered)) {
    return 'Cabin seats offered must be a positive whole number.';
  }
  if (!isPositiveSafeInteger(offer.fare)) {
    return 'Cabin fare must be a positive whole number.';
  }
  if (!isFiniteInRange(offer.quality, 0, 1)) {
    return 'Cabin quality must be between 0 and 1.';
  }
  seenCabins.add(offer.cabin);
  return null;
}

function validateFlightEdges(
  edges: readonly FlightEdge[],
  airportIds: ReadonlySet<string>,
): string | null {
  const seenEdgeIds = new Set<string>();
  for (const edge of edges) {
    if (!isNonEmptyId(edge.id)) {
      return 'Every flight must have a non-empty identifier.';
    }
    if (seenEdgeIds.has(edge.id)) {
      return 'Flight identifiers must be unique.';
    }
    if (!isNonEmptyId(edge.airlineId)) {
      return 'Every flight must specify a non-empty airline identifier.';
    }
    if (!airportIds.has(edge.originAirportId)) {
      return 'Flight references an unknown origin airport.';
    }
    if (!airportIds.has(edge.destinationAirportId)) {
      return 'Flight references an unknown destination airport.';
    }
    if (edge.originAirportId === edge.destinationAirportId) {
      return 'A flight cannot depart from and arrive at the same airport.';
    }
    if (!isPositiveFinite(edge.frequencyPerTurn)) {
      return 'Flight frequency per turn must be a positive finite number.';
    }
    if (!isPositiveFinite(edge.flightMinutes)) {
      return 'Flight duration must be a positive finite number.';
    }
    if (!isFiniteInRange(edge.reliability, 0, 1)) {
      return 'Flight reliability must be between 0 and 1.';
    }
    if (!isFiniteInRange(edge.groundQuality, 0, 1)) {
      return 'Flight ground quality must be between 0 and 1.';
    }
    if (edge.cabins.length === 0) {
      return 'Every flight must offer at least one cabin class.';
    }
    const seenCabins = new Set<CabinClass>();
    for (const offer of edge.cabins) {
      const cabinError = validateCabinOffer(offer, seenCabins);
      if (cabinError !== null) {
        return cabinError;
      }
    }
    seenEdgeIds.add(edge.id);
  }
  return null;
}

function validateBrandMemories(
  memories: readonly RegionalBrandMemory[],
  regionIds: ReadonlySet<string>,
): string | null {
  const seenPairs = new Set<string>();
  for (const memory of memories) {
    if (!isNonEmptyId(memory.airlineId)) {
      return 'Every brand memory entry must specify a non-empty airline identifier.';
    }
    if (!regionIds.has(memory.regionId)) {
      return 'Brand memory references an unknown region.';
    }
    const pairKey = JSON.stringify([memory.airlineId, memory.regionId]);
    if (seenPairs.has(pairKey)) {
      return 'Duplicate airline brand memory entry for the same region is not allowed.';
    }
    if (!isFiniteInRange(memory.awareness, 0, 1)) {
      return 'Brand awareness must be between 0 and 1.';
    }
    if (!isFiniteInRange(memory.reputation, 0, 1)) {
      return 'Brand reputation must be between 0 and 1.';
    }
    if (!isFiniteInRange(memory.ffpLockIn, 0, 1)) {
      return 'Frequent-flyer lock-in must be between 0 and 1.';
    }
    seenPairs.add(pairKey);
  }
  return null;
}

function validateAlliances(alliances: readonly AllianceGroup[]): string | null {
  const seenAllianceIds = new Set<string>();
  const globalAirlineIds = new Set<string>();
  for (const alliance of alliances) {
    if (!isNonEmptyId(alliance.id)) {
      return 'Every alliance must have a non-empty identifier.';
    }
    if (seenAllianceIds.has(alliance.id)) {
      return 'Alliance identifiers must be unique.';
    }
    if (alliance.airlineIds.length === 0) {
      return 'Every alliance must include at least one airline.';
    }
    const memberIds = new Set<string>();
    for (const airlineId of alliance.airlineIds) {
      if (!isNonEmptyId(airlineId)) {
        return 'Every alliance member must have a non-empty airline identifier.';
      }
      if (memberIds.has(airlineId)) {
        return 'Duplicate airline membership within the same alliance is not allowed.';
      }
      if (globalAirlineIds.has(airlineId)) {
        return 'An airline cannot belong to more than one alliance.';
      }
      memberIds.add(airlineId);
      globalAirlineIds.add(airlineId);
    }
    seenAllianceIds.add(alliance.id);
  }
  return null;
}

function isValidMaxStops(value: unknown): value is 1 | 2 {
  return value === 1 || value === 2;
}

function validateEraConfig(config: EraConfig): string | null {
  if (!isValidMaxStops(config.maxStops)) {
    return 'Maximum stops must be 1 or 2.';
  }
  if (!isPositiveFinite(config.ultraRemoteDistanceKm)) {
    return 'Ultra-remote distance threshold must be a positive finite number.';
  }
  if (!Number.isFinite(config.maxCircuityRatio) || config.maxCircuityRatio < 1) {
    return 'Maximum circuity ratio must be at least 1.';
  }
  if (!Number.isFinite(config.maxElapsedTimeRatio) || config.maxElapsedTimeRatio < 1) {
    return 'Maximum elapsed time ratio must be at least 1.';
  }
  if (!isFiniteInRange(config.otaAwarenessFloorBudget, 0, 1)) {
    return 'Budget OTA awareness floor must be between 0 and 1.';
  }
  if (!isFiniteInRange(config.otaAwarenessFloorLeisure, 0, 1)) {
    return 'Leisure OTA awareness floor must be between 0 and 1.';
  }
  if (!isNonNegativeFinite(config.hsrMaxDistanceKm)) {
    return 'High-speed rail maximum distance cannot be negative.';
  }
  if (!isFiniteInRange(config.hsrCompetitiveness, 0, 1)) {
    return 'High-speed rail competitiveness must be between 0 and 1.';
  }
  if (!isFiniteInRange(config.minShareCutoff, 0, 0.05)) {
    return 'Minimum share cutoff must be between 0 and 0.05.';
  }
  if (
    !Number.isInteger(config.maxSpilloverIterations) ||
    config.maxSpilloverIterations < 1 ||
    config.maxSpilloverIterations > 50
  ) {
    return 'Maximum spillover iterations must be a whole number between 1 and 50.';
  }
  if (!isNonNegativeFinite(config.spilloverResidualThreshold)) {
    return 'Spillover residual threshold cannot be negative.';
  }
  return null;
}

function mergeEraConfig(overrides: Partial<EraConfig> | undefined): EraConfig {
  if (overrides === undefined) {
    return { ...DEFAULT_ERA_CONFIG };
  }
  return {
    maxStops: overrides.maxStops !== undefined ? overrides.maxStops : DEFAULT_ERA_CONFIG.maxStops,
    ultraRemoteDistanceKm:
      overrides.ultraRemoteDistanceKm !== undefined
        ? overrides.ultraRemoteDistanceKm
        : DEFAULT_ERA_CONFIG.ultraRemoteDistanceKm,
    maxCircuityRatio:
      overrides.maxCircuityRatio !== undefined
        ? overrides.maxCircuityRatio
        : DEFAULT_ERA_CONFIG.maxCircuityRatio,
    maxElapsedTimeRatio:
      overrides.maxElapsedTimeRatio !== undefined
        ? overrides.maxElapsedTimeRatio
        : DEFAULT_ERA_CONFIG.maxElapsedTimeRatio,
    otaAwarenessFloorBudget:
      overrides.otaAwarenessFloorBudget !== undefined
        ? overrides.otaAwarenessFloorBudget
        : DEFAULT_ERA_CONFIG.otaAwarenessFloorBudget,
    otaAwarenessFloorLeisure:
      overrides.otaAwarenessFloorLeisure !== undefined
        ? overrides.otaAwarenessFloorLeisure
        : DEFAULT_ERA_CONFIG.otaAwarenessFloorLeisure,
    hsrMaxDistanceKm:
      overrides.hsrMaxDistanceKm !== undefined
        ? overrides.hsrMaxDistanceKm
        : DEFAULT_ERA_CONFIG.hsrMaxDistanceKm,
    hsrCompetitiveness:
      overrides.hsrCompetitiveness !== undefined
        ? overrides.hsrCompetitiveness
        : DEFAULT_ERA_CONFIG.hsrCompetitiveness,
    minShareCutoff:
      overrides.minShareCutoff !== undefined
        ? overrides.minShareCutoff
        : DEFAULT_ERA_CONFIG.minShareCutoff,
    maxSpilloverIterations:
      overrides.maxSpilloverIterations !== undefined
        ? overrides.maxSpilloverIterations
        : DEFAULT_ERA_CONFIG.maxSpilloverIterations,
    spilloverResidualThreshold:
      overrides.spilloverResidualThreshold !== undefined
        ? overrides.spilloverResidualThreshold
        : DEFAULT_ERA_CONFIG.spilloverResidualThreshold,
  };
}

function cloneAffinity(affinity: RegionAffinity): RegionAffinity {
  return {
    regionAId: affinity.regionAId,
    regionBId: affinity.regionBId,
    affinityMultiplier: affinity.affinityMultiplier,
    ...(affinity.railCompetitionFactor !== undefined
      ? { railCompetitionFactor: affinity.railCompetitionFactor }
      : {}),
    ...(affinity.oneWayShareOverride !== undefined
      ? { oneWayShareOverride: affinity.oneWayShareOverride }
      : {}),
  };
}

function cloneNormalizedInput(
  input: DemandEngineInput,
  affinities: readonly RegionAffinity[],
  brandMemories: readonly RegionalBrandMemory[],
  alliances: readonly AllianceGroup[],
  eraConfig: EraConfig,
): NormalizedDemandInput {
  return {
    regions: input.regions.map((region) => ({ ...region })),
    affinities: affinities.map(cloneAffinity),
    airports: input.airports.map((airport) => ({ ...airport })),
    groundBridges: input.groundBridges.map((bridge) => ({ ...bridge })),
    flightEdges: input.flightEdges.map((edge) => ({
      ...edge,
      cabins: edge.cabins.map((offer) => ({ ...offer })),
    })),
    brandMemories: brandMemories.map((memory) => ({ ...memory })),
    alliances: alliances.map((alliance) => ({
      ...alliance,
      airlineIds: [...alliance.airlineIds],
    })),
    eraConfig: { ...eraConfig },
  };
}

export function validateDemandInput(input: DemandEngineInput): ValidationResult {
  const regionResult = validateRegions(input.regions);
  if (!regionResult.ok) {
    return regionResult;
  }

  const affinities = input.affinities ?? [];
  const affinityError = validateAffinities(affinities, regionResult.ids);
  if (affinityError !== null) {
    return fail(affinityError);
  }

  const airportResult = validateAirports(input.airports);
  if (!airportResult.ok) {
    return airportResult;
  }

  const bridgeError = validateGroundBridges(
    input.groundBridges,
    regionResult.ids,
    airportResult.ids,
  );
  if (bridgeError !== null) {
    return fail(bridgeError);
  }

  const edgeError = validateFlightEdges(input.flightEdges, airportResult.ids);
  if (edgeError !== null) {
    return fail(edgeError);
  }

  const brandMemories = input.brandMemories ?? [];
  const brandMemoryError = validateBrandMemories(brandMemories, regionResult.ids);
  if (brandMemoryError !== null) {
    return fail(brandMemoryError);
  }

  const alliances = input.alliances ?? [];
  const allianceError = validateAlliances(alliances);
  if (allianceError !== null) {
    return fail(allianceError);
  }

  const eraConfig = mergeEraConfig(input.eraConfig);
  const eraConfigError = validateEraConfig(eraConfig);
  if (eraConfigError !== null) {
    return fail(eraConfigError);
  }

  return {
    ok: true,
    normalized: cloneNormalizedInput(input, affinities, brandMemories, alliances, eraConfig),
  };
}
