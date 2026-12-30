import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  advanceTurn,
  createEmptyWorldDelta,
  createInitialState,
} from '@/engine';
import type { SimulationState } from '@/engine';
import {
  CURRENT_SCHEMA_VERSION,
  MAX_DELTA_ENTRIES_PER_MAP,
  MAX_TIMED_MODIFIERS,
  MAX_UINT32,
  SAVE_STORAGE_KEY,
  campaignWorldDeltaSchema,
  clearSave,
  deserializeSave,
  loadSave,
  migrateEnvelope,
  migrateV1ToV2,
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
    const baseState = {
      seed: 0,
      rngState: 0,
      turn: 0,
      datasetVersion: DEFAULT_DATASET_VERSION,
      scenarioId: DEFAULT_SCENARIO_ID,
      worldDelta: createEmptyWorldDelta(),
    };
    const invalidPayloads: ReadonlyArray<unknown> = [
      { schemaVersion: 2, state: { ...baseState, turn: -1.5 } },
      { schemaVersion: 2, state: { ...baseState, turn: -1 } },
      { schemaVersion: 2, state: { ...baseState, turn: 1.5 } },
      { schemaVersion: 2, state: { ...baseState, turn: Number.MAX_SAFE_INTEGER + 1 } },
      { schemaVersion: 2, state: { ...baseState, turn: 1e20 } },
      { schemaVersion: 2, state: { ...baseState, seed: -1 } },
      { schemaVersion: 2, state: { ...baseState, seed: 4294967296 } },
      { schemaVersion: 2, state: { ...baseState, seed: 1.5 } },
      { schemaVersion: 2, state: { ...baseState, rngState: -1 } },
      { schemaVersion: 2, state: { ...baseState, rngState: 4294967296 } },
      { schemaVersion: 2, state: { ...baseState, rngState: 1.5 } },
      { schemaVersion: 2, state: { ...baseState, seed: '1' } },
      { schemaVersion: 2, state: { ...baseState, rngState: '1' } },
      { schemaVersion: 2, state: { ...baseState, turn: '1' } },
      { schemaVersion: 2, state: { ...baseState, seed: true } },
      { schemaVersion: 2, state: { ...baseState, datasetVersion: '' } },
      { schemaVersion: 2, state: { ...baseState, datasetVersion: '   ' } },
      { schemaVersion: 2, state: { ...baseState, datasetVersion: 'x'.repeat(129) } },
      { schemaVersion: 2, state: { ...baseState, scenarioId: '' } },
      { schemaVersion: 2, state: { ...baseState, scenarioId: 'bad id!' } },
      { schemaVersion: 2, state: { ...baseState, scenarioId: '__proto__' } },
      { schemaVersion: 2, state: { ...baseState, scenarioId: 'constructor' } },
      { schemaVersion: 2, state: { ...baseState, scenarioId: 'prototype' } },
      { schemaVersion: 2, state: { rngState: 0, turn: 0 } },
      { schemaVersion: 2, state: { seed: 0, turn: 0 } },
      { schemaVersion: 2, state: { seed: 0, rngState: 0 } },
      { schemaVersion: 2 },
      { schemaVersion: 2, state: null },
      { schemaVersion: 2, state: [] },
      { schemaVersion: 2, state: 'invalid' },
      { schemaVersion: 2, state: { ...baseState, extra: 'nope' } },
      { schemaVersion: 2, state: baseState, unexpectedKey: 123 },
      { schemaVersion: 1, state: { seed: 0, rngState: 0, turn: 0, extra: 'nope' } },
      {
        schemaVersion: 1,
        state: {
          seed: 0,
          rngState: 0,
          turn: 0,
          datasetVersion: DEFAULT_DATASET_VERSION,
        },
      },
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
      '{"schemaVersion":2,"state":{"seed":0,"rngState":0,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{},"modifiers":[]}},"__proto__":{"polluted":true}}';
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
      { schemaVersion: 2.5, state: { seed: 0, rngState: 0, turn: 0 } },
      { schemaVersion: '2', state: { seed: 0, rngState: 0, turn: 0 } },
      { schemaVersion: 3, state: { seed: 0, rngState: 0, turn: 0 } },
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
      {
        seed: 0,
        rngState: 0,
        turn: 0,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
      },
      {
        seed: MAX_UINT32,
        rngState: 0,
        turn: 1,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
      },
      {
        seed: 0,
        rngState: MAX_UINT32,
        turn: Number.MAX_SAFE_INTEGER,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
      },
      {
        seed: MAX_UINT32,
        rngState: MAX_UINT32,
        turn: Number.MAX_SAFE_INTEGER,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
      },
    ];

    for (const state of boundaryStates) {
      const result = deserializeSave(serializeSave(state));
      expect(result).toEqual({ ok: true, state });
    }
  });
});

describe('campaignWorldDeltaSchema adversarial rejection', () => {
  function wrapDelta(delta: unknown): string {
    return JSON.stringify({
      schemaVersion: 2,
      state: {
        seed: 1,
        rngState: 1,
        turn: 0,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: delta,
      },
    });
  }

  it('rejects unknown keys, forbidden prototype keys, and non-plain maps', () => {
    const invalidDeltas: ReadonlyArray<unknown> = [
      { ...createEmptyWorldDelta(), extra: true },
      { ...createEmptyWorldDelta(), regions: { lon: { unknownField: 1 } } },
      { ...createEmptyWorldDelta(), airports: { lhr: { unknownField: 1 } } },
      { ...createEmptyWorldDelta(), bridges: { 'lon|lhr': { unknownField: 1 } } },
      { ...createEmptyWorldDelta(), affinities: { 'fra|lon': { unknownField: 1 } } },
      { ...createEmptyWorldDelta(), regions: [] },
      { ...createEmptyWorldDelta(), regions: null },
      { ...createEmptyWorldDelta(), regions: new Date() },
      { ...createEmptyWorldDelta(), regions: { constructor: {} } },
      { ...createEmptyWorldDelta(), regions: { prototype: {} } },
      { ...createEmptyWorldDelta(), airports: { constructor: {} } },
      { ...createEmptyWorldDelta(), bridges: { '__proto__|lhr': {} } },
      { ...createEmptyWorldDelta(), bridges: { 'lon|constructor': {} } },
      { ...createEmptyWorldDelta(), affinities: { 'aaa|prototype': {} } },
      { ...createEmptyWorldDelta(), modifiers: 'not-an-array' },
      {
        ...createEmptyWorldDelta(),
        modifiers: [
          {
            id: 'mod-1',
            targetType: 'region',
            targetId: 'lon',
            field: 'population',
            op: 'mul',
            value: 1.2,
            expiresTurn: 2,
            extra: true,
          },
        ],
      },
    ];

    for (const delta of invalidDeltas) {
      expect(campaignWorldDeltaSchema.safeParse(delta).success).toBe(false);
      const result = deserializeSave(wrapDelta(delta));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }

    const protoDeltaJsons = [
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{"__proto__":{"populationMul":2}},"airports":{},"bridges":{},"affinities":{},"modifiers":[]}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{"__proto__":{"maxRunwayFt":9000}},"bridges":{},"affinities":{},"modifiers":[]}}}',
    ];
    for (const json of protoDeltaJsons) {
      const result = deserializeSave(json);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }
  });

  it('rejects invalid IDs, invalid composite keys, and non-canonical affinity keys', () => {
    const invalidDeltas: ReadonlyArray<unknown> = [
      { ...createEmptyWorldDelta(), regions: { 'bad key': {} } },
      { ...createEmptyWorldDelta(), regions: { ['a'.repeat(65)]: {} } },
      { ...createEmptyWorldDelta(), airports: { 'lhr/1': {} } },
      { ...createEmptyWorldDelta(), bridges: { 'lon-lhr': {} } },
      { ...createEmptyWorldDelta(), bridges: { 'lon|lhr|extra': {} } },
      { ...createEmptyWorldDelta(), bridges: { '|lhr': {} } },
      { ...createEmptyWorldDelta(), bridges: { 'lon|': {} } },
      { ...createEmptyWorldDelta(), affinities: { 'lon|fra': {} } },
      { ...createEmptyWorldDelta(), affinities: { 'lon|lon': {} } },
      { ...createEmptyWorldDelta(), affinities: { 'a|B': {} } },
    ];

    for (const delta of invalidDeltas) {
      expect(campaignWorldDeltaSchema.safeParse(delta).success).toBe(false);
    }
  });

  it('rejects non-finite numbers and out-of-range delta bounds', () => {
    const invalidDeltas: ReadonlyArray<unknown> = [
      { ...createEmptyWorldDelta(), regions: { lon: { populationMul: Number.NaN } } },
      {
        ...createEmptyWorldDelta(),
        regions: { lon: { populationMul: Number.POSITIVE_INFINITY } },
      },
      { ...createEmptyWorldDelta(), regions: { lon: { populationMul: 0.009 } } },
      { ...createEmptyWorldDelta(), regions: { lon: { populationMul: 1000.1 } } },
      { ...createEmptyWorldDelta(), regions: { lon: { populationAdd: Number.NEGATIVE_INFINITY } } },
      { ...createEmptyWorldDelta(), regions: { lon: { gdpPerCapitaMul: 0 } } },
      { ...createEmptyWorldDelta(), regions: { lon: { gdpPerCapitaMul: 1001 } } },
      { ...createEmptyWorldDelta(), regions: { lon: { tourismAppealMul: -0.01 } } },
      { ...createEmptyWorldDelta(), regions: { lon: { tourismAppealMul: 100.1 } } },
      { ...createEmptyWorldDelta(), regions: { lon: { tourismAppealAdd: -1.1 } } },
      { ...createEmptyWorldDelta(), regions: { lon: { tourismAppealAdd: 1.1 } } },
      { ...createEmptyWorldDelta(), regions: { lon: { businessIndexMul: -1 } } },
      { ...createEmptyWorldDelta(), regions: { lon: { businessIndexAdd: 2 } } },
      { ...createEmptyWorldDelta(), airports: { lhr: { maxRunwayFt: 0 } } },
      { ...createEmptyWorldDelta(), airports: { lhr: { maxRunwayFt: 9000.5 } } },
      { ...createEmptyWorldDelta(), airports: { lhr: { minConnectionMinutes: 0 } } },
      { ...createEmptyWorldDelta(), airports: { lhr: { minConnectionMinutes: 30.5 } } },
      { ...createEmptyWorldDelta(), airports: { lhr: { transferFrictionMinutes: -0.1 } } },
      { ...createEmptyWorldDelta(), airports: { lhr: { activeOverride: 'yes' } } },
      { ...createEmptyWorldDelta(), bridges: { 'lon|lhr': { travelMinutes: 0.9 } } },
      { ...createEmptyWorldDelta(), bridges: { 'lon|lhr': { transitCost: -1 } } },
      { ...createEmptyWorldDelta(), bridges: { 'lon|lhr': { accessType: 'ferry' } } },
      { ...createEmptyWorldDelta(), affinities: { 'fra|lon': { affinityMultiplierMul: 0 } } },
      { ...createEmptyWorldDelta(), affinities: { 'fra|lon': { affinityMultiplierMul: 1001 } } },
      { ...createEmptyWorldDelta(), affinities: { 'fra|lon': { railCompetitionFactor: -0.1 } } },
      { ...createEmptyWorldDelta(), affinities: { 'fra|lon': { railCompetitionFactor: 1.1 } } },
      { ...createEmptyWorldDelta(), affinities: { 'fra|lon': { oneWayShareOverride: 1.01 } } },
    ];

    for (const delta of invalidDeltas) {
      expect(campaignWorldDeltaSchema.safeParse(delta).success).toBe(false);
    }
  });

  it('rejects invalid TimedWorldModifier matrix combinations and bounds', () => {
    const invalidModifiers: ReadonlyArray<unknown> = [
      {
        id: '__proto__',
        targetType: 'region',
        targetId: 'lon',
        field: 'population',
        op: 'mul',
        value: 1.1,
        expiresTurn: 1,
      },
      {
        id: 'bad-id!',
        targetType: 'region',
        targetId: 'lon',
        field: 'population',
        op: 'mul',
        value: 1.1,
        expiresTurn: 1,
      },
      {
        id: 'm1',
        targetType: 'region',
        targetId: 'lon',
        field: 'population',
        op: 'mul',
        value: 0,
        expiresTurn: 1,
      },
      {
        id: 'm2',
        targetType: 'region',
        targetId: 'lon',
        field: 'tourismAppeal',
        op: 'add',
        value: 1.5,
        expiresTurn: 1,
      },
      {
        id: 'm3',
        targetType: 'region',
        targetId: 'lon',
        field: 'maxRunwayFt',
        op: 'floor',
        value: 9000,
        expiresTurn: 1,
      },
      {
        id: 'm4',
        targetType: 'country',
        targetId: 'gb',
        field: 'population',
        op: 'mul',
        value: 1.1,
        expiresTurn: 1,
      },
      {
        id: 'm5',
        targetType: 'country',
        targetId: 'USA',
        field: 'population',
        op: 'mul',
        value: 1.1,
        expiresTurn: 1,
      },
      {
        id: 'm6',
        targetType: 'airport',
        targetId: 'lhr',
        field: 'maxRunwayFt',
        op: 'mul',
        value: 1.2,
        expiresTurn: 1,
      },
      {
        id: 'm7',
        targetType: 'airport',
        targetId: 'lhr',
        field: 'minConnectionMinutes',
        op: 'ceil',
        value: 30,
        expiresTurn: 1,
      },
      {
        id: 'm8',
        targetType: 'bridge',
        targetId: 'not-composite',
        field: 'travelMinutes',
        op: 'add',
        value: 5,
        expiresTurn: 1,
      },
      {
        id: 'm9',
        targetType: 'affinity',
        targetId: 'lon|fra',
        field: 'affinityMultiplier',
        op: 'mul',
        value: 1.2,
        expiresTurn: 1,
      },
      {
        id: 'm10',
        targetType: 'affinity',
        targetId: 'fra|lon',
        field: 'affinityMultiplier',
        op: 'add',
        value: 0.5,
        expiresTurn: 1,
      },
      {
        id: 'm11',
        targetType: 'affinity',
        targetId: 'fra|lon',
        field: 'railCompetitionFactor',
        op: 'set',
        value: 0.5,
        expiresTurn: 1,
      },
      {
        id: 'm12',
        targetType: 'region',
        targetId: 'lon',
        field: 'population',
        op: 'add',
        value: Number.NaN,
        expiresTurn: 1,
      },
      {
        id: 'm13',
        targetType: 'region',
        targetId: 'lon',
        field: 'population',
        op: 'add',
        value: 100,
        expiresTurn: -1,
      },
      {
        id: 'm14',
        targetType: 'region',
        targetId: 'lon',
        field: 'population',
        op: 'add',
        value: 100,
        expiresTurn: 1.5,
      },
    ];

    for (const modifier of invalidModifiers) {
      const result = campaignWorldDeltaSchema.safeParse({
        ...createEmptyWorldDelta(),
        modifiers: [modifier],
      });
      expect(result.success).toBe(false);
    }
  });

  it('rejects oversized record maps and modifier lists exceeding configured limits', () => {
    const oversizedRegions: Record<string, { readonly populationMul: number }> = {};
    for (let index = 0; index <= MAX_DELTA_ENTRIES_PER_MAP; index += 1) {
      oversizedRegions[`r${String(index)}`] = { populationMul: 1 };
    }
    expect(
      campaignWorldDeltaSchema.safeParse({
        ...createEmptyWorldDelta(),
        regions: oversizedRegions,
      }).success,
    ).toBe(false);

    const oversizedModifiers = Array.from({ length: MAX_TIMED_MODIFIERS + 1 }, (_, index) => ({
      id: `m${String(index)}`,
      targetType: 'region' as const,
      targetId: 'lon',
      field: 'population' as const,
      op: 'mul' as const,
      value: 1,
      expiresTurn: 0,
    }));
    expect(
      campaignWorldDeltaSchema.safeParse({
        ...createEmptyWorldDelta(),
        modifiers: oversizedModifiers,
      }).success,
    ).toBe(false);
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
        schemaVersion: CURRENT_SCHEMA_VERSION,
        state: {
          seed: 5,
          rngState: 5,
          turn: 0,
          datasetVersion: DEFAULT_DATASET_VERSION,
          scenarioId: DEFAULT_SCENARIO_ID,
          worldDelta: createEmptyWorldDelta(),
        },
      },
    );

    const result = migrateEnvelope(nullProtoEnvelope, CURRENT_SCHEMA_VERSION, {});
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        state: {
          seed: 5,
          rngState: 5,
          turn: 0,
          datasetVersion: DEFAULT_DATASET_VERSION,
          scenarioId: DEFAULT_SCENARIO_ID,
          worldDelta: createEmptyWorldDelta(),
        },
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
      JSON.stringify({ schemaVersion: 3, state: { seed: 0, rngState: 0, turn: 0 } }),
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

  it('upgrades valid v1 saves via loadSave and returns fresh independent worldDelta per migration', () => {
    const v1Envelope = Object.freeze({
      schemaVersion: 1,
      state: Object.freeze({ seed: 77, rngState: 88, turn: 5 }),
    });
    const first = migrateV1ToV2(v1Envelope) as { state: SimulationState };
    const second = migrateV1ToV2(v1Envelope) as { state: SimulationState };

    expect(first.state.worldDelta).not.toBe(second.state.worldDelta);
    expect(first.state.worldDelta.regions).not.toBe(second.state.worldDelta.regions);
    expect(first.state.worldDelta.airports).not.toBe(second.state.worldDelta.airports);
    expect(first.state.worldDelta.bridges).not.toBe(second.state.worldDelta.bridges);
    expect(first.state.worldDelta.affinities).not.toBe(second.state.worldDelta.affinities);
    expect(first.state.worldDelta.modifiers).not.toBe(second.state.worldDelta.modifiers);

    const storage = createMemoryStorage();
    storage.data.set(SAVE_STORAGE_KEY, JSON.stringify(v1Envelope));
    const loaded = loadSave(storage);
    expect(loaded).toEqual({
      ok: true,
      state: {
        seed: 77,
        rngState: 88,
        turn: 5,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
      },
    });
  });

  it('rejects __proto__ keys across nested JSON payloads without polluting Object.prototype', () => {
    const nestedProtoPayloads = [
      '{"schemaVersion":1,"state":{"seed":1,"rngState":1,"turn":0},"__proto__":{"polluted":true}}',
      '{"schemaVersion":1,"state":{"seed":1,"rngState":1,"turn":0,"__proto__":{"polluted":true}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{},"modifiers":[]},"__proto__":{"polluted":true}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{},"modifiers":[],"__proto__":{"polluted":true}}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{"__proto__":{"travelMinutes":10}},"affinities":{},"modifiers":[]}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{"__proto__":{"affinityMultiplierMul":1}},"modifiers":[]}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{"lon":{"__proto__":{"polluted":true}}},"airports":{},"bridges":{},"affinities":{},"modifiers":[]}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{"lhr":{"__proto__":{"polluted":true}}},"bridges":{},"affinities":{},"modifiers":[]}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{"lon|lhr":{"__proto__":{"polluted":true}}},"affinities":{},"modifiers":[]}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{"fra|lon":{"__proto__":{"polluted":true}}},"modifiers":[]}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{},"modifiers":[{"id":"m1","targetType":"region","targetId":"lon","field":"population","op":"mul","value":1,"expiresTurn":0,"__proto__":{"polluted":true}}]}}}',
    ];

    for (const payload of nestedProtoPayloads) {
      const result = deserializeSave(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }

    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('validates null-prototype maps, non-enumerable forbidden keys, non-finite upper-unbounded values, and full modifier matrix boundaries', () => {
    const nullProtoRegions = Object.assign(Object.create(null) as Record<string, unknown>, {
      lon: { populationMul: 1.5 },
    });
    const nullProtoResult = campaignWorldDeltaSchema.safeParse({
      ...createEmptyWorldDelta(),
      regions: nullProtoRegions,
    });
    expect(nullProtoResult.success).toBe(true);

    const nonEnumForbiddenMap: Record<string, unknown> = {};
    Object.defineProperty(nonEnumForbiddenMap, '__proto__', {
      value: { populationMul: 1 },
      enumerable: false,
    });
    expect(
      campaignWorldDeltaSchema.safeParse({
        ...createEmptyWorldDelta(),
        regions: nonEnumForbiddenMap,
      }).success,
    ).toBe(false);

    const unboundedNonFiniteDeltas: ReadonlyArray<unknown> = [
      { ...createEmptyWorldDelta(), regions: { lon: { populationAdd: Number.POSITIVE_INFINITY } } },
      { ...createEmptyWorldDelta(), regions: { lon: { populationAdd: Number.NaN } } },
      {
        ...createEmptyWorldDelta(),
        airports: { lhr: { transferFrictionMinutes: Number.POSITIVE_INFINITY } },
      },
      {
        ...createEmptyWorldDelta(),
        bridges: { 'lon|lhr': { travelMinutes: Number.POSITIVE_INFINITY } },
      },
      {
        ...createEmptyWorldDelta(),
        bridges: { 'lon|lhr': { transitCost: Number.POSITIVE_INFINITY } },
      },
      {
        ...createEmptyWorldDelta(),
        modifiers: [
          {
            id: 'm-inf',
            targetType: 'airport',
            targetId: 'lhr',
            field: 'transferFrictionMinutes',
            op: 'add',
            value: Number.POSITIVE_INFINITY,
            expiresTurn: 0,
          },
        ],
      },
      {
        ...createEmptyWorldDelta(),
        modifiers: [
          {
            id: 'm-ninf',
            targetType: 'bridge',
            targetId: 'lon|lhr',
            field: 'transitCost',
            op: 'add',
            value: Number.NEGATIVE_INFINITY,
            expiresTurn: 0,
          },
        ],
      },
      {
        ...createEmptyWorldDelta(),
        modifiers: [
          {
            id: 'm-c-hi',
            targetType: 'country',
            targetId: 'GB',
            field: 'businessIndex',
            op: 'mul',
            value: 100.01,
            expiresTurn: 0,
          },
        ],
      },
      {
        ...createEmptyWorldDelta(),
        modifiers: [
          {
            id: 'm-c-lo',
            targetType: 'country',
            targetId: 'GB',
            field: 'tourismAppeal',
            op: 'add',
            value: -1.01,
            expiresTurn: 0,
          },
        ],
      },
      {
        ...createEmptyWorldDelta(),
        modifiers: [
          {
            id: 'm-forbid-target',
            targetType: 'airport',
            targetId: 'constructor',
            field: 'minConnectionMinutes',
            op: 'mul',
            value: 1.5,
            expiresTurn: 0,
          },
        ],
      },
      {
        ...createEmptyWorldDelta(),
        modifiers: [
          {
            id: 'm-forbid-bridge',
            targetType: 'bridge',
            targetId: '__proto__|lhr',
            field: 'travelMinutes',
            op: 'mul',
            value: 1.5,
            expiresTurn: 0,
          },
        ],
      },
    ];

    for (const delta of unboundedNonFiniteDeltas) {
      expect(campaignWorldDeltaSchema.safeParse(delta).success).toBe(false);
    }

    const fullMatrixDelta = {
      regions: { lon: { tourismAppealMul: 0, businessIndexAdd: -1 } },
      airports: { lhr: { maxRunwayFt: 1, minConnectionMinutes: 1, transferFrictionMinutes: 0 } },
      bridges: { 'lon|lhr': { travelMinutes: 1, transitCost: 0, accessType: 'urban' as const } },
      affinities: {
        'B|a': { affinityMultiplierMul: 0.01, railCompetitionFactor: 0, oneWayShareOverride: 1 },
      },
      modifiers: [
        {
          id: 'r-pop-mul',
          targetType: 'region' as const,
          targetId: 'lon',
          field: 'population' as const,
          op: 'mul' as const,
          value: 0.01,
          expiresTurn: 0,
        },
        {
          id: 'r-gdp-add',
          targetType: 'region' as const,
          targetId: 'lon',
          field: 'gdpPerCapita' as const,
          op: 'add' as const,
          value: -500,
          expiresTurn: 0,
        },
        {
          id: 'r-tour-mul',
          targetType: 'region' as const,
          targetId: 'lon',
          field: 'tourismAppeal' as const,
          op: 'mul' as const,
          value: 0,
          expiresTurn: 0,
        },
        {
          id: 'r-biz-add',
          targetType: 'region' as const,
          targetId: 'lon',
          field: 'businessIndex' as const,
          op: 'add' as const,
          value: -1,
          expiresTurn: 0,
        },
        {
          id: 'c-pop-mul',
          targetType: 'country' as const,
          targetId: 'GB',
          field: 'population' as const,
          op: 'mul' as const,
          value: 1000,
          expiresTurn: 0,
        },
        {
          id: 'c-gdp-add',
          targetType: 'country' as const,
          targetId: 'GB',
          field: 'gdpPerCapita' as const,
          op: 'add' as const,
          value: 250,
          expiresTurn: 0,
        },
        {
          id: 'c-tour-mul',
          targetType: 'country' as const,
          targetId: 'GB',
          field: 'tourismAppeal' as const,
          op: 'mul' as const,
          value: 100,
          expiresTurn: 0,
        },
        {
          id: 'c-biz-add',
          targetType: 'country' as const,
          targetId: 'GB',
          field: 'businessIndex' as const,
          op: 'add' as const,
          value: 1,
          expiresTurn: 0,
        },
        {
          id: 'a-conn-mul',
          targetType: 'airport' as const,
          targetId: 'lhr',
          field: 'minConnectionMinutes' as const,
          op: 'mul' as const,
          value: 1.5,
          expiresTurn: 0,
        },
        {
          id: 'a-fric-add',
          targetType: 'airport' as const,
          targetId: 'lhr',
          field: 'transferFrictionMinutes' as const,
          op: 'add' as const,
          value: -2,
          expiresTurn: 0,
        },
        {
          id: 'b-trav-mul',
          targetType: 'bridge' as const,
          targetId: 'lon|lhr',
          field: 'travelMinutes' as const,
          op: 'mul' as const,
          value: 2,
          expiresTurn: 0,
        },
        {
          id: 'b-cost-add',
          targetType: 'bridge' as const,
          targetId: 'lon|lhr',
          field: 'transitCost' as const,
          op: 'add' as const,
          value: -5,
          expiresTurn: 0,
        },
        {
          id: 'af-mul',
          targetType: 'affinity' as const,
          targetId: 'B|a',
          field: 'affinityMultiplier' as const,
          op: 'mul' as const,
          value: 1000,
          expiresTurn: 0,
        },
      ],
    };
    expect(campaignWorldDeltaSchema.safeParse(fullMatrixDelta).success).toBe(true);

    const exactMaxModifiers = Array.from({ length: MAX_TIMED_MODIFIERS }, (_, index) => ({
      id: `m${String(index)}`,
      targetType: 'region' as const,
      targetId: 'lon',
      field: 'population' as const,
      op: 'mul' as const,
      value: 1,
      expiresTurn: 0,
    }));
    expect(
      campaignWorldDeltaSchema.safeParse({
        ...createEmptyWorldDelta(),
        modifiers: exactMaxModifiers,
      }).success,
    ).toBe(true);

    const storage = createMemoryStorage();
    const invalidWorldDeltaState: SimulationState = {
      ...createInitialState(1),
      worldDelta: {
        ...createEmptyWorldDelta(),
        affinities: { 'lon|fra': { affinityMultiplierMul: 1.2 } },
      },
    };
    const saveInvalidResult = saveGame(invalidWorldDeltaState, storage);
    expect(saveInvalidResult.ok).toBe(false);
    expect(storage.data.size).toBe(0);
    if (!saveInvalidResult.ok) {
      assertCalmPlayerMessage(saveInvalidResult.message);
    }
  });
});
