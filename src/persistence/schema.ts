import { z } from 'zod';
import {
  COMPOSITE_KEY_PATTERN,
  COUNTRY_CODE_PATTERN,
  ENTITY_ID_PATTERN,
  FORBIDDEN_RECORD_KEYS,
  compareUtf16,
} from '@/engine';
import type {
  AccessType,
  AffinityDelta,
  AirportDelta,
  CampaignWorldDelta,
  GroundBridgeDelta,
  RegionDelta,
  SimulationState,
  TimedWorldModifier,
} from '@/engine';

export const CURRENT_SCHEMA_VERSION = 2;
export const MAX_UINT32 = 4294967295;
export const MAX_DELTA_ENTRIES_PER_MAP = 10_000;
export const MAX_TIMED_MODIFIERS = 256;

const MAX_DATASET_VERSION_LENGTH = 128;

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

function createBoundedDeltaMapSchema<TValue extends z.ZodType>(
  keySchema: z.ZodType<string>,
  valueSchema: TValue,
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
      if (keys.length > MAX_DELTA_ENTRIES_PER_MAP) {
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

export const campaignWorldDeltaSchema: z.ZodType<CampaignWorldDelta> = z.strictObject({
  regions: createBoundedDeltaMapSchema(entityIdSchema, regionDeltaSchema),
  airports: createBoundedDeltaMapSchema(entityIdSchema, airportDeltaSchema),
  bridges: createBoundedDeltaMapSchema(bridgeKeySchema, groundBridgeDeltaSchema),
  affinities: createBoundedDeltaMapSchema(affinityKeySchema, affinityDeltaSchema),
  modifiers: z.array(timedWorldModifierSchema).max(MAX_TIMED_MODIFIERS),
});

export const simulationStateV1Schema = z.strictObject({
  seed: uint32Schema,
  rngState: uint32Schema,
  turn: nonNegativeSafeIntSchema,
});

export const saveEnvelopeV1Schema = z.strictObject({
  schemaVersion: z.literal(1),
  state: simulationStateV1Schema,
});

export const simulationStateSchema: z.ZodType<SimulationState> = z.strictObject({
  seed: uint32Schema,
  rngState: uint32Schema,
  turn: nonNegativeSafeIntSchema,
  datasetVersion: datasetVersionSchema,
  scenarioId: entityIdSchema,
  worldDelta: campaignWorldDeltaSchema,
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
