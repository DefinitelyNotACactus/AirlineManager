import { DEFAULT_DATASET_VERSION, DEFAULT_SCENARIO_ID, createEmptyWorldDelta } from '@/engine';
import { CURRENT_SCHEMA_VERSION, saveEnvelopeV1Schema } from '@/persistence/schema';
import type { PersistenceResult } from '@/persistence/schema';

export type MigrationStep = (envelope: Record<string, unknown>) => unknown;

export type MigrationRegistry = Readonly<Record<number, MigrationStep>>;

export function migrateV1ToV2(envelope: Record<string, unknown>): unknown {
  const parsed = saveEnvelopeV1Schema.safeParse(envelope);
  if (!parsed.success) {
    throw new Error('Invalid version 1 save envelope.');
  }

  return {
    schemaVersion: 2,
    state: {
      seed: parsed.data.state.seed,
      rngState: parsed.data.state.rngState,
      turn: parsed.data.state.turn,
      datasetVersion: DEFAULT_DATASET_VERSION,
      scenarioId: DEFAULT_SCENARIO_ID,
      worldDelta: createEmptyWorldDelta(),
    },
  };
}

export const productionMigrations: MigrationRegistry = {
  1: migrateV1ToV2,
};

const MESSAGE_INVALID_TARGET = 'Unable to upgrade this save file to the requested format.';
const MESSAGE_UNRECOGNIZED_FORMAT = 'This save file is not in a recognized format.';
const MESSAGE_INVALID_VERSION = 'This save file has an invalid version and cannot be loaded.';
const MESSAGE_UNSUPPORTED_VERSION =
  'This save file has an unsupported version and cannot be loaded.';
const MESSAGE_NEWER_VERSION =
  'This save file was created by a newer version of AirlineManager and cannot be loaded.';
const MESSAGE_CANNOT_UPGRADE = 'This save file uses an older format that cannot be upgraded.';
const MESSAGE_MIGRATION_FAILED = 'We could not upgrade this save file. It may be damaged.';

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function readSchemaVersion(record: Record<string, unknown>): unknown {
  if (!Object.prototype.hasOwnProperty.call(record, 'schemaVersion')) {
    return undefined;
  }
  return record['schemaVersion'];
}

export function migrateEnvelope(
  raw: unknown,
  targetVersion: number = CURRENT_SCHEMA_VERSION,
  migrations: MigrationRegistry = productionMigrations,
): PersistenceResult<unknown> {
  try {
    if (!Number.isSafeInteger(targetVersion) || targetVersion < 1) {
      return { ok: false, message: MESSAGE_INVALID_TARGET };
    }

    if (!isPlainRecord(raw)) {
      return { ok: false, message: MESSAGE_UNRECOGNIZED_FORMAT };
    }

    const initialVersion = readSchemaVersion(raw);
    if (typeof initialVersion !== 'number' || !Number.isSafeInteger(initialVersion)) {
      return { ok: false, message: MESSAGE_INVALID_VERSION };
    }

    if (initialVersion < 1) {
      return { ok: false, message: MESSAGE_UNSUPPORTED_VERSION };
    }

    if (initialVersion > targetVersion) {
      return { ok: false, message: MESSAGE_NEWER_VERSION };
    }

    let current: Record<string, unknown> = raw;
    let version = initialVersion;

    while (version < targetVersion) {
      if (!Object.prototype.hasOwnProperty.call(migrations, version)) {
        return { ok: false, message: MESSAGE_CANNOT_UPGRADE };
      }

      const step = migrations[version];
      if (typeof step !== 'function') {
        return { ok: false, message: MESSAGE_CANNOT_UPGRADE };
      }

      let migrated: unknown;
      try {
        migrated = step(current);
      } catch {
        return { ok: false, message: MESSAGE_MIGRATION_FAILED };
      }

      if (!isPlainRecord(migrated)) {
        return { ok: false, message: MESSAGE_MIGRATION_FAILED };
      }

      const nextVersion = readSchemaVersion(migrated);
      if (nextVersion !== version + 1) {
        return { ok: false, message: MESSAGE_MIGRATION_FAILED };
      }

      current = migrated;
      version = nextVersion;
    }

    return { ok: true, value: current };
  } catch {
    return { ok: false, message: MESSAGE_MIGRATION_FAILED };
  }
}
