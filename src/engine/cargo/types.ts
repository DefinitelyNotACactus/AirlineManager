export type CargoServiceMode = 'cargo' | 'both';

export interface CargoEdge {
  readonly id: string;
  readonly airlineId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly serviceMode: CargoServiceMode;
  readonly cargoCapacityTons: number;
  readonly frequencyPerTurn: number;
  readonly flightMinutes: number;
  readonly reliability: number;
  readonly cargoRatePerTon?: number;
}

export interface FlightCargoSnapshot {
  readonly cargoEdgeId: string;
  readonly airlineId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly serviceMode: CargoServiceMode;
  readonly capacityTons: number;
  readonly demandTons: number;
  readonly carriedTons: number;
  readonly spilledTons: number;
  readonly loadFactor: number;
}

export interface OdCargoMarketSnapshot {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly distanceKm: number;
  readonly potentialTons: number;
  readonly carriedTons: number;
  readonly spilledTons: number;
}

export interface CargoDiagnostics {
  readonly totalPotentialTons: number;
  readonly totalCarriedTons: number;
  readonly totalSpilledTons: number;
  readonly evaluatedOdPairs: number;
  readonly activeCargoEdges: number;
}

export interface CargoSnapshot {
  readonly flightCargos: readonly FlightCargoSnapshot[];
  readonly odCargoMarkets: readonly OdCargoMarketSnapshot[];
  readonly diagnostics: CargoDiagnostics;
}

export type CargoEngineResult =
  | { readonly ok: true; readonly snapshot: CargoSnapshot }
  | { readonly ok: false; readonly message: string };
