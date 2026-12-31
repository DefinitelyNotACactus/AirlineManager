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
