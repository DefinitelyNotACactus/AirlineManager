import { CABIN_CLASSES } from '@/engine/demand/config';
import { computeDistanceKm } from '@/engine/demand/geo';
import type { AirportNode, CabinClass } from '@/engine/demand/types';
import { calculateCabinLayout } from '@/engine/fleet/cabin';
import type { CabinLayout } from '@/engine/fleet/cabin';
import { CABIN_LABELS, EASA_COUNTRY_CODES, SERVICE_MODE_LABELS } from '@/engine/fleet/config';
import type {
  AircraftRole,
  AirframeInstance,
  CabinTemplate,
  FleetState,
  RegulatoryAuthority,
  RouteServiceMode,
  RouteValidationReasonCode,
  RouteValidationResult,
  ValidateRouteAssignmentInput,
} from '@/engine/fleet/types';
import { MAX_AIRFRAME_UTILIZATION_MINUTES } from '@/engine/routes/config';
import { computeAirframeUtilization, computeRouteBlockMinutes } from '@/engine/routes/utilization';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';
import type { AirportDisplayMeta, ResolvedWorld } from '@/engine/world/types';

const EASA_COUNTRY_CODE_SET: ReadonlySet<string> = new Set(EASA_COUNTRY_CODES);
const CABIN_CLASS_SET: ReadonlySet<string> = new Set<string>(CABIN_CLASSES);

function readOwnRecordValue<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  if (FORBIDDEN_RECORD_KEYS.includes(key)) {
    return undefined;
  }
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    return undefined;
  }
  return record[key];
}

function fail(reasonCode: RouteValidationReasonCode, message: string): RouteValidationResult {
  return { ok: false, reasonCode, message };
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isValidFaresRecordShape(fares: unknown): boolean {
  if (!isPlainRecord(fares)) {
    return false;
  }
  for (const key of Object.getOwnPropertyNames(fares)) {
    if (FORBIDDEN_RECORD_KEYS.includes(key) || !CABIN_CLASS_SET.has(key)) {
      return false;
    }
  }
  return true;
}

function isValidDirectionMode(value: unknown): boolean {
  return value === 'round_trip' || value === 'one_way';
}

function isValidRouteStatus(value: unknown): boolean {
  return value === 'active' || value === 'paused';
}

function readCabinFare(
  fares: Readonly<Partial<Record<CabinClass, number>>>,
  cabin: CabinClass,
): number | undefined {
  if (!Object.prototype.hasOwnProperty.call(fares, cabin)) {
    return undefined;
  }
  return fares[cabin];
}

function isRoleCompatible(role: AircraftRole, serviceMode: RouteServiceMode): boolean {
  switch (role) {
    case 'freighter':
      return serviceMode === 'cargo';
    case 'passenger':
      return serviceMode === 'passenger' || serviceMode === 'both';
    case 'combi':
      return true;
  }
}

function findCabinTemplate(
  fleet: Readonly<FleetState>,
  airframe: Readonly<AirframeInstance>,
): CabinTemplate | undefined {
  if (airframe.cabinTemplateId === null) {
    return undefined;
  }
  return fleet.cabinTemplates.find(
    (template) =>
      template.templateId === airframe.cabinTemplateId &&
      template.airlineId === airframe.ownerId &&
      template.modelId === airframe.modelId,
  );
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

function checkAirportMetaPair(
  originAirportId: string,
  originMeta: Readonly<AirportDisplayMeta>,
  destinationAirportId: string,
  destinationMeta: Readonly<AirportDisplayMeta>,
  modelName: string,
  certifications: readonly RegulatoryAuthority[],
  minRunwayFt: number,
): RouteValidationResult | null {
  const endpoints: readonly (readonly [string, Readonly<AirportDisplayMeta>])[] = [
    [originAirportId, originMeta],
    [destinationAirportId, destinationMeta],
  ];

  for (const [airportId, meta] of endpoints) {
    const authority = resolveRegulatoryAuthority(meta.countryCode);
    if (!isCertifiedForAuthority(certifications, authority)) {
      return fail(
        'CERTIFICATION_REQUIRED',
        `${modelName} lacks regulatory certification for ${authority} airspace (${airportId}).`,
      );
    }
  }

  for (const [airportId, meta] of endpoints) {
    if (meta.maxRunwayFt === null) {
      return fail(
        'RUNWAY_UNKNOWN',
        `${airportId} has no verified runway length on record for ${modelName}.`,
      );
    }
    if (minRunwayFt > meta.maxRunwayFt) {
      return fail(
        'RUNWAY_TOO_SHORT',
        `${airportId} runway (${String(meta.maxRunwayFt)} ft) is shorter than the ${String(minRunwayFt)} ft required for ${modelName}.`,
      );
    }
  }

  return null;
}

function lookupValidatedAirportPair(
  resolvedWorld: Readonly<ResolvedWorld>,
  airportsById: ReadonlyMap<string, AirportNode>,
  originAirportId: string,
  destinationAirportId: string,
): {
  readonly originNode: AirportNode;
  readonly destinationNode: AirportNode;
  readonly originMeta: AirportDisplayMeta;
  readonly destinationMeta: AirportDisplayMeta;
} | null {
  if (originAirportId === destinationAirportId) {
    return null;
  }
  const originNode = airportsById.get(originAirportId);
  const destinationNode = airportsById.get(destinationAirportId);
  const originMeta = readOwnRecordValue(resolvedWorld.airportsMeta, originAirportId);
  const destinationMeta = readOwnRecordValue(resolvedWorld.airportsMeta, destinationAirportId);
  if (
    originNode === undefined ||
    destinationNode === undefined ||
    originMeta === undefined ||
    destinationMeta === undefined ||
    !originNode.active ||
    !destinationNode.active
  ) {
    return null;
  }
  return { originNode, destinationNode, originMeta, destinationMeta };
}

export function resolveRegulatoryAuthority(countryCode: string): RegulatoryAuthority {
  if (EASA_COUNTRY_CODE_SET.has(countryCode)) {
    return 'EASA';
  }
  switch (countryCode) {
    case 'US':
      return 'FAA';
    case 'GB':
      return 'UK_CAA';
    case 'CN':
      return 'CAAC';
    case 'BR':
      return 'ANAC';
    case 'JP':
      return 'JCAB';
    default:
      return 'DEFAULT';
  }
}

export function isCertifiedForAuthority(
  certifications: readonly RegulatoryAuthority[],
  authority: RegulatoryAuthority,
): boolean {
  if (certifications.includes(authority)) {
    return true;
  }
  if (authority === 'DEFAULT') {
    return certifications.includes('FAA') || certifications.includes('EASA');
  }
  return false;
}

export function validateRouteAssignment(
  input: Readonly<ValidateRouteAssignmentInput>,
): RouteValidationResult {
  const { fleet, assignment, resolvedWorld } = input;

  const airframe = fleet.airframes.find((entry) => entry.airframeId === assignment.airframeId);
  if (airframe === undefined) {
    return fail(
      'AIRFRAME_INACTIVE',
      `Airframe ${assignment.airframeId} is not available for route assignment.`,
    );
  }
  if (airframe.status !== 'active') {
    return fail(
      'AIRFRAME_INACTIVE',
      `Airframe ${airframe.airframeId} is not currently in active service.`,
    );
  }
  const model = readOwnRecordValue(resolvedWorld.aircraftModelsById, airframe.modelId);
  if (model === undefined) {
    return fail('AIRFRAME_INACTIVE', `Aircraft model for ${airframe.airframeId} is unavailable.`);
  }

  if (assignment.airlineId !== airframe.ownerId) {
    return fail(
      'OWNERSHIP_MISMATCH',
      `Airframe ${airframe.airframeId} is not operated by the selected airline.`,
    );
  }

  const airportsById = indexAirports(resolvedWorld.demandInput.airports);
  const airportPair = lookupValidatedAirportPair(
    resolvedWorld,
    airportsById,
    assignment.originAirportId,
    assignment.destinationAirportId,
  );
  if (airportPair === null) {
    return fail(
      'AIRPORT_UNAVAILABLE',
      assignment.originAirportId === assignment.destinationAirportId
        ? 'Origin and destination airports must be different.'
        : 'Origin or destination airport is unavailable for service.',
    );
  }

  if (!isRoleCompatible(model.role, assignment.serviceMode)) {
    return fail(
      'ROLE_INCOMPATIBLE',
      `${model.name} cannot operate in ${SERVICE_MODE_LABELS[assignment.serviceMode]} service mode.`,
    );
  }

  const metaCheckFailure = checkAirportMetaPair(
    assignment.originAirportId,
    airportPair.originMeta,
    assignment.destinationAirportId,
    airportPair.destinationMeta,
    model.name,
    model.certifications,
    model.minRunwayFt,
  );
  if (metaCheckFailure !== null) {
    return metaCheckFailure;
  }

  const distanceKm = computeDistanceKm(airportPair.originNode, airportPair.destinationNode);
  if (distanceKm > model.rangeKm) {
    return fail(
      'RANGE_EXCEEDED',
      `Route distance (${String(distanceKm)} km) exceeds the ${String(model.rangeKm)} km maximum range of ${model.name}.`,
    );
  }

  if (!isValidFaresRecordShape(assignment.fares)) {
    return fail(
      'CABIN_OR_FARE_INVALID',
      'Ticket fares must be positive whole numbers for valid cabin classes.',
    );
  }

  let validatedLayout: CabinLayout | null = null;
  if (assignment.serviceMode !== 'cargo') {
    const template = findCabinTemplate(fleet, airframe);
    if (template === undefined) {
      return fail(
        'CABIN_OR_FARE_INVALID',
        `No valid cabin template is assigned to airframe ${airframe.airframeId}.`,
      );
    }
    const layoutResult = calculateCabinLayout(model, template.sections);
    if (!layoutResult.ok) {
      return fail('CABIN_OR_FARE_INVALID', layoutResult.message);
    }
    for (const section of layoutResult.layout.sections) {
      const fare = readCabinFare(assignment.fares, section.cabin);
      if (!isPositiveSafeInteger(fare)) {
        return fail(
          'CABIN_OR_FARE_INVALID',
          `Set a valid ticket fare for ${CABIN_LABELS[section.cabin]} before opening this route.`,
        );
      }
    }
    validatedLayout = layoutResult.layout;
  }

  const activeCabins = new Set<CabinClass>(
    validatedLayout === null ? [] : validatedLayout.sections.map((section) => section.cabin),
  );
  for (const cabin of CABIN_CLASSES) {
    if (activeCabins.has(cabin)) {
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(assignment.fares, cabin)) {
      continue;
    }
    const fare = assignment.fares[cabin];
    if (!isPositiveSafeInteger(fare)) {
      return fail(
        'CABIN_OR_FARE_INVALID',
        'Ticket fares must be positive whole numbers for valid cabin classes.',
      );
    }
  }

  if (assignment.serviceMode === 'passenger') {
    if (assignment.cargoRatePerTon !== null) {
      return fail(
        'CARGO_RATE_INVALID',
        'Cargo rate per ton cannot be set on a passenger-only route.',
      );
    }
  } else if (!isPositiveSafeInteger(assignment.cargoRatePerTon)) {
    return fail(
      'CARGO_RATE_INVALID',
      'Set a valid cargo rate per ton before opening a cargo route.',
    );
  }

  if (!isPositiveSafeInteger(assignment.frequencyPerTurn)) {
    return fail('SCHEDULE_INVALID', 'Route frequency per turn must be a positive whole number.');
  }
  if (!isValidDirectionMode(assignment.directionMode)) {
    return fail('SCHEDULE_INVALID', 'Route direction mode must be round-trip or one-way.');
  }
  if (!isValidRouteStatus(assignment.status)) {
    return fail('SCHEDULE_INVALID', 'Route status must be active or paused.');
  }
  if (
    !Number.isFinite(assignment.groundQuality) ||
    assignment.groundQuality < 0 ||
    assignment.groundQuality > 1
  ) {
    return fail('SCHEDULE_INVALID', 'Ground quality must be between 0 and 1.');
  }
  if (validatedLayout !== null) {
    for (const section of validatedLayout.sections) {
      const seatsOffered = Math.max(1, Math.round(section.seats * assignment.frequencyPerTurn));
      if (!Number.isSafeInteger(seatsOffered) || seatsOffered <= 0) {
        return fail(
          'SCHEDULE_INVALID',
          `Frequency per turn produces an invalid seat count for ${CABIN_LABELS[section.cabin]}.`,
        );
      }
    }
  }

  if (assignment.status === 'active') {
    const utilization = computeAirframeUtilization(
      fleet,
      assignment.airframeId,
      resolvedWorld,
      assignment.assignmentId,
    );
    const neededMinutes = computeRouteBlockMinutes(
      distanceKm,
      model.cruiseSpeedKts,
      assignment.directionMode,
      assignment.frequencyPerTurn,
    );
    if (
      !Number.isFinite(neededMinutes) ||
      !Number.isFinite(utilization.usedMinutes + neededMinutes) ||
      utilization.usedMinutes + neededMinutes > MAX_AIRFRAME_UTILIZATION_MINUTES
    ) {
      return fail(
        'UTILIZATION_EXCEEDED',
        Number.isFinite(neededMinutes)
          ? `Insufficient aircraft hours: ${String(neededMinutes)} min required, ${String(utilization.remainingMinutes)} min remaining this turn.`
          : `Insufficient aircraft hours: requested schedule exceeds the ${String(MAX_AIRFRAME_UTILIZATION_MINUTES)} min monthly limit.`,
      );
    }
  }

  return { ok: true };
}
