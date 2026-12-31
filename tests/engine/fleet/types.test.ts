import { describe, expect, it } from 'vitest';
import { createEmptyFleetState, EMPTY_FLEET_STATE } from '@/engine';
import type {
  AircraftModelSeed,
  AircraftRole,
  AirframeInstance,
  AirframeStatus,
  CabinAmenities,
  CabinSectionConfig,
  CabinTemplate,
  FleetState,
  ManufacturerBacklogState,
  ManufacturerSeed,
  OnboardServiceItem,
  OnboardServiceProfile,
  OwnershipType,
  RegulatoryAuthority,
  RouteAssignment,
  RouteDirectionMode,
  RouteServiceMode,
  RouteStatus,
  SeatType,
  ServiceAvailability,
} from '@/engine';

describe('fleet types and empty-state helpers', () => {
  it('creates an empty fleet state with sequence starting at 1', () => {
    const state = createEmptyFleetState();

    expect(state).toEqual({
      nextAirframeSeq: 1,
      nextRouteSeq: 1,
      airframes: [],
      cabinTemplates: [],
      manufacturerBacklog: {},
      routeAssignments: [],
    });
  });

  it('returns fresh distinct collections on repeated createEmptyFleetState calls', () => {
    const first = createEmptyFleetState();
    const second = createEmptyFleetState();

    expect(first).not.toBe(second);
    expect(first.airframes).not.toBe(second.airframes);
    expect(first.cabinTemplates).not.toBe(second.cabinTemplates);
    expect(first.manufacturerBacklog).not.toBe(second.manufacturerBacklog);
    expect(first.routeAssignments).not.toBe(second.routeAssignments);

    expect(Object.isFrozen(first)).toBe(false);
    expect(Object.isFrozen(first.airframes)).toBe(false);
    expect(Object.isFrozen(first.cabinTemplates)).toBe(false);
    expect(Object.isFrozen(first.manufacturerBacklog)).toBe(false);
    expect(Object.isFrozen(first.routeAssignments)).toBe(false);
  });

  it('exports a deeply frozen EMPTY_FLEET_STATE sentinel', () => {
    expect(EMPTY_FLEET_STATE).toEqual({
      nextAirframeSeq: 1,
      nextRouteSeq: 1,
      airframes: [],
      cabinTemplates: [],
      manufacturerBacklog: {},
      routeAssignments: [],
    });

    expect(Object.isFrozen(EMPTY_FLEET_STATE)).toBe(true);
    expect(Object.isFrozen(EMPTY_FLEET_STATE.airframes)).toBe(true);
    expect(Object.isFrozen(EMPTY_FLEET_STATE.cabinTemplates)).toBe(true);
    expect(Object.isFrozen(EMPTY_FLEET_STATE.manufacturerBacklog)).toBe(true);
    expect(Object.isFrozen(EMPTY_FLEET_STATE.routeAssignments)).toBe(true);

    expect(Reflect.set(EMPTY_FLEET_STATE, 'nextAirframeSeq', 2)).toBe(false);
    expect(EMPTY_FLEET_STATE.nextAirframeSeq).toBe(1);
    expect(Reflect.set(EMPTY_FLEET_STATE, 'nextRouteSeq', 2)).toBe(false);
    expect(EMPTY_FLEET_STATE.nextRouteSeq).toBe(1);
    expect(Reflect.set(EMPTY_FLEET_STATE.manufacturerBacklog, 'a320neo', { queuedUnits: 1 })).toBe(
      false,
    );
    expect(EMPTY_FLEET_STATE.manufacturerBacklog).toEqual({});
  });

  it('supports strongly typed catalog, cabin, airframe, backlog, and route assignment values', () => {
    const manufacturer: ManufacturerSeed = {
      id: 'airbus',
      name: 'Airbus',
      countryCode: 'FR',
      foundedYear: 1970,
      closedYear: null,
    };
    const role: AircraftRole = 'passenger';
    const certifications: readonly RegulatoryAuthority[] = ['EASA', 'FAA'];
    const seatType: SeatType = 'standard';
    const amenities: CabinAmenities = { wifi: false, power: false, ife: false };
    const section: CabinSectionConfig = {
      cabin: 'economy',
      lengthShare: 1,
      abreastLayout: '3-3',
      pitchIn: 30,
      seatType,
      amenities,
    };
    const ownershipType: OwnershipType = 'owned';
    const status: AirframeStatus = 'on_order';
    const serviceMode: RouteServiceMode = 'both';
    const model: AircraftModelSeed = {
      id: 'a320neo',
      manufacturerId: manufacturer.id,
      family: 'A320neo',
      name: 'Airbus A320neo',
      role,
      launchYear: 2016,
      endOfProductionYear: null,
      cruiseSpeedKts: 447,
      rangeKm: 6300,
      minRunwayFt: 6500,
      certifications,
      cabinLengthIn: 1080,
      cabinWidthIn: 145,
      aisleCount: 1,
      aisleWidthIn: 19,
      galleyLavLengthIn: 150,
      maxExitLimit: 194,
      bellyCargoTons: 12,
      totalCargoTons: 12,
      listPrice: 110600000,
      fuelBurnPerHour: 2150,
      baseMaintenancePerTurn: 180000,
      baseMaintenancePerFlightHour: 950,
      expectedLifespanTurns: 300,
      baseLeadTurns: 6,
      monthlyProductionRate: 50,
    };
    const template: CabinTemplate = {
      templateId: 'tpl-default-al1-a320neo',
      airlineId: 'al1',
      modelId: model.id,
      name: 'Airbus A320neo Standard Economy',
      sections: [section],
    };
    const airframe: AirframeInstance = {
      airframeId: 'af-000001',
      modelId: model.id,
      ownerId: 'al1',
      ownershipType,
      status,
      orderTurn: 0,
      deliveryTurn: 6,
      ageTurns: 0,
      flightHours: 0,
      condition: 1,
      cabinTemplateId: template.templateId,
      homeBaseAirportId: 'JFK',
    };
    const directionMode: RouteDirectionMode = 'round_trip';
    const routeStatus: RouteStatus = 'active';
    const availability: ServiceAvailability = 'free';
    const item: OnboardServiceItem = 'light_snack';
    const serviceProfile: OnboardServiceProfile = {
      light_snack: availability,
      hot_meal: 'unavailable',
      non_alcoholic_beverages: 'free',
      alcoholic_beverages: 'unavailable',
      headphones: 'unavailable',
      blanket_and_pillow: 'unavailable',
      amenity_kit: 'unavailable',
    };
    const backlog: ManufacturerBacklogState = { queuedUnits: 1 };
    const assignment: RouteAssignment = {
      assignmentId: 'ra-000001',
      airframeId: airframe.airframeId,
      airlineId: 'al1',
      originAirportId: 'JFK',
      destinationAirportId: 'LHR',
      directionMode,
      status: routeStatus,
      serviceMode,
      frequencyPerTurn: 30,
      fares: { economy: 450 },
      cargoRatePerTon: 1200,
      serviceByCabin: { economy: serviceProfile },
      groundQuality: 0.8,
    };
    const fleet: FleetState = {
      nextAirframeSeq: 2,
      nextRouteSeq: 2,
      airframes: [airframe],
      cabinTemplates: [template],
      manufacturerBacklog: { [model.id]: backlog },
      routeAssignments: [assignment],
    };

    expect(fleet.nextAirframeSeq).toBe(2);
    expect(fleet.nextRouteSeq).toBe(2);
    expect(fleet.airframes[0]?.ownershipType).toBe('owned');
    expect(fleet.airframes[0]?.homeBaseAirportId).toBe('JFK');
    expect(fleet.cabinTemplates[0]?.sections[0]?.amenities).toEqual({
      wifi: false,
      power: false,
      ife: false,
    });
    expect(fleet.manufacturerBacklog['a320neo']).toEqual({ queuedUnits: 1 });
    expect(fleet.routeAssignments[0]?.serviceMode).toBe('both');
    expect(fleet.routeAssignments[0]?.directionMode).toBe('round_trip');
    expect(fleet.routeAssignments[0]?.status).toBe('active');
    expect(fleet.routeAssignments[0]?.cargoRatePerTon).toBe(1200);
    expect(fleet.routeAssignments[0]?.serviceByCabin.economy?.[item]).toBe('free');
  });
});
