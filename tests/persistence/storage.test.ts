import { afterEach, describe, expect, it, vi } from 'vitest';
import { advanceTurn, createInitialState } from '../../src/engine';
import type { SimulationState } from '../../src/engine';
import {
  CURRENT_SCHEMA_VERSION,
  MAX_UINT32,
  SAVE_STORAGE_KEY,
  clearSave,
  deserializeSave,
  loadSave,
  saveGame,
  serializeSave,
} from '../../src/persistence';
import type { StorageLike } from '../../src/persistence';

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

describe('serializeSave and deserializeSave', () => {
  it('round-trips valid v1 simulation states including numeric boundaries', () => {
    const progressed = advanceTurn(advanceTurn(createInitialState(2025)));
    const states: SimulationState[] = [
      createInitialState(0),
      progressed,
      { seed: MAX_UINT32, rngState: MAX_UINT32, turn: Number.MAX_SAFE_INTEGER },
    ];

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

  it('rejects corrupt JSON without throwing', () => {
    for (const corrupt of ['', '   ', '{broken', '{"schemaVersion":1']) {
      const result = deserializeSave(corrupt);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message.length).toBeGreaterThan(0);
        expect(result.message).not.toMatch(/SyntaxError|JSON/i);
      }
    }
  });

  it('rejects out-of-range numeric fields and unexpected extra properties', () => {
    const invalidPayloads = [
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: -1.5 } },
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: -1 } },
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: Number.MAX_SAFE_INTEGER + 2 } },
      { schemaVersion: 1, state: { seed: -1, rngState: 0, turn: 0 } },
      { schemaVersion: 1, state: { seed: MAX_UINT32 + 1, rngState: 0, turn: 0 } },
      { schemaVersion: 1, state: { seed: 0, rngState: 1.5, turn: 0 } },
      { schemaVersion: 1, state: { seed: 0, rngState: MAX_UINT32 + 1, turn: 0 } },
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
      { schemaVersion: '1', state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: 1.5, state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: 0, state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: -1, state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: 2, state: { seed: 1, rngState: 1, turn: 0 } },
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

    const result = saveGame({ seed: 0, rngState: 0, turn: -1.5 }, storage);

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
