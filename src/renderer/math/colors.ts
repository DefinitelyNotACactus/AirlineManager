export const ROUTE_COLOR_SPILL_HEX = 0xf43f5e;
export const ROUTE_COLOR_HIGH_LOAD_HEX = 0xfbbf24;
export const ROUTE_COLOR_NORMAL_HEX = 0x38bdf8;
export const ROUTE_HIGH_LOAD_THRESHOLD = 0.75;
export const ROUTE_CRITICAL_LOAD_THRESHOLD = 0.95;

export function getRouteLoadColorHex(loadFactor: number, spilledDemand: number): number {
  if (spilledDemand > 0 || loadFactor >= ROUTE_CRITICAL_LOAD_THRESHOLD) {
    return ROUTE_COLOR_SPILL_HEX;
  }
  if (loadFactor >= ROUTE_HIGH_LOAD_THRESHOLD) {
    return ROUTE_COLOR_HIGH_LOAD_HEX;
  }
  return ROUTE_COLOR_NORMAL_HEX;
}

export function colorHexToCss(colorHex: number): string {
  const clamped = Math.max(0, Math.min(0xffffff, Math.round(colorHex)));
  return `#${clamped.toString(16).padStart(6, '0')}`;
}

export function getRouteLoadColorCss(loadFactor: number, spilledDemand: number): string {
  return colorHexToCss(getRouteLoadColorHex(loadFactor, spilledDemand));
}
