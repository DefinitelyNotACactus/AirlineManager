import { describe, expect, it } from 'vitest';
import {
  colorHexToCss,
  getRouteLoadColorCss,
  getRouteLoadColorHex,
  ROUTE_COLOR_HIGH_LOAD_HEX,
  ROUTE_COLOR_NORMAL_HEX,
  ROUTE_COLOR_SPILL_HEX,
} from '@/renderer/math/colors';

describe('renderer colors', () => {
  it('maps load factor and spillover to the spec color ramp', () => {
    expect(getRouteLoadColorHex(0.5, 0)).toBe(ROUTE_COLOR_NORMAL_HEX);
    expect(getRouteLoadColorHex(0.749, 0)).toBe(ROUTE_COLOR_NORMAL_HEX);
    expect(getRouteLoadColorHex(0.75, 0)).toBe(ROUTE_COLOR_HIGH_LOAD_HEX);
    expect(getRouteLoadColorHex(0.949, 0)).toBe(ROUTE_COLOR_HIGH_LOAD_HEX);
    expect(getRouteLoadColorHex(0.95, 0)).toBe(ROUTE_COLOR_SPILL_HEX);
    expect(getRouteLoadColorHex(0.4, 1)).toBe(ROUTE_COLOR_SPILL_HEX);
  });

  it('formats numeric hex values as padded lowercase CSS strings', () => {
    expect(colorHexToCss(0x38bdf8)).toBe('#38bdf8');
    expect(colorHexToCss(0x0000ff)).toBe('#0000ff');
    expect(colorHexToCss(-1)).toBe('#000000');
    expect(colorHexToCss(0x1000000)).toBe('#ffffff');
    expect(getRouteLoadColorCss(0.98, 0)).toBe('#f43f5e');
    expect(getRouteLoadColorCss(0.8, 0)).toBe('#fbbf24');
    expect(getRouteLoadColorCss(0.4, 0)).toBe('#38bdf8');
  });
});
