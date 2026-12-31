import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  advanceTurn,
  createEmptyFleetState,
  createEmptyWorldDelta,
  createInitialState,
} from '@/engine';
import type { FleetState, SimulationState } from '@/engine';
import {
  CURRENT_SCHEMA_VERSION,
  MAX_AIRLINES,
  MAX_BACKLOG_MODELS,
  MAX_CABIN_TEMPLATES,
  MAX_DELTA_ENTRIES_PER_MAP,
  MAX_FLEET_AIRFRAMES,
  MAX_ROUTE_ASSIGNMENTS,
  MAX_TIMED_MODIFIERS,
  MAX_UINT32,
  SAVE_STORAGE_KEY,
  campaignWorldDeltaSchema,
  clearSave,
  deserializeSave,
  fleetStateSchema,
  loadSave,
  migrateEnvelope,
  saveGame,
  serializeSave,
  simulationStateSchema,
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
      fleet: createEmptyFleetState(),
      cashByAirline: {},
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
      {
        schemaVersion: 2,
        state: {
          seed: 0,
          rngState: 0,
          turn: 0,
          datasetVersion: DEFAULT_DATASET_VERSION,
          scenarioId: DEFAULT_SCENARIO_ID,
          worldDelta: createEmptyWorldDelta(),
        },
      },
    ];

    for (const payload of invalidPayloads) {
      const result = deserializeSave(JSON.stringify(payload));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }

    const protoJson =
      '{"schemaVersion":2,"state":{"seed":0,"rngState":0,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{},"modifiers":[]},"fleet":{"nextAirframeSeq":1,"nextRouteSeq":1,"airframes":[],"cabinTemplates":[],"manufacturerBacklog":{},"routeAssignments":[]},"cashByAirline":{}},"__proto__":{"polluted":true}}';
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
        fleet: createEmptyFleetState(),
        cashByAirline: {},
      },
      {
        seed: MAX_UINT32,
        rngState: 0,
        turn: 1,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: { 'airline-a': -1_000_000 },
      },
      {
        seed: 0,
        rngState: MAX_UINT32,
        turn: Number.MAX_SAFE_INTEGER,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: { 'airline-a': 0 },
      },
      {
        seed: MAX_UINT32,
        rngState: MAX_UINT32,
        turn: Number.MAX_SAFE_INTEGER,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: {},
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
        fleet: createEmptyFleetState(),
        cashByAirline: {},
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
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{"__proto__":{"populationMul":2}},"airports":{},"bridges":{},"affinities":{},"modifiers":[]},"fleet":{"nextAirframeSeq":1,"nextRouteSeq":1,"airframes":[],"cabinTemplates":[],"manufacturerBacklog":{},"routeAssignments":[]},"cashByAirline":{}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{"__proto__":{"maxRunwayFt":9000}},"bridges":{},"affinities":{},"modifiers":[]},"fleet":{"nextAirframeSeq":1,"nextRouteSeq":1,"airframes":[],"cabinTemplates":[],"manufacturerBacklog":{},"routeAssignments":[]},"cashByAirline":{}}}',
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
          fleet: createEmptyFleetState(),
          cashByAirline: {},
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
          fleet: createEmptyFleetState(),
          cashByAirline: {},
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
      JSON.stringify({
        schemaVersion: 2,
        state: {
          seed: 0,
          rngState: 0,
          turn: -1.5,
          datasetVersion: DEFAULT_DATASET_VERSION,
          scenarioId: DEFAULT_SCENARIO_ID,
          worldDelta: createEmptyWorldDelta(),
        },
      }),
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

  it('rejects v1 saves via loadSave with a calm message', () => {
    const v1Envelope = Object.freeze({
      schemaVersion: 1,
      state: Object.freeze({ seed: 77, rngState: 88, turn: 5 }),
    });

    const storage = createMemoryStorage();
    storage.data.set(SAVE_STORAGE_KEY, JSON.stringify(v1Envelope));
    const loaded = loadSave(storage);
    expect(loaded).toEqual({
      ok: false,
      message: 'This save file uses an older format that cannot be upgraded.',
    });
    if (!loaded.ok) {
      assertCalmPlayerMessage(loaded.message);
    }
  });

  it('rejects __proto__ keys across nested JSON payloads without polluting Object.prototype', () => {
    const nestedProtoPayloads = [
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

describe('fleetStateSchema adversarial rejection', () => {
  function wrapFleet(fleet: unknown): string {
    return JSON.stringify({
      schemaVersion: 2,
      state: {
        seed: 1,
        rngState: 1,
        turn: 0,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet,
        cashByAirline: {},
      },
    });
  }

  function makeValidAirframe(id = 'af-000001') {
    return {
      airframeId: id,
      modelId: 'a320neo',
      ownerId: 'airline-a',
      ownershipType: 'owned' as const,
      status: 'active' as const,
      orderTurn: 2,
      deliveryTurn: 5,
      ageTurns: 10,
      flightHours: 1200,
      condition: 0.9,
      cabinTemplateId: 'tpl-1',
      homeBaseAirportId: 'lhr' as string | null,
    };
  }

  function makeValidTemplate(id = 'tpl-1') {
    return {
      templateId: id,
      airlineId: 'airline-a',
      modelId: 'a320neo',
      name: 'Standard Layout',
      sections: [
        {
          cabin: 'economy' as const,
          lengthShare: 1,
          abreastLayout: '3-3',
          pitchIn: 30,
          seatType: 'standard' as const,
          amenities: { wifi: true, power: false, ife: true },
        },
      ],
    };
  }

  function makeValidServiceProfile() {
    return {
      light_snack: 'free' as const,
      hot_meal: 'unavailable' as const,
      non_alcoholic_beverages: 'free' as const,
      alcoholic_beverages: 'unavailable' as const,
      headphones: 'free' as const,
      blanket_and_pillow: 'unavailable' as const,
      amenity_kit: 'unavailable' as const,
    };
  }

  function makeValidAssignment(id = 'rt-1') {
    return {
      assignmentId: id,
      airframeId: 'af-000001',
      airlineId: 'airline-a',
      originAirportId: 'lhr',
      destinationAirportId: 'jfk',
      directionMode: 'round_trip' as const,
      status: 'active' as const,
      serviceMode: 'passenger' as const,
      frequencyPerTurn: 7,
      fares: { economy: 500 },
      cargoRatePerTon: null,
      serviceByCabin: { economy: makeValidServiceProfile() },
      groundQuality: 0.85,
    };
  }

  it('rejects invalid airframes, duplicates, extra keys, and sequence bounds', () => {
    const invalidFleets: ReadonlyArray<unknown> = [
      { ...createEmptyFleetState(), nextAirframeSeq: 0 },
      { ...createEmptyFleetState(), nextAirframeSeq: -1 },
      { ...createEmptyFleetState(), nextAirframeSeq: 1.5 },
      { ...createEmptyFleetState(), extra: true },
      { ...createEmptyFleetState(), airframes: [{ ...makeValidAirframe(), extra: true }] },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), orderTurn: 6, deliveryTurn: 5 }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [makeValidAirframe('af-1'), makeValidAirframe('af-1')],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), ownershipType: 'leased' }],
      },
      { ...createEmptyFleetState(), airframes: [{ ...makeValidAirframe(), status: 'scrapped' }] },
      { ...createEmptyFleetState(), airframes: [{ ...makeValidAirframe(), condition: -0.01 }] },
      { ...createEmptyFleetState(), airframes: [{ ...makeValidAirframe(), condition: 1.01 }] },
      { ...createEmptyFleetState(), airframes: [{ ...makeValidAirframe(), flightHours: -1 }] },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), flightHours: Number.POSITIVE_INFINITY }],
      },
      { ...createEmptyFleetState(), airframes: [{ ...makeValidAirframe(), ageTurns: 1.5 }] },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), cabinTemplateId: '__proto__' }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), homeBaseAirportId: '__proto__' }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), homeBaseAirportId: '' }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), homeBaseAirportId: 'bad id' }],
      },
      { ...createEmptyFleetState(), nextRouteSeq: 0 },
      { ...createEmptyFleetState(), nextRouteSeq: -1 },
      { ...createEmptyFleetState(), nextRouteSeq: 1.5 },
      { ...createEmptyFleetState(), nextRouteSeq: Number.MAX_SAFE_INTEGER + 1 },
    ];

    for (const fleet of invalidFleets) {
      expect(fleetStateSchema.safeParse(fleet).success).toBe(false);
      const result = deserializeSave(wrapFleet(fleet));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }
  });

  it('rejects invalid cabin templates, malformed layouts, mealService, and duplicate cabins', () => {
    const baseSection = {
      cabin: 'economy' as const,
      lengthShare: 1,
      abreastLayout: '3-3',
      pitchIn: 30,
      seatType: 'standard' as const,
      amenities: { wifi: true, power: false, ife: true },
    };
    const invalidFleets: ReadonlyArray<unknown> = [
      {
        ...createEmptyFleetState(),
        cabinTemplates: [makeValidTemplate('tpl-1'), makeValidTemplate('tpl-1')],
      },
      { ...createEmptyFleetState(), cabinTemplates: [{ ...makeValidTemplate(), name: '   ' }] },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [{ ...makeValidTemplate(), name: 'x'.repeat(129) }],
      },
      { ...createEmptyFleetState(), cabinTemplates: [{ ...makeValidTemplate(), sections: [] }] },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          {
            ...makeValidTemplate(),
            sections: [
              { ...baseSection, cabin: 'economy', lengthShare: 0.2 },
              { ...baseSection, cabin: 'premium_economy', lengthShare: 0.2 },
              { ...baseSection, cabin: 'business', lengthShare: 0.2 },
              { ...baseSection, cabin: 'first', lengthShare: 0.2 },
              { ...baseSection, cabin: 'economy', lengthShare: 0.2 },
            ],
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          {
            ...makeValidTemplate(),
            sections: [
              { ...baseSection, cabin: 'economy', lengthShare: 0.5 },
              { ...baseSection, cabin: 'economy', lengthShare: 0.5 },
            ],
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          {
            ...makeValidTemplate(),
            sections: [
              { ...baseSection, cabin: 'economy', lengthShare: 0.6 },
              { ...baseSection, cabin: 'business', lengthShare: 0.4001 },
            ],
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          { ...makeValidTemplate(), sections: [{ ...baseSection, abreastLayout: '0-3' }] },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          { ...makeValidTemplate(), sections: [{ ...baseSection, abreastLayout: '3--3' }] },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          {
            ...makeValidTemplate(),
            sections: [{ ...baseSection, abreastLayout: '1-'.repeat(17) + '1' }],
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [{ ...makeValidTemplate(), sections: [{ ...baseSection, pitchIn: 0 }] }],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          {
            ...makeValidTemplate(),
            sections: [
              {
                ...baseSection,
                amenities: { wifi: true, power: true, ife: true, mealService: 'hot' },
              },
            ],
          },
        ],
      },
    ];

    for (const fleet of invalidFleets) {
      expect(fleetStateSchema.safeParse(fleet).success).toBe(false);
    }

    const nearOneValid: FleetState = {
      ...createEmptyFleetState(),
      cabinTemplates: [
        {
          ...makeValidTemplate(),
          sections: [
            { ...baseSection, cabin: 'economy', lengthShare: 0.3 },
            { ...baseSection, cabin: 'business', lengthShare: 0.7 },
          ],
        },
      ],
    };
    expect(fleetStateSchema.safeParse(nearOneValid).success).toBe(true);
  });

  it('rejects invalid route assignments, fares, mealServiceByCabin, and forbidden keys', () => {
    const invalidFleets: ReadonlyArray<unknown> = [
      {
        ...createEmptyFleetState(),
        routeAssignments: [makeValidAssignment('rt-1'), makeValidAssignment('rt-1')],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), destinationAirportId: 'lhr' }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), frequencyPerTurn: 0 }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), groundQuality: 1.01 }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), fares: { economy: 0 } }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), fares: { economy: -10 } }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), fares: { economy: 99.5 } }],
      },
      { ...createEmptyFleetState(), routeAssignments: [{ ...makeValidAssignment(), fares: [] }] },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), fares: { constructor: 100 } }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), mealServiceByCabin: { economy: 'hot' } }],
      },
      { ...createEmptyFleetState(), manufacturerBacklog: [] },
      { ...createEmptyFleetState(), manufacturerBacklog: { constructor: { queuedUnits: 1 } } },
      { ...createEmptyFleetState(), manufacturerBacklog: { a320neo: { queuedUnits: -1 } } },
      {
        ...createEmptyFleetState(),
        manufacturerBacklog: { a320neo: { queuedUnits: 1, extra: 2 } },
      },
    ];

    for (const fleet of invalidFleets) {
      expect(fleetStateSchema.safeParse(fleet).success).toBe(false);
    }

    const protoFleetJsons = [
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{},"modifiers":[]},"fleet":{"nextAirframeSeq":1,"nextRouteSeq":1,"airframes":[],"cabinTemplates":[],"manufacturerBacklog":{"__proto__":{"queuedUnits":1}},"routeAssignments":[]},"cashByAirline":{}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{},"modifiers":[]},"fleet":{"nextAirframeSeq":1,"nextRouteSeq":1,"airframes":[],"cabinTemplates":[],"manufacturerBacklog":{},"routeAssignments":[{"assignmentId":"rt-1","airframeId":"af-1","airlineId":"airline-a","originAirportId":"lhr","destinationAirportId":"jfk","directionMode":"round_trip","status":"active","serviceMode":"passenger","frequencyPerTurn":1,"fares":{"__proto__":{"polluted":true}},"cargoRatePerTon":null,"serviceByCabin":{},"groundQuality":0.5}]},"cashByAirline":{}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{},"modifiers":[]},"fleet":{"nextAirframeSeq":1,"nextRouteSeq":1,"airframes":[],"cabinTemplates":[],"manufacturerBacklog":{},"routeAssignments":[{"assignmentId":"rt-1","airframeId":"af-1","airlineId":"airline-a","originAirportId":"lhr","destinationAirportId":"jfk","directionMode":"round_trip","status":"active","serviceMode":"passenger","frequencyPerTurn":1,"fares":{},"cargoRatePerTon":null,"serviceByCabin":{"__proto__":{"polluted":true}},"groundQuality":0.5}]},"cashByAirline":{}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{},"modifiers":[]},"fleet":{"nextAirframeSeq":1,"nextRouteSeq":1,"airframes":[],"cabinTemplates":[],"manufacturerBacklog":{},"routeAssignments":[{"assignmentId":"rt-1","airframeId":"af-1","airlineId":"airline-a","originAirportId":"lhr","destinationAirportId":"jfk","directionMode":"round_trip","status":"active","serviceMode":"passenger","frequencyPerTurn":1,"fares":{},"cargoRatePerTon":null,"serviceByCabin":{"economy":{"light_snack":"free","hot_meal":"free","non_alcoholic_beverages":"free","alcoholic_beverages":"free","headphones":"free","blanket_and_pillow":"free","amenity_kit":"free","__proto__":{"polluted":true}}},"groundQuality":0.5}]},"cashByAirline":{}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{},"modifiers":[]},"fleet":{"nextAirframeSeq":1,"nextRouteSeq":1,"airframes":[],"cabinTemplates":[],"manufacturerBacklog":{},"routeAssignments":[],"__proto__":{"polluted":true}},"cashByAirline":{}}}',
      '{"schemaVersion":2,"state":{"seed":1,"rngState":1,"turn":0,"datasetVersion":"v1","scenarioId":"default","worldDelta":{"regions":{},"airports":{},"bridges":{},"affinities":{},"modifiers":[]},"fleet":{"nextAirframeSeq":1,"nextRouteSeq":1,"airframes":[],"cabinTemplates":[],"manufacturerBacklog":{},"routeAssignments":[]},"cashByAirline":{"__proto__":100}}}',
    ];
    for (const json of protoFleetJsons) {
      const result = deserializeSave(json);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmPlayerMessage(result.message);
      }
    }
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('enforces bounded fleet collection caps', () => {
    const oversizedBacklog: Record<string, { readonly queuedUnits: number }> = {};
    for (let index = 0; index <= MAX_BACKLOG_MODELS; index += 1) {
      oversizedBacklog[`m${String(index)}`] = { queuedUnits: 1 };
    }
    expect(
      fleetStateSchema.safeParse({
        ...createEmptyFleetState(),
        manufacturerBacklog: oversizedBacklog,
      }).success,
    ).toBe(false);

    const oversizedAirframes = Array.from({ length: MAX_FLEET_AIRFRAMES + 1 }, (_, index) =>
      makeValidAirframe(`af-${String(index)}`),
    );
    expect(
      fleetStateSchema.safeParse({
        ...createEmptyFleetState(),
        airframes: oversizedAirframes,
      }).success,
    ).toBe(false);

    const oversizedTemplates = Array.from({ length: MAX_CABIN_TEMPLATES + 1 }, (_, index) =>
      makeValidTemplate(`tpl-${String(index)}`),
    );
    expect(
      fleetStateSchema.safeParse({
        ...createEmptyFleetState(),
        cabinTemplates: oversizedTemplates,
      }).success,
    ).toBe(false);

    const oversizedAssignments = Array.from({ length: MAX_ROUTE_ASSIGNMENTS + 1 }, (_, index) =>
      makeValidAssignment(`rt-${String(index)}`),
    );
    expect(
      fleetStateSchema.safeParse({
        ...createEmptyFleetState(),
        routeAssignments: oversizedAssignments,
      }).success,
    ).toBe(false);
  });

  it('rejects non-finite, unsafe-integer, non-plain, unknown-key, and non-enumerable-proto fares and preserves exactOptionalPropertyTypes', () => {
    class CustomFares {
      public readonly economy = 500;
    }

    const nonEnumProtoFares: Record<string, unknown> = { economy: 500 };
    Object.defineProperty(nonEnumProtoFares, '__proto__', {
      value: { business: 900 },
      enumerable: false,
    });

    const nonEnumProtoBacklog: Record<string, unknown> = { a320neo: { queuedUnits: 1 } };
    Object.defineProperty(nonEnumProtoBacklog, '__proto__', {
      value: { queuedUnits: 99 },
      enumerable: false,
    });

    const invalidFaresValues: ReadonlyArray<unknown> = [
      null,
      42,
      '500',
      [],
      new Date(),
      new Map([['economy', 500]]),
      new CustomFares(),
      { super_first: 500 },
      { economy: Number.NaN },
      { economy: Number.POSITIVE_INFINITY },
      { economy: Number.NEGATIVE_INFINITY },
      { economy: Number.MAX_SAFE_INTEGER + 1 },
      { first: 0 },
      { business: -1 },
      { premium_economy: 250.25 },
      nonEnumProtoFares,
    ];

    for (const fares of invalidFaresValues) {
      const candidate = {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), fares }],
      };
      expect(fleetStateSchema.safeParse(candidate).success).toBe(false);
    }

    expect(
      fleetStateSchema.safeParse({
        ...createEmptyFleetState(),
        manufacturerBacklog: nonEnumProtoBacklog,
      }).success,
    ).toBe(false);

    const nullProtoFares = Object.assign(Object.create(null) as Record<string, unknown>, {
      economy: 500,
    });
    const nullProtoResult = fleetStateSchema.safeParse({
      ...createEmptyFleetState(),
      routeAssignments: [{ ...makeValidAssignment(), fares: nullProtoFares }],
    });
    expect(nullProtoResult.success).toBe(true);

    const withUndefinedFares = fleetStateSchema.safeParse({
      ...createEmptyFleetState(),
      routeAssignments: [
        {
          ...makeValidAssignment(),
          fares: { economy: 500, business: undefined },
        },
      ],
    });
    expect(withUndefinedFares.success).toBe(true);
    if (withUndefinedFares.success) {
      const parsedFares = withUndefinedFares.data.routeAssignments[0]?.fares;
      expect(parsedFares).toEqual({ economy: 500 });
      expect(Object.prototype.hasOwnProperty.call(parsedFares, 'business')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(parsedFares, 'premium_economy')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(parsedFares, 'first')).toBe(false);
    }

    const baseSection = {
      cabin: 'economy' as const,
      lengthShare: 1,
      abreastLayout: '3-3',
      pitchIn: 30,
      seatType: 'standard' as const,
      amenities: { wifi: true, power: false, ife: true },
    };
    const invalidSectionAndFieldFleets: ReadonlyArray<unknown> = [
      { ...createEmptyFleetState(), nextAirframeSeq: Number.MAX_SAFE_INTEGER + 1 },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), condition: Number.NaN }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), flightHours: Number.NaN }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), orderTurn: -1 }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), ageTurns: -1 }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), cabinTemplateId: '' }],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          { ...makeValidTemplate(), sections: [{ ...baseSection, lengthShare: 0 }] },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          { ...makeValidTemplate(), sections: [{ ...baseSection, lengthShare: Number.NaN }] },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          {
            ...makeValidTemplate(),
            sections: [
              { ...baseSection, cabin: 'economy', lengthShare: 0.5 },
              { ...baseSection, cabin: 'business', lengthShare: 0.5 + 1e-8 },
            ],
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          { ...makeValidTemplate(), sections: [{ ...baseSection, abreastLayout: '' }] },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          { ...makeValidTemplate(), sections: [{ ...baseSection, abreastLayout: '3-3 ' }] },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          { ...makeValidTemplate(), sections: [{ ...baseSection, abreastLayout: '03-3' }] },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          { ...makeValidTemplate(), sections: [{ ...baseSection, pitchIn: Number.NaN }] },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          {
            ...makeValidTemplate(),
            sections: [{ ...baseSection, pitchIn: Number.POSITIVE_INFINITY }],
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          {
            ...makeValidTemplate(),
            sections: [{ ...baseSection, amenities: { wifi: true, power: false } }],
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        cabinTemplates: [
          {
            ...makeValidTemplate(),
            sections: [{ ...baseSection, amenities: { wifi: 'yes', power: false, ife: true } }],
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), frequencyPerTurn: -1 }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), frequencyPerTurn: Number.NaN }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), frequencyPerTurn: Number.POSITIVE_INFINITY },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), groundQuality: -0.01 }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), groundQuality: Number.NaN }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceMode: 'charter' }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), originAirportId: '__proto__' }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), assignmentId: 'constructor' }],
      },
    ];

    for (const fleet of invalidSectionAndFieldFleets) {
      expect(fleetStateSchema.safeParse(fleet).success).toBe(false);
    }

    const validBoundaryFleet: FleetState = {
      nextAirframeSeq: Number.MAX_SAFE_INTEGER,
      nextRouteSeq: Number.MAX_SAFE_INTEGER,
      airframes: [
        {
          ...makeValidAirframe(),
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 0,
          flightHours: 0,
          condition: 0,
          cabinTemplateId: null,
          homeBaseAirportId: null,
        },
        {
          ...makeValidAirframe('af-000002'),
          condition: 1,
        },
      ],
      cabinTemplates: [
        {
          ...makeValidTemplate(),
          name: '  A320 Standard  ',
          sections: [
            { ...baseSection, cabin: 'economy', lengthShare: 0.5 },
            { ...baseSection, cabin: 'business', lengthShare: 0.5 + 5e-10 },
          ],
        },
      ],
      manufacturerBacklog: {},
      routeAssignments: [
        {
          ...makeValidAssignment(),
          groundQuality: 0,
          fares: { first: Number.MAX_SAFE_INTEGER },
        },
        {
          ...makeValidAssignment('rt-2'),
          directionMode: 'one_way',
          status: 'paused',
          serviceMode: 'cargo',
          cargoRatePerTon: Number.MAX_SAFE_INTEGER,
          serviceByCabin: {},
          groundQuality: 1,
          fares: {},
        },
      ],
    };
    expect(fleetStateSchema.safeParse(validBoundaryFleet).success).toBe(true);
  });

  it('validates directionMode, status, integer frequencyPerTurn, cargoRatePerTon, serviceByCabin, and cashByAirline', () => {
    const validProfile = makeValidServiceProfile();
    const { amenity_kit: _omitted, ...missingItemProfile } = validProfile;
    expect(_omitted).toBe('unavailable');

    class CustomServiceMap {
      public readonly economy = validProfile;
    }
    class CustomProfile {
      public readonly light_snack = 'free';
      public readonly hot_meal = 'free';
      public readonly non_alcoholic_beverages = 'free';
      public readonly alcoholic_beverages = 'free';
      public readonly headphones = 'free';
      public readonly blanket_and_pillow = 'free';
      public readonly amenity_kit = 'free';
    }

    const nonEnumProtoOuter: Record<string, unknown> = { economy: validProfile };
    Object.defineProperty(nonEnumProtoOuter, '__proto__', {
      value: { first: validProfile },
      enumerable: false,
    });
    const nonEnumProtoInner: Record<string, unknown> = { ...validProfile };
    Object.defineProperty(nonEnumProtoInner, '__proto__', {
      value: { polluted: true },
      enumerable: false,
    });

    const invalidRouteFleets: ReadonlyArray<unknown> = [
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), directionMode: 'triangle' }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), status: 'suspended' }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), frequencyPerTurn: 1.5 }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), frequencyPerTurn: Number.MAX_SAFE_INTEGER + 1 },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceMode: 'passenger', cargoRatePerTon: 1000 },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceMode: 'cargo', fares: {}, cargoRatePerTon: null },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceMode: 'both', cargoRatePerTon: null },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceMode: 'cargo', fares: {}, cargoRatePerTon: 0 },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceMode: 'cargo', fares: {}, cargoRatePerTon: 1200.5 },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceMode: 'cargo', fares: {}, cargoRatePerTon: -100 },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceMode: 'cargo',
            fares: {},
            cargoRatePerTon: Number.MAX_SAFE_INTEGER + 1,
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceByCabin: null }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceByCabin: [] }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceByCabin: new CustomServiceMap() }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceByCabin: nonEnumProtoOuter }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceByCabin: { super_first: validProfile } },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceByCabin: { economy: null } }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceByCabin: { economy: [] } }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceByCabin: { economy: new CustomProfile() } },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceByCabin: { economy: nonEnumProtoInner } },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceByCabin: { economy: missingItemProfile } },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceByCabin: { economy: { ...validProfile, champagne: 'free' } },
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceByCabin: { economy: { ...validProfile, hot_meal: 'paid' } },
          },
        ],
      },
    ];

    for (const fleet of invalidRouteFleets) {
      expect(fleetStateSchema.safeParse(fleet).success).toBe(false);
    }

    const parsedAllCabins = fleetStateSchema.safeParse({
      ...createEmptyFleetState(),
      routeAssignments: [
        {
          ...makeValidAssignment(),
          serviceByCabin: {
            economy: validProfile,
            premium_economy: validProfile,
            business: validProfile,
            first: validProfile,
          },
        },
        {
          ...makeValidAssignment('rt-undef'),
          serviceByCabin: {
            economy: validProfile,
            business: undefined,
          },
        },
      ],
    });
    expect(parsedAllCabins.success).toBe(true);
    if (parsedAllCabins.success) {
      const undefService = parsedAllCabins.data.routeAssignments[1]?.serviceByCabin;
      expect(undefService).toEqual({ economy: validProfile });
      expect(Object.prototype.hasOwnProperty.call(undefService, 'business')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(undefService, 'premium_economy')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(undefService, 'first')).toBe(false);
    }

    const nullProtoInner = Object.assign(
      Object.create(null) as Record<string, unknown>,
      validProfile,
    );
    const nullProtoOuter = Object.assign(Object.create(null) as Record<string, unknown>, {
      economy: nullProtoInner,
    });
    expect(
      fleetStateSchema.safeParse({
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceByCabin: nullProtoOuter }],
      }).success,
    ).toBe(true);

    const baseState = {
      seed: 0,
      rngState: 0,
      turn: 0,
      datasetVersion: DEFAULT_DATASET_VERSION,
      scenarioId: DEFAULT_SCENARIO_ID,
      worldDelta: createEmptyWorldDelta(),
      fleet: createEmptyFleetState(),
    };
    const validCash = simulationStateSchema.safeParse({
      ...baseState,
      cashByAirline: {
        'air-a': 10_000_000,
        'air-b': -500_000.25,
        'air-c': 0,
      },
    });
    expect(validCash.success).toBe(true);

    const exactMaxAirlines: Record<string, number> = {};
    for (let index = 0; index < MAX_AIRLINES; index += 1) {
      exactMaxAirlines[`al-${String(index)}`] = index - 10;
    }
    expect(
      simulationStateSchema.safeParse({
        ...baseState,
        cashByAirline: exactMaxAirlines,
      }).success,
    ).toBe(true);

    const oversizedAirlines: Record<string, number> = {
      ...exactMaxAirlines,
      'al-overflow': 0,
    };
    const invalidCashMaps: ReadonlyArray<unknown> = [
      undefined,
      null,
      [],
      oversizedAirlines,
      { 'bad id': 100 },
      { constructor: 100 },
      { 'air-a': Number.NaN },
      { 'air-a': Number.POSITIVE_INFINITY },
      { 'air-a': Number.NEGATIVE_INFINITY },
      { 'air-a': '100' },
    ];
    for (const cashByAirline of invalidCashMaps) {
      expect(
        simulationStateSchema.safeParse({
          ...baseState,
          cashByAirline,
        }).success,
      ).toBe(false);
    }
  });

  it('closes T1 edge-case gaps for MAX_AIRLINES, homeBaseAirportId, frequencyPerTurn, cargoRatePerTon, serviceByCabin, and cashByAirline', () => {
    expect(MAX_AIRLINES).toBe(500);

    const validProfile = makeValidServiceProfile();
    const baseState = {
      seed: 0,
      rngState: 0,
      turn: 0,
      datasetVersion: DEFAULT_DATASET_VERSION,
      scenarioId: DEFAULT_SCENARIO_ID,
      worldDelta: createEmptyWorldDelta(),
      fleet: createEmptyFleetState(),
    };

    const { serviceByCabin: _droppedService, ...withoutServiceByCabin } = makeValidAssignment();
    expect(_droppedService).toBeDefined();

    const outerNullProtoForbidden = Object.assign(Object.create(null) as Record<string, unknown>, {
      economy: validProfile,
    });
    Object.defineProperty(outerNullProtoForbidden, '__proto__', {
      value: validProfile,
      enumerable: true,
    });

    const innerNullProtoForbidden = Object.assign(
      Object.create(null) as Record<string, unknown>,
      validProfile,
    );
    Object.defineProperty(innerNullProtoForbidden, '__proto__', {
      value: 'free',
      enumerable: true,
    });

    const invalidFleets: ReadonlyArray<unknown> = [
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), homeBaseAirportId: '   ' }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), homeBaseAirportId: ' lhr' }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), homeBaseAirportId: 'lhr ' }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), homeBaseAirportId: 'constructor' }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), homeBaseAirportId: 'prototype' }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), homeBaseAirportId: 'a'.repeat(65) }],
      },
      {
        ...createEmptyFleetState(),
        airframes: [{ ...makeValidAirframe(), homeBaseAirportId: undefined }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), frequencyPerTurn: Number.NEGATIVE_INFINITY },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceMode: 'passenger', cargoRatePerTon: 0 },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceMode: 'passenger', cargoRatePerTon: undefined },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceMode: 'cargo',
            fares: {},
            cargoRatePerTon: Number.NaN,
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceMode: 'cargo',
            fares: {},
            cargoRatePerTon: Number.POSITIVE_INFINITY,
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceMode: 'cargo',
            fares: {},
            cargoRatePerTon: Number.NEGATIVE_INFINITY,
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceMode: 'cargo', fares: {}, cargoRatePerTon: undefined },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceMode: 'both', cargoRatePerTon: 0 }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceMode: 'both', cargoRatePerTon: -1 }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceMode: 'both', cargoRatePerTon: 1.5 }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceMode: 'both', cargoRatePerTon: Number.NaN },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceMode: 'both',
            cargoRatePerTon: Number.POSITIVE_INFINITY,
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceMode: 'both',
            cargoRatePerTon: Number.NEGATIVE_INFINITY,
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceMode: 'both',
            cargoRatePerTon: Number.MAX_SAFE_INTEGER + 1,
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceMode: 'both', cargoRatePerTon: undefined },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [withoutServiceByCabin],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceByCabin: { constructor: validProfile } },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          { ...makeValidAssignment(), serviceByCabin: { prototype: validProfile } },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [{ ...makeValidAssignment(), serviceByCabin: outerNullProtoForbidden }],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceByCabin: { economy: { ...validProfile, constructor: 'free' } },
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceByCabin: { economy: { ...validProfile, prototype: 'free' } },
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceByCabin: { economy: innerNullProtoForbidden },
          },
        ],
      },
      {
        ...createEmptyFleetState(),
        routeAssignments: [
          {
            ...makeValidAssignment(),
            serviceByCabin: { economy: { ...validProfile, light_snack: undefined } },
          },
        ],
      },
    ];

    for (const fleet of invalidFleets) {
      expect(fleetStateSchema.safeParse(fleet).success).toBe(false);
    }

    const validBoundaryFleet: FleetState = {
      ...createEmptyFleetState(),
      airframes: [{ ...makeValidAirframe(), homeBaseAirportId: 'a'.repeat(64) }],
      routeAssignments: [{ ...makeValidAssignment(), frequencyPerTurn: Number.MAX_SAFE_INTEGER }],
    };
    expect(fleetStateSchema.safeParse(validBoundaryFleet).success).toBe(true);

    class CustomCashMap {
      public readonly airlineA = 100;
    }

    const nonEnumProtoCash: Record<string, unknown> = { 'air-a': 100 };
    Object.defineProperty(nonEnumProtoCash, '__proto__', {
      value: 50,
      enumerable: false,
    });

    const nullProtoCashForbidden = Object.assign(Object.create(null) as Record<string, unknown>, {
      'air-a': 100,
    });
    Object.defineProperty(nullProtoCashForbidden, '__proto__', {
      value: 50,
      enumerable: true,
    });

    for (const badCash of [
      { prototype: 100 },
      nonEnumProtoCash,
      nullProtoCashForbidden,
      new Date(),
      new Map([['air-a', 100]]),
      new CustomCashMap(),
    ]) {
      expect(
        simulationStateSchema.safeParse({
          ...baseState,
          cashByAirline: badCash,
        }).success,
      ).toBe(false);
    }

    const nullProtoCashValid = Object.assign(Object.create(null) as Record<string, unknown>, {
      'air-a': 250,
      'air-b': -125.5,
    });
    const parsedNullProtoCash = simulationStateSchema.safeParse({
      ...baseState,
      cashByAirline: nullProtoCashValid,
    });
    expect(parsedNullProtoCash.success).toBe(true);
    if (parsedNullProtoCash.success) {
      expect(parsedNullProtoCash.data.cashByAirline).toEqual({ 'air-a': 250, 'air-b': -125.5 });
    }

    const negZeroState: SimulationState = {
      ...baseState,
      cashByAirline: { 'air-a': -0 },
    };
    expect(simulationStateSchema.safeParse(negZeroState).success).toBe(true);
    const roundTrippedNegZero = deserializeSave(serializeSave(negZeroState));
    expect(roundTrippedNegZero.ok).toBe(true);
    if (roundTrippedNegZero.ok) {
      expect(Object.is(roundTrippedNegZero.state.cashByAirline['air-a'], 0)).toBe(true);
    }
  });
});
