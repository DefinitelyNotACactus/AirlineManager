import { compareUtf16 } from '@/engine';
import {
  computeCameraBasis,
  HORIZON_EPSILON,
  ORTHO_RADIUS_FACTOR,
  projectPointWithBasis,
} from '@/renderer/math/cameraMath';
import { COINCIDENT_SIN_EPSILON, DEG_TO_RAD, ROUTE_ARCH_SLOPE } from '@/renderer/math/spherical';
import {
  AIRPORT_PIN_RADIUS,
  CAMERA_FOV_DEG,
  CAMERA_NEAR,
  GLOBE_RADIUS,
  ROUTE_BASE_RADIUS,
  ROUTE_LANE_OFFSET,
  ROUTE_MAX_ARCH_HEIGHT,
  type CameraState,
  type PickResult,
  type PointerKind,
  type ProjectionMode,
  type Vec3,
  type ViewportSize,
} from '@/renderer/types';

export const AIRPORT_HIT_RADIUS_MOUSE_PX = 12;
export const AIRPORT_HIT_RADIUS_TOUCH_PX = 18;
export const ROUTE_HIT_RADIUS_MOUSE_PX = 9;
export const ROUTE_HIT_RADIUS_TOUCH_PX = 15;
export const ROUTE_PICK_SEGMENTS = 23;

const STATION_COUNT = ROUTE_PICK_SEGMENTS + 1;
const ANTIPODAL_POLE_THRESHOLD = 0.9;
const PERSPECTIVE_HALF_FOV_TAN = Math.tan((CAMERA_FOV_DEG / 2) * DEG_TO_RAD);
const HORIZON_RADIUS = GLOBE_RADIUS - HORIZON_EPSILON;
const HORIZON_RADIUS_SQ = HORIZON_RADIUS * HORIZON_RADIUS;
const MAX_ROUTE_RADIUS = ROUTE_BASE_RADIUS + ROUTE_MAX_ARCH_HEIGHT;
const ROUTE_CAP_COS = GLOBE_RADIUS / MAX_ROUTE_RADIUS;
const ROUTE_CAP_SIN = Math.sqrt(1 - ROUTE_CAP_COS * ROUTE_CAP_COS);

interface StationTrig {
  readonly cos: number;
  readonly sin: number;
}

const STATIONS: readonly StationTrig[] = Array.from({ length: STATION_COUNT }, (_, i) => {
  const angle = (Math.PI * i) / ROUTE_PICK_SEGMENTS;
  return { cos: Math.cos(angle), sin: Math.sin(angle) };
});

export interface PickableAirport {
  readonly id: string;
  readonly unitPos: Vec3;
  readonly radius?: number;
}

export interface PickableRoute {
  readonly id: string;
  readonly startUnit: Vec3;
  readonly endUnit: Vec3;
  readonly laneRank: number;
}

export interface PickEntityInput {
  readonly projectionMode: ProjectionMode;
  readonly camera: CameraState;
  readonly viewport: ViewportSize;
  readonly pointerX: number;
  readonly pointerY: number;
  readonly pointerKind: PointerKind;
  readonly airports: readonly PickableAirport[];
  readonly routes: readonly PickableRoute[];
}

export function pointToSegmentDistancePx(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0) {
    return Math.hypot(px - ax, py - ay);
  }
  const rawT = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  const t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT;
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

function isBetterCandidate(
  dist: number,
  id: string,
  bestDist: number,
  bestId: string | null,
): boolean {
  if (bestId === null || dist < bestDist) {
    return true;
  }
  if (dist === bestDist && compareUtf16(id, bestId) < 0) {
    return true;
  }
  return false;
}

function measureGeneralPerspectiveRouteDistSq(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  dot: number,
  omega: number,
  sinOmega: number,
  laneRank: number,
  rightX: number,
  rightY: number,
  rightZ: number,
  upX: number,
  upY: number,
  upZ: number,
  dirX: number,
  dirY: number,
  dirZ: number,
  eyeX: number,
  eyeY: number,
  eyeZ: number,
  camDistance: number,
  halfW: number,
  halfH: number,
  perspScale: number,
  pointerX: number,
  pointerY: number,
): number {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const hasLane = laneRank !== 0;
  if (hasLane) {
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    const invCLen = 1 / Math.sqrt(cx * cx + cy * cy + cz * cz);
    nx = cx * invCLen;
    ny = cy * invCLen;
    nz = cz * invCLen;
  }

  const archHeight = Math.min(ROUTE_MAX_ARCH_HEIGHT, ROUTE_ARCH_SLOPE * omega);
  const laneFactor = laneRank * ROUTE_LANE_OFFSET;
  const invSinOmega = 1 / sinOmega;
  const stepAngle = omega / ROUTE_PICK_SEGMENTS;
  const cosStep = Math.cos(stepAngle);
  const sinStep = Math.sin(stepAngle);

  let sinT = 0;
  let cosT = 1;
  let minDistSq = Number.POSITIVE_INFINITY;
  let prevX = 0;
  let prevY = 0;
  let prevVisible = false;
  let hasPrev = false;

  for (const station of STATIONS) {
    const weightA = (sinOmega * cosT - dot * sinT) * invSinOmega;
    const weightB = sinT * invSinOmega;
    const nextSin = sinT * cosStep + cosT * sinStep;
    cosT = cosT * cosStep - sinT * sinStep;
    sinT = nextSin;

    const sinPiT = station.sin;
    const radius = ROUTE_BASE_RADIUS + archHeight * sinPiT;
    let px: number;
    let py: number;
    let pz: number;
    if (hasLane) {
      const laneShift = laneFactor * sinPiT;
      const shiftedX = weightA * ax + weightB * bx + laneShift * nx;
      const shiftedY = weightA * ay + weightB * by + laneShift * ny;
      const shiftedZ = weightA * az + weightB * bz + laneShift * nz;
      const scale =
        radius / Math.sqrt(shiftedX * shiftedX + shiftedY * shiftedY + shiftedZ * shiftedZ);
      px = shiftedX * scale;
      py = shiftedY * scale;
      pz = shiftedZ * scale;
    } else {
      px = (weightA * ax + weightB * bx) * radius;
      py = (weightA * ay + weightB * by) * radius;
      pz = (weightA * az + weightB * bz) * radius;
    }

    const vx = px * rightX + py * rightY + pz * rightZ;
    const vy = px * upX + py * upY + pz * upZ;
    const vz = px * dirX + py * dirY + pz * dirZ;
    const zCam = camDistance - vz;
    let sx = 0;
    let sy = 0;
    let visible = false;

    if (zCam > CAMERA_NEAR) {
      const invZ = perspScale / zCam;
      sx = halfW + vx * invZ;
      sy = halfH - vy * invZ;
      if (vz * camDistance >= px * px + py * py + pz * pz) {
        visible = true;
      } else {
        const wx = px - eyeX;
        const wy = py - eyeY;
        const wz = pz - eyeZ;
        const tClosest = Math.min(
          1,
          Math.max(0, -(eyeX * wx + eyeY * wy + eyeZ * wz) / (wx * wx + wy * wy + wz * wz)),
        );
        const clx = eyeX + tClosest * wx;
        const cly = eyeY + tClosest * wy;
        const clz = eyeZ + tClosest * wz;
        visible = clx * clx + cly * cly + clz * clz >= HORIZON_RADIUS_SQ;
      }
    }

    if (hasPrev && prevVisible && visible) {
      const dx = sx - prevX;
      const dy = sy - prevY;
      const lenSq = dx * dx + dy * dy;
      const tSeg =
        lenSq > 0
          ? Math.min(1, Math.max(0, ((pointerX - prevX) * dx + (pointerY - prevY) * dy) / lenSq))
          : 0;
      const ox = pointerX - (prevX + tSeg * dx);
      const oy = pointerY - (prevY + tSeg * dy);
      const segDistSq = ox * ox + oy * oy;
      if (segDistSq < minDistSq) {
        minDistSq = segDistSq;
      }
    }

    prevX = sx;
    prevY = sy;
    prevVisible = visible;
    hasPrev = true;
  }

  return minDistSq;
}

export function pickEntity(input: PickEntityInput): PickResult | null {
  const width = input.viewport.width;
  const height = input.viewport.height;
  if (width <= 0 || height <= 0) {
    return null;
  }

  const basis = computeCameraBasis(input.camera);
  const airportHitRadius =
    input.pointerKind === 'touch' ? AIRPORT_HIT_RADIUS_TOUCH_PX : AIRPORT_HIT_RADIUS_MOUSE_PX;

  let bestAirportId: string | null = null;
  let bestAirportDistSq = Number.POSITIVE_INFINITY;
  const airportHitRadiusSq = airportHitRadius * airportHitRadius;
  const isOrtho = input.projectionMode === 'orthographic';
  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const perspScale = halfH / PERSPECTIVE_HALF_FOV_TAN;
  const orthoScale = Math.min(width, height) * ORTHO_RADIUS_FACTOR * basis.zoom;
  const pointerX = input.pointerX;
  const pointerY = input.pointerY;

  const rightX = basis.right.x;
  const rightY = basis.right.y;
  const rightZ = basis.right.z;
  const upX = basis.up.x;
  const upY = basis.up.y;
  const upZ = basis.up.z;
  const dirX = basis.unitDir.x;
  const dirY = basis.unitDir.y;
  const dirZ = basis.unitDir.z;
  const eyeX = basis.eye.x;
  const eyeY = basis.eye.y;
  const eyeZ = basis.eye.z;
  const camDistance = basis.distance;

  for (const airport of input.airports) {
    const radius = airport.radius ?? AIRPORT_PIN_RADIUS;
    const projected = projectPointWithBasis(
      {
        x: airport.unitPos.x * radius,
        y: airport.unitPos.y * radius,
        z: airport.unitPos.z * radius,
      },
      basis,
      input.viewport,
      input.projectionMode,
    );
    if (!projected.visible) {
      continue;
    }
    const dx = pointerX - projected.x;
    const dy = pointerY - projected.y;
    const distSq = dx * dx + dy * dy;
    if (
      distSq <= airportHitRadiusSq &&
      isBetterCandidate(distSq, airport.id, bestAirportDistSq, bestAirportId)
    ) {
      bestAirportId = airport.id;
      bestAirportDistSq = distSq;
    }
  }

  if (bestAirportId !== null) {
    return {
      type: 'airport',
      id: bestAirportId,
      screenDistPx: Math.sqrt(bestAirportDistSq),
    };
  }

  const routeHitRadius =
    input.pointerKind === 'touch' ? ROUTE_HIT_RADIUS_TOUCH_PX : ROUTE_HIT_RADIUS_MOUSE_PX;
  const routeHitRadiusSq = routeHitRadius * routeHitRadius;
  const rawRayX = (pointerX - halfW) / perspScale;
  const rawRayY = (halfH - pointerY) / perspScale;
  const invRayLen = 1 / Math.sqrt(rawRayX * rawRayX + rawRayY * rawRayY + 1);
  const rayDirX = rawRayX * invRayLen;
  const rayDirY = rawRayY * invRayLen;
  const rayDirZ = -invRayLen;
  const hitSlope = routeHitRadius / perspScale;
  const horizonCos = GLOBE_RADIUS / camDistance;
  const horizonSin = Math.sqrt(Math.max(0, 1 - horizonCos * horizonCos));
  const baseMinVzUnit = horizonCos * ROUTE_CAP_COS - horizonSin * ROUTE_CAP_SIN;

  let bestRouteId: string | null = null;
  let bestRouteDistSq = Number.POSITIVE_INFINITY;

  for (const route of input.routes) {
    const ax = route.startUnit.x;
    const ay = route.startUnit.y;
    const az = route.startUnit.z;
    const bx = route.endUnit.x;
    const by = route.endUnit.y;
    const bz = route.endUnit.z;

    const rawDot = ax * bx + ay * by + az * bz;
    const dot = rawDot < -1 ? -1 : rawDot > 1 ? 1 : rawDot;
    const omega = Math.acos(dot);
    const sinOmega = Math.sin(omega);
    const isAntipodal = sinOmega < COINCIDENT_SIN_EPSILON;
    if (isAntipodal && dot > 0) {
      continue;
    }

    let minDistSq = Number.POSITIVE_INFINITY;

    if (!isOrtho && !isAntipodal) {
      const vzA = ax * dirX + ay * dirY + az * dirZ;
      const vzB = bx * dirX + by * dirY + bz * dirZ;
      const absLane = Math.abs(route.laneRank) * ROUTE_LANE_OFFSET;
      const minVzCutoff = baseMinVzUnit - absLane - 0.01;
      if (minVzCutoff < 0 && vzA < minVzCutoff && vzB < minVzCutoff) {
        continue;
      }
      const sumX = ax + bx;
      const sumY = ay + by;
      const sumZ = az + bz;
      const sumLen = Math.sqrt(sumX * sumX + sumY * sumY + sumZ * sumZ);
      const invSumLen = 1 / sumLen;
      const mx = sumX * invSumLen;
      const my = sumY * invSumLen;
      const mz = sumZ * invSumLen;
      const archHeight = Math.min(ROUTE_MAX_ARCH_HEIGHT, ROUTE_ARCH_SLOPE * omega);
      const midR = ROUTE_BASE_RADIUS + archHeight * 0.5;
      const halfChord = Math.sqrt(Math.max(0, 2 - sumLen));
      const boundR = (ROUTE_BASE_RADIUS + archHeight) * (halfChord + absLane) + archHeight * 0.5;
      const cx = mx * midR;
      const cy = my * midR;
      const cz = mz * midR;
      const cvx = cx * rightX + cy * rightY + cz * rightZ;
      const cvy = cx * upX + cy * upY + cz * upZ;
      const cvz = cx * dirX + cy * dirY + cz * dirZ;
      const zCenter = camDistance - cvz;
      if (zCenter > boundR + CAMERA_NEAR) {
        const camDistSq = cvx * cvx + cvy * cvy + zCenter * zCenter;
        const projAlongRay = cvx * rayDirX + cvy * rayDirY - zCenter * rayDirZ;
        const perpDistSq = camDistSq - projAlongRay * projAlongRay;
        const maxAllow = boundR + hitSlope * (zCenter + boundR);
        if (perpDistSq > maxAllow * maxAllow) {
          continue;
        }
      }
      minDistSq = measureGeneralPerspectiveRouteDistSq(
        ax,
        ay,
        az,
        bx,
        by,
        bz,
        dot,
        omega,
        sinOmega,
        route.laneRank,
        rightX,
        rightY,
        rightZ,
        upX,
        upY,
        upZ,
        dirX,
        dirY,
        dirZ,
        eyeX,
        eyeY,
        eyeZ,
        camDistance,
        halfW,
        halfH,
        perspScale,
        pointerX,
        pointerY,
      );
    } else {
      let nx: number;
      let ny: number;
      let nz: number;
      let tx = 0;
      let ty = 0;
      let tz = 0;

      if (isAntipodal) {
        const cx = Math.abs(ay) < ANTIPODAL_POLE_THRESHOLD ? -az : 0;
        const cy = Math.abs(ay) < ANTIPODAL_POLE_THRESHOLD ? 0 : az;
        const cz = Math.abs(ay) < ANTIPODAL_POLE_THRESHOLD ? ax : -ay;
        const invCLen = 1 / Math.sqrt(cx * cx + cy * cy + cz * cz);
        nx = cx * invCLen;
        ny = cy * invCLen;
        nz = cz * invCLen;
        const utx = ny * az - nz * ay;
        const uty = nz * ax - nx * az;
        const utz = nx * ay - ny * ax;
        const invTLen = 1 / Math.sqrt(utx * utx + uty * uty + utz * utz);
        tx = utx * invTLen;
        ty = uty * invTLen;
        tz = utz * invTLen;
      } else {
        const cx = ay * bz - az * by;
        const cy = az * bx - ax * bz;
        const cz = ax * by - ay * bx;
        const invCLen = 1 / Math.sqrt(cx * cx + cy * cy + cz * cz);
        nx = cx * invCLen;
        ny = cy * invCLen;
        nz = cz * invCLen;
      }

      const archHeight = Math.min(ROUTE_MAX_ARCH_HEIGHT, ROUTE_ARCH_SLOPE * omega);
      const laneFactor = route.laneRank * ROUTE_LANE_OFFSET;
      const invSinOmega = isAntipodal ? 0 : 1 / sinOmega;
      const stepAngle = omega / ROUTE_PICK_SEGMENTS;
      const cosStep = Math.cos(stepAngle);
      const sinStep = Math.sin(stepAngle);
      let sinT = 0;
      let cosT = 1;
      let prevX = 0;
      let prevY = 0;
      let prevVisible = false;
      let hasPrev = false;

      for (const station of STATIONS) {
        let baseX: number;
        let baseY: number;
        let baseZ: number;
        if (isAntipodal) {
          const cosAngle = station.cos;
          const sinAngle = station.sin;
          baseX = cosAngle * ax + sinAngle * tx;
          baseY = cosAngle * ay + sinAngle * ty;
          baseZ = cosAngle * az + sinAngle * tz;
        } else {
          const weightA = (sinOmega * cosT - dot * sinT) * invSinOmega;
          const weightB = sinT * invSinOmega;
          baseX = weightA * ax + weightB * bx;
          baseY = weightA * ay + weightB * by;
          baseZ = weightA * az + weightB * bz;
          const nextSin = sinT * cosStep + cosT * sinStep;
          cosT = cosT * cosStep - sinT * sinStep;
          sinT = nextSin;
        }

        const sinPiT = station.sin;
        const laneShift = laneFactor * sinPiT;
        const shiftedX = baseX + laneShift * nx;
        const shiftedY = baseY + laneShift * ny;
        const shiftedZ = baseZ + laneShift * nz;
        const radius = ROUTE_BASE_RADIUS + archHeight * sinPiT;
        const scale =
          radius / Math.sqrt(shiftedX * shiftedX + shiftedY * shiftedY + shiftedZ * shiftedZ);
        const px = shiftedX * scale;
        const py = shiftedY * scale;
        const pz = shiftedZ * scale;

        const vx = px * rightX + py * rightY + pz * rightZ;
        const vy = px * upX + py * upY + pz * upZ;
        const vz = px * dirX + py * dirY + pz * dirZ;
        let sx = 0;
        let sy = 0;
        let visible = false;

        if (isOrtho) {
          sx = halfW + vx * orthoScale;
          sy = halfH - vy * orthoScale;
          visible = vz >= 0 || vx * vx + vy * vy >= HORIZON_RADIUS_SQ;
        } else {
          const zCam = camDistance - vz;
          if (zCam > CAMERA_NEAR) {
            const invZ = perspScale / zCam;
            sx = halfW + vx * invZ;
            sy = halfH - vy * invZ;
            const wx = px - eyeX;
            const wy = py - eyeY;
            const wz = pz - eyeZ;
            const tClosest = Math.min(
              1,
              Math.max(0, -(eyeX * wx + eyeY * wy + eyeZ * wz) / (wx * wx + wy * wy + wz * wz)),
            );
            const clx = eyeX + tClosest * wx;
            const cly = eyeY + tClosest * wy;
            const clz = eyeZ + tClosest * wz;
            visible = clx * clx + cly * cly + clz * clz >= HORIZON_RADIUS_SQ;
          }
        }

        if (hasPrev && prevVisible && visible) {
          const dx = sx - prevX;
          const dy = sy - prevY;
          const lenSq = dx * dx + dy * dy;
          const tSeg =
            lenSq > 0
              ? Math.min(
                  1,
                  Math.max(0, ((pointerX - prevX) * dx + (pointerY - prevY) * dy) / lenSq),
                )
              : 0;
          const ox = pointerX - (prevX + tSeg * dx);
          const oy = pointerY - (prevY + tSeg * dy);
          const segDistSq = ox * ox + oy * oy;
          if (segDistSq < minDistSq) {
            minDistSq = segDistSq;
          }
        }

        prevX = sx;
        prevY = sy;
        prevVisible = visible;
        hasPrev = true;
      }
    }

    if (
      minDistSq <= routeHitRadiusSq &&
      isBetterCandidate(minDistSq, route.id, bestRouteDistSq, bestRouteId)
    ) {
      bestRouteId = route.id;
      bestRouteDistSq = minDistSq;
    }
  }

  if (bestRouteId !== null) {
    return {
      type: 'route',
      id: bestRouteId,
      screenDistPx: Math.sqrt(bestRouteDistSq),
    };
  }

  return null;
}
