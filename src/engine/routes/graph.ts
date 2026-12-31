import { compareUtf16 } from '@/engine/demand/config';
import type { AirframeInstance, FleetState, RouteAssignment } from '@/engine/fleet/types';
import type {
  AirframeRebaseCheck,
  RoutePausePreview,
  RouteRemovalPreview,
} from '@/engine/routes/types';

function addDirectedNeighbor(adjacency: Map<string, string[]>, from: string, to: string): void {
  const existing = adjacency.get(from);
  if (existing !== undefined) {
    existing.push(to);
    return;
  }
  adjacency.set(from, [to]);
}

function buildUndirectedAdjacency(
  routes: readonly Readonly<RouteAssignment>[],
): Map<string, string[]> {
  const adjacency = new Map<string, string[]>();
  for (const route of routes) {
    addDirectedNeighbor(adjacency, route.originAirportId, route.destinationAirportId);
    addDirectedNeighbor(adjacency, route.destinationAirportId, route.originAirportId);
  }
  return adjacency;
}

function findAirframe(
  fleet: Readonly<FleetState>,
  airframeId: string,
): AirframeInstance | undefined {
  return fleet.airframes.find((airframe) => airframe.airframeId === airframeId);
}

function getAirframeRoutes(
  fleet: Readonly<FleetState>,
  airframeId: string,
): readonly RouteAssignment[] {
  return fleet.routeAssignments.filter((route) => route.airframeId === airframeId);
}

function getActiveRoutes(routes: readonly Readonly<RouteAssignment>[]): readonly RouteAssignment[] {
  return routes.filter((route) => route.status === 'active');
}

function sortRouteIds(ids: readonly string[]): readonly string[] {
  return [...ids].sort(compareUtf16);
}

export function getReachableAirports(
  homeBaseAirportId: string,
  routes: readonly Readonly<RouteAssignment>[],
): ReadonlySet<string> {
  const adjacency = buildUndirectedAdjacency(routes);
  const visited = new Set<string>([homeBaseAirportId]);
  const queue: string[] = [homeBaseAirportId];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    if (current === undefined) {
      continue;
    }
    const neighbors = adjacency.get(current);
    if (neighbors === undefined) {
      continue;
    }
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }

  return visited;
}

export function canConnectRouteToAirframe(
  fleet: Readonly<FleetState>,
  airframeId: string,
  originAirportId: string,
  destinationAirportId: string,
): boolean {
  const airframe = findAirframe(fleet, airframeId);
  if (airframe === undefined || airframe.homeBaseAirportId === null) {
    return false;
  }
  const activeRoutes = getActiveRoutes(getAirframeRoutes(fleet, airframeId));
  const reachable = getReachableAirports(airframe.homeBaseAirportId, activeRoutes);
  return reachable.has(originAirportId) || reachable.has(destinationAirportId);
}

export function findOrphanedRoutes(
  homeBaseAirportId: string,
  routes: readonly Readonly<RouteAssignment>[],
): readonly string[] {
  const reachable = getReachableAirports(homeBaseAirportId, routes);
  const orphanedIds: string[] = [];
  for (const route of routes) {
    if (!reachable.has(route.originAirportId)) {
      orphanedIds.push(route.assignmentId);
    }
  }
  return sortRouteIds(orphanedIds);
}

export function previewRouteRemoval(
  fleet: Readonly<FleetState>,
  airframeId: string,
  routeId: string,
): RouteRemovalPreview {
  const airframe = findAirframe(fleet, airframeId);
  if (airframe === undefined) {
    return {
      targetRouteId: routeId,
      orphanedRouteIds: [],
      autoPausedRouteIds: [],
    };
  }
  const remainingRoutes = getAirframeRoutes(fleet, airframeId).filter(
    (route) => route.assignmentId !== routeId,
  );
  if (airframe.homeBaseAirportId === null) {
    return {
      targetRouteId: routeId,
      orphanedRouteIds: sortRouteIds(remainingRoutes.map((route) => route.assignmentId)),
      autoPausedRouteIds: [],
    };
  }
  const orphanedRouteIds = findOrphanedRoutes(airframe.homeBaseAirportId, remainingRoutes);
  const orphanedSet = new Set<string>(orphanedRouteIds);
  const survivingActiveRoutes = remainingRoutes.filter(
    (route) => route.status === 'active' && !orphanedSet.has(route.assignmentId),
  );
  const autoPausedRouteIds = findOrphanedRoutes(airframe.homeBaseAirportId, survivingActiveRoutes);
  return {
    targetRouteId: routeId,
    orphanedRouteIds,
    autoPausedRouteIds,
  };
}

export function previewRoutePause(
  fleet: Readonly<FleetState>,
  airframeId: string,
  routeId: string,
): RoutePausePreview {
  const airframe = findAirframe(fleet, airframeId);
  if (airframe === undefined) {
    return {
      targetRouteId: routeId,
      autoPausedRouteIds: [],
    };
  }
  const remainingActiveRoutes = getAirframeRoutes(fleet, airframeId).filter(
    (route) => route.status === 'active' && route.assignmentId !== routeId,
  );
  if (airframe.homeBaseAirportId === null) {
    return {
      targetRouteId: routeId,
      autoPausedRouteIds: sortRouteIds(remainingActiveRoutes.map((route) => route.assignmentId)),
    };
  }
  return {
    targetRouteId: routeId,
    autoPausedRouteIds: findOrphanedRoutes(airframe.homeBaseAirportId, remainingActiveRoutes),
  };
}

export function canRebaseAirframe(
  fleet: Readonly<FleetState>,
  airframeId: string,
  targetAirportId: string,
  clearOrphaned = false,
): AirframeRebaseCheck {
  const airframe = findAirframe(fleet, airframeId);
  if (airframe === undefined) {
    return {
      allowed: false,
      currentHomeBaseId: null,
    };
  }
  const allRoutes = getAirframeRoutes(fleet, airframeId);
  if (allRoutes.length === 0) {
    return {
      allowed: true,
      removedRouteIds: [],
    };
  }
  if (airframe.homeBaseAirportId !== null) {
    const activeRoutes = getActiveRoutes(allRoutes);
    const graphRoutes = activeRoutes.length > 0 ? activeRoutes : allRoutes;
    const reachable = getReachableAirports(airframe.homeBaseAirportId, graphRoutes);
    if (reachable.has(targetAirportId)) {
      return {
        allowed: true,
        removedRouteIds: [],
      };
    }
  }
  if (clearOrphaned) {
    return {
      allowed: true,
      removedRouteIds: sortRouteIds(allRoutes.map((route) => route.assignmentId)),
    };
  }
  return {
    allowed: false,
    currentHomeBaseId: airframe.homeBaseAirportId,
  };
}
