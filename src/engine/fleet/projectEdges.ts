import { CABIN_RANK, compareUtf16 } from '@/engine/demand/config';
import { computeDistanceKm } from '@/engine/demand/geo';
import type { AirportNode, CabinClass, CabinOffer, FlightEdge } from '@/engine/demand/types';
import { calculateCabinLayout, computeCabinQuality } from '@/engine/fleet/cabin';
import { computeBlockMinutes } from '@/engine/fleet/lifecycle';
import type {
  AircraftModelSeed,
  AirframeInstance,
  CabinSectionConfig,
  CabinTemplate,
  FleetState,
  OnboardServiceProfile,
} from '@/engine/fleet/types';
import { ROUTE_RETURN_EDGE_SUFFIX } from '@/engine/routes/config';
import { blendCabinQuality, computeOnboardServiceScore } from '@/engine/routes/service';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';
import type { ResolvedWorld } from '@/engine/world/types';

function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function isValidId(value: string): boolean {
  return value.trim().length > 0 && !FORBIDDEN_RECORD_KEYS.includes(value);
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

function readCabinFare(
  fares: Readonly<Partial<Record<CabinClass, number>>>,
  cabin: CabinClass,
): number | undefined {
  if (!Object.prototype.hasOwnProperty.call(fares, cabin)) {
    return undefined;
  }
  return fares[cabin];
}

function readCabinServiceProfile(
  serviceByCabin: Readonly<Partial<Record<CabinClass, OnboardServiceProfile>>>,
  cabin: CabinClass,
): OnboardServiceProfile | undefined {
  if (!Object.prototype.hasOwnProperty.call(serviceByCabin, cabin)) {
    return undefined;
  }
  return serviceByCabin[cabin];
}

function isSupportedDirectionMode(value: unknown): value is 'one_way' | 'round_trip' {
  return value === 'one_way' || value === 'round_trip';
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function templateKey(templateId: string, airlineId: string, modelId: string): string {
  return JSON.stringify([templateId, airlineId, modelId]);
}

function indexAirframes(
  airframes: readonly AirframeInstance[],
): ReadonlyMap<string, AirframeInstance> {
  const byId = new Map<string, AirframeInstance>();
  for (const airframe of airframes) {
    if (!byId.has(airframe.airframeId)) {
      byId.set(airframe.airframeId, airframe);
    }
  }
  return byId;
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

function indexTemplates(templates: readonly CabinTemplate[]): ReadonlyMap<string, CabinTemplate> {
  const byKey = new Map<string, CabinTemplate>();
  for (const template of templates) {
    const key = templateKey(template.templateId, template.airlineId, template.modelId);
    if (!byKey.has(key)) {
      byKey.set(key, template);
    }
  }
  return byKey;
}

function computeReliability(
  airframe: Readonly<AirframeInstance>,
  model: Readonly<AircraftModelSeed>,
): number {
  const lifespanTurns = Math.max(
    1,
    Number.isFinite(model.expectedLifespanTurns) ? model.expectedLifespanTurns : 1,
  );
  const ageRatio = clamp(airframe.ageTurns / lifespanTurns, 0, 1);
  return clamp(0.65 + 0.34 * airframe.condition - 0.1 * ageRatio, 0.5, 0.99);
}

export function projectFleetToFlightEdges(
  fleet: Readonly<FleetState>,
  resolvedWorld: Readonly<ResolvedWorld>,
): readonly FlightEdge[] {
  const airframesById = indexAirframes(fleet.airframes);
  const airportsById = indexAirports(resolvedWorld.demandInput.airports);
  const templatesByKey = indexTemplates(fleet.cabinTemplates);

  const candidates = fleet.routeAssignments
    .filter((assignment) => assignment.serviceMode !== 'cargo')
    .sort((left, right) => compareUtf16(left.assignmentId, right.assignmentId));

  const edges: FlightEdge[] = [];
  const emittedIds = new Set<string>();

  for (const assignment of candidates) {
    if (assignment.status !== 'active') {
      continue;
    }
    if (!isSupportedDirectionMode(assignment.directionMode)) {
      continue;
    }
    if (!isValidId(assignment.assignmentId) || !isValidId(assignment.airlineId)) {
      continue;
    }
    if (assignment.assignmentId.endsWith(ROUTE_RETURN_EDGE_SUFFIX)) {
      continue;
    }
    const outboundId = assignment.assignmentId;
    const isRoundTrip = assignment.directionMode === 'round_trip';
    const returnId = isRoundTrip ? `${outboundId}${ROUTE_RETURN_EDGE_SUFFIX}` : null;
    if (emittedIds.has(outboundId) || (returnId !== null && emittedIds.has(returnId))) {
      continue;
    }
    if (!isPositiveSafeInteger(assignment.frequencyPerTurn)) {
      continue;
    }
    if (
      !Number.isFinite(assignment.groundQuality) ||
      assignment.groundQuality < 0 ||
      assignment.groundQuality > 1
    ) {
      continue;
    }

    const airframe = airframesById.get(assignment.airframeId);
    if (
      airframe === undefined ||
      airframe.status !== 'active' ||
      assignment.airlineId !== airframe.ownerId ||
      airframe.cabinTemplateId === null
    ) {
      continue;
    }

    const model = readOwnRecordValue(resolvedWorld.aircraftModelsById, airframe.modelId);
    if (model === undefined || model.role === 'freighter') {
      continue;
    }

    if (assignment.originAirportId === assignment.destinationAirportId) {
      continue;
    }
    const origin = airportsById.get(assignment.originAirportId);
    const destination = airportsById.get(assignment.destinationAirportId);
    if (
      origin === undefined ||
      destination === undefined ||
      !origin.active ||
      !destination.active
    ) {
      continue;
    }

    const template = templatesByKey.get(
      templateKey(airframe.cabinTemplateId, airframe.ownerId, airframe.modelId),
    );
    if (template === undefined) {
      continue;
    }

    const layoutResult = calculateCabinLayout(model, template.sections);
    if (!layoutResult.ok) {
      continue;
    }

    const sectionConfigsByCabin = new Map<CabinClass, CabinSectionConfig>();
    for (const sectionConfig of template.sections) {
      sectionConfigsByCabin.set(sectionConfig.cabin, sectionConfig);
    }

    const distanceKm = computeDistanceKm(origin, destination);
    const flightMinutes = computeBlockMinutes(distanceKm, model.cruiseSpeedKts);
    if (!Number.isFinite(flightMinutes) || flightMinutes <= 0) {
      continue;
    }
    const reliability = computeReliability(airframe, model);

    const cabins: CabinOffer[] = [];
    let cabinsValid = true;
    for (const section of layoutResult.layout.sections) {
      const sectionConfig = sectionConfigsByCabin.get(section.cabin);
      const fare = readCabinFare(assignment.fares, section.cabin);
      const seatsOffered = Math.max(1, Math.round(section.seats * assignment.frequencyPerTurn));
      if (
        sectionConfig === undefined ||
        !isPositiveSafeInteger(fare) ||
        !Number.isSafeInteger(seatsOffered) ||
        seatsOffered <= 0
      ) {
        cabinsValid = false;
        break;
      }
      const hardwareQuality = computeCabinQuality({
        cabin: section.cabin,
        seatWidthIn: section.seatWidthIn,
        pitchIn: sectionConfig.pitchIn,
        seatType: sectionConfig.seatType,
        amenities: sectionConfig.amenities,
        aisleCount: model.aisleCount,
        ageTurns: airframe.ageTurns,
        expectedLifespanTurns: model.expectedLifespanTurns,
        distanceKm,
      });
      const profile = readCabinServiceProfile(assignment.serviceByCabin, section.cabin);
      const serviceScore = computeOnboardServiceScore(section.cabin, flightMinutes, profile);
      const quality = blendCabinQuality(hardwareQuality, serviceScore, flightMinutes);
      cabins.push({
        cabin: section.cabin,
        seatsOffered,
        fare,
        quality,
      });
    }

    if (!cabinsValid || cabins.length === 0) {
      continue;
    }

    cabins.sort((left, right) => CABIN_RANK[left.cabin] - CABIN_RANK[right.cabin]);

    emittedIds.add(outboundId);
    edges.push({
      id: outboundId,
      airlineId: assignment.airlineId,
      originAirportId: assignment.originAirportId,
      destinationAirportId: assignment.destinationAirportId,
      frequencyPerTurn: assignment.frequencyPerTurn,
      flightMinutes,
      reliability,
      groundQuality: assignment.groundQuality,
      cabins,
    });

    if (returnId !== null) {
      emittedIds.add(returnId);
      edges.push({
        id: returnId,
        airlineId: assignment.airlineId,
        originAirportId: assignment.destinationAirportId,
        destinationAirportId: assignment.originAirportId,
        frequencyPerTurn: assignment.frequencyPerTurn,
        flightMinutes,
        reliability,
        groundQuality: assignment.groundQuality,
        cabins: cabins.map((cabinOffer) => ({ ...cabinOffer })),
      });
    }
  }

  edges.sort((left, right) => compareUtf16(left.id, right.id));
  return edges;
}
