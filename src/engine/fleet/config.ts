import type { CabinClass } from '@/engine/demand/types';
import type { SeatType } from '@/engine/fleet/types';

export const MIN_SEAT_WIDTH_BY_CABIN: Readonly<Record<CabinClass, number>> = Object.freeze({
  economy: 16.5,
  premium_economy: 18.0,
  business: 20.0,
  first: 22.0,
});

export const MIN_PITCH_BY_CABIN: Readonly<Record<CabinClass, number>> = Object.freeze({
  economy: 28,
  premium_economy: 35,
  business: 44,
  first: 60,
});

export const WIDTH_SPAN_BY_CABIN: Readonly<Record<CabinClass, number>> = Object.freeze({
  economy: 4.5,
  premium_economy: 4.0,
  business: 8.0,
  first: 10.0,
});

export const PITCH_SPAN_BY_CABIN: Readonly<Record<CabinClass, number>> = Object.freeze({
  economy: 8,
  premium_economy: 8,
  business: 34,
  first: 24,
});

export const SEAT_TYPE_SCORE: Readonly<Record<SeatType, number>> = Object.freeze({
  standard: 0.25,
  recliner: 0.5,
  angle_flat: 0.72,
  lie_flat: 0.9,
  suite: 1.0,
});

export const CABIN_LABELS: Readonly<Record<CabinClass, string>> = Object.freeze({
  economy: 'Economy',
  premium_economy: 'Premium Economy',
  business: 'Business',
  first: 'First',
});

export const ABREAST_LAYOUT_PATTERN = /^[1-9]\d*(?:-[1-9]\d*)*$/;

export const TEMPLATE_ID_MAX_LENGTH = 64;

export const AIRFRAME_ID_PAD_LENGTH = 6;

export const DEFAULT_FUEL_PRICE_PER_KG = 0.85;

export const SCRAP_FLOOR_RATIO = 0.08;

export const OUT_OF_PRODUCTION_VALUE_FACTOR = 0.85;

export const STORAGE_MAINTENANCE_FACTOR = 0.25;
