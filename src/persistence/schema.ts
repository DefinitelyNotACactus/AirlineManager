import { z } from 'zod';
import type { SimulationState } from '../engine';

export const CURRENT_SCHEMA_VERSION = 1;
export const MAX_UINT32 = 4294967295;

const uint32Schema = z.number().int().min(0).max(MAX_UINT32);
const nonNegativeSafeIntSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const simulationStateSchema = z.strictObject({
  seed: uint32Schema,
  rngState: uint32Schema,
  turn: nonNegativeSafeIntSchema,
});

export const saveEnvelopeSchema = z.strictObject({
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
