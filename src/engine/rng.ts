const MULBERRY32_INCREMENT = 0x6d2b79f5;
const UINT32_MODULUS = 4294967296;

export interface RandomResult {
  readonly value: number;
  readonly nextState: number;
}

export function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed)) {
    return 0;
  }
  return seed >>> 0;
}

export function nextRandom(rngState: number): RandomResult {
  const nextState = ((rngState >>> 0) + MULBERRY32_INCREMENT) >>> 0;
  let mixed = Math.imul(nextState ^ (nextState >>> 15), nextState | 1);
  mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
  const value = ((mixed ^ (mixed >>> 14)) >>> 0) / UINT32_MODULUS;
  return { value, nextState };
}
