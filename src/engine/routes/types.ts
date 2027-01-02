import type { CargoSnapshot } from '@/engine/cargo/types';
import type { CabinClass, DemandSnapshot } from '@/engine/demand/types';
import type {
  AirframeInstance,
  FleetTurnResult,
  OnboardServiceProfile,
  RouteAssignment,
  RouteDirectionMode,
  RouteServiceMode,
} from '@/engine/fleet/types';
import type { SimulationState } from '@/engine/state';

export interface RouteRemovalPreview {
  readonly targetRouteId: string;
  readonly orphanedRouteIds: readonly string[];
  readonly autoPausedRouteIds: readonly string[];
}

export interface RoutePausePreview {
  readonly targetRouteId: string;
  readonly autoPausedRouteIds: readonly string[];
}

export type AirframeRebaseCheck =
  | {
      readonly allowed: true;
      readonly removedRouteIds: readonly string[];
    }
  | {
      readonly allowed: false;
      readonly currentHomeBaseId: string | null;
    };

export interface AirframeUtilization {
  readonly usedMinutes: number;
  readonly maxMinutes: number;
  readonly remainingMinutes: number;
  readonly utilizationRatio: number;
}

export type HaulBucket = 'short_haul' | 'medium_haul' | 'long_haul';

export type PartialOnboardServiceByCabin = Readonly<
  Partial<Record<CabinClass, Readonly<Partial<OnboardServiceProfile>>>>
>;

export interface CreateRouteInput {
  readonly airframeId: string;
  readonly airlineId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly directionMode: RouteDirectionMode;
  readonly serviceMode: RouteServiceMode;
  readonly frequencyPerTurn: number;
  readonly fares?: Readonly<Partial<Record<CabinClass, number>>>;
  readonly cargoRatePerTon?: number | null;
  readonly serviceByCabin?: PartialOnboardServiceByCabin;
  readonly groundQuality?: number;
}

export interface RouteEligibilityInput {
  readonly airframeId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly directionMode: RouteDirectionMode;
  readonly stagedHomeBaseAirportId?: string;
}

export type RouteEligibilityResult =
  | {
      readonly ok: true;
      readonly stagedState: SimulationState;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export interface UpdateRoutePatch {
  readonly frequencyPerTurn?: number;
  readonly fares?: Readonly<Partial<Record<CabinClass, number>>>;
  readonly cargoRatePerTon?: number | null;
  readonly serviceByCabin?: PartialOnboardServiceByCabin;
  readonly serviceMode?: RouteServiceMode;
  readonly groundQuality?: number;
  readonly directionMode?: RouteDirectionMode;
}

export type RouteCommandResult =
  | {
      readonly ok: true;
      readonly state: SimulationState;
      readonly route: RouteAssignment;
      readonly utilization: AirframeUtilization;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export type PauseRouteResult =
  | {
      readonly ok: true;
      readonly state: SimulationState;
      readonly pausedRouteIds: readonly string[];
      readonly freedMinutes: number;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export type DeleteRouteResult =
  | {
      readonly ok: true;
      readonly state: SimulationState;
      readonly removedRouteIds: readonly string[];
      readonly autoPausedRouteIds: readonly string[];
      readonly freedMinutes: number;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export interface RebaseAirframeOptions {
  readonly clearOrphaned?: boolean;
}

export type RebaseAirframeResult =
  | {
      readonly ok: true;
      readonly state: SimulationState;
      readonly airframe: AirframeInstance;
      readonly removedRouteIds: readonly string[];
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

export interface RouteFinancialRecord {
  readonly assignmentId: string;
  readonly airframeId: string;
  readonly airlineId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly passengersBoarded: number;
  readonly cargoCarriedTons: number;
  readonly passengerRevenue: number;
  readonly cargoRevenue: number;
  readonly serviceCost: number;
  readonly grossContribution: number;
}

export interface AirlineFinancialSummary {
  readonly airlineId: string;
  readonly passengerRevenue: number;
  readonly cargoRevenue: number;
  readonly fuelCost: number;
  readonly maintenanceCost: number;
  readonly operatingCost: number;
  readonly serviceCost: number;
  readonly netIncome: number;
}

export interface TurnFinancialSnapshot {
  readonly byRoute: readonly RouteFinancialRecord[];
  readonly byAirline: readonly AirlineFinancialSummary[];
  readonly totalPassengerRevenue: number;
  readonly totalCargoRevenue: number;
  readonly totalOperatingCost: number;
  readonly totalServiceCost: number;
  readonly totalNetIncome: number;
}

export interface SimulationTurnOptions {
  readonly fuelPricePerKg?: number;
}

export type SimulationTurnResult =
  | {
      readonly ok: true;
      readonly state: SimulationState;
      readonly fleetTurn: FleetTurnResult;
      readonly demandSnapshot: DemandSnapshot;
      readonly cargoSnapshot: CargoSnapshot;
      readonly financials: TurnFinancialSnapshot;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };
