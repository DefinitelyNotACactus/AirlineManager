import { compareUtf16 } from '@/engine/demand/config';
import {
  DEFAULT_FUEL_PRICE_PER_KG,
  OUT_OF_PRODUCTION_VALUE_FACTOR,
  SCRAP_FLOOR_RATIO,
  STORAGE_MAINTENANCE_FACTOR,
} from '@/engine/fleet/config';
import type {
  AircraftModelSeed,
  AirframeEconomicsRecord,
  AirframeInstance,
  AirframeOperatingCost,
  AirframeStatus,
  FleetEconomicsSummary,
  FleetState,
} from '@/engine/fleet/types';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';

const MAX_AGING_RATIO = 1.5;
const AGE_MULTIPLIER_WEIGHT = 0.6;
const AGE_MULTIPLIER_EXPONENT = 1.5;
const CONDITION_MULTIPLIER_WEIGHT = 0.5;
const DEPRECIATION_AGE_EXPONENT = 1.35;

function clamp(value: number, min: number, max: number, nanFallback: number = min): number {
  if (Number.isNaN(value)) {
    return nanFallback;
  }
  return Math.min(max, Math.max(min, value));
}

function safeLifespanTurns(model: Readonly<AircraftModelSeed>): number {
  if (model.expectedLifespanTurns === Number.POSITIVE_INFINITY) {
    return Number.POSITIVE_INFINITY;
  }
  if (!Number.isFinite(model.expectedLifespanTurns)) {
    return 1;
  }
  return Math.max(1, model.expectedLifespanTurns);
}

function readRecordValue<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  if (FORBIDDEN_RECORD_KEYS.includes(key)) {
    return undefined;
  }
  if (!Object.prototype.hasOwnProperty.call(record, key)) {
    return undefined;
  }
  return record[key];
}

export function computeAgingMultiplier(ageRatio: number, condition: number): number {
  const clampedAgeRatio = clamp(ageRatio, 0, MAX_AGING_RATIO, MAX_AGING_RATIO);
  const clampedCondition = clamp(condition, 0, 1);
  return (
    1 +
    AGE_MULTIPLIER_WEIGHT * Math.pow(clampedAgeRatio, AGE_MULTIPLIER_EXPONENT) +
    CONDITION_MULTIPLIER_WEIGHT * (1 - clampedCondition)
  );
}

export function computeAirframeOperatingCost(
  airframe: Readonly<AirframeInstance>,
  model: Readonly<AircraftModelSeed>,
  turnFlightHours: number,
  fuelPricePerKg: number = DEFAULT_FUEL_PRICE_PER_KG,
  statusOverride?: AirframeStatus,
): AirframeOperatingCost {
  const effectiveStatus = statusOverride ?? airframe.status;
  const safeHours = Number.isFinite(turnFlightHours) ? Math.max(0, turnFlightHours) : 0;
  const safeFuelPrice = Number.isFinite(fuelPricePerKg)
    ? Math.max(0, fuelPricePerKg)
    : DEFAULT_FUEL_PRICE_PER_KG;
  const lifespanTurns = safeLifespanTurns(model);

  switch (effectiveStatus) {
    case 'on_order':
    case 'retired':
      return { fuelCost: 0, maintenanceCost: 0, totalCost: 0 };
    case 'stored': {
      const maintenanceCost =
        model.baseMaintenancePerTurn *
        STORAGE_MAINTENANCE_FACTOR *
        computeAgingMultiplier(airframe.ageTurns / lifespanTurns, airframe.condition);
      return { fuelCost: 0, maintenanceCost, totalCost: maintenanceCost };
    }
    case 'active': {
      const fuelCost = safeHours * model.fuelBurnPerHour * safeFuelPrice;
      const maintenanceCost =
        (model.baseMaintenancePerTurn + safeHours * model.baseMaintenancePerFlightHour) *
        computeAgingMultiplier(airframe.ageTurns / lifespanTurns, airframe.condition);
      return { fuelCost, maintenanceCost, totalCost: fuelCost + maintenanceCost };
    }
  }
}

export function computeAirframeMarketValue(
  airframe: Readonly<AirframeInstance>,
  model: Readonly<AircraftModelSeed>,
  currentYear: number,
): number {
  switch (airframe.status) {
    case 'on_order':
      return 0;
    case 'active':
    case 'stored':
    case 'retired': {
      const lifespanTurns = safeLifespanTurns(model);
      const ageRatio = clamp(airframe.ageTurns / lifespanTurns, 0, 1, 1);
      const ageFactor = Math.pow(1 - ageRatio, DEPRECIATION_AGE_EXPONENT);
      const conditionFactor = 0.5 + 0.5 * clamp(airframe.condition, 0, 1);
      const productionFactor =
        model.endOfProductionYear !== null && currentYear > model.endOfProductionYear
          ? OUT_OF_PRODUCTION_VALUE_FACTOR
          : 1.0;
      return Math.round(
        Math.max(
          SCRAP_FLOOR_RATIO * model.listPrice,
          model.listPrice * ageFactor * conditionFactor * productionFactor,
        ),
      );
    }
  }
}

export function summarizeFleetEconomics(
  fleet: Readonly<FleetState>,
  modelsById: Readonly<Record<string, AircraftModelSeed>>,
  currentYear: number,
  flightHoursByAirframe: Readonly<Record<string, number>>,
  fuelPricePerKg: number = DEFAULT_FUEL_PRICE_PER_KG,
  operatingStatusByAirframe?: Readonly<Record<string, AirframeStatus>>,
): FleetEconomicsSummary {
  let totalMarketValue = 0;
  let totalFuelCost = 0;
  let totalMaintenanceCost = 0;
  let totalOperatingCost = 0;
  let activeCount = 0;
  let onOrderCount = 0;
  let storedCount = 0;
  let retiredCount = 0;

  const byAirframe: AirframeEconomicsRecord[] = [];

  for (const airframe of fleet.airframes) {
    switch (airframe.status) {
      case 'active':
        activeCount += 1;
        break;
      case 'on_order':
        onOrderCount += 1;
        break;
      case 'stored':
        storedCount += 1;
        break;
      case 'retired':
        retiredCount += 1;
        break;
    }

    const model = readRecordValue(modelsById, airframe.modelId);
    if (model === undefined) {
      byAirframe.push({
        airframeId: airframe.airframeId,
        modelId: airframe.modelId,
        status: airframe.status,
        marketValue: 0,
        fuelCost: 0,
        maintenanceCost: 0,
        totalOperatingCost: 0,
      });
      continue;
    }

    const turnFlightHours = readRecordValue(flightHoursByAirframe, airframe.airframeId) ?? 0;
    const statusOverride =
      operatingStatusByAirframe !== undefined
        ? readRecordValue(operatingStatusByAirframe, airframe.airframeId)
        : undefined;

    const marketValue = computeAirframeMarketValue(airframe, model, currentYear);
    const operatingCost = FORBIDDEN_RECORD_KEYS.includes(airframe.airframeId)
      ? { fuelCost: 0, maintenanceCost: 0, totalCost: 0 }
      : computeAirframeOperatingCost(
          airframe,
          model,
          turnFlightHours,
          fuelPricePerKg,
          statusOverride,
        );

    byAirframe.push({
      airframeId: airframe.airframeId,
      modelId: airframe.modelId,
      status: airframe.status,
      marketValue,
      fuelCost: operatingCost.fuelCost,
      maintenanceCost: operatingCost.maintenanceCost,
      totalOperatingCost: operatingCost.totalCost,
    });
  }

  byAirframe.sort((a, b) => compareUtf16(a.airframeId, b.airframeId));

  for (const record of byAirframe) {
    totalMarketValue += record.marketValue;
    totalFuelCost += record.fuelCost;
    totalMaintenanceCost += record.maintenanceCost;
    totalOperatingCost += record.totalOperatingCost;
  }

  return {
    totalMarketValue,
    totalFuelCost,
    totalMaintenanceCost,
    totalOperatingCost,
    activeCount,
    onOrderCount,
    storedCount,
    retiredCount,
    byAirframe,
  };
}
