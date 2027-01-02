import type { CabinClass } from '@/engine/demand/types';
import type { RouteServiceMode, SeatType } from '@/engine/fleet/types';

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

export function formatAirframeId(seq: number): string {
  return `af-${String(seq).padStart(AIRFRAME_ID_PAD_LENGTH, '0')}`;
}

export const DEFAULT_FUEL_PRICE_PER_KG = 0.85;

export const SCRAP_FLOOR_RATIO = 0.08;

export const OUT_OF_PRODUCTION_VALUE_FACTOR = 0.85;

export const STORAGE_MAINTENANCE_FACTOR = 0.25;

export const BASE_CONDITION_DECAY_PER_TURN = 0.0015;

export const FLIGHT_HOUR_CONDITION_DECAY = 0.000005;

export const STORAGE_CONDITION_DECAY_FACTOR = 0.25;

export const RETIREMENT_CONDITION_THRESHOLD = 0.25;

export const TURNAROUND_BLOCK_BUFFER_MIN = 30;

export const KNOTS_TO_KMH = 1.852;

export const MAX_UTILIZATION_HOURS_PER_TURN = 600;

export const SERVICE_MODE_LABELS: Readonly<Record<RouteServiceMode, string>> = Object.freeze({
  passenger: 'passenger',
  cargo: 'cargo-only',
  both: 'combined passenger and cargo',
});

export const EASA_COUNTRY_CODES: readonly string[] = Object.freeze([
  'AT',
  'BE',
  'BG',
  'CH',
  'CY',
  'CZ',
  'DE',
  'DK',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'HU',
  'IE',
  'IS',
  'IT',
  'LI',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'NO',
  'PL',
  'PT',
  'RO',
  'SE',
  'SI',
  'SK',
]);
