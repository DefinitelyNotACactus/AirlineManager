export type PassengerSegment = 'budget' | 'leisure' | 'business' | 'first';

export type CabinClass = 'economy' | 'premium_economy' | 'business' | 'first';

export type TripType = 'round_trip' | 'one_way';

export interface RegionNode {
  readonly id: string;
  readonly lat: number;
  readonly lon: number;
  readonly population: number;
  readonly gdpPerCapita: number;
  readonly tourismAppeal: number;
  readonly businessIndex: number;
  readonly seasonalityFactor: number;
}

export interface RegionAffinity {
  readonly regionAId: string;
  readonly regionBId: string;
  readonly affinityMultiplier: number;
  readonly railCompetitionFactor?: number;
  readonly oneWayShareOverride?: number;
}

export interface AirportNode {
  readonly id: string;
  readonly lat: number;
  readonly lon: number;
  readonly active: boolean;
  readonly minConnectionMinutes: number;
  readonly transferFrictionMinutes: number;
}

export interface GroundBridge {
  readonly regionId: string;
  readonly airportId: string;
  readonly travelMinutes: number;
  readonly transitCost: number;
}

export interface CabinOffer {
  readonly cabin: CabinClass;
  readonly seatsOffered: number;
  readonly fare: number;
  readonly quality: number;
}

export interface FlightEdge {
  readonly id: string;
  readonly airlineId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly frequencyPerTurn: number;
  readonly flightMinutes: number;
  readonly reliability: number;
  readonly groundQuality: number;
  readonly cabins: readonly CabinOffer[];
}

export interface RegionalBrandMemory {
  readonly airlineId: string;
  readonly regionId: string;
  readonly awareness: number;
  readonly reputation: number;
  readonly ffpLockIn: number;
}

export interface AllianceGroup {
  readonly id: string;
  readonly airlineIds: readonly string[];
}

export interface EraConfig {
  readonly maxStops: 1 | 2;
  readonly ultraRemoteDistanceKm: number;
  readonly maxCircuityRatio: number;
  readonly maxElapsedTimeRatio: number;
  readonly otaAwarenessFloorBudget: number;
  readonly otaAwarenessFloorLeisure: number;
  readonly hsrMaxDistanceKm: number;
  readonly hsrCompetitiveness: number;
  readonly minShareCutoff: number;
  readonly maxSpilloverIterations: number;
  readonly spilloverResidualThreshold: number;
}

export interface DemandEngineInput {
  readonly regions: readonly RegionNode[];
  readonly affinities?: readonly RegionAffinity[];
  readonly airports: readonly AirportNode[];
  readonly groundBridges: readonly GroundBridge[];
  readonly flightEdges: readonly FlightEdge[];
  readonly brandMemories?: readonly RegionalBrandMemory[];
  readonly alliances?: readonly AllianceGroup[];
  readonly eraConfig?: Partial<EraConfig>;
}

export interface NormalizedDemandInput {
  readonly regions: readonly RegionNode[];
  readonly affinities: readonly RegionAffinity[];
  readonly airports: readonly AirportNode[];
  readonly groundBridges: readonly GroundBridge[];
  readonly flightEdges: readonly FlightEdge[];
  readonly brandMemories: readonly RegionalBrandMemory[];
  readonly alliances: readonly AllianceGroup[];
  readonly eraConfig: EraConfig;
}

export interface SegmentTripDemand {
  readonly total: number;
  readonly roundTrip: number;
  readonly oneWay: number;
}

export interface OdPotentialMarket {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly distanceKm: number;
  readonly effectiveDistanceKm: number;
  readonly totalDemand: number;
  readonly segmentShares: Readonly<Record<PassengerSegment, number>>;
  readonly bySegment: Readonly<Record<PassengerSegment, SegmentTripDemand>>;
}

export interface PhysicalPathLeg {
  readonly flightEdgeId: string;
  readonly airlineId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly flightDistanceKm: number;
  readonly flightMinutes: number;
  readonly layoverMinutesAfter: number;
  readonly frequencyPerTurn: number;
  readonly reliability: number;
  readonly groundQuality: number;
  readonly isAllianceTransferAfter: boolean;
}

export interface PhysicalPath {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly originBridgeMinutes: number;
  readonly originBridgeCost: number;
  readonly destinationBridgeMinutes: number;
  readonly destinationBridgeCost: number;
  readonly odDistanceKm: number;
  readonly totalFlightDistanceKm: number;
  readonly totalElapsedMinutes: number;
  readonly stops: number;
  readonly allianceTransfers: number;
  readonly legs: readonly PhysicalPathLeg[];
}

export interface SelectedLegCabin {
  readonly flightEdgeId: string;
  readonly airlineId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly cabin: CabinClass;
  readonly fare: number;
  readonly quality: number;
  readonly flightDistanceKm: number;
  readonly flightMinutes: number;
  readonly frequencyPerTurn: number;
  readonly reliability: number;
  readonly groundQuality: number;
}

export interface DirectedExpansion {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly targetCabin: CabinClass;
  readonly primaryAirlineId: string;
  readonly legs: readonly SelectedLegCabin[];
  readonly legCabinsKey: string;
  readonly stops: number;
  readonly allianceTransfers: number;
  readonly airFare: number;
  readonly totalCost: number;
  readonly elapsedMinutes: number;
  readonly cabinQuality: number;
  readonly effectiveCabinRank: number;
  readonly groundQuality: number;
  readonly effectiveFrequency: number;
  readonly reliability: number;
  readonly baseDisutility: number;
  readonly path: PhysicalPath;
}

export interface CandidateItinerary {
  readonly itineraryKey: string;
  readonly tripType: TripType;
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly targetCabin: CabinClass;
  readonly primaryAirlineId: string;
  readonly outboundOriginAirportId: string;
  readonly outboundDestinationAirportId: string;
  readonly outboundLegs: readonly SelectedLegCabin[];
  readonly returnLegs: readonly SelectedLegCabin[];
  readonly isNonStop: boolean;
  readonly outboundStops: number;
  readonly returnStops: number;
  readonly averageStops: number;
  readonly allianceTransfers: number;
  readonly airFare: number;
  readonly totalCost: number;
  readonly elapsedMinutes: number;
  readonly cabinQuality: number;
  readonly effectiveCabinRank: number;
  readonly groundQuality: number;
  readonly effectiveFrequency: number;
  readonly reliability: number;
  readonly baseDisutility: number;
  readonly outboundGroundAccessMinutes: number;
  readonly returnGroundAccessMinutes: number;
}

export interface OdCandidateSet {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly odDistanceKm: number;
  readonly oneWay: readonly CandidateItinerary[];
  readonly roundTrip: readonly CandidateItinerary[];
}

export interface BrandMemoryLookup {
  readonly awareness: number;
  readonly reputation: number;
  readonly ffpLockIn: number;
}

export interface ChoicePoolInput {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly odDistanceKm: number;
  readonly segment: PassengerSegment;
  readonly tripType: TripType;
  readonly candidates: readonly CandidateItinerary[];
  readonly railCompetitionFactor?: number;
  readonly brandMemoriesByAirline: Readonly<Record<string, BrandMemoryLookup>>;
}

export interface ChoiceProbabilityEntry {
  readonly itineraryKey: string;
  readonly probability: number;
}

export interface SegmentChoiceResult {
  readonly probabilities: readonly ChoiceProbabilityEntry[];
  readonly doNotFlyProbability: number;
  readonly flyProbability: number;
  readonly inclusiveValueFly: number;
  readonly strataCount: number;
}

export interface SpilloverPoolInput {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly odDistanceKm: number;
  readonly segment: PassengerSegment;
  readonly tripType: TripType;
  readonly potentialDemand: number;
  readonly candidates: readonly CandidateItinerary[];
  readonly railCompetitionFactor?: number;
  readonly brandMemoriesByAirline: Readonly<Record<string, BrandMemoryLookup>>;
}

export interface SpilloverPoolOutcome {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly segment: PassengerSegment;
  readonly tripType: TripType;
  readonly potentialDemand: number;
  readonly unconstrainedPass1FlyDemand: number;
  readonly continuousCommittedFlyDemand: number;
  readonly poolTargetInt: number;
  readonly poolSettledInt: number;
  readonly capBlockedRemainders: number;
  readonly residualSpill: number;
  readonly settledTripsByItinerary: Readonly<Record<string, number>>;
}

export interface SpilloverAllocationResult {
  readonly committedTripsByItinerary: Readonly<Record<string, number>>;
  readonly legCabinSpilledDemand: Readonly<Record<string, number>>;
  readonly poolOutcomes: readonly SpilloverPoolOutcome[];
  readonly iterationsRun: number;
  readonly residualSpill: number;
}

export interface FlightCabinSnapshot {
  readonly flightEdgeId: string;
  readonly airlineId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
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
}

export interface OdSegmentSnapshot {
  readonly potentialDemand: number;
  readonly boardedDemand: number;
  readonly doNotFlyDemand: number;
  readonly spilledDemand: number;
}

export interface AirlineShareSnapshot {
  readonly airlineId: string;
  readonly boardedDemand: number;
  readonly marketShare: number;
}

export interface OdMarketSnapshot {
  readonly originRegionId: string;
  readonly destinationRegionId: string;
  readonly distanceKm: number;
  readonly potentialDemand: number;
  readonly boardedDemand: number;
  readonly doNotFlyDemand: number;
  readonly spilledDemand: number;
  readonly directShare: number;
  readonly connectingShare: number;
  readonly bySegment: Readonly<Record<PassengerSegment, OdSegmentSnapshot>>;
  readonly airlineShares: readonly AirlineShareSnapshot[];
}

export interface RegionAirlineSnapshot {
  readonly regionId: string;
  readonly airlineId: string;
  readonly originPassengersBoarded: number;
  readonly marketShare: number;
  readonly awareness: number;
  readonly reputation: number;
  readonly ffpLockIn: number;
}

export interface DemandDiagnostics {
  readonly totalSystemPotentialDemand: number;
  readonly reachablePotentialDemand: number;
  readonly evaluatedOdPairs: number;
  readonly reachablePaths: number;
  readonly candidateItineraries: number;
  readonly iterationsRun: number;
  readonly residualSpill: number;
  readonly totalBoardedTrips: number;
  readonly totalDoNotFlyDemand: number;
}

export interface DemandSnapshot {
  readonly flightCabins: readonly FlightCabinSnapshot[];
  readonly odMarkets: readonly OdMarketSnapshot[];
  readonly regionAirlines: readonly RegionAirlineSnapshot[];
  readonly diagnostics: DemandDiagnostics;
}

export type DemandEngineResult =
  | { readonly ok: true; readonly snapshot: DemandSnapshot }
  | { readonly ok: false; readonly message: string };

export type ValidationResult =
  | { readonly ok: true; readonly normalized: NormalizedDemandInput }
  | { readonly ok: false; readonly message: string };
