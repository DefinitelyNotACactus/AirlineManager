import { computeDistanceKm } from '@/engine/demand/geo';
import type {
  OdPotentialMarket,
  PassengerSegment,
  RegionAffinity,
  RegionNode,
  SegmentTripDemand,
} from '@/engine/demand/types';

const MIN_GRAVITY_DISTANCE_KM = 50;
const BASE_DEMAND_SCALE = 2_400;
const POPULATION_SCALE = 1_000_000;
const ORIGIN_POPULATION_EXPONENT = 0.75;
const DESTINATION_POPULATION_EXPONENT = 0.7;
const REFERENCE_GDP_PER_CAPITA = 40_000;
const INCOME_PROPENSITY_EXPONENT = 0.65;
const DISTANCE_NUMERATOR_KM = 1_500;
const DISTANCE_OFFSET_KM = 500;
const DISTANCE_DECAY_EXPONENT = 1.15;
const BASELINE_APPEAL = 0.25;
const INDEX_APPEAL_WEIGHT = 0.75;
const AFFLUENCE_HALF_SATURATION_GDP = 35_000;
const LONG_HAUL_HALF_SATURATION_KM = 2_500;

const DEFAULT_ONE_WAY_SHARES: Readonly<Record<PassengerSegment, number>> = Object.freeze({
  budget: 0.3,
  leisure: 0.15,
  business: 0.1,
  first: 0.08,
});

function computeSegmentShares(
  gdpPerCapita: number,
  effectiveDistanceKm: number,
  businessBalance: number,
): Readonly<Record<PassengerSegment, number>> {
  const affluence = gdpPerCapita / (gdpPerCapita + AFFLUENCE_HALF_SATURATION_GDP);
  const longHaulFactor = effectiveDistanceKm / (effectiveDistanceKm + LONG_HAUL_HALF_SATURATION_KM);
  const shortHaulFactor = 1 - longHaulFactor;

  const budgetWeight =
    (1.15 - 0.75 * affluence) *
    (0.45 + 0.55 * (1 - businessBalance)) *
    (0.75 + 0.5 * shortHaulFactor);
  const leisureWeight =
    (0.5 + 0.5 * affluence) *
    (0.35 + 1.15 * (1 - businessBalance)) *
    (0.75 + 0.35 * longHaulFactor);
  const businessWeight =
    (0.3 + 0.7 * affluence) * (0.25 + 1.5 * businessBalance) * (0.7 + 0.3 * shortHaulFactor);
  const firstWeight =
    (0.04 + 0.96 * affluence * affluence) * (0.05 + 0.2 * businessBalance + 0.08 * longHaulFactor);

  const totalWeight = budgetWeight + leisureWeight + businessWeight + firstWeight;

  return {
    budget: budgetWeight / totalWeight,
    leisure: leisureWeight / totalWeight,
    business: businessWeight / totalWeight,
    first: firstWeight / totalWeight,
  };
}

function buildSegmentTripDemand(
  totalDemand: number,
  share: number,
  oneWayShare: number,
): SegmentTripDemand {
  const rawTotal = totalDemand * share;
  const oneWay = rawTotal * oneWayShare;
  const roundTrip = rawTotal - oneWay;
  return { total: roundTrip + oneWay, roundTrip, oneWay };
}

function computeTotalDemandFromDistance(
  origin: RegionNode,
  destination: RegionNode,
  effectiveDistanceKm: number,
  affinity?: RegionAffinity,
): number {
  const originPopFactor = Math.pow(
    origin.population / POPULATION_SCALE,
    ORIGIN_POPULATION_EXPONENT,
  );
  const destPopFactor = Math.pow(
    destination.population / POPULATION_SCALE,
    DESTINATION_POPULATION_EXPONENT,
  );
  const incomePropensity = Math.pow(
    origin.gdpPerCapita / REFERENCE_GDP_PER_CAPITA,
    INCOME_PROPENSITY_EXPONENT,
  );

  const tourismSignal = destination.tourismAppeal;
  const businessSignal = (origin.businessIndex + destination.businessIndex) / 2;
  const appealFactor =
    BASELINE_APPEAL + INDEX_APPEAL_WEIGHT * (0.5 * businessSignal + 0.5 * tourismSignal);

  const affinityMultiplier = affinity?.affinityMultiplier ?? 1;
  const distanceDecay = Math.pow(
    DISTANCE_NUMERATOR_KM / (effectiveDistanceKm + DISTANCE_OFFSET_KM),
    DISTANCE_DECAY_EXPONENT,
  );

  return (
    BASE_DEMAND_SCALE *
    originPopFactor *
    destPopFactor *
    incomePropensity *
    appealFactor *
    affinityMultiplier *
    destination.seasonalityFactor *
    distanceDecay
  );
}

export function computeOdPotentialTotal(
  origin: RegionNode,
  destination: RegionNode,
  affinity?: RegionAffinity,
): number {
  const distanceKm = computeDistanceKm(origin, destination);
  const effectiveDistanceKm = Math.max(distanceKm, MIN_GRAVITY_DISTANCE_KM);
  return computeTotalDemandFromDistance(origin, destination, effectiveDistanceKm, affinity);
}

export function computeOdPotentialDemand(
  origin: RegionNode,
  destination: RegionNode,
  affinity?: RegionAffinity,
): OdPotentialMarket {
  const distanceKm = computeDistanceKm(origin, destination);
  const effectiveDistanceKm = Math.max(distanceKm, MIN_GRAVITY_DISTANCE_KM);
  const tourismSignal = destination.tourismAppeal;
  const businessSignal = (origin.businessIndex + destination.businessIndex) / 2;
  const signalSum = businessSignal + tourismSignal;
  const businessBalance = signalSum > 0 ? businessSignal / signalSum : 0.5;
  const totalDemand = computeTotalDemandFromDistance(
    origin,
    destination,
    effectiveDistanceKm,
    affinity,
  );

  const segmentShares = computeSegmentShares(
    origin.gdpPerCapita,
    effectiveDistanceKm,
    businessBalance,
  );
  const overrideOneWay = affinity?.oneWayShareOverride;

  const bySegment: Record<PassengerSegment, SegmentTripDemand> = {
    budget: buildSegmentTripDemand(
      totalDemand,
      segmentShares.budget,
      overrideOneWay ?? DEFAULT_ONE_WAY_SHARES.budget,
    ),
    leisure: buildSegmentTripDemand(
      totalDemand,
      segmentShares.leisure,
      overrideOneWay ?? DEFAULT_ONE_WAY_SHARES.leisure,
    ),
    business: buildSegmentTripDemand(
      totalDemand,
      segmentShares.business,
      overrideOneWay ?? DEFAULT_ONE_WAY_SHARES.business,
    ),
    first: buildSegmentTripDemand(
      totalDemand,
      segmentShares.first,
      overrideOneWay ?? DEFAULT_ONE_WAY_SHARES.first,
    ),
  };

  return {
    originRegionId: origin.id,
    destinationRegionId: destination.id,
    distanceKm,
    effectiveDistanceKm,
    totalDemand,
    segmentShares,
    bySegment,
  };
}
