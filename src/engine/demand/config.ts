import type {
  BrandMemoryLookup,
  CabinClass,
  EraConfig,
  PassengerSegment,
} from '@/engine/demand/types';

export const TURN_DURATION_MINUTES = 43_200;

export const MAX_CANDIDATES_PER_CARRIER_CABIN = 4;

export const PASSENGER_SEGMENTS: readonly PassengerSegment[] = Object.freeze([
  'budget',
  'leisure',
  'business',
  'first',
]);

export const CABIN_CLASSES: readonly CabinClass[] = Object.freeze([
  'economy',
  'premium_economy',
  'business',
  'first',
]);

export const CABIN_RANK: Readonly<Record<CabinClass, number>> = Object.freeze({
  economy: 0,
  premium_economy: 1,
  business: 2,
  first: 3,
});

export const DEFAULT_ERA_CONFIG: EraConfig = Object.freeze({
  maxStops: 1,
  ultraRemoteDistanceKm: 9_000,
  maxCircuityRatio: 1.6,
  maxElapsedTimeRatio: 2.5,
  otaAwarenessFloorBudget: 0.5,
  otaAwarenessFloorLeisure: 0.25,
  hsrMaxDistanceKm: 800,
  hsrCompetitiveness: 0.45,
  minShareCutoff: 0.005,
  maxSpilloverIterations: 10,
  spilloverResidualThreshold: 0.01,
});

export const DEFAULT_BRAND_MEMORY: BrandMemoryLookup = Object.freeze({
  awareness: 1,
  reputation: 0.5,
  ffpLockIn: 0,
});

export function compareUtf16(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}
