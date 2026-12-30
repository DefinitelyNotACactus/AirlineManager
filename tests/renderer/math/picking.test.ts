import { describe, expect, it } from 'vitest';
import { createEmptyWorldDelta, resolveDemandTurn, resolveEffectiveWorld } from '@/engine';
import { loadDiskDataset, resolveDiskWorld } from '@tests/helpers/loadDiskDataset';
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
import { buildGlobeViewModel } from '@/renderer/viewModel';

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

  it('picks canonical corridor IDs, separates multi-carrier fanned corridors, and ignores inactive airports', () => {
    const startUnit = latLonToUnitVec3({ lat: 0, lon: -20 });
    const endUnit = latLonToUnitVec3({ lat: 0, lon: 20 });
    const frame = computeArcFrame(startUnit, endUnit);
    expect(frame).not.toBeNull();
    if (frame === null) {
      return;
    }

    const camera = { lat: 0, lon: 0, zoom: 1.5 };
    const carrierA: PickableRoute = {
      id: 'AA|AAA|BBB',
      startUnit,
      endUnit,
      laneRank: -0.5,
    };
    const carrierB: PickableRoute = {
      id: 'ZZ|AAA|BBB',
      startUnit,
      endUnit,
      laneRank: 0.5,
    };

    const midA = evaluateGreatCirclePoint(frame, startUnit, endUnit, 0.5, carrierA.laneRank);
    const midB = evaluateGreatCirclePoint(frame, startUnit, endUnit, 0.5, carrierB.laneRank);

    for (const mode of ['perspective', 'orthographic'] as const) {
      const projectedA = projectPoint(midA, camera, VIEWPORT, mode);
      const projectedB = projectPoint(midB, camera, VIEWPORT, mode);

      const hitA = pickEntity({
        projectionMode: mode,
        camera,
        viewport: VIEWPORT,
        pointerX: projectedA.x,
        pointerY: projectedA.y,
        pointerKind: 'mouse',
        airports: [],
        routes: [carrierB, carrierA],
      });
      expect(hitA?.type).toBe('route');
      expect(hitA?.id).toBe('AA|AAA|BBB');

      const hitB = pickEntity({
        projectionMode: mode,
        camera,
        viewport: VIEWPORT,
        pointerX: projectedB.x,
        pointerY: projectedB.y,
        pointerKind: 'mouse',
        airports: [],
        routes: [carrierB, carrierA],
      });
      expect(hitB?.type).toBe('route');
      expect(hitB?.id).toBe('ZZ|AAA|BBB');
    }

    const dataset = loadDiskDataset();
    const targetAirport = dataset.worldSeed.airports.find((a) => a.active);
    expect(targetAirport).toBeDefined();
    if (targetAirport === undefined) {
      return;
    }
    const gatedWorld = resolveEffectiveWorld(
      {
        ...dataset.worldSeed,
        airports: dataset.worldSeed.airports.map((a) =>
          a.id === targetAirport.id ? { ...a, openedYear: 2100 } : a,
        ),
      },
      dataset.scenarioSeed,
      createEmptyWorldDelta(),
      0,
    );
    const demandResult = resolveDemandTurn(gatedWorld.demandInput);
    expect(demandResult.ok).toBe(true);
    if (!demandResult.ok) {
      return;
    }
    const vm = buildGlobeViewModel(gatedWorld, demandResult.snapshot, 0);
    expect(vm.airportsById[targetAirport.id]).toBeUndefined();

    const activeWorld = resolveDiskWorld(0);
    const activeAirport = activeWorld.demandInput.airports.find((a) => a.id === targetAirport.id);
    expect(activeAirport).toBeDefined();
    if (activeAirport === undefined) {
      return;
    }
    const gatedUnit = latLonToUnitVec3({ lat: activeAirport.lat, lon: activeAirport.lon });
    const gatedCamera = { lat: activeAirport.lat, lon: activeAirport.lon, zoom: 1.5 };
    const gatedScreen = projectPoint(
      {
        x: gatedUnit.x * AIRPORT_PIN_RADIUS,
        y: gatedUnit.y * AIRPORT_PIN_RADIUS,
        z: gatedUnit.z * AIRPORT_PIN_RADIUS,
      },
      gatedCamera,
      VIEWPORT,
      'perspective',
    );
    const picked = pickEntity({
      projectionMode: 'perspective',
      camera: gatedCamera,
      viewport: VIEWPORT,
      pointerX: gatedScreen.x,
      pointerY: gatedScreen.y,
      pointerKind: 'mouse',
      airports: vm.airports,
      routes: vm.routes,
    });
    expect(picked?.id).not.toBe(targetAirport.id);
  });

  it('omits corridors touching a date-gated airport from view-model route picking', () => {
    const activeWorld = resolveDiskWorld(0);
    const activeDemand = resolveDemandTurn(activeWorld.demandInput);
    expect(activeDemand.ok).toBe(true);
    if (!activeDemand.ok) {
      return;
    }
    const activeVm = buildGlobeViewModel(activeWorld, activeDemand.snapshot, 0);
    const targetRoute = activeVm.routes[0];
    expect(targetRoute).toBeDefined();
    if (targetRoute === undefined) {
      return;
    }

    const gatedEndpointId = targetRoute.minAirportId;
    const frame = computeArcFrame(targetRoute.startUnit, targetRoute.endUnit);
    expect(frame).not.toBeNull();
    if (frame === null) {
      return;
    }
    const midPoint = evaluateGreatCirclePoint(
      frame,
      targetRoute.startUnit,
      targetRoute.endUnit,
      0.5,
      targetRoute.laneRank,
    );
    const midLen = Math.hypot(midPoint.x, midPoint.y, midPoint.z);
    const midLat = (Math.asin(Math.max(-1, Math.min(1, midPoint.y / midLen))) * 180) / Math.PI;
    const rawTheta = Math.atan2(midPoint.z / midLen, -midPoint.x / midLen);
    const midLon = ((rawTheta < 0 ? rawTheta + Math.PI * 2 : rawTheta) * 180) / Math.PI - 180;
    const camera = { lat: midLat, lon: midLon, zoom: 2.0 };
    const midScreen = projectPoint(midPoint, camera, VIEWPORT, 'perspective');
    expect(midScreen.visible).toBe(true);

    const activeHit = pickEntity({
      projectionMode: 'perspective',
      camera,
      viewport: VIEWPORT,
      pointerX: midScreen.x,
      pointerY: midScreen.y,
      pointerKind: 'mouse',
      airports: [],
      routes: [targetRoute],
    });
    expect(activeHit?.type).toBe('route');
    expect(activeHit?.id).toBe(targetRoute.id);

    const dataset = loadDiskDataset();
    const gatedWorld = resolveEffectiveWorld(
      {
        ...dataset.worldSeed,
        airports: dataset.worldSeed.airports.map((a) =>
          a.id === gatedEndpointId ? { ...a, openedYear: 2100 } : a,
        ),
      },
      dataset.scenarioSeed,
      createEmptyWorldDelta(),
      0,
    );
    const gatedDemand = resolveDemandTurn(gatedWorld.demandInput);
    expect(gatedDemand.ok).toBe(true);
    if (!gatedDemand.ok) {
      return;
    }
    const gatedVm = buildGlobeViewModel(gatedWorld, gatedDemand.snapshot, 0);
    expect(
      gatedVm.routes.some(
        (r) => r.minAirportId === gatedEndpointId || r.maxAirportId === gatedEndpointId,
      ),
    ).toBe(false);

    const gatedHit = pickEntity({
      projectionMode: 'perspective',
      camera,
      viewport: VIEWPORT,
      pointerX: midScreen.x,
      pointerY: midScreen.y,
      pointerKind: 'mouse',
      airports: gatedVm.airports,
      routes: gatedVm.routes,
    });
    expect(gatedHit?.id).not.toBe(targetRoute.id);
    if (gatedHit !== null && gatedHit.type === 'route') {
      const hitCorridor = gatedVm.routesById[gatedHit.id];
      expect(hitCorridor?.minAirportId).not.toBe(gatedEndpointId);
      expect(hitCorridor?.maxAirportId).not.toBe(gatedEndpointId);
    }
  });
});
