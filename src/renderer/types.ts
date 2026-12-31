import type {
  AirlineDisplayMeta,
  CabinClass,
  DemandDiagnostics,
  PassengerSegment,
  RegionAirlineSnapshot,
} from '@/engine';

export const GLOBE_RADIUS = 1;
export const BORDERS_RADIUS = 1.002;
export const CATCHMENT_RADIUS = 1.004;
export const OD_DEMAND_RADIUS = 1.0055;
export const ROUTE_BASE_RADIUS = 1.0065;
export const ROUTE_MAX_ARCH_HEIGHT = 0.0835;
export const ROUTE_LANE_OFFSET = 0.0095;
export const AIRPORT_PIN_RADIUS = 1.008;
export const ATMOSPHERE_RADIUS = 1.06;

export const CAMERA_LAT_LIMIT = 82;
export const CAMERA_ZOOM_MIN = 0.72;
export const CAMERA_ZOOM_MAX = 4.0;
export const CAMERA_FOV_DEG = 38;
export const CAMERA_NEAR = 0.1;
export const CAMERA_FAR = 100;
export const CAMERA_SURFACE_OFFSET_FACTOR = 2.25;

export const INSPECTOR_FOCUS_ZOOM = 2.4;

export interface Disposable {
  dispose(): void;
}

export interface LatLon {
  readonly lat: number;
  readonly lon: number;
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface CameraState {
  readonly lat: number;
  readonly lon: number;
  readonly zoom: number;
}

export const CAMERA_PRESET_GLOBAL: CameraState = {
  lat: 18,
  lon: -20,
  zoom: 1.0,
};

export const CAMERA_PRESET_BRAZIL: CameraState = {
  lat: -15,
  lon: -42,
  zoom: 2.6,
};

export type ProjectionMode = 'perspective' | 'orthographic';

export type PointerKind = 'mouse' | 'touch';

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
  readonly visible: boolean;
}

export interface PickResult {
  readonly type: 'airport' | 'route';
  readonly id: string;
  readonly screenDistPx: number;
}

export type OverlayId =
  'terrain' | 'borders' | 'catchments' | 'odDemand' | 'routes' | 'airports' | 'atmosphere';

export interface OverlayDescriptor {
  readonly id: string;
  readonly label: string;
  readonly order: number;
  readonly defaultVisible: boolean;
  readonly toggleable: boolean;
}

export type TerrainPreset = 'earth' | 'slate';

export type AirlineFilter = 'ALL' | (string & {});

export interface GlobeFilters {
  readonly airlineId: AirlineFilter;
  readonly cabinClass: CabinClass | 'ALL';
  readonly spillOnly: boolean;
  readonly terrainPreset: TerrainPreset;
}

export type SelectionEntity =
  | { readonly type: 'airport'; readonly id: string }
  | { readonly type: 'route'; readonly id: string };

export type OverlayVisibility = Readonly<Record<string, boolean>>;

export interface GlobeRenderState {
  readonly filters: GlobeFilters;
  readonly selected: SelectionEntity | null;
  readonly hovered: SelectionEntity | null;
  readonly visibility: OverlayVisibility;
}

export interface CabinSliceVM {
  readonly cabin: CabinClass;
  readonly seatsOffered: number;
  readonly passengersBoarded: number;
  readonly localPassengers: number;
  readonly connectingPassengers: number;
  readonly roundTripPassengers: number;
  readonly oneWayPassengers: number;
  readonly passengersBySegment: Readonly<Record<PassengerSegment, number>>;
  readonly loadFactor: number;
  readonly revenue: number;
  readonly spilledDemand: number;
  readonly colorHex: number;
}

export interface AirportNodeVM {
  readonly id: string;
  readonly name: string;
  readonly city: string;
  readonly countryCode: string;
  readonly lat: number;
  readonly lon: number;
  readonly unitPos: Vec3;
  readonly regionIds: readonly string[];
  readonly isPureAirsideHub: boolean;
  readonly boardedTotal: number;
  readonly spilledTotal: number;
  readonly routeCount: number;
  readonly airlineIds: readonly string[];
}

export interface RouteLegVM {
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly flightEdgeIds: readonly string[];
  readonly cabinMask: number;
  readonly seatsOffered: number;
  readonly passengersBoarded: number;
  readonly localPassengers: number;
  readonly connectingPassengers: number;
  readonly roundTripPassengers: number;
  readonly oneWayPassengers: number;
  readonly passengersBySegment: Readonly<Record<PassengerSegment, number>>;
  readonly loadFactor: number;
  readonly revenue: number;
  readonly spilledDemand: number;
  readonly colorHex: number;
  readonly cabins: Readonly<Partial<Record<CabinClass, CabinSliceVM>>>;
  readonly cargoCarriedTons?: number;
  readonly cargoCapacityTons?: number;
  readonly cargoSpilledTons?: number;
  readonly cargoLoadFactor?: number;
}

export interface RouteCorridorVM {
  readonly id: string;
  readonly airlineId: string;
  readonly airlineName: string;
  readonly minAirportId: string;
  readonly maxAirportId: string;
  readonly startUnit: Vec3;
  readonly endUnit: Vec3;
  readonly distanceKm: number;
  readonly angularSeparationRad: number;
  readonly archHeight: number;
  readonly apexRadius: number;
  readonly laneRank: number;
  readonly forwardLeg: RouteLegVM | null;
  readonly reverseLeg: RouteLegVM | null;
  readonly cabinMask: number;
  readonly seatsOffered: number;
  readonly passengersBoarded: number;
  readonly localPassengers: number;
  readonly connectingPassengers: number;
  readonly roundTripPassengers: number;
  readonly oneWayPassengers: number;
  readonly passengersBySegment: Readonly<Record<PassengerSegment, number>>;
  readonly loadFactor: number;
  readonly revenue: number;
  readonly spilledDemand: number;
  readonly colorHex: number;
  readonly cabins: Readonly<Partial<Record<CabinClass, CabinSliceVM>>>;
  readonly cargoCarriedTons?: number;
  readonly cargoCapacityTons?: number;
  readonly cargoSpilledTons?: number;
  readonly cargoLoadFactor?: number;
}

export interface OdChordVM {
  readonly id: string;
  readonly regionAId: string;
  readonly regionBId: string;
  readonly startUnit: Vec3;
  readonly endUnit: Vec3;
  readonly distanceKm: number;
  readonly potentialDemand: number;
  readonly boardedDemand: number;
  readonly spilledDemand: number;
  readonly doNotFlyDemand: number;
}

export interface GroundBridgeVM {
  readonly id: string;
  readonly regionId: string;
  readonly airportId: string;
  readonly regionUnit: Vec3;
  readonly airportUnit: Vec3;
  readonly travelMinutes: number;
  readonly transitCost: number;
}

export interface RegionCatchmentVM {
  readonly id: string;
  readonly name: string;
  readonly countryCode: string;
  readonly lat: number;
  readonly lon: number;
  readonly unitPos: Vec3;
  readonly airportIds: readonly string[];
  readonly airlines: readonly RegionAirlineSnapshot[];
}

export interface GlobeViewModel {
  readonly turnNumber: number;
  readonly airports: readonly AirportNodeVM[];
  readonly airportsById: Readonly<Record<string, AirportNodeVM>>;
  readonly routes: readonly RouteCorridorVM[];
  readonly routesById: Readonly<Record<string, RouteCorridorVM>>;
  readonly odChords: readonly OdChordVM[];
  readonly allOdChords: readonly OdChordVM[];
  readonly odChordsByRegion: Readonly<Record<string, readonly OdChordVM[]>>;
  readonly bridges: readonly GroundBridgeVM[];
  readonly regionsById: Readonly<Record<string, RegionCatchmentVM>>;
  readonly airlineIds: readonly string[];
  readonly airlinesById: Readonly<Record<string, AirlineDisplayMeta>>;
  readonly playerAirlineId: string;
  readonly playerBoardedTotal: number;
  readonly playerRevenueTotal: number;
  readonly playerSpilledTotal: number;
  readonly diagnostics: DemandDiagnostics;
  readonly warnings: readonly string[];
}

export interface GlobeView {
  readonly engineKind: 'webgl' | 'canvas2d';
  getOverlays(): readonly OverlayDescriptor[];
  setViewModel(vm: GlobeViewModel): void;
  setRenderState(state: GlobeRenderState): void;
  focusView(target: CameraState, instant?: boolean): void;
  setOverlayVisible(overlayId: string, visible: boolean): void;
  onSelect(cb: (entity: SelectionEntity | null) => void): () => void;
  onHover(cb: (entity: SelectionEntity | null) => void): () => void;
  onRenderActivity(cb: (active: boolean) => void): () => void;
  onStatusMessage(cb: (message: string | null) => void): () => void;
  dispose(): void;
}
