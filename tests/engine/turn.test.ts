import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  advanceTurn,
  createEmptyWorldDelta,
  createInitialState,
  nextRandom,
} from '@/engine';
import type { CampaignWorldDelta, SimulationState, TimedWorldModifier } from '@/engine';

const MAX_UINT32 = 4294967295;
const SOAK_TURNS = 500;

function makeWorldFields(
  datasetVersion = DEFAULT_DATASET_VERSION,
  scenarioId = DEFAULT_SCENARIO_ID,
  worldDelta: CampaignWorldDelta = createEmptyWorldDelta(),
): Pick<SimulationState, 'datasetVersion' | 'scenarioId' | 'worldDelta'> {
  return {
    datasetVersion,
    scenarioId,
    worldDelta,
  };
}

describe('createInitialState', () => {
  it('initializes turn to 0, defaults world ownership, and normalizes seed and rngState', () => {
    expect(createInitialState(42)).toEqual({
      seed: 42,
      rngState: 42,
      turn: 0,
      ...makeWorldFields(),
    });
    expect(createInitialState(-1)).toEqual({
      seed: MAX_UINT32,
      rngState: MAX_UINT32,
      turn: 0,
      ...makeWorldFields(),
    });
    expect(createInitialState(Number.NaN)).toEqual({
      seed: 0,
      rngState: 0,
      turn: 0,
      ...makeWorldFields(),
    });
    expect(createInitialState(Number.POSITIVE_INFINITY)).toEqual({
      seed: 0,
      rngState: 0,
      turn: 0,
      ...makeWorldFields(),
    });
  });

  it('creates a fresh empty worldDelta on each default call', () => {
    const first = createInitialState(1);
    const second = createInitialState(1);

    expect(first.worldDelta).not.toBe(second.worldDelta);
    expect(first.worldDelta.modifiers).not.toBe(second.worldDelta.modifiers);
  });

  it('applies explicit datasetVersion, scenarioId, and worldDelta options', () => {
    const worldDelta: CampaignWorldDelta = {
      regions: { lon: { populationMul: 1.1 } },
      airports: {},
      bridges: {},
      affinities: {},
      modifiers: [],
    };

    const state = createInitialState(77, {
      datasetVersion: 'world-custom-2027.01',
      scenarioId: 'era-1990',
      worldDelta,
    });

    expect(state).toEqual({
      seed: 77,
      rngState: 77,
      turn: 0,
      datasetVersion: 'world-custom-2027.01',
      scenarioId: 'era-1990',
      worldDelta,
    });
  });
});

describe('advanceTurn', () => {
  it('increments turn, steps rngState via nextRandom, preserves world ownership, and leaves input immutable', () => {
    const initial = Object.freeze(createInitialState(2025));
    const expectedNextRngState = nextRandom(initial.rngState).nextState;

    const next = advanceTurn(initial);

    expect(next).not.toBe(initial);
    expect(initial).toEqual({
      seed: 2025,
      rngState: 2025,
      turn: 0,
      ...makeWorldFields(),
    });
    expect(next).toEqual({
      seed: 2025,
      rngState: expectedNextRngState,
      turn: 1,
      ...makeWorldFields(),
    });
  });

  it('immutably prunes modifiers with expiresTurn < nextTurn and keeps expiresTurn === nextTurn', () => {
    const expiringNow: TimedWorldModifier = {
      id: 'mod-expire-0',
      targetType: 'region',
      targetId: 'lon',
      field: 'tourismAppeal',
      op: 'add',
      value: 0.1,
      expiresTurn: 0,
    };
    const expiringAtNextTurn: TimedWorldModifier = {
      id: 'mod-keep-1',
      targetType: 'country',
      targetId: 'GB',
      field: 'businessIndex',
      op: 'mul',
      value: 1.2,
      expiresTurn: 1,
    };
    const expiringLater: TimedWorldModifier = {
      id: 'mod-keep-3',
      targetType: 'affinity',
      targetId: 'fra|lon',
      field: 'affinityMultiplier',
      op: 'mul',
      value: 1.5,
      expiresTurn: 3,
    };

    const regions = Object.freeze({ lon: Object.freeze({ populationMul: 1.05 }) });
    const airports = Object.freeze({});
    const bridges = Object.freeze({});
    const affinities = Object.freeze({});
    const modifiers = Object.freeze([expiringNow, expiringAtNextTurn, expiringLater]);
    const initialDelta: CampaignWorldDelta = Object.freeze({
      regions,
      airports,
      bridges,
      affinities,
      modifiers,
    });
    const initial = Object.freeze(
      createInitialState(100, {
        datasetVersion: 'ds-v2',
        scenarioId: 'sc-v2',
        worldDelta: initialDelta,
      }),
    );

    const turn1 = advanceTurn(initial);
    expect(turn1.turn).toBe(1);
    expect(turn1.datasetVersion).toBe('ds-v2');
    expect(turn1.scenarioId).toBe('sc-v2');
    expect(turn1.worldDelta).not.toBe(initialDelta);
    expect(turn1.worldDelta.modifiers).not.toBe(modifiers);
    expect(turn1.worldDelta.regions).toBe(regions);
    expect(turn1.worldDelta.modifiers).toEqual([expiringAtNextTurn, expiringLater]);
    expect(initial.worldDelta.modifiers).toHaveLength(3);

    const turn2 = advanceTurn(turn1);
    expect(turn2.turn).toBe(2);
    expect(turn2.worldDelta.modifiers).toEqual([expiringLater]);

    const turn3 = advanceTurn(turn2);
    expect(turn3.turn).toBe(3);
    expect(turn3.worldDelta.modifiers).toEqual([expiringLater]);
    expect(turn3.worldDelta).toBe(turn2.worldDelta);

    const turn4 = advanceTurn(turn3);
    expect(turn4.turn).toBe(4);
    expect(turn4.worldDelta.modifiers).toEqual([]);
  });

  it('produces identical trajectories across 500 turns for the same seed', () => {
    let runA: SimulationState = createInitialState(987654321);
    let runB: SimulationState = createInitialState(987654321);

    for (let turn = 1; turn <= SOAK_TURNS; turn += 1) {
      runA = advanceTurn(runA);
      runB = advanceTurn(runB);
      expect(runA).toEqual(runB);
      expect(runA.turn).toBe(turn);
    }

    expect(runA.turn).toBe(SOAK_TURNS);
  });

  it('maintains uint32 rngState and finite fields over 500 turns across edge-case seeds', () => {
    const seeds = [0, 1, 42, MAX_UINT32, -12345, Number.NaN, Number.POSITIVE_INFINITY];

    for (const seed of seeds) {
      let state = createInitialState(seed);
      const initialSeed = state.seed;

      for (let turn = 1; turn <= SOAK_TURNS; turn += 1) {
        const previousRngState = state.rngState;
        state = advanceTurn(state);

        expect(state.turn).toBe(turn);
        expect(state.seed).toBe(initialSeed);
        expect(Number.isFinite(state.seed)).toBe(true);
        expect(Number.isFinite(state.rngState)).toBe(true);
        expect(Number.isFinite(state.turn)).toBe(true);
        expect(Number.isInteger(state.rngState)).toBe(true);
        expect(state.rngState).toBeGreaterThanOrEqual(0);
        expect(state.rngState).toBeLessThanOrEqual(MAX_UINT32);
        expect(state.rngState).not.toBe(previousRngState);
      }
    }
  });

  it('diverges across distinct seeds', () => {
    let stateA = createInitialState(1);
    let stateB = createInitialState(2);

    for (let turn = 0; turn < 10; turn += 1) {
      stateA = advanceTurn(stateA);
      stateB = advanceTurn(stateB);
    }

    expect(stateA.rngState).not.toBe(stateB.rngState);
  });
});
