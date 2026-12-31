import { z } from 'zod';
import {
  ABREAST_LAYOUT_PATTERN,
  COMPOSITE_KEY_PATTERN,
  COUNTRY_CODE_PATTERN,
  ENTITY_ID_PATTERN,
  FORBIDDEN_RECORD_KEYS,
  compareUtf16,
} from '@/engine';
import type {
  AccessType,
  AffinityDelta,
  AirframeInstance,
  AirportDelta,
  CabinAmenities,
  CabinClass,
  CabinSectionConfig,
  CabinTemplate,
  CampaignWorldDelta,
  FleetState,
  GroundBridgeDelta,
  ManufacturerBacklogState,
  OnboardServiceProfile,
  RegionDelta,
  RouteAssignment,
  RouteDirectionMode,
  RouteStatus,
  ServiceAvailability,
  SimulationState,
  TimedWorldModifier,
} from '@/engine';

export const CURRENT_SCHEMA_VERSION = 2;
export const MAX_UINT32 = 4294967295;
export const MAX_DELTA_ENTRIES_PER_MAP = 10_000;
export const MAX_TIMED_MODIFIERS = 256;
export const MAX_FLEET_AIRFRAMES = 5_000;
export const MAX_CABIN_TEMPLATES = 1_000;
export const MAX_ROUTE_ASSIGNMENTS = 10_000;
export const MAX_BACKLOG_MODELS = 500;
export const MAX_AIRLINES = 500;

const MAX_DATASET_VERSION_LENGTH = 128;
const MAX_CABIN_TEMPLATE_NAME_LENGTH = 128;
const MAX_ABREAST_LAYOUT_LENGTH = 32;
const LENGTH_SHARE_SUM_EPSILON = 1e-9;

const uint32Schema = z.number().int().min(0).max(MAX_UINT32);
const nonNegativeSafeIntSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const positiveSafeIntSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const finiteNumberSchema = z.number();
const positiveMulSchema = z.number().min(0.01).max(1000);
const unitMulSchema = z.number().min(0).max(100);
const unitAddSchema = z.number().min(-1).max(1);
const unitIntervalSchema = z.number().min(0).max(1);
const nonNegativeFiniteSchema = z.number().min(0);
const minOneFiniteSchema = z.number().min(1);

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

function splitCompositeKey(key: string): readonly [string, string] | null {
  const separatorIndex = key.indexOf('|');
  if (separatorIndex <= 0 || separatorIndex === key.length - 1) {
    return null;
  }
  const left = key.slice(0, separatorIndex);
  const right = key.slice(separatorIndex + 1);
  if (right.includes('|')) {
    return null;
  }
  return [left, right];
}

function isValidBridgeKey(key: string): boolean {
  const parts = splitCompositeKey(key);
  if (parts === null) {
    return false;
  }
  const [regionId, airportId] = parts;
  return !isForbiddenKey(regionId) && !isForbiddenKey(airportId);
}

function isValidAffinityKey(key: string): boolean {
  const parts = splitCompositeKey(key);
  if (parts === null) {
    return false;
  }
  const [regionAId, regionBId] = parts;
  if (isForbiddenKey(regionAId) || isForbiddenKey(regionBId)) {
    return false;
  }
  return compareUtf16(regionAId, regionBId) < 0;
}

const datasetVersionSchema = z
  .string()
  .min(1)
  .max(MAX_DATASET_VERSION_LENGTH)
  .refine((value) => value.trim().length > 0);

const entityIdSchema = z
  .string()
  .regex(ENTITY_ID_PATTERN)
  .refine((value) => !isForbiddenKey(value));

const countryCodeSchema = z.string().regex(COUNTRY_CODE_PATTERN);

const bridgeKeySchema = z.string().regex(COMPOSITE_KEY_PATTERN).refine(isValidBridgeKey);

const affinityKeySchema = z.string().regex(COMPOSITE_KEY_PATTERN).refine(isValidAffinityKey);

const accessTypeSchema: z.ZodType<AccessType> = z.enum(['urban', 'metro', 'regional', 'rail']);

const regionDeltaSchema = z
  .strictObject({
    populationMul: positiveMulSchema.optional(),
    populationAdd: finiteNumberSchema.optional(),
    gdpPerCapitaMul: positiveMulSchema.optional(),
    gdpPerCapitaAdd: finiteNumberSchema.optional(),
    tourismAppealMul: unitMulSchema.optional(),
    tourismAppealAdd: unitAddSchema.optional(),
    businessIndexMul: unitMulSchema.optional(),
    businessIndexAdd: unitAddSchema.optional(),
  })
  .transform((parsed): RegionDelta => {
    const result: {
      populationMul?: number;
      populationAdd?: number;
      gdpPerCapitaMul?: number;
      gdpPerCapitaAdd?: number;
      tourismAppealMul?: number;
      tourismAppealAdd?: number;
      businessIndexMul?: number;
      businessIndexAdd?: number;
    } = {};
    if (parsed.populationMul !== undefined) {
      result.populationMul = parsed.populationMul;
    }
    if (parsed.populationAdd !== undefined) {
      result.populationAdd = parsed.populationAdd;
    }
    if (parsed.gdpPerCapitaMul !== undefined) {
      result.gdpPerCapitaMul = parsed.gdpPerCapitaMul;
    }
    if (parsed.gdpPerCapitaAdd !== undefined) {
      result.gdpPerCapitaAdd = parsed.gdpPerCapitaAdd;
    }
    if (parsed.tourismAppealMul !== undefined) {
      result.tourismAppealMul = parsed.tourismAppealMul;
    }
    if (parsed.tourismAppealAdd !== undefined) {
      result.tourismAppealAdd = parsed.tourismAppealAdd;
    }
    if (parsed.businessIndexMul !== undefined) {
      result.businessIndexMul = parsed.businessIndexMul;
    }
    if (parsed.businessIndexAdd !== undefined) {
      result.businessIndexAdd = parsed.businessIndexAdd;
    }
    return result;
  });

const airportDeltaSchema = z
  .strictObject({
    maxRunwayFt: positiveSafeIntSchema.optional(),
    minConnectionMinutes: positiveSafeIntSchema.optional(),
    transferFrictionMinutes: nonNegativeFiniteSchema.optional(),
    activeOverride: z.boolean().optional(),
  })
  .transform((parsed): AirportDelta => {
    const result: {
      maxRunwayFt?: number;
      minConnectionMinutes?: number;
      transferFrictionMinutes?: number;
      activeOverride?: boolean;
    } = {};
    if (parsed.maxRunwayFt !== undefined) {
      result.maxRunwayFt = parsed.maxRunwayFt;
    }
    if (parsed.minConnectionMinutes !== undefined) {
      result.minConnectionMinutes = parsed.minConnectionMinutes;
    }
    if (parsed.transferFrictionMinutes !== undefined) {
      result.transferFrictionMinutes = parsed.transferFrictionMinutes;
    }
    if (parsed.activeOverride !== undefined) {
      result.activeOverride = parsed.activeOverride;
    }
    return result;
  });

const groundBridgeDeltaSchema = z
  .strictObject({
    travelMinutes: minOneFiniteSchema.optional(),
    transitCost: nonNegativeFiniteSchema.optional(),
    accessType: accessTypeSchema.optional(),
  })
  .transform((parsed): GroundBridgeDelta => {
    const result: {
      travelMinutes?: number;
      transitCost?: number;
      accessType?: AccessType;
    } = {};
    if (parsed.travelMinutes !== undefined) {
      result.travelMinutes = parsed.travelMinutes;
    }
    if (parsed.transitCost !== undefined) {
      result.transitCost = parsed.transitCost;
    }
    if (parsed.accessType !== undefined) {
      result.accessType = parsed.accessType;
    }
    return result;
  });

const affinityDeltaSchema = z
  .strictObject({
    affinityMultiplierMul: positiveMulSchema.optional(),
    railCompetitionFactor: unitIntervalSchema.optional(),
    oneWayShareOverride: unitIntervalSchema.optional(),
  })
  .transform((parsed): AffinityDelta => {
    const result: {
      affinityMultiplierMul?: number;
      railCompetitionFactor?: number;
      oneWayShareOverride?: number;
    } = {};
    if (parsed.affinityMultiplierMul !== undefined) {
      result.affinityMultiplierMul = parsed.affinityMultiplierMul;
    }
    if (parsed.railCompetitionFactor !== undefined) {
      result.railCompetitionFactor = parsed.railCompetitionFactor;
    }
    if (parsed.oneWayShareOverride !== undefined) {
      result.oneWayShareOverride = parsed.oneWayShareOverride;
    }
    return result;
  });

const timedWorldModifierSchema: z.ZodType<TimedWorldModifier> = z.union([
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('region'),
    targetId: entityIdSchema,
    field: z.enum(['population', 'gdpPerCapita']),
    op: z.literal('mul'),
    value: positiveMulSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('region'),
    targetId: entityIdSchema,
    field: z.enum(['population', 'gdpPerCapita']),
    op: z.literal('add'),
    value: finiteNumberSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('region'),
    targetId: entityIdSchema,
    field: z.enum(['tourismAppeal', 'businessIndex']),
    op: z.literal('mul'),
    value: unitMulSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('region'),
    targetId: entityIdSchema,
    field: z.enum(['tourismAppeal', 'businessIndex']),
    op: z.literal('add'),
    value: unitAddSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('country'),
    targetId: countryCodeSchema,
    field: z.enum(['population', 'gdpPerCapita']),
    op: z.literal('mul'),
    value: positiveMulSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('country'),
    targetId: countryCodeSchema,
    field: z.enum(['population', 'gdpPerCapita']),
    op: z.literal('add'),
    value: finiteNumberSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('country'),
    targetId: countryCodeSchema,
    field: z.enum(['tourismAppeal', 'businessIndex']),
    op: z.literal('mul'),
    value: unitMulSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('country'),
    targetId: countryCodeSchema,
    field: z.enum(['tourismAppeal', 'businessIndex']),
    op: z.literal('add'),
    value: unitAddSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('airport'),
    targetId: entityIdSchema,
    field: z.enum(['minConnectionMinutes', 'transferFrictionMinutes']),
    op: z.literal('mul'),
    value: positiveMulSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('airport'),
    targetId: entityIdSchema,
    field: z.enum(['minConnectionMinutes', 'transferFrictionMinutes']),
    op: z.literal('add'),
    value: finiteNumberSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('bridge'),
    targetId: bridgeKeySchema,
    field: z.enum(['travelMinutes', 'transitCost']),
    op: z.literal('mul'),
    value: positiveMulSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('bridge'),
    targetId: bridgeKeySchema,
    field: z.enum(['travelMinutes', 'transitCost']),
    op: z.literal('add'),
    value: finiteNumberSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
  z.strictObject({
    id: entityIdSchema,
    targetType: z.literal('affinity'),
    targetId: affinityKeySchema,
    field: z.literal('affinityMultiplier'),
    op: z.literal('mul'),
    value: positiveMulSchema,
    expiresTurn: nonNegativeSafeIntSchema,
  }),
]);

function createBoundedRecordMapSchema<TValue extends z.ZodType>(
  keySchema: z.ZodType<string>,
  valueSchema: TValue,
  maxEntries: number,
): z.ZodType<Readonly<Record<string, z.output<TValue>>>> {
  return z
    .unknown()
    .superRefine((raw, ctx) => {
      if (!isPlainRecord(raw)) {
        ctx.addIssue({ code: 'custom', message: 'Expected a record map.' });
        return;
      }
      if (hasForbiddenOwnKey(raw)) {
        ctx.addIssue({ code: 'custom', message: 'Forbidden key in record map.' });
        return;
      }
      const keys = Object.keys(raw);
      if (keys.length > maxEntries) {
        ctx.addIssue({ code: 'custom', message: 'Record map exceeds entry limit.' });
        return;
      }
      for (const key of keys) {
        if (!keySchema.safeParse(key).success) {
          ctx.addIssue({ code: 'custom', message: 'Invalid key in record map.' });
          return;
        }
      }
    })
    .pipe(z.record(keySchema, valueSchema));
}

function hasUniqueIds<T>(items: readonly T[], readId: (item: T) => string): boolean {
  const seen = new Set<string>();
  for (const item of items) {
    const id = readId(item);
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
  }
  return true;
}

const airframeStatusSchema = z.enum(['on_order', 'active', 'stored', 'retired']);

const airframeInstanceSchema: z.ZodType<AirframeInstance> = z
  .strictObject({
    airframeId: entityIdSchema,
    modelId: entityIdSchema,
    ownerId: entityIdSchema,
    ownershipType: z.literal('owned'),
    status: airframeStatusSchema,
    orderTurn: nonNegativeSafeIntSchema,
    deliveryTurn: nonNegativeSafeIntSchema,
    ageTurns: nonNegativeSafeIntSchema,
    flightHours: nonNegativeFiniteSchema,
    condition: unitIntervalSchema,
    cabinTemplateId: entityIdSchema.nullable(),
    homeBaseAirportId: entityIdSchema.nullable(),
  })
  .refine((item) => item.deliveryTurn >= item.orderTurn, {
    error: 'Delivery turn must not precede order turn.',
  });

const cabinClassSchema: z.ZodType<CabinClass> = z.enum([
  'economy',
  'premium_economy',
  'business',
  'first',
]);

const seatTypeSchema = z.enum(['standard', 'recliner', 'angle_flat', 'lie_flat', 'suite']);

const cabinAmenitiesSchema: z.ZodType<CabinAmenities> = z.strictObject({
  wifi: z.boolean(),
  power: z.boolean(),
  ife: z.boolean(),
});

const cabinSectionConfigSchema: z.ZodType<CabinSectionConfig> = z.strictObject({
  cabin: cabinClassSchema,
  lengthShare: z.number().gt(0).max(1),
  abreastLayout: z.string().max(MAX_ABREAST_LAYOUT_LENGTH).regex(ABREAST_LAYOUT_PATTERN),
  pitchIn: z.number().gt(0),
  seatType: seatTypeSchema,
  amenities: cabinAmenitiesSchema,
});

const cabinTemplateNameSchema = z
  .string()
  .min(1)
  .max(MAX_CABIN_TEMPLATE_NAME_LENGTH)
  .refine((value) => {
    const trimmedLength = value.trim().length;
    return trimmedLength >= 1 && trimmedLength <= MAX_CABIN_TEMPLATE_NAME_LENGTH;
  });

const cabinTemplateSchema: z.ZodType<CabinTemplate> = z.strictObject({
  templateId: entityIdSchema,
  airlineId: entityIdSchema,
  modelId: entityIdSchema,
  name: cabinTemplateNameSchema,
  sections: z
    .array(cabinSectionConfigSchema)
    .min(1)
    .max(4)
    .refine((sections) => hasUniqueIds(sections, (section) => section.cabin), {
      error: 'Cabin classes must be unique within a template.',
    })
    .refine(
      (sections) => {
        let totalShare = 0;
        for (const section of sections) {
          totalShare += section.lengthShare;
        }
        return totalShare <= 1 + LENGTH_SHARE_SUM_EPSILON;
      },
      { error: 'Cabin length shares must not exceed 1.' },
    ),
});

const manufacturerBacklogStateSchema: z.ZodType<ManufacturerBacklogState> = z.strictObject({
  queuedUnits: nonNegativeSafeIntSchema,
});

const routeFaresObjectSchema = z
  .strictObject({
    economy: positiveSafeIntSchema.optional(),
    premium_economy: positiveSafeIntSchema.optional(),
    business: positiveSafeIntSchema.optional(),
    first: positiveSafeIntSchema.optional(),
  })
  .transform((parsed): Readonly<Partial<Record<CabinClass, number>>> => {
    const result: {
      economy?: number;
      premium_economy?: number;
      business?: number;
      first?: number;
    } = {};
    if (parsed.economy !== undefined) {
      result.economy = parsed.economy;
    }
    if (parsed.premium_economy !== undefined) {
      result.premium_economy = parsed.premium_economy;
    }
    if (parsed.business !== undefined) {
      result.business = parsed.business;
    }
    if (parsed.first !== undefined) {
      result.first = parsed.first;
    }
    return result;
  });

const routeFaresSchema: z.ZodType<Readonly<Partial<Record<CabinClass, number>>>> = z
  .unknown()
  .superRefine((raw, ctx) => {
    if (!isPlainRecord(raw)) {
      ctx.addIssue({ code: 'custom', message: 'Expected a fares record.' });
      return;
    }
    if (hasForbiddenOwnKey(raw)) {
      ctx.addIssue({ code: 'custom', message: 'Forbidden key in fares record.' });
    }
  })
  .pipe(routeFaresObjectSchema);

const routeServiceModeSchema = z.enum(['passenger', 'cargo', 'both']);

const routeDirectionModeSchema: z.ZodType<RouteDirectionMode> = z.enum(['round_trip', 'one_way']);

const routeStatusSchema: z.ZodType<RouteStatus> = z.enum(['active', 'paused']);

const serviceAvailabilitySchema: z.ZodType<ServiceAvailability> = z.enum(['free', 'unavailable']);

const onboardServiceProfileObjectSchema: z.ZodType<OnboardServiceProfile> = z.strictObject({
  light_snack: serviceAvailabilitySchema,
  hot_meal: serviceAvailabilitySchema,
  non_alcoholic_beverages: serviceAvailabilitySchema,
  alcoholic_beverages: serviceAvailabilitySchema,
  headphones: serviceAvailabilitySchema,
  blanket_and_pillow: serviceAvailabilitySchema,
  amenity_kit: serviceAvailabilitySchema,
});

const onboardServiceProfileSchema: z.ZodType<OnboardServiceProfile> = z
  .unknown()
  .superRefine((raw, ctx) => {
    if (!isPlainRecord(raw)) {
      ctx.addIssue({ code: 'custom', message: 'Expected an onboard service profile.' });
      return;
    }
    if (hasForbiddenOwnKey(raw)) {
      ctx.addIssue({ code: 'custom', message: 'Forbidden key in onboard service profile.' });
    }
  })
  .pipe(onboardServiceProfileObjectSchema);

const routeServiceByCabinObjectSchema = z
  .strictObject({
    economy: onboardServiceProfileSchema.optional(),
    premium_economy: onboardServiceProfileSchema.optional(),
    business: onboardServiceProfileSchema.optional(),
    first: onboardServiceProfileSchema.optional(),
  })
  .transform((parsed): Readonly<Partial<Record<CabinClass, OnboardServiceProfile>>> => {
    const result: {
      economy?: OnboardServiceProfile;
      premium_economy?: OnboardServiceProfile;
      business?: OnboardServiceProfile;
      first?: OnboardServiceProfile;
    } = {};
    if (parsed.economy !== undefined) {
      result.economy = parsed.economy;
    }
    if (parsed.premium_economy !== undefined) {
      result.premium_economy = parsed.premium_economy;
    }
    if (parsed.business !== undefined) {
      result.business = parsed.business;
    }
    if (parsed.first !== undefined) {
      result.first = parsed.first;
    }
    return result;
  });

const routeServiceByCabinSchema: z.ZodType<
  Readonly<Partial<Record<CabinClass, OnboardServiceProfile>>>
> = z
  .unknown()
  .superRefine((raw, ctx) => {
    if (!isPlainRecord(raw)) {
      ctx.addIssue({ code: 'custom', message: 'Expected a service profile map.' });
      return;
    }
    if (hasForbiddenOwnKey(raw)) {
      ctx.addIssue({ code: 'custom', message: 'Forbidden key in service profile map.' });
    }
  })
  .pipe(routeServiceByCabinObjectSchema);

const routeAssignmentSchema: z.ZodType<RouteAssignment> = z
  .strictObject({
    assignmentId: entityIdSchema,
    airframeId: entityIdSchema,
    airlineId: entityIdSchema,
    originAirportId: entityIdSchema,
    destinationAirportId: entityIdSchema,
    directionMode: routeDirectionModeSchema,
    status: routeStatusSchema,
    serviceMode: routeServiceModeSchema,
    frequencyPerTurn: positiveSafeIntSchema,
    fares: routeFaresSchema,
    cargoRatePerTon: positiveSafeIntSchema.nullable(),
    serviceByCabin: routeServiceByCabinSchema,
    groundQuality: unitIntervalSchema,
  })
  .refine((item) => item.originAirportId !== item.destinationAirportId, {
    error: 'Origin and destination airports must differ.',
  })
  .refine(
    (item) =>
      item.serviceMode === 'passenger'
        ? item.cargoRatePerTon === null
        : item.cargoRatePerTon !== null,
    {
      error: 'Cargo rate must be set for cargo routes and null for passenger-only routes.',
    },
  );

export const fleetStateSchema: z.ZodType<FleetState> = z.strictObject({
  nextAirframeSeq: positiveSafeIntSchema,
  nextRouteSeq: positiveSafeIntSchema,
  airframes: z
    .array(airframeInstanceSchema)
    .max(MAX_FLEET_AIRFRAMES)
    .refine((items) => hasUniqueIds(items, (item) => item.airframeId), {
      error: 'Airframe IDs must be unique.',
    }),
  cabinTemplates: z
    .array(cabinTemplateSchema)
    .max(MAX_CABIN_TEMPLATES)
    .refine((items) => hasUniqueIds(items, (item) => item.templateId), {
      error: 'Cabin template IDs must be unique.',
    }),
  manufacturerBacklog: createBoundedRecordMapSchema(
    entityIdSchema,
    manufacturerBacklogStateSchema,
    MAX_BACKLOG_MODELS,
  ),
  routeAssignments: z
    .array(routeAssignmentSchema)
    .max(MAX_ROUTE_ASSIGNMENTS)
    .refine((items) => hasUniqueIds(items, (item) => item.assignmentId), {
      error: 'Route assignment IDs must be unique.',
    }),
});

export const campaignWorldDeltaSchema: z.ZodType<CampaignWorldDelta> = z.strictObject({
  regions: createBoundedRecordMapSchema(
    entityIdSchema,
    regionDeltaSchema,
    MAX_DELTA_ENTRIES_PER_MAP,
  ),
  airports: createBoundedRecordMapSchema(
    entityIdSchema,
    airportDeltaSchema,
    MAX_DELTA_ENTRIES_PER_MAP,
  ),
  bridges: createBoundedRecordMapSchema(
    bridgeKeySchema,
    groundBridgeDeltaSchema,
    MAX_DELTA_ENTRIES_PER_MAP,
  ),
  affinities: createBoundedRecordMapSchema(
    affinityKeySchema,
    affinityDeltaSchema,
    MAX_DELTA_ENTRIES_PER_MAP,
  ),
  modifiers: z.array(timedWorldModifierSchema).max(MAX_TIMED_MODIFIERS),
});

export const simulationStateSchema: z.ZodType<SimulationState> = z.strictObject({
  seed: uint32Schema,
  rngState: uint32Schema,
  turn: nonNegativeSafeIntSchema,
  datasetVersion: datasetVersionSchema,
  scenarioId: entityIdSchema,
  worldDelta: campaignWorldDeltaSchema,
  fleet: fleetStateSchema,
  cashByAirline: createBoundedRecordMapSchema(entityIdSchema, finiteNumberSchema, MAX_AIRLINES),
});

export const saveEnvelopeSchema: z.ZodType<SaveEnvelope> = z.strictObject({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  state: simulationStateSchema,
});

export interface SaveEnvelope {
  readonly schemaVersion: typeof CURRENT_SCHEMA_VERSION;
  readonly state: SimulationState;
}

export type PersistenceResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

export type DeserializeResult =
  | { readonly ok: true; readonly state: SimulationState }
  | { readonly ok: false; readonly message: string };

export type LoadResult =
  | { readonly ok: true; readonly state: SimulationState | null }
  | { readonly ok: false; readonly message: string };

export type StorageActionResult =
  { readonly ok: true } | { readonly ok: false; readonly message: string };
