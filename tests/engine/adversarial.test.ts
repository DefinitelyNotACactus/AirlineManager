import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  EMPTY_WORLD_DELTA,
  advanceTurn,
  createEmptyFleetState,
  createEmptyWorldDelta,
  createInitialState,
  nextRandom,
  normalizeSeed,
} from '@/engine';
import type { CampaignWorldDelta, SimulationState, TimedWorldModifier } from '@/engine';

const MAX_UINT32 = 0xffffffff;
const UINT32_OVERFLOW = 2 ** 32;
const SOAK_TURNS = 500;

function assertValidUint32(value: number): void {
  expect(Number.isFinite(value)).toBe(true);
  expect(Number.isNaN(value)).toBe(false);
  expect(Number.isInteger(value)).toBe(true);
  expect(Object.is(value, -0)).toBe(false);
  expect(value).toBeGreaterThanOrEqual(0);
  expect(value).toBeLessThanOrEqual(MAX_UINT32);
}

function assertValidUnitFloat(value: number): void {
  expect(Number.isFinite(value)).toBe(true);
  expect(Number.isNaN(value)).toBe(false);
  expect(Object.is(value, -0)).toBe(false);
  expect(value).toBeGreaterThanOrEqual(0);
  expect(value).toBeLessThan(1);
  expect(value).not.toBe(1);
}

describe('normalizeSeed adversarial edge cases', () => {
  it('handles negative zero, negative integers, overflow, fractional, and non-finite inputs', () => {
    expect(Object.is(normalizeSeed(-0), 0)).toBe(true);
    expect(normalizeSeed(-1)).toBe(MAX_UINT32);
    expect(normalizeSeed(UINT32_OVERFLOW)).toBe(0);
    expect(normalizeSeed(UINT32_OVERFLOW + 7)).toBe(7);
    expect(normalizeSeed(42.9)).toBe(42);
    expect(normalizeSeed(-42.9)).toBe(UINT32_OVERFLOW - 42);
    expect(Object.is(normalizeSeed(Number.NaN), 0)).toBe(true);
    expect(Object.is(normalizeSeed(Number.POSITIVE_INFINITY), 0)).toBe(true);
    expect(Object.is(normalizeSeed(Number.NEGATIVE_INFINITY), 0)).toBe(true);
  });

  it('always returns a valid unsigned 32-bit integer for extreme finite values', () => {
    const extremeInputs = [
      Number.MAX_SAFE_INTEGER,
      Number.MIN_SAFE_INTEGER,
      Number.MAX_VALUE,
      -Number.MAX_VALUE,
      Number.MIN_VALUE,
      -Number.MIN_VALUE,
    ];

    for (const input of extremeInputs) {
      assertValidUint32(normalizeSeed(input));
    }
  });
});

describe('nextRandom adversarial edge cases', () => {
  it('produces valid uint32 nextState and unit interval value for adversarial rngState inputs', () => {
    const adversarialInputs = [
      0,
      -0,
      -1,
      -42.9,
      0.5,
      42.9,
      MAX_UINT32,
      UINT32_OVERFLOW,
      UINT32_OVERFLOW + 7,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER,
      Number.MIN_SAFE_INTEGER,
    ];

    for (const input of adversarialInputs) {
      const result = nextRandom(input);
      assertValidUint32(result.nextState);
      assertValidUnitFloat(result.value);
    }
  });

  it('normalizes equivalent inputs to identical results and wraps MAX_UINT32 cleanly', () => {
    const zeroResult = nextRandom(0);
    expect(nextRandom(-0)).toEqual(zeroResult);
    expect(nextRandom(Number.NaN)).toEqual(zeroResult);
    expect(nextRandom(Number.POSITIVE_INFINITY)).toEqual(zeroResult);
    expect(nextRandom(Number.NEGATIVE_INFINITY)).toEqual(zeroResult);
    expect(nextRandom(UINT32_OVERFLOW)).toEqual(zeroResult);

    expect(nextRandom(-1)).toEqual(nextRandom(MAX_UINT32));
    expect(nextRandom(42.9)).toEqual(nextRandom(42));
    expect(nextRandom(UINT32_OVERFLOW + 7)).toEqual(nextRandom(7));

    const maxWrapResult = nextRandom(MAX_UINT32);
    expect(maxWrapResult.nextState).toBe(0x6d2b79f4);
    assertValidUnitFloat(maxWrapResult.value);
  });

  it('produces non-degenerate outputs across consecutive calls', () => {
    const seenValues = new Set<number>();
    let state = 0;

    for (let step = 0; step < 32; step += 1) {
      const result = nextRandom(state);
      assertValidUint32(result.nextState);
      assertValidUnitFloat(result.value);
      seenValues.add(result.value);
      state = result.nextState;
    }

    expect(seenValues.size).toBe(32);
  });
});

describe('createInitialState and advanceTurn adversarial checks', () => {
  it('normalizes edge-case seeds in createInitialState', () => {
    const cases: ReadonlyArray<readonly [number, number]> = [
      [-0, 0],
      [-1, MAX_UINT32],
      [UINT32_OVERFLOW, 0],
      [UINT32_OVERFLOW + 7, 7],
      [42.9, 42],
      [Number.NaN, 0],
      [Number.POSITIVE_INFINITY, 0],
      [Number.NEGATIVE_INFINITY, 0],
    ];

    for (const [rawSeed, expected] of cases) {
      const state = createInitialState(rawSeed);
      expect(state).toEqual({
        seed: expected,
        rngState: expected,
        turn: 0,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: {},
      });
      assertValidUint32(state.seed);
      assertValidUint32(state.rngState);
    }
  });

  it('enforces immutability with Object.freeze while advancing turn and rngState', () => {
    const initial = Object.freeze(createInitialState(123456));
    const snapshots: SimulationState[] = [initial];

    let current = initial;
    for (let turn = 1; turn <= 10; turn += 1) {
      const expectedNextRngState = nextRandom(current.rngState).nextState;
      const next = Object.freeze(advanceTurn(current));

      expect(next).not.toBe(current);
      expect(next.seed).toBe(123456);
      expect(next.turn).toBe(turn);
      expect(next.rngState).toBe(expectedNextRngState);
      expect(next.datasetVersion).toBe(DEFAULT_DATASET_VERSION);
      expect(next.scenarioId).toBe(DEFAULT_SCENARIO_ID);
      assertValidUint32(next.rngState);

      snapshots.push(next);
      current = next;
    }

    expect(snapshots[0]).toEqual({
      seed: 123456,
      rngState: 123456,
      turn: 0,
      datasetVersion: DEFAULT_DATASET_VERSION,
      scenarioId: DEFAULT_SCENARIO_ID,
      worldDelta: createEmptyWorldDelta(),
      fleet: createEmptyFleetState(),
      cashByAirline: {},
    });
    expect(snapshots[10]?.turn).toBe(10);
  });

  it('normalizes malformed rngState inputs passed to advanceTurn', () => {
    const malformedStates: ReadonlyArray<SimulationState> = [
      Object.freeze({
        seed: 7,
        rngState: MAX_UINT32,
        turn: 0,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: {},
      }),
      Object.freeze({
        seed: 7,
        rngState: -1,
        turn: 3,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: {},
      }),
      Object.freeze({
        seed: 7,
        rngState: 42.9,
        turn: 5,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: {},
      }),
      Object.freeze({
        seed: 7,
        rngState: Number.NaN,
        turn: 9,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: {},
      }),
      Object.freeze({
        seed: 7,
        rngState: Number.NEGATIVE_INFINITY,
        turn: 12,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: {},
      }),
    ];

    for (const state of malformedStates) {
      const next = advanceTurn(state);
      expect(next.seed).toBe(state.seed);
      expect(next.turn).toBe(state.turn + 1);
      assertValidUint32(next.rngState);
    }
  });

  it('produces distinct trajectories for distinct seeds', () => {
    const seedPairs: ReadonlyArray<readonly [number, number]> = [
      [0, 1],
      [1, 2],
      [42, 43],
      [0, MAX_UINT32],
    ];

    for (const [seedA, seedB] of seedPairs) {
      let stateA = createInitialState(seedA);
      let stateB = createInitialState(seedB);
      const trajectoryA: number[] = [];
      const trajectoryB: number[] = [];

      for (let step = 0; step < 25; step += 1) {
        stateA = advanceTurn(stateA);
        stateB = advanceTurn(stateB);
        trajectoryA.push(stateA.rngState);
        trajectoryB.push(stateB.rngState);
      }

      expect(trajectoryA).not.toEqual(trajectoryB);
    }
  });
});

describe('500-turn deterministic soak verification', () => {
  it('replays identically from turn 0 to 500 with frozen states and strict invariants', () => {
    const seeds = [
      0,
      -0,
      -1,
      42.9,
      MAX_UINT32,
      UINT32_OVERFLOW,
      UINT32_OVERFLOW + 7,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    for (const rawSeed of seeds) {
      let runA = Object.freeze(createInitialState(rawSeed));
      let runB = Object.freeze(createInitialState(rawSeed));

      expect(runA.turn).toBe(0);
      expect(runB.turn).toBe(0);
      expect(runA).toEqual(runB);
      const expectedSeed = runA.seed;
      assertValidUint32(expectedSeed);
      assertValidUint32(runA.rngState);

      for (let expectedTurn = 1; expectedTurn <= SOAK_TURNS; expectedTurn += 1) {
        const previousRngState = runA.rngState;
        runA = Object.freeze(advanceTurn(runA));
        runB = Object.freeze(advanceTurn(runB));

        expect(runA).toEqual(runB);
        expect(runA.turn).toBe(expectedTurn);
        expect(runA.seed).toBe(expectedSeed);
        expect(Number.isFinite(runA.turn)).toBe(true);
        expect(Number.isNaN(runA.turn)).toBe(false);
        assertValidUint32(runA.seed);
        assertValidUint32(runA.rngState);
        expect(runA.rngState).not.toBe(previousRngState);
      }

      expect(runA.turn).toBe(SOAK_TURNS);
      expect(runB.turn).toBe(SOAK_TURNS);
    }
  });

  it('handles deeply frozen EMPTY_WORLD_DELTA and preserves order when pruning multiple expired modifiers', () => {
    const frozenEmptyState = Object.freeze(
      createInitialState(42, { worldDelta: EMPTY_WORLD_DELTA }),
    );
    const nextFromEmpty = advanceTurn(frozenEmptyState);
    expect(nextFromEmpty.turn).toBe(1);
    expect(nextFromEmpty.worldDelta).toBe(EMPTY_WORLD_DELTA);

    const modKeepA: TimedWorldModifier = {
      id: 'z-keep-1',
      targetType: 'region',
      targetId: 'lon',
      field: 'population',
      op: 'mul',
      value: 1.1,
      expiresTurn: 1,
    };
    const modExpire0: TimedWorldModifier = {
      id: 'a-expire-0',
      targetType: 'airport',
      targetId: 'lhr',
      field: 'minConnectionMinutes',
      op: 'add',
      value: 5,
      expiresTurn: 0,
    };
    const modKeepB: TimedWorldModifier = {
      id: 'b-keep-2',
      targetType: 'bridge',
      targetId: 'lon|lhr',
      field: 'transitCost',
      op: 'add',
      value: 2,
      expiresTurn: 2,
    };
    const modExpireNaN: TimedWorldModifier = {
      id: 'c-expire-nan',
      targetType: 'country',
      targetId: 'GB',
      field: 'gdpPerCapita',
      op: 'mul',
      value: 1.05,
      expiresTurn: Number.NaN,
    };

    const initialDelta: CampaignWorldDelta = Object.freeze({
      regions: Object.freeze({}),
      airports: Object.freeze({}),
      bridges: Object.freeze({}),
      affinities: Object.freeze({}),
      modifiers: Object.freeze([modKeepA, modExpire0, modKeepB, modExpireNaN]),
    });
    const initial = Object.freeze(createInitialState(99, { worldDelta: initialDelta }));

    const turn1 = advanceTurn(initial);
    expect(turn1.turn).toBe(1);
    expect(turn1.worldDelta.modifiers).toEqual([modKeepA, modKeepB]);
    expect(initial.worldDelta.modifiers).toHaveLength(4);
  });
});
