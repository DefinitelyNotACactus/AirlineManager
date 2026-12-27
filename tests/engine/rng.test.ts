import { describe, expect, it } from 'vitest';
import { nextRandom, normalizeSeed } from '../../src/engine';

const MAX_UINT32 = 4294967295;

describe('normalizeSeed', () => {
  it('preserves valid unsigned 32-bit integers', () => {
    expect(normalizeSeed(0)).toBe(0);
    expect(normalizeSeed(42)).toBe(42);
    expect(normalizeSeed(MAX_UINT32)).toBe(MAX_UINT32);
  });

  it('coerces non-finite numbers to 0', () => {
    expect(normalizeSeed(Number.NaN)).toBe(0);
    expect(normalizeSeed(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeSeed(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it('normalizes negative, fractional, and overflowing finite numbers via unsigned 32-bit shift', () => {
    expect(Object.is(normalizeSeed(-0), 0)).toBe(true);
    expect(normalizeSeed(-1)).toBe(MAX_UINT32);
    expect(normalizeSeed(3.9)).toBe(3);
    expect(normalizeSeed(MAX_UINT32 + 1)).toBe(0);
    expect(normalizeSeed(MAX_UINT32 + 7)).toBe(6);
  });
});

describe('nextRandom', () => {
  it('produces identical outputs for the same state', () => {
    const first = nextRandom(1337);
    const second = nextRandom(1337);

    expect(first).toEqual(second);
    expect(first.value).toBeGreaterThanOrEqual(0);
    expect(first.value).toBeLessThan(1);
    expect(Number.isInteger(first.nextState)).toBe(true);
    expect(first.nextState).toBeGreaterThanOrEqual(0);
    expect(first.nextState).toBeLessThanOrEqual(MAX_UINT32);
  });

  it('normalizes out-of-range and non-finite input states to uint32', () => {
    expect(nextRandom(-1)).toEqual(nextRandom(MAX_UINT32));
    expect(nextRandom(MAX_UINT32 + 1)).toEqual(nextRandom(0));
    expect(nextRandom(Number.NaN)).toEqual(nextRandom(0));
    expect(nextRandom(Number.POSITIVE_INFINITY)).toEqual(nextRandom(0));
  });

  it('wraps uint32 state cleanly and stays within bounds across sequential steps', () => {
    let state = MAX_UINT32;
    for (let step = 0; step < 100; step += 1) {
      const result = nextRandom(state);
      expect(Number.isFinite(result.value)).toBe(true);
      expect(result.value).toBeGreaterThanOrEqual(0);
      expect(result.value).toBeLessThan(1);
      expect(Number.isInteger(result.nextState)).toBe(true);
      expect(result.nextState).toBeGreaterThanOrEqual(0);
      expect(result.nextState).toBeLessThanOrEqual(MAX_UINT32);
      expect(result.nextState).not.toBe(state);
      state = result.nextState;
    }
  });
});
