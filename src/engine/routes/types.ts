import type { CabinClass } from '@/engine/demand/types';
import type {
  AirframeInstance,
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
