import {
  GLOBE_RADIUS,
  ROUTE_BASE_RADIUS,
  ROUTE_LANE_OFFSET,
  ROUTE_MAX_ARCH_HEIGHT,
  type LatLon,
  type Vec3,
} from '@/renderer/types';

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;
export const EARTH_RADIUS_KM = 6_371;
export const COINCIDENT_SIN_EPSILON = 1e-5;
export const ROUTE_ARCH_SLOPE = 0.055;

const ANTIPODAL_POLE_THRESHOLD = 0.9;
const DEFAULT_ARC_SEGMENTS = 23;

const WORLD_UP: Vec3 = { x: 0, y: 1, z: 0 };
const FALLBACK_AXIS: Vec3 = { x: 1, y: 0, z: 0 };

export interface ArcFrame {
  readonly omega: number;
  readonly sinOmega: number;
  readonly isAntipodal: boolean;
  readonly normal: Vec3;
  readonly tangent: Vec3;
  readonly archHeight: number;
}

export interface ArcSampleOptions {
  readonly segments?: number;
  readonly laneRank?: number;
  readonly globeRadius?: number;
  readonly baseRadius?: number;
  readonly laneOffset?: number;
}

export function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

export function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function lengthVec3(v: Vec3): number {
  return Math.sqrt(dotVec3(v, v));
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = lengthVec3(v);
  if (len <= 0) {
    return { x: 0, y: 0, z: 0 };
  }
  return {
    x: v.x / len,
    y: v.y / len,
    z: v.z / len,
  };
}

export function latLonToVec3(point: LatLon, radius: number): Vec3 {
  const theta = (point.lon + 180) * DEG_TO_RAD;
  const phi = (90 - point.lat) * DEG_TO_RAD;
  const sinPhi = Math.sin(phi);
  return {
    x: -radius * sinPhi * Math.cos(theta),
    y: radius * Math.cos(phi),
    z: radius * sinPhi * Math.sin(theta),
  };
}

export function latLonToUnitVec3(point: LatLon): Vec3 {
  return latLonToVec3(point, 1);
}

export function unitVec3ToLatLon(unit: Vec3): LatLon {
  const clampedY = clamp(unit.y, -1, 1);
  const lat = Math.asin(clampedY) * RAD_TO_DEG;
  const thetaRaw = Math.atan2(unit.z, -unit.x);
  const theta = thetaRaw < 0 ? thetaRaw + Math.PI * 2 : thetaRaw;
  const lon = theta * RAD_TO_DEG - 180;
  return { lat, lon };
}

export function haversineKm(origin: LatLon, destination: LatLon): number {
  const lat1 = origin.lat * DEG_TO_RAD;
  const lat2 = destination.lat * DEG_TO_RAD;
  const deltaLat = (destination.lat - origin.lat) * DEG_TO_RAD;
  const deltaLon = (destination.lon - origin.lon) * DEG_TO_RAD;
  const sinHalfLat = Math.sin(deltaLat / 2);
  const sinHalfLon = Math.sin(deltaLon / 2);
  const h = clamp(
    sinHalfLat * sinHalfLat + Math.cos(lat1) * Math.cos(lat2) * sinHalfLon * sinHalfLon,
    0,
    1,
  );
  return 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)) * EARTH_RADIUS_KM;
}

export function computeAngularSeparation(aUnit: Vec3, bUnit: Vec3): number {
  return Math.acos(clamp(dotVec3(aUnit, bUnit), -1, 1));
}

export function computeArcArchHeight(omegaRad: number): number {
  return Math.min(ROUTE_MAX_ARCH_HEIGHT, ROUTE_ARCH_SLOPE * omegaRad);
}

export function computeArcFrame(aUnit: Vec3, bUnit: Vec3): ArcFrame | null {
  const dot = clamp(dotVec3(aUnit, bUnit), -1, 1);
  const omega = Math.acos(dot);
  const sinOmega = Math.sin(omega);

  if (sinOmega < COINCIDENT_SIN_EPSILON) {
    if (dot > 0) {
      return null;
    }
    const ref = Math.abs(aUnit.y) < ANTIPODAL_POLE_THRESHOLD ? WORLD_UP : FALLBACK_AXIS;
    const normal = normalizeVec3(crossVec3(aUnit, ref));
    const tangent = normalizeVec3(crossVec3(normal, aUnit));
    return {
      omega,
      sinOmega,
      isAntipodal: true,
      normal,
      tangent,
      archHeight: computeArcArchHeight(omega),
    };
  }

  return {
    omega,
    sinOmega,
    isAntipodal: false,
    normal: normalizeVec3(crossVec3(aUnit, bUnit)),
    tangent: { x: 0, y: 0, z: 0 },
    archHeight: computeArcArchHeight(omega),
  };
}

export function evaluateGreatCirclePoint(
  frame: ArcFrame,
  aUnit: Vec3,
  bUnit: Vec3,
  t: number,
  laneRank = 0,
  globeRadius = GLOBE_RADIUS,
  baseRadius = ROUTE_BASE_RADIUS,
  laneOffset = ROUTE_LANE_OFFSET,
): Vec3 {
  let baseX: number;
  let baseY: number;
  let baseZ: number;

  if (frame.isAntipodal) {
    const angle = Math.PI * t;
    const cosAngle = Math.cos(angle);
    const sinAngle = Math.sin(angle);
    baseX = cosAngle * aUnit.x + sinAngle * frame.tangent.x;
    baseY = cosAngle * aUnit.y + sinAngle * frame.tangent.y;
    baseZ = cosAngle * aUnit.z + sinAngle * frame.tangent.z;
  } else {
    const weightA = Math.sin((1 - t) * frame.omega) / frame.sinOmega;
    const weightB = Math.sin(t * frame.omega) / frame.sinOmega;
    baseX = weightA * aUnit.x + weightB * bUnit.x;
    baseY = weightA * aUnit.y + weightB * bUnit.y;
    baseZ = weightA * aUnit.z + weightB * bUnit.z;
  }

  const sinPiT = Math.sin(Math.PI * t);
  const laneShift = laneRank * laneOffset * sinPiT;
  const shiftedX = baseX + laneShift * frame.normal.x;
  const shiftedY = baseY + laneShift * frame.normal.y;
  const shiftedZ = baseZ + laneShift * frame.normal.z;
  const shiftedLen = Math.sqrt(shiftedX * shiftedX + shiftedY * shiftedY + shiftedZ * shiftedZ);
  const radius = globeRadius * (baseRadius + frame.archHeight * sinPiT);
  const scale = shiftedLen > 0 ? radius / shiftedLen : radius;

  return {
    x: shiftedX * scale,
    y: shiftedY * scale,
    z: shiftedZ * scale,
  };
}

export function sampleGreatCircleArc(
  aUnit: Vec3,
  bUnit: Vec3,
  options: ArcSampleOptions = {},
): readonly Vec3[] {
  const frame = computeArcFrame(aUnit, bUnit);
  if (frame === null) {
    return [];
  }

  const segments = Math.max(1, Math.floor(options.segments ?? DEFAULT_ARC_SEGMENTS));
  const laneRank = options.laneRank ?? 0;
  const globeRadius = options.globeRadius ?? GLOBE_RADIUS;
  const baseRadius = options.baseRadius ?? ROUTE_BASE_RADIUS;
  const laneOffset = options.laneOffset ?? ROUTE_LANE_OFFSET;

  const points: Vec3[] = [];
  for (let i = 0; i <= segments; i += 1) {
    points.push(
      evaluateGreatCirclePoint(
        frame,
        aUnit,
        bUnit,
        i / segments,
        laneRank,
        globeRadius,
        baseRadius,
        laneOffset,
      ),
    );
  }
  return points;
}
