import { describe, expect, it } from 'vitest';
import {
  blendCabinQuality,
  CABIN_CLASSES,
  classifyHaulBucket,
  computeOnboardServiceScore,
  computePerPassengerServiceCost,
  EMPTY_ONBOARD_SERVICE_PROFILE,
  normalizeOnboardServiceProfile,
  ONBOARD_SERVICE_ITEMS,
  SERVICE_ITEM_CABIN_WEIGHT,
  SERVICE_ITEM_HAUL_WEIGHT,
  SERVICE_QUALITY_WEIGHT_BY_HAUL,
  UNIT_COST_BY_SERVICE_ITEM,
} from '@/engine';
import type { OnboardServiceItem, OnboardServiceProfile } from '@/engine';

const FULL_SERVICE_PROFILE: OnboardServiceProfile = {
  light_snack: 'free',
  hot_meal: 'free',
  non_alcoholic_beverages: 'free',
  alcoholic_beverages: 'free',
  headphones: 'free',
  blanket_and_pillow: 'free',
  amenity_kit: 'free',
};

function withItemsFree(items: readonly OnboardServiceItem[]): OnboardServiceProfile {
  const partial: Partial<Record<OnboardServiceItem, 'free' | 'unavailable'>> = {};
  for (const item of items) {
    partial[item] = 'free';
  }
  return normalizeOnboardServiceProfile(partial);
}

describe('onboard service constants', () => {
  it('exposes frozen ordered items, empty profile, weights, and unit costs', () => {
    expect(ONBOARD_SERVICE_ITEMS).toEqual([
      'light_snack',
      'hot_meal',
      'non_alcoholic_beverages',
      'alcoholic_beverages',
      'headphones',
      'blanket_and_pillow',
      'amenity_kit',
    ]);
    expect(Object.isFrozen(ONBOARD_SERVICE_ITEMS)).toBe(true);
    expect(Object.isFrozen(EMPTY_ONBOARD_SERVICE_PROFILE)).toBe(true);
    expect(Object.isFrozen(SERVICE_ITEM_HAUL_WEIGHT)).toBe(true);
    expect(Object.isFrozen(SERVICE_ITEM_CABIN_WEIGHT)).toBe(true);
    expect(Object.isFrozen(SERVICE_QUALITY_WEIGHT_BY_HAUL)).toBe(true);
    expect(Object.isFrozen(UNIT_COST_BY_SERVICE_ITEM)).toBe(true);

    for (const item of ONBOARD_SERVICE_ITEMS) {
      expect(EMPTY_ONBOARD_SERVICE_PROFILE[item]).toBe('unavailable');
    }
    for (const haul of ['short_haul', 'medium_haul', 'long_haul'] as const) {
      expect(Object.isFrozen(SERVICE_ITEM_HAUL_WEIGHT[haul])).toBe(true);
    }
    for (const cabin of CABIN_CLASSES) {
      expect(Object.isFrozen(SERVICE_ITEM_CABIN_WEIGHT[cabin])).toBe(true);
    }
    expect(SERVICE_ITEM_HAUL_WEIGHT).toEqual({
      short_haul: {
        light_snack: 1.0,
        hot_meal: 0.1,
        non_alcoholic_beverages: 1.0,
        alcoholic_beverages: 0.4,
        headphones: 0.2,
        blanket_and_pillow: 0.05,
        amenity_kit: 0.05,
      },
      medium_haul: {
        light_snack: 0.7,
        hot_meal: 0.85,
        non_alcoholic_beverages: 0.9,
        alcoholic_beverages: 0.7,
        headphones: 0.6,
        blanket_and_pillow: 0.35,
        amenity_kit: 0.3,
      },
      long_haul: {
        light_snack: 0.4,
        hot_meal: 1.0,
        non_alcoholic_beverages: 0.7,
        alcoholic_beverages: 0.85,
        headphones: 0.8,
        blanket_and_pillow: 1.0,
        amenity_kit: 0.95,
      },
    });
    expect(SERVICE_ITEM_CABIN_WEIGHT).toEqual({
      economy: {
        light_snack: 1.0,
        hot_meal: 0.9,
        non_alcoholic_beverages: 1.0,
        alcoholic_beverages: 0.4,
        headphones: 0.6,
        blanket_and_pillow: 0.5,
        amenity_kit: 0.2,
      },
      premium_economy: {
        light_snack: 0.8,
        hot_meal: 1.0,
        non_alcoholic_beverages: 0.9,
        alcoholic_beverages: 0.7,
        headphones: 0.8,
        blanket_and_pillow: 0.8,
        amenity_kit: 0.6,
      },
      business: {
        light_snack: 0.5,
        hot_meal: 1.0,
        non_alcoholic_beverages: 0.7,
        alcoholic_beverages: 1.0,
        headphones: 0.9,
        blanket_and_pillow: 1.0,
        amenity_kit: 1.0,
      },
      first: {
        light_snack: 0.4,
        hot_meal: 1.0,
        non_alcoholic_beverages: 0.6,
        alcoholic_beverages: 1.0,
        headphones: 1.0,
        blanket_and_pillow: 1.0,
        amenity_kit: 1.0,
      },
    });
    expect(SERVICE_QUALITY_WEIGHT_BY_HAUL).toEqual({
      short_haul: 0.15,
      medium_haul: 0.22,
      long_haul: 0.3,
    });
    expect(UNIT_COST_BY_SERVICE_ITEM).toEqual({
      light_snack: 3,
      hot_meal: 14,
      non_alcoholic_beverages: 2,
      alcoholic_beverages: 8,
      headphones: 3,
      blanket_and_pillow: 5,
      amenity_kit: 12,
    });
  });
});

describe('classifyHaulBucket', () => {
  it('classifies exact haul boundaries including negative, NaN, and infinite durations', () => {
    expect(classifyHaulBucket(Number.NEGATIVE_INFINITY)).toBe('short_haul');
    expect(classifyHaulBucket(-10)).toBe('short_haul');
    expect(classifyHaulBucket(0)).toBe('short_haul');
    expect(classifyHaulBucket(Number.NaN)).toBe('short_haul');
    expect(classifyHaulBucket(119.99)).toBe('short_haul');
    expect(classifyHaulBucket(120)).toBe('medium_haul');
    expect(classifyHaulBucket(359.99)).toBe('medium_haul');
    expect(classifyHaulBucket(360)).toBe('long_haul');
    expect(classifyHaulBucket(Number.POSITIVE_INFINITY)).toBe('long_haul');
  });
});

describe('normalizeOnboardServiceProfile', () => {
  it('defaults omitted profile and omitted items to unavailable', () => {
    expect(normalizeOnboardServiceProfile()).toEqual(EMPTY_ONBOARD_SERVICE_PROFILE);
    expect(
      normalizeOnboardServiceProfile({
        light_snack: 'free',
        non_alcoholic_beverages: 'free',
      }),
    ).toEqual({
      light_snack: 'free',
      hot_meal: 'unavailable',
      non_alcoholic_beverages: 'free',
      alcoholic_beverages: 'unavailable',
      headphones: 'unavailable',
      blanket_and_pillow: 'unavailable',
      amenity_kit: 'unavailable',
    });
  });

  it('ignores prototype-inherited service properties', () => {
    const proto: Partial<OnboardServiceProfile> = {
      hot_meal: 'free',
      amenity_kit: 'free',
    };
    const inherited: Partial<OnboardServiceProfile> = {
      light_snack: 'free',
    };
    Object.setPrototypeOf(inherited, proto);

    expect(normalizeOnboardServiceProfile(inherited)).toEqual({
      ...EMPTY_ONBOARD_SERVICE_PROFILE,
      light_snack: 'free',
    });
  });

  it('treats explicit undefined own values as unavailable and supports null-prototype objects', () => {
    const proto: Partial<OnboardServiceProfile> = {
      hot_meal: 'free',
    };
    const withUndefined: Partial<OnboardServiceProfile> = {
      light_snack: 'free',
    };
    Object.defineProperty(withUndefined, 'hot_meal', {
      value: undefined,
      enumerable: true,
      configurable: true,
    });
    Object.setPrototypeOf(withUndefined, proto);

    expect(normalizeOnboardServiceProfile(withUndefined)).toEqual({
      ...EMPTY_ONBOARD_SERVICE_PROFILE,
      light_snack: 'free',
    });

    const nullProto: Partial<Record<OnboardServiceItem, 'free' | 'unavailable'>> = {
      headphones: 'free',
    };
    Object.setPrototypeOf(nullProto, null);
    const normalized = normalizeOnboardServiceProfile(nullProto);
    expect(normalized).toEqual({
      ...EMPTY_ONBOARD_SERVICE_PROFILE,
      headphones: 'free',
    });

    nullProto.hot_meal = 'free';
    expect(normalized.hot_meal).toBe('unavailable');
  });
});

describe('computeOnboardServiceScore', () => {
  it('returns 0 when profile is omitted or empty and 1 for full service across cabins and hauls', () => {
    for (const cabin of CABIN_CLASSES) {
      for (const minutes of [90, 200, 480]) {
        expect(computeOnboardServiceScore(cabin, minutes)).toBe(0);
        expect(computeOnboardServiceScore(cabin, minutes, EMPTY_ONBOARD_SERVICE_PROFILE)).toBe(0);
        expect(computeOnboardServiceScore(cabin, minutes, FULL_SERVICE_PROFILE)).toBeCloseTo(1, 12);
      }
    }
  });

  it('ignores prototype-inherited properties on profiles', () => {
    const proto: Partial<OnboardServiceProfile> = {
      hot_meal: 'free',
      blanket_and_pillow: 'free',
    };
    const crafted: OnboardServiceProfile = { ...EMPTY_ONBOARD_SERVICE_PROFILE };
    Reflect.deleteProperty(crafted, 'hot_meal');
    Reflect.deleteProperty(crafted, 'blanket_and_pillow');
    Object.setPrototypeOf(crafted, proto);
    expect(computeOnboardServiceScore('business', 480, crafted)).toBe(0);
  });

  it('weights snack and non-alcoholic beverages higher on short-haul than long-haul', () => {
    const basics = withItemsFree(['light_snack', 'non_alcoholic_beverages']);
    const shortScore = computeOnboardServiceScore('economy', 90, basics);
    const mediumScore = computeOnboardServiceScore('economy', 240, basics);
    const longScore = computeOnboardServiceScore('economy', 480, basics);

    expect(shortScore).toBeGreaterThan(mediumScore);
    expect(mediumScore).toBeGreaterThan(longScore);
  });

  it('weights hot meal, blanket/pillow, and amenity kit higher on long-haul premium cabins', () => {
    const premiumLongHaulItems = withItemsFree(['hot_meal', 'blanket_and_pillow', 'amenity_kit']);
    const shortEcon = computeOnboardServiceScore('economy', 90, premiumLongHaulItems);
    const longEcon = computeOnboardServiceScore('economy', 480, premiumLongHaulItems);
    const longFirst = computeOnboardServiceScore('first', 480, premiumLongHaulItems);

    expect(longEcon).toBeGreaterThan(shortEcon);
    expect(longFirst).toBeGreaterThan(longEcon);
  });

  it('matches exact weighted ratio for economy short-haul and business long-haul', () => {
    const econShortBasics = withItemsFree(['light_snack', 'non_alcoholic_beverages']);
    const econShortDenom =
      1.0 * 1.0 + 0.1 * 0.9 + 1.0 * 1.0 + 0.4 * 0.4 + 0.2 * 0.6 + 0.05 * 0.5 + 0.05 * 0.2;
    const econShortNum = 1.0 * 1.0 + 1.0 * 1.0;
    expect(computeOnboardServiceScore('economy', 60, econShortBasics)).toBeCloseTo(
      econShortNum / econShortDenom,
      12,
    );

    const bizLongHotMeal = withItemsFree(['hot_meal', 'alcoholic_beverages', 'amenity_kit']);
    const bizLongDenom =
      0.4 * 0.5 + 1.0 * 1.0 + 0.7 * 0.7 + 0.85 * 1.0 + 0.8 * 0.9 + 1.0 * 1.0 + 0.95 * 1.0;
    const bizLongNum = 1.0 * 1.0 + 0.85 * 1.0 + 0.95 * 1.0;
    expect(computeOnboardServiceScore('business', 420, bizLongHotMeal)).toBeCloseTo(
      bizLongNum / bizLongDenom,
      12,
    );

    const premEconMedium = withItemsFree(['light_snack', 'headphones', 'blanket_and_pillow']);
    const premEconDenom =
      0.7 * 0.8 + 0.85 * 1.0 + 0.9 * 0.9 + 0.7 * 0.7 + 0.6 * 0.8 + 0.35 * 0.8 + 0.3 * 0.6;
    const premEconNum = 0.7 * 0.8 + 0.6 * 0.8 + 0.35 * 0.8;
    expect(computeOnboardServiceScore('premium_economy', 240, premEconMedium)).toBeCloseTo(
      premEconNum / premEconDenom,
      12,
    );

    const firstLong = withItemsFree(['hot_meal', 'blanket_and_pillow', 'amenity_kit']);
    const firstLongDenom =
      0.4 * 0.4 + 1.0 * 1.0 + 0.7 * 0.6 + 0.85 * 1.0 + 0.8 * 1.0 + 1.0 * 1.0 + 0.95 * 1.0;
    const firstLongNum = 1.0 * 1.0 + 1.0 * 1.0 + 0.95 * 1.0;
    expect(computeOnboardServiceScore('first', 480, firstLong)).toBeCloseTo(
      firstLongNum / firstLongDenom,
      12,
    );
  });

  it('dispatches exact haul boundaries and handles null-prototype profiles', () => {
    const profile = withItemsFree(['light_snack', 'non_alcoholic_beverages']);
    const shortRef = computeOnboardServiceScore('economy', 60, profile);
    const mediumRef = computeOnboardServiceScore('economy', 240, profile);
    const longRef = computeOnboardServiceScore('economy', 480, profile);

    for (const minutes of [Number.NEGATIVE_INFINITY, 0, Number.NaN, 119.99]) {
      expect(computeOnboardServiceScore('economy', minutes, profile)).toBe(shortRef);
    }
    for (const minutes of [120, 359.99]) {
      expect(computeOnboardServiceScore('economy', minutes, profile)).toBe(mediumRef);
    }
    for (const minutes of [360, Number.POSITIVE_INFINITY]) {
      expect(computeOnboardServiceScore('economy', minutes, profile)).toBe(longRef);
    }

    const nullProto: OnboardServiceProfile = {
      ...EMPTY_ONBOARD_SERVICE_PROFILE,
      light_snack: 'free',
      non_alcoholic_beverages: 'free',
    };
    Object.setPrototypeOf(nullProto, null);
    expect(computeOnboardServiceScore('economy', 60, nullProto)).toBe(shortRef);
  });

  it('increases monotonically as each amenity is enabled', () => {
    let previous = computeOnboardServiceScore('premium_economy', 300);
    const enabled: OnboardServiceItem[] = [];
    for (const item of ONBOARD_SERVICE_ITEMS) {
      enabled.push(item);
      const next = computeOnboardServiceScore('premium_economy', 300, withItemsFree(enabled));
      expect(next).toBeGreaterThan(previous);
      previous = next;
    }
    expect(previous).toBeCloseTo(1, 12);
  });
});

describe('blendCabinQuality', () => {
  it('blends hardware and service using haul-specific weights', () => {
    expect(blendCabinQuality(0.8, 0.4, 90)).toBeCloseTo(0.85 * 0.8 + 0.15 * 0.4, 12);
    expect(blendCabinQuality(0.8, 0.4, 240)).toBeCloseTo(0.78 * 0.8 + 0.22 * 0.4, 12);
    expect(blendCabinQuality(0.8, 0.4, 480)).toBeCloseTo(0.7 * 0.8 + 0.3 * 0.4, 12);
  });

  it('clamps both inputs to [0, 1] with NaN mapped to 0 prior to blending', () => {
    expect(blendCabinQuality(Number.NaN, 1.0, 480)).toBeCloseTo(0.3, 12);
    expect(blendCabinQuality(1.0, Number.NaN, 480)).toBeCloseTo(0.7, 12);
    expect(blendCabinQuality(-0.5, 1.8, 240)).toBeCloseTo(0.22, 12);
    expect(blendCabinQuality(1.8, -0.5, 90)).toBeCloseTo(0.85, 12);
    expect(blendCabinQuality(Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, 480)).toBeCloseTo(
      0.3,
      12,
    );
    expect(blendCabinQuality(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 240)).toBeCloseTo(
      0.78,
      12,
    );
  });

  it('uses exact haul-bucket boundaries when selecting service quality weight', () => {
    for (const minutes of [Number.NEGATIVE_INFINITY, 0, Number.NaN, 119.99]) {
      expect(blendCabinQuality(0.8, 0.2, minutes)).toBeCloseTo(0.85 * 0.8 + 0.15 * 0.2, 12);
    }
    for (const minutes of [120, 359.99]) {
      expect(blendCabinQuality(0.8, 0.2, minutes)).toBeCloseTo(0.78 * 0.8 + 0.22 * 0.2, 12);
    }
    for (const minutes of [360, Number.POSITIVE_INFINITY]) {
      expect(blendCabinQuality(0.8, 0.2, minutes)).toBeCloseTo(0.7 * 0.8 + 0.3 * 0.2, 12);
    }
  });

  it('clamps output to the [0.1, 1.0] range', () => {
    expect(blendCabinQuality(0, 0, 90)).toBe(0.1);
    expect(blendCabinQuality(0.05, 0.05, 90)).toBe(0.1);
    expect(blendCabinQuality(0, 0.5, 90)).toBe(0.1);
    expect(blendCabinQuality(Number.NaN, Number.NaN, 480)).toBe(0.1);
    expect(blendCabinQuality(-0.5, -0.5, 240)).toBe(0.1);
    expect(blendCabinQuality(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, 90)).toBe(0.1);
    expect(blendCabinQuality(1, 1, 90)).toBe(1.0);
    expect(blendCabinQuality(1.8, 1.8, 480)).toBe(1.0);
    expect(blendCabinQuality(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, 480)).toBe(1.0);
  });
});

describe('computePerPassengerServiceCost', () => {
  it('returns 0 when profile is omitted or all unavailable', () => {
    expect(computePerPassengerServiceCost()).toBe(0);
    expect(computePerPassengerServiceCost(EMPTY_ONBOARD_SERVICE_PROFILE)).toBe(0);
  });

  it('sums unit costs for free items and equals 47 for full service', () => {
    expect(computePerPassengerServiceCost(FULL_SERVICE_PROFILE)).toBe(47);
    expect(
      computePerPassengerServiceCost(
        withItemsFree(['light_snack', 'non_alcoholic_beverages', 'hot_meal']),
      ),
    ).toBe(19);
    expect(
      computePerPassengerServiceCost(withItemsFree(['alcoholic_beverages', 'amenity_kit'])),
    ).toBe(20);
  });

  it('ignores prototype-inherited properties and supports null-prototype profiles', () => {
    const proto: Partial<OnboardServiceProfile> = {
      amenity_kit: 'free',
    };
    const crafted: OnboardServiceProfile = { ...EMPTY_ONBOARD_SERVICE_PROFILE };
    Reflect.deleteProperty(crafted, 'amenity_kit');
    Object.setPrototypeOf(crafted, proto);
    expect(computePerPassengerServiceCost(crafted)).toBe(0);

    const nullProto: OnboardServiceProfile = {
      ...EMPTY_ONBOARD_SERVICE_PROFILE,
      hot_meal: 'free',
      blanket_and_pillow: 'free',
    };
    Object.setPrototypeOf(nullProto, null);
    expect(computePerPassengerServiceCost(nullProto)).toBe(19);
  });

  it('matches individual unit cost for every service item', () => {
    for (const item of ONBOARD_SERVICE_ITEMS) {
      expect(computePerPassengerServiceCost(withItemsFree([item]))).toBe(
        UNIT_COST_BY_SERVICE_ITEM[item],
      );
    }
  });
});
