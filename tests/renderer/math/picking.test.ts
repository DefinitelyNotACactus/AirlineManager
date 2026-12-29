import { describe, expect, it } from 'vitest';
import { projectPoint } from '@/renderer/math/cameraMath';
import {
  AIRPORT_HIT_RADIUS_MOUSE_PX,
  AIRPORT_HIT_RADIUS_TOUCH_PX,
  pickEntity,
  pointToSegmentDistancePx,
  ROUTE_HIT_RADIUS_MOUSE_PX,
  ROUTE_HIT_RADIUS_TOUCH_PX,
  type PickableAirport,
  type PickableRoute,
} from '@/renderer/math/picking';
import {
  computeArcFrame,
  evaluateGreatCirclePoint,
  latLonToUnitVec3,
} from '@/renderer/math/spherical';
import { AIRPORT_PIN_RADIUS } from '@/renderer/types';

const VIEWPORT = { width: 1280, height: 800 };

describe('analytic CPU picking', () => {
  it('computes 2D point-to-segment distance including degenerate segments', () => {
    expect(pointToSegmentDistancePx(5, 3, 0, 0, 10, 0)).toBeCloseTo(3, 8);
    expect(pointToSegmentDistancePx(-3, 4, 0, 0, 10, 0)).toBeCloseTo(5, 8);
    expect(pointToSegmentDistancePx(13, 4, 0, 0, 10, 0)).toBeCloseTo(5, 8);
    expect(pointToSegmentDistancePx(3, 4, 0, 0, 0, 0)).toBeCloseTo(5, 8);
  });

  it('returns null for degenerate viewports or misses', () => {
    expect(
      pickEntity({
        projectionMode: 'perspective',
        camera: { lat: 0, lon: 0, zoom: 1 },
        viewport: { width: 0, height: 800 },
        pointerX: 10,
        pointerY: 10,
        pointerKind: 'mouse',
        airports: [],
        routes: [],
      }),
    ).toBeNull();

    expect(
      pickEntity({
        projectionMode: 'perspective',
        camera: { lat: 0, lon: 0, zoom: 1 },
        viewport: VIEWPORT,
        pointerX: 10,
        pointerY: 10,
        pointerKind: 'mouse',
        airports: [{ id: 'BACK', unitPos: latLonToUnitVec3({ lat: 0, lon: 180 }) }],
        routes: [
          {
            id: 'COIN',
            startUnit: latLonToUnitVec3({ lat: 0, lon: 0 }),
            endUnit: latLonToUnitVec3({ lat: 0, lon: 0 }),
            laneRank: 0,
          },
        ],
      }),
    ).toBeNull();
  });

  it('uses mouse vs touch hit radii for airports', () => {
    const camera = { lat: 0, lon: 0, zoom: 1.0 };
    const airport: PickableAirport = {
      id: 'AAA',
      unitPos: latLonToUnitVec3({ lat: 0, lon: 0 }),
      radius: AIRPORT_PIN_RADIUS,
    };
    const projected = projectPoint(
      {
        x: airport.unitPos.x * AIRPORT_PIN_RADIUS,
        y: airport.unitPos.y * AIRPORT_PIN_RADIUS,
        z: airport.unitPos.z * AIRPORT_PIN_RADIUS,
      },
      camera,
      VIEWPORT,
      'perspective',
    );
    const midGap = (AIRPORT_HIT_RADIUS_MOUSE_PX + AIRPORT_HIT_RADIUS_TOUCH_PX) / 2;

    expect(
      pickEntity({
        projectionMode: 'perspective',
        camera,
        viewport: VIEWPORT,
        pointerX: projected.x + midGap,
        pointerY: projected.y,
        pointerKind: 'mouse',
        airports: [airport],
        routes: [],
      }),
    ).toBeNull();

    const touchHit = pickEntity({
      projectionMode: 'perspective',
      camera,
      viewport: VIEWPORT,
      pointerX: projected.x + midGap,
      pointerY: projected.y,
      pointerKind: 'touch',
      airports: [airport],
      routes: [],
    });
    expect(touchHit?.type).toBe('airport');
    expect(touchHit?.id).toBe('AAA');
  });

  it('hits routes mid-segment at max zoom and respects mouse vs touch radii', () => {
    const camera = { lat: 0, lon: 0, zoom: 4.0 };
    const startUnit = latLonToUnitVec3({ lat: 0, lon: -15 });
    const endUnit = latLonToUnitVec3({ lat: 0, lon: 15 });
    const route: PickableRoute = {
      id: 'R1',
      startUnit,
      endUnit,
      laneRank: 0,
    };
    const frame = computeArcFrame(startUnit, endUnit);
    expect(frame).not.toBeNull();
    if (frame === null) {
      return;
    }
    const midPoint = evaluateGreatCirclePoint(frame, startUnit, endUnit, 0.5, 0);
    const projectedMid = projectPoint(midPoint, camera, VIEWPORT, 'perspective');
    const midGap = (ROUTE_HIT_RADIUS_MOUSE_PX + ROUTE_HIT_RADIUS_TOUCH_PX) / 2;

    const exactHit = pickEntity({
      projectionMode: 'perspective',
      camera,
      viewport: VIEWPORT,
      pointerX: projectedMid.x,
      pointerY: projectedMid.y,
      pointerKind: 'mouse',
      airports: [],
      routes: [route],
    });
    expect(exactHit?.type).toBe('route');
    expect(exactHit?.id).toBe('R1');
    expect(exactHit?.screenDistPx).toBeLessThan(1);

    expect(
      pickEntity({
        projectionMode: 'perspective',
        camera,
        viewport: VIEWPORT,
        pointerX: projectedMid.x,
        pointerY: projectedMid.y + midGap,
        pointerKind: 'mouse',
        airports: [],
        routes: [route],
      }),
    ).toBeNull();

    const touchHit = pickEntity({
      projectionMode: 'perspective',
      camera,
      viewport: VIEWPORT,
      pointerX: projectedMid.x,
      pointerY: projectedMid.y + midGap,
      pointerKind: 'touch',
      airports: [],
      routes: [route],
    });
    expect(touchHit?.type).toBe('route');
    expect(touchHit?.id).toBe('R1');
  });

  it('picks routes in orthographic mode and skips occluded back-hemisphere routes', () => {
    const camera = { lat: 0, lon: 0, zoom: 1.5 };
    const visibleRoute: PickableRoute = {
      id: 'FRONT',
      startUnit: latLonToUnitVec3({ lat: -10, lon: -10 }),
      endUnit: latLonToUnitVec3({ lat: 10, lon: 10 }),
      laneRank: 0,
    };
    const backRoute: PickableRoute = {
      id: 'BACK',
      startUnit: latLonToUnitVec3({ lat: -10, lon: 170 }),
      endUnit: latLonToUnitVec3({ lat: 10, lon: -170 }),
      laneRank: 0,
    };

    const hit = pickEntity({
      projectionMode: 'orthographic',
      camera,
      viewport: VIEWPORT,
      pointerX: 640,
      pointerY: 400,
      pointerKind: 'mouse',
      airports: [],
      routes: [backRoute, visibleRoute],
    });
    expect(hit?.type).toBe('route');
    expect(hit?.id).toBe('FRONT');
  });

  it('tie-breaks airport over route, then smallest screen distance, then UTF-16 id', () => {
    const camera = { lat: 0, lon: 0, zoom: 1.0 };
    const center = latLonToUnitVec3({ lat: 0, lon: 0 });
    const route: PickableRoute = {
      id: 'A_ROUTE',
      startUnit: latLonToUnitVec3({ lat: 0, lon: -20 }),
      endUnit: latLonToUnitVec3({ lat: 0, lon: 20 }),
      laneRank: 0,
    };
    const airportB: PickableAirport = { id: 'B_APT', unitPos: center };
    const airportA: PickableAirport = { id: 'A_APT', unitPos: center };

    const airportWins = pickEntity({
      projectionMode: 'perspective',
      camera,
      viewport: VIEWPORT,
      pointerX: 640,
      pointerY: 400,
      pointerKind: 'mouse',
      airports: [airportB, airportA],
      routes: [route],
    });
    expect(airportWins?.type).toBe('airport');
    expect(airportWins?.id).toBe('A_APT');

    const routeA: PickableRoute = {
      id: 'R_A',
      startUnit: latLonToUnitVec3({ lat: 0, lon: -20 }),
      endUnit: latLonToUnitVec3({ lat: 0, lon: 20 }),
      laneRank: 0,
    };
    const routeB: PickableRoute = {
      id: 'R_B',
      startUnit: latLonToUnitVec3({ lat: 0, lon: -20 }),
      endUnit: latLonToUnitVec3({ lat: 0, lon: 20 }),
      laneRank: 0,
    };
    const routeTie = pickEntity({
      projectionMode: 'orthographic',
      camera,
      viewport: VIEWPORT,
      pointerX: 640,
      pointerY: 400,
      pointerKind: 'mouse',
      airports: [],
      routes: [routeB, routeA],
    });
    expect(routeTie?.type).toBe('route');
    expect(routeTie?.id).toBe('R_A');
  });

  it('prefers smaller screen distance over UTF-16 order and prefers airport within radius over closer route', () => {
    const camera = { lat: 0, lon: 0, zoom: 1.0 };
    const center = latLonToUnitVec3({ lat: 0, lon: 0 });
    const projectedCenter = projectPoint(
      {
        x: center.x * AIRPORT_PIN_RADIUS,
        y: center.y * AIRPORT_PIN_RADIUS,
        z: center.z * AIRPORT_PIN_RADIUS,
      },
      camera,
      VIEWPORT,
      'perspective',
    );
    const offsetUnit = latLonToUnitVec3({ lat: 0, lon: 1.5 });
    const projectedOffset = projectPoint(
      {
        x: offsetUnit.x * AIRPORT_PIN_RADIUS,
        y: offsetUnit.y * AIRPORT_PIN_RADIUS,
        z: offsetUnit.z * AIRPORT_PIN_RADIUS,
      },
      camera,
      VIEWPORT,
      'perspective',
    );

    const closerAirport = pickEntity({
      projectionMode: 'perspective',
      camera,
      viewport: VIEWPORT,
      pointerX: projectedOffset.x,
      pointerY: projectedOffset.y,
      pointerKind: 'mouse',
      airports: [
        { id: 'A_FAR', unitPos: center },
        { id: 'Z_CLOSE', unitPos: offsetUnit },
      ],
      routes: [],
    });
    expect(closerAirport?.type).toBe('airport');
    expect(closerAirport?.id).toBe('Z_CLOSE');

    const routeThroughCenter: PickableRoute = {
      id: 'A_ROUTE',
      startUnit: latLonToUnitVec3({ lat: 0, lon: -20 }),
      endUnit: latLonToUnitVec3({ lat: 0, lon: 20 }),
      laneRank: 0,
    };
    const airportBeatsCloserRoute = pickEntity({
      projectionMode: 'perspective',
      camera,
      viewport: VIEWPORT,
      pointerX: projectedCenter.x + 8,
      pointerY: projectedCenter.y,
      pointerKind: 'mouse',
      airports: [{ id: 'Z_APT', unitPos: center }],
      routes: [routeThroughCenter],
    });
    expect(airportBeatsCloserRoute?.type).toBe('airport');
    expect(airportBeatsCloserRoute?.id).toBe('Z_APT');
    expect(airportBeatsCloserRoute?.screenDistPx).toBeCloseTo(8, 4);
  });

  it('picks visible segments of partially occluded, parallel-fanned, and antipodal routes', () => {
    const camera = { lat: 0, lon: 0, zoom: 1.5 };
    const startUnit = latLonToUnitVec3({ lat: 0, lon: 0 });
    const backUnit = latLonToUnitVec3({ lat: 0, lon: 140 });
    const partialRoute: PickableRoute = {
      id: 'PARTIAL',
      startUnit,
      endUnit: backUnit,
      laneRank: 0,
    };
    const partialFrame = computeArcFrame(startUnit, backUnit);
    expect(partialFrame).not.toBeNull();
    if (partialFrame === null) {
      return;
    }
    const frontStation = evaluateGreatCirclePoint(partialFrame, startUnit, backUnit, 2 / 23, 0);
    const projectedFront = projectPoint(frontStation, camera, VIEWPORT, 'perspective');
    expect(projectedFront.visible).toBe(true);

    const partialHit = pickEntity({
      projectionMode: 'perspective',
      camera,
      viewport: VIEWPORT,
      pointerX: projectedFront.x,
      pointerY: projectedFront.y,
      pointerKind: 'mouse',
      airports: [],
      routes: [partialRoute],
    });
    expect(partialHit?.type).toBe('route');
    expect(partialHit?.id).toBe('PARTIAL');

    const laneStart = latLonToUnitVec3({ lat: 0, lon: -25 });
    const laneEnd = latLonToUnitVec3({ lat: 0, lon: 25 });
    const laneFrame = computeArcFrame(laneStart, laneEnd);
    expect(laneFrame).not.toBeNull();
    if (laneFrame === null) {
      return;
    }
    const upperMid = evaluateGreatCirclePoint(laneFrame, laneStart, laneEnd, 0.5, 1.5);
    const projectedUpper = projectPoint(upperMid, camera, VIEWPORT, 'perspective');

    const laneHit = pickEntity({
      projectionMode: 'perspective',
      camera,
      viewport: VIEWPORT,
      pointerX: projectedUpper.x,
      pointerY: projectedUpper.y,
      pointerKind: 'mouse',
      airports: [],
      routes: [
        { id: 'A_LANE_NEG', startUnit: laneStart, endUnit: laneEnd, laneRank: -1.5 },
        { id: 'Z_LANE_POS', startUnit: laneStart, endUnit: laneEnd, laneRank: 1.5 },
      ],
    });
    expect(laneHit?.type).toBe('route');
    expect(laneHit?.id).toBe('Z_LANE_POS');

    const antiA = latLonToUnitVec3({ lat: 0, lon: -90 });
    const antiB = latLonToUnitVec3({ lat: 0, lon: 90 });
    const antiFrame = computeArcFrame(antiA, antiB);
    expect(antiFrame).not.toBeNull();
    if (antiFrame === null) {
      return;
    }
    const antiMid = evaluateGreatCirclePoint(antiFrame, antiA, antiB, 0.5, 0);
    const projectedAnti = projectPoint(
      antiMid,
      { lat: 45, lon: 0, zoom: 1.0 },
      VIEWPORT,
      'perspective',
    );
    expect(projectedAnti.visible).toBe(true);
    const antiHit = pickEntity({
      projectionMode: 'perspective',
      camera: { lat: 45, lon: 0, zoom: 1.0 },
      viewport: VIEWPORT,
      pointerX: projectedAnti.x,
      pointerY: projectedAnti.y,
      pointerKind: 'mouse',
      airports: [],
      routes: [{ id: 'ANTI', startUnit: antiA, endUnit: antiB, laneRank: 0 }],
    });
    expect(antiHit?.type).toBe('route');
    expect(antiHit?.id).toBe('ANTI');
  });
});
