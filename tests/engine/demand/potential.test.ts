import { describe, expect, it } from 'vitest';
import {
  computeDistanceKm,
  computeOdPotentialDemand,
  nextRandom,
  PASSENGER_SEGMENTS,
} from '@/engine';
import type { RegionAffinity, RegionNode } from '@/engine';

interface Coord {
  readonly lat: number;
  readonly lon: number;
}

function makeRegion(overrides: Partial<RegionNode> = {}): RegionNode {
  return {
    id: 'reg-a',
    lat: 40.7128,
    lon: -74.006,
    population: 5_000_000,
    gdpPerCapita: 60_000,
    tourismAppeal: 0.7,
    businessIndex: 0.7,
    seasonalityFactor: 1.0,
    ...overrides,
  };
}

describe('computeDistanceKm', () => {
  it('returns 0 for identical coordinates', () => {
    const point = { lat: 35.6762, lon: 139.6503 };
    expect(computeDistanceKm(point, point)).toBe(0);
    expect(computeDistanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 0 })).toBe(0);
  });

  it('returns 0 for antimeridian coordinate pairs', () => {
    expect(computeDistanceKm({ lat: 0, lon: -180 }, { lat: 0, lon: 180 })).toBe(0);
    expect(computeDistanceKm({ lat: 52.5, lon: -180 }, { lat: 52.5, lon: 180 })).toBe(0);
    expect(computeDistanceKm({ lat: -41.3, lon: 180 }, { lat: -41.3, lon: -180 })).toBe(0);
  });

  it('returns 0 for angular separation below 1e-9 radians and 1 km above threshold', () => {
    expect(computeDistanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 1e-8 })).toBe(0);
    expect(computeDistanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 1e-6 })).toBe(1);
    expect(computeDistanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 0.002 })).toBe(1);
  });

  it('handles antipodal points and polar degeneracy safely', () => {
    const equatorialAntipode = computeDistanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 180 });
    const polarAntipode = computeDistanceKm({ lat: 90, lon: 0 }, { lat: -90, lon: 0 });
    expect(equatorialAntipode).toBe(Math.round(6_371 * Math.PI));
    expect(polarAntipode).toBe(Math.round(6_371 * Math.PI));
    expect(computeDistanceKm({ lat: 90, lon: 0 }, { lat: 90, lon: 135 })).toBe(0);
  });

  it('is symmetric and accurate for known city pairs', () => {
    const nyc = { lat: 40.7128, lon: -74.006 };
    const lon = { lat: 51.5074, lon: -0.1278 };
    const distanceAb = computeDistanceKm(nyc, lon);
    const distanceBa = computeDistanceKm(lon, nyc);
    expect(distanceAb).toBe(distanceBa);
    expect(distanceAb).toBeGreaterThanOrEqual(5_550);
    expect(distanceAb).toBeLessThanOrEqual(5_590);
  });
});

describe('computeOdPotentialDemand', () => {
  it('produces realistic monthly potential volume for wealthy 5M-pop corridors', () => {
    const origin = makeRegion({ id: 'reg-a', lat: 40, lon: 0 });
    const nearDest = makeRegion({ id: 'reg-near', lat: 44.5, lon: 0 });
    const midDest = makeRegion({ id: 'reg-mid', lat: 58, lon: 0 });
    const farDest = makeRegion({ id: 'reg-far', lat: 40, lon: 60 });

    const near = computeOdPotentialDemand(origin, nearDest);
    const mid = computeOdPotentialDemand(origin, midDest);
    const far = computeOdPotentialDemand(origin, farDest);

    expect(near.distanceKm).toBeGreaterThanOrEqual(450);
    expect(near.distanceKm).toBeLessThanOrEqual(550);
    expect(near.totalDemand).toBeGreaterThan(10_000);
    expect(near.totalDemand).toBeLessThan(100_000);

    expect(mid.distanceKm).toBeGreaterThanOrEqual(1_900);
    expect(mid.distanceKm).toBeLessThanOrEqual(2_100);
    expect(mid.totalDemand).toBeGreaterThan(3_000);
    expect(mid.totalDemand).toBeLessThan(40_000);

    expect(far.distanceKm).toBeGreaterThanOrEqual(4_700);
    expect(far.distanceKm).toBeLessThanOrEqual(5_200);
    expect(far.totalDemand).toBeGreaterThan(1_000);
    expect(far.totalDemand).toBeLessThan(20_000);

    expect(near.totalDemand).toBeGreaterThan(mid.totalDemand);
    expect(mid.totalDemand).toBeGreaterThan(far.totalDemand);
  });

  it('clamps effective distance to 50 km for zero-distance and ultra-short pairs', () => {
    const origin = makeRegion({ id: 'reg-a', lat: 0, lon: 0 });
    const sameSpot = makeRegion({ id: 'reg-b', lat: 0, lon: 0 });
    const antimeridian = makeRegion({
      id: 'reg-c',
      lat: 0,
      lon: 180,
    });
    const originAtDateLine = makeRegion({
      id: 'reg-d',
      lat: 0,
      lon: -180,
    });
    const fiftyKm = makeRegion({
      id: 'reg-50',
      lat: 0,
      lon: 0.44966,
    });

    const zeroResult = computeOdPotentialDemand(origin, sameSpot);
    const antimeridianResult = computeOdPotentialDemand(originAtDateLine, antimeridian);
    const fiftyKmResult = computeOdPotentialDemand(origin, fiftyKm);

    expect(zeroResult.distanceKm).toBe(0);
    expect(zeroResult.effectiveDistanceKm).toBe(50);
    expect(Number.isFinite(zeroResult.totalDemand)).toBe(true);
    expect(zeroResult.totalDemand).toBeGreaterThan(0);

    expect(antimeridianResult.distanceKm).toBe(0);
    expect(antimeridianResult.effectiveDistanceKm).toBe(50);
    expect(antimeridianResult.totalDemand).toBe(zeroResult.totalDemand);

    expect(fiftyKmResult.distanceKm).toBe(50);
    expect(fiftyKmResult.effectiveDistanceKm).toBe(50);
    expect(fiftyKmResult.totalDemand).toBe(zeroResult.totalDemand);
  });

  it('handles zero tourismAppeal and zero businessIndex safely with neutral balance', () => {
    const origin = makeRegion({
      id: 'reg-a',
      lat: 40,
      lon: 0,
      tourismAppeal: 0,
      businessIndex: 0,
    });
    const destination = makeRegion({
      id: 'reg-b',
      lat: 49,
      lon: 0,
      tourismAppeal: 0,
      businessIndex: 0,
    });

    const market = computeOdPotentialDemand(origin, destination);
    expect(Number.isFinite(market.totalDemand)).toBe(true);
    expect(market.totalDemand).toBeGreaterThan(0);

    const shareSum = PASSENGER_SEGMENTS.reduce(
      (sum, segment) => sum + market.segmentShares[segment],
      0,
    );
    expect(shareSum).toBeCloseTo(1, 12);

    const balancedOrigin = makeRegion({
      id: 'reg-a',
      lat: 40,
      lon: 0,
      tourismAppeal: 0.5,
      businessIndex: 0.5,
    });
    const balancedDest = makeRegion({
      id: 'reg-b',
      lat: 49,
      lon: 0,
      tourismAppeal: 0.5,
      businessIndex: 0.5,
    });
    const balancedMarket = computeOdPotentialDemand(balancedOrigin, balancedDest);
    for (const segment of PASSENGER_SEGMENTS) {
      expect(market.segmentShares[segment]).toBeCloseTo(balancedMarket.segmentShares[segment], 12);
    }
    expect(balancedMarket.totalDemand).toBeGreaterThan(market.totalDemand);
  });

  it('responds smoothly and monotonically to population, GDP concavity, indices, affinity, and seasonality', () => {
    const baseOrigin = makeRegion({ id: 'reg-o', lat: 40, lon: 0 });
    const baseDest = makeRegion({ id: 'reg-d', lat: 49, lon: 0 });
    const base = computeOdPotentialDemand(baseOrigin, baseDest);

    const higherOriginPop = computeOdPotentialDemand(
      makeRegion({ id: 'reg-o', lat: 40, lon: 0, population: 10_000_000 }),
      baseDest,
    );
    expect(higherOriginPop.totalDemand).toBeGreaterThan(base.totalDemand);

    const higherDestPop = computeOdPotentialDemand(
      baseOrigin,
      makeRegion({ id: 'reg-d', lat: 49, lon: 0, population: 10_000_000 }),
    );
    expect(higherDestPop.totalDemand).toBeGreaterThan(base.totalDemand);

    const gdp20 = computeOdPotentialDemand(
      makeRegion({ id: 'reg-o', lat: 40, lon: 0, gdpPerCapita: 20_000 }),
      baseDest,
    );
    const gdp40 = computeOdPotentialDemand(
      makeRegion({ id: 'reg-o', lat: 40, lon: 0, gdpPerCapita: 40_000 }),
      baseDest,
    );
    const gdp80 = computeOdPotentialDemand(
      makeRegion({ id: 'reg-o', lat: 40, lon: 0, gdpPerCapita: 80_000 }),
      baseDest,
    );
    expect(gdp40.totalDemand).toBeGreaterThan(gdp20.totalDemand);
    expect(gdp80.totalDemand).toBeGreaterThan(gdp40.totalDemand);
    expect(gdp80.totalDemand / gdp40.totalDemand).toBeLessThan(2);
    expect(gdp40.totalDemand - gdp20.totalDemand).toBeGreaterThan(
      (gdp80.totalDemand - gdp40.totalDemand) / 2,
    );

    const higherTourism = computeOdPotentialDemand(
      baseOrigin,
      makeRegion({ id: 'reg-d', lat: 49, lon: 0, tourismAppeal: 1.0 }),
    );
    expect(higherTourism.totalDemand).toBeGreaterThan(base.totalDemand);

    const higherOriginBusiness = computeOdPotentialDemand(
      makeRegion({ id: 'reg-o', lat: 40, lon: 0, businessIndex: 1.0 }),
      baseDest,
    );
    const higherDestBusiness = computeOdPotentialDemand(
      baseOrigin,
      makeRegion({ id: 'reg-d', lat: 49, lon: 0, businessIndex: 1.0 }),
    );
    expect(higherOriginBusiness.totalDemand).toBeGreaterThan(base.totalDemand);
    expect(higherDestBusiness.totalDemand).toBeGreaterThan(base.totalDemand);

    const highAffinity: RegionAffinity = {
      regionAId: 'reg-o',
      regionBId: 'reg-d',
      affinityMultiplier: 2.25,
    };
    const affinityMarket = computeOdPotentialDemand(baseOrigin, baseDest, highAffinity);
    expect(affinityMarket.totalDemand).toBeCloseTo(base.totalDemand * 2.25, 9);

    const peakSeason = computeOdPotentialDemand(
      baseOrigin,
      makeRegion({ id: 'reg-d', lat: 49, lon: 0, seasonalityFactor: 1.4 }),
    );
    expect(peakSeason.totalDemand).toBeCloseTo(base.totalDemand * 1.4, 9);
  });

  it('shifts segment shares logically with GDP, business balance, and distance', () => {
    const poorOrigin = makeRegion({
      id: 'reg-o',
      lat: 40,
      lon: 0,
      gdpPerCapita: 12_000,
    });
    const richOrigin = makeRegion({
      id: 'reg-o',
      lat: 40,
      lon: 0,
      gdpPerCapita: 90_000,
    });
    const shortDest = makeRegion({ id: 'reg-d', lat: 44.5, lon: 0 });
    const longDest = makeRegion({ id: 'reg-d', lat: 40, lon: 110 });

    const poorShort = computeOdPotentialDemand(poorOrigin, shortDest);
    const richShort = computeOdPotentialDemand(richOrigin, shortDest);
    expect(poorShort.segmentShares.budget).toBeGreaterThan(richShort.segmentShares.budget);
    expect(richShort.segmentShares.business).toBeGreaterThan(poorShort.segmentShares.business);
    expect(richShort.segmentShares.first).toBeGreaterThan(poorShort.segmentShares.first);

    const bizOrigin = makeRegion({
      id: 'reg-o',
      lat: 40,
      lon: 0,
      businessIndex: 0.95,
      tourismAppeal: 0.1,
    });
    const bizDest = makeRegion({
      id: 'reg-d',
      lat: 49,
      lon: 0,
      businessIndex: 0.95,
      tourismAppeal: 0.1,
    });
    const leisureOrigin = makeRegion({
      id: 'reg-o',
      lat: 40,
      lon: 0,
      businessIndex: 0.05,
      tourismAppeal: 0.95,
    });
    const leisureDest = makeRegion({
      id: 'reg-d',
      lat: 49,
      lon: 0,
      businessIndex: 0.05,
      tourismAppeal: 0.95,
    });
    const bizCorridor = computeOdPotentialDemand(bizOrigin, bizDest);
    const leisureCorridor = computeOdPotentialDemand(leisureOrigin, leisureDest);
    expect(bizCorridor.segmentShares.business).toBeGreaterThan(
      leisureCorridor.segmentShares.business,
    );
    expect(leisureCorridor.segmentShares.leisure).toBeGreaterThan(
      bizCorridor.segmentShares.leisure,
    );

    const richLong = computeOdPotentialDemand(richOrigin, longDest);
    expect(richLong.segmentShares.first).toBeGreaterThan(richShort.segmentShares.first);
    expect(richLong.segmentShares.leisure).toBeGreaterThan(richShort.segmentShares.leisure);
    expect(richLong.segmentShares.budget).toBeLessThan(richShort.segmentShares.budget);
  });

  it('splits segments into default and overridden round-trip and one-way trips conserving total demand', () => {
    const origin = makeRegion({ id: 'reg-a', lat: 40, lon: 0 });
    const destination = makeRegion({ id: 'reg-b', lat: 49, lon: 0 });

    const defaultMarket = computeOdPotentialDemand(origin, destination);
    const expectedShares = {
      budget: 0.3,
      leisure: 0.15,
      business: 0.1,
      first: 0.08,
    } as const;

    let segmentTotalSum = 0;
    for (const segment of PASSENGER_SEGMENTS) {
      const share = defaultMarket.segmentShares[segment];
      const bucket = defaultMarket.bySegment[segment];
      expect(share).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(share)).toBe(true);
      expect(bucket.roundTrip + bucket.oneWay).toBe(bucket.total);
      expect(bucket.oneWay / bucket.total).toBeCloseTo(expectedShares[segment], 12);
      segmentTotalSum += bucket.total;
    }
    expect(segmentTotalSum).toBeCloseTo(defaultMarket.totalDemand, 9);

    const overrideAffinity: RegionAffinity = {
      regionAId: 'reg-a',
      regionBId: 'reg-b',
      affinityMultiplier: 1,
      oneWayShareOverride: 0.45,
    };
    const overriddenMarket = computeOdPotentialDemand(origin, destination, overrideAffinity);
    for (const segment of PASSENGER_SEGMENTS) {
      const bucket = overriddenMarket.bySegment[segment];
      expect(bucket.roundTrip + bucket.oneWay).toBe(bucket.total);
      expect(bucket.oneWay / bucket.total).toBeCloseTo(0.45, 12);
    }

    const allRoundTrip = computeOdPotentialDemand(origin, destination, {
      regionAId: 'reg-a',
      regionBId: 'reg-b',
      affinityMultiplier: 1,
      oneWayShareOverride: 0,
    });
    const allOneWay = computeOdPotentialDemand(origin, destination, {
      regionAId: 'reg-a',
      regionBId: 'reg-b',
      affinityMultiplier: 1,
      oneWayShareOverride: 1,
    });
    for (const segment of PASSENGER_SEGMENTS) {
      expect(allRoundTrip.bySegment[segment].oneWay).toBe(0);
      expect(allRoundTrip.bySegment[segment].roundTrip).toBe(allRoundTrip.bySegment[segment].total);
      expect(allOneWay.bySegment[segment].roundTrip).toBe(0);
      expect(allOneWay.bySegment[segment].oneWay).toBe(allOneWay.bySegment[segment].total);
    }
  });

  it('computes ordered directions independently and never mutates inputs', () => {
    const regionA: RegionNode = Object.freeze({
      id: 'reg-a',
      lat: 40.7128,
      lon: -74.006,
      population: 8_500_000,
      gdpPerCapita: 85_000,
      tourismAppeal: 0.7,
      businessIndex: 0.9,
      seasonalityFactor: 0.9,
    });
    const regionB: RegionNode = Object.freeze({
      id: 'reg-b',
      lat: 25.7617,
      lon: -80.1918,
      population: 3_000_000,
      gdpPerCapita: 52_000,
      tourismAppeal: 0.95,
      businessIndex: 0.6,
      seasonalityFactor: 1.5,
    });
    const affinity: RegionAffinity = Object.freeze({
      regionAId: 'reg-a',
      regionBId: 'reg-b',
      affinityMultiplier: 1.2,
    });

    const abFirst = computeOdPotentialDemand(regionA, regionB, affinity);
    const abSecond = computeOdPotentialDemand(regionA, regionB, affinity);
    const ba = computeOdPotentialDemand(regionB, regionA, affinity);

    expect(abFirst).toEqual(abSecond);
    expect(abFirst.originRegionId).toBe('reg-a');
    expect(abFirst.destinationRegionId).toBe('reg-b');
    expect(ba.originRegionId).toBe('reg-b');
    expect(ba.destinationRegionId).toBe('reg-a');
    expect(abFirst.distanceKm).toBe(ba.distanceKm);
    expect(abFirst.totalDemand).not.toBeCloseTo(ba.totalDemand, 3);
  });
});

describe('computeDistanceKm adversarial and property invariants', () => {
  it('enforces exact 1e-9 radian zero cutoff, 0.001-degree 1 km floor, and cross-dateline wrap equivalence', () => {
    const belowThresholdDeg = (0.99e-9 * 180) / Math.PI;
    const aboveThresholdDeg = (1.01e-9 * 180) / Math.PI;

    const zeroDist = computeDistanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: belowThresholdDeg });
    expect(zeroDist).toBe(0);
    expect(Object.is(zeroDist, -0)).toBe(false);

    expect(computeDistanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: aboveThresholdDeg })).toBe(1);
    expect(computeDistanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 0.001 })).toBe(1);
    expect(computeDistanceKm({ lat: 45, lon: 10 }, { lat: 45.001, lon: 10.001 })).toBe(1);
    expect(computeDistanceKm({ lat: 0, lon: -179.9995 }, { lat: 0, lon: 179.9995 })).toBe(1);

    for (const lat of [-80, -60, -23.5, 0, 35.6, 71.2]) {
      const acrossDateline = computeDistanceKm({ lat, lon: -179.5 }, { lat, lon: 179.5 });
      const acrossPrimeMeridian = computeDistanceKm({ lat, lon: -0.5 }, { lat, lon: 0.5 });
      expect(acrossDateline).toBe(acrossPrimeMeridian);

      const exactDateline = computeDistanceKm({ lat, lon: -180 }, { lat, lon: 180 });
      expect(exactDateline).toBe(0);
      expect(Object.is(exactDateline, -0)).toBe(false);
    }

    expect(computeDistanceKm({ lat: 90, lon: 0 }, { lat: 90, lon: 123 })).toBe(0);
    expect(computeDistanceKm({ lat: 90, lon: -180 }, { lat: 90, lon: 180 })).toBe(0);
    expect(computeDistanceKm({ lat: -90, lon: -180 }, { lat: -90, lon: 77.77 })).toBe(0);
    expect(computeDistanceKm({ lat: -0, lon: -0 }, { lat: 0, lon: 0 })).toBe(0);
  });

  it('prevents NaN across oblique antipodal pairs and satisfies metric properties over 250 seeded triples', () => {
    const maxGreatCircleKm = Math.round(6_371 * Math.PI);
    let state = 424242;

    const nextCoord = (): Coord => {
      const rLat = nextRandom(state);
      state = rLat.nextState;
      const rLon = nextRandom(state);
      state = rLon.nextState;
      return Object.freeze({
        lat: rLat.value * 180 - 90,
        lon: rLon.value * 360 - 180,
      });
    };

    for (let i = 0; i < 60; i += 1) {
      const point = nextCoord();
      const antipode: Coord = Object.freeze({
        lat: -point.lat,
        lon: point.lon > 0 ? point.lon - 180 : point.lon + 180,
      });
      const forward = computeDistanceKm(point, antipode);
      const backward = computeDistanceKm(antipode, point);
      expect(Number.isNaN(forward)).toBe(false);
      expect(forward).toBe(maxGreatCircleKm);
      expect(backward).toBe(maxGreatCircleKm);
    }

    for (let i = 0; i < 250; i += 1) {
      const a = nextCoord();
      const b = nextCoord();
      const c = nextCoord();

      const dAA = computeDistanceKm(a, a);
      const dAB = computeDistanceKm(a, b);
      const dBA = computeDistanceKm(b, a);
      const dBC = computeDistanceKm(b, c);
      const dAC = computeDistanceKm(a, c);

      expect(dAA).toBe(0);
      expect(dAB).toBe(dBA);
      expect(Number.isSafeInteger(dAB)).toBe(true);
      expect(Object.is(dAB, -0)).toBe(false);
      expect(dAB).toBeGreaterThanOrEqual(0);
      expect(dAB).toBeLessThanOrEqual(maxGreatCircleKm);
      expect(dAC).toBeLessThanOrEqual(dAB + dBC + 1);
    }
  });
});

describe('computeOdPotentialDemand adversarial and property invariants', () => {
  it('enforces strict supply/modal independence and exact Point-of-Sale directional field dependencies', () => {
    const originBase = makeRegion({
      id: 'reg-origin',
      lat: 34.0522,
      lon: -118.2437,
      population: 6_000_000,
      gdpPerCapita: 65_000,
      tourismAppeal: 0.2,
      businessIndex: 0.8,
      seasonalityFactor: 0.7,
    });
    const destBase = makeRegion({
      id: 'reg-dest',
      lat: 37.7749,
      lon: -122.4194,
      population: 4_500_000,
      gdpPerCapita: 75_000,
      tourismAppeal: 0.85,
      businessIndex: 0.85,
      seasonalityFactor: 1.25,
    });

    const baseline = computeOdPotentialDemand(originBase, destBase, {
      regionAId: 'reg-origin',
      regionBId: 'reg-dest',
      affinityMultiplier: 1.35,
    });

    const withRailZero = computeOdPotentialDemand(originBase, destBase, {
      regionAId: 'reg-origin',
      regionBId: 'reg-dest',
      affinityMultiplier: 1.35,
      railCompetitionFactor: 0,
    });
    const withRailMax = computeOdPotentialDemand(originBase, destBase, {
      regionAId: 'reg-dest',
      regionBId: 'reg-origin',
      affinityMultiplier: 1.35,
      railCompetitionFactor: 1,
    });
    expect(withRailZero).toEqual(baseline);
    expect(withRailMax).toEqual(baseline);

    const changedOriginTourismAndSeason = computeOdPotentialDemand(
      { ...originBase, tourismAppeal: 1.0, seasonalityFactor: 2.5 },
      destBase,
      { regionAId: 'reg-origin', regionBId: 'reg-dest', affinityMultiplier: 1.35 },
    );
    expect(changedOriginTourismAndSeason).toEqual(baseline);

    const changedDestGdp = computeOdPotentialDemand(
      originBase,
      { ...destBase, gdpPerCapita: 10_000 },
      { regionAId: 'reg-origin', regionBId: 'reg-dest', affinityMultiplier: 1.35 },
    );
    expect(changedDestGdp).toEqual(baseline);
  });

  it('maintains finite positive shares and exact conservation across extreme micro and megalopolis corners', () => {
    const cornerPairs: ReadonlyArray<
      readonly [RegionNode, RegionNode, RegionAffinity | undefined]
    > = [
      [
        makeRegion({
          id: 'tiny-a',
          lat: -90,
          lon: -180,
          population: 1,
          gdpPerCapita: 1,
          tourismAppeal: 0,
          businessIndex: 0,
          seasonalityFactor: 0.01,
        }),
        makeRegion({
          id: 'tiny-b',
          lat: 90,
          lon: 180,
          population: 1,
          gdpPerCapita: 1,
          tourismAppeal: 0,
          businessIndex: 0,
          seasonalityFactor: 0.01,
        }),
        {
          regionAId: 'tiny-a',
          regionBId: 'tiny-b',
          affinityMultiplier: 0.01,
          oneWayShareOverride: 0,
        },
      ],
      [
        makeRegion({
          id: 'mega-a',
          lat: 35.6762,
          lon: 139.6503,
          population: 100_000_000,
          gdpPerCapita: 250_000,
          tourismAppeal: 1,
          businessIndex: 1,
          seasonalityFactor: 3,
        }),
        makeRegion({
          id: 'mega-b',
          lat: 35.6762,
          lon: 139.6503,
          population: 100_000_000,
          gdpPerCapita: 250_000,
          tourismAppeal: 1,
          businessIndex: 1,
          seasonalityFactor: 3,
        }),
        {
          regionAId: 'mega-a',
          regionBId: 'mega-b',
          affinityMultiplier: 5,
          oneWayShareOverride: 1,
        },
      ],
      [
        makeRegion({
          id: 'pure-biz-a',
          lat: 51.5,
          lon: -0.1,
          population: 250_000,
          gdpPerCapita: 120_000,
          tourismAppeal: 0,
          businessIndex: 1,
          seasonalityFactor: 1,
        }),
        makeRegion({
          id: 'pure-biz-b',
          lat: 50.1,
          lon: 8.6,
          population: 300_000,
          gdpPerCapita: 110_000,
          tourismAppeal: 0,
          businessIndex: 1,
          seasonalityFactor: 1,
        }),
        undefined,
      ],
      [
        makeRegion({
          id: 'pure-tour-a',
          lat: 10,
          lon: 20,
          population: 500_000,
          gdpPerCapita: 4_000,
          tourismAppeal: 1,
          businessIndex: 0,
          seasonalityFactor: 1,
        }),
        makeRegion({
          id: 'pure-tour-b',
          lat: -10,
          lon: 140,
          population: 80_000,
          gdpPerCapita: 8_000,
          tourismAppeal: 1,
          businessIndex: 0,
          seasonalityFactor: 2,
        }),
        undefined,
      ],
    ];

    for (const [origin, destination, affinity] of cornerPairs) {
      const market = computeOdPotentialDemand(
        Object.freeze(origin),
        Object.freeze(destination),
        affinity !== undefined ? Object.freeze(affinity) : undefined,
      );

      expect(Number.isFinite(market.totalDemand)).toBe(true);
      expect(market.totalDemand).toBeGreaterThan(0);
      expect(market.effectiveDistanceKm).toBe(Math.max(market.distanceKm, 50));

      let shareSum = 0;
      let demandSum = 0;
      for (const segment of PASSENGER_SEGMENTS) {
        const share = market.segmentShares[segment];
        const bucket = market.bySegment[segment];
        expect(Number.isFinite(share)).toBe(true);
        expect(share).toBeGreaterThan(0);
        expect(share).toBeLessThan(1);
        expect(Number.isFinite(bucket.total)).toBe(true);
        expect(Number.isFinite(bucket.roundTrip)).toBe(true);
        expect(Number.isFinite(bucket.oneWay)).toBe(true);
        expect(bucket.roundTrip).toBeGreaterThanOrEqual(0);
        expect(bucket.oneWay).toBeGreaterThanOrEqual(0);
        expect(Object.is(bucket.roundTrip, -0)).toBe(false);
        expect(Object.is(bucket.oneWay, -0)).toBe(false);
        expect(bucket.roundTrip + bucket.oneWay).toBe(bucket.total);
        shareSum += share;
        demandSum += bucket.total;
      }

      expect(shareSum).toBeCloseTo(1, 12);
      expect(Math.abs(demandSum - market.totalDemand) / market.totalDemand).toBeLessThan(1e-12);
    }
  });

  it('satisfies conservation, determinism, and output isolation across 200 seeded random markets', () => {
    let state = 987654321;
    const nextUnit = (): number => {
      const step = nextRandom(state);
      state = step.nextState;
      return step.value;
    };

    const nextRegion = (id: string): RegionNode =>
      Object.freeze({
        id,
        lat: nextUnit() * 180 - 90,
        lon: nextUnit() * 360 - 180,
        population: Math.max(100, Math.round(Math.pow(10, 3 + nextUnit() * 5))),
        gdpPerCapita: Math.max(500, Math.round(Math.pow(10, 2.7 + nextUnit() * 2.5))),
        tourismAppeal: nextUnit(),
        businessIndex: nextUnit(),
        seasonalityFactor: 0.2 + nextUnit() * 2.3,
      });

    for (let i = 0; i < 200; i += 1) {
      const origin = nextRegion(`reg-o-${String(i)}`);
      const destination = nextRegion(`reg-d-${String(i)}`);
      const useAffinity = nextUnit() > 0.35;
      const useOverride = nextUnit() > 0.5;
      const affinity: RegionAffinity | undefined = useAffinity
        ? Object.freeze({
            regionAId: origin.id,
            regionBId: destination.id,
            affinityMultiplier: 0.25 + nextUnit() * 3.5,
            ...(useOverride ? { oneWayShareOverride: nextUnit() } : {}),
          })
        : undefined;

      const first = computeOdPotentialDemand(origin, destination, affinity);
      const snapshot = structuredClone(first);

      Reflect.set(first.segmentShares, 'budget', 999);
      Reflect.set(first.bySegment.budget, 'total', -1);

      const second = computeOdPotentialDemand(origin, destination, affinity);
      expect(second).not.toBe(first);
      expect(second.segmentShares).not.toBe(first.segmentShares);
      expect(second.bySegment).not.toBe(first.bySegment);
      expect(second).toEqual(snapshot);
      expect(second.distanceKm).toBe(computeDistanceKm(origin, destination));
      expect(second.effectiveDistanceKm).toBe(Math.max(second.distanceKm, 50));
      expect(Number.isFinite(second.totalDemand)).toBe(true);
      expect(second.totalDemand).toBeGreaterThan(0);

      let shareSum = 0;
      let segmentDemandSum = 0;
      for (const segment of PASSENGER_SEGMENTS) {
        const share = second.segmentShares[segment];
        const bucket = second.bySegment[segment];
        expect(share).toBeGreaterThan(0);
        expect(share).toBeLessThan(1);
        expect(bucket.roundTrip).toBeGreaterThanOrEqual(0);
        expect(bucket.oneWay).toBeGreaterThanOrEqual(0);
        expect(bucket.roundTrip + bucket.oneWay).toBe(bucket.total);
        shareSum += share;
        segmentDemandSum += bucket.total;
      }

      expect(shareSum).toBeCloseTo(1, 12);
      expect(Math.abs(segmentDemandSum - second.totalDemand) / second.totalDemand).toBeLessThan(
        1e-12,
      );
    }
  });
});
