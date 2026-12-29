export { nextRandom, normalizeSeed } from '@/engine/rng';
export type { RandomResult } from '@/engine/rng';
export { createInitialState } from '@/engine/state';
export type { SimulationState } from '@/engine/state';
export { advanceTurn } from '@/engine/turn';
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
