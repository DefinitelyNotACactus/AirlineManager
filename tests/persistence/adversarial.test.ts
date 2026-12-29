import { afterEach, describe, expect, it, vi } from 'vitest';
import { advanceTurn, createInitialState } from '@/engine';
import type { SimulationState } from '@/engine';
import {
  CURRENT_SCHEMA_VERSION,
  MAX_UINT32,
  SAVE_STORAGE_KEY,
  clearSave,
  deserializeSave,
  loadSave,
  migrateEnvelope,
  saveGame,
  serializeSave,
} from '@/persistence';
import type { MigrationRegistry, StorageLike } from '@/persistence';

const FORBIDDEN_MESSAGE_PATTERNS: ReadonlyArray<RegExp> = [
  /zod/i,
  /error:/i,
  /syntaxerror/i,
  /typeerror/i,
  /rangeerror/i,
  /domexception/i,
  /securityerror/i,
  /quotaexceedederror/i,
  /ns_error_dom_quota_reached/i,
  /invalid_type/i,
  /unrecognized_keys/i,
  /too_small/i,
  /too_big/i,
  /\n/,
  /\bat\s+\S+\s*\(/,
  /\bERR_[A-Z0-9_]+\b/,
  /\b0x[0-9a-f]+\b/i,
  /SECRET_INTERNAL_TOKEN/,
];

function assertCalmPlayerMessage(message: string): void {
  expect(typeof message).toBe('string');
  expect(message.trim().length).toBeGreaterThan(0);
  expect(message).toMatch(/^[A-Z].*\.$/);

  for (const pattern of FORBIDDEN_MESSAGE_PATTERNS) {
    expect(message).not.toMatch(pattern);
  }
}

function createMemoryStorage(): StorageLike & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string): string | null {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
  };
}

describe('persistence end-to-end engine round-trip', () => {
  it('round-trips engine state after 60 turns through serialize, deserialize, saveGame, and loadSave', () => {
    let state = Object.freeze(createInitialState(987654321));
    for (let step = 0; step < 60; step += 1) {
      state = Object.freeze(advanceTurn(state));
    }

    expect(state.turn).toBe(60);

    const json = serializeSave(state);
    const deserialized = deserializeSave(json);
    expect(deserialized).toEqual({ ok: true, state });

    const storage = createMemoryStorage();
    expect(saveGame(state, storage)).toEqual({ ok: true });
    expect(storage.data.get(SAVE_STORAGE_KEY)).toBe(json);

    const loaded = loadSave(storage);
    expect(loaded).toEqual({ ok: true, state });

    if (loaded.ok && loaded.state !== null) {
      const nextFromOriginal = advanceTurn(advanceTurn(state));
      const nextFromLoaded = advanceTurn(advanceTurn(loaded.state));
      expect(nextFromLoaded).toEqual(nextFromOriginal);
      expect(nextFromLoaded.turn).toBe(62);
    }
  });

  it('returns null state for absent save and succeeds when clearing an empty storage', () => {
    const storage = createMemoryStorage();
    expect(loadSave(storage)).toEqual({ ok: true, state: null });
    expect(clearSave(storage)).toEqual({ ok: true });
    expect(loadSave(storage)).toEqual({ ok: true, state: null });
  });
});

describe('deserializeSave adversarial payload checks', () => {
  it('rejects corrupt JSON, empty strings, JSON primitives, and runtime non-strings with calm copy', () => {
    const invalidInputs: ReadonlyArray<unknown> = [
      '',
      '   \t\n  ',
      '{',
      '{"schemaVersion":1,"state":}',
      'null',
      '42',
      'true',
      'false',
      '[]',
      '"str"',
      'undefined',
      null,
      undefined,
      42,
      {},
    ];

    for (const input of invalidInputs) {
      const result = deserializeSave(input as string);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }
  });

  it('rejects out-of-range numeric fields, string numbers, missing fields, and extra strict keys', () => {
    const invalidPayloads: ReadonlyArray<unknown> = [
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: -1.5 } },
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: -1 } },
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: 1.5 } },
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: Number.MAX_SAFE_INTEGER + 1 } },
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: 1e20 } },
      { schemaVersion: 1, state: { seed: -1, rngState: 0, turn: 0 } },
      { schemaVersion: 1, state: { seed: 4294967296, rngState: 0, turn: 0 } },
      { schemaVersion: 1, state: { seed: 1.5, rngState: 0, turn: 0 } },
      { schemaVersion: 1, state: { seed: 0, rngState: -1, turn: 0 } },
      { schemaVersion: 1, state: { seed: 0, rngState: 4294967296, turn: 0 } },
      { schemaVersion: 1, state: { seed: 0, rngState: 1.5, turn: 0 } },
      { schemaVersion: 1, state: { seed: '1', rngState: 0, turn: 0 } },
      { schemaVersion: 1, state: { seed: 0, rngState: '1', turn: 0 } },
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: '1' } },
      { schemaVersion: 1, state: { seed: true, rngState: 0, turn: 0 } },
      { schemaVersion: 1, state: { rngState: 0, turn: 0 } },
      { schemaVersion: 1, state: { seed: 0, turn: 0 } },
      { schemaVersion: 1, state: { seed: 0, rngState: 0 } },
      { schemaVersion: 1 },
      { schemaVersion: 1, state: null },
      { schemaVersion: 1, state: [] },
      { schemaVersion: 1, state: 'invalid' },
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: 0, extra: 'nope' } },
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: 0 }, unexpectedKey: 123 },
    ];

    for (const payload of invalidPayloads) {
      const result = deserializeSave(JSON.stringify(payload));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }

    const protoJson =
      '{"schemaVersion":1,"state":{"seed":0,"rngState":0,"turn":0},"__proto__":{"polluted":true}}';
    const protoResult = deserializeSave(protoJson);
    expect(protoResult.ok).toBe(false);
    if (!protoResult.ok) {
      assertCalmPlayerMessage(protoResult.message);
    }
  });

  it('rejects missing, non-integer, zero, negative, string, and future schemaVersion values', () => {
    const invalidVersions: ReadonlyArray<unknown> = [
      { state: { seed: 0, rngState: 0, turn: 0 } },
      { schemaVersion: null, state: { seed: 0, rngState: 0, turn: 0 } },
      { schemaVersion: 0, state: { seed: 0, rngState: 0, turn: 0 } },
      { schemaVersion: -1, state: { seed: 0, rngState: 0, turn: 0 } },
      { schemaVersion: 1.5, state: { seed: 0, rngState: 0, turn: 0 } },
      { schemaVersion: '1', state: { seed: 0, rngState: 0, turn: 0 } },
      { schemaVersion: 2, state: { seed: 0, rngState: 0, turn: 0 } },
      { schemaVersion: 999, state: { seed: 0, rngState: 0, turn: 0 } },
      {
        schemaVersion: Number.MAX_SAFE_INTEGER + 1,
        state: { seed: 0, rngState: 0, turn: 0 },
      },
    ];

    for (const payload of invalidVersions) {
      const result = deserializeSave(JSON.stringify(payload));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }
  });

  it('accepts exact boundary values for uint32 and MAX_SAFE_INTEGER turn', () => {
    const boundaryStates: ReadonlyArray<SimulationState> = [
      { seed: 0, rngState: 0, turn: 0 },
      { seed: MAX_UINT32, rngState: 0, turn: 1 },
      { seed: 0, rngState: MAX_UINT32, turn: Number.MAX_SAFE_INTEGER },
      { seed: MAX_UINT32, rngState: MAX_UINT32, turn: Number.MAX_SAFE_INTEGER },
    ];

    for (const state of boundaryStates) {
      const result = deserializeSave(serializeSave(state));
      expect(result).toEqual({ ok: true, state });
    }
  });
});

describe('migrateEnvelope adversarial edge cases', () => {
  it('applies sequential v1 -> v2 -> v3 transformations preserving and evolving nested data without mutating input', () => {
    const originalState = Object.freeze({ seed: 101, rngState: 202, turn: 15 });
    const raw = Object.freeze({
      schemaVersion: 1,
      state: originalState,
    });

    const migrations: MigrationRegistry = {
      1: (envelope) => {
        const previousState = envelope['state'] as Record<string, unknown>;
        return {
          schemaVersion: 2,
          state: {
            ...previousState,
            currency: 'USD',
          },
          history: ['v1->v2'],
        };
      },
      2: (envelope) => {
        const previousState = envelope['state'] as Record<string, unknown>;
        const previousHistory = envelope['history'] as ReadonlyArray<string>;
        return {
          schemaVersion: 3,
          state: {
            ...previousState,
            cash: 500000,
          },
          history: [...previousHistory, 'v2->v3'],
        };
      },
    };

    const result = migrateEnvelope(raw, 3, migrations);

    expect(result).toEqual({
      ok: true,
      value: {
        schemaVersion: 3,
        state: {
          seed: 101,
          rngState: 202,
          turn: 15,
          currency: 'USD',
          cash: 500000,
        },
        history: ['v1->v2', 'v2->v3'],
      },
    });
    expect(raw).toEqual({
      schemaVersion: 1,
      state: { seed: 101, rngState: 202, turn: 15 },
    });
  });

  it('supports null-prototype objects as valid envelopes', () => {
    const nullProtoEnvelope: Record<string, unknown> = Object.assign(
      Object.create(null) as Record<string, unknown>,
      {
        schemaVersion: 1,
        state: { seed: 5, rngState: 5, turn: 0 },
      },
    );

    const result = migrateEnvelope(nullProtoEnvelope, CURRENT_SCHEMA_VERSION, {});
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        schemaVersion: 1,
        state: { seed: 5, rngState: 5, turn: 0 },
      });
    }
  });

  it('fails calmly when an intermediate or initial migration step is missing or non-callable', () => {
    const cases: ReadonlyArray<MigrationRegistry> = [
      {},
      { 1: (envelope) => ({ ...envelope, schemaVersion: 2 }) },
      { 2: (envelope) => ({ ...envelope, schemaVersion: 3 }) },
      { 1: 'not-a-function' as unknown as MigrationRegistry[number] },
    ];

    for (const registry of cases) {
      const result = migrateEnvelope({ schemaVersion: 1 }, 3, registry);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }

    const nullRegistryResult = migrateEnvelope(
      { schemaVersion: 1 },
      2,
      null as unknown as MigrationRegistry,
    );
    expect(nullRegistryResult.ok).toBe(false);
    if (!nullRegistryResult.ok) {
      assertCalmPlayerMessage(nullRegistryResult.message);
    }
  });

  it('rejects steps returning wrong schemaVersion, non-objects, arrays, or class instances', () => {
    const badSteps: ReadonlyArray<MigrationRegistry> = [
      { 1: (envelope) => ({ ...envelope, schemaVersion: 1 }) },
      { 1: (envelope) => ({ ...envelope, schemaVersion: 3 }) },
      { 1: (envelope) => ({ ...envelope, schemaVersion: 0 }) },
      { 1: (envelope) => ({ ...envelope, schemaVersion: 2.5 }) },
      { 1: (envelope) => ({ ...envelope, schemaVersion: Number.NaN }) },
      { 1: (envelope) => ({ ...envelope, schemaVersion: '2' }) },
      { 1: () => ({ state: {} }) },
      { 1: () => null },
      { 1: () => undefined },
      { 1: () => [] },
      { 1: () => 42 },
      { 1: () => 'string' },
      { 1: () => new Date() },
      { 1: () => new Map([['schemaVersion', 2]]) },
    ];

    for (const registry of badSteps) {
      const result = migrateEnvelope({ schemaVersion: 1 }, 2, registry);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }
  });

  it('catches Error instances, thrown strings, thrown nulls, and throwing property getters', () => {
    const throwingRegistries: ReadonlyArray<MigrationRegistry> = [
      {
        1: () => {
          throw new TypeError('SECRET_INTERNAL_TOKEN TypeError: cannot read property');
        },
      },
      {
        1: () => {
          throw 'SECRET_INTERNAL_TOKEN raw string throw';
        },
      },
      {
        1: () => {
          throw null;
        },
      },
    ];

    for (const registry of throwingRegistries) {
      const result = migrateEnvelope({ schemaVersion: 1 }, 2, registry);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }

    const throwingGetterEnvelope = Object.defineProperty({}, 'schemaVersion', {
      enumerable: true,
      get() {
        throw new Error('SECRET_INTERNAL_TOKEN getter failure');
      },
    });
    const getterResult = migrateEnvelope(throwingGetterEnvelope, 1, {});
    expect(getterResult.ok).toBe(false);
    if (!getterResult.ok) {
      assertCalmPlayerMessage(getterResult.message);
    }
  });

  it('rejects invalid targetVersion values with calm copy', () => {
    const invalidTargets = [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ];

    for (const target of invalidTargets) {
      const result = migrateEnvelope({ schemaVersion: 1 }, target, {});
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }
  });
});

describe('storage adapter adversarial edge cases', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('handles unavailable localStorage (missing, incomplete, or throwing getter) across all operations', () => {
    vi.stubGlobal('localStorage', undefined);
    for (const result of [loadSave(), saveGame(createInitialState(1)), clearSave()]) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }

    vi.stubGlobal('localStorage', { getItem: () => null });
    for (const result of [loadSave(), saveGame(createInitialState(1)), clearSave()]) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }

    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('SECRET_INTERNAL_TOKEN access denied', 'SecurityError');
      },
    });

    try {
      for (const result of [loadSave(), saveGame(createInitialState(1)), clearSave()]) {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          assertCalmPlayerMessage(result.message);
        }
      }
    } finally {
      if (originalDescriptor !== undefined) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      } else {
        Reflect.deleteProperty(globalThis, 'localStorage');
      }
    }
  });

  it('handles invalid explicit storage objects passed at runtime', () => {
    const invalidStorages: ReadonlyArray<unknown> = [null, {}, { getItem: () => null }];

    for (const candidate of invalidStorages) {
      const storage = candidate as StorageLike;
      const results = [
        loadSave(storage),
        saveGame(createInitialState(1), storage),
        clearSave(storage),
      ];
      for (const result of results) {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          assertCalmPlayerMessage(result.message);
        }
      }
    }
  });

  it('handles DOMException QuotaExceededError, NS_ERROR_DOM_QUOTA_REACHED, generic Error, and non-Error throws', () => {
    const quotaErrors: ReadonlyArray<unknown> = [
      new DOMException('SECRET_INTERNAL_TOKEN quota exceeded', 'QuotaExceededError'),
      new DOMException('SECRET_INTERNAL_TOKEN firefox quota', 'NS_ERROR_DOM_QUOTA_REACHED'),
    ];

    for (const thrown of quotaErrors) {
      const storage: StorageLike = {
        getItem: () => null,
        setItem: () => {
          throw thrown;
        },
        removeItem: () => undefined,
      };
      const result = saveGame(createInitialState(1), storage);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
        expect(result.message.toLowerCase()).toContain('full');
      }
    }

    const genericErrors: ReadonlyArray<unknown> = [
      new DOMException('SECRET_INTERNAL_TOKEN blocked', 'SecurityError'),
      new Error('SECRET_INTERNAL_TOKEN disk failure'),
      'SECRET_INTERNAL_TOKEN raw throw',
    ];

    for (const thrown of genericErrors) {
      const failingStorage: StorageLike = {
        getItem: () => {
          throw thrown;
        },
        setItem: () => {
          throw thrown;
        },
        removeItem: () => {
          throw thrown;
        },
      };

      const results = [
        loadSave(failingStorage),
        saveGame(createInitialState(1), failingStorage),
        clearSave(failingStorage),
      ];

      for (const result of results) {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          assertCalmPlayerMessage(result.message);
        }
      }
    }
  });

  it('rejects invalid or corrupt states in saveGame without mutating storage and throws calm error in serializeSave', () => {
    const setItem = vi.fn();
    const storage: StorageLike = {
      getItem: () => null,
      setItem,
      removeItem: () => undefined,
    };

    const invalidStates: ReadonlyArray<unknown> = [
      null,
      undefined,
      {},
      { seed: -1, rngState: 0, turn: 0 },
      { seed: 4294967296, rngState: 0, turn: 0 },
      { seed: 0, rngState: -1, turn: 0 },
      { seed: 0, rngState: 4294967296, turn: 0 },
      { seed: 0, rngState: 0, turn: -1.5 },
      { seed: 0, rngState: 0, turn: Number.NaN },
      { seed: 0, rngState: 0, turn: Number.MAX_SAFE_INTEGER + 1 },
      { seed: 0, rngState: 0, turn: 0, extra: 1 },
    ];

    for (const invalid of invalidStates) {
      const saveResult = saveGame(invalid as SimulationState, storage);
      expect(saveResult.ok).toBe(false);
      if (!saveResult.ok) {
        assertCalmPlayerMessage(saveResult.message);
      }

      expect(() => serializeSave(invalid as SimulationState)).toThrow();
      try {
        serializeSave(invalid as SimulationState);
      } catch (error: unknown) {
        expect(error).toBeInstanceOf(Error);
        if (error instanceof Error) {
          assertCalmPlayerMessage(error.message);
        }
      }
    }

    expect(setItem).not.toHaveBeenCalled();
  });

  it('returns calm errors when loadSave reads corrupt, out-of-range, or future-version data from storage', () => {
    const storage = createMemoryStorage();
    const badEntries = [
      '',
      'not-json',
      'null',
      JSON.stringify({ schemaVersion: 2, state: { seed: 0, rngState: 0, turn: 0 } }),
      JSON.stringify({ schemaVersion: 1, state: { seed: 0, rngState: 0, turn: -1.5 } }),
    ];

    for (const entry of badEntries) {
      storage.data.set(SAVE_STORAGE_KEY, entry);
      const result = loadSave(storage);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }
  });
});
