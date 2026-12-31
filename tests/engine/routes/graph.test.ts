import { describe, expect, it } from 'vitest';
import {
  canConnectRouteToAirframe,
  canRebaseAirframe,
  findOrphanedRoutes,
  getReachableAirports,
  previewRoutePause,
  previewRouteRemoval,
} from '@/engine';
import type {
  AirframeInstance,
  FleetState,
  RouteAssignment,
  RouteDirectionMode,
  RouteStatus,
} from '@/engine';

function makeAirframe(
  airframeId: string,
  homeBaseAirportId: string | null,
  ownerId = 'al-1',
): AirframeInstance {
  return {
    airframeId,
    modelId: 'a320neo',
    ownerId,
    ownershipType: 'owned',
    status: 'active',
    orderTurn: 0,
    deliveryTurn: 0,
    ageTurns: 0,
    flightHours: 0,
    condition: 1,
    cabinTemplateId: 'tpl-1',
    homeBaseAirportId,
  };
}

function makeRoute(
  assignmentId: string,
  airframeId: string,
  originAirportId: string,
  destinationAirportId: string,
  overrides: {
    readonly directionMode?: RouteDirectionMode;
    readonly status?: RouteStatus;
  } = {},
): RouteAssignment {
  return {
    assignmentId,
    airframeId,
    airlineId: 'al-1',
    originAirportId,
    destinationAirportId,
    directionMode: overrides.directionMode ?? 'round_trip',
    status: overrides.status ?? 'active',
    serviceMode: 'passenger',
    frequencyPerTurn: 10,
    fares: { economy: 150 },
    cargoRatePerTon: null,
    serviceByCabin: {},
    groundQuality: 0.7,
  };
}

function makeFleet(
  airframes: readonly AirframeInstance[],
  routeAssignments: readonly RouteAssignment[],
): FleetState {
  return {
    nextAirframeSeq: airframes.length + 1,
    nextRouteSeq: routeAssignments.length + 1,
    airframes,
    cabinTemplates: [],
    manufacturerBacklog: {},
    routeAssignments,
  };
}

describe('getReachableAirports', () => {
  it('always includes home base even when there are no routes', () => {
    const reachable = getReachableAirports('GRU', []);
    expect([...reachable]).toEqual(['GRU']);
  });

  it('traverses chained routes regardless of direction mode', () => {
    const routes = [
      makeRoute('rt-000001', 'af-1', 'GRU', 'NAT'),
      makeRoute('rt-000002', 'af-1', 'GRU', 'REC', { directionMode: 'one_way' }),
      makeRoute('rt-000003', 'af-1', 'SSA', 'REC', { directionMode: 'one_way' }),
      makeRoute('rt-000004', 'af-1', 'MIA', 'JFK'),
    ];
    const reachable = getReachableAirports('GRU', routes);
    expect([...reachable].sort()).toEqual(['GRU', 'NAT', 'REC', 'SSA']);
  });

  it('handles triangular one-way loops and parallel edges without infinite loops', () => {
    const routes = [
      makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { directionMode: 'one_way' }),
      makeRoute('rt-000002', 'af-1', 'REC', 'SSA', { directionMode: 'one_way' }),
      makeRoute('rt-000003', 'af-1', 'SSA', 'GRU', { directionMode: 'one_way' }),
      makeRoute('rt-000004', 'af-1', 'GRU', 'REC', { directionMode: 'one_way' }),
      makeRoute('rt-000005', 'af-1', 'GRU', 'GRU'),
    ];
    const reachable = getReachableAirports('GRU', routes);
    expect([...reachable].sort()).toEqual(['GRU', 'REC', 'SSA']);
  });

  it('handles prototype-polluting airport ids safely', () => {
    const routes = [
      makeRoute('rt-000001', 'af-1', '__proto__', 'constructor'),
      makeRoute('rt-000002', 'af-1', 'constructor', 'prototype'),
    ];
    const reachable = getReachableAirports('__proto__', routes);
    expect(reachable.has('__proto__')).toBe(true);
    expect(reachable.has('constructor')).toBe(true);
    expect(reachable.has('prototype')).toBe(true);
    expect(reachable.has('toString')).toBe(false);
    expect(reachable.has('hasOwnProperty')).toBe(false);
  });
});

describe('canConnectRouteToAirframe', () => {
  it('rejects missing airframes and airframes with null home base', () => {
    const fleet = makeFleet([makeAirframe('af-1', null)], []);
    expect(canConnectRouteToAirframe(fleet, 'missing', 'GRU', 'GIG')).toBe(false);
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'GRU', 'GIG')).toBe(false);
  });

  it('requires the first route to touch home base', () => {
    const fleet = makeFleet([makeAirframe('af-1', 'GRU')], []);
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'GRU', 'NAT')).toBe(true);
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'NAT', 'GRU')).toBe(true);
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'REC', 'SSA')).toBe(false);
  });

  it('allows chaining from any active reachable airport including one-way endpoints', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'NAT'),
        makeRoute('rt-000002', 'af-1', 'GRU', 'REC', { directionMode: 'one_way' }),
        makeRoute('rt-000003', 'af-1', 'REC', 'SSA'),
        makeRoute('rt-000004', 'af-1', 'SSA', 'FOR', { status: 'paused' }),
        makeRoute('rt-000005', 'af-2', 'GRU', 'MIA'),
      ],
    );
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'NAT', 'MCZ')).toBe(true);
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'BSB', 'SSA')).toBe(true);
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'FOR', 'BEL')).toBe(false);
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'MIA', 'JFK')).toBe(false);
  });

  it('requires touching home base when all routes on the airframe are paused', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { status: 'paused' }),
        makeRoute('rt-000002', 'af-1', 'REC', 'SSA', { status: 'paused' }),
      ],
    );
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'REC', 'NAT')).toBe(false);
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'SSA', 'FOR')).toBe(false);
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'GRU', 'NAT')).toBe(true);
  });

  it('rejects connecting to pre-existing orphaned routes and handles prototype keys', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', '__proto__')],
      [
        makeRoute('rt-000001', 'af-1', '__proto__', 'constructor'),
        makeRoute('rt-000002', 'af-1', 'JFK', 'LAX'),
      ],
    );
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'JFK', 'MIA')).toBe(false);
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'toString', 'MIA')).toBe(false);
    expect(canConnectRouteToAirframe(fleet, 'af-1', 'constructor', 'prototype')).toBe(true);
  });
});

describe('findOrphanedRoutes', () => {
  it('returns UTF-16-sorted ids for routes outside the home-base component', () => {
    const routes = [
      makeRoute('rt-000001', 'af-1', 'GRU', 'REC'),
      makeRoute('rt-z', 'af-1', 'JFK', 'LAX'),
      makeRoute('rt-a', 'af-1', 'MIA', 'ATL'),
      makeRoute('rt-B', 'af-1', 'LAX', 'SFO'),
    ];
    expect(findOrphanedRoutes('GRU', routes)).toEqual(['rt-B', 'rt-a', 'rt-z']);
  });

  it('returns empty when every route connects to home base', () => {
    const routes = [
      makeRoute('rt-000001', 'af-1', 'GRU', 'REC'),
      makeRoute('rt-000002', 'af-1', 'REC', 'SSA'),
    ];
    expect(findOrphanedRoutes('GRU', routes)).toEqual([]);
  });
});

describe('previewRouteRemoval', () => {
  it('returns empty lists for a missing airframe', () => {
    const fleet = makeFleet([], []);
    expect(previewRouteRemoval(fleet, 'missing', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      orphanedRouteIds: [],
      autoPausedRouteIds: [],
    });
  });

  it('treats all remaining routes on a null-home-base airframe as orphaned', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', null)],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC'),
        makeRoute('rt-z', 'af-1', 'REC', 'SSA', { status: 'paused' }),
        makeRoute('rt-a', 'af-1', 'GRU', 'NAT'),
        makeRoute('rt-other', 'af-2', 'GRU', 'GIG'),
      ],
    );
    expect(previewRouteRemoval(fleet, 'af-1', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      orphanedRouteIds: ['rt-a', 'rt-z'],
      autoPausedRouteIds: [],
    });
  });

  it('prunes disconnected bridge descendants and ignores unrelated airframes', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU'), makeAirframe('af-2', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'NAT'),
        makeRoute('rt-000002', 'af-1', 'GRU', 'REC'),
        makeRoute('rt-000003', 'af-1', 'REC', 'SSA'),
        makeRoute('rt-000004', 'af-1', 'SSA', 'FOR'),
        makeRoute('rt-000005', 'af-2', 'REC', 'SSA'),
      ],
    );
    expect(previewRouteRemoval(fleet, 'af-1', 'rt-000002')).toEqual({
      targetRouteId: 'rt-000002',
      orphanedRouteIds: ['rt-000003', 'rt-000004'],
      autoPausedRouteIds: [],
    });
  });

  it('preserves downstream routes when a parallel edge or triangular loop remains', () => {
    const parallelFleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC'),
        makeRoute('rt-000002', 'af-1', 'GRU', 'REC', { directionMode: 'one_way' }),
        makeRoute('rt-000003', 'af-1', 'REC', 'SSA'),
      ],
    );
    expect(previewRouteRemoval(parallelFleet, 'af-1', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      orphanedRouteIds: [],
      autoPausedRouteIds: [],
    });

    const triangleFleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { directionMode: 'one_way' }),
        makeRoute('rt-000002', 'af-1', 'REC', 'SSA', { directionMode: 'one_way' }),
        makeRoute('rt-000003', 'af-1', 'SSA', 'GRU', { directionMode: 'one_way' }),
      ],
    );
    expect(previewRouteRemoval(triangleFleet, 'af-1', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      orphanedRouteIds: [],
      autoPausedRouteIds: [],
    });
  });

  it('auto-pauses surviving active routes bridged only via paused routes', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { status: 'active' }),
        makeRoute('rt-000002', 'af-1', 'GRU', 'REC', { status: 'paused' }),
        makeRoute('rt-000003', 'af-1', 'REC', 'SSA', { status: 'active' }),
        makeRoute('rt-000004', 'af-1', 'GRU', 'NAT', { status: 'active' }),
      ],
    );
    expect(previewRouteRemoval(fleet, 'af-1', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      orphanedRouteIds: [],
      autoPausedRouteIds: ['rt-000003'],
    });
  });

  it('orphans both paused and active descendants when no paused bridge to home base remains', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { status: 'active' }),
        makeRoute('rt-000002', 'af-1', 'REC', 'SSA', { status: 'paused' }),
        makeRoute('rt-000003', 'af-1', 'SSA', 'FOR', { status: 'active' }),
      ],
    );
    expect(previewRouteRemoval(fleet, 'af-1', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      orphanedRouteIds: ['rt-000002', 'rt-000003'],
      autoPausedRouteIds: [],
    });
  });

  it('handles missing route ids and routes belonging to a different airframe', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU'), makeAirframe('af-2', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC'),
        makeRoute('rt-000002', 'af-1', 'REC', 'SSA'),
        makeRoute('rt-000003', 'af-2', 'GRU', 'NAT'),
      ],
    );
    expect(previewRouteRemoval(fleet, 'af-1', 'rt-missing')).toEqual({
      targetRouteId: 'rt-missing',
      orphanedRouteIds: [],
      autoPausedRouteIds: [],
    });
    expect(previewRouteRemoval(fleet, 'af-1', 'rt-000003')).toEqual({
      targetRouteId: 'rt-000003',
      orphanedRouteIds: [],
      autoPausedRouteIds: [],
    });
  });

  it('reports pre-existing orphaned and paused-bridged active routes on corrupt state', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'NAT', { status: 'active' }),
        makeRoute('rt-000002', 'af-1', 'GRU', 'REC', { status: 'paused' }),
        makeRoute('rt-000003', 'af-1', 'REC', 'SSA', { status: 'active' }),
        makeRoute('rt-z', 'af-1', 'JFK', 'LAX', { status: 'active' }),
        makeRoute('rt-B', 'af-1', 'LAX', 'SFO', { status: 'paused' }),
        makeRoute('rt-a', 'af-1', 'MIA', 'ATL', { status: 'active' }),
      ],
    );
    expect(previewRouteRemoval(fleet, 'af-1', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      orphanedRouteIds: ['rt-B', 'rt-a', 'rt-z'],
      autoPausedRouteIds: ['rt-000003'],
    });
  });

  it('keeps downstream routes active when removing a paused parallel edge', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { status: 'active' }),
        makeRoute('rt-000002', 'af-1', 'GRU', 'REC', { status: 'paused' }),
        makeRoute('rt-000003', 'af-1', 'REC', 'SSA', { status: 'active' }),
      ],
    );
    expect(previewRouteRemoval(fleet, 'af-1', 'rt-000002')).toEqual({
      targetRouteId: 'rt-000002',
      orphanedRouteIds: [],
      autoPausedRouteIds: [],
    });
  });

  it('sorts mixed-case auto-paused ids in UTF-16 order and handles prototype airport ids', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', '__proto__')],
      [
        makeRoute('rt-root', 'af-1', '__proto__', 'constructor', { status: 'active' }),
        makeRoute('rt-paused-bridge', 'af-1', '__proto__', 'constructor', { status: 'paused' }),
        makeRoute('rt-a', 'af-1', 'constructor', 'prototype', { status: 'active' }),
        makeRoute('rt-B', 'af-1', 'prototype', 'toString', { status: 'active' }),
      ],
    );
    expect(previewRouteRemoval(fleet, 'af-1', 'rt-root')).toEqual({
      targetRouteId: 'rt-root',
      orphanedRouteIds: [],
      autoPausedRouteIds: ['rt-B', 'rt-a'],
    });
  });
});

describe('previewRoutePause', () => {
  it('returns empty autoPausedRouteIds for a missing airframe', () => {
    const fleet = makeFleet([], []);
    expect(previewRoutePause(fleet, 'missing', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      autoPausedRouteIds: [],
    });
  });

  it('cascades pause to all remaining active routes when home base is null', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', null)],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { status: 'active' }),
        makeRoute('rt-000002', 'af-1', 'REC', 'SSA', { status: 'paused' }),
        makeRoute('rt-000004', 'af-1', 'SSA', 'FOR', { status: 'active' }),
        makeRoute('rt-000003', 'af-1', 'GRU', 'NAT', { status: 'active' }),
      ],
    );
    expect(previewRoutePause(fleet, 'af-1', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      autoPausedRouteIds: ['rt-000003', 'rt-000004'],
    });
  });

  it('cascades pause to active downstream routes disconnected in the active subgraph', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { status: 'active' }),
        makeRoute('rt-000002', 'af-1', 'GRU', 'REC', { status: 'paused' }),
        makeRoute('rt-000003', 'af-1', 'REC', 'SSA', { status: 'active' }),
        makeRoute('rt-000004', 'af-1', 'SSA', 'FOR', { status: 'active' }),
        makeRoute('rt-000005', 'af-1', 'GRU', 'NAT', { status: 'active' }),
      ],
    );
    expect(previewRoutePause(fleet, 'af-1', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      autoPausedRouteIds: ['rt-000003', 'rt-000004'],
    });
  });

  it('does not cascade when a parallel active route keeps the component connected', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { status: 'active' }),
        makeRoute('rt-000002', 'af-1', 'GRU', 'REC', { status: 'active' }),
        makeRoute('rt-000003', 'af-1', 'REC', 'SSA', { status: 'active' }),
      ],
    );
    expect(previewRoutePause(fleet, 'af-1', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      autoPausedRouteIds: [],
    });
  });

  it('handles missing or foreign route ids and surfaces pre-existing disconnected active routes', () => {
    const healthyFleet = makeFleet(
      [makeAirframe('af-1', 'GRU'), makeAirframe('af-2', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { status: 'active' }),
        makeRoute('rt-000002', 'af-2', 'GRU', 'NAT', { status: 'active' }),
      ],
    );
    expect(previewRoutePause(healthyFleet, 'af-1', 'rt-missing')).toEqual({
      targetRouteId: 'rt-missing',
      autoPausedRouteIds: [],
    });
    expect(previewRoutePause(healthyFleet, 'af-1', 'rt-000002')).toEqual({
      targetRouteId: 'rt-000002',
      autoPausedRouteIds: [],
    });

    const corruptFleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'NAT', { status: 'active' }),
        makeRoute('rt-a', 'af-1', 'MIA', 'ATL', { status: 'active' }),
        makeRoute('rt-B', 'af-1', 'JFK', 'LAX', { status: 'active' }),
      ],
    );
    expect(previewRoutePause(corruptFleet, 'af-1', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      autoPausedRouteIds: ['rt-B', 'rt-a'],
    });
  });

  it('does not cascade across a triangular one-way active loop', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', {
          directionMode: 'one_way',
          status: 'active',
        }),
        makeRoute('rt-000002', 'af-1', 'REC', 'SSA', {
          directionMode: 'one_way',
          status: 'active',
        }),
        makeRoute('rt-000003', 'af-1', 'SSA', 'GRU', {
          directionMode: 'one_way',
          status: 'active',
        }),
      ],
    );
    expect(previewRoutePause(fleet, 'af-1', 'rt-000001')).toEqual({
      targetRouteId: 'rt-000001',
      autoPausedRouteIds: [],
    });
  });
});

describe('canRebaseAirframe', () => {
  it('rejects a missing airframe even when clearOrphaned is true', () => {
    const fleet = makeFleet([], []);
    expect(canRebaseAirframe(fleet, 'missing', 'GIG', false)).toEqual({
      allowed: false,
      currentHomeBaseId: null,
    });
    expect(canRebaseAirframe(fleet, 'missing', 'GIG', true)).toEqual({
      allowed: false,
      currentHomeBaseId: null,
    });
  });

  it('allows rebasing anywhere when the airframe has zero routes', () => {
    const fleet = makeFleet([makeAirframe('af-1', 'GRU')], []);
    expect(canRebaseAirframe(fleet, 'af-1', 'GIG')).toEqual({
      allowed: true,
      removedRouteIds: [],
    });
  });

  it('allows in-place rebase inside the active component and rejects outside unless cleared', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000002', 'af-1', 'GRU', 'REC', { status: 'active' }),
        makeRoute('rt-000001', 'af-1', 'REC', 'SSA', { status: 'paused' }),
      ],
    );
    expect(canRebaseAirframe(fleet, 'af-1', 'REC')).toEqual({
      allowed: true,
      removedRouteIds: [],
    });
    expect(canRebaseAirframe(fleet, 'af-1', 'SSA')).toEqual({
      allowed: false,
      currentHomeBaseId: 'GRU',
    });
    expect(canRebaseAirframe(fleet, 'af-1', 'GIG', false)).toEqual({
      allowed: false,
      currentHomeBaseId: 'GRU',
    });
    expect(canRebaseAirframe(fleet, 'af-1', 'GIG', true)).toEqual({
      allowed: true,
      removedRouteIds: ['rt-000001', 'rt-000002'],
    });
  });

  it('checks the full graph when all routes are paused', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { status: 'paused' }),
        makeRoute('rt-000002', 'af-1', 'REC', 'SSA', { status: 'paused' }),
      ],
    );
    expect(canRebaseAirframe(fleet, 'af-1', 'SSA')).toEqual({
      allowed: true,
      removedRouteIds: [],
    });
    expect(canRebaseAirframe(fleet, 'af-1', 'GIG')).toEqual({
      allowed: false,
      currentHomeBaseId: 'GRU',
    });
    expect(canRebaseAirframe(fleet, 'af-1', 'GIG', true)).toEqual({
      allowed: true,
      removedRouteIds: ['rt-000001', 'rt-000002'],
    });
  });

  it('rejects rebasing a null-home-base airframe with routes unless clearOrphaned is true', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', null)],
      [makeRoute('rt-000002', 'af-1', 'GRU', 'REC'), makeRoute('rt-000001', 'af-1', 'REC', 'SSA')],
    );
    expect(canRebaseAirframe(fleet, 'af-1', 'GRU')).toEqual({
      allowed: false,
      currentHomeBaseId: null,
    });
    expect(canRebaseAirframe(fleet, 'af-1', 'GRU', true)).toEqual({
      allowed: true,
      removedRouteIds: ['rt-000001', 'rt-000002'],
    });
  });

  it('allows rebasing to the current home base and allows zero-route null-base airframes', () => {
    const activeFleet = makeFleet(
      [makeAirframe('af-1', 'GRU'), makeAirframe('af-2', null)],
      [
        makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { status: 'active' }),
        makeRoute('rt-000002', 'af-1', 'REC', 'SSA', { status: 'paused' }),
      ],
    );
    expect(canRebaseAirframe(activeFleet, 'af-1', 'GRU')).toEqual({
      allowed: true,
      removedRouteIds: [],
    });
    expect(canRebaseAirframe(activeFleet, 'af-2', 'GIG')).toEqual({
      allowed: true,
      removedRouteIds: [],
    });

    const pausedOnlyFleet = makeFleet(
      [makeAirframe('af-1', 'GRU')],
      [makeRoute('rt-000001', 'af-1', 'GRU', 'REC', { status: 'paused' })],
    );
    expect(canRebaseAirframe(pausedOnlyFleet, 'af-1', 'GRU')).toEqual({
      allowed: true,
      removedRouteIds: [],
    });
  });

  it('rejects rebasing to pre-existing orphaned airports and sorts cleared ids in UTF-16 order', () => {
    const fleet = makeFleet(
      [makeAirframe('af-1', '__proto__')],
      [
        makeRoute('rt-z', 'af-1', '__proto__', 'constructor', { status: 'active' }),
        makeRoute('rt-a', 'af-1', 'JFK', 'LAX', { status: 'active' }),
        makeRoute('rt-B', 'af-1', 'LAX', 'SFO', { status: 'paused' }),
      ],
    );
    expect(canRebaseAirframe(fleet, 'af-1', 'constructor')).toEqual({
      allowed: true,
      removedRouteIds: [],
    });
    expect(canRebaseAirframe(fleet, 'af-1', 'JFK')).toEqual({
      allowed: false,
      currentHomeBaseId: '__proto__',
    });
    expect(canRebaseAirframe(fleet, 'af-1', 'toString')).toEqual({
      allowed: false,
      currentHomeBaseId: '__proto__',
    });
    expect(canRebaseAirframe(fleet, 'af-1', 'JFK', true)).toEqual({
      allowed: true,
      removedRouteIds: ['rt-B', 'rt-a', 'rt-z'],
    });
  });
});
