import type { GeoPoint } from '@/engine/demand/geo';
import type { CabinClass } from '@/engine/demand/types';
import type { ResolvedWorld } from '@/engine/world/types';

export type RegulatoryAuthority = 'FAA' | 'EASA' | 'CAAC' | 'ANAC' | 'UK_CAA' | 'JCAB' | 'DEFAULT';

export type AircraftRole = 'passenger' | 'freighter' | 'combi';

export interface ManufacturerSeed {
  readonly id: string;
  readonly name: string;
  readonly countryCode: string;
  readonly foundedYear: number;
  readonly closedYear: number | null;
}

export interface AircraftModelSeed {
  readonly id: string;
  readonly manufacturerId: string;
  readonly family: string;
  readonly name: string;
  readonly role: AircraftRole;
  readonly launchYear: number;
  readonly endOfProductionYear: number | null;
  readonly cruiseSpeedKts: number;
  readonly rangeKm: number;
  readonly minRunwayFt: number;
  readonly certifications: readonly RegulatoryAuthority[];
  readonly cabinLengthIn: number;
  readonly cabinWidthIn: number;
  readonly aisleCount: 0 | 1 | 2;
  readonly aisleWidthIn: number;
  readonly galleyLavLengthIn: number;
  readonly maxExitLimit: number;
  readonly bellyCargoTons: number;
  readonly totalCargoTons: number;
  readonly listPrice: number;
  readonly fuelBurnPerHour: number;
  readonly baseMaintenancePerTurn: number;
  readonly baseMaintenancePerFlightHour: number;
  readonly expectedLifespanTurns: number;
  readonly baseLeadTurns: number;
  readonly monthlyProductionRate: number;
}

export type OwnershipType = 'owned';

export type AirframeStatus = 'on_order' | 'active' | 'stored' | 'retired';

export type SeatType = 'standard' | 'recliner' | 'angle_flat' | 'lie_flat' | 'suite';

export interface CabinAmenities {
  readonly wifi: boolean;
  readonly power: boolean;
  readonly ife: boolean;
}

export interface CabinSectionConfig {
  readonly cabin: CabinClass;
  readonly lengthShare: number;
  readonly abreastLayout: string;
  readonly pitchIn: number;
  readonly seatType: SeatType;
  readonly amenities: CabinAmenities;
}

export interface CabinTemplate {
  readonly templateId: string;
  readonly airlineId: string;
  readonly modelId: string;
  readonly name: string;
  readonly sections: readonly CabinSectionConfig[];
}

export type RouteServiceMode = 'passenger' | 'cargo' | 'both';

export type RouteDirectionMode = 'round_trip' | 'one_way';

export type RouteStatus = 'active' | 'paused';

export type OnboardServiceItem =
  | 'light_snack'
  | 'hot_meal'
  | 'non_alcoholic_beverages'
  | 'alcoholic_beverages'
  | 'headphones'
  | 'blanket_and_pillow'
  | 'amenity_kit';

export type ServiceAvailability = 'free' | 'unavailable';

export type OnboardServiceProfile = Readonly<Record<OnboardServiceItem, ServiceAvailability>>;

export interface RouteAssignment {
  readonly assignmentId: string;
  readonly airframeId: string;
  readonly airlineId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly directionMode: RouteDirectionMode;
  readonly status: RouteStatus;
  readonly serviceMode: RouteServiceMode;
  readonly frequencyPerTurn: number;
  readonly fares: Readonly<Partial<Record<CabinClass, number>>>;
  readonly cargoRatePerTon: number | null;
  readonly serviceByCabin: Readonly<Partial<Record<CabinClass, OnboardServiceProfile>>>;
  readonly groundQuality: number;
}

export interface AirframeInstance {
  readonly airframeId: string;
  readonly modelId: string;
  readonly ownerId: string;
  readonly ownershipType: OwnershipType;
  readonly status: AirframeStatus;
  readonly orderTurn: number;
  readonly deliveryTurn: number;
  readonly ageTurns: number;
  readonly flightHours: number;
  readonly condition: number;
  readonly cabinTemplateId: string | null;
  readonly homeBaseAirportId: string | null;
}

export interface ManufacturerBacklogState {
  readonly queuedUnits: number;
}

export interface PlaceAircraftOrderRequest {
  readonly model: AircraftModelSeed;
  readonly ownerId: string;
  readonly currentTurn: number;
  readonly startYear: number;
  readonly startMonthIndex: number;
  readonly cabinTemplateId?: string | null;
  readonly availableCash?: number;
  readonly homeBaseAirportId?: string | null;
}

export type PlaceAircraftOrderResult =
  | {
      readonly ok: true;
      readonly fleet: FleetState;
      readonly airframe: AirframeInstance;
      readonly purchaseCost: number;
      readonly remainingCash: number | null;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export interface FleetState {
  readonly nextAirframeSeq: number;
  readonly nextRouteSeq: number;
  readonly airframes: readonly AirframeInstance[];
  readonly cabinTemplates: readonly CabinTemplate[];
  readonly manufacturerBacklog: Readonly<Record<string, ManufacturerBacklogState>>;
  readonly routeAssignments: readonly RouteAssignment[];
}

export interface AirframeOperatingCost {
  readonly fuelCost: number;
  readonly maintenanceCost: number;
  readonly totalCost: number;
}

export interface AirframeEconomicsRecord {
  readonly airframeId: string;
  readonly modelId: string;
  readonly status: AirframeStatus;
  readonly marketValue: number;
  readonly fuelCost: number;
  readonly maintenanceCost: number;
  readonly totalOperatingCost: number;
}

export interface FleetEconomicsSummary {
  readonly totalMarketValue: number;
  readonly totalFuelCost: number;
  readonly totalMaintenanceCost: number;
  readonly totalOperatingCost: number;
  readonly activeCount: number;
  readonly onOrderCount: number;
  readonly storedCount: number;
  readonly retiredCount: number;
  readonly byAirframe: readonly AirframeEconomicsRecord[];
}

export interface FleetTurnContext {
  readonly modelsById: Readonly<Record<string, AircraftModelSeed>>;
  readonly airportCoordsById: Readonly<Record<string, GeoPoint>>;
  readonly currentYear: number;
  readonly fuelPricePerKg?: number;
}

export type FleetTurnNotificationKind = 'delivered' | 'retired';

export interface FleetTurnNotification {
  readonly kind: FleetTurnNotificationKind;
  readonly airframeId: string;
  readonly modelId: string;
  readonly message: string;
}

export interface FleetTurnResult {
  readonly fleet: FleetState;
  readonly economics: FleetEconomicsSummary;
  readonly deliveredAirframeIds: readonly string[];
  readonly retiredAirframeIds: readonly string[];
  readonly notifications: readonly FleetTurnNotification[];
}

export type RouteValidationReasonCode =
  | 'AIRFRAME_INACTIVE'
  | 'OWNERSHIP_MISMATCH'
  | 'AIRPORT_UNAVAILABLE'
  | 'ROLE_INCOMPATIBLE'
  | 'CERTIFICATION_REQUIRED'
  | 'RUNWAY_UNKNOWN'
  | 'RUNWAY_TOO_SHORT'
  | 'RANGE_EXCEEDED'
  | 'CABIN_OR_FARE_INVALID'
  | 'CARGO_RATE_INVALID'
  | 'SCHEDULE_INVALID'
  | 'UTILIZATION_EXCEEDED';

export interface ValidateRouteAssignmentInput {
  readonly fleet: Readonly<FleetState>;
  readonly assignment: Readonly<RouteAssignment>;
  readonly resolvedWorld: Readonly<ResolvedWorld>;
}

export type RouteValidationResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reasonCode: RouteValidationReasonCode;
      readonly message: string;
    };

export const EMPTY_FLEET_STATE: FleetState = Object.freeze({
  nextAirframeSeq: 1,
  nextRouteSeq: 1,
  airframes: Object.freeze([]),
  cabinTemplates: Object.freeze([]),
  manufacturerBacklog: Object.freeze({}),
  routeAssignments: Object.freeze([]),
});

export function createEmptyFleetState(): FleetState {
  return {
    nextAirframeSeq: 1,
    nextRouteSeq: 1,
    airframes: [],
    cabinTemplates: [],
    manufacturerBacklog: {},
    routeAssignments: [],
  };
}
