import { describe, expect, it } from 'vitest';
import {
  computeAgingMultiplier,
  computeAirframeMarketValue,
  computeAirframeOperatingCost,
  DEFAULT_FUEL_PRICE_PER_KG,
  OUT_OF_PRODUCTION_VALUE_FACTOR,
  SCRAP_FLOOR_RATIO,
  STORAGE_MAINTENANCE_FACTOR,
  summarizeFleetEconomics,
} from '@/engine';
import type { AircraftModelSeed, AirframeInstance, AirframeStatus, FleetState } from '@/engine';

const A320NEO: AircraftModelSeed = {
  id: 'a320neo',
  manufacturerId: 'airbus',
  family: 'A320neo',
  name: 'Airbus A320neo',
  role: 'passenger',
  launchYear: 2016,
  endOfProductionYear: null,
  cruiseSpeedKts: 447,
  rangeKm: 6300,
  minRunwayFt: 6800,
  certifications: ['ANAC', 'CAAC', 'EASA', 'FAA', 'JCAB', 'UK_CAA'],
  cabinLengthIn: 1080,
  cabinWidthIn: 126,
  aisleCount: 1,
  aisleWidthIn: 18,
  galleyLavLengthIn: 180,
  maxExitLimit: 194,
  bellyCargoTons: 16.5,
  totalCargoTons: 16.5,
  listPrice: 110_600_000,
  fuelBurnPerHour: 2_400,
  baseMaintenancePerTurn: 180_000,
  baseMaintenancePerFlightHour: 620,
  expectedLifespanTurns: 300,
  baseLeadTurns: 6,
  monthlyProductionRate: 12,
};

const RETIRED_LINE_MODEL: AircraftModelSeed = {
  ...A320NEO,
  id: 'a320ceo',
  name: 'Airbus A320ceo',
  launchYear: 1988,
  endOfProductionYear: 2020,
  listPrice: 100_000_000,
};

function makeAirframe(overrides: Partial<AirframeInstance>): AirframeInstance {
  return {
    airframeId: 'af-000001',
    modelId: 'a320neo',
    ownerId: 'al1',
    ownershipType: 'owned',
    status: 'active',
    orderTurn: 0,
    deliveryTurn: 6,
    ageTurns: 0,
    flightHours: 0,
    condition: 1,
    cabinTemplateId: 'tpl-1',
    homeBaseAirportId: null,
    ...overrides,
  };
}

function makeFleet(airframes: readonly AirframeInstance[]): FleetState {
  return {
    nextAirframeSeq: airframes.length + 1,
    nextRouteSeq: 1,
    airframes,
    cabinTemplates: [],
    manufacturerBacklog: {},
    routeAssignments: [],
  };
}

describe('fleet economics constants', () => {
  it('exports the exact R4 economics constants', () => {
    expect(DEFAULT_FUEL_PRICE_PER_KG).toBe(0.85);
    expect(SCRAP_FLOOR_RATIO).toBe(0.08);
    expect(OUT_OF_PRODUCTION_VALUE_FACTOR).toBe(0.85);
    expect(STORAGE_MAINTENANCE_FACTOR).toBe(0.25);
  });
});

describe('computeAgingMultiplier', () => {
  it('returns 1 for a brand-new airframe in perfect condition', () => {
    expect(computeAgingMultiplier(0, 1)).toBe(1);
  });

  it('matches the exact formula at mid-life and worn condition', () => {
    expect(computeAgingMultiplier(0.5, 0.5)).toBeCloseTo(
      1 + 0.6 * Math.pow(0.5, 1.5) + 0.5 * 0.5,
      12,
    );
    expect(computeAgingMultiplier(1, 0)).toBeCloseTo(2.1, 12);
  });

  it('clamps ageRatio to [0, 1.5] and condition to [0, 1]', () => {
    const atCap = computeAgingMultiplier(1.5, 0);
    expect(atCap).toBeCloseTo(1 + 0.6 * Math.pow(1.5, 1.5) + 0.5, 12);
    expect(computeAgingMultiplier(3.0, -0.5)).toBeCloseTo(atCap, 12);
    expect(computeAgingMultiplier(-1, 2)).toBe(1);
  });

  it('guards NaN and infinite values safely', () => {
    expect(computeAgingMultiplier(Number.NaN, Number.NaN)).toBeCloseTo(
      1 + 0.6 * Math.pow(1.5, 1.5) + 0.5,
      12,
    );
    expect(computeAgingMultiplier(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toBeCloseTo(
      1 + 0.6 * Math.pow(1.5, 1.5),
      12,
    );
    expect(computeAgingMultiplier(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY)).toBeCloseTo(
      1.5,
      12,
    );
  });
});

describe('computeAirframeOperatingCost', () => {
  it('returns zero costs for on_order and retired statuses', () => {
    const onOrder = makeAirframe({ status: 'on_order', ageTurns: 0, condition: 1 });
    const retired = makeAirframe({ status: 'retired', ageTurns: 300, condition: 0.2 });

    expect(computeAirframeOperatingCost(onOrder, A320NEO, 250)).toEqual({
      fuelCost: 0,
      maintenanceCost: 0,
      totalCost: 0,
    });
    expect(computeAirframeOperatingCost(retired, A320NEO, 250)).toEqual({
      fuelCost: 0,
      maintenanceCost: 0,
      totalCost: 0,
    });
  });

  it('charges reduced aged maintenance and zero fuel for stored airframes', () => {
    const stored = makeAirframe({ status: 'stored', ageTurns: 150, condition: 0.6 });
    const expectedMultiplier = computeAgingMultiplier(150 / 300, 0.6);
    const expectedMaintenance =
      A320NEO.baseMaintenancePerTurn * STORAGE_MAINTENANCE_FACTOR * expectedMultiplier;

    const cost = computeAirframeOperatingCost(stored, A320NEO, 200);
    expect(cost.fuelCost).toBe(0);
    expect(cost.maintenanceCost).toBeCloseTo(expectedMaintenance, 8);
    expect(cost.totalCost).toBeCloseTo(expectedMaintenance, 8);
  });

  it('charges fuel and flight-hour maintenance for active airframes', () => {
    const active = makeAirframe({ status: 'active', ageTurns: 60, condition: 0.85 });
    const expectedFuel = 200 * A320NEO.fuelBurnPerHour * DEFAULT_FUEL_PRICE_PER_KG;
    const expectedMultiplier = computeAgingMultiplier(60 / 300, 0.85);
    const expectedMaintenance =
      (A320NEO.baseMaintenancePerTurn + 200 * A320NEO.baseMaintenancePerFlightHour) *
      expectedMultiplier;

    const cost = computeAirframeOperatingCost(active, A320NEO, 200);
    expect(cost.fuelCost).toBeCloseTo(expectedFuel, 8);
    expect(cost.maintenanceCost).toBeCloseTo(expectedMaintenance, 8);
    expect(cost.totalCost).toBeCloseTo(expectedFuel + expectedMaintenance, 8);
  });

  it('supports statusOverride and custom fuelPricePerKg', () => {
    const newlyDelivered = makeAirframe({ status: 'active', ageTurns: 0, condition: 1 });
    expect(computeAirframeOperatingCost(newlyDelivered, A320NEO, 100, 1.2, 'on_order')).toEqual({
      fuelCost: 0,
      maintenanceCost: 0,
      totalCost: 0,
    });

    const newlyRetired = makeAirframe({ status: 'retired', ageTurns: 300, condition: 0.25 });
    const preRetirementCost = computeAirframeOperatingCost(
      newlyRetired,
      A320NEO,
      100,
      1.2,
      'active',
    );
    expect(preRetirementCost.fuelCost).toBeCloseTo(100 * A320NEO.fuelBurnPerHour * 1.2, 8);
    expect(preRetirementCost.maintenanceCost).toBeCloseTo(
      (A320NEO.baseMaintenancePerTurn + 100 * A320NEO.baseMaintenancePerFlightHour) *
        computeAgingMultiplier(1, 0.25),
      8,
    );
    expect(preRetirementCost.totalCost).toBeCloseTo(
      preRetirementCost.fuelCost + preRetirementCost.maintenanceCost,
      8,
    );
  });

  it('guards negative and non-finite hours, fuel prices, and expectedLifespanTurns', () => {
    const active = makeAirframe({ status: 'active', ageTurns: 10, condition: 1 });
    const negativeHours = computeAirframeOperatingCost(active, A320NEO, -50, -2);
    expect(negativeHours.fuelCost).toBe(0);
    expect(negativeHours.maintenanceCost).toBeCloseTo(
      A320NEO.baseMaintenancePerTurn * computeAgingMultiplier(10 / 300, 1),
      8,
    );

    const nanInputs = computeAirframeOperatingCost(active, A320NEO, Number.NaN, Number.NaN);
    expect(nanInputs.fuelCost).toBe(0);
    expect(nanInputs.maintenanceCost).toBeCloseTo(
      A320NEO.baseMaintenancePerTurn * computeAgingMultiplier(10 / 300, 1),
      8,
    );

    const zeroLifespanModel: AircraftModelSeed = { ...A320NEO, expectedLifespanTurns: 0 };
    const zeroLifespanCost = computeAirframeOperatingCost(active, zeroLifespanModel, 0);
    expect(zeroLifespanCost.maintenanceCost).toBeCloseTo(
      A320NEO.baseMaintenancePerTurn * computeAgingMultiplier(1.5, 1),
      8,
    );

    const nanLifespanModel: AircraftModelSeed = { ...A320NEO, expectedLifespanTurns: Number.NaN };
    const nanLifespanCost = computeAirframeOperatingCost(active, nanLifespanModel, 0);
    expect(nanLifespanCost.maintenanceCost).toBeCloseTo(
      A320NEO.baseMaintenancePerTurn * computeAgingMultiplier(1.5, 1),
      8,
    );

    const infiniteLifespanModel: AircraftModelSeed = {
      ...A320NEO,
      expectedLifespanTurns: Number.POSITIVE_INFINITY,
    };
    const infiniteLifespanCost = computeAirframeOperatingCost(active, infiniteLifespanModel, 0);
    expect(infiniteLifespanCost.maintenanceCost).toBeCloseTo(A320NEO.baseMaintenancePerTurn, 8);

    const infiniteInputs = computeAirframeOperatingCost(
      active,
      A320NEO,
      Number.POSITIVE_INFINITY,
      Number.POSITIVE_INFINITY,
    );
    expect(infiniteInputs.fuelCost).toBe(0);
    expect(infiniteInputs.maintenanceCost).toBeCloseTo(
      A320NEO.baseMaintenancePerTurn * computeAgingMultiplier(10 / 300, 1),
      8,
    );

    const negZeroInputs = computeAirframeOperatingCost(active, A320NEO, -0, -0);
    expect(Object.is(negZeroInputs.fuelCost, 0)).toBe(true);

    const retiredAsStored = computeAirframeOperatingCost(
      makeAirframe({ status: 'retired', ageTurns: 150, condition: 0.6 }),
      A320NEO,
      200,
      DEFAULT_FUEL_PRICE_PER_KG,
      'stored',
    );
    expect(retiredAsStored.fuelCost).toBe(0);
    expect(retiredAsStored.maintenanceCost).toBeCloseTo(
      A320NEO.baseMaintenancePerTurn *
        STORAGE_MAINTENANCE_FACTOR *
        computeAgingMultiplier(0.5, 0.6),
      8,
    );
  });
});

describe('computeAirframeMarketValue', () => {
  it('returns 0 for on_order airframes', () => {
    const onOrder = makeAirframe({ status: 'on_order' });
    expect(computeAirframeMarketValue(onOrder, A320NEO, 2026)).toBe(0);
  });

  it('returns rounded listPrice for brand-new in-production airframes', () => {
    const brandNew = makeAirframe({ status: 'active', ageTurns: 0, condition: 1 });
    expect(computeAirframeMarketValue(brandNew, A320NEO, 2026)).toBe(Math.round(A320NEO.listPrice));
  });

  it('depreciates active, stored, and retired airframes by age and condition', () => {
    const midAge = makeAirframe({ status: 'active', ageTurns: 150, condition: 0.7 });
    const expected = Math.round(A320NEO.listPrice * Math.pow(0.5, 1.35) * (0.5 + 0.5 * 0.7));
    expect(computeAirframeMarketValue(midAge, A320NEO, 2026)).toBe(expected);

    const stored = makeAirframe({ status: 'stored', ageTurns: 150, condition: 0.7 });
    expect(computeAirframeMarketValue(stored, A320NEO, 2026)).toBe(expected);

    const retired = makeAirframe({ status: 'retired', ageTurns: 150, condition: 0.7 });
    expect(computeAirframeMarketValue(retired, A320NEO, 2026)).toBe(expected);
  });

  it('applies out-of-production factor strictly after endOfProductionYear', () => {
    const airframe = makeAirframe({
      modelId: RETIRED_LINE_MODEL.id,
      status: 'active',
      ageTurns: 0,
      condition: 1,
    });
    expect(computeAirframeMarketValue(airframe, RETIRED_LINE_MODEL, 2020)).toBe(100_000_000);
    expect(computeAirframeMarketValue(airframe, RETIRED_LINE_MODEL, 2021)).toBe(
      Math.round(100_000_000 * OUT_OF_PRODUCTION_VALUE_FACTOR),
    );
  });

  it('clamps depreciated value at the scrap floor ratio', () => {
    const worn = makeAirframe({ status: 'retired', ageTurns: 400, condition: 0 });
    expect(computeAirframeMarketValue(worn, A320NEO, 2030)).toBe(
      Math.round(SCRAP_FLOOR_RATIO * A320NEO.listPrice),
    );
    const outOfProdWorn = makeAirframe({
      modelId: RETIRED_LINE_MODEL.id,
      status: 'retired',
      ageTurns: 280,
      condition: 0,
    });
    expect(computeAirframeMarketValue(outOfProdWorn, RETIRED_LINE_MODEL, 2030)).toBe(
      Math.round(SCRAP_FLOOR_RATIO * RETIRED_LINE_MODEL.listPrice),
    );
  });

  it('handles fractional listPrice rounding and NaN condition/ageTurns without returning NaN', () => {
    const fractionalModel: AircraftModelSeed = { ...A320NEO, listPrice: 100_000.6 };
    const brandNew = makeAirframe({ status: 'active', ageTurns: 0, condition: 1 });
    expect(computeAirframeMarketValue(brandNew, fractionalModel, 2026)).toBe(100_001);

    const nanFields = makeAirframe({
      status: 'active',
      ageTurns: Number.NaN,
      condition: Number.NaN,
    });
    expect(computeAirframeMarketValue(nanFields, RETIRED_LINE_MODEL, 2020)).toBe(
      Math.round(SCRAP_FLOOR_RATIO * RETIRED_LINE_MODEL.listPrice),
    );
  });
});

describe('summarizeFleetEconomics', () => {
  it('summarizes a mixed fleet, respects operatingStatusByAirframe, and sorts by UTF-16 airframeId', () => {
    const afOrder = makeAirframe({ airframeId: 'af-000003', status: 'on_order' });
    const afDelivered = makeAirframe({
      airframeId: 'af-000001',
      status: 'active',
      ageTurns: 0,
      condition: 1,
    });
    const afStored = makeAirframe({
      airframeId: 'af-000004',
      status: 'stored',
      ageTurns: 100,
      condition: 0.8,
    });
    const afRetired = makeAirframe({
      airframeId: 'af-000002',
      modelId: RETIRED_LINE_MODEL.id,
      status: 'retired',
      ageTurns: 300,
      condition: 0.25,
    });

    const fleet = makeFleet([afOrder, afDelivered, afStored, afRetired]);
    const modelsById: Readonly<Record<string, AircraftModelSeed>> = {
      [A320NEO.id]: A320NEO,
      [RETIRED_LINE_MODEL.id]: RETIRED_LINE_MODEL,
    };
    const flightHoursByAirframe: Readonly<Record<string, number>> = {
      'af-000001': 120,
      'af-000002': 90,
      'af-000004': 50,
    };
    const operatingStatusByAirframe: Readonly<Record<string, AirframeStatus>> = {
      'af-000001': 'on_order',
      'af-000002': 'active',
    };

    const summary = summarizeFleetEconomics(
      fleet,
      modelsById,
      2026,
      flightHoursByAirframe,
      1.0,
      operatingStatusByAirframe,
    );

    expect(summary.activeCount).toBe(1);
    expect(summary.onOrderCount).toBe(1);
    expect(summary.storedCount).toBe(1);
    expect(summary.retiredCount).toBe(1);
    expect(summary.byAirframe.map((r) => r.airframeId)).toEqual([
      'af-000001',
      'af-000002',
      'af-000003',
      'af-000004',
    ]);

    const rec1 = summary.byAirframe[0];
    expect(rec1?.status).toBe('active');
    expect(rec1?.marketValue).toBe(A320NEO.listPrice);
    expect(rec1?.totalOperatingCost).toBe(0);

    const rec2 = summary.byAirframe[1];
    expect(rec2?.status).toBe('retired');
    expect(rec2?.marketValue).toBe(Math.round(SCRAP_FLOOR_RATIO * RETIRED_LINE_MODEL.listPrice));
    const expectedRec2Cost = computeAirframeOperatingCost(
      afRetired,
      RETIRED_LINE_MODEL,
      90,
      1.0,
      'active',
    );
    expect(rec2?.fuelCost).toBeCloseTo(expectedRec2Cost.fuelCost, 8);
    expect(rec2?.maintenanceCost).toBeCloseTo(expectedRec2Cost.maintenanceCost, 8);
    expect(rec2?.totalOperatingCost).toBeCloseTo(expectedRec2Cost.totalCost, 8);

    const rec3 = summary.byAirframe[2];
    expect(rec3?.status).toBe('on_order');
    expect(rec3?.marketValue).toBe(0);
    expect(rec3?.totalOperatingCost).toBe(0);

    const rec4 = summary.byAirframe[3];
    expect(rec4?.status).toBe('stored');
    expect(rec4?.fuelCost).toBe(0);
    expect(rec4?.maintenanceCost).toBeCloseTo(
      computeAirframeOperatingCost(afStored, A320NEO, 50, 1.0).maintenanceCost,
      8,
    );

    const sumMarket = summary.byAirframe.reduce((acc, r) => acc + r.marketValue, 0);
    const sumFuel = summary.byAirframe.reduce((acc, r) => acc + r.fuelCost, 0);
    const sumMaint = summary.byAirframe.reduce((acc, r) => acc + r.maintenanceCost, 0);
    const sumTotal = summary.byAirframe.reduce((acc, r) => acc + r.totalOperatingCost, 0);
    expect(summary.totalMarketValue).toBe(sumMarket);
    expect(summary.totalFuelCost).toBeCloseTo(sumFuel, 8);
    expect(summary.totalMaintenanceCost).toBeCloseTo(sumMaint, 8);
    expect(summary.totalOperatingCost).toBeCloseTo(sumTotal, 8);
  });

  it('skips missing models gracefully while preserving status counts and records', () => {
    const unknown = makeAirframe({
      airframeId: 'af-unknown',
      modelId: 'missing_model',
      status: 'active',
    });
    const summary = summarizeFleetEconomics(makeFleet([unknown]), {}, 2026, {});

    expect(summary.activeCount).toBe(1);
    expect(summary.totalMarketValue).toBe(0);
    expect(summary.totalOperatingCost).toBe(0);
    expect(summary.byAirframe).toEqual([
      {
        airframeId: 'af-unknown',
        modelId: 'missing_model',
        status: 'active',
        marketValue: 0,
        fuelCost: 0,
        maintenanceCost: 0,
        totalOperatingCost: 0,
      },
    ]);
  });

  it('ignores forbidden prototype keys across models, flightHours, and operatingStatus maps', () => {
    const protoModelAf = makeAirframe({
      airframeId: '__proto__',
      modelId: 'constructor',
      status: 'active',
    });
    const normalAf = makeAirframe({
      airframeId: 'prototype',
      modelId: A320NEO.id,
      status: 'active',
    });
    const inheritedHours = Object.create({ 'af-inherit': 999 }) as Record<string, number>;
    const inheritedStatus = Object.create({ prototype: 'retired' }) as Record<
      string,
      AirframeStatus
    >;

    const summary = summarizeFleetEconomics(
      makeFleet([normalAf, protoModelAf, makeAirframe({ airframeId: 'af-inherit' })]),
      { [A320NEO.id]: A320NEO },
      2026,
      inheritedHours,
      DEFAULT_FUEL_PRICE_PER_KG,
      inheritedStatus,
    );

    const protoRec = summary.byAirframe.find((r) => r.airframeId === '__proto__');
    expect(protoRec).toEqual({
      airframeId: '__proto__',
      modelId: 'constructor',
      status: 'active',
      marketValue: 0,
      fuelCost: 0,
      maintenanceCost: 0,
      totalOperatingCost: 0,
    });

    const prototypeIdRec = summary.byAirframe.find((r) => r.airframeId === 'prototype');
    expect(prototypeIdRec?.fuelCost).toBe(0);
    expect(prototypeIdRec?.maintenanceCost).toBe(0);

    const inheritedRec = summary.byAirframe.find((r) => r.airframeId === 'af-inherit');
    expect(inheritedRec?.fuelCost).toBe(0);
  });

  it('sorts uppercase before lowercase per UTF-16 code-unit order', () => {
    const fleet = makeFleet([
      makeAirframe({ airframeId: 'af-a' }),
      makeAirframe({ airframeId: 'af-B' }),
      makeAirframe({ airframeId: 'af-1' }),
    ]);
    const summary = summarizeFleetEconomics(fleet, { [A320NEO.id]: A320NEO }, 2026, {});
    expect(summary.byAirframe.map((r) => r.airframeId)).toEqual(['af-1', 'af-B', 'af-a']);
  });

  it('returns zeroed totals for an empty fleet', () => {
    const summary = summarizeFleetEconomics(makeFleet([]), { [A320NEO.id]: A320NEO }, 2026, {});
    expect(summary).toEqual({
      totalMarketValue: 0,
      totalFuelCost: 0,
      totalMaintenanceCost: 0,
      totalOperatingCost: 0,
      activeCount: 0,
      onOrderCount: 0,
      storedCount: 0,
      retiredCount: 0,
      byAirframe: [],
    });
  });
});
