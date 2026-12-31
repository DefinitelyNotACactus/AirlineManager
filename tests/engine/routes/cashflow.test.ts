import { describe, expect, it } from 'vitest';
import {
  EMPTY_ONBOARD_SERVICE_PROFILE,
  computePerPassengerServiceCost,
  createEmptyFleetState,
  resolveTurnCashflow,
} from '@/engine';
import type {
  AirframeInstance,
  CabinClass,
  CargoSnapshot,
  DemandSnapshot,
  FleetEconomicsSummary,
  FleetState,
  OnboardServiceProfile,
  RouteAssignment,
} from '@/engine';

function makeAirframe(overrides: Partial<AirframeInstance> = {}): AirframeInstance {
  return {
    airframeId: 'af-000001',
    modelId: 'a320neo',
    ownerId: 'airline-a',
    ownershipType: 'owned',
    status: 'active',
    orderTurn: 0,
    deliveryTurn: 0,
    ageTurns: 10,
    flightHours: 1000,
    condition: 0.9,
    cabinTemplateId: 'tpl-1',
    homeBaseAirportId: 'GRU',
    ...overrides,
  };
}

function makeRoute(overrides: Partial<RouteAssignment> = {}): RouteAssignment {
  return {
    assignmentId: 'rt-000001',
    airframeId: 'af-000001',
    airlineId: 'airline-a',
    originAirportId: 'GRU',
    destinationAirportId: 'GIG',
    directionMode: 'round_trip',
    status: 'active',
    serviceMode: 'both',
    frequencyPerTurn: 10,
    fares: { economy: 200, business: 600 },
    cargoRatePerTon: 500,
    serviceByCabin: {},
    groundQuality: 0.7,
    ...overrides,
  };
}

function makeDemandSnapshot(flightCabins: DemandSnapshot['flightCabins'] = []): DemandSnapshot {
  return {
    flightCabins,
    odMarkets: [],
    regionAirlines: [],
    diagnostics: {
      totalSystemPotentialDemand: 0,
      reachablePotentialDemand: 0,
      evaluatedOdPairs: 0,
      reachablePaths: 0,
      candidateItineraries: 0,
      iterationsRun: 0,
      residualSpill: 0,
      totalBoardedTrips: 0,
      totalDoNotFlyDemand: 0,
    },
  };
}

function makeCargoSnapshot(flightCargos: CargoSnapshot['flightCargos'] = []): CargoSnapshot {
  return {
    flightCargos,
    odCargoMarkets: [],
    diagnostics: {
      totalPotentialTons: 0,
      totalCarriedTons: 0,
      totalSpilledTons: 0,
      evaluatedOdPairs: 0,
      activeCargoEdges: flightCargos.length,
    },
  };
}

function makeEconomics(
  byAirframe: FleetEconomicsSummary['byAirframe'] = [],
): FleetEconomicsSummary {
  const totalFuelCost = byAirframe.reduce((sum, item) => sum + item.fuelCost, 0);
  const totalMaintenanceCost = byAirframe.reduce((sum, item) => sum + item.maintenanceCost, 0);
  return {
    totalMarketValue: 0,
    totalFuelCost,
    totalMaintenanceCost,
    totalOperatingCost: totalFuelCost + totalMaintenanceCost,
    activeCount: 0,
    onOrderCount: 0,
    storedCount: 0,
    retiredCount: 0,
    byAirframe,
  };
}

function makeCabinSnap(
  flightEdgeId: string,
  airlineId: string,
  cabin: CabinClass,
  passengersBoarded: number,
  revenue: number,
): DemandSnapshot['flightCabins'][number] {
  return {
    flightEdgeId,
    airlineId,
    originAirportId: 'GRU',
    destinationAirportId: 'GIG',
    cabin,
    seatsOffered: Math.max(passengersBoarded, 100),
    passengersBoarded,
    localPassengers: passengersBoarded,
    connectingPassengers: 0,
    roundTripPassengers: 0,
    oneWayPassengers: passengersBoarded,
    passengersBySegment: {
      budget: passengersBoarded,
      leisure: 0,
      business: 0,
      first: 0,
    },
    loadFactor: passengersBoarded / Math.max(passengersBoarded, 100),
    revenue,
    spilledDemand: 0,
  };
}

function makeCargoSnap(
  cargoEdgeId: string,
  airlineId: string,
  carriedTons: number,
  serviceMode: 'cargo' | 'both' = 'both',
): CargoSnapshot['flightCargos'][number] {
  return {
    cargoEdgeId,
    airlineId,
    originAirportId: 'GRU',
    destinationAirportId: 'GIG',
    serviceMode,
    capacityTons: Math.max(carriedTons, 20),
    demandTons: carriedTons,
    carriedTons,
    spilledTons: 0,
    loadFactor: carriedTons / Math.max(carriedTons, 20),
  };
}

describe('resolveTurnCashflow', () => {
  it('returns empty collections and zero totals for empty fleet and snapshots', () => {
    const result = resolveTurnCashflow(
      createEmptyFleetState(),
      makeDemandSnapshot(),
      makeCargoSnapshot(),
      makeEconomics(),
    );

    expect(result).toEqual({
      byRoute: [],
      byAirline: [],
      totalPassengerRevenue: 0,
      totalCargoRevenue: 0,
      totalOperatingCost: 0,
      totalServiceCost: 0,
      totalNetIncome: 0,
    });
  });

  it('aggregates round-trip outbound and return passenger, cargo, service, and operating financials', () => {
    const ecoProfile: OnboardServiceProfile = {
      ...EMPTY_ONBOARD_SERVICE_PROFILE,
      light_snack: 'free',
      non_alcoholic_beverages: 'free',
    };
    const bizProfile: OnboardServiceProfile = {
      ...EMPTY_ONBOARD_SERVICE_PROFILE,
      hot_meal: 'free',
      alcoholic_beverages: 'free',
      amenity_kit: 'free',
    };
    const fleet: FleetState = {
      nextAirframeSeq: 2,
      nextRouteSeq: 2,
      airframes: [makeAirframe()],
      cabinTemplates: [],
      manufacturerBacklog: {},
      routeAssignments: [
        makeRoute({
          serviceByCabin: {
            economy: ecoProfile,
            business: bizProfile,
          },
          cargoRatePerTon: 400,
        }),
      ],
    };
    const demandSnapshot = makeDemandSnapshot([
      makeCabinSnap('rt-000001', 'airline-a', 'economy', 100, 20_000),
      makeCabinSnap('rt-000001:return', 'airline-a', 'economy', 80, 16_000),
      makeCabinSnap('rt-000001', 'airline-a', 'business', 10, 6_000),
    ]);
    const cargoSnapshot = makeCargoSnapshot([
      makeCargoSnap('rt-000001', 'airline-a', 12),
      makeCargoSnap('rt-000001:return', 'airline-a', 8),
    ]);
    const economics = makeEconomics([
      {
        airframeId: 'af-000001',
        modelId: 'a320neo',
        status: 'active',
        marketValue: 80_000_000,
        fuelCost: 15_000,
        maintenanceCost: 10_000,
        totalOperatingCost: 25_000,
      },
    ]);

    const result = resolveTurnCashflow(fleet, demandSnapshot, cargoSnapshot, economics);
    const expectedServiceCost =
      180 * computePerPassengerServiceCost(ecoProfile) +
      10 * computePerPassengerServiceCost(bizProfile);
    const expectedCargoRevenue = 20 * 400;

    expect(expectedServiceCost).toBe(180 * 5 + 10 * 34);
    expect(result.byRoute).toEqual([
      {
        assignmentId: 'rt-000001',
        airframeId: 'af-000001',
        airlineId: 'airline-a',
        originAirportId: 'GRU',
        destinationAirportId: 'GIG',
        passengersBoarded: 190,
        cargoCarriedTons: 20,
        passengerRevenue: 42_000,
        cargoRevenue: expectedCargoRevenue,
        serviceCost: expectedServiceCost,
        grossContribution: 42_000 + expectedCargoRevenue - expectedServiceCost,
      },
    ]);
    expect(result.byAirline).toEqual([
      {
        airlineId: 'airline-a',
        passengerRevenue: 42_000,
        cargoRevenue: expectedCargoRevenue,
        fuelCost: 15_000,
        maintenanceCost: 10_000,
        operatingCost: 25_000,
        serviceCost: expectedServiceCost,
        netIncome: 42_000 + expectedCargoRevenue - 25_000 - expectedServiceCost,
      },
    ]);
    expect(result.totalPassengerRevenue).toBe(42_000);
    expect(result.totalCargoRevenue).toBe(expectedCargoRevenue);
    expect(result.totalOperatingCost).toBe(25_000);
    expect(result.totalServiceCost).toBe(expectedServiceCost);
    expect(result.totalNetIncome).toBe(
      42_000 + expectedCargoRevenue - 25_000 - expectedServiceCost,
    );
  });

  it('handles loss-making, cargo-only, passenger-only with null cargo rate, and paused routes', () => {
    const fleet: FleetState = {
      nextAirframeSeq: 4,
      nextRouteSeq: 4,
      airframes: [
        makeAirframe({ airframeId: 'af-loss', ownerId: 'airline-b' }),
        makeAirframe({ airframeId: 'af-cargo', ownerId: 'airline-a' }),
        makeAirframe({ airframeId: 'af-stored', ownerId: 'airline-c', status: 'stored' }),
      ],
      cabinTemplates: [],
      manufacturerBacklog: {},
      routeAssignments: [
        makeRoute({
          assignmentId: 'rt-pax-loss',
          airframeId: 'af-loss',
          airlineId: 'airline-b',
          serviceMode: 'passenger',
          cargoRatePerTon: null,
          serviceByCabin: {
            economy: {
              ...EMPTY_ONBOARD_SERVICE_PROFILE,
              hot_meal: 'free',
            },
          },
        }),
        makeRoute({
          assignmentId: 'rt-cargo-only',
          airframeId: 'af-cargo',
          airlineId: 'airline-a',
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 750,
        }),
        makeRoute({
          assignmentId: 'rt-paused',
          airframeId: 'af-cargo',
          airlineId: 'airline-d',
          status: 'paused',
          serviceMode: 'passenger',
          cargoRatePerTon: null,
        }),
      ],
    };
    const demandSnapshot = makeDemandSnapshot([
      makeCabinSnap('rt-pax-loss', 'airline-b', 'economy', 10, 1_000),
      makeCabinSnap('rt-paused', 'airline-d', 'economy', 50, 9_999),
    ]);
    const cargoSnapshot = makeCargoSnapshot([
      makeCargoSnap('rt-cargo-only', 'airline-a', 14, 'cargo'),
      makeCargoSnap('rt-pax-loss', 'airline-b', 3, 'both'),
    ]);
    const economics = makeEconomics([
      {
        airframeId: 'af-loss',
        modelId: 'a320neo',
        status: 'active',
        marketValue: 50_000_000,
        fuelCost: 20_000,
        maintenanceCost: 12_000,
        totalOperatingCost: 32_000,
      },
      {
        airframeId: 'af-cargo',
        modelId: 'b767f',
        status: 'active',
        marketValue: 60_000_000,
        fuelCost: 4_000,
        maintenanceCost: 3_000,
        totalOperatingCost: 7_000,
      },
      {
        airframeId: 'af-stored',
        modelId: 'a320neo',
        status: 'stored',
        marketValue: 40_000_000,
        fuelCost: 0,
        maintenanceCost: 5_000,
        totalOperatingCost: 5_000,
      },
      {
        airframeId: 'af-unknown',
        modelId: 'a320neo',
        status: 'active',
        marketValue: 1,
        fuelCost: 999_999,
        maintenanceCost: 999_999,
        totalOperatingCost: 1_999_998,
      },
    ]);

    const result = resolveTurnCashflow(fleet, demandSnapshot, cargoSnapshot, economics);

    expect(result.byRoute.map((item) => item.assignmentId)).toEqual([
      'rt-cargo-only',
      'rt-pax-loss',
    ]);
    expect(result.byRoute[0]).toEqual({
      assignmentId: 'rt-cargo-only',
      airframeId: 'af-cargo',
      airlineId: 'airline-a',
      originAirportId: 'GRU',
      destinationAirportId: 'GIG',
      passengersBoarded: 0,
      cargoCarriedTons: 14,
      passengerRevenue: 0,
      cargoRevenue: 10_500,
      serviceCost: 0,
      grossContribution: 10_500,
    });
    expect(result.byRoute[1]).toEqual({
      assignmentId: 'rt-pax-loss',
      airframeId: 'af-loss',
      airlineId: 'airline-b',
      originAirportId: 'GRU',
      destinationAirportId: 'GIG',
      passengersBoarded: 10,
      cargoCarriedTons: 3,
      passengerRevenue: 1_000,
      cargoRevenue: 0,
      serviceCost: 140,
      grossContribution: 860,
    });
    expect(result.byAirline.map((item) => item.airlineId)).toEqual([
      'airline-a',
      'airline-b',
      'airline-c',
      'airline-d',
    ]);
    expect(result.byAirline[0]?.netIncome).toBe(3_500);
    expect(result.byAirline[1]?.netIncome).toBe(-31_140);
    expect(result.byAirline[2]?.maintenanceCost).toBe(5_000);
    expect(result.byAirline[2]?.netIncome).toBe(-5_000);
    expect(result.byAirline[3]).toEqual({
      airlineId: 'airline-d',
      passengerRevenue: 9_999,
      cargoRevenue: 0,
      fuelCost: 0,
      maintenanceCost: 0,
      operatingCost: 0,
      serviceCost: 0,
      netIncome: 9_999,
    });

    const sumPax = result.byAirline.reduce((sum, item) => sum + item.passengerRevenue, 0);
    const sumCargo = result.byAirline.reduce((sum, item) => sum + item.cargoRevenue, 0);
    const sumOp = result.byAirline.reduce((sum, item) => sum + item.operatingCost, 0);
    const sumSvc = result.byAirline.reduce((sum, item) => sum + item.serviceCost, 0);
    const sumNet = result.byAirline.reduce((sum, item) => sum + item.netIncome, 0);
    expect(result.totalPassengerRevenue).toBe(sumPax);
    expect(result.totalCargoRevenue).toBe(sumCargo);
    expect(result.totalOperatingCost).toBe(sumOp);
    expect(result.totalServiceCost).toBe(sumSvc);
    expect(result.totalNetIncome).toBe(sumNet);
  });

  it('credits unmatched demand snapshots with zero service cost and adds unmatched cargo airlines', () => {
    const result = resolveTurnCashflow(
      createEmptyFleetState(),
      makeDemandSnapshot([makeCabinSnap('rt-phantom', 'airline-z', 'economy', 25, 5_000)]),
      makeCargoSnapshot([makeCargoSnap('rt-cargo-phantom', 'airline-a', 10, 'cargo')]),
      makeEconomics(),
    );

    expect(result.byRoute).toEqual([]);
    expect(result.byAirline).toEqual([
      {
        airlineId: 'airline-a',
        passengerRevenue: 0,
        cargoRevenue: 0,
        fuelCost: 0,
        maintenanceCost: 0,
        operatingCost: 0,
        serviceCost: 0,
        netIncome: 0,
      },
      {
        airlineId: 'airline-z',
        passengerRevenue: 5_000,
        cargoRevenue: 0,
        fuelCost: 0,
        maintenanceCost: 0,
        operatingCost: 0,
        serviceCost: 0,
        netIncome: 5_000,
      },
    ]);
    expect(result.totalPassengerRevenue).toBe(5_000);
    expect(result.totalServiceCost).toBe(0);
    expect(result.totalNetIncome).toBe(5_000);
  });

  it('matches final-turn retired airframe owner from pre-turn fleet', () => {
    const fleet: FleetState = {
      nextAirframeSeq: 2,
      nextRouteSeq: 2,
      airframes: [
        makeAirframe({ airframeId: 'af-retiring', ownerId: 'airline-ret', status: 'active' }),
      ],
      cabinTemplates: [],
      manufacturerBacklog: {},
      routeAssignments: [
        makeRoute({
          assignmentId: 'rt-final',
          airframeId: 'af-retiring',
          airlineId: 'airline-ret',
          serviceMode: 'passenger',
          cargoRatePerTon: null,
        }),
      ],
    };
    const economics = makeEconomics([
      {
        airframeId: 'af-retiring',
        modelId: 'a320neo',
        status: 'retired',
        marketValue: 5_000_000,
        fuelCost: 8_000,
        maintenanceCost: 4_000,
        totalOperatingCost: 12_000,
      },
    ]);

    const result = resolveTurnCashflow(
      fleet,
      makeDemandSnapshot([makeCabinSnap('rt-final', 'airline-ret', 'economy', 40, 15_000)]),
      makeCargoSnapshot(),
      economics,
    );

    expect(result.byAirline).toEqual([
      {
        airlineId: 'airline-ret',
        passengerRevenue: 15_000,
        cargoRevenue: 0,
        fuelCost: 8_000,
        maintenanceCost: 4_000,
        operatingCost: 12_000,
        serviceCost: 0,
        netIncome: 3_000,
      },
    ]);
  });

  it('skips forbidden record keys and ignores inherited serviceByCabin entries', () => {
    const inheritedService = Object.create({
      economy: {
        ...EMPTY_ONBOARD_SERVICE_PROFILE,
        hot_meal: 'free',
        amenity_kit: 'free',
      },
    }) as Readonly<Partial<Record<CabinClass, OnboardServiceProfile>>>;
    const fleet: FleetState = {
      nextAirframeSeq: 4,
      nextRouteSeq: 4,
      airframes: [
        makeAirframe({ airframeId: 'af-safe', ownerId: 'airline-safe' }),
        makeAirframe({ airframeId: '__proto__', ownerId: 'airline-safe' }),
        makeAirframe({ airframeId: 'af-bad-owner', ownerId: 'constructor' }),
      ],
      cabinTemplates: [],
      manufacturerBacklog: {},
      routeAssignments: [
        makeRoute({
          assignmentId: 'rt-b',
          airframeId: 'af-safe',
          airlineId: 'airline-safe',
          serviceMode: 'passenger',
          cargoRatePerTon: null,
          serviceByCabin: inheritedService,
        }),
        makeRoute({
          assignmentId: 'rt-a',
          airframeId: 'af-safe',
          airlineId: 'prototype',
          serviceMode: 'passenger',
          cargoRatePerTon: null,
        }),
      ],
    };

    const result = resolveTurnCashflow(
      fleet,
      makeDemandSnapshot([
        makeCabinSnap('rt-b', 'airline-safe', 'economy', 100, 10_000),
        makeCabinSnap('rt-x', '__proto__', 'economy', 10, 99_999),
      ]),
      makeCargoSnapshot([makeCargoSnap('rt-y', 'constructor', 5, 'cargo')]),
      makeEconomics(),
    );

    expect(result.byRoute.map((item) => item.assignmentId)).toEqual(['rt-a', 'rt-b']);
    expect(result.byRoute[1]?.serviceCost).toBe(0);
    expect(result.byAirline.map((item) => item.airlineId)).toEqual(['airline-safe']);
    expect(result.totalPassengerRevenue).toBe(10_000);
    expect(result.totalServiceCost).toBe(0);
    expect(result.totalNetIncome).toBe(10_000);
  });

  it('sorts routes and airlines strictly by UTF-16 code unit order', () => {
    const fleet: FleetState = {
      nextAirframeSeq: 3,
      nextRouteSeq: 4,
      airframes: [
        makeAirframe({ airframeId: 'af-1', ownerId: 'beta' }),
        makeAirframe({ airframeId: 'af-2', ownerId: 'Alpha' }),
      ],
      cabinTemplates: [],
      manufacturerBacklog: {},
      routeAssignments: [
        makeRoute({ assignmentId: 'rt-b', airframeId: 'af-1', airlineId: 'beta' }),
        makeRoute({ assignmentId: 'rt-A', airframeId: 'af-2', airlineId: 'Alpha' }),
        makeRoute({ assignmentId: 'rt-a', airframeId: 'af-2', airlineId: 'Alpha' }),
      ],
    };

    const result = resolveTurnCashflow(
      fleet,
      makeDemandSnapshot(),
      makeCargoSnapshot(),
      makeEconomics(),
    );

    expect(result.byRoute.map((item) => item.assignmentId)).toEqual(['rt-A', 'rt-a', 'rt-b']);
    expect(result.byAirline.map((item) => item.airlineId)).toEqual(['Alpha', 'beta']);
  });

  it('leaves deeply frozen inputs untouched, includes on-order owners, and handles paused return cargo and missing cabin profiles', () => {
    function deepFreeze<T>(value: T): T {
      if (typeof value === 'object' && value !== null) {
        Object.freeze(value);
        for (const entry of Object.values(value)) {
          deepFreeze(entry);
        }
      }
      return value;
    }

    const fleet: FleetState = deepFreeze({
      nextAirframeSeq: 3,
      nextRouteSeq: 3,
      airframes: [
        makeAirframe({ airframeId: 'af-active', ownerId: 'airline-a' }),
        makeAirframe({
          airframeId: 'af-order',
          ownerId: 'airline-order',
          status: 'on_order',
          deliveryTurn: 3,
        }),
      ],
      cabinTemplates: [],
      manufacturerBacklog: {},
      routeAssignments: [
        makeRoute({
          assignmentId: 'rt-active',
          airframeId: 'af-active',
          airlineId: 'airline-a',
          serviceByCabin: {
            economy: {
              ...EMPTY_ONBOARD_SERVICE_PROFILE,
              hot_meal: 'free',
            },
          },
          cargoRatePerTon: 300,
        }),
        makeRoute({
          assignmentId: 'rt-paused',
          airframeId: 'af-active',
          airlineId: 'airline-paused-route',
          status: 'paused',
          serviceMode: 'cargo',
          cargoRatePerTon: 999,
        }),
      ],
    });
    const demandSnapshot = deepFreeze(
      makeDemandSnapshot([makeCabinSnap('rt-active', 'airline-a', 'first', 5, 5_000)]),
    );
    const cargoSnapshot = deepFreeze(
      makeCargoSnapshot([makeCargoSnap('rt-paused:return', 'airline-cargo-paused', 10, 'cargo')]),
    );
    const economics = deepFreeze(makeEconomics([]));

    const result = resolveTurnCashflow(fleet, demandSnapshot, cargoSnapshot, economics);

    expect(result.byRoute).toEqual([
      {
        assignmentId: 'rt-active',
        airframeId: 'af-active',
        airlineId: 'airline-a',
        originAirportId: 'GRU',
        destinationAirportId: 'GIG',
        passengersBoarded: 5,
        cargoCarriedTons: 0,
        passengerRevenue: 5_000,
        cargoRevenue: 0,
        serviceCost: 0,
        grossContribution: 5_000,
      },
    ]);
    expect(result.byAirline.map((entry) => entry.airlineId)).toEqual([
      'airline-a',
      'airline-cargo-paused',
      'airline-order',
      'airline-paused-route',
    ]);
    expect(result.byAirline[1]).toEqual({
      airlineId: 'airline-cargo-paused',
      passengerRevenue: 0,
      cargoRevenue: 0,
      fuelCost: 0,
      maintenanceCost: 0,
      operatingCost: 0,
      serviceCost: 0,
      netIncome: 0,
    });
    expect(result.byAirline[2]).toEqual({
      airlineId: 'airline-order',
      passengerRevenue: 0,
      cargoRevenue: 0,
      fuelCost: 0,
      maintenanceCost: 0,
      operatingCost: 0,
      serviceCost: 0,
      netIncome: 0,
    });
    expect(result.totalPassengerRevenue).toBe(5_000);
    expect(result.totalCargoRevenue).toBe(0);
    expect(result.totalServiceCost).toBe(0);
    expect(result.totalNetIncome).toBe(5_000);
  });
});
