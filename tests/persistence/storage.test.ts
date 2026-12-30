import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  advanceTurn,
  createEmptyWorldDelta,
  createInitialState,
} from '@/engine';
import type { CampaignWorldDelta, SimulationState } from '@/engine';
import {
  CURRENT_SCHEMA_VERSION,
  MAX_UINT32,
  SAVE_STORAGE_KEY,
  clearSave,
  deserializeSave,
  loadSave,
  saveGame,
  serializeSave,
} from '@/persistence';
import type { StorageLike } from '@/persistence';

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

function makeRichWorldDelta(): CampaignWorldDelta {
  return {
    regions: {
      lon: {
        populationMul: 1.05,
        populationAdd: 1000,
        gdpPerCapitaMul: 1.02,
        gdpPerCapitaAdd: 500,
        tourismAppealMul: 1.1,
        tourismAppealAdd: 0.05,
        businessIndexMul: 0.95,
        businessIndexAdd: -0.02,
      },
    },
    airports: {
      lhr: {
        maxRunwayFt: 13000,
        minConnectionMinutes: 45,
        transferFrictionMinutes: 10,
        activeOverride: true,
      },
    },
    bridges: {
      'lon|lhr': {
        travelMinutes: 30,
        transitCost: 15.5,
        accessType: 'rail',
      },
    },
    affinities: {
      'fra|lon': {
        affinityMultiplierMul: 1.25,
        railCompetitionFactor: 0.4,
        oneWayShareOverride: 0,
      },
    },
    modifiers: [
      {
        id: 'mod-region-mul',
        targetType: 'region',
        targetId: 'lon',
        field: 'population',
        op: 'mul',
        value: 1.2,
        expiresTurn: 5,
      },
      {
        id: 'mod-country-add',
        targetType: 'country',
        targetId: 'GB',
        field: 'tourismAppeal',
        op: 'add',
        value: 0.1,
        expiresTurn: 6,
      },
      {
        id: 'mod-airport-add',
        targetType: 'airport',
        targetId: 'lhr',
        field: 'minConnectionMinutes',
        op: 'add',
        value: 15,
        expiresTurn: 7,
      },
      {
        id: 'mod-bridge-mul',
        targetType: 'bridge',
        targetId: 'lon|lhr',
        field: 'travelMinutes',
        op: 'mul',
        value: 1.1,
        expiresTurn: 8,
      },
      {
        id: 'mod-affinity-mul',
        targetType: 'affinity',
        targetId: 'fra|lon',
        field: 'affinityMultiplier',
        op: 'mul',
        value: 1.5,
        expiresTurn: 9,
      },
    ],
  };
}

describe('serializeSave and deserializeSave', () => {
  it('round-trips valid v2 simulation states including numeric boundaries and full world deltas', () => {
    const progressed = advanceTurn(advanceTurn(createInitialState(2025)));
    const withWorldDelta = createInitialState(555, {
      datasetVersion: 'world-custom-2027.01',
      scenarioId: 'default',
      worldDelta: makeRichWorldDelta(),
    });
    const states: SimulationState[] = [
      createInitialState(0),
      progressed,
      withWorldDelta,
      {
        seed: MAX_UINT32,
        rngState: MAX_UINT32,
        turn: Number.MAX_SAFE_INTEGER,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
      },
    ];

    expect(CURRENT_SCHEMA_VERSION).toBe(2);

    for (const state of states) {
      const json = serializeSave(state);
      const parsed: unknown = JSON.parse(json);
      expect(parsed).toEqual({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        state,
      });

      const restored = deserializeSave(json);
      expect(restored).toEqual({
        ok: true,
        state,
      });
    }
  });

  it('upgrades valid v1 JSON saves losslessly to v2 on deserializeSave', () => {
    const v1Json = JSON.stringify({
      schemaVersion: 1,
      state: { seed: 42, rngState: 99, turn: 12 },
    });

    const restored = deserializeSave(v1Json);
    expect(restored).toEqual({
      ok: true,
      state: {
        seed: 42,
        rngState: 99,
        turn: 12,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
      },
    });
  });

  it('rejects corrupt JSON without throwing', () => {
    for (const corrupt of ['', '   ', '{broken', '{"schemaVersion":2']) {
      const result = deserializeSave(corrupt);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message.length).toBeGreaterThan(0);
        expect(result.message).not.toMatch(/SyntaxError|JSON/i);
      }
    }
  });

  it('rejects out-of-range numeric fields and unexpected extra properties', () => {
    const baseState = {
      seed: 0,
      rngState: 0,
      turn: 0,
      datasetVersion: DEFAULT_DATASET_VERSION,
      scenarioId: DEFAULT_SCENARIO_ID,
      worldDelta: createEmptyWorldDelta(),
    };
    const invalidPayloads = [
      { schemaVersion: 2, state: { ...baseState, turn: -1.5 } },
      { schemaVersion: 2, state: { ...baseState, turn: -1 } },
      { schemaVersion: 2, state: { ...baseState, turn: Number.MAX_SAFE_INTEGER + 2 } },
      { schemaVersion: 2, state: { ...baseState, seed: -1 } },
      { schemaVersion: 2, state: { ...baseState, seed: MAX_UINT32 + 1 } },
      { schemaVersion: 2, state: { ...baseState, rngState: 1.5 } },
      { schemaVersion: 2, state: { ...baseState, rngState: MAX_UINT32 + 1 } },
      { schemaVersion: 2, state: { ...baseState, extra: 1 } },
      { schemaVersion: 2, extra: true, state: baseState },
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: 0, extra: 1 } },
      { schemaVersion: 1, extra: true, state: { seed: 0, rngState: 0, turn: 0 } },
    ];

    for (const payload of invalidPayloads) {
      const result = deserializeSave(JSON.stringify(payload));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message.length).toBeGreaterThan(0);
        expect(result.message).not.toMatch(/ZodError|invalid_type/i);
      }
    }
  });

  it('rejects missing, non-integer, past, and future schema versions', () => {
    const invalidVersions = [
      { state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: '2', state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: 2.5, state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: 0, state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: -1, state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: 3, state: { seed: 1, rngState: 1, turn: 0 } },
    ];

    for (const payload of invalidVersions) {
      const result = deserializeSave(JSON.stringify(payload));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('loadSave, saveGame, and clearSave', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns null state when no save exists yet', () => {
    const storage = createMemoryStorage();
    expect(loadSave(storage)).toEqual({ ok: true, state: null });
  });

  it('saves, loads, and clears a valid simulation state', () => {
    const storage = createMemoryStorage();
    const state = advanceTurn(createInitialState(99));

    expect(saveGame(state, storage)).toEqual({ ok: true });
    expect(storage.data.has(SAVE_STORAGE_KEY)).toBe(true);
    expect(loadSave(storage)).toEqual({ ok: true, state });
    expect(clearSave(storage)).toEqual({ ok: true });
    expect(loadSave(storage)).toEqual({ ok: true, state: null });
  });

  it('validates state before writing and does not call setItem on invalid state', () => {
    const setItem = vi.fn();
    const storage: StorageLike = {
      getItem: () => null,
      setItem,
      removeItem: () => undefined,
    };

    const result = saveGame(
      {
        seed: 0,
        rngState: 0,
        turn: -1.5,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
      },
      storage,
    );

    expect(result.ok).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('handles storage quota and runtime errors calmly without throwing', () => {
    const quotaError = new Error('Quota exceeded');
    quotaError.name = 'QuotaExceededError';

    const quotaStorage: StorageLike = {
      getItem: () => {
        throw new Error('SECURITY_DENIED_READ');
      },
      setItem: () => {
        throw quotaError;
      },
      removeItem: () => {
        throw new Error('SECURITY_DENIED_DELETE');
      },
    };

    const loadResult = loadSave(quotaStorage);
    expect(loadResult.ok).toBe(false);
    if (!loadResult.ok) {
      expect(loadResult.message).not.toContain('SECURITY_DENIED_READ');
    }

    const saveResult = saveGame(createInitialState(1), quotaStorage);
    expect(saveResult.ok).toBe(false);
    if (!saveResult.ok) {
      expect(saveResult.message).toContain('full');
      expect(saveResult.message).not.toContain('QuotaExceededError');
    }

    const clearResult = clearSave(quotaStorage);
    expect(clearResult.ok).toBe(false);
    if (!clearResult.ok) {
      expect(clearResult.message).not.toContain('SECURITY_DENIED_DELETE');
    }
  });

  it('handles unavailable browser localStorage safely across loadSave, saveGame, and clearSave', () => {
    vi.stubGlobal('localStorage', undefined);

    expect(loadSave().ok).toBe(false);
    expect(saveGame(createInitialState(1)).ok).toBe(false);
    expect(clearSave().ok).toBe(false);
  });

  it('catches SecurityError thrown when accessing global localStorage getter', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        const err = new Error('Access denied');
        err.name = 'SecurityError';
        throw err;
      },
    });

    try {
      expect(loadSave().ok).toBe(false);
      expect(saveGame(createInitialState(1)).ok).toBe(false);
      expect(clearSave().ok).toBe(false);
    } finally {
      if (originalDescriptor !== undefined) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      } else {
        Reflect.deleteProperty(globalThis, 'localStorage');
      }
    }
  });
});
