export { nextRandom, normalizeSeed } from '@/engine/rng';
export type { RandomResult } from '@/engine/rng';
export { createInitialState } from '@/engine/state';
export type { CreateInitialStateOptions, SimulationState } from '@/engine/state';
export { advanceTurn, resolveSimulationTurn } from '@/engine/turn';
export {
  CABIN_CLASSES,
  CABIN_RANK,
  compareUtf16,
  DEFAULT_BRAND_MEMORY,
  DEFAULT_ERA_CONFIG,
  MAX_CANDIDATES_PER_CARRIER_CABIN,
  PASSENGER_SEGMENTS,
  TURN_DURATION_MINUTES,
} from '@/engine/demand/config';
export type {
  AirlineShareSnapshot,
  AirportNode,
  AllianceGroup,
  BrandMemoryLookup,
  CabinClass,
  CabinOffer,
  CandidateItinerary,
  ChoicePoolInput,
  ChoiceProbabilityEntry,
  DemandDiagnostics,
  DemandEngineInput,
  DemandEngineResult,
  DemandSnapshot,
  DirectedExpansion,
  EraConfig,
  FlightCabinSnapshot,
  FlightEdge,
  GroundBridge,
  NormalizedDemandInput,
  OdCandidateSet,
  OdMarketSnapshot,
  OdPotentialMarket,
  OdSegmentSnapshot,
  PassengerSegment,
  PhysicalPath,
  PhysicalPathLeg,
  RegionAffinity,
  RegionAirlineSnapshot,
  RegionalBrandMemory,
  RegionNode,
  SegmentChoiceResult,
  SegmentTripDemand,
  SelectedLegCabin,
  SpilloverAllocationResult,
  SpilloverPoolInput,
  SpilloverPoolOutcome,
  TripType,
  ValidationResult,
} from '@/engine/demand/types';
export { evaluateSegmentChoices } from '@/engine/demand/choice';
export { computeDistanceKm } from '@/engine/demand/geo';
export { buildCandidateItineraries } from '@/engine/demand/itineraries';
export { discoverPhysicalPaths } from '@/engine/demand/paths';
export { computeOdPotentialDemand } from '@/engine/demand/potential';
export { resolveDemandTurn } from '@/engine/demand/resolve';
export { allocateCapacityWithSpillover } from '@/engine/demand/spillover';
export { validateDemandInput } from '@/engine/demand/validate';
export { computeSeasonalFactor, formatTurnLabel, normalizeTurn } from '@/engine/world/calendar';
export { resolveEffectiveWorld } from '@/engine/world/resolve';
export {
  COMPOSITE_KEY_PATTERN,
  COUNTRY_CODE_PATTERN,
  createEmptyWorldDelta,
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  EMPTY_WORLD_DELTA,
  ENTITY_ID_PATTERN,
  FORBIDDEN_RECORD_KEYS,
} from '@/engine/world/types';
export type {
  AccessType,
  AffinityDelta,
  AffinityOptionalField,
  AffinitySeed,
  AirlineDisplayMeta,
  AirportDelta,
  AirportDisplayMeta,
  AirportFrictionField,
  AirportSeed,
  ArithmeticOp,
  AttributionEntry,
  BridgeCostField,
  CampaignWorldDelta,
  DisplayTier,
  GroundBridgeDelta,
  GroundBridgeDisplayMeta,
  GroundBridgeSeed,
  PreviewKpiBaseline,
  RegionDelta,
  RegionDisplayMeta,
  RegionEconomicField,
  RegionSeed,
  ResolvedWorld,
  ScenarioSeed,
  SeasonalityProfile,
  TimedModifierTargetType,
  TimedWorldModifier,
  TimelineEvent,
  TimelineOp,
  TimelineTargetType,
  WorldSeed,
} from '@/engine/world/types';
export {
  buildDefaultCabinTemplate,
  calculateCabinLayout,
  computeCabinQuality,
} from '@/engine/fleet/cabin';
export type {
  CabinLayout,
  CabinLayoutResult,
  CabinQualityInput,
  CalculatedCabinSection,
} from '@/engine/fleet/cabin';
export {
  ABREAST_LAYOUT_PATTERN,
  AIRFRAME_ID_PAD_LENGTH,
  BASE_CONDITION_DECAY_PER_TURN,
  CABIN_LABELS,
  DEFAULT_FUEL_PRICE_PER_KG,
  EASA_COUNTRY_CODES,
  FLIGHT_HOUR_CONDITION_DECAY,
  KNOTS_TO_KMH,
  MAX_UTILIZATION_HOURS_PER_TURN,
  MIN_PITCH_BY_CABIN,
  MIN_SEAT_WIDTH_BY_CABIN,
  OUT_OF_PRODUCTION_VALUE_FACTOR,
  PITCH_SPAN_BY_CABIN,
  RETIREMENT_CONDITION_THRESHOLD,
  SCRAP_FLOOR_RATIO,
  SEAT_TYPE_SCORE,
  SERVICE_MODE_LABELS,
  STORAGE_CONDITION_DECAY_FACTOR,
  STORAGE_MAINTENANCE_FACTOR,
  TEMPLATE_ID_MAX_LENGTH,
  TURNAROUND_BLOCK_BUFFER_MIN,
  WIDTH_SPAN_BY_CABIN,
} from '@/engine/fleet/config';
export {
  computeAgingMultiplier,
  computeAirframeMarketValue,
  computeAirframeOperatingCost,
  summarizeFleetEconomics,
} from '@/engine/fleet/economics';
export { advanceFleetTurn, computeBlockMinutes } from '@/engine/fleet/lifecycle';
export { placeAircraftOrder } from '@/engine/fleet/orders';
export { grantStarterAircraft } from '@/engine/fleet/starter';
export { projectFleetToFlightEdges } from '@/engine/fleet/projectEdges';
export {
  isCertifiedForAuthority,
  resolveRegulatoryAuthority,
  validateRouteAssignment,
} from '@/engine/fleet/restrictions';
export { createEmptyFleetState, EMPTY_FLEET_STATE } from '@/engine/fleet/types';
export type {
  AircraftModelSeed,
  AircraftRole,
  AirframeEconomicsRecord,
  AirframeInstance,
  AirframeOperatingCost,
  AirframeStatus,
  CabinAmenities,
  CabinSectionConfig,
  CabinTemplate,
  FleetEconomicsSummary,
  FleetState,
  FleetTurnContext,
  FleetTurnNotification,
  FleetTurnNotificationKind,
  FleetTurnResult,
  ManufacturerBacklogState,
  ManufacturerSeed,
  OnboardServiceItem,
  OnboardServiceProfile,
  OwnershipType,
  PlaceAircraftOrderRequest,
  PlaceAircraftOrderResult,
  RegulatoryAuthority,
  RouteAssignment,
  RouteDirectionMode,
  RouteServiceMode,
  RouteStatus,
  RouteValidationReasonCode,
  RouteValidationResult,
  SeatType,
  ServiceAvailability,
  ValidateRouteAssignmentInput,
} from '@/engine/fleet/types';
export {
  CARGO_DEMAND_SCALE,
  CARGO_DISTANCE_DECAY_KM,
  CARGO_DISTANCE_REF_KM,
  CARGO_MAX_DISCOUNT_BOOST,
  CARGO_MAX_DISTANCE_FACTOR,
  CARGO_MIN_DISTANCE_FACTOR,
  CARGO_MIN_DISTANCE_KM,
  CARGO_MIN_WEIGHT_MINUTES,
  CARGO_PRICE_ELASTICITY,
  CARGO_REFERENCE_RATE_BASE,
  CARGO_REFERENCE_RATE_PER_KM,
  PAYLOAD_RANGE_KNEE_RATIO,
  PAYLOAD_RANGE_MAX_TAPER,
} from '@/engine/cargo/config';
export { computeEffectiveCargoTons, projectFleetToCargoEdges } from '@/engine/cargo/project';
export { resolveCargoTurn } from '@/engine/cargo/resolve';
export type {
  CargoDiagnostics,
  CargoEdge,
  CargoEngineResult,
  CargoServiceMode,
  CargoSnapshot,
  FlightCargoSnapshot,
  OdCargoMarketSnapshot,
} from '@/engine/cargo/types';
export { resolveTurnCashflow } from '@/engine/routes/cashflow';
export {
  estimateRoute,
  type RouteEstimate,
  type RouteEstimateRange,
} from '@/engine/routes/estimate';
export {
  DEFAULT_ROUTE_GROUND_QUALITY,
  EMPTY_ONBOARD_SERVICE_PROFILE,
  MAX_AIRFRAME_UTILIZATION_MINUTES,
  ONBOARD_SERVICE_ITEMS,
  resolveRouteAssignmentId,
  ROUTE_ID_PAD_LENGTH,
  ROUTE_RETURN_EDGE_SUFFIX,
  SERVICE_ITEM_CABIN_WEIGHT,
  SERVICE_ITEM_HAUL_WEIGHT,
  SERVICE_QUALITY_WEIGHT_BY_HAUL,
  UNIT_COST_BY_SERVICE_ITEM,
  WEEKS_PER_TURN,
} from '@/engine/routes/config';
export {
  createRoute,
  deleteRoute,
  formatRouteRemovalPreviewMessage,
  pauseRoute,
  rebaseAirframe,
  resumeRoute,
  updateRoute,
} from '@/engine/routes/commands';
export {
  canConnectRouteToAirframe,
  canRebaseAirframe,
  findOrphanedRoutes,
  getReachableAirports,
  previewRoutePause,
  previewRouteRemoval,
} from '@/engine/routes/graph';
export {
  blendCabinQuality,
  classifyHaulBucket,
  computeOnboardServiceScore,
  computePerPassengerServiceCost,
  normalizeOnboardServiceProfile,
} from '@/engine/routes/service';
export { preflightRouteEligibility, resolveServiceMode } from '@/engine/routes/eligibility';
export type {
  AirlineFinancialSummary,
  AirframeRebaseCheck,
  AirframeUtilization,
  CreateRouteInput,
  DeleteRouteResult,
  HaulBucket,
  PartialOnboardServiceByCabin,
  PauseRouteResult,
  RebaseAirframeOptions,
  RebaseAirframeResult,
  RouteCommandResult,
  RouteEligibilityInput,
  RouteEligibilityResult,
  RouteFinancialRecord,
  RoutePausePreview,
  RouteRemovalPreview,
  SimulationTurnOptions,
  SimulationTurnResult,
  TurnFinancialSnapshot,
  UpdateRoutePatch,
} from '@/engine/routes/types';
export {
  deriveAssignmentRows,
  type RouteAssignmentEndpoint,
  type RouteAssignmentHistory,
  type RouteAssignmentMetrics,
  type RouteAssignmentRow,
} from '@/engine/routes/assignmentRows';
export {
  deriveAirportRouteStatistics,
  type AirportRegionStatistics,
  type AirportRouteStatistics,
} from '@/engine/routes/airportStatistics';
export {
  computeAirframeUtilization,
  computeMaxWeeklyRouteFrequency,
  computeRouteBlockMinutes,
  getDirectionLegMultiplier,
  weeklyFrequencyToPerTurn,
} from '@/engine/routes/utilization';
