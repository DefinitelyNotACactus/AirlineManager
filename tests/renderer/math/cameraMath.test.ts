import { describe, expect, it } from 'vitest';
import {
  CAMERA_DAMPING_RATE,
  clampCameraLat,
  clampCameraState,
  clampCameraZoom,
  computeCameraBasis,
  computePerspectiveDistance,
  isPerspectivePointVisible,
  projectPoint,
  shortestLonDelta,
  stepCameraDamping,
  stepCameraFlyTo,
  wrapLon,
} from '@/renderer/math/cameraMath';
import {
  crossVec3,
  DEG_TO_RAD,
  dotVec3,
  latLonToUnitVec3,
  latLonToVec3,
  lengthVec3,
} from '@/renderer/math/spherical';
import {
  CAMERA_FOV_DEG,
  CAMERA_LAT_LIMIT,
  CAMERA_PRESET_GLOBAL,
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  ROUTE_BASE_RADIUS,
  ROUTE_MAX_ARCH_HEIGHT,
} from '@/renderer/types';

const VIEWPORT = { width: 1280, height: 800 };

describe('camera math', () => {
  it('clamps pitch, wraps longitude, and clamps zoom', () => {
    expect(clampCameraLat(95)).toBe(CAMERA_LAT_LIMIT);
    expect(clampCameraLat(-95)).toBe(-CAMERA_LAT_LIMIT);
    expect(clampCameraLat(18)).toBe(18);

    expect(wrapLon(180)).toBe(-180);
    expect(wrapLon(-180)).toBe(-180);
    expect(wrapLon(181)).toBeCloseTo(-179, 8);
    expect(wrapLon(-181)).toBeCloseTo(179, 8);
    expect(wrapLon(540)).toBe(-180);

    expect(shortestLonDelta(170, -170)).toBeCloseTo(20, 8);
    expect(shortestLonDelta(-170, 170)).toBeCloseTo(-20, 8);
    expect(shortestLonDelta(0, 90)).toBeCloseTo(90, 8);

    expect(clampCameraZoom(0.2)).toBe(CAMERA_ZOOM_MIN);
    expect(clampCameraZoom(10)).toBe(CAMERA_ZOOM_MAX);
    expect(clampCameraZoom(2.4)).toBe(2.4);

    const clamped = clampCameraState({ lat: 90, lon: 185, zoom: 9 });
    expect(clamped).toEqual({ lat: 82, lon: -175, zoom: 4.0 });
  });

  it('computes surface-offset perspective distance keeping near plane clear of max route apex', () => {
    expect(computePerspectiveDistance(1.0)).toBeCloseTo(3.25, 8);
    expect(computePerspectiveDistance(CAMERA_ZOOM_MIN)).toBeCloseTo(4.125, 8);
    expect(computePerspectiveDistance(CAMERA_ZOOM_MAX)).toBeCloseTo(1.5625, 8);

    const maxApex = ROUTE_BASE_RADIUS + ROUTE_MAX_ARCH_HEIGHT;
    expect(computePerspectiveDistance(CAMERA_ZOOM_MAX) - maxApex).toBeGreaterThan(0.47);
  });

  it('builds an orthonormal right-handed camera basis', () => {
    const basis = computeCameraBasis({ lat: 0, lon: 0, zoom: 1.0 });
    expect(basis.unitDir.x).toBeCloseTo(1, 8);
    expect(basis.forward.x).toBeCloseTo(-1, 8);
    expect(basis.right.z).toBeCloseTo(-1, 8);
    expect(basis.up.y).toBeCloseTo(1, 8);
    expect(lengthVec3(basis.right)).toBeCloseTo(1, 8);
    expect(lengthVec3(basis.up)).toBeCloseTo(1, 8);
    expect(dotVec3(basis.right, basis.forward)).toBeCloseTo(0, 8);
    expect(dotVec3(basis.up, basis.forward)).toBeCloseTo(0, 8);
  });

  it('returns invisible screen point for degenerate viewports', () => {
    const point = latLonToUnitVec3({ lat: 0, lon: 0 });
    expect(
      projectPoint(point, CAMERA_PRESET_GLOBAL, { width: 0, height: 800 }, 'perspective'),
    ).toEqual({
      x: 0,
      y: 0,
      visible: false,
    });
    expect(
      projectPoint(point, CAMERA_PRESET_GLOBAL, { width: 1280, height: 0 }, 'orthographic'),
    ).toEqual({
      x: 0,
      y: 0,
      visible: false,
    });
  });

  it('projects perspective and orthographic points with accurate horizon occlusion', () => {
    const camera = { lat: 0, lon: 0, zoom: 1.0 };
    const front = latLonToUnitVec3({ lat: 0, lon: 0 });
    const east = latLonToUnitVec3({ lat: 0, lon: 30 });
    const back = latLonToUnitVec3({ lat: 0, lon: 180 });
    const behindHorizon = latLonToUnitVec3({ lat: 0, lon: 80 });
    const elevatedSilhouette = latLonToVec3({ lat: 0, lon: 92 }, 1.08);
    const nearEye = { x: 3.22, y: 0, z: 0 };

    const perspFront = projectPoint(front, camera, VIEWPORT, 'perspective');
    expect(perspFront.visible).toBe(true);
    expect(perspFront.x).toBeCloseTo(640, 4);
    expect(perspFront.y).toBeCloseTo(400, 4);

    const perspEast = projectPoint(east, camera, VIEWPORT, 'perspective');
    expect(perspEast.visible).toBe(true);
    expect(perspEast.x).toBeGreaterThan(640);

    const perspBack = projectPoint(back, camera, VIEWPORT, 'perspective');
    expect(perspBack.visible).toBe(false);

    const perspBehindHorizon = projectPoint(behindHorizon, camera, VIEWPORT, 'perspective');
    expect(perspBehindHorizon.visible).toBe(false);

    const perspSilhouette = projectPoint(elevatedSilhouette, camera, VIEWPORT, 'perspective');
    expect(perspSilhouette.visible).toBe(true);

    const perspNearEye = projectPoint(nearEye, camera, VIEWPORT, 'perspective');
    expect(perspNearEye.visible).toBe(false);

    const orthoFront = projectPoint(front, camera, VIEWPORT, 'orthographic');
    expect(orthoFront.visible).toBe(true);
    expect(orthoFront.x).toBeCloseTo(640, 4);
    expect(orthoFront.y).toBeCloseTo(400, 4);

    const orthoBack = projectPoint(back, camera, VIEWPORT, 'orthographic');
    expect(orthoBack.visible).toBe(false);

    const orthoSilhouette = projectPoint(elevatedSilhouette, camera, VIEWPORT, 'orthographic');
    expect(orthoSilhouette.visible).toBe(true);

    expect(isPerspectivePointVisible({ x: 3.25, y: 0, z: 0 }, { x: 3.25, y: 0, z: 0 })).toBe(true);
  });

  it('applies frame-rate-independent exponential damping in deg/s and stops below threshold', () => {
    const start = { lat: 0, lon: 179, zoom: 1.5 };
    const initialVelocity = { latPerSec: 10, lonPerSec: 20 };

    const oneBigStep = stepCameraDamping(start, initialVelocity, 0.1);
    expect(oneBigStep.active).toBe(true);
    expect(oneBigStep.velocity.lonPerSec).toBeCloseTo(20 * Math.exp(-CAMERA_DAMPING_RATE * 0.1), 8);
    expect(oneBigStep.camera.lon).toBeCloseTo(-179, 8);

    const zeroDt = stepCameraDamping(start, initialVelocity, 0);
    expect(zeroDt.active).toBe(true);
    expect(zeroDt.velocity).toEqual(initialVelocity);

    const settled = stepCameraDamping(start, { latPerSec: 0.02, lonPerSec: 0.01 }, 0.2);
    expect(settled.active).toBe(false);
    expect(settled.velocity).toEqual({ latPerSec: 0, lonPerSec: 0 });
  });

  it('flies along shortest antimeridian path, snaps cleanly, and respects reducedMotion', () => {
    const current = { lat: 10, lon: 175, zoom: 1.0 };
    const target = { lat: 20, lon: -175, zoom: 2.0 };

    const snapped = stepCameraFlyTo(current, target, 0.016, true);
    expect(snapped.active).toBe(false);
    expect(snapped.camera).toEqual(target);

    const alreadyClose = stepCameraFlyTo(
      { lat: 19.99, lon: -175.01, zoom: 1.999 },
      target,
      0.016,
      false,
    );
    expect(alreadyClose.active).toBe(false);
    expect(alreadyClose.camera).toEqual(target);

    const zeroDt = stepCameraFlyTo(current, target, 0, false);
    expect(zeroDt.active).toBe(true);
    expect(zeroDt.camera).toEqual(current);

    const mid = stepCameraFlyTo(current, target, 0.1, false);
    expect(mid.active).toBe(true);
    expect(mid.camera.lat).toBeGreaterThan(10);
    expect(mid.camera.lat).toBeLessThan(20);
    expect(mid.camera.zoom).toBeGreaterThan(1.0);
    expect(shortestLonDelta(current.lon, mid.camera.lon)).toBeGreaterThan(0);

    const finish = stepCameraFlyTo(current, target, 2.0, false);
    expect(finish.active).toBe(false);
    expect(finish.camera).toEqual(target);
  });

  it('maintains right-handed orthonormal camera basis across pitch limits and hemispheres', () => {
    const poses = [
      { lat: 82, lon: 0, zoom: 1.0 },
      { lat: -82, lon: -179, zoom: 2.5 },
      { lat: 45, lon: 135, zoom: 1.2 },
      { lat: -33, lon: -46, zoom: 4.0 },
    ];

    for (const pose of poses) {
      const basis = computeCameraBasis(pose);
      expect(lengthVec3(basis.forward)).toBeCloseTo(1, 8);
      expect(lengthVec3(basis.right)).toBeCloseTo(1, 8);
      expect(lengthVec3(basis.up)).toBeCloseTo(1, 8);
      expect(dotVec3(basis.forward, basis.right)).toBeCloseTo(0, 8);
      expect(dotVec3(basis.forward, basis.up)).toBeCloseTo(0, 8);
      expect(dotVec3(basis.right, basis.up)).toBeCloseTo(0, 8);

      const handedness = crossVec3(basis.right, basis.up);
      expect(handedness.x).toBeCloseTo(basis.unitDir.x, 8);
      expect(handedness.y).toBeCloseTo(basis.unitDir.y, 8);
      expect(handedness.z).toBeCloseTo(basis.unitDir.z, 8);
    }
  });

  it('matches exact perspective and orthographic projection equations and orthographic terminator occlusion', () => {
    const camera = { lat: 0, lon: 0, zoom: 1.0 };
    const northEast = latLonToUnitVec3({ lat: 30, lon: 30 });
    const basis = computeCameraBasis(camera);
    const vx = dotVec3(northEast, basis.right);
    const vy = dotVec3(northEast, basis.up);
    const vz = dotVec3(northEast, basis.unitDir);

    const persp = projectPoint(northEast, camera, VIEWPORT, 'perspective');
    const zCam = basis.distance - vz;
    const halfFovTan = Math.tan((CAMERA_FOV_DEG / 2) * DEG_TO_RAD);
    const aspect = VIEWPORT.width / VIEWPORT.height;
    const expectedPerspX = (vx / (zCam * halfFovTan * aspect) + 1) * (VIEWPORT.width / 2);
    const expectedPerspY = (1 - vy / (zCam * halfFovTan)) * (VIEWPORT.height / 2);
    expect(persp.visible).toBe(true);
    expect(persp.x).toBeCloseTo(expectedPerspX, 6);
    expect(persp.y).toBeCloseTo(expectedPerspY, 6);

    const ortho = projectPoint(northEast, camera, VIEWPORT, 'orthographic');
    const rho = Math.min(VIEWPORT.width, VIEWPORT.height) * 0.36 * camera.zoom;
    expect(ortho.visible).toBe(true);
    expect(ortho.x).toBeCloseTo(VIEWPORT.width / 2 + vx * rho, 6);
    expect(ortho.y).toBeCloseTo(VIEWPORT.height / 2 - vy * rho, 6);

    const behindTerminatorSurface = latLonToUnitVec3({ lat: 0, lon: 95 });
    const behindTerminatorElevated = latLonToVec3({ lat: 0, lon: 95 }, 1.08);
    expect(projectPoint(behindTerminatorSurface, camera, VIEWPORT, 'orthographic').visible).toBe(
      false,
    );
    expect(projectPoint(behindTerminatorElevated, camera, VIEWPORT, 'orthographic').visible).toBe(
      true,
    );
  });

  it('decays velocity frame-rate-independently and wraps reverse antimeridian fly-to', () => {
    const single = stepCameraDamping(
      { lat: 0, lon: 0, zoom: 1.0 },
      { latPerSec: 12, lonPerSec: -24 },
      0.1,
    );
    let cam = { lat: 0, lon: 0, zoom: 1.0 };
    let vel = { latPerSec: 12, lonPerSec: -24 };
    for (let i = 0; i < 10; i += 1) {
      const step = stepCameraDamping(cam, vel, 0.01);
      cam = step.camera;
      vel = step.velocity;
    }
    expect(vel.latPerSec).toBeCloseTo(single.velocity.latPerSec, 8);
    expect(vel.lonPerSec).toBeCloseTo(single.velocity.lonPerSec, 8);

    const reverseMid = stepCameraFlyTo(
      { lat: 0, lon: -175, zoom: 1.0 },
      { lat: 95, lon: 175, zoom: 10 },
      0.1,
      false,
    );
    expect(reverseMid.active).toBe(true);
    expect(shortestLonDelta(-175, reverseMid.camera.lon)).toBeLessThan(0);

    const reverseFinish = stepCameraFlyTo(
      { lat: 0, lon: -175, zoom: 1.0 },
      { lat: 95, lon: 175, zoom: 10 },
      2.0,
      false,
    );
    expect(reverseFinish.active).toBe(false);
    expect(reverseFinish.camera).toEqual({
      lat: CAMERA_LAT_LIMIT,
      lon: 175,
      zoom: CAMERA_ZOOM_MAX,
    });
  });
});
