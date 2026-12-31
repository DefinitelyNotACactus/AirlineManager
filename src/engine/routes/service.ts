import type { CabinClass } from '@/engine/demand/types';
import type { OnboardServiceItem, OnboardServiceProfile } from '@/engine/fleet/types';
import {
  EMPTY_ONBOARD_SERVICE_PROFILE,
  ONBOARD_SERVICE_ITEMS,
  SERVICE_ITEM_CABIN_WEIGHT,
  SERVICE_ITEM_HAUL_WEIGHT,
  SERVICE_QUALITY_WEIGHT_BY_HAUL,
  UNIT_COST_BY_SERVICE_ITEM,
} from '@/engine/routes/config';
import type { HaulBucket } from '@/engine/routes/types';

function clampUnit(value: number): number {
  if (Number.isNaN(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function isItemFree(
  profile: Readonly<Partial<OnboardServiceProfile>> | undefined,
  item: OnboardServiceItem,
): boolean {
  return (
    profile !== undefined &&
    Object.prototype.hasOwnProperty.call(profile, item) &&
    profile[item] === 'free'
  );
}

export function classifyHaulBucket(singleLegFlightMinutes: number): HaulBucket {
  if (Number.isNaN(singleLegFlightMinutes) || singleLegFlightMinutes < 120) {
    return 'short_haul';
  }
  if (singleLegFlightMinutes < 360) {
    return 'medium_haul';
  }
  return 'long_haul';
}

export function normalizeOnboardServiceProfile(
  partial?: Readonly<Partial<OnboardServiceProfile>>,
): OnboardServiceProfile {
  return {
    light_snack: isItemFree(partial, 'light_snack') ? 'free' : 'unavailable',
    hot_meal: isItemFree(partial, 'hot_meal') ? 'free' : 'unavailable',
    non_alcoholic_beverages: isItemFree(partial, 'non_alcoholic_beverages')
      ? 'free'
      : 'unavailable',
    alcoholic_beverages: isItemFree(partial, 'alcoholic_beverages') ? 'free' : 'unavailable',
    headphones: isItemFree(partial, 'headphones') ? 'free' : 'unavailable',
    blanket_and_pillow: isItemFree(partial, 'blanket_and_pillow') ? 'free' : 'unavailable',
    amenity_kit: isItemFree(partial, 'amenity_kit') ? 'free' : 'unavailable',
  };
}

export function computeOnboardServiceScore(
  cabin: CabinClass,
  singleLegFlightMinutes: number,
  profile: Readonly<OnboardServiceProfile> = EMPTY_ONBOARD_SERVICE_PROFILE,
): number {
  const haul = classifyHaulBucket(singleLegFlightMinutes);
  const haulWeights = SERVICE_ITEM_HAUL_WEIGHT[haul];
  const cabinWeights = SERVICE_ITEM_CABIN_WEIGHT[cabin];

  let earnedWeight = 0;
  let totalWeight = 0;
  for (const item of ONBOARD_SERVICE_ITEMS) {
    const weight = haulWeights[item] * cabinWeights[item];
    totalWeight += weight;
    if (isItemFree(profile, item)) {
      earnedWeight += weight;
    }
  }

  return earnedWeight / totalWeight;
}

export function blendCabinQuality(
  hardwareQuality: number,
  onboardServiceScore: number,
  singleLegFlightMinutes: number,
): number {
  const haul = classifyHaulBucket(singleLegFlightMinutes);
  const serviceWeight = SERVICE_QUALITY_WEIGHT_BY_HAUL[haul];
  const clampedHardware = clampUnit(hardwareQuality);
  const clampedService = clampUnit(onboardServiceScore);
  const blended = (1 - serviceWeight) * clampedHardware + serviceWeight * clampedService;
  return Math.min(1.0, Math.max(0.1, blended));
}

export function computePerPassengerServiceCost(
  profile: Readonly<OnboardServiceProfile> = EMPTY_ONBOARD_SERVICE_PROFILE,
): number {
  let cost = 0;
  for (const item of ONBOARD_SERVICE_ITEMS) {
    if (isItemFree(profile, item)) {
      cost += UNIT_COST_BY_SERVICE_ITEM[item];
    }
  }
  return cost;
}
