import { describe, expect, it } from 'vitest';
import { advanceTurn, createInitialState, nextRandom } from '../../src/engine';
import type { SimulationState } from '../../src/engine';

const MAX_UINT32 = 4294967295;
const SOAK_TURNS = 500;

describe('createInitialState', () => {
  it('initializes turn to 0 and normalizes seed and rngState', () => {
    expect(createInitialState(42)).toEqual({
      seed: 42,
      rngState: 42,
      turn: 0,
    });
    expect(createInitialState(-1)).toEqual({
      seed: MAX_UINT32,
      rngState: MAX_UINT32,
      turn: 0,
    });
    expect(createInitialState(Number.NaN)).toEqual({
      seed: 0,
      rngState: 0,
      turn: 0,
    });
    expect(createInitialState(Number.POSITIVE_INFINITY)).toEqual({
      seed: 0,
      rngState: 0,
      turn: 0,
    });
  });
});

describe('advanceTurn', () => {
  it('increments turn, steps rngState via nextRandom, and leaves input state immutable', () => {
    const initial = Object.freeze(createInitialState(2025));
    const expectedNextRngState = nextRandom(initial.rngState).nextState;

    const next = advanceTurn(initial);

    expect(next).not.toBe(initial);
    expect(initial).toEqual({ seed: 2025, rngState: 2025, turn: 0 });
    expect(next).toEqual({
      seed: 2025,
      rngState: expectedNextRngState,
      turn: 1,
    });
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
