import { z } from 'zod';
import {
  CABIN_RANK,
  COMPOSITE_KEY_PATTERN,
  COUNTRY_CODE_PATTERN,
  ENTITY_ID_PATTERN,
  FORBIDDEN_RECORD_KEYS,
  compareUtf16,
} from '@/engine';
import type {
  AccessType,
  AffinitySeed,
  AircraftModelSeed,
  AircraftRole,
  AirlineDisplayMeta,
  AirportSeed,
  AllianceGroup,
  AttributionEntry,
  CabinClass,
  CabinOffer,
  DisplayTier,
  EraConfig,
  FlightEdge,
  GroundBridgeSeed,
  ManufacturerSeed,
  PreviewKpiBaseline,
  RegionalBrandMemory,
  RegionSeed,
  RegulatoryAuthority,
  ScenarioSeed,
  TimelineEvent,
  WorldSeed,
} from '@/engine';
import {
  TABULAR_SCHEMA_VERSION,
  decodeTable,
  encodeTable,
  type DataResult,
  type TabularFile,
} from '@/data/tabular';

export interface WorldFileMap {
  readonly regions: string;
  readonly airports: string;
  readonly bridges: string;
  readonly affinities: string;
  readonly timeline: string;
  readonly manufacturers: string;
  readonly aircraftModels: string;
}

export interface ScenarioFileMap {
  readonly scenario: string;
  readonly airlines: string;
  readonly flightEdges: string;
  readonly flightCabins: string;
  readonly brandMemories: string;
}

export interface DatasetManifest {
  readonly schemaVersion: typeof TABULAR_SCHEMA_VERSION;
  readonly datasetVersion: string;
  readonly asOf: string;
  readonly baseYear: number;
  readonly defaultScenarioId: string;
  readonly attributions: readonly AttributionEntry[];
  readonly worldFiles: WorldFileMap;
  readonly scenarios: Readonly<Record<string, ScenarioFileMap>>;
}

export interface RawWorldFiles {
  readonly regions: unknown;
  readonly airports: unknown;
  readonly bridges: unknown;
  readonly affinities: unknown;
  readonly timeline: unknown;
  readonly manufacturers: unknown;
  readonly aircraftModels: unknown;
}

export interface RawScenarioFiles {
  readonly scenario: unknown;
  readonly airlines: unknown;
  readonly flightEdges: unknown;
  readonly flightCabins: unknown;
  readonly brandMemories: unknown;
}

export interface RawDatasetFiles {
  readonly manifest: unknown;
  readonly world: RawWorldFiles;
  readonly scenario: RawScenarioFiles;
}

export interface WorldSeedMeta {
  readonly datasetVersion: string;
  readonly asOf: string;
  readonly baseYear: number;
}

export interface LoadedWorldDataset {
  readonly manifest: DatasetManifest;
  readonly worldSeed: WorldSeed;
  readonly scenarioSeed: ScenarioSeed;
}

export interface EncodedWorldFiles {
  readonly regions: TabularFile;
  readonly airports: TabularFile;
  readonly bridges: TabularFile;
  readonly affinities: TabularFile;
  readonly timeline: TabularFile;
  readonly manufacturers: TabularFile;
  readonly aircraftModels: TabularFile;
}

export interface EncodedScenarioSingleton {
  readonly schemaVersion: typeof TABULAR_SCHEMA_VERSION;
  readonly id: string;
  readonly name: string;
  readonly startYear: number;
  readonly startMonthIndex: number;
  readonly playerAirlineId: string;
  readonly eraConfig: Partial<EraConfig>;
  readonly alliances: readonly AllianceGroup[];
  readonly previewBaseline: PreviewKpiBaseline;
}

export interface EncodedScenarioFiles {
  readonly scenario: EncodedScenarioSingleton;
  readonly airlines: TabularFile;
  readonly flightEdges: TabularFile;
  readonly flightCabins: TabularFile;
  readonly brandMemories: TabularFile;
}

const REGION_COLUMNS = [
  'id',
  'name',
  'countryCode',
  'lat',
  'lon',
  'population',
  'gdpPerCapita',
  'tourismAppeal',
  'businessIndex',
  'seasonalityBase',
  'seasonalityProfile',
  'landmassId',
  'languageGroup',
] as const;

const AIRPORT_COLUMNS = [
  'id',
  'iata',
  'icao',
  'name',
  'city',
  'countryCode',
  'lat',
  'lon',
  'elevationFt',
  'maxRunwayFt',
  'displayTier',
  'active',
  'minConnectionMinutes',
  'transferFrictionMinutes',
  'openedYear',
  'closedYear',
] as const;

const BRIDGE_COLUMNS = [
  'regionId',
  'airportId',
  'travelMinutes',
  'transitCost',
  'accessType',
] as const;

const AFFINITY_COLUMNS = [
  'regionAId',
  'regionBId',
  'affinityMultiplier',
  'railCompetitionFactor',
  'oneWayShareOverride',
] as const;

const TIMELINE_COLUMNS = [
  'id',
  'year',
  'monthIndex',
  'targetType',
  'targetId',
  'field',
  'op',
  'value',
] as const;

const MANUFACTURER_COLUMNS = ['id', 'name', 'countryCode', 'foundedYear', 'closedYear'] as const;

const AIRCRAFT_MODEL_COLUMNS = [
  'id',
  'manufacturerId',
  'family',
  'name',
  'role',
  'launchYear',
  'endOfProductionYear',
  'cruiseSpeedKts',
  'rangeKm',
  'minRunwayFt',
  'certifications',
  'cabinLengthIn',
  'cabinWidthIn',
  'aisleCount',
  'aisleWidthIn',
  'galleyLavLengthIn',
  'maxExitLimit',
  'bellyCargoTons',
  'totalCargoTons',
  'listPrice',
  'fuelBurnPerHour',
  'baseMaintenancePerTurn',
  'baseMaintenancePerFlightHour',
  'expectedLifespanTurns',
  'baseLeadTurns',
  'monthlyProductionRate',
] as const;

const AIRLINE_COLUMNS = ['id', 'name', 'iataCode', 'colorHex'] as const;

const FLIGHT_EDGE_COLUMNS = [
  'id',
  'airlineId',
  'originAirportId',
  'destinationAirportId',
  'frequencyPerTurn',
  'flightMinutes',
  'reliability',
  'groundQuality',
] as const;

const FLIGHT_CABIN_COLUMNS = ['flightEdgeId', 'cabin', 'seatsOffered', 'fare', 'quality'] as const;

const BRAND_MEMORY_COLUMNS = [
  'airlineId',
  'regionId',
  'awareness',
  'reputation',
  'ffpLockIn',
] as const;

const IATA_AIRPORT_PATTERN = /^[A-Z]{3}$/;
const ICAO_AIRPORT_PATTERN = /^[A-Z0-9]{4}$/;
const IATA_AIRLINE_PATTERN = /^[A-Z0-9]{2}$/;
const COLOR_HEX_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const URI_SCHEME_PATTERN = /^[A-Za-z][A-Za-z0-9+.-]*:/;

function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_RECORD_KEYS.includes(key);
}

function hasForbiddenOwnKey(record: Record<string, unknown>): boolean {
  for (const key of FORBIDDEN_RECORD_KEYS) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      return true;
    }
  }
  return false;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isValidRelativeDataPath(value: string): boolean {
  if (value.trim().length === 0 || value !== value.trim()) {
    return false;
  }
  if (
    value.startsWith('/') ||
    value.includes('\\') ||
    value.includes('\0') ||
    value.includes('?') ||
    value.includes('#')
  ) {
    return false;
  }
  if (URI_SCHEME_PATTERN.test(value) || value.includes(':')) {
    return false;
  }
  if (value === 'data' || value.startsWith('data/')) {
    return false;
  }
  const segments = value.split('/');
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      return false;
    }
  }
  return true;
}

function splitCompositeKey(key: string): readonly [string, string] | null {
  if (!COMPOSITE_KEY_PATTERN.test(key)) {
    return null;
  }
  const separatorIndex = key.indexOf('|');
  if (separatorIndex <= 0 || separatorIndex === key.length - 1) {
    return null;
  }
  const left = key.slice(0, separatorIndex);
  const right = key.slice(separatorIndex + 1);
  if (isForbiddenKey(left) || isForbiddenKey(right)) {
    return null;
  }
  return [left, right];
}

function formatBridgeKey(regionId: string, airportId: string): string {
  return `${regionId}|${airportId}`;
}

function formatAffinityKey(regionAId: string, regionBId: string): string {
  return `${regionAId}|${regionBId}`;
}

function formatTimelineKey(year: number, monthIndex: number, id: string): string {
  const yearToken = year < 0 ? `-${String(-year).padStart(4, '0')}` : String(year).padStart(4, '0');
  const monthToken = String(monthIndex).padStart(2, '0');
  return `${yearToken}|${monthToken}|${id}`;
}

function formatColorHex(value: number): DataResult<string> {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffff) {
    return { ok: false, message: 'Airline color value is out of range.' };
  }
  return { ok: true, value: `#${value.toString(16).padStart(6, '0').toUpperCase()}` };
}

function parseColorHex(hex: string): number {
  return Number.parseInt(hex.slice(1), 16);
}

function parseRegulatoryAuthority(token: string): RegulatoryAuthority | null {
  switch (token) {
    case 'FAA':
    case 'EASA':
    case 'CAAC':
    case 'ANAC':
    case 'UK_CAA':
    case 'JCAB':
    case 'DEFAULT':
      return token;
    default:
      return null;
  }
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function normalizeCertifications(
  tokens: readonly string[],
): DataResult<readonly RegulatoryAuthority[]> {
  if (tokens.length === 0) {
    return {
      ok: false,
      message: 'Aircraft model must list at least one regulatory certification.',
    };
  }
  const seen = new Set<RegulatoryAuthority>();
  const normalized: RegulatoryAuthority[] = [];
  for (const token of tokens) {
    const authority = parseRegulatoryAuthority(token);
    if (authority === null) {
      return {
        ok: false,
        message: 'Aircraft model contains an unsupported regulatory certification.',
      };
    }
    if (seen.has(authority)) {
      return {
        ok: false,
        message: 'Aircraft model contains duplicate regulatory certifications.',
      };
    }
    seen.add(authority);
    normalized.push(authority);
  }
  normalized.sort(compareUtf16);
  return { ok: true, value: normalized };
}

function parseCertifications(raw: string): DataResult<readonly RegulatoryAuthority[]> {
  if (raw.length === 0) {
    return {
      ok: false,
      message: 'Aircraft model must list at least one regulatory certification.',
    };
  }
  return normalizeCertifications(raw.split('|'));
}

function serializeCertifications(
  certifications: readonly RegulatoryAuthority[],
): DataResult<string> {
  const normalized = normalizeCertifications(certifications);
  if (!normalized.ok) {
    return normalized;
  }
  return { ok: true, value: normalized.value.join('|') };
}

function validateAircraftModelInvariants(
  model: Readonly<Omit<AircraftModelSeed, 'certifications'>>,
): DataResult<true> {
  if (model.endOfProductionYear !== null && model.endOfProductionYear < model.launchYear) {
    return { ok: false, message: 'Aircraft model production years are invalid.' };
  }
  switch (model.role) {
    case 'freighter':
      if (
        model.maxExitLimit !== 0 ||
        model.aisleCount !== 0 ||
        model.bellyCargoTons !== 0 ||
        model.totalCargoTons <= 0
      ) {
        return {
          ok: false,
          message: 'Freighter aircraft model geometry or cargo configuration is invalid.',
        };
      }
      return { ok: true, value: true };
    case 'passenger':
      if (
        model.maxExitLimit < 1 ||
        model.cabinLengthIn <= model.galleyLavLengthIn ||
        model.cabinWidthIn <= model.aisleCount * model.aisleWidthIn ||
        model.totalCargoTons !== model.bellyCargoTons
      ) {
        return {
          ok: false,
          message: 'Passenger aircraft model geometry or cargo configuration is invalid.',
        };
      }
      return { ok: true, value: true };
    case 'combi':
      if (
        model.maxExitLimit < 1 ||
        model.cabinLengthIn <= model.galleyLavLengthIn ||
        model.cabinWidthIn <= model.aisleCount * model.aisleWidthIn ||
        model.totalCargoTons < model.bellyCargoTons ||
        model.totalCargoTons <= 0
      ) {
        return {
          ok: false,
          message: 'Combi aircraft model geometry or cargo configuration is invalid.',
        };
      }
      return { ok: true, value: true };
  }
}

const nonEmptyStringSchema = z.string().refine((value) => value.trim().length > 0);

const entityIdSchema = z
  .string()
  .regex(ENTITY_ID_PATTERN)
  .refine((value) => !isForbiddenKey(value));

const countryCodeSchema = z.string().regex(COUNTRY_CODE_PATTERN);

const relativeDataPathSchema = z.string().refine(isValidRelativeDataPath);

const unitIntervalSchema = z.number().min(0).max(1);

const displayTierSchema: z.ZodType<DisplayTier> = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]);

const accessTypeSchema: z.ZodType<AccessType> = z.enum(['urban', 'metro', 'regional', 'rail']);

const cabinClassSchema: z.ZodType<CabinClass> = z.enum([
  'economy',
  'premium_economy',
  'business',
  'first',
]);

function plainStrictObject<T extends z.ZodType>(schema: T): z.ZodType<z.output<T>> {
  return z.custom<unknown>(isPlainRecord).pipe(schema);
}

const attributionEntrySchema: z.ZodType<AttributionEntry> = plainStrictObject(
  z.strictObject({
    id: entityIdSchema,
    title: nonEmptyStringSchema,
    source: nonEmptyStringSchema,
    license: nonEmptyStringSchema,
    summary: nonEmptyStringSchema,
  }),
);

const worldFileMapSchema: z.ZodType<WorldFileMap> = plainStrictObject(
  z.strictObject({
    regions: relativeDataPathSchema,
    airports: relativeDataPathSchema,
    bridges: relativeDataPathSchema,
    affinities: relativeDataPathSchema,
    timeline: relativeDataPathSchema,
    manufacturers: relativeDataPathSchema,
    aircraftModels: relativeDataPathSchema,
  }),
);

const scenarioFileMapSchema: z.ZodType<ScenarioFileMap> = plainStrictObject(
  z.strictObject({
    scenario: relativeDataPathSchema,
    airlines: relativeDataPathSchema,
    flightEdges: relativeDataPathSchema,
    flightCabins: relativeDataPathSchema,
    brandMemories: relativeDataPathSchema,
  }),
);

const scenariosMapSchema: z.ZodType<Readonly<Record<string, ScenarioFileMap>>> = z
  .unknown()
  .superRefine((raw, ctx) => {
    if (!isPlainRecord(raw)) {
      ctx.addIssue({ code: 'custom', message: 'Expected scenarios map.' });
      return;
    }
    if (hasForbiddenOwnKey(raw)) {
      ctx.addIssue({ code: 'custom', message: 'Forbidden scenario key.' });
      return;
    }
    const keys = Object.keys(raw);
    if (keys.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'Scenarios map must not be empty.' });
      return;
    }
    for (const key of keys) {
      if (!entityIdSchema.safeParse(key).success) {
        ctx.addIssue({ code: 'custom', message: 'Invalid scenario identifier.' });
        return;
      }
    }
  })
  .pipe(z.record(entityIdSchema, scenarioFileMapSchema));

const manifestSchema: z.ZodType<DatasetManifest> = plainStrictObject(
  z.strictObject({
    schemaVersion: z.literal(TABULAR_SCHEMA_VERSION),
    datasetVersion: nonEmptyStringSchema,
    asOf: nonEmptyStringSchema,
    baseYear: z.number().int(),
    defaultScenarioId: entityIdSchema,
    attributions: z.array(attributionEntrySchema),
    worldFiles: worldFileMapSchema,
    scenarios: scenariosMapSchema,
  }),
);

const regionColumnsSchema = {
  id: entityIdSchema,
  name: nonEmptyStringSchema,
  countryCode: countryCodeSchema,
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  population: z.number().int().min(1),
  gdpPerCapita: z.number().gt(0),
  tourismAppeal: unitIntervalSchema,
  businessIndex: unitIntervalSchema,
  seasonalityBase: z.number().gt(0),
  seasonalityProfile: z.literal('auto'),
  landmassId: entityIdSchema,
  languageGroup: entityIdSchema,
};

const airportColumnsSchema = {
  id: entityIdSchema,
  iata: z.string().regex(IATA_AIRPORT_PATTERN).nullable(),
  icao: z.string().regex(ICAO_AIRPORT_PATTERN).nullable(),
  name: nonEmptyStringSchema,
  city: nonEmptyStringSchema,
  countryCode: countryCodeSchema,
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  elevationFt: z.number().int().nullable(),
  maxRunwayFt: z.number().int().min(1).nullable(),
  displayTier: displayTierSchema,
  active: z.boolean(),
  minConnectionMinutes: z.number().int().min(1),
  transferFrictionMinutes: z.number().min(0),
  openedYear: z.number().int().nullable(),
  closedYear: z.number().int().nullable(),
};

const bridgeColumnsSchema = {
  regionId: entityIdSchema,
  airportId: entityIdSchema,
  travelMinutes: z.number().min(1),
  transitCost: z.number().min(0),
  accessType: accessTypeSchema.nullable(),
};

const affinityColumnsSchema = {
  regionAId: entityIdSchema,
  regionBId: entityIdSchema,
  affinityMultiplier: z.number().gt(0),
  railCompetitionFactor: unitIntervalSchema.nullable(),
  oneWayShareOverride: unitIntervalSchema.nullable(),
};

const timelineColumnsSchema = {
  id: entityIdSchema,
  year: z.number().int(),
  monthIndex: z.number().int().min(0).max(11),
  targetType: z.enum(['region', 'airport', 'bridge', 'affinity']),
  targetId: z.string(),
  field: z.string(),
  op: z.enum(['mul', 'add', 'floor', 'ceil', 'set', 'lifecycle']),
  value: z.union([z.number(), z.boolean(), z.null()]),
};

const aircraftRoleSchema: z.ZodType<AircraftRole> = z.enum(['passenger', 'freighter', 'combi']);

const aisleCountSchema: z.ZodType<0 | 1 | 2> = z.union([z.literal(0), z.literal(1), z.literal(2)]);

const manufacturerColumnsSchema = {
  id: entityIdSchema,
  name: nonEmptyStringSchema,
  countryCode: countryCodeSchema,
  foundedYear: z.number().int().min(1850).max(2200),
  closedYear: z.number().int().min(1850).max(2200).nullable(),
};

const aircraftModelColumnsSchema = {
  id: entityIdSchema,
  manufacturerId: entityIdSchema,
  family: nonEmptyStringSchema,
  name: nonEmptyStringSchema,
  role: aircraftRoleSchema,
  launchYear: z.number().int().min(1900).max(2200),
  endOfProductionYear: z.number().int().min(1900).max(2200).nullable(),
  cruiseSpeedKts: z.number().gt(0),
  rangeKm: z.number().gt(0),
  minRunwayFt: z.number().int().min(1),
  certifications: nonEmptyStringSchema,
  cabinLengthIn: z.number().min(0),
  cabinWidthIn: z.number().min(0),
  aisleCount: aisleCountSchema,
  aisleWidthIn: z.number().min(0),
  galleyLavLengthIn: z.number().min(0),
  maxExitLimit: z.number().int().min(0),
  bellyCargoTons: z.number().min(0),
  totalCargoTons: z.number().min(0),
  listPrice: z.number().gt(0),
  fuelBurnPerHour: z.number().gt(0),
  baseMaintenancePerTurn: z.number().min(0),
  baseMaintenancePerFlightHour: z.number().min(0),
  expectedLifespanTurns: z.number().int().min(1),
  baseLeadTurns: z.number().int().min(1),
  monthlyProductionRate: z.number().gt(0),
};

const airlineColumnsSchema = {
  id: entityIdSchema,
  name: nonEmptyStringSchema,
  iataCode: z.string().regex(IATA_AIRLINE_PATTERN),
  colorHex: z.string().regex(COLOR_HEX_PATTERN),
};

const flightEdgeColumnsSchema = {
  id: entityIdSchema,
  airlineId: entityIdSchema,
  originAirportId: entityIdSchema,
  destinationAirportId: entityIdSchema,
  frequencyPerTurn: z.number().gt(0),
  flightMinutes: z.number().gt(0),
  reliability: unitIntervalSchema,
  groundQuality: unitIntervalSchema,
};

const flightCabinColumnsSchema = {
  flightEdgeId: entityIdSchema,
  cabin: cabinClassSchema,
  seatsOffered: z.number().int().min(1),
  fare: z.number().gt(0),
  quality: unitIntervalSchema,
};

const brandMemoryColumnsSchema = {
  airlineId: entityIdSchema,
  regionId: entityIdSchema,
  awareness: unitIntervalSchema,
  reputation: unitIntervalSchema,
  ffpLockIn: unitIntervalSchema,
};

const eraConfigSchema = plainStrictObject(
  z
    .strictObject({
      maxStops: z.union([z.literal(1), z.literal(2)]).optional(),
      ultraRemoteDistanceKm: z.number().gt(0).optional(),
      maxCircuityRatio: z.number().min(1).optional(),
      maxElapsedTimeRatio: z.number().min(1).optional(),
      otaAwarenessFloorBudget: unitIntervalSchema.optional(),
      otaAwarenessFloorLeisure: unitIntervalSchema.optional(),
      hsrMaxDistanceKm: z.number().min(0).optional(),
      hsrCompetitiveness: unitIntervalSchema.optional(),
      minShareCutoff: unitIntervalSchema.optional(),
      maxSpilloverIterations: z.number().int().min(1).optional(),
      spilloverResidualThreshold: z.number().min(0).optional(),
    })
    .transform((parsed): Partial<EraConfig> => {
      const result: {
        maxStops?: 1 | 2;
        ultraRemoteDistanceKm?: number;
        maxCircuityRatio?: number;
        maxElapsedTimeRatio?: number;
        otaAwarenessFloorBudget?: number;
        otaAwarenessFloorLeisure?: number;
        hsrMaxDistanceKm?: number;
        hsrCompetitiveness?: number;
        minShareCutoff?: number;
        maxSpilloverIterations?: number;
        spilloverResidualThreshold?: number;
      } = {};
      if (parsed.maxStops !== undefined) {
        result.maxStops = parsed.maxStops;
      }
      if (parsed.ultraRemoteDistanceKm !== undefined) {
        result.ultraRemoteDistanceKm = parsed.ultraRemoteDistanceKm;
      }
      if (parsed.maxCircuityRatio !== undefined) {
        result.maxCircuityRatio = parsed.maxCircuityRatio;
      }
      if (parsed.maxElapsedTimeRatio !== undefined) {
        result.maxElapsedTimeRatio = parsed.maxElapsedTimeRatio;
      }
      if (parsed.otaAwarenessFloorBudget !== undefined) {
        result.otaAwarenessFloorBudget = parsed.otaAwarenessFloorBudget;
      }
      if (parsed.otaAwarenessFloorLeisure !== undefined) {
        result.otaAwarenessFloorLeisure = parsed.otaAwarenessFloorLeisure;
      }
      if (parsed.hsrMaxDistanceKm !== undefined) {
        result.hsrMaxDistanceKm = parsed.hsrMaxDistanceKm;
      }
      if (parsed.hsrCompetitiveness !== undefined) {
        result.hsrCompetitiveness = parsed.hsrCompetitiveness;
      }
      if (parsed.minShareCutoff !== undefined) {
        result.minShareCutoff = parsed.minShareCutoff;
      }
      if (parsed.maxSpilloverIterations !== undefined) {
        result.maxSpilloverIterations = parsed.maxSpilloverIterations;
      }
      if (parsed.spilloverResidualThreshold !== undefined) {
        result.spilloverResidualThreshold = parsed.spilloverResidualThreshold;
      }
      return result;
    }),
);

const allianceGroupSchema: z.ZodType<AllianceGroup> = plainStrictObject(
  z.strictObject({
    id: entityIdSchema,
    airlineIds: z.array(entityIdSchema).min(1),
  }),
);

const previewBaselineSchema: z.ZodType<PreviewKpiBaseline> = plainStrictObject(
  z.strictObject({
    cash: z.number(),
    profitLoss: z.number(),
    debt: z.number(),
    cargoTons: z.number().min(0),
  }),
);

const scenarioSingletonSchema: z.ZodType<EncodedScenarioSingleton> = plainStrictObject(
  z.strictObject({
    schemaVersion: z.literal(TABULAR_SCHEMA_VERSION),
    id: entityIdSchema,
    name: nonEmptyStringSchema,
    startYear: z.number().int().min(1900).max(2200),
    startMonthIndex: z.number().int().min(0).max(11),
    playerAirlineId: entityIdSchema,
    eraConfig: eraConfigSchema,
    alliances: z.array(allianceGroupSchema),
    previewBaseline: previewBaselineSchema,
  }),
);

interface RawTimelineRow {
  readonly id: string;
  readonly year: number;
  readonly monthIndex: number;
  readonly targetType: 'region' | 'airport' | 'bridge' | 'affinity';
  readonly targetId: string;
  readonly field: string;
  readonly op: 'mul' | 'add' | 'floor' | 'ceil' | 'set' | 'lifecycle';
  readonly value: number | boolean | null;
}

function parseTimelineEvent(row: RawTimelineRow): DataResult<TimelineEvent> {
  const base = {
    id: row.id,
    year: row.year,
    monthIndex: row.monthIndex,
    targetId: row.targetId,
  };
  switch (row.targetType) {
    case 'region': {
      if (!ENTITY_ID_PATTERN.test(row.targetId) || isForbiddenKey(row.targetId)) {
        return { ok: false, message: 'World timeline references an invalid region identifier.' };
      }
      if (row.op !== 'mul' && row.op !== 'add') {
        return { ok: false, message: 'World timeline contains an unsupported region operation.' };
      }
      if (typeof row.value !== 'number') {
        return { ok: false, message: 'World timeline region adjustment must be numeric.' };
      }
      if (row.field === 'population' || row.field === 'gdpPerCapita') {
        if (row.op === 'mul' && row.value <= 0) {
          return {
            ok: false,
            message: 'World timeline region multiplier must be greater than zero.',
          };
        }
        return {
          ok: true,
          value: { ...base, targetType: 'region', field: row.field, op: row.op, value: row.value },
        };
      }
      if (row.field === 'tourismAppeal' || row.field === 'businessIndex') {
        if (row.op === 'mul' && row.value < 0) {
          return { ok: false, message: 'World timeline region multiplier cannot be negative.' };
        }
        return {
          ok: true,
          value: { ...base, targetType: 'region', field: row.field, op: row.op, value: row.value },
        };
      }
      return { ok: false, message: 'World timeline contains an unsupported region field.' };
    }
    case 'airport': {
      if (!ENTITY_ID_PATTERN.test(row.targetId) || isForbiddenKey(row.targetId)) {
        return { ok: false, message: 'World timeline references an invalid airport identifier.' };
      }
      if (row.field === 'maxRunwayFt') {
        if (row.op !== 'floor' || typeof row.value !== 'number') {
          return { ok: false, message: 'World timeline airport runway update is invalid.' };
        }
        if (!Number.isInteger(row.value) || row.value < 1) {
          return { ok: false, message: 'World timeline airport runway length is invalid.' };
        }
        return {
          ok: true,
          value: {
            ...base,
            targetType: 'airport',
            field: 'maxRunwayFt',
            op: 'floor',
            value: row.value,
          },
        };
      }
      if (row.field === 'minConnectionMinutes') {
        if (row.op !== 'ceil' || typeof row.value !== 'number') {
          return { ok: false, message: 'World timeline airport connection update is invalid.' };
        }
        if (!Number.isInteger(row.value) || row.value < 1) {
          return { ok: false, message: 'World timeline airport connection time is invalid.' };
        }
        return {
          ok: true,
          value: {
            ...base,
            targetType: 'airport',
            field: 'minConnectionMinutes',
            op: 'ceil',
            value: row.value,
          },
        };
      }
      if (row.field === 'transferFrictionMinutes') {
        if (row.op !== 'ceil' || typeof row.value !== 'number' || row.value < 0) {
          return { ok: false, message: 'World timeline airport friction update is invalid.' };
        }
        return {
          ok: true,
          value: {
            ...base,
            targetType: 'airport',
            field: 'transferFrictionMinutes',
            op: 'ceil',
            value: row.value,
          },
        };
      }
      if (row.field === 'active') {
        if (row.op !== 'lifecycle' || typeof row.value !== 'boolean') {
          return { ok: false, message: 'World timeline airport lifecycle update is invalid.' };
        }
        return {
          ok: true,
          value: {
            ...base,
            targetType: 'airport',
            field: 'active',
            op: 'lifecycle',
            value: row.value,
          },
        };
      }
      return { ok: false, message: 'World timeline contains an unsupported airport field.' };
    }
    case 'bridge': {
      if (splitCompositeKey(row.targetId) === null) {
        return { ok: false, message: 'World timeline references an invalid bridge identifier.' };
      }
      if (row.op !== 'ceil' || typeof row.value !== 'number') {
        return { ok: false, message: 'World timeline bridge update is invalid.' };
      }
      if (row.field === 'travelMinutes') {
        if (row.value < 1) {
          return { ok: false, message: 'World timeline bridge travel time is invalid.' };
        }
        return {
          ok: true,
          value: {
            ...base,
            targetType: 'bridge',
            field: 'travelMinutes',
            op: 'ceil',
            value: row.value,
          },
        };
      }
      if (row.field === 'transitCost') {
        if (row.value < 0) {
          return { ok: false, message: 'World timeline bridge transit cost is invalid.' };
        }
        return {
          ok: true,
          value: {
            ...base,
            targetType: 'bridge',
            field: 'transitCost',
            op: 'ceil',
            value: row.value,
          },
        };
      }
      return { ok: false, message: 'World timeline contains an unsupported bridge field.' };
    }
    case 'affinity': {
      const pair = splitCompositeKey(row.targetId);
      if (pair === null || compareUtf16(pair[0], pair[1]) >= 0) {
        return { ok: false, message: 'World timeline references an invalid affinity identifier.' };
      }
      if (row.field === 'affinityMultiplier') {
        if (row.op !== 'mul' || typeof row.value !== 'number' || row.value <= 0) {
          return { ok: false, message: 'World timeline affinity multiplier update is invalid.' };
        }
        return {
          ok: true,
          value: {
            ...base,
            targetType: 'affinity',
            field: 'affinityMultiplier',
            op: 'mul',
            value: row.value,
          },
        };
      }
      if (row.field === 'railCompetitionFactor' || row.field === 'oneWayShareOverride') {
        if (row.op !== 'set') {
          return { ok: false, message: 'World timeline affinity override operation is invalid.' };
        }
        if (
          row.value !== null &&
          (typeof row.value !== 'number' || row.value < 0 || row.value > 1)
        ) {
          return { ok: false, message: 'World timeline affinity override value is invalid.' };
        }
        return {
          ok: true,
          value: {
            ...base,
            targetType: 'affinity',
            field: row.field,
            op: 'set',
            value: row.value,
          },
        };
      }
      return { ok: false, message: 'World timeline contains an unsupported affinity field.' };
    }
  }
}

export function decodeManifest(raw: unknown): DataResult<DatasetManifest> {
  const result = manifestSchema.safeParse(raw);
  if (!result.success) {
    return { ok: false, message: 'World dataset manifest is invalid.' };
  }
  const manifest = result.data;
  if (
    isForbiddenKey(manifest.defaultScenarioId) ||
    !Object.prototype.hasOwnProperty.call(manifest.scenarios, manifest.defaultScenarioId)
  ) {
    return { ok: false, message: 'World dataset default scenario could not be found.' };
  }
  return { ok: true, value: manifest };
}

export function decodeWorldSeed(
  rawWorld: RawWorldFiles,
  meta: WorldSeedMeta,
): DataResult<WorldSeed> {
  const metaSchema = plainStrictObject(
    z.strictObject({
      datasetVersion: nonEmptyStringSchema,
      asOf: nonEmptyStringSchema,
      baseYear: z.number().int(),
    }),
  );
  if (!metaSchema.safeParse(meta).success) {
    return { ok: false, message: 'World dataset metadata is invalid.' };
  }

  const regionsResult = decodeTable(rawWorld.regions, 'regions', regionColumnsSchema);
  if (!regionsResult.ok) {
    return regionsResult;
  }
  const regionIds = new Set<string>();
  const regions: RegionSeed[] = [];
  for (const row of regionsResult.value) {
    if (regionIds.has(row.id)) {
      return { ok: false, message: 'World data contains duplicate region entries.' };
    }
    regionIds.add(row.id);
    regions.push(row);
  }

  const airportsResult = decodeTable(rawWorld.airports, 'airports', airportColumnsSchema);
  if (!airportsResult.ok) {
    return airportsResult;
  }
  const airportIds = new Set<string>();
  const airports: AirportSeed[] = [];
  for (const row of airportsResult.value) {
    if (airportIds.has(row.id)) {
      return { ok: false, message: 'World data contains duplicate airport entries.' };
    }
    if (row.openedYear !== null && row.closedYear !== null && row.closedYear < row.openedYear) {
      return { ok: false, message: 'Airport operating years are invalid.' };
    }
    airportIds.add(row.id);
    airports.push(row);
  }

  const bridgesResult = decodeTable(rawWorld.bridges, 'bridges', bridgeColumnsSchema);
  if (!bridgesResult.ok) {
    return bridgesResult;
  }
  const bridgeKeys = new Set<string>();
  const bridges: GroundBridgeSeed[] = [];
  for (const row of bridgesResult.value) {
    if (!regionIds.has(row.regionId) || !airportIds.has(row.airportId)) {
      return { ok: false, message: 'Ground bridge references an unknown region or airport.' };
    }
    const key = formatBridgeKey(row.regionId, row.airportId);
    if (bridgeKeys.has(key)) {
      return { ok: false, message: 'World data contains duplicate bridge entries.' };
    }
    bridgeKeys.add(key);
    bridges.push(row);
  }

  const affinitiesResult = decodeTable(rawWorld.affinities, 'affinities', affinityColumnsSchema);
  if (!affinitiesResult.ok) {
    return affinitiesResult;
  }
  const affinityKeys = new Set<string>();
  const affinities: AffinitySeed[] = [];
  for (const row of affinitiesResult.value) {
    if (compareUtf16(row.regionAId, row.regionBId) >= 0) {
      return { ok: false, message: 'Region affinity pair ordering is invalid.' };
    }
    if (!regionIds.has(row.regionAId) || !regionIds.has(row.regionBId)) {
      return { ok: false, message: 'Region affinity references an unknown region.' };
    }
    const key = formatAffinityKey(row.regionAId, row.regionBId);
    if (affinityKeys.has(key)) {
      return { ok: false, message: 'World data contains duplicate affinity entries.' };
    }
    affinityKeys.add(key);
    affinities.push(row);
  }

  const timelineResult = decodeTable(rawWorld.timeline, 'timeline', timelineColumnsSchema);
  if (!timelineResult.ok) {
    return timelineResult;
  }
  const timelineKeys = new Set<string>();
  const timeline: TimelineEvent[] = [];
  for (const row of timelineResult.value) {
    const key = formatTimelineKey(row.year, row.monthIndex, row.id);
    if (timelineKeys.has(key)) {
      return { ok: false, message: 'World timeline contains duplicate event entries.' };
    }
    const parsedEvent = parseTimelineEvent(row);
    if (!parsedEvent.ok) {
      return parsedEvent;
    }
    const event = parsedEvent.value;
    if (event.targetType === 'region' && !regionIds.has(event.targetId)) {
      return { ok: false, message: 'World timeline references an unknown region.' };
    }
    if (event.targetType === 'airport' && !airportIds.has(event.targetId)) {
      return { ok: false, message: 'World timeline references an unknown airport.' };
    }
    if (event.targetType === 'bridge' && !bridgeKeys.has(event.targetId)) {
      return { ok: false, message: 'World timeline references an unknown bridge.' };
    }
    if (event.targetType === 'affinity' && !affinityKeys.has(event.targetId)) {
      return { ok: false, message: 'World timeline references an unknown affinity pair.' };
    }
    timelineKeys.add(key);
    timeline.push(event);
  }

  const manufacturersResult = decodeTable(
    rawWorld.manufacturers,
    'manufacturers',
    manufacturerColumnsSchema,
  );
  if (!manufacturersResult.ok) {
    return manufacturersResult;
  }
  const manufacturerIds = new Set<string>();
  const manufacturers: ManufacturerSeed[] = [];
  for (const row of manufacturersResult.value) {
    if (manufacturerIds.has(row.id)) {
      return { ok: false, message: 'World data contains duplicate manufacturer entries.' };
    }
    if (row.closedYear !== null && row.closedYear < row.foundedYear) {
      return { ok: false, message: 'Manufacturer operating years are invalid.' };
    }
    manufacturerIds.add(row.id);
    manufacturers.push(row);
  }

  const aircraftModelsResult = decodeTable(
    rawWorld.aircraftModels,
    'aircraft_models',
    aircraftModelColumnsSchema,
  );
  if (!aircraftModelsResult.ok) {
    return aircraftModelsResult;
  }
  const aircraftModelIds = new Set<string>();
  const aircraftModels: AircraftModelSeed[] = [];
  for (const row of aircraftModelsResult.value) {
    if (aircraftModelIds.has(row.id)) {
      return { ok: false, message: 'World data contains duplicate aircraft model entries.' };
    }
    if (!manufacturerIds.has(row.manufacturerId)) {
      return { ok: false, message: 'Aircraft model references an unknown manufacturer.' };
    }
    const certificationsResult = parseCertifications(row.certifications);
    if (!certificationsResult.ok) {
      return certificationsResult;
    }
    const invariantResult = validateAircraftModelInvariants(row);
    if (!invariantResult.ok) {
      return invariantResult;
    }
    aircraftModelIds.add(row.id);
    aircraftModels.push({
      id: row.id,
      manufacturerId: row.manufacturerId,
      family: row.family,
      name: row.name,
      role: row.role,
      launchYear: row.launchYear,
      endOfProductionYear: row.endOfProductionYear,
      cruiseSpeedKts: row.cruiseSpeedKts,
      rangeKm: row.rangeKm,
      minRunwayFt: row.minRunwayFt,
      certifications: certificationsResult.value,
      cabinLengthIn: row.cabinLengthIn,
      cabinWidthIn: row.cabinWidthIn,
      aisleCount: row.aisleCount,
      aisleWidthIn: row.aisleWidthIn,
      galleyLavLengthIn: row.galleyLavLengthIn,
      maxExitLimit: row.maxExitLimit,
      bellyCargoTons: row.bellyCargoTons,
      totalCargoTons: row.totalCargoTons,
      listPrice: row.listPrice,
      fuelBurnPerHour: row.fuelBurnPerHour,
      baseMaintenancePerTurn: row.baseMaintenancePerTurn,
      baseMaintenancePerFlightHour: row.baseMaintenancePerFlightHour,
      expectedLifespanTurns: row.expectedLifespanTurns,
      baseLeadTurns: row.baseLeadTurns,
      monthlyProductionRate: row.monthlyProductionRate,
    });
  }

  return {
    ok: true,
    value: {
      datasetVersion: meta.datasetVersion,
      asOf: meta.asOf,
      baseYear: meta.baseYear,
      regions,
      airports,
      bridges,
      affinities,
      timeline,
      manufacturers,
      aircraftModels,
    },
  };
}

export function decodeScenarioSeed(
  rawScenario: RawScenarioFiles,
  worldSeed: WorldSeed,
): DataResult<ScenarioSeed> {
  const scenarioResult = scenarioSingletonSchema.safeParse(rawScenario.scenario);
  if (!scenarioResult.success) {
    return { ok: false, message: 'Scenario configuration is invalid.' };
  }
  const scenario = scenarioResult.data;

  const airlinesResult = decodeTable(rawScenario.airlines, 'airlines', airlineColumnsSchema);
  if (!airlinesResult.ok) {
    return airlinesResult;
  }
  const airlineIds = new Set<string>();
  const airlines: AirlineDisplayMeta[] = [];
  for (const row of airlinesResult.value) {
    if (airlineIds.has(row.id)) {
      return { ok: false, message: 'Scenario data contains duplicate airline entries.' };
    }
    airlineIds.add(row.id);
    airlines.push({
      id: row.id,
      name: row.name,
      iataCode: row.iataCode,
      colorHex: parseColorHex(row.colorHex),
    });
  }

  if (!airlineIds.has(scenario.playerAirlineId)) {
    return { ok: false, message: 'Scenario player airline is missing from the airline table.' };
  }

  const allianceIds = new Set<string>();
  for (const alliance of scenario.alliances) {
    if (allianceIds.has(alliance.id)) {
      return { ok: false, message: 'Scenario data contains duplicate alliance entries.' };
    }
    allianceIds.add(alliance.id);
    for (const memberId of alliance.airlineIds) {
      if (!airlineIds.has(memberId)) {
        return { ok: false, message: 'Scenario alliance references an unknown airline.' };
      }
    }
  }

  const worldAirportIds = new Set(worldSeed.airports.map((airport) => airport.id));
  const worldRegionIds = new Set(worldSeed.regions.map((region) => region.id));

  const edgesResult = decodeTable(rawScenario.flightEdges, 'flight_edges', flightEdgeColumnsSchema);
  if (!edgesResult.ok) {
    return edgesResult;
  }
  const edgeIds = new Set<string>();
  for (const row of edgesResult.value) {
    if (edgeIds.has(row.id)) {
      return { ok: false, message: 'Scenario data contains duplicate flight edge entries.' };
    }
    if (!airlineIds.has(row.airlineId)) {
      return { ok: false, message: 'Flight edge references an unknown airline.' };
    }
    if (row.originAirportId === row.destinationAirportId) {
      return { ok: false, message: 'Flight edge origin and destination must differ.' };
    }
    if (
      !worldAirportIds.has(row.originAirportId) ||
      !worldAirportIds.has(row.destinationAirportId)
    ) {
      return { ok: false, message: 'Flight edge references an unknown airport.' };
    }
    edgeIds.add(row.id);
  }

  const cabinsResult = decodeTable(
    rawScenario.flightCabins,
    'flight_cabins',
    flightCabinColumnsSchema,
  );
  if (!cabinsResult.ok) {
    return cabinsResult;
  }
  const cabinsByEdge = new Map<string, CabinOffer[]>();
  const cabinKeys = new Set<string>();
  for (const row of cabinsResult.value) {
    if (!edgeIds.has(row.flightEdgeId)) {
      return { ok: false, message: 'Flight cabin offer references an unknown flight edge.' };
    }
    const key = `${row.flightEdgeId}|${row.cabin}`;
    if (cabinKeys.has(key)) {
      return { ok: false, message: 'Scenario data contains duplicate flight cabin entries.' };
    }
    cabinKeys.add(key);
    const list = cabinsByEdge.get(row.flightEdgeId) ?? [];
    list.push({
      cabin: row.cabin,
      seatsOffered: row.seatsOffered,
      fare: row.fare,
      quality: row.quality,
    });
    cabinsByEdge.set(row.flightEdgeId, list);
  }

  const flightEdges: FlightEdge[] = [];
  for (const row of edgesResult.value) {
    const edgeCabins = cabinsByEdge.get(row.id);
    if (edgeCabins === undefined || edgeCabins.length === 0) {
      return { ok: false, message: 'Flight edge is missing required cabin offers.' };
    }
    edgeCabins.sort((left, right) => CABIN_RANK[left.cabin] - CABIN_RANK[right.cabin]);
    flightEdges.push({
      id: row.id,
      airlineId: row.airlineId,
      originAirportId: row.originAirportId,
      destinationAirportId: row.destinationAirportId,
      frequencyPerTurn: row.frequencyPerTurn,
      flightMinutes: row.flightMinutes,
      reliability: row.reliability,
      groundQuality: row.groundQuality,
      cabins: edgeCabins,
    });
  }

  const memoriesResult = decodeTable(
    rawScenario.brandMemories,
    'brand_memories',
    brandMemoryColumnsSchema,
  );
  if (!memoriesResult.ok) {
    return memoriesResult;
  }
  const memoryKeys = new Set<string>();
  const brandMemories: RegionalBrandMemory[] = [];
  for (const row of memoriesResult.value) {
    if (!airlineIds.has(row.airlineId)) {
      return { ok: false, message: 'Brand memory references an unknown airline.' };
    }
    if (!worldRegionIds.has(row.regionId)) {
      return { ok: false, message: 'Brand memory references an unknown region.' };
    }
    const key = `${row.airlineId}|${row.regionId}`;
    if (memoryKeys.has(key)) {
      return { ok: false, message: 'Scenario data contains duplicate brand memory entries.' };
    }
    memoryKeys.add(key);
    brandMemories.push(row);
  }

  return {
    ok: true,
    value: {
      id: scenario.id,
      name: scenario.name,
      startYear: scenario.startYear,
      startMonthIndex: scenario.startMonthIndex,
      playerAirlineId: scenario.playerAirlineId,
      eraConfig: scenario.eraConfig,
      alliances: scenario.alliances,
      previewBaseline: scenario.previewBaseline,
      airlines,
      flightEdges,
      brandMemories,
    },
  };
}

export function encodeWorldSeed(worldSeed: WorldSeed): DataResult<EncodedWorldFiles> {
  const sortedRegions = [...worldSeed.regions].sort((left, right) =>
    compareUtf16(left.id, right.id),
  );
  const regionsFile = encodeTable(
    'regions',
    REGION_COLUMNS,
    sortedRegions.map((region) => [
      region.id,
      region.name,
      region.countryCode,
      region.lat,
      region.lon,
      region.population,
      region.gdpPerCapita,
      region.tourismAppeal,
      region.businessIndex,
      region.seasonalityBase,
      region.seasonalityProfile,
      region.landmassId,
      region.languageGroup,
    ]),
  );
  if (!regionsFile.ok) {
    return regionsFile;
  }

  const sortedAirports = [...worldSeed.airports].sort((left, right) =>
    compareUtf16(left.id, right.id),
  );
  const airportsFile = encodeTable(
    'airports',
    AIRPORT_COLUMNS,
    sortedAirports.map((airport) => [
      airport.id,
      airport.iata,
      airport.icao,
      airport.name,
      airport.city,
      airport.countryCode,
      airport.lat,
      airport.lon,
      airport.elevationFt,
      airport.maxRunwayFt,
      airport.displayTier,
      airport.active,
      airport.minConnectionMinutes,
      airport.transferFrictionMinutes,
      airport.openedYear,
      airport.closedYear,
    ]),
  );
  if (!airportsFile.ok) {
    return airportsFile;
  }

  const sortedBridges = [...worldSeed.bridges].sort((left, right) =>
    compareUtf16(
      formatBridgeKey(left.regionId, left.airportId),
      formatBridgeKey(right.regionId, right.airportId),
    ),
  );
  const bridgesFile = encodeTable(
    'bridges',
    BRIDGE_COLUMNS,
    sortedBridges.map((bridge) => [
      bridge.regionId,
      bridge.airportId,
      bridge.travelMinutes,
      bridge.transitCost,
      bridge.accessType,
    ]),
  );
  if (!bridgesFile.ok) {
    return bridgesFile;
  }

  const sortedAffinities = [...worldSeed.affinities].sort((left, right) =>
    compareUtf16(
      formatAffinityKey(left.regionAId, left.regionBId),
      formatAffinityKey(right.regionAId, right.regionBId),
    ),
  );
  const affinitiesFile = encodeTable(
    'affinities',
    AFFINITY_COLUMNS,
    sortedAffinities.map((affinity) => [
      affinity.regionAId,
      affinity.regionBId,
      affinity.affinityMultiplier,
      affinity.railCompetitionFactor,
      affinity.oneWayShareOverride,
    ]),
  );
  if (!affinitiesFile.ok) {
    return affinitiesFile;
  }

  const sortedTimeline = [...worldSeed.timeline].sort((left, right) => {
    if (left.year !== right.year) {
      return left.year - right.year;
    }
    if (left.monthIndex !== right.monthIndex) {
      return left.monthIndex - right.monthIndex;
    }
    return compareUtf16(left.id, right.id);
  });
  const timelineFile = encodeTable(
    'timeline',
    TIMELINE_COLUMNS,
    sortedTimeline.map((event) => [
      event.id,
      event.year,
      event.monthIndex,
      event.targetType,
      event.targetId,
      event.field,
      event.op,
      event.value,
    ]),
  );
  if (!timelineFile.ok) {
    return timelineFile;
  }

  const sortedManufacturers = [...worldSeed.manufacturers].sort((left, right) =>
    compareUtf16(left.id, right.id),
  );
  const manufacturersFile = encodeTable(
    'manufacturers',
    MANUFACTURER_COLUMNS,
    sortedManufacturers.map((manufacturer) => [
      manufacturer.id,
      manufacturer.name,
      manufacturer.countryCode,
      manufacturer.foundedYear,
      manufacturer.closedYear,
    ]),
  );
  if (!manufacturersFile.ok) {
    return manufacturersFile;
  }

  const sortedModels = [...worldSeed.aircraftModels].sort((left, right) =>
    compareUtf16(left.id, right.id),
  );
  const modelRows: (readonly unknown[])[] = [];
  for (const model of sortedModels) {
    const certificationsResult = serializeCertifications(model.certifications);
    if (!certificationsResult.ok) {
      return certificationsResult;
    }
    const invariantResult = validateAircraftModelInvariants(model);
    if (!invariantResult.ok) {
      return invariantResult;
    }
    modelRows.push([
      model.id,
      model.manufacturerId,
      model.family,
      model.name,
      model.role,
      normalizeZero(model.launchYear),
      model.endOfProductionYear === null ? null : normalizeZero(model.endOfProductionYear),
      normalizeZero(model.cruiseSpeedKts),
      normalizeZero(model.rangeKm),
      normalizeZero(model.minRunwayFt),
      certificationsResult.value,
      normalizeZero(model.cabinLengthIn),
      normalizeZero(model.cabinWidthIn),
      normalizeZero(model.aisleCount),
      normalizeZero(model.aisleWidthIn),
      normalizeZero(model.galleyLavLengthIn),
      normalizeZero(model.maxExitLimit),
      normalizeZero(model.bellyCargoTons),
      normalizeZero(model.totalCargoTons),
      normalizeZero(model.listPrice),
      normalizeZero(model.fuelBurnPerHour),
      normalizeZero(model.baseMaintenancePerTurn),
      normalizeZero(model.baseMaintenancePerFlightHour),
      normalizeZero(model.expectedLifespanTurns),
      normalizeZero(model.baseLeadTurns),
      normalizeZero(model.monthlyProductionRate),
    ]);
  }
  const aircraftModelsFile = encodeTable('aircraft_models', AIRCRAFT_MODEL_COLUMNS, modelRows);
  if (!aircraftModelsFile.ok) {
    return aircraftModelsFile;
  }

  const encoded: EncodedWorldFiles = {
    regions: regionsFile.value,
    airports: airportsFile.value,
    bridges: bridgesFile.value,
    affinities: affinitiesFile.value,
    timeline: timelineFile.value,
    manufacturers: manufacturersFile.value,
    aircraftModels: aircraftModelsFile.value,
  };
  const roundTripCheck = decodeWorldSeed(encoded, {
    datasetVersion: worldSeed.datasetVersion,
    asOf: worldSeed.asOf,
    baseYear: worldSeed.baseYear,
  });
  if (!roundTripCheck.ok) {
    return roundTripCheck;
  }
  return { ok: true, value: encoded };
}

export function encodeScenarioSeed(scenarioSeed: ScenarioSeed): DataResult<EncodedScenarioFiles> {
  const sortedAirlines = [...scenarioSeed.airlines].sort((left, right) =>
    compareUtf16(left.id, right.id),
  );
  const airlineRows: (readonly unknown[])[] = [];
  for (const airline of sortedAirlines) {
    const colorResult = formatColorHex(airline.colorHex);
    if (!colorResult.ok) {
      return colorResult;
    }
    airlineRows.push([airline.id, airline.name, airline.iataCode, colorResult.value]);
  }
  const airlinesFile = encodeTable('airlines', AIRLINE_COLUMNS, airlineRows);
  if (!airlinesFile.ok) {
    return airlinesFile;
  }

  const sortedEdges = [...scenarioSeed.flightEdges].sort((left, right) =>
    compareUtf16(left.id, right.id),
  );
  const flightEdgesFile = encodeTable(
    'flight_edges',
    FLIGHT_EDGE_COLUMNS,
    sortedEdges.map((edge) => [
      edge.id,
      edge.airlineId,
      edge.originAirportId,
      edge.destinationAirportId,
      edge.frequencyPerTurn,
      edge.flightMinutes,
      edge.reliability,
      edge.groundQuality,
    ]),
  );
  if (!flightEdgesFile.ok) {
    return flightEdgesFile;
  }

  const cabinEntries: { readonly key: string; readonly row: readonly unknown[] }[] = [];
  for (const edge of sortedEdges) {
    for (const cabin of edge.cabins) {
      cabinEntries.push({
        key: `${edge.id}|${cabin.cabin}`,
        row: [edge.id, cabin.cabin, cabin.seatsOffered, cabin.fare, cabin.quality],
      });
    }
  }
  cabinEntries.sort((left, right) => compareUtf16(left.key, right.key));
  const flightCabinsFile = encodeTable(
    'flight_cabins',
    FLIGHT_CABIN_COLUMNS,
    cabinEntries.map((entry) => entry.row),
  );
  if (!flightCabinsFile.ok) {
    return flightCabinsFile;
  }

  const sortedMemories = [...scenarioSeed.brandMemories].sort((left, right) =>
    compareUtf16(`${left.airlineId}|${left.regionId}`, `${right.airlineId}|${right.regionId}`),
  );
  const brandMemoriesFile = encodeTable(
    'brand_memories',
    BRAND_MEMORY_COLUMNS,
    sortedMemories.map((memory) => [
      memory.airlineId,
      memory.regionId,
      memory.awareness,
      memory.reputation,
      memory.ffpLockIn,
    ]),
  );
  if (!brandMemoriesFile.ok) {
    return brandMemoriesFile;
  }

  const scenarioSingleton: EncodedScenarioSingleton = {
    schemaVersion: TABULAR_SCHEMA_VERSION,
    id: scenarioSeed.id,
    name: scenarioSeed.name,
    startYear: scenarioSeed.startYear,
    startMonthIndex: scenarioSeed.startMonthIndex,
    playerAirlineId: scenarioSeed.playerAirlineId,
    eraConfig: scenarioSeed.eraConfig,
    alliances: scenarioSeed.alliances,
    previewBaseline: scenarioSeed.previewBaseline,
  };
  const scenarioCheck = scenarioSingletonSchema.safeParse(scenarioSingleton);
  if (!scenarioCheck.success) {
    return { ok: false, message: 'Scenario configuration is invalid.' };
  }

  return {
    ok: true,
    value: {
      scenario: scenarioCheck.data,
      airlines: airlinesFile.value,
      flightEdges: flightEdgesFile.value,
      flightCabins: flightCabinsFile.value,
      brandMemories: brandMemoriesFile.value,
    },
  };
}
