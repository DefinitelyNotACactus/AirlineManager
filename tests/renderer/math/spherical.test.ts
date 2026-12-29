import { describe, expect, it } from 'vitest';
import {
  clamp,
  computeAngularSeparation,
  computeArcArchHeight,
  computeArcFrame,
  crossVec3,
  dotVec3,
  evaluateGreatCirclePoint,
  haversineKm,
  latLonToUnitVec3,
  latLonToVec3,
  lengthVec3,
  normalizeVec3,
  sampleGreatCircleArc,
  unitVec3ToLatLon,
} from '@/renderer/math/spherical';
import { ROUTE_BASE_RADIUS, ROUTE_MAX_ARCH_HEIGHT } from '@/renderer/types';

function expectVec3Close(
  actual: { readonly x: number; readonly y: number; readonly z: number },
  expected: { readonly x: number; readonly y: number; readonly z: number },
  digits = 6,
): void {
  expect(actual.x).toBeCloseTo(expected.x, digits);
  expect(actual.y).toBeCloseTo(expected.y, digits);
  expect(actual.z).toBeCloseTo(expected.z, digits);
}

describe('spherical math', () => {
  it('maps SphereGeometry reference points exactly', () => {
    expectVec3Close(latLonToUnitVec3({ lat: 0, lon: 0 }), { x: 1, y: 0, z: 0 });
    expectVec3Close(latLonToUnitVec3({ lat: 0, lon: 90 }), { x: 0, y: 0, z: -1 });
    expectVec3Close(latLonToUnitVec3({ lat: 0, lon: -90 }), { x: 0, y: 0, z: 1 });
    expectVec3Close(latLonToUnitVec3({ lat: 90, lon: 0 }), { x: 0, y: 1, z: 0 });
    expectVec3Close(latLonToUnitVec3({ lat: -90, lon: 0 }), { x: 0, y: -1, z: 0 });
    expectVec3Close(latLonToUnitVec3({ lat: 0, lon: 180 }), { x: -1, y: 0, z: 0 });
    expectVec3Close(latLonToUnitVec3({ lat: 0, lon: -180 }), { x: -1, y: 0, z: 0 });
  });

  it('scales vectors by requested radius', () => {
    const point = latLonToVec3({ lat: 0, lon: 0 }, 1.008);
    expectVec3Close(point, { x: 1.008, y: 0, z: 0 });
  });

  it('round-trips lat/lon within 1e-6 across hemispheres and poles', () => {
    const samples = [
      { lat: 0, lon: 0 },
      { lat: -7.145, lon: -34.95 },
      { lat: -23.435, lon: -46.473 },
      { lat: 35.549, lon: 139.779 },
      { lat: 51.47, lon: -0.454 },
      { lat: -33.946, lon: 151.177 },
      { lat: 40.641, lon: -73.778 },
      { lat: 1.359, lon: 103.989 },
      { lat: 64.13, lon: -21.94 },
      { lat: 0, lon: -179.9 },
      { lat: 0, lon: 179.9 },
      { lat: 89.9, lon: 42 },
      { lat: -89.9, lon: -120 },
    ];

    for (const sample of samples) {
      const unit = latLonToUnitVec3(sample);
      expect(lengthVec3(unit)).toBeCloseTo(1, 10);
      const roundTrip = unitVec3ToLatLon(unit);
      expect(Math.abs(roundTrip.lat - sample.lat)).toBeLessThan(1e-6);
      expect(Math.abs(roundTrip.lon - sample.lon)).toBeLessThan(1e-6);
    }
  });

  it('wraps antimeridian vectors continuously', () => {
    const west = latLonToUnitVec3({ lat: 10, lon: 179.99 });
    const east = latLonToUnitVec3({ lat: 10, lon: -179.99 });
    const separation = computeAngularSeparation(west, east);
    expect(separation).toBeLessThan(0.001);
    const decoded = unitVec3ToLatLon({ x: -1, y: 0, z: 0 });
    expect(decoded.lon).toBeCloseTo(-180, 6);
    expect(unitVec3ToLatLon({ x: 0, y: 0, z: -1 }).lon).toBeCloseTo(90, 6);
    expect(unitVec3ToLatLon({ x: 0, y: 0, z: 1 }).lon).toBeCloseTo(-90, 6);
  });

  it('computes basic vector helpers and clamps safely', () => {
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(0.4, 0, 1)).toBe(0.4);
    expect(dotVec3({ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 })).toBe(32);
    expectVec3Close(crossVec3({ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }), { x: 0, y: 0, z: 1 });
    expectVec3Close(normalizeVec3({ x: 3, y: 4, z: 0 }), { x: 0.6, y: 0.8, z: 0 });
    expectVec3Close(normalizeVec3({ x: 0, y: 0, z: 0 }), { x: 0, y: 0, z: 0 });
  });

  it('computes accurate great-circle haversine distances', () => {
    expect(haversineKm({ lat: 0, lon: 0 }, { lat: 0, lon: 0 })).toBe(0);
    const quarterEarthKm = haversineKm({ lat: 0, lon: 0 }, { lat: 0, lon: 90 });
    expect(quarterEarthKm).toBeCloseTo(10_007.54, 1);
    const transPacificKm = haversineKm(
      { lat: 33.9416, lon: -118.4085 },
      { lat: 35.5494, lon: 139.7798 },
    );
    expect(transPacificKm).toBeGreaterThan(8_700);
    expect(transPacificKm).toBeLessThan(8_900);
  });

  it('suppresses coincident arcs', () => {
    const a = latLonToUnitVec3({ lat: -23.435, lon: -46.473 });
    expect(computeArcFrame(a, a)).toBeNull();
    expect(sampleGreatCircleArc(a, a)).toEqual([]);
  });

  it('handles equatorial and polar antipodal pairs with finite unit-sphere midpoints', () => {
    const pairs = [
      { a: { lat: 0, lon: 0 }, b: { lat: 0, lon: 180 } },
      { a: { lat: 90, lon: 0 }, b: { lat: -90, lon: 0 } },
    ];

    for (const pair of pairs) {
      const aUnit = latLonToUnitVec3(pair.a);
      const bUnit = latLonToUnitVec3(pair.b);
      const frame = computeArcFrame(aUnit, bUnit);
      expect(frame).not.toBeNull();
      expect(frame?.isAntipodal).toBe(true);

      const points = sampleGreatCircleArc(aUnit, bUnit, { segments: 12 });
      expect(points).toHaveLength(13);

      for (const point of points) {
        expect(Number.isFinite(point.x)).toBe(true);
        expect(Number.isFinite(point.y)).toBe(true);
        expect(Number.isFinite(point.z)).toBe(true);
        const radius = lengthVec3(point);
        expect(radius).toBeGreaterThanOrEqual(ROUTE_BASE_RADIUS - 1e-6);
        expect(radius).toBeLessThanOrEqual(ROUTE_BASE_RADIUS + ROUTE_MAX_ARCH_HEIGHT + 1e-6);
      }

      const midpoint = points[6];
      expect(midpoint).toBeDefined();
      expect(lengthVec3(midpoint ?? { x: 0, y: 0, z: 0 })).toBeCloseTo(
        ROUTE_BASE_RADIUS + ROUTE_MAX_ARCH_HEIGHT,
        5,
      );
    }
  });

  it('keeps endpoints at 1.0065 R, caps apex at 1.0900 R, and fans parallel lanes', () => {
    const start = latLonToUnitVec3({ lat: -23.435, lon: -46.473 });
    const end = latLonToUnitVec3({ lat: 51.47, lon: -0.454 });
    const omega = computeAngularSeparation(start, end);
    expect(computeArcArchHeight(omega)).toBeCloseTo(Math.min(0.0835, 0.055 * omega), 8);
    expect(computeArcArchHeight(Math.PI)).toBe(ROUTE_MAX_ARCH_HEIGHT);

    const laneNeg = sampleGreatCircleArc(start, end, { segments: 20, laneRank: -0.5 });
    const lanePos = sampleGreatCircleArc(start, end, { segments: 20, laneRank: 0.5 });
    expect(laneNeg).toHaveLength(21);
    expect(lanePos).toHaveLength(21);

    const startNeg = laneNeg[0];
    const endNeg = laneNeg[20];
    expect(startNeg).toBeDefined();
    expect(endNeg).toBeDefined();
    expect(lengthVec3(startNeg ?? { x: 0, y: 0, z: 0 })).toBeCloseTo(ROUTE_BASE_RADIUS, 6);
    expect(lengthVec3(endNeg ?? { x: 0, y: 0, z: 0 })).toBeCloseTo(ROUTE_BASE_RADIUS, 6);

    const midNeg = laneNeg[10];
    const midPos = lanePos[10];
    expect(midNeg).toBeDefined();
    expect(midPos).toBeDefined();
    const laneGap = lengthVec3({
      x: (midPos?.x ?? 0) - (midNeg?.x ?? 0),
      y: (midPos?.y ?? 0) - (midNeg?.y ?? 0),
      z: (midPos?.z ?? 0) - (midNeg?.z ?? 0),
    });
    expect(laneGap).toBeGreaterThan(0.008);
    expect(lengthVec3(midNeg ?? { x: 0, y: 0, z: 0 })).toBeLessThanOrEqual(
      ROUTE_BASE_RADIUS + ROUTE_MAX_ARCH_HEIGHT + 1e-6,
    );
  });

  it('guards zero-length shifted direction in evaluateGreatCirclePoint', () => {
    const start = latLonToUnitVec3({ lat: 0, lon: 0 });
    const end = latLonToUnitVec3({ lat: 0, lon: 90 });
    const frame = computeArcFrame(start, end);
    expect(frame).not.toBeNull();
    if (frame === null) {
      return;
    }
    const zeroPoint = evaluateGreatCirclePoint(
      { ...frame, normal: { x: 0, y: 0, z: 0 }, isAntipodal: true, tangent: { x: 0, y: 0, z: 0 } },
      { x: 0, y: 0, z: 0 },
      end,
      0.5,
    );
    expectVec3Close(zeroPoint, { x: 0, y: 0, z: 0 });
  });

  it('clamps segment count below 1 to 1 segment (2 stations)', () => {
    const start = latLonToUnitVec3({ lat: 10, lon: 20 });
    const end = latLonToUnitVec3({ lat: 30, lon: 40 });
    const points = sampleGreatCircleArc(start, end, { segments: 0 });
    expect(points).toHaveLength(2);
  });

  it('suppresses near-coincident points and handles near-antipodal and fanned antipodal arcs', () => {
    const a = latLonToUnitVec3({ lat: 20, lon: 40 });
    const nearA = latLonToUnitVec3({ lat: 20 + 1e-4, lon: 40 });
    expect(computeArcFrame(a, nearA)).toBeNull();

    const nearPoleA = latLonToUnitVec3({ lat: 86, lon: 10 });
    const nearPoleAntipode = latLonToUnitVec3({ lat: -86 + 1e-4, lon: -170 });
    const nearAntiFrame = computeArcFrame(nearPoleA, nearPoleAntipode);
    expect(nearAntiFrame).not.toBeNull();
    expect(nearAntiFrame?.isAntipodal).toBe(true);

    const laneA = sampleGreatCircleArc(nearPoleA, nearPoleAntipode, {
      segments: 16,
      laneRank: -1.5,
    });
    const laneB = sampleGreatCircleArc(nearPoleA, nearPoleAntipode, {
      segments: 16,
      laneRank: 1.5,
    });
    expect(laneA).toHaveLength(17);
    expect(laneB).toHaveLength(17);

    for (const point of [...laneA, ...laneB]) {
      expect(Number.isFinite(point.x)).toBe(true);
      expect(Number.isFinite(point.y)).toBe(true);
      expect(Number.isFinite(point.z)).toBe(true);
      const radius = lengthVec3(point);
      expect(radius).toBeGreaterThanOrEqual(ROUTE_BASE_RADIUS - 1e-6);
      expect(radius).toBeLessThanOrEqual(ROUTE_BASE_RADIUS + ROUTE_MAX_ARCH_HEIGHT + 1e-6);
    }

    const midA = laneA[8];
    const midB = laneB[8];
    expect(midA).toBeDefined();
    expect(midB).toBeDefined();
    const gap = lengthVec3({
      x: (midB?.x ?? 0) - (midA?.x ?? 0),
      y: (midB?.y ?? 0) - (midA?.y ?? 0),
      z: (midB?.z ?? 0) - (midA?.z ?? 0),
    });
    expect(gap).toBeGreaterThan(0.025);

    const northPole = unitVec3ToLatLon(latLonToUnitVec3({ lat: 90, lon: 0 }));
    const southPole = unitVec3ToLatLon(latLonToUnitVec3({ lat: -90, lon: 0 }));
    expect(northPole.lat).toBeCloseTo(90, 6);
    expect(southPole.lat).toBeCloseTo(-90, 6);
    expect(Number.isFinite(northPole.lon)).toBe(true);
    expect(Number.isFinite(southPole.lon)).toBe(true);
  });
});
