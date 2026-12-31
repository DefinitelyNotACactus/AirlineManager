import { describe, expect, it } from 'vitest';
import {
  blendCabinQuality,
  buildDefaultCabinTemplate,
  CABIN_RANK,
  calculateCabinLayout,
  computeBlockMinutes,
  computeCabinQuality,
  computeDistanceKm,
  computeOnboardServiceScore,
  createEmptyFleetState,
  projectFleetToFlightEdges,
  resolveDemandTurn,
  resolveRouteAssignmentId,
  ROUTE_RETURN_EDGE_SUFFIX,
} from '@/engine';
import type {
  AircraftModelSeed,
  AirframeInstance,
  AirportNode,
  CabinTemplate,
  FleetState,
  OnboardServiceProfile,
  ResolvedWorld,
  RouteAssignment,
  RouteDirectionMode,
} from '@/engine';
import { resolveDiskWorld } from '@tests/helpers/loadDiskDataset';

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
  fuelBurnPerHour: 2400,
  baseMaintenancePerTurn: 180_000,
  baseMaintenancePerFlightHour: 620,
  expectedLifespanTurns: 300,
  baseLeadTurns: 6,
  monthlyProductionRate: 12,
};

const B787_9: AircraftModelSeed = {
  id: 'b787_9',
  manufacturerId: 'boeing',
  family: '787',
  name: 'Boeing 787-9',
  role: 'passenger',
  launchYear: 2014,
  endOfProductionYear: null,
  cruiseSpeedKts: 488,
  rangeKm: 14010,
  minRunwayFt: 9200,
  certifications: ['ANAC', 'CAAC', 'EASA', 'FAA', 'JCAB', 'UK_CAA'],
  cabinLengthIn: 1850,
  cabinWidthIn: 190,
  aisleCount: 2,
  aisleWidthIn: 18,
  galleyLavLengthIn: 300,
  maxExitLimit: 420,
  bellyCargoTons: 22,
  totalCargoTons: 22,
  listPrice: 292_500_000,
  fuelBurnPerHour: 5400,
  baseMaintenancePerTurn: 360_000,
  baseMaintenancePerFlightHour: 1200,
  expectedLifespanTurns: 324,
  baseLeadTurns: 8,
  monthlyProductionRate: 5,
};

const B777F: AircraftModelSeed = {
  id: 'b777f',
  manufacturerId: 'boeing',
  family: '777',
  name: 'Boeing 777F',
  role: 'freighter',
  launchYear: 2009,
  endOfProductionYear: null,
  cruiseSpeedKts: 484,
  rangeKm: 9200,
  minRunwayFt: 9800,
  certifications: ['ANAC', 'CAAC', 'EASA', 'FAA', 'JCAB', 'UK_CAA'],
  cabinLengthIn: 0,
  cabinWidthIn: 0,
  aisleCount: 0,
  aisleWidthIn: 0,
  galleyLavLengthIn: 0,
  maxExitLimit: 0,
  bellyCargoTons: 0,
  totalCargoTons: 102,
  listPrice: 352_300_000,
  fuelBurnPerHour: 6800,
  baseMaintenancePerTurn: 420_000,
  baseMaintenancePerFlightHour: 1450,
  expectedLifespanTurns: 360,
  baseLeadTurns: 10,
  monthlyProductionRate: 3,
};

const JFK: AirportNode = {
  id: 'JFK',
  lat: 40.6413,
  lon: -73.7781,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const LHR: AirportNode = {
  id: 'LHR',
  lat: 51.47,
  lon: -0.4543,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const CLOSED: AirportNode = {
  id: 'OLD',
  lat: 41.0,
  lon: -74.0,
  active: false,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

function makeWorld(overrides: Partial<ResolvedWorld> = {}): ResolvedWorld {
  return {
    asOf: '2026-01-01',
    datasetVersion: 'test',
    scenarioId: 'test',
    startYear: 2026,
    startMonthIndex: 0,
    playerAirlineId: 'air_1',
    demandInput: {
      regions: [],
      airports: [JFK, LHR, CLOSED],
      groundBridges: [],
      flightEdges: [],
    },
    airportsMeta: {},
    regionsMeta: {},
    bridgesMeta: {},
    airlinesMeta: {},
    manufacturersById: {},
    aircraftModelsById: {
      [A320NEO.id]: A320NEO,
      [B787_9.id]: B787_9,
      [B777F.id]: B777F,
    },
    previewBaseline: { cash: 0, profitLoss: 0, debt: 0, cargoTons: 0 },
    warnings: [],
    ...overrides,
  };
}

function makeMultiCabinTemplate(): CabinTemplate {
  return {
    templateId: 'tpl-wide-multi',
    airlineId: 'air_1',
    modelId: B787_9.id,
    name: '787-9 Three Class',
    sections: [
      {
        cabin: 'first',
        lengthShare: 0.15,
        abreastLayout: '1-2-1',
        pitchIn: 76,
        seatType: 'suite',
        amenities: { wifi: true, power: true, ife: true },
      },
      {
        cabin: 'business',
        lengthShare: 0.25,
        abreastLayout: '1-2-1',
        pitchIn: 60,
        seatType: 'lie_flat',
        amenities: { wifi: true, power: true, ife: true },
      },
      {
        cabin: 'economy',
        lengthShare: 0.6,
        abreastLayout: '3-3-3',
        pitchIn: 31,
        seatType: 'standard',
        amenities: { wifi: false, power: true, ife: true },
      },
    ],
  };
}

function makeAirframe(overrides: Partial<AirframeInstance> = {}): AirframeInstance {
  return {
    airframeId: 'af-000001',
    modelId: B787_9.id,
    ownerId: 'air_1',
    ownershipType: 'owned',
    status: 'active',
    orderTurn: 0,
    deliveryTurn: 8,
    ageTurns: 12,
    flightHours: 2400,
    condition: 0.9,
    cabinTemplateId: 'tpl-wide-multi',
    homeBaseAirportId: null,
    ...overrides,
  };
}

function makeAssignment(overrides: Partial<RouteAssignment> = {}): RouteAssignment {
  return {
    assignmentId: 'asg-1',
    airframeId: 'af-000001',
    airlineId: 'air_1',
    originAirportId: 'JFK',
    destinationAirportId: 'LHR',
    directionMode: 'round_trip',
    status: 'active',
    serviceMode: 'both',
    frequencyPerTurn: 10,
    fares: { economy: 500, business: 2500, first: 6000 },
    cargoRatePerTon: 1200,
    serviceByCabin: {},
    groundQuality: 0.8,
    ...overrides,
  };
}

const FULL_SERVICE_PROFILE: OnboardServiceProfile = {
  light_snack: 'free',
  hot_meal: 'free',
  non_alcoholic_beverages: 'free',
  alcoholic_beverages: 'free',
  headphones: 'free',
  blanket_and_pillow: 'free',
  amenity_kit: 'free',
};

describe('ROUTE_RETURN_EDGE_SUFFIX and resolveRouteAssignmentId', () => {
  it('strips only a trailing :return suffix from edge IDs', () => {
    expect(ROUTE_RETURN_EDGE_SUFFIX).toBe(':return');
    expect(resolveRouteAssignmentId('rt-000001')).toBe('rt-000001');
    expect(resolveRouteAssignmentId('rt-000001:return')).toBe('rt-000001');
    expect(resolveRouteAssignmentId('rt-000001:return:return')).toBe('rt-000001:return');
    expect(resolveRouteAssignmentId('rt:return-1')).toBe('rt:return-1');
    expect(resolveRouteAssignmentId(':return')).toBe('');
    expect(resolveRouteAssignmentId('')).toBe('');
  });
});

describe('projectFleetToFlightEdges', () => {
  it('projects round_trip pairs, skips cargo, sorts cabins by CABIN_RANK, and blends quality', () => {
    const template = makeMultiCabinTemplate();
    const layoutResult = calculateCabinLayout(B787_9, template.sections);
    if (!layoutResult.ok) {
      throw new Error(layoutResult.message);
    }
    const distanceKm = computeDistanceKm(JFK, LHR);
    const expectedFlightMinutes = computeBlockMinutes(distanceKm, B787_9.cruiseSpeedKts);
    const fleet: FleetState = {
      ...createEmptyFleetState(),
      airframes: [makeAirframe()],
      cabinTemplates: [template],
      routeAssignments: [
        makeAssignment({ assignmentId: 'asg-cargo', serviceMode: 'cargo', fares: {} }),
        makeAssignment({ assignmentId: 'asg-b', serviceMode: 'passenger' }),
        makeAssignment({
          assignmentId: 'asg-A',
          serviceMode: 'both',
          serviceByCabin: { first: FULL_SERVICE_PROFILE },
        }),
      ],
    };

    const edges = projectFleetToFlightEdges(fleet, makeWorld());
    expect(edges.map((edge) => edge.id)).toEqual([
      'asg-A',
      'asg-A:return',
      'asg-b',
      'asg-b:return',
    ]);

    const edge = edges[0];
    const returnEdge = edges[1];
    expect(edge).toBeDefined();
    expect(returnEdge).toBeDefined();
    expect(edge?.originAirportId).toBe('JFK');
    expect(edge?.destinationAirportId).toBe('LHR');
    expect(returnEdge?.originAirportId).toBe('LHR');
    expect(returnEdge?.destinationAirportId).toBe('JFK');
    expect(returnEdge?.airlineId).toBe(edge?.airlineId);
    expect(returnEdge?.frequencyPerTurn).toBe(edge?.frequencyPerTurn);
    expect(returnEdge?.flightMinutes).toBe(edge?.flightMinutes);
    expect(returnEdge?.reliability).toBe(edge?.reliability);
    expect(returnEdge?.groundQuality).toBe(edge?.groundQuality);
    expect(returnEdge?.cabins).not.toBe(edge?.cabins);
    expect(returnEdge?.cabins[0]).not.toBe(edge?.cabins[0]);
    expect(returnEdge?.cabins).toEqual(edge?.cabins);

    expect(edge?.flightMinutes).toBe(expectedFlightMinutes);
    expect(edge?.reliability).toBeCloseTo(
      0.65 + 0.34 * 0.9 - 0.1 * (12 / B787_9.expectedLifespanTurns),
      10,
    );
    expect(edge?.cabins.map((cabin) => cabin.cabin)).toEqual(['economy', 'business', 'first']);
    for (let index = 1; index < (edge?.cabins.length ?? 0); index += 1) {
      const prev = edge?.cabins[index - 1];
      const curr = edge?.cabins[index];
      expect(CABIN_RANK[prev?.cabin ?? 'economy']).toBeLessThan(
        CABIN_RANK[curr?.cabin ?? 'economy'],
      );
    }

    const firstSection = layoutResult.layout.sections.find((s) => s.cabin === 'first');
    const firstConfig = template.sections.find((s) => s.cabin === 'first');
    const projectedFirst = edge?.cabins.find((c) => c.cabin === 'first');
    const econSection = layoutResult.layout.sections.find((s) => s.cabin === 'economy');
    const econConfig = template.sections.find((s) => s.cabin === 'economy');
    const projectedEcon = edge?.cabins.find((c) => c.cabin === 'economy');
    if (
      firstSection === undefined ||
      firstConfig === undefined ||
      projectedFirst === undefined ||
      econSection === undefined ||
      econConfig === undefined ||
      projectedEcon === undefined
    ) {
      throw new Error('Expected first and economy cabins');
    }
    expect(projectedFirst.seatsOffered).toBe(Math.max(1, Math.round(firstSection.seats * 10)));
    expect(projectedFirst.fare).toBe(6000);
    const firstHardware = computeCabinQuality({
      cabin: 'first',
      seatWidthIn: firstSection.seatWidthIn,
      pitchIn: firstConfig.pitchIn,
      seatType: firstConfig.seatType,
      amenities: firstConfig.amenities,
      aisleCount: B787_9.aisleCount,
      ageTurns: 12,
      expectedLifespanTurns: B787_9.expectedLifespanTurns,
      distanceKm,
    });
    const firstServiceScore = computeOnboardServiceScore(
      'first',
      expectedFlightMinutes,
      FULL_SERVICE_PROFILE,
    );
    expect(firstServiceScore).toBeCloseTo(1, 12);
    expect(projectedFirst.quality).toBeCloseTo(
      blendCabinQuality(firstHardware, firstServiceScore, expectedFlightMinutes),
      12,
    );

    const econHardware = computeCabinQuality({
      cabin: 'economy',
      seatWidthIn: econSection.seatWidthIn,
      pitchIn: econConfig.pitchIn,
      seatType: econConfig.seatType,
      amenities: econConfig.amenities,
      aisleCount: B787_9.aisleCount,
      ageTurns: 12,
      expectedLifespanTurns: B787_9.expectedLifespanTurns,
      distanceKm,
    });
    expect(projectedEcon.quality).toBeCloseTo(
      blendCabinQuality(econHardware, 0, expectedFlightMinutes),
      12,
    );
  });

  it('projects one_way routes as a single edge and sorts prefix/suffix IDs in UTF-16 order', () => {
    const defaultTpl = buildDefaultCabinTemplate('air_1', A320NEO);
    if (defaultTpl === null) {
      throw new Error('Expected template');
    }
    const inheritedService = Object.create({ economy: FULL_SERVICE_PROFILE }) as Partial<
      Record<'economy', OnboardServiceProfile>
    >;
    const fleet: FleetState = {
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({
          airframeId: 'af-1',
          modelId: A320NEO.id,
          cabinTemplateId: defaultTpl.templateId,
        }),
      ],
      cabinTemplates: [defaultTpl],
      routeAssignments: [
        makeAssignment({
          assignmentId: 'a',
          airframeId: 'af-1',
          directionMode: 'round_trip',
          fares: { economy: 250 },
          serviceByCabin: inheritedService,
        }),
        makeAssignment({
          assignmentId: 'a:1',
          airframeId: 'af-1',
          directionMode: 'one_way',
          fares: { economy: 250 },
        }),
        makeAssignment({
          assignmentId: 'a:z',
          airframeId: 'af-1',
          directionMode: 'one_way',
          fares: { economy: 250 },
        }),
        makeAssignment({
          assignmentId: 'paused-rt',
          airframeId: 'af-1',
          status: 'paused',
          directionMode: 'round_trip',
          fares: { economy: 250 },
        }),
        makeAssignment({
          assignmentId: 'bad-dir',
          airframeId: 'af-1',
          directionMode: 'multi_leg' as unknown as RouteDirectionMode,
          fares: { economy: 250 },
        }),
        makeAssignment({
          assignmentId: 'bad-suffix:return',
          airframeId: 'af-1',
          directionMode: 'one_way',
          fares: { economy: 250 },
        }),
        makeAssignment({
          assignmentId: 'frac-freq',
          airframeId: 'af-1',
          directionMode: 'one_way',
          frequencyPerTurn: 2.5,
          fares: { economy: 250 },
        }),
      ],
    };

    const edges = projectFleetToFlightEdges(fleet, makeWorld());
    expect(edges.map((edge) => edge.id)).toEqual(['a', 'a:1', 'a:return', 'a:z']);
    expect(edges[1]?.originAirportId).toBe('JFK');
    expect(edges[1]?.destinationAirportId).toBe('LHR');
    expect(edges[2]?.originAirportId).toBe('LHR');
    expect(edges[2]?.destinationAirportId).toBe('JFK');
    expect(edges[0]?.cabins[0]?.quality).toBe(edges[1]?.cabins[0]?.quality);
  });

  it('clamps reliability to [0.5, 0.99] and handles non-finite condition/lifespan', () => {
    const defaultTpl = buildDefaultCabinTemplate('air_1', A320NEO);
    if (defaultTpl === null) {
      throw new Error('Expected template');
    }
    const world = makeWorld({
      aircraftModelsById: {
        ...makeWorld().aircraftModelsById,
        bad_life: { ...A320NEO, id: 'bad_life', expectedLifespanTurns: Number.NaN },
      },
    });
    const fleet: FleetState = {
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({
          airframeId: 'af-low',
          modelId: A320NEO.id,
          cabinTemplateId: defaultTpl.templateId,
          condition: -1,
          ageTurns: 999,
        }),
        makeAirframe({
          airframeId: 'af-high',
          modelId: A320NEO.id,
          cabinTemplateId: defaultTpl.templateId,
          condition: 2,
          ageTurns: 0,
        }),
        makeAirframe({
          airframeId: 'af-nan',
          modelId: A320NEO.id,
          cabinTemplateId: defaultTpl.templateId,
          condition: Number.NaN,
          ageTurns: 0,
        }),
        makeAirframe({
          airframeId: 'af-bad-life',
          modelId: 'bad_life',
          cabinTemplateId: 'tpl-bad-life',
          condition: 1,
          ageTurns: 0,
        }),
      ],
      cabinTemplates: [
        defaultTpl,
        { ...defaultTpl, templateId: 'tpl-bad-life', modelId: 'bad_life' },
      ],
      routeAssignments: [
        makeAssignment({ assignmentId: 'e-1', airframeId: 'af-low', fares: { economy: 200 } }),
        makeAssignment({ assignmentId: 'e-2', airframeId: 'af-high', fares: { economy: 200 } }),
        makeAssignment({ assignmentId: 'e-3', airframeId: 'af-nan', fares: { economy: 200 } }),
        makeAssignment({
          assignmentId: 'e-4',
          airframeId: 'af-bad-life',
          fares: { economy: 200 },
        }),
      ],
    };

    const edges = projectFleetToFlightEdges(fleet, world);
    expect(edges.find((e) => e.id === 'e-1')?.reliability).toBe(0.5);
    expect(edges.find((e) => e.id === 'e-2')?.reliability).toBe(0.99);
    expect(edges.find((e) => e.id === 'e-3')?.reliability).toBe(0.5);
    expect(edges.find((e) => e.id === 'e-4')?.reliability).toBe(0.99);
  });

  it('deduplicates by assignmentId keeping the first valid entry and skips invalid assignments', () => {
    const validTpl = buildDefaultCabinTemplate('air_1', A320NEO);
    if (validTpl === null) {
      throw new Error('Expected template');
    }
    const invalidTpl: CabinTemplate = {
      ...validTpl,
      templateId: 'tpl-invalid',
      sections: [
        {
          cabin: 'economy',
          lengthShare: 1,
          abreastLayout: '5-5',
          pitchIn: 30,
          seatType: 'standard',
          amenities: { wifi: false, power: false, ife: false },
        },
      ],
    };

    const inheritedFares = Object.create({ economy: 250 }) as Partial<Record<'economy', number>>;
    const fleet: FleetState = {
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({
          airframeId: 'af-ok',
          modelId: A320NEO.id,
          cabinTemplateId: validTpl.templateId,
        }),
        makeAirframe({
          airframeId: 'af-ok',
          modelId: A320NEO.id,
          status: 'retired',
          cabinTemplateId: validTpl.templateId,
        }),
        makeAirframe({
          airframeId: 'af-stored',
          modelId: A320NEO.id,
          status: 'stored',
          cabinTemplateId: validTpl.templateId,
        }),
        makeAirframe({
          airframeId: 'af-no-tpl',
          modelId: A320NEO.id,
          cabinTemplateId: null,
        }),
        makeAirframe({
          airframeId: 'af-missing-tpl',
          modelId: A320NEO.id,
          cabinTemplateId: 'tpl-nope',
        }),
        makeAirframe({
          airframeId: 'af-bad-tpl',
          modelId: A320NEO.id,
          cabinTemplateId: 'tpl-invalid',
        }),
        makeAirframe({
          airframeId: 'af-freighter',
          modelId: B777F.id,
          cabinTemplateId: validTpl.templateId,
        }),
        makeAirframe({
          airframeId: 'af-bad-model',
          modelId: '__proto__',
          cabinTemplateId: validTpl.templateId,
        }),
      ],
      cabinTemplates: [validTpl, invalidTpl, validTpl],
      routeAssignments: [
        makeAssignment({ assignmentId: '   ', airframeId: 'af-ok', fares: { economy: 200 } }),
        makeAssignment({
          assignmentId: 'asg-dup',
          airframeId: 'af-ok',
          fares: { economy: 199.5 },
        }),
        makeAssignment({
          assignmentId: 'asg-dup',
          airframeId: 'af-ok',
          fares: { economy: 250 },
        }),
        makeAssignment({
          assignmentId: 'asg-dup',
          airframeId: 'af-ok',
          fares: { economy: 300 },
        }),
        makeAssignment({
          assignmentId: 'asg-bad-owner',
          airframeId: 'af-ok',
          airlineId: 'other',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-stored',
          airframeId: 'af-stored',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-no-tpl',
          airframeId: 'af-no-tpl',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-missing-tpl',
          airframeId: 'af-missing-tpl',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-bad-tpl',
          airframeId: 'af-bad-tpl',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-freighter',
          airframeId: 'af-freighter',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-bad-model',
          airframeId: 'af-bad-model',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-same-apt',
          airframeId: 'af-ok',
          originAirportId: 'JFK',
          destinationAirportId: 'JFK',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-closed',
          airframeId: 'af-ok',
          originAirportId: 'OLD',
          destinationAirportId: 'LHR',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-bad-freq',
          airframeId: 'af-ok',
          frequencyPerTurn: 0,
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-bad-gq',
          airframeId: 'af-ok',
          groundQuality: 1.5,
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-proto-fare',
          airframeId: 'af-ok',
          fares: inheritedFares,
        }),
        makeAssignment({
          assignmentId: 'asg-bad-seats',
          airframeId: 'af-ok',
          frequencyPerTurn: Number.MAX_SAFE_INTEGER,
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: '__proto__',
          airframeId: 'af-ok',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-proto-airline',
          airframeId: 'af-ok',
          airlineId: 'constructor',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'asg-proto-airport',
          airframeId: 'af-ok',
          originAirportId: 'prototype',
          fares: { economy: 200 },
        }),
      ],
    };

    const protoWorld = makeWorld({
      demandInput: {
        regions: [],
        airports: [JFK, LHR, CLOSED, { ...JFK, id: 'prototype' }],
        groundBridges: [],
        flightEdges: [],
      },
    });
    const edges = projectFleetToFlightEdges(fleet, protoWorld);
    expect(edges.map((edge) => edge.id)).toEqual(['asg-dup', 'asg-dup:return']);
    expect(edges[0]?.cabins[0]?.fare).toBe(250);
    expect(edges[1]?.cabins[0]?.fare).toBe(250);
  });

  it('integrates projected FlightEdge[] directly into resolveDemandTurn with real disk world data', () => {
    const world = resolveDiskWorld(0);
    const activeAirports = world.demandInput.airports.filter((airport) => airport.active);
    const origin = activeAirports[0];
    const destination = activeAirports[1];
    const model = world.aircraftModelsById['a320neo'];
    if (origin === undefined || destination === undefined || model === undefined) {
      throw new Error('Expected disk dataset fixtures');
    }

    const template = buildDefaultCabinTemplate(world.playerAirlineId, model);
    if (template === null) {
      throw new Error('Expected default template for a320neo');
    }

    const fleet: FleetState = {
      ...createEmptyFleetState(),
      airframes: [
        {
          airframeId: 'af-000001',
          modelId: model.id,
          ownerId: world.playerAirlineId,
          ownershipType: 'owned',
          status: 'active',
          orderTurn: 0,
          deliveryTurn: 0,
          ageTurns: 0,
          flightHours: 0,
          condition: 1,
          cabinTemplateId: template.templateId,
          homeBaseAirportId: null,
        },
      ],
      cabinTemplates: [template],
      routeAssignments: [
        {
          assignmentId: 'asg-live-1',
          airframeId: 'af-000001',
          airlineId: world.playerAirlineId,
          originAirportId: origin.id,
          destinationAirportId: destination.id,
          directionMode: 'round_trip',
          status: 'active',
          serviceMode: 'both',
          frequencyPerTurn: 12,
          fares: { economy: 220 },
          cargoRatePerTon: 900,
          serviceByCabin: {},
          groundQuality: 0.75,
        },
      ],
    };

    const flightEdges = projectFleetToFlightEdges(fleet, world);
    expect(flightEdges.map((edge) => edge.id)).toEqual(['asg-live-1', 'asg-live-1:return']);

    const demandResult = resolveDemandTurn({
      ...world.demandInput,
      flightEdges,
    });
    expect(demandResult.ok).toBe(true);
    if (demandResult.ok) {
      expect(demandResult.snapshot.flightCabins.some((c) => c.flightEdgeId === 'asg-live-1')).toBe(
        true,
      );
      expect(
        demandResult.snapshot.flightCabins.some((c) => c.flightEdgeId === 'asg-live-1:return'),
      ).toBe(true);
    }
  });

  it('uses block flightMinutes rather than cruise minutes when classifying haul bucket for quality blending', () => {
    const eq: AirportNode = {
      id: 'EQA',
      lat: 0,
      lon: 0,
      active: true,
      minConnectionMinutes: 45,
      transferFrictionMinutes: 10,
    };
    const mid: AirportNode = {
      id: 'MID',
      lat: 12.4,
      lon: 0,
      active: true,
      minConnectionMinutes: 45,
      transferFrictionMinutes: 10,
    };
    const distanceKm = computeDistanceKm(eq, mid);
    const cruiseMinutes = Math.round((distanceKm / (A320NEO.cruiseSpeedKts * 1.852)) * 60);
    const flightMinutes = computeBlockMinutes(distanceKm, A320NEO.cruiseSpeedKts);
    expect(cruiseMinutes).toBeLessThan(120);
    expect(flightMinutes).toBeGreaterThanOrEqual(120);
    expect(flightMinutes).toBeLessThan(360);

    const template = buildDefaultCabinTemplate('air_1', A320NEO);
    if (template === null) {
      throw new Error('Expected default template');
    }
    const layoutResult = calculateCabinLayout(A320NEO, template.sections);
    if (!layoutResult.ok) {
      throw new Error(layoutResult.message);
    }
    const econSection = layoutResult.layout.sections.find((s) => s.cabin === 'economy');
    const econConfig = template.sections.find((s) => s.cabin === 'economy');
    if (econSection === undefined || econConfig === undefined) {
      throw new Error('Expected economy section');
    }

    const fleet: FleetState = {
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({
          airframeId: 'af-haul',
          modelId: A320NEO.id,
          cabinTemplateId: template.templateId,
        }),
      ],
      cabinTemplates: [template],
      routeAssignments: [
        makeAssignment({
          assignmentId: 'rt-haul',
          airframeId: 'af-haul',
          originAirportId: 'EQA',
          destinationAirportId: 'MID',
          directionMode: 'one_way',
          serviceMode: 'passenger',
          fares: { economy: 200 },
          serviceByCabin: { economy: FULL_SERVICE_PROFILE },
        }),
      ],
    };
    const world = makeWorld({
      demandInput: {
        regions: [],
        airports: [eq, mid],
        groundBridges: [],
        flightEdges: [],
      },
    });

    const edges = projectFleetToFlightEdges(fleet, world);
    expect(edges).toHaveLength(1);
    const hardwareQuality = computeCabinQuality({
      cabin: 'economy',
      seatWidthIn: econSection.seatWidthIn,
      pitchIn: econConfig.pitchIn,
      seatType: econConfig.seatType,
      amenities: econConfig.amenities,
      aisleCount: A320NEO.aisleCount,
      ageTurns: 12,
      expectedLifespanTurns: A320NEO.expectedLifespanTurns,
      distanceKm,
    });
    const expectedQuality = blendCabinQuality(
      hardwareQuality,
      computeOnboardServiceScore('economy', flightMinutes, FULL_SERVICE_PROFILE),
      flightMinutes,
    );
    const wrongCruiseQuality = blendCabinQuality(
      hardwareQuality,
      computeOnboardServiceScore('economy', cruiseMinutes, FULL_SERVICE_PROFILE),
      cruiseMinutes,
    );
    expect(edges[0]?.flightMinutes).toBe(flightMinutes);
    expect(edges[0]?.cabins[0]?.quality).toBeCloseTo(expectedQuality, 12);
    expect(edges[0]?.cabins[0]?.quality).not.toBeCloseTo(wrongCruiseQuality, 4);
  });

  it('guards :return collisions, duplicate direction modes, paused-before-active, and unsafe frequencies', () => {
    const template = buildDefaultCabinTemplate('air_1', A320NEO);
    if (template === null) {
      throw new Error('Expected default template');
    }
    const extraAirport: AirportNode = {
      id: 'CDG',
      lat: 49.0097,
      lon: 2.5479,
      active: true,
      minConnectionMinutes: 60,
      transferFrictionMinutes: 15,
    };
    const world = makeWorld({
      demandInput: {
        regions: [],
        airports: [JFK, LHR, extraAirport],
        groundBridges: [],
        flightEdges: [],
      },
    });
    const fleet: FleetState = {
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({
          airframeId: 'af-1',
          modelId: A320NEO.id,
          cabinTemplateId: template.templateId,
        }),
      ],
      cabinTemplates: [template],
      routeAssignments: [
        makeAssignment({
          assignmentId: ':return',
          airframeId: 'af-1',
          directionMode: 'one_way',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'rt-1:return:return',
          airframeId: 'af-1',
          directionMode: 'round_trip',
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'rt-1',
          airframeId: 'af-1',
          originAirportId: 'JFK',
          destinationAirportId: 'LHR',
          directionMode: 'round_trip',
          fares: { economy: 300 },
        }),
        makeAssignment({
          assignmentId: 'rt-1:return',
          airframeId: 'af-1',
          originAirportId: 'JFK',
          destinationAirportId: 'CDG',
          directionMode: 'one_way',
          fares: { economy: 999 },
        }),
        makeAssignment({
          assignmentId: 'dup-dir',
          airframeId: 'af-1',
          originAirportId: 'JFK',
          destinationAirportId: 'LHR',
          directionMode: 'one_way',
          fares: { economy: 210 },
        }),
        makeAssignment({
          assignmentId: 'dup-dir',
          airframeId: 'af-1',
          originAirportId: 'JFK',
          destinationAirportId: 'CDG',
          directionMode: 'round_trip',
          fares: { economy: 500 },
        }),
        makeAssignment({
          assignmentId: 'dup-paused',
          airframeId: 'af-1',
          status: 'paused',
          directionMode: 'round_trip',
          fares: { economy: 100 },
        }),
        makeAssignment({
          assignmentId: 'dup-paused',
          airframeId: 'af-1',
          status: 'active',
          directionMode: 'one_way',
          fares: { economy: 220 },
        }),
        makeAssignment({
          assignmentId: 'neg-freq',
          airframeId: 'af-1',
          frequencyPerTurn: -1,
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'nan-freq',
          airframeId: 'af-1',
          frequencyPerTurn: Number.NaN,
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'inf-freq',
          airframeId: 'af-1',
          frequencyPerTurn: Number.POSITIVE_INFINITY,
          fares: { economy: 200 },
        }),
        makeAssignment({
          assignmentId: 'unsafe-freq',
          airframeId: 'af-1',
          frequencyPerTurn: Number.MAX_SAFE_INTEGER + 1,
          fares: { economy: 200 },
        }),
      ],
    };

    const edges = projectFleetToFlightEdges(fleet, world);
    expect(edges.map((edge) => edge.id)).toEqual(['dup-dir', 'dup-paused', 'rt-1', 'rt-1:return']);
    expect(edges.find((e) => e.id === 'rt-1:return')?.originAirportId).toBe('LHR');
    expect(edges.find((e) => e.id === 'rt-1:return')?.destinationAirportId).toBe('JFK');
    expect(edges.find((e) => e.id === 'rt-1:return')?.cabins[0]?.fare).toBe(300);
    expect(edges.find((e) => e.id === 'dup-dir')?.cabins[0]?.fare).toBe(210);
    expect(edges.find((e) => e.id === 'dup-paused')?.cabins[0]?.fare).toBe(220);
  });
});
