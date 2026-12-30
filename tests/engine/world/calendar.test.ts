import { describe, expect, it } from 'vitest';
import { computeSeasonalFactor, formatTurnLabel, normalizeTurn } from '@/engine';

describe('engine/world/calendar', () => {
  it('normalizes turns safely', () => {
    expect(normalizeTurn(0)).toBe(0);
    expect(Object.is(normalizeTurn(-0), 0)).toBe(true);
    expect(normalizeTurn(3)).toBe(3);
    expect(normalizeTurn(4.9)).toBe(4);
    expect(normalizeTurn(-0.1)).toBe(0);
    expect(normalizeTurn(-2)).toBe(0);
    expect(normalizeTurn(Number.NaN)).toBe(0);
    expect(normalizeTurn(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeTurn(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it('computes hemisphere-aware seasonal factors with wrapping and lower bound', () => {
    const northPeak = computeSeasonalFactor(1.0, 40, 6);
    const northTrough = computeSeasonalFactor(1.0, 40, 0);
    expect(northPeak).toBeCloseTo(1.18, 10);
    expect(northTrough).toBeCloseTo(0.82, 10);

    const southPeak = computeSeasonalFactor(1.0, -33, 0);
    const southTrough = computeSeasonalFactor(1.0, -33, 6);
    expect(southPeak).toBeCloseTo(1.18, 10);
    expect(southTrough).toBeCloseTo(0.82, 10);

    const equatorialPeak = computeSeasonalFactor(1.0, 5, 6);
    const equatorialTrough = computeSeasonalFactor(1.0, -5, 6);
    expect(equatorialPeak).toBeCloseTo(1.08, 10);
    expect(equatorialTrough).toBeCloseTo(0.92, 10);

    expect(computeSeasonalFactor(1.0, 0, 6)).toBeCloseTo(1.08, 10);
    expect(computeSeasonalFactor(1.0, 15, 6)).toBeCloseTo(1.18, 10);
    expect(computeSeasonalFactor(1.0, -15, 0)).toBeCloseTo(1.18, 10);

    expect(computeSeasonalFactor(1.0, 40, -6)).toBeCloseTo(northPeak, 10);
    expect(computeSeasonalFactor(1.0, 40, 18)).toBeCloseTo(northPeak, 10);
    expect(computeSeasonalFactor(0.1, 40, 0)).toBe(0.25);
  });

  it('formats 0-based turn labels across all months, negative startMonthIndex, large turns, and non-finite turns', () => {
    const expectedMonths = [
      'Jan 2026',
      'Feb 2026',
      'Mar 2026',
      'Apr 2026',
      'May 2026',
      'Jun 2026',
      'Jul 2026',
      'Aug 2026',
      'Sep 2026',
      'Oct 2026',
      'Nov 2026',
      'Dec 2026',
    ];
    for (let month = 0; month < 12; month += 1) {
      expect(formatTurnLabel(2026, 0, month)).toBe(expectedMonths[month]);
    }

    expect(formatTurnLabel(2026, 11, 0)).toBe('Dec 2026');
    expect(formatTurnLabel(2026, 11, 1)).toBe('Jan 2027');
    expect(formatTurnLabel(2026, 11, 12)).toBe('Dec 2027');
    expect(formatTurnLabel(2026, 11, 1200)).toBe('Dec 2126');
    expect(formatTurnLabel(2026, -1, 0)).toBe('Dec 2025');
    expect(formatTurnLabel(2026, -13, 0)).toBe('Dec 2024');
    expect(formatTurnLabel(2026, 11, -3)).toBe('Dec 2026');
    expect(formatTurnLabel(2026, 11, Number.NaN)).toBe('Dec 2026');
    expect(formatTurnLabel(2026, 11, Number.POSITIVE_INFINITY)).toBe('Dec 2026');
    expect(formatTurnLabel(2026, 11, Number.NEGATIVE_INFINITY)).toBe('Dec 2026');
    expect(formatTurnLabel(2026, 0, 2.7)).toBe('Mar 2026');
  });
});
