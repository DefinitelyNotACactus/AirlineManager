import {
  clamp,
  crossVec3,
  DEG_TO_RAD,
  dotVec3,
  latLonToUnitVec3,
  lengthVec3,
  normalizeVec3,
} from '@/renderer/math/spherical';
import {
  CAMERA_FOV_DEG,
  CAMERA_LAT_LIMIT,
  CAMERA_NEAR,
  CAMERA_SURFACE_OFFSET_FACTOR,
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  GLOBE_RADIUS,
  type CameraState,
  type ProjectionMode,
  type ScreenPoint,
  type Vec3,
  type ViewportSize,
} from '@/renderer/types';

export const CAMERA_DAMPING_RATE = 8;
export const CAMERA_MIN_VELOCITY_DEG_PER_SEC = 0.015;
export const FLY_TO_LAT_EPSILON = 0.05;
export const FLY_TO_LON_EPSILON = 0.05;
export const FLY_TO_ZOOM_EPSILON = 0.005;
export const HORIZON_EPSILON = 1e-4;
export const ORTHO_RADIUS_FACTOR = 0.36;

const WORLD_UP: Vec3 = { x: 0, y: 1, z: 0 };
const PERSPECTIVE_HALF_FOV_TAN = Math.tan((CAMERA_FOV_DEG / 2) * DEG_TO_RAD);

export interface CameraBasis {
  readonly unitDir: Vec3;
  readonly eye: Vec3;
  readonly distance: number;
  readonly forward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  readonly zoom: number;
}

export interface CameraVelocity {
  readonly latPerSec: number;
  readonly lonPerSec: number;
}

export interface DampingStepResult {
  readonly camera: CameraState;
  readonly velocity: CameraVelocity;
  readonly active: boolean;
}

export interface FlyToStepResult {
  readonly camera: CameraState;
  readonly active: boolean;
}

export function clampCameraLat(lat: number): number {
  return clamp(lat, -CAMERA_LAT_LIMIT, CAMERA_LAT_LIMIT);
}

export function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function shortestLonDelta(currentLon: number, targetLon: number): number {
  return ((((targetLon - currentLon + 540) % 360) + 360) % 360) - 180;
}

export function clampCameraZoom(zoom: number): number {
  return clamp(zoom, CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX);
}

export function clampCameraState(camera: CameraState): CameraState {
  return {
    lat: clampCameraLat(camera.lat),
    lon: wrapLon(camera.lon),
    zoom: clampCameraZoom(camera.zoom),
  };
}

export function computePerspectiveDistance(zoom: number, globeRadius = GLOBE_RADIUS): number {
  return globeRadius + CAMERA_SURFACE_OFFSET_FACTOR / clampCameraZoom(zoom);
}

export function computeCameraBasis(camera: CameraState, globeRadius = GLOBE_RADIUS): CameraBasis {
  const clamped = clampCameraState(camera);
  const unitDir = latLonToUnitVec3(clamped);
  const distance = computePerspectiveDistance(clamped.zoom, globeRadius);
  const eye: Vec3 = {
    x: unitDir.x * distance,
    y: unitDir.y * distance,
    z: unitDir.z * distance,
  };
  const forward: Vec3 = {
    x: -unitDir.x,
    y: -unitDir.y,
    z: -unitDir.z,
  };
  const right = normalizeVec3(crossVec3(forward, WORLD_UP));
  const up = crossVec3(right, forward);
  return {
    unitDir,
    eye,
    distance,
    forward,
    right,
    up,
    zoom: clamped.zoom,
  };
}

export function isPerspectivePointVisible(
  point: Vec3,
  eye: Vec3,
  globeRadius = GLOBE_RADIUS,
): boolean {
  const wx = point.x - eye.x;
  const wy = point.y - eye.y;
  const wz = point.z - eye.z;
  const wDotW = wx * wx + wy * wy + wz * wz;
  if (wDotW <= 0) {
    return true;
  }
  const tClosest = clamp(-(eye.x * wx + eye.y * wy + eye.z * wz) / wDotW, 0, 1);
  const closestLen = lengthVec3({
    x: eye.x + tClosest * wx,
    y: eye.y + tClosest * wy,
    z: eye.z + tClosest * wz,
  });
  return closestLen >= globeRadius - HORIZON_EPSILON;
}

export function projectPointWithBasis(
  point: Vec3,
  basis: CameraBasis,
  viewport: ViewportSize,
  mode: ProjectionMode,
  globeRadius = GLOBE_RADIUS,
): ScreenPoint {
  if (viewport.width <= 0 || viewport.height <= 0) {
    return { x: 0, y: 0, visible: false };
  }

  const vx = dotVec3(point, basis.right);
  const vy = dotVec3(point, basis.up);
  const vz = dotVec3(point, basis.unitDir);

  if (mode === 'orthographic') {
    const screenRadius =
      Math.min(viewport.width, viewport.height) * ORTHO_RADIUS_FACTOR * basis.zoom;
    const x = viewport.width / 2 + vx * screenRadius;
    const y = viewport.height / 2 - vy * screenRadius;
    const visible = vz >= 0 || Math.hypot(vx, vy) >= globeRadius - HORIZON_EPSILON;
    return { x, y, visible };
  }

  const zCam = basis.distance - vz;
  if (zCam <= CAMERA_NEAR) {
    return { x: 0, y: 0, visible: false };
  }

  const aspect = viewport.width / viewport.height;
  const xNdc = vx / (zCam * PERSPECTIVE_HALF_FOV_TAN * aspect);
  const yNdc = vy / (zCam * PERSPECTIVE_HALF_FOV_TAN);
  const x = (xNdc + 1) * (viewport.width / 2);
  const y = (1 - yNdc) * (viewport.height / 2);
  const visible = isPerspectivePointVisible(point, basis.eye, globeRadius);
  return { x, y, visible };
}

export function projectPoint(
  point: Vec3,
  camera: CameraState,
  viewport: ViewportSize,
  mode: ProjectionMode,
  globeRadius = GLOBE_RADIUS,
): ScreenPoint {
  return projectPointWithBasis(
    point,
    computeCameraBasis(camera, globeRadius),
    viewport,
    mode,
    globeRadius,
  );
}

export function stepCameraDamping(
  camera: CameraState,
  velocity: CameraVelocity,
  dtSeconds: number,
): DampingStepResult {
  const safeDt = Math.max(0, dtSeconds);
  const nextCamera = clampCameraState({
    lat: camera.lat + velocity.latPerSec * safeDt,
    lon: camera.lon + velocity.lonPerSec * safeDt,
    zoom: camera.zoom,
  });
  const decay = Math.exp(-CAMERA_DAMPING_RATE * safeDt);
  const nextLatVel = velocity.latPerSec * decay;
  const nextLonVel = velocity.lonPerSec * decay;
  const active =
    Math.abs(nextLatVel) >= CAMERA_MIN_VELOCITY_DEG_PER_SEC ||
    Math.abs(nextLonVel) >= CAMERA_MIN_VELOCITY_DEG_PER_SEC;

  return {
    camera: nextCamera,
    velocity: active
      ? { latPerSec: nextLatVel, lonPerSec: nextLonVel }
      : { latPerSec: 0, lonPerSec: 0 },
    active,
  };
}

export function stepCameraFlyTo(
  current: CameraState,
  target: CameraState,
  dtSeconds: number,
  reducedMotion = false,
): FlyToStepResult {
  const clampedTarget = clampCameraState(target);
  if (reducedMotion) {
    return { camera: clampedTarget, active: false };
  }

  const clampedCurrent = clampCameraState(current);
  const dLat = clampedTarget.lat - clampedCurrent.lat;
  const dLon = shortestLonDelta(clampedCurrent.lon, clampedTarget.lon);
  const dZoom = clampedTarget.zoom - clampedCurrent.zoom;

  if (
    Math.abs(dLat) < FLY_TO_LAT_EPSILON &&
    Math.abs(dLon) < FLY_TO_LON_EPSILON &&
    Math.abs(dZoom) < FLY_TO_ZOOM_EPSILON
  ) {
    return { camera: clampedTarget, active: false };
  }

  const alpha = dtSeconds <= 0 ? 0 : 1 - Math.exp(-CAMERA_DAMPING_RATE * dtSeconds);
  const next = clampCameraState({
    lat: clampedCurrent.lat + dLat * alpha,
    lon: clampedCurrent.lon + dLon * alpha,
    zoom: clampedCurrent.zoom + dZoom * alpha,
  });

  const remLat = Math.abs(clampedTarget.lat - next.lat);
  const remLon = Math.abs(shortestLonDelta(next.lon, clampedTarget.lon));
  const remZoom = Math.abs(clampedTarget.zoom - next.zoom);

  if (remLat < FLY_TO_LAT_EPSILON && remLon < FLY_TO_LON_EPSILON && remZoom < FLY_TO_ZOOM_EPSILON) {
    return { camera: clampedTarget, active: false };
  }

  return { camera: next, active: true };
}
