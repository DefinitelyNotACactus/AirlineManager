import type { SimulationState } from '@/engine';
import { migrateEnvelope, productionMigrations } from '@/persistence/migrations';
import {
  CURRENT_SCHEMA_VERSION,
  saveEnvelopeSchema,
  simulationStateSchema,
} from '@/persistence/schema';
import type {
  DeserializeResult,
  LoadResult,
  SaveEnvelope,
  StorageActionResult,
} from '@/persistence/schema';

export const SAVE_STORAGE_KEY = 'airline-manager.save';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const MESSAGE_DAMAGED_SAVE = 'This save file could not be read. It may be damaged.';
const MESSAGE_INVALID_SAVE_DATA = 'This save file contains invalid data and cannot be loaded.';
const MESSAGE_INVALID_STATE_TO_SAVE =
  'Unable to save the game because the current game state is invalid.';
const MESSAGE_STORAGE_UNAVAILABLE_LOAD =
  'Browser storage is unavailable, so your saved game could not be loaded.';
const MESSAGE_STORAGE_UNAVAILABLE_SAVE =
  'Browser storage is unavailable, so your game could not be saved.';
const MESSAGE_STORAGE_UNAVAILABLE_CLEAR =
  'Browser storage is unavailable, so your saved game could not be cleared.';
const MESSAGE_STORAGE_FULL =
  'Unable to save your game because browser storage is full. Free up storage space and try again.';
const MESSAGE_LOAD_ERROR =
  'Unable to load your saved game right now. Check your browser storage settings and try again.';
const MESSAGE_SAVE_ERROR =
  'Unable to save your game right now. Check your browser storage settings and try again.';
const MESSAGE_CLEAR_ERROR =
  'Unable to clear your saved game right now. Check your browser storage settings and try again.';

function isStorageLike(candidate: unknown): candidate is StorageLike {
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    'getItem' in candidate &&
    typeof candidate.getItem === 'function' &&
    'setItem' in candidate &&
    typeof candidate.setItem === 'function' &&
    'removeItem' in candidate &&
    typeof candidate.removeItem === 'function'
  );
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return null;
    }
    const candidate: unknown = globalThis.localStorage;
    return isStorageLike(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage !== undefined) {
    return isStorageLike(storage) ? storage : null;
  }
  return getDefaultStorage();
}

function isQuotaExceededError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) {
    return false;
  }
  return error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

export function serializeSave(state: SimulationState): string {
  const parsedState = simulationStateSchema.safeParse(state);
  if (!parsedState.success) {
    throw new Error('Unable to prepare save data because the game state is invalid.');
  }

  const envelope: SaveEnvelope = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    state: parsedState.data,
  };

  return JSON.stringify(envelope);
}

export function deserializeSave(json: string): DeserializeResult {
  if (typeof json !== 'string') {
    return { ok: false, message: MESSAGE_DAMAGED_SAVE };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, message: MESSAGE_DAMAGED_SAVE };
  }

  const migrated = migrateEnvelope(parsed, CURRENT_SCHEMA_VERSION, productionMigrations);
  if (!migrated.ok) {
    return migrated;
  }

  const validated = saveEnvelopeSchema.safeParse(migrated.value);
  if (!validated.success) {
    return { ok: false, message: MESSAGE_INVALID_SAVE_DATA };
  }

  return {
    ok: true,
    state: validated.data.state,
  };
}

export function loadSave(storage?: StorageLike): LoadResult {
  const resolvedStorage = resolveStorage(storage);
  if (resolvedStorage === null) {
    return { ok: false, message: MESSAGE_STORAGE_UNAVAILABLE_LOAD };
  }

  let raw: string | null;
  try {
    raw = resolvedStorage.getItem(SAVE_STORAGE_KEY);
  } catch {
    return { ok: false, message: MESSAGE_LOAD_ERROR };
  }

  if (raw === null) {
    return { ok: true, state: null };
  }

  return deserializeSave(raw);
}

export function saveGame(state: SimulationState, storage?: StorageLike): StorageActionResult {
  const parsedState = simulationStateSchema.safeParse(state);
  if (!parsedState.success) {
    return { ok: false, message: MESSAGE_INVALID_STATE_TO_SAVE };
  }

  const resolvedStorage = resolveStorage(storage);
  if (resolvedStorage === null) {
    return { ok: false, message: MESSAGE_STORAGE_UNAVAILABLE_SAVE };
  }

  try {
    const serialized = serializeSave(parsedState.data);
    resolvedStorage.setItem(SAVE_STORAGE_KEY, serialized);
  } catch (error: unknown) {
    if (isQuotaExceededError(error)) {
      return { ok: false, message: MESSAGE_STORAGE_FULL };
    }
    return { ok: false, message: MESSAGE_SAVE_ERROR };
  }

  return { ok: true };
}

export function clearSave(storage?: StorageLike): StorageActionResult {
  const resolvedStorage = resolveStorage(storage);
  if (resolvedStorage === null) {
    return { ok: false, message: MESSAGE_STORAGE_UNAVAILABLE_CLEAR };
  }

  try {
    resolvedStorage.removeItem(SAVE_STORAGE_KEY);
  } catch {
    return { ok: false, message: MESSAGE_CLEAR_ERROR };
  }

  return { ok: true };
}
