import { compareUtf16 } from '@/engine/demand/config';
import { computeDistanceKm } from '@/engine/demand/geo';
import type { AirportNode, CabinClass } from '@/engine/demand/types';
import {
  isCertifiedForAuthority,
  resolveRegulatoryAuthority,
  validateRouteAssignment,
} from '@/engine/fleet/restrictions';
import type {
  AircraftModelSeed,
  AirframeInstance,
  FleetState,
  OnboardServiceItem,
  OnboardServiceProfile,
  RouteAssignment,
  ServiceAvailability,
} from '@/engine/fleet/types';
import { DEFAULT_ROUTE_GROUND_QUALITY, ROUTE_ID_PAD_LENGTH } from '@/engine/routes/config';
import {
  canConnectRouteToAirframe,
  canRebaseAirframe,
  previewRoutePause,
  previewRouteRemoval,
} from '@/engine/routes/graph';
import { normalizeOnboardServiceProfile } from '@/engine/routes/service';
import type {
  CreateRouteInput,
  DeleteRouteResult,
  PauseRouteResult,
  RebaseAirframeOptions,
  RebaseAirframeResult,
  RouteCommandResult,
  RouteRemovalPreview,
  UpdateRoutePatch,
} from '@/engine/routes/types';
import { computeAirframeUtilization, computeRouteBlockMinutes } from '@/engine/routes/utilization';
import type { SimulationState } from '@/engine/state';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';
import type { ResolvedWorld } from '@/engine/world/types';

const INVALID_FARES_MESSAGE =
  'Ticket fares must be positive whole numbers for valid cabin classes.';
const INVALID_SERVICE_MESSAGE =
  'Onboard service settings must map valid cabin classes to supported service options.';
const UNSET_HOME_BASE_MESSAGE =
  'Assign a home base airport to this aircraft before opening a route.';

type FaresParseResult =
  | {
      readonly ok: true;
      readonly fares: Readonly<Partial<Record<CabinClass, number>>>;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

type ServiceByCabinParseResult =
  | {
      readonly ok: true;
      readonly serviceByCabin: Readonly<Partial<Record<CabinClass, OnboardServiceProfile>>>;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

type RouteIdAllocation =
  | {
      readonly ok: true;
      readonly assignmentId: string;
      readonly nextRouteSeq: number;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function readOwnRecordValue<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  if (FORBIDDEN_RECORD_KEYS.includes(key)) {
    return undefined;
  }
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    return undefined;
  }
  return record[key];
}

function parseCabinClass(key: string): CabinClass | undefined {
  switch (key) {
    case 'economy':
    case 'premium_economy':
    case 'business':
    case 'first':
      return key;
    default:
      return undefined;
  }
}

function parseServiceItem(key: string): OnboardServiceItem | undefined {
  switch (key) {
    case 'light_snack':
    case 'hot_meal':
    case 'non_alcoholic_beverages':
    case 'alcoholic_beverages':
    case 'headphones':
    case 'blanket_and_pillow':
    case 'amenity_kit':
      return key;
    default:
      return undefined;
  }
}

function parseServiceAvailability(value: unknown): ServiceAvailability | undefined {
  if (value === 'free' || value === 'unavailable') {
    return value;
  }
  return undefined;
}

function parseFaresInput(raw: unknown): FaresParseResult {
  if (!isPlainRecord(raw)) {
    return { ok: false, message: INVALID_FARES_MESSAGE };
  }
  const cloned: Partial<Record<CabinClass, number>> = {};
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (FORBIDDEN_RECORD_KEYS.includes(key)) {
      return { ok: false, message: INVALID_FARES_MESSAGE };
    }
    const cabin = parseCabinClass(key);
    if (cabin === undefined) {
      return { ok: false, message: INVALID_FARES_MESSAGE };
    }
    const value: unknown = raw[key];
    if (typeof value !== 'number') {
      return { ok: false, message: INVALID_FARES_MESSAGE };
    }
    cloned[cabin] = value;
  }
  return { ok: true, fares: cloned };
}

function parseServiceByCabinInput(raw: unknown): ServiceByCabinParseResult {
  if (!isPlainRecord(raw)) {
    return { ok: false, message: INVALID_SERVICE_MESSAGE };
  }
  const normalized: Partial<Record<CabinClass, OnboardServiceProfile>> = {};
  for (const cabinKey of Object.getOwnPropertyNames(raw)) {
    if (FORBIDDEN_RECORD_KEYS.includes(cabinKey)) {
      return { ok: false, message: INVALID_SERVICE_MESSAGE };
    }
    const cabin = parseCabinClass(cabinKey);
    if (cabin === undefined) {
      return { ok: false, message: INVALID_SERVICE_MESSAGE };
    }
    const innerRaw: unknown = raw[cabinKey];
    if (!isPlainRecord(innerRaw)) {
      return { ok: false, message: INVALID_SERVICE_MESSAGE };
    }
    const innerPartial: Partial<Record<OnboardServiceItem, ServiceAvailability>> = {};
    for (const itemKey of Object.getOwnPropertyNames(innerRaw)) {
      if (FORBIDDEN_RECORD_KEYS.includes(itemKey)) {
        return { ok: false, message: INVALID_SERVICE_MESSAGE };
      }
      const item = parseServiceItem(itemKey);
      if (item === undefined) {
        return { ok: false, message: INVALID_SERVICE_MESSAGE };
      }
      const availability = parseServiceAvailability(innerRaw[itemKey]);
      if (availability === undefined) {
        return { ok: false, message: INVALID_SERVICE_MESSAGE };
      }
      innerPartial[item] = availability;
    }
    normalized[cabin] = normalizeOnboardServiceProfile(innerPartial);
  }
  return { ok: true, serviceByCabin: normalized };
}

function formatDisconnectedRouteMessage(
  originId: string,
  destId: string,
  homeBaseId: string,
): string {
  return `Cannot assign ${originId}–${destId} to this aircraft: neither airport connects to its home base (${homeBaseId}) or active route network.`;
}

function routeWord(count: number): string {
  return count === 1 ? 'route' : 'routes';
}

function findAirframe(
  fleet: Readonly<FleetState>,
  airframeId: string,
): AirframeInstance | undefined {
  return fleet.airframes.find((airframe) => airframe.airframeId === airframeId);
}

function findRoute(fleet: Readonly<FleetState>, routeId: string): RouteAssignment | undefined {
  return fleet.routeAssignments.find((route) => route.assignmentId === routeId);
}

function indexAirports(airports: readonly AirportNode[]): ReadonlyMap<string, AirportNode> {
  const byId = new Map<string, AirportNode>();
  for (const airport of airports) {
    if (!FORBIDDEN_RECORD_KEYS.includes(airport.id) && !byId.has(airport.id)) {
      byId.set(airport.id, airport);
    }
  }
  return byId;
}

function readModel(
  modelsById: Readonly<Record<string, AircraftModelSeed>>,
  modelId: string,
): AircraftModelSeed | undefined {
  return readOwnRecordValue(modelsById, modelId);
}

function allocateRouteId(fleet: Readonly<FleetState>): RouteIdAllocation {
  let seq = fleet.nextRouteSeq;
  if (!Number.isSafeInteger(seq) || seq < 1 || seq >= Number.MAX_SAFE_INTEGER) {
    return { ok: false, message: 'Unable to allocate a new route identifier.' };
  }
  const existingIds = new Set<string>(fleet.routeAssignments.map((route) => route.assignmentId));
  while (seq < Number.MAX_SAFE_INTEGER) {
    const candidate = `rt-${String(seq).padStart(ROUTE_ID_PAD_LENGTH, '0')}`;
    if (!existingIds.has(candidate)) {
      return {
        ok: true,
        assignmentId: candidate,
        nextRouteSeq: seq + 1,
      };
    }
    seq += 1;
  }
  return { ok: false, message: 'Unable to allocate a new route identifier.' };
}

function computeFreedMinutes(
  fleet: Readonly<FleetState>,
  routeIds: ReadonlySet<string>,
  resolvedWorld: Readonly<ResolvedWorld>,
): number {
  const airportsById = indexAirports(resolvedWorld.demandInput.airports);
  const airframesById = new Map<string, AirframeInstance>();
  for (const airframe of fleet.airframes) {
    airframesById.set(airframe.airframeId, airframe);
  }

  let freedMinutes = 0;
  for (const route of fleet.routeAssignments) {
    if (!routeIds.has(route.assignmentId) || route.status !== 'active') {
      continue;
    }
    const airframe = airframesById.get(route.airframeId);
    if (airframe === undefined) {
      continue;
    }
    const model = readModel(resolvedWorld.aircraftModelsById, airframe.modelId);
    const origin = airportsById.get(route.originAirportId);
    const destination = airportsById.get(route.destinationAirportId);
    if (model === undefined || origin === undefined || destination === undefined) {
      continue;
    }
    const distanceKm = computeDistanceKm(origin, destination);
    freedMinutes += computeRouteBlockMinutes(
      distanceKm,
      model.cruiseSpeedKts,
      route.directionMode,
      route.frequencyPerTurn,
    );
  }

  return freedMinutes;
}

function markRoutePaused(route: Readonly<RouteAssignment>): RouteAssignment {
  return { ...route, status: 'paused' };
}

function withFleet(state: Readonly<SimulationState>, fleet: Readonly<FleetState>): SimulationState {
  return {
    seed: state.seed,
    rngState: state.rngState,
    turn: state.turn,
    datasetVersion: state.datasetVersion,
    scenarioId: state.scenarioId,
    worldDelta: state.worldDelta,
    fleet,
    cashByAirline: state.cashByAirline,
  };
}

function checkAirframeConnectable(
  fleet: Readonly<FleetState>,
  airframeId: string,
  airlineId: string,
  originAirportId: string,
  destinationAirportId: string,
): { readonly ok: true } | { readonly ok: false; readonly message: string } {
  const airframe = findAirframe(fleet, airframeId);
  if (airframe === undefined) {
    return {
      ok: false,
      message: `Airframe ${airframeId} is not available for route assignment.`,
    };
  }
  if (airframe.status !== 'active') {
    return {
      ok: false,
      message: `Airframe ${airframe.airframeId} is not currently in active service.`,
    };
  }
  if (airframe.ownerId !== airlineId) {
    return {
      ok: false,
      message: `Airframe ${airframe.airframeId} is not operated by the selected airline.`,
    };
  }
  if (airframe.homeBaseAirportId === null) {
    return { ok: false, message: UNSET_HOME_BASE_MESSAGE };
  }
  if (!canConnectRouteToAirframe(fleet, airframeId, originAirportId, destinationAirportId)) {
    return {
      ok: false,
      message: formatDisconnectedRouteMessage(
        originAirportId,
        destinationAirportId,
        airframe.homeBaseAirportId,
      ),
    };
  }
  return { ok: true };
}

export function createRoute(
  state: Readonly<SimulationState>,
  resolvedWorld: Readonly<ResolvedWorld>,
  input: Readonly<CreateRouteInput>,
): RouteCommandResult {
  const connectionCheck = checkAirframeConnectable(
    state.fleet,
    input.airframeId,
    input.airlineId,
    input.originAirportId,
    input.destinationAirportId,
  );
  if (!connectionCheck.ok) {
    return connectionCheck;
  }

  const faresResult = parseFaresInput(input.fares === undefined ? {} : input.fares);
  if (!faresResult.ok) {
    return faresResult;
  }

  const serviceResult = parseServiceByCabinInput(
    input.serviceByCabin === undefined ? {} : input.serviceByCabin,
  );
  if (!serviceResult.ok) {
    return serviceResult;
  }

  const allocation = allocateRouteId(state.fleet);
  if (!allocation.ok) {
    return allocation;
  }

  const candidate: RouteAssignment = {
    assignmentId: allocation.assignmentId,
    airframeId: input.airframeId,
    airlineId: input.airlineId,
    originAirportId: input.originAirportId,
    destinationAirportId: input.destinationAirportId,
    directionMode: input.directionMode,
    status: 'active',
    serviceMode: input.serviceMode,
    frequencyPerTurn: input.frequencyPerTurn,
    fares: faresResult.fares,
    cargoRatePerTon: input.cargoRatePerTon ?? null,
    serviceByCabin: serviceResult.serviceByCabin,
    groundQuality: input.groundQuality ?? DEFAULT_ROUTE_GROUND_QUALITY,
  };

  const validation = validateRouteAssignment({
    fleet: state.fleet,
    assignment: candidate,
    resolvedWorld,
  });
  if (!validation.ok) {
    return { ok: false, message: validation.message };
  }

  const nextFleet: FleetState = {
    nextAirframeSeq: state.fleet.nextAirframeSeq,
    nextRouteSeq: allocation.nextRouteSeq,
    airframes: state.fleet.airframes,
    cabinTemplates: state.fleet.cabinTemplates,
    manufacturerBacklog: state.fleet.manufacturerBacklog,
    routeAssignments: [...state.fleet.routeAssignments, candidate],
  };
  const nextState = withFleet(state, nextFleet);
  const utilization = computeAirframeUtilization(
    nextState.fleet,
    candidate.airframeId,
    resolvedWorld,
  );

  return {
    ok: true,
    state: nextState,
    route: candidate,
    utilization,
  };
}

export function updateRoute(
  state: Readonly<SimulationState>,
  resolvedWorld: Readonly<ResolvedWorld>,
  routeId: string,
  patch: Readonly<UpdateRoutePatch>,
): RouteCommandResult {
  const existing = findRoute(state.fleet, routeId);
  if (existing === undefined) {
    return { ok: false, message: 'Route assignment was not found.' };
  }

  let nextFares = existing.fares;
  if (patch.fares !== undefined) {
    const faresResult = parseFaresInput(patch.fares);
    if (!faresResult.ok) {
      return faresResult;
    }
    nextFares = faresResult.fares;
  }

  let nextServiceByCabin = existing.serviceByCabin;
  if (patch.serviceByCabin !== undefined) {
    const serviceResult = parseServiceByCabinInput(patch.serviceByCabin);
    if (!serviceResult.ok) {
      return serviceResult;
    }
    nextServiceByCabin = serviceResult.serviceByCabin;
  }

  const nextServiceMode = patch.serviceMode ?? existing.serviceMode;
  const nextCargoRatePerTon =
    patch.cargoRatePerTon !== undefined
      ? patch.cargoRatePerTon
      : nextServiceMode === 'passenger'
        ? null
        : existing.cargoRatePerTon;

  const candidate: RouteAssignment = {
    assignmentId: existing.assignmentId,
    airframeId: existing.airframeId,
    airlineId: existing.airlineId,
    originAirportId: existing.originAirportId,
    destinationAirportId: existing.destinationAirportId,
    directionMode: patch.directionMode ?? existing.directionMode,
    status: existing.status,
    serviceMode: nextServiceMode,
    frequencyPerTurn: patch.frequencyPerTurn ?? existing.frequencyPerTurn,
    fares: nextFares,
    cargoRatePerTon: nextCargoRatePerTon,
    serviceByCabin: nextServiceByCabin,
    groundQuality: patch.groundQuality ?? existing.groundQuality,
  };

  const validation = validateRouteAssignment({
    fleet: state.fleet,
    assignment: candidate,
    resolvedWorld,
  });
  if (!validation.ok) {
    return { ok: false, message: validation.message };
  }

  const nextFleet: FleetState = {
    nextAirframeSeq: state.fleet.nextAirframeSeq,
    nextRouteSeq: state.fleet.nextRouteSeq,
    airframes: state.fleet.airframes,
    cabinTemplates: state.fleet.cabinTemplates,
    manufacturerBacklog: state.fleet.manufacturerBacklog,
    routeAssignments: state.fleet.routeAssignments.map((route) =>
      route.assignmentId === routeId ? candidate : route,
    ),
  };
  const nextState = withFleet(state, nextFleet);
  const utilization = computeAirframeUtilization(
    nextState.fleet,
    candidate.airframeId,
    resolvedWorld,
  );

  return {
    ok: true,
    state: nextState,
    route: candidate,
    utilization,
  };
}

export function pauseRoute(
  state: Readonly<SimulationState>,
  resolvedWorld: Readonly<ResolvedWorld>,
  routeId: string,
): PauseRouteResult {
  const existing = findRoute(state.fleet, routeId);
  if (existing === undefined) {
    return { ok: false, message: 'Route assignment was not found.' };
  }
  if (existing.status === 'paused') {
    return { ok: false, message: 'This route is already paused.' };
  }

  const preview = previewRoutePause(state.fleet, existing.airframeId, routeId);
  const pausedRouteIds = [routeId, ...preview.autoPausedRouteIds].sort(compareUtf16);
  const pausedSet = new Set<string>(pausedRouteIds);
  const freedMinutes = computeFreedMinutes(state.fleet, pausedSet, resolvedWorld);

  const nextFleet: FleetState = {
    nextAirframeSeq: state.fleet.nextAirframeSeq,
    nextRouteSeq: state.fleet.nextRouteSeq,
    airframes: state.fleet.airframes,
    cabinTemplates: state.fleet.cabinTemplates,
    manufacturerBacklog: state.fleet.manufacturerBacklog,
    routeAssignments: state.fleet.routeAssignments.map((route) =>
      pausedSet.has(route.assignmentId) && route.status !== 'paused'
        ? markRoutePaused(route)
        : route,
    ),
  };

  return {
    ok: true,
    state: withFleet(state, nextFleet),
    pausedRouteIds,
    freedMinutes,
  };
}

export function resumeRoute(
  state: Readonly<SimulationState>,
  resolvedWorld: Readonly<ResolvedWorld>,
  routeId: string,
): RouteCommandResult {
  const existing = findRoute(state.fleet, routeId);
  if (existing === undefined) {
    return { ok: false, message: 'Route assignment was not found.' };
  }
  if (existing.status !== 'paused') {
    return { ok: false, message: 'This route is already active.' };
  }

  const connectionCheck = checkAirframeConnectable(
    state.fleet,
    existing.airframeId,
    existing.airlineId,
    existing.originAirportId,
    existing.destinationAirportId,
  );
  if (!connectionCheck.ok) {
    return connectionCheck;
  }

  const candidate: RouteAssignment = {
    ...existing,
    status: 'active',
  };

  const validation = validateRouteAssignment({
    fleet: state.fleet,
    assignment: candidate,
    resolvedWorld,
  });
  if (!validation.ok) {
    return { ok: false, message: validation.message };
  }

  const nextFleet: FleetState = {
    nextAirframeSeq: state.fleet.nextAirframeSeq,
    nextRouteSeq: state.fleet.nextRouteSeq,
    airframes: state.fleet.airframes,
    cabinTemplates: state.fleet.cabinTemplates,
    manufacturerBacklog: state.fleet.manufacturerBacklog,
    routeAssignments: state.fleet.routeAssignments.map((route) =>
      route.assignmentId === routeId ? candidate : route,
    ),
  };
  const nextState = withFleet(state, nextFleet);
  const utilization = computeAirframeUtilization(
    nextState.fleet,
    candidate.airframeId,
    resolvedWorld,
  );

  return {
    ok: true,
    state: nextState,
    route: candidate,
    utilization,
  };
}

export function deleteRoute(
  state: Readonly<SimulationState>,
  resolvedWorld: Readonly<ResolvedWorld>,
  routeId: string,
): DeleteRouteResult {
  const existing = findRoute(state.fleet, routeId);
  if (existing === undefined) {
    return { ok: false, message: 'Route assignment was not found.' };
  }

  const preview = previewRouteRemoval(state.fleet, existing.airframeId, routeId);
  const removedRouteIds = [routeId, ...preview.orphanedRouteIds].sort(compareUtf16);
  const autoPausedRouteIds = [...preview.autoPausedRouteIds].sort(compareUtf16);
  const removedSet = new Set<string>(removedRouteIds);
  const autoPausedSet = new Set<string>(autoPausedRouteIds);
  const freedSet = new Set<string>([...removedRouteIds, ...autoPausedRouteIds]);
  const freedMinutes = computeFreedMinutes(state.fleet, freedSet, resolvedWorld);

  const nextRouteAssignments = state.fleet.routeAssignments
    .filter((route) => !removedSet.has(route.assignmentId))
    .map((route) =>
      autoPausedSet.has(route.assignmentId) && route.status !== 'paused'
        ? markRoutePaused(route)
        : route,
    );

  const nextFleet: FleetState = {
    nextAirframeSeq: state.fleet.nextAirframeSeq,
    nextRouteSeq: state.fleet.nextRouteSeq,
    airframes: state.fleet.airframes,
    cabinTemplates: state.fleet.cabinTemplates,
    manufacturerBacklog: state.fleet.manufacturerBacklog,
    routeAssignments: nextRouteAssignments,
  };

  return {
    ok: true,
    state: withFleet(state, nextFleet),
    removedRouteIds,
    autoPausedRouteIds,
    freedMinutes,
  };
}

export function rebaseAirframe(
  state: Readonly<SimulationState>,
  resolvedWorld: Readonly<ResolvedWorld>,
  airframeId: string,
  targetAirportId: string,
  options?: Readonly<RebaseAirframeOptions>,
): RebaseAirframeResult {
  const airframe = findAirframe(state.fleet, airframeId);
  if (airframe === undefined) {
    return {
      ok: false,
      message: `Airframe ${airframeId} is not available for rebasing.`,
    };
  }
  if (airframe.status === 'retired') {
    return { ok: false, message: 'Retired aircraft cannot be rebased.' };
  }

  const model = readModel(resolvedWorld.aircraftModelsById, airframe.modelId);
  if (model === undefined) {
    return {
      ok: false,
      message: `Aircraft model for ${airframe.airframeId} is unavailable.`,
    };
  }

  const airportsById = indexAirports(resolvedWorld.demandInput.airports);
  const targetAirport = airportsById.get(targetAirportId);
  const targetMeta = readOwnRecordValue(resolvedWorld.airportsMeta, targetAirportId);
  if (targetAirport === undefined || targetMeta === undefined || !targetAirport.active) {
    return {
      ok: false,
      message: 'Target home base airport is unavailable for service.',
    };
  }

  const authority = resolveRegulatoryAuthority(targetMeta.countryCode);
  if (!isCertifiedForAuthority(model.certifications, authority)) {
    return {
      ok: false,
      message: `${model.name} lacks regulatory certification for ${authority} airspace (${targetAirportId}).`,
    };
  }

  if (targetMeta.maxRunwayFt === null) {
    return {
      ok: false,
      message: `${targetAirportId} has no verified runway length on record for ${model.name}.`,
    };
  }
  if (model.minRunwayFt > targetMeta.maxRunwayFt) {
    return {
      ok: false,
      message: `${targetAirportId} runway (${String(targetMeta.maxRunwayFt)} ft) is shorter than the ${String(model.minRunwayFt)} ft required for ${model.name}.`,
    };
  }

  const rebaseCheck = canRebaseAirframe(
    state.fleet,
    airframeId,
    targetAirportId,
    options?.clearOrphaned ?? false,
  );
  if (!rebaseCheck.allowed) {
    if (rebaseCheck.currentHomeBaseId === null) {
      return {
        ok: false,
        message: `Cannot move home base to ${targetAirportId} while routes are assigned to this aircraft.`,
      };
    }
    const hasActiveRoute = state.fleet.routeAssignments.some(
      (route) => route.airframeId === airframeId && route.status === 'active',
    );
    if (hasActiveRoute) {
      return {
        ok: false,
        message: `Cannot move home base to ${targetAirportId} while active routes are connected to ${rebaseCheck.currentHomeBaseId}.`,
      };
    }
    return {
      ok: false,
      message: `Cannot move home base to ${targetAirportId} while routes are connected to ${rebaseCheck.currentHomeBaseId}.`,
    };
  }

  const updatedAirframe: AirframeInstance = {
    ...airframe,
    homeBaseAirportId: targetAirportId,
  };
  const removedSet = new Set<string>(rebaseCheck.removedRouteIds);
  const nextRouteAssignments =
    removedSet.size > 0
      ? state.fleet.routeAssignments.filter((route) => !removedSet.has(route.assignmentId))
      : state.fleet.routeAssignments;

  const nextFleet: FleetState = {
    nextAirframeSeq: state.fleet.nextAirframeSeq,
    nextRouteSeq: state.fleet.nextRouteSeq,
    airframes: state.fleet.airframes.map((entry) =>
      entry.airframeId === airframeId ? updatedAirframe : entry,
    ),
    cabinTemplates: state.fleet.cabinTemplates,
    manufacturerBacklog: state.fleet.manufacturerBacklog,
    routeAssignments: nextRouteAssignments,
  };

  return {
    ok: true,
    state: withFleet(state, nextFleet),
    airframe: updatedAirframe,
    removedRouteIds: rebaseCheck.removedRouteIds,
  };
}

export function formatRouteRemovalPreviewMessage(
  originId: string,
  destId: string,
  homeBaseId: string | null,
  preview: Readonly<RouteRemovalPreview>,
): string | null {
  const orphanCount = preview.orphanedRouteIds.length;
  const autoPausedCount = preview.autoPausedRouteIds.length;
  if (orphanCount === 0 && autoPausedCount === 0) {
    return null;
  }
  if (orphanCount > 0 && autoPausedCount > 0) {
    return `Removing ${originId}–${destId} will also unassign ${String(orphanCount)} disconnected ${routeWord(orphanCount)} and pause ${String(autoPausedCount)} active ${routeWord(autoPausedCount)}.`;
  }
  if (orphanCount > 0) {
    if (homeBaseId !== null) {
      return `Removing ${originId}–${destId} will also unassign ${String(orphanCount)} disconnected ${routeWord(orphanCount)} unreachable from ${homeBaseId}.`;
    }
    return `Removing ${originId}–${destId} will also unassign ${String(orphanCount)} disconnected ${routeWord(orphanCount)}.`;
  }
  return `Removing ${originId}–${destId} will pause ${String(autoPausedCount)} active ${routeWord(autoPausedCount)} no longer connected via active flights.`;
}
