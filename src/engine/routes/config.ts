import type { CabinClass } from '@/engine/demand/types';
import { MAX_UTILIZATION_HOURS_PER_TURN } from '@/engine/fleet/config';
import type { OnboardServiceItem, OnboardServiceProfile } from '@/engine/fleet/types';
import type { HaulBucket } from '@/engine/routes/types';

export const MAX_AIRFRAME_UTILIZATION_MINUTES = MAX_UTILIZATION_HOURS_PER_TURN * 60;

export const WEEKS_PER_TURN = 4;

export const ROUTE_ID_PAD_LENGTH = 6;

export const DEFAULT_ROUTE_GROUND_QUALITY = 0.7;

export const ROUTE_RETURN_EDGE_SUFFIX = ':return';

export function resolveRouteAssignmentId(edgeId: string): string {
  return edgeId.endsWith(ROUTE_RETURN_EDGE_SUFFIX)
    ? edgeId.slice(0, -ROUTE_RETURN_EDGE_SUFFIX.length)
    : edgeId;
}

export const ONBOARD_SERVICE_ITEMS: readonly OnboardServiceItem[] = Object.freeze([
  'light_snack',
  'hot_meal',
  'non_alcoholic_beverages',
  'alcoholic_beverages',
  'headphones',
  'blanket_and_pillow',
  'amenity_kit',
]);

export const EMPTY_ONBOARD_SERVICE_PROFILE: OnboardServiceProfile = Object.freeze({
  light_snack: 'unavailable',
  hot_meal: 'unavailable',
  non_alcoholic_beverages: 'unavailable',
  alcoholic_beverages: 'unavailable',
  headphones: 'unavailable',
  blanket_and_pillow: 'unavailable',
  amenity_kit: 'unavailable',
});

export const SERVICE_ITEM_HAUL_WEIGHT: Readonly<
  Record<HaulBucket, Readonly<Record<OnboardServiceItem, number>>>
> = Object.freeze({
  short_haul: Object.freeze({
    light_snack: 1.0,
    hot_meal: 0.1,
    non_alcoholic_beverages: 1.0,
    alcoholic_beverages: 0.4,
    headphones: 0.2,
    blanket_and_pillow: 0.05,
    amenity_kit: 0.05,
  }),
  medium_haul: Object.freeze({
    light_snack: 0.7,
    hot_meal: 0.85,
    non_alcoholic_beverages: 0.9,
    alcoholic_beverages: 0.7,
    headphones: 0.6,
    blanket_and_pillow: 0.35,
    amenity_kit: 0.3,
  }),
  long_haul: Object.freeze({
    light_snack: 0.4,
    hot_meal: 1.0,
    non_alcoholic_beverages: 0.7,
    alcoholic_beverages: 0.85,
    headphones: 0.8,
    blanket_and_pillow: 1.0,
    amenity_kit: 0.95,
  }),
});

export const SERVICE_ITEM_CABIN_WEIGHT: Readonly<
  Record<CabinClass, Readonly<Record<OnboardServiceItem, number>>>
> = Object.freeze({
  economy: Object.freeze({
    light_snack: 1.0,
    hot_meal: 0.9,
    non_alcoholic_beverages: 1.0,
    alcoholic_beverages: 0.4,
    headphones: 0.6,
    blanket_and_pillow: 0.5,
    amenity_kit: 0.2,
  }),
  premium_economy: Object.freeze({
    light_snack: 0.8,
    hot_meal: 1.0,
    non_alcoholic_beverages: 0.9,
    alcoholic_beverages: 0.7,
    headphones: 0.8,
    blanket_and_pillow: 0.8,
    amenity_kit: 0.6,
  }),
  business: Object.freeze({
    light_snack: 0.5,
    hot_meal: 1.0,
    non_alcoholic_beverages: 0.7,
    alcoholic_beverages: 1.0,
    headphones: 0.9,
    blanket_and_pillow: 1.0,
    amenity_kit: 1.0,
  }),
  first: Object.freeze({
    light_snack: 0.4,
    hot_meal: 1.0,
    non_alcoholic_beverages: 0.6,
    alcoholic_beverages: 1.0,
    headphones: 1.0,
    blanket_and_pillow: 1.0,
    amenity_kit: 1.0,
  }),
});

export const SERVICE_QUALITY_WEIGHT_BY_HAUL: Readonly<Record<HaulBucket, number>> = Object.freeze({
  short_haul: 0.15,
  medium_haul: 0.22,
  long_haul: 0.3,
});

export const UNIT_COST_BY_SERVICE_ITEM: Readonly<Record<OnboardServiceItem, number>> =
  Object.freeze({
    light_snack: 3,
    hot_meal: 14,
    non_alcoholic_beverages: 2,
    alcoholic_beverages: 8,
    headphones: 3,
    blanket_and_pillow: 5,
    amenity_kit: 12,
  });
