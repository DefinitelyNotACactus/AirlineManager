import { compareUtf16 } from '@/engine';
import { computeCameraBasis, projectPointWithBasis } from '@/renderer/math/cameraMath';
import { computeArcFrame, evaluateGreatCirclePoint } from '@/renderer/math/spherical';
import {
  AIRPORT_PIN_RADIUS,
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

export function pickEntity(input: PickEntityInput): PickResult | null {
  if (input.viewport.width <= 0 || input.viewport.height <= 0) {
    return null;
  }

  const basis = computeCameraBasis(input.camera);
  const airportHitRadius =
    input.pointerKind === 'touch' ? AIRPORT_HIT_RADIUS_TOUCH_PX : AIRPORT_HIT_RADIUS_MOUSE_PX;

  let bestAirportId: string | null = null;
  let bestAirportDist = Number.POSITIVE_INFINITY;

  for (const airport of input.airports) {
    const radius = airport.radius ?? AIRPORT_PIN_RADIUS;
    const worldPoint: Vec3 = {
      x: airport.unitPos.x * radius,
      y: airport.unitPos.y * radius,
      z: airport.unitPos.z * radius,
    };
    const projected = projectPointWithBasis(
      worldPoint,
      basis,
      input.viewport,
      input.projectionMode,
    );
    if (!projected.visible) {
      continue;
    }
    const dist = Math.hypot(input.pointerX - projected.x, input.pointerY - projected.y);
    if (
      dist <= airportHitRadius &&
      isBetterCandidate(dist, airport.id, bestAirportDist, bestAirportId)
    ) {
      bestAirportId = airport.id;
      bestAirportDist = dist;
    }
  }

  if (bestAirportId !== null) {
    return {
      type: 'airport',
      id: bestAirportId,
      screenDistPx: bestAirportDist,
    };
  }

  const routeHitRadius =
    input.pointerKind === 'touch' ? ROUTE_HIT_RADIUS_TOUCH_PX : ROUTE_HIT_RADIUS_MOUSE_PX;

  let bestRouteId: string | null = null;
  let bestRouteDist = Number.POSITIVE_INFINITY;

  for (const route of input.routes) {
    const frame = computeArcFrame(route.startUnit, route.endUnit);
    if (frame === null) {
      continue;
    }

    let minDist = Number.POSITIVE_INFINITY;
    let prevX = 0;
    let prevY = 0;
    let prevVisible = false;

    for (let i = 0; i <= ROUTE_PICK_SEGMENTS; i += 1) {
      const worldPoint = evaluateGreatCirclePoint(
        frame,
        route.startUnit,
        route.endUnit,
        i / ROUTE_PICK_SEGMENTS,
        route.laneRank,
      );
      const projected = projectPointWithBasis(
        worldPoint,
        basis,
        input.viewport,
        input.projectionMode,
      );

      if (i > 0 && prevVisible && projected.visible) {
        const segDist = pointToSegmentDistancePx(
          input.pointerX,
          input.pointerY,
          prevX,
          prevY,
          projected.x,
          projected.y,
        );
        if (segDist < minDist) {
          minDist = segDist;
        }
      }

      prevX = projected.x;
      prevY = projected.y;
      prevVisible = projected.visible;
    }

    if (
      minDist <= routeHitRadius &&
      isBetterCandidate(minDist, route.id, bestRouteDist, bestRouteId)
    ) {
      bestRouteId = route.id;
      bestRouteDist = minDist;
    }
  }

  if (bestRouteId !== null) {
    return {
      type: 'route',
      id: bestRouteId,
      screenDistPx: bestRouteDist,
    };
  }

  return null;
}
