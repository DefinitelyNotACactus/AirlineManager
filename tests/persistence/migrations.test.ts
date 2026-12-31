import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  createEmptyFleetState,
  createEmptyWorldDelta,
} from '@/engine';
import { CURRENT_SCHEMA_VERSION, migrateEnvelope, productionMigrations } from '@/persistence';
import type { MigrationRegistry } from '@/persistence';

describe('migrateEnvelope', () => {
  it('returns the envelope unchanged when already at the target version', () => {
    const envelope = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      state: {
        seed: 42,
        rngState: 42,
        turn: 0,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: {},
      },
    };

    const result = migrateEnvelope(envelope, CURRENT_SCHEMA_VERSION, productionMigrations);

    expect(result).toEqual({ ok: true, value: envelope });
  });

  it('rejects v1 envelopes using productionMigrations by default', () => {
    const v1Envelope = {
      schemaVersion: 1,
      state: { seed: 123, rngState: 456, turn: 4 },
    };

    const result = migrateEnvelope(v1Envelope);

    expect(result).toEqual({
      ok: false,
      message: 'This save file uses an older format that cannot be upgraded.',
    });
  });

  it('applies sequential multi-step migrations from v1 to v3', () => {
    const callOrder: number[] = [];
    const migrations: MigrationRegistry = {
      1: (envelope) => {
        callOrder.push(1);
        return {
          ...envelope,
          schemaVersion: 2,
          migratedAtV2: true,
        };
      },
      2: (envelope) => {
        callOrder.push(2);
        return {
          ...envelope,
          schemaVersion: 3,
          migratedAtV3: true,
        };
      },
    };

    const raw = {
      schemaVersion: 1,
      state: { seed: 7, rngState: 7, turn: 3 },
    };

    const result = migrateEnvelope(raw, 3, migrations);

    expect(callOrder).toEqual([1, 2]);
    expect(result).toEqual({
      ok: true,
      value: {
        schemaVersion: 3,
        state: { seed: 7, rngState: 7, turn: 3 },
        migratedAtV2: true,
        migratedAtV3: true,
      },
    });
  });

  it('rejects non-object inputs', () => {
    const invalidInputs: unknown[] = [null, undefined, 'save', 123, true, [], new Date()];

    for (const input of invalidInputs) {
      const result = migrateEnvelope(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message.length).toBeGreaterThan(0);
      }
    }
  });

  it('rejects missing, non-integer, past, and future schemaVersion values', () => {
    const invalidEnvelopes: unknown[] = [
      {},
      { schemaVersion: null },
      { schemaVersion: '1' },
      { schemaVersion: 1.5 },
      { schemaVersion: Number.NaN },
      { schemaVersion: Number.POSITIVE_INFINITY },
      { schemaVersion: 0 },
      { schemaVersion: -1 },
      { schemaVersion: 2 },
    ];

    for (const envelope of invalidEnvelopes) {
      const result = migrateEnvelope(envelope, 1, {});
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message.length).toBeGreaterThan(0);
      }
    }
  });

  it('rejects invalid targetVersion values', () => {
    const validEnvelope = { schemaVersion: 1 };
    const invalidTargets = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY];

    for (const target of invalidTargets) {
      const result = migrateEnvelope(validEnvelope, target, {});
      expect(result.ok).toBe(false);
    }
  });

  it('rejects when an intermediate migration step is missing', () => {
    const migrations: MigrationRegistry = {
      1: (envelope) => ({ ...envelope, schemaVersion: 2 }),
    };

    const result = migrateEnvelope({ schemaVersion: 1 }, 3, migrations);

    expect(result.ok).toBe(false);
  });

  it('rejects when a migration step returns a non-object or invalid next schemaVersion', () => {
    const badSteps: MigrationRegistry[] = [
      { 1: () => null },
      { 1: () => [] },
      { 1: () => 'bad' },
      { 1: (envelope) => ({ ...envelope, schemaVersion: 1 }) },
      { 1: (envelope) => ({ ...envelope, schemaVersion: 3 }) },
      { 1: () => ({ state: {} }) },
      { 1: () => ({ schemaVersion: '2' }) },
    ];

    for (const migrations of badSteps) {
      const result = migrateEnvelope({ schemaVersion: 1 }, 2, migrations);
      expect(result.ok).toBe(false);
    }
  });

  it('catches errors thrown inside migration steps and returns a calm message', () => {
    const migrations: MigrationRegistry = {
      1: () => {
        throw new Error('INTERNAL_SQLITE_CRASH_0xDEAD');
      },
    };

    const result = migrateEnvelope({ schemaVersion: 1 }, 2, migrations);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message.length).toBeGreaterThan(0);
      expect(result.message).not.toContain('INTERNAL_SQLITE_CRASH_0xDEAD');
    }
  });
});
