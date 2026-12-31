import { compareUtf16 } from '@/engine/demand/config';
import type { AirportNode, GroundBridge, RegionAffinity, RegionNode } from '@/engine/demand/types';
import type { AircraftModelSeed, ManufacturerSeed } from '@/engine/fleet/types';
import { computeSeasonalFactor, normalizeTurn } from '@/engine/world/calendar';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';
import type {
  AffinityDelta,
  AffinityOptionalField,
  AirlineDisplayMeta,
  AirportDelta,
  AirportDisplayMeta,
  AirportFrictionField,
  ArithmeticOp,
  BridgeCostField,
  CampaignWorldDelta,
  GroundBridgeDelta,
  GroundBridgeDisplayMeta,
  RegionDelta,
  RegionDisplayMeta,
  RegionEconomicField,
  ResolvedWorld,
  ScenarioSeed,
  TimedWorldModifier,
  TimelineEvent,
  WorldSeed,
} from '@/engine/world/types';

interface ArithmeticAccum {
  readonly mul: number;
  readonly add: number;
}

interface RegionAccum {
  readonly population: ArithmeticAccum;
  readonly gdpPerCapita: ArithmeticAccum;
  readonly tourismAppeal: ArithmeticAccum;
  readonly businessIndex: ArithmeticAccum;
}

interface AirportTimelineAccum {
  readonly maxRunwayFt: number | null;
  readonly minConnectionMinutes: number | null;
  readonly transferFrictionMinutes: number | null;
  readonly active?: boolean;
  readonly activeYear?: number;
}

interface AirportModAccum {
  readonly minConnectionMinutes: ArithmeticAccum;
  readonly transferFrictionMinutes: ArithmeticAccum;
}

interface BridgeTimelineAccum {
  readonly travelMinutes: number | null;
  readonly transitCost: number | null;
}

interface BridgeModAccum {
  readonly travelMinutes: ArithmeticAccum;
  readonly transitCost: ArithmeticAccum;
}

interface AffinityTimelineAccum {
  readonly mul: number;
  readonly railCompetitionFactor?: number | null;
  readonly oneWayShareOverride?: number | null;
}

const IDENTITY_ARITHMETIC: ArithmeticAccum = Object.freeze({ mul: 1, add: 0 });

const IDENTITY_REGION_ACCUM: RegionAccum = Object.freeze({
  population: IDENTITY_ARITHMETIC,
  gdpPerCapita: IDENTITY_ARITHMETIC,
  tourismAppeal: IDENTITY_ARITHMETIC,
  businessIndex: IDENTITY_ARITHMETIC,
});

const IDENTITY_AIRPORT_TIMELINE: AirportTimelineAccum = Object.freeze({
  maxRunwayFt: null,
  minConnectionMinutes: null,
  transferFrictionMinutes: null,
});

const IDENTITY_AIRPORT_MOD: AirportModAccum = Object.freeze({
  minConnectionMinutes: IDENTITY_ARITHMETIC,
  transferFrictionMinutes: IDENTITY_ARITHMETIC,
});

const IDENTITY_BRIDGE_TIMELINE: BridgeTimelineAccum = Object.freeze({
  travelMinutes: null,
  transitCost: null,
});

const IDENTITY_BRIDGE_MOD: BridgeModAccum = Object.freeze({
  travelMinutes: IDENTITY_ARITHMETIC,
  transitCost: IDENTITY_ARITHMETIC,
});

const IDENTITY_AFFINITY_TIMELINE: AffinityTimelineAccum = Object.freeze({
  mul: 1,
});

function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_RECORD_KEYS.includes(key);
}

function hasOwn(record: Readonly<Record<string, unknown>>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function getSafeRecordEntry<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  if (isForbiddenKey(key) || !hasOwn(record, key)) {
    return undefined;
  }
  return record[key];
}

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function bridgeCompositeKey(regionId: string, airportId: string): string {
  return `${regionId}|${airportId}`;
}

function affinityCompositeKey(regionAId: string, regionBId: string): string {
  return `${regionAId}|${regionBId}`;
}

function applyArithmetic(acc: ArithmeticAccum, op: ArithmeticOp, value: number): ArithmeticAccum {
  if (op === 'mul') {
    return { mul: acc.mul * value, add: acc.add };
  }
  return { mul: acc.mul, add: acc.add + value };
}

function updateRegionAccum(
  current: RegionAccum,
  field: RegionEconomicField,
  op: ArithmeticOp,
  value: number,
): RegionAccum {
  switch (field) {
    case 'population':
      return { ...current, population: applyArithmetic(current.population, op, value) };
    case 'gdpPerCapita':
      return { ...current, gdpPerCapita: applyArithmetic(current.gdpPerCapita, op, value) };
    case 'tourismAppeal':
      return { ...current, tourismAppeal: applyArithmetic(current.tourismAppeal, op, value) };
    case 'businessIndex':
      return { ...current, businessIndex: applyArithmetic(current.businessIndex, op, value) };
  }
}

function updateAirportModAccum(
  current: AirportModAccum,
  field: AirportFrictionField,
  op: ArithmeticOp,
  value: number,
): AirportModAccum {
  switch (field) {
    case 'minConnectionMinutes':
      return {
        ...current,
        minConnectionMinutes: applyArithmetic(current.minConnectionMinutes, op, value),
      };
    case 'transferFrictionMinutes':
      return {
        ...current,
        transferFrictionMinutes: applyArithmetic(current.transferFrictionMinutes, op, value),
      };
  }
}

function updateBridgeModAccum(
  current: BridgeModAccum,
  field: BridgeCostField,
  op: ArithmeticOp,
  value: number,
): BridgeModAccum {
  switch (field) {
    case 'travelMinutes':
      return { ...current, travelMinutes: applyArithmetic(current.travelMinutes, op, value) };
    case 'transitCost':
      return { ...current, transitCost: applyArithmetic(current.transitCost, op, value) };
  }
}

function updateAffinityOptionalTimeline(
  current: AffinityTimelineAccum,
  field: AffinityOptionalField,
  value: number | null,
): AffinityTimelineAccum {
  switch (field) {
    case 'railCompetitionFactor':
      return { ...current, railCompetitionFactor: value };
    case 'oneWayShareOverride':
      return { ...current, oneWayShareOverride: value };
  }
}

function minNullable(current: number | null, candidate: number): number {
  return current === null ? candidate : Math.min(current, candidate);
}

function maxNullable(current: number | null, candidate: number): number {
  return current === null ? candidate : Math.max(current, candidate);
}

function compareTimelineEvents(a: Readonly<TimelineEvent>, b: Readonly<TimelineEvent>): number {
  if (a.year !== b.year) {
    return a.year - b.year;
  }
  if (a.monthIndex !== b.monthIndex) {
    return a.monthIndex - b.monthIndex;
  }
  return compareUtf16(a.id, b.id);
}

function compareModifiers(
  a: Readonly<TimedWorldModifier>,
  b: Readonly<TimedWorldModifier>,
): number {
  return compareUtf16(a.id, b.id);
}

function collectSortedOrphanWarnings(
  record: Readonly<Record<string, unknown>>,
  knownIds: ReadonlySet<string>,
  entityLabel: string,
): readonly string[] {
  const warnings: string[] = [];
  const keys = Object.keys(record).sort(compareUtf16);
  for (const key of keys) {
    if (isForbiddenKey(key) || !knownIds.has(key)) {
      warnings.push(`Ignored campaign delta for unknown ${entityLabel} "${key}".`);
    }
  }
  return warnings;
}

function computeEffectiveEconomic(
  base: number,
  hist: ArithmeticAccum,
  campaignMul: number | undefined,
  campaignAdd: number | undefined,
  mod: ArithmeticAccum,
): number {
  return base * hist.mul * (campaignMul ?? 1) * mod.mul + hist.add + (campaignAdd ?? 0) + mod.add;
}

function computeStructuralMin(
  base: number,
  timelineCeil: number | null,
  campaignValue: number | undefined,
): number {
  const withTimeline = timelineCeil === null ? base : Math.min(base, timelineCeil);
  return campaignValue === undefined ? withTimeline : Math.min(withTimeline, campaignValue);
}

function resolveOptionalAffinityField(
  seedValue: number | null,
  timelineValue: number | null | undefined,
  campaignValue: number | undefined,
): number | null {
  if (campaignValue !== undefined) {
    return campaignValue;
  }
  if (timelineValue !== undefined) {
    return timelineValue;
  }
  return seedValue;
}

function resolveAirportActive(
  airportActive: boolean,
  openedYear: number | null,
  closedYear: number | null,
  currentYear: number,
  histActive: boolean | undefined,
  histActiveYear: number | undefined,
  activeOverride: boolean | undefined,
): boolean {
  if (activeOverride !== undefined) {
    return activeOverride;
  }
  const dateAvailable =
    (openedYear === null || currentYear >= openedYear) &&
    (closedYear === null || currentYear < closedYear);
  const baseActive = airportActive && dateAvailable;
  if (histActive !== undefined && histActiveYear !== undefined) {
    if (closedYear !== null && currentYear >= closedYear && closedYear > histActiveYear) {
      return false;
    }
    if (openedYear !== null && currentYear >= openedYear && openedYear > histActiveYear) {
      return baseActive;
    }
    return histActive;
  }
  return baseActive;
}

function foldTimeline(
  events: readonly TimelineEvent[],
  currentYear: number,
  currentMonthIndex: number,
  regionIds: ReadonlySet<string>,
  airportIds: ReadonlySet<string>,
  bridgeKeys: ReadonlySet<string>,
  affinityKeys: ReadonlySet<string>,
): {
  readonly regions: ReadonlyMap<string, RegionAccum>;
  readonly airports: ReadonlyMap<string, AirportTimelineAccum>;
  readonly bridges: ReadonlyMap<string, BridgeTimelineAccum>;
  readonly affinities: ReadonlyMap<string, AffinityTimelineAccum>;
  readonly warnings: readonly string[];
} {
  const regions = new Map<string, RegionAccum>();
  const airports = new Map<string, AirportTimelineAccum>();
  const bridges = new Map<string, BridgeTimelineAccum>();
  const affinities = new Map<string, AffinityTimelineAccum>();
  const warnings: string[] = [];

  const applicable = events
    .filter(
      (event) =>
        event.year < currentYear ||
        (event.year === currentYear && event.monthIndex <= currentMonthIndex),
    )
    .sort(compareTimelineEvents);

  for (const event of applicable) {
    switch (event.targetType) {
      case 'region': {
        if (!regionIds.has(event.targetId)) {
          warnings.push(
            `Ignored timeline event "${event.id}" for unknown region "${event.targetId}".`,
          );
          break;
        }
        const current = regions.get(event.targetId) ?? IDENTITY_REGION_ACCUM;
        regions.set(event.targetId, updateRegionAccum(current, event.field, event.op, event.value));
        break;
      }
      case 'airport': {
        if (!airportIds.has(event.targetId)) {
          warnings.push(
            `Ignored timeline event "${event.id}" for unknown airport "${event.targetId}".`,
          );
          break;
        }
        const current = airports.get(event.targetId) ?? IDENTITY_AIRPORT_TIMELINE;
        switch (event.field) {
          case 'maxRunwayFt':
            airports.set(event.targetId, {
              ...current,
              maxRunwayFt: maxNullable(current.maxRunwayFt, event.value),
            });
            break;
          case 'minConnectionMinutes':
            airports.set(event.targetId, {
              ...current,
              minConnectionMinutes: minNullable(current.minConnectionMinutes, event.value),
            });
            break;
          case 'transferFrictionMinutes':
            airports.set(event.targetId, {
              ...current,
              transferFrictionMinutes: minNullable(current.transferFrictionMinutes, event.value),
            });
            break;
          case 'active':
            airports.set(event.targetId, {
              ...current,
              active: event.value,
              activeYear: event.year,
            });
            break;
        }
        break;
      }
      case 'bridge': {
        if (!bridgeKeys.has(event.targetId)) {
          warnings.push(
            `Ignored timeline event "${event.id}" for unknown ground bridge "${event.targetId}".`,
          );
          break;
        }
        const current = bridges.get(event.targetId) ?? IDENTITY_BRIDGE_TIMELINE;
        if (event.field === 'travelMinutes') {
          bridges.set(event.targetId, {
            ...current,
            travelMinutes: minNullable(current.travelMinutes, event.value),
          });
        } else {
          bridges.set(event.targetId, {
            ...current,
            transitCost: minNullable(current.transitCost, event.value),
          });
        }
        break;
      }
      case 'affinity': {
        if (!affinityKeys.has(event.targetId)) {
          warnings.push(
            `Ignored timeline event "${event.id}" for unknown corridor affinity "${event.targetId}".`,
          );
          break;
        }
        const current = affinities.get(event.targetId) ?? IDENTITY_AFFINITY_TIMELINE;
        if (event.field === 'affinityMultiplier') {
          affinities.set(event.targetId, {
            ...current,
            mul: current.mul * event.value,
          });
        } else {
          affinities.set(
            event.targetId,
            updateAffinityOptionalTimeline(current, event.field, event.value),
          );
        }
        break;
      }
    }
  }

  return { regions, airports, bridges, affinities, warnings };
}

function foldModifiers(
  modifiers: readonly TimedWorldModifier[],
  normalizedTurn: number,
  regionIds: ReadonlySet<string>,
  regionsByCountry: ReadonlyMap<string, readonly string[]>,
  airportIds: ReadonlySet<string>,
  bridgeKeys: ReadonlySet<string>,
  affinityKeys: ReadonlySet<string>,
): {
  readonly regions: ReadonlyMap<string, RegionAccum>;
  readonly airports: ReadonlyMap<string, AirportModAccum>;
  readonly bridges: ReadonlyMap<string, BridgeModAccum>;
  readonly affinityMuls: ReadonlyMap<string, number>;
  readonly warnings: readonly string[];
} {
  const regions = new Map<string, RegionAccum>();
  const airports = new Map<string, AirportModAccum>();
  const bridges = new Map<string, BridgeModAccum>();
  const affinityMuls = new Map<string, number>();
  const warnings: string[] = [];

  const active = modifiers
    .filter((modifier) => modifier.expiresTurn >= normalizedTurn)
    .sort(compareModifiers);

  for (const modifier of active) {
    switch (modifier.targetType) {
      case 'region': {
        if (!regionIds.has(modifier.targetId)) {
          warnings.push(
            `Ignored modifier "${modifier.id}" for unknown region "${modifier.targetId}".`,
          );
          break;
        }
        const current = regions.get(modifier.targetId) ?? IDENTITY_REGION_ACCUM;
        regions.set(
          modifier.targetId,
          updateRegionAccum(current, modifier.field, modifier.op, modifier.value),
        );
        break;
      }
      case 'country': {
        const matchedRegions = regionsByCountry.get(modifier.targetId);
        if (matchedRegions === undefined || matchedRegions.length === 0) {
          warnings.push(
            `Ignored modifier "${modifier.id}" for country "${modifier.targetId}" with no matching regions.`,
          );
          break;
        }
        for (const regionId of matchedRegions) {
          const current = regions.get(regionId) ?? IDENTITY_REGION_ACCUM;
          regions.set(
            regionId,
            updateRegionAccum(current, modifier.field, modifier.op, modifier.value),
          );
        }
        break;
      }
      case 'airport': {
        if (!airportIds.has(modifier.targetId)) {
          warnings.push(
            `Ignored modifier "${modifier.id}" for unknown airport "${modifier.targetId}".`,
          );
          break;
        }
        const current = airports.get(modifier.targetId) ?? IDENTITY_AIRPORT_MOD;
        airports.set(
          modifier.targetId,
          updateAirportModAccum(current, modifier.field, modifier.op, modifier.value),
        );
        break;
      }
      case 'bridge': {
        if (!bridgeKeys.has(modifier.targetId)) {
          warnings.push(
            `Ignored modifier "${modifier.id}" for unknown ground bridge "${modifier.targetId}".`,
          );
          break;
        }
        const current = bridges.get(modifier.targetId) ?? IDENTITY_BRIDGE_MOD;
        bridges.set(
          modifier.targetId,
          updateBridgeModAccum(current, modifier.field, modifier.op, modifier.value),
        );
        break;
      }
      case 'affinity': {
        if (!affinityKeys.has(modifier.targetId)) {
          warnings.push(
            `Ignored modifier "${modifier.id}" for unknown corridor affinity "${modifier.targetId}".`,
          );
          break;
        }
        const current = affinityMuls.get(modifier.targetId) ?? 1;
        affinityMuls.set(modifier.targetId, current * modifier.value);
        break;
      }
    }
  }

  return { regions, airports, bridges, affinityMuls, warnings };
}

export function resolveEffectiveWorld(
  worldSeed: Readonly<WorldSeed>,
  scenarioSeed: Readonly<ScenarioSeed>,
  campaignDelta: Readonly<CampaignWorldDelta>,
  turn: number,
): ResolvedWorld {
  const normalizedTurn = normalizeTurn(turn);
  const totalMonths = scenarioSeed.startYear * 12 + scenarioSeed.startMonthIndex + normalizedTurn;
  const currentYear = Math.floor(totalMonths / 12);
  const currentMonthIndex = ((totalMonths % 12) + 12) % 12;

  const regionIds = new Set<string>();
  const regionsByCountry = new Map<string, string[]>();
  for (const region of worldSeed.regions) {
    regionIds.add(region.id);
    const countryList = regionsByCountry.get(region.countryCode);
    if (countryList === undefined) {
      regionsByCountry.set(region.countryCode, [region.id]);
    } else {
      countryList.push(region.id);
    }
  }

  const airportIds = new Set<string>();
  for (const airport of worldSeed.airports) {
    airportIds.add(airport.id);
  }

  const bridgeKeys = new Set<string>();
  for (const bridge of worldSeed.bridges) {
    bridgeKeys.add(bridgeCompositeKey(bridge.regionId, bridge.airportId));
  }

  const affinityKeys = new Set<string>();
  for (const affinity of worldSeed.affinities) {
    affinityKeys.add(affinityCompositeKey(affinity.regionAId, affinity.regionBId));
  }

  const warnings: string[] = [
    ...collectSortedOrphanWarnings(campaignDelta.regions, regionIds, 'region'),
    ...collectSortedOrphanWarnings(campaignDelta.airports, airportIds, 'airport'),
    ...collectSortedOrphanWarnings(campaignDelta.bridges, bridgeKeys, 'ground bridge'),
    ...collectSortedOrphanWarnings(campaignDelta.affinities, affinityKeys, 'corridor affinity'),
  ];

  const timelineFold = foldTimeline(
    worldSeed.timeline,
    currentYear,
    currentMonthIndex,
    regionIds,
    airportIds,
    bridgeKeys,
    affinityKeys,
  );
  warnings.push(...timelineFold.warnings);

  const modifierFold = foldModifiers(
    campaignDelta.modifiers,
    normalizedTurn,
    regionIds,
    regionsByCountry,
    airportIds,
    bridgeKeys,
    affinityKeys,
  );
  warnings.push(...modifierFold.warnings);

  const regionsMeta: Record<string, RegionDisplayMeta> = {};
  const resolvedRegions: RegionNode[] = worldSeed.regions.map((region) => {
    const hist = timelineFold.regions.get(region.id) ?? IDENTITY_REGION_ACCUM;
    const mod = modifierFold.regions.get(region.id) ?? IDENTITY_REGION_ACCUM;
    const delta: RegionDelta | undefined = getSafeRecordEntry(campaignDelta.regions, region.id);

    const population = Math.max(
      1,
      Math.round(
        computeEffectiveEconomic(
          region.population,
          hist.population,
          delta?.populationMul,
          delta?.populationAdd,
          mod.population,
        ),
      ),
    );
    const gdpPerCapita = Math.max(
      1,
      computeEffectiveEconomic(
        region.gdpPerCapita,
        hist.gdpPerCapita,
        delta?.gdpPerCapitaMul,
        delta?.gdpPerCapitaAdd,
        mod.gdpPerCapita,
      ),
    );
    const tourismAppeal = clampUnit(
      computeEffectiveEconomic(
        region.tourismAppeal,
        hist.tourismAppeal,
        delta?.tourismAppealMul,
        delta?.tourismAppealAdd,
        mod.tourismAppeal,
      ),
    );
    const businessIndex = clampUnit(
      computeEffectiveEconomic(
        region.businessIndex,
        hist.businessIndex,
        delta?.businessIndexMul,
        delta?.businessIndexAdd,
        mod.businessIndex,
      ),
    );
    const seasonalityFactor = computeSeasonalFactor(
      region.seasonalityBase,
      region.lat,
      currentMonthIndex,
    );

    if (!isForbiddenKey(region.id)) {
      regionsMeta[region.id] = {
        id: region.id,
        name: region.name,
        countryCode: region.countryCode,
        landmassId: region.landmassId,
        languageGroup: region.languageGroup,
      };
    }

    return {
      id: region.id,
      lat: region.lat,
      lon: region.lon,
      population,
      gdpPerCapita,
      tourismAppeal,
      businessIndex,
      seasonalityFactor,
    };
  });

  const airportsMeta: Record<string, AirportDisplayMeta> = {};
  const resolvedAirports: AirportNode[] = worldSeed.airports.map((airport) => {
    const hist = timelineFold.airports.get(airport.id) ?? IDENTITY_AIRPORT_TIMELINE;
    const mod = modifierFold.airports.get(airport.id) ?? IDENTITY_AIRPORT_MOD;
    const delta: AirportDelta | undefined = getSafeRecordEntry(campaignDelta.airports, airport.id);

    let resolvedMaxRunwayFt: number | null = airport.maxRunwayFt;
    if (hist.maxRunwayFt !== null) {
      resolvedMaxRunwayFt = maxNullable(resolvedMaxRunwayFt, hist.maxRunwayFt);
    }
    if (delta?.maxRunwayFt !== undefined) {
      resolvedMaxRunwayFt = maxNullable(resolvedMaxRunwayFt, delta.maxRunwayFt);
    }

    const minConnectionStructural = computeStructuralMin(
      airport.minConnectionMinutes,
      hist.minConnectionMinutes,
      delta?.minConnectionMinutes,
    );
    const minConnectionMinutes = Math.max(
      1,
      Math.round(
        minConnectionStructural * mod.minConnectionMinutes.mul + mod.minConnectionMinutes.add,
      ),
    );

    const transferFrictionStructural = computeStructuralMin(
      airport.transferFrictionMinutes,
      hist.transferFrictionMinutes,
      delta?.transferFrictionMinutes,
    );
    const transferFrictionMinutes = Math.max(
      0,
      transferFrictionStructural * mod.transferFrictionMinutes.mul +
        mod.transferFrictionMinutes.add,
    );

    const active = resolveAirportActive(
      airport.active,
      airport.openedYear,
      airport.closedYear,
      currentYear,
      hist.active,
      hist.activeYear,
      delta?.activeOverride,
    );

    if (!isForbiddenKey(airport.id)) {
      airportsMeta[airport.id] = {
        id: airport.id,
        iata: airport.iata,
        icao: airport.icao,
        name: airport.name,
        city: airport.city,
        countryCode: airport.countryCode,
        elevationFt: airport.elevationFt,
        maxRunwayFt: resolvedMaxRunwayFt,
        displayTier: airport.displayTier,
        openedYear: airport.openedYear,
        closedYear: airport.closedYear,
      };
    }

    return {
      id: airport.id,
      lat: airport.lat,
      lon: airport.lon,
      active,
      minConnectionMinutes,
      transferFrictionMinutes,
    };
  });

  const bridgesMeta: Record<string, GroundBridgeDisplayMeta> = {};
  const resolvedBridges: GroundBridge[] = worldSeed.bridges.map((bridge) => {
    const key = bridgeCompositeKey(bridge.regionId, bridge.airportId);
    const hist = timelineFold.bridges.get(key) ?? IDENTITY_BRIDGE_TIMELINE;
    const mod = modifierFold.bridges.get(key) ?? IDENTITY_BRIDGE_MOD;
    const delta: GroundBridgeDelta | undefined = getSafeRecordEntry(campaignDelta.bridges, key);

    const travelStructural = computeStructuralMin(
      bridge.travelMinutes,
      hist.travelMinutes,
      delta?.travelMinutes,
    );
    const travelMinutes = Math.max(
      1,
      travelStructural * mod.travelMinutes.mul + mod.travelMinutes.add,
    );

    const transitStructural = computeStructuralMin(
      bridge.transitCost,
      hist.transitCost,
      delta?.transitCost,
    );
    const transitCost = Math.max(0, transitStructural * mod.transitCost.mul + mod.transitCost.add);

    const accessType = delta?.accessType ?? bridge.accessType;
    if (!isForbiddenKey(key)) {
      bridgesMeta[key] = {
        id: key,
        regionId: bridge.regionId,
        airportId: bridge.airportId,
        accessType,
      };
    }

    return {
      regionId: bridge.regionId,
      airportId: bridge.airportId,
      travelMinutes,
      transitCost,
    };
  });

  const resolvedAffinities: RegionAffinity[] = worldSeed.affinities.map((affinity) => {
    const key = affinityCompositeKey(affinity.regionAId, affinity.regionBId);
    const hist = timelineFold.affinities.get(key) ?? IDENTITY_AFFINITY_TIMELINE;
    const modMul = modifierFold.affinityMuls.get(key) ?? 1;
    const delta: AffinityDelta | undefined = getSafeRecordEntry(campaignDelta.affinities, key);

    const affinityMultiplier = Math.max(
      0.05,
      affinity.affinityMultiplier * hist.mul * (delta?.affinityMultiplierMul ?? 1) * modMul,
    );

    const railCompetitionFactor = resolveOptionalAffinityField(
      affinity.railCompetitionFactor,
      hist.railCompetitionFactor,
      delta?.railCompetitionFactor,
    );
    const oneWayShareOverride = resolveOptionalAffinityField(
      affinity.oneWayShareOverride,
      hist.oneWayShareOverride,
      delta?.oneWayShareOverride,
    );

    return {
      regionAId: affinity.regionAId,
      regionBId: affinity.regionBId,
      affinityMultiplier,
      ...(railCompetitionFactor !== null ? { railCompetitionFactor } : {}),
      ...(oneWayShareOverride !== null ? { oneWayShareOverride } : {}),
    };
  });

  const airlinesMeta: Record<string, AirlineDisplayMeta> = {};
  for (const airline of scenarioSeed.airlines) {
    if (!isForbiddenKey(airline.id)) {
      airlinesMeta[airline.id] = { ...airline };
    }
  }

  const manufacturersById: Record<string, ManufacturerSeed> = {};
  for (const manufacturer of worldSeed.manufacturers) {
    if (!isForbiddenKey(manufacturer.id)) {
      manufacturersById[manufacturer.id] = { ...manufacturer };
    }
  }

  const aircraftModelsById: Record<string, AircraftModelSeed> = {};
  for (const model of worldSeed.aircraftModels) {
    if (!isForbiddenKey(model.id)) {
      aircraftModelsById[model.id] = {
        ...model,
        certifications: [...model.certifications],
      };
    }
  }

  return {
    asOf: worldSeed.asOf,
    datasetVersion: worldSeed.datasetVersion,
    scenarioId: scenarioSeed.id,
    startYear: scenarioSeed.startYear,
    startMonthIndex: scenarioSeed.startMonthIndex,
    playerAirlineId: scenarioSeed.playerAirlineId,
    demandInput: {
      regions: resolvedRegions,
      affinities: resolvedAffinities,
      airports: resolvedAirports,
      groundBridges: resolvedBridges,
      flightEdges: scenarioSeed.flightEdges.map((edge) => ({
        ...edge,
        cabins: edge.cabins.map((offer) => ({ ...offer })),
      })),
      brandMemories: scenarioSeed.brandMemories.map((memory) => ({ ...memory })),
      alliances: scenarioSeed.alliances.map((alliance) => ({
        ...alliance,
        airlineIds: [...alliance.airlineIds],
      })),
      eraConfig: { ...scenarioSeed.eraConfig },
    },
    airportsMeta,
    regionsMeta,
    bridgesMeta,
    airlinesMeta,
    manufacturersById,
    aircraftModelsById,
    previewBaseline: { ...scenarioSeed.previewBaseline },
    warnings,
  };
}
