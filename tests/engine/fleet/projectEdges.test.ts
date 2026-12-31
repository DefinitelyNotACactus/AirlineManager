import { describe, expect, it } from 'vitest';
import {
  buildDefaultCabinTemplate,
  CABIN_RANK,
  calculateCabinLayout,
  computeBlockMinutes,
  computeCabinQuality,
  computeDistanceKm,
  createEmptyFleetState,
  projectFleetToFlightEdges,
  resolveDemandTurn,
} from '@/engine';
import type {
  AircraftModelSeed,
  AirframeInstance,
  AirportNode,
  CabinTemplate,
  FleetState,
  ResolvedWorld,
  RouteAssignment,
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

describe('projectFleetToFlightEdges', () => {
  it('projects passenger and both modes, skips cargo, sorts cabins by CABIN_RANK, and wires hardware quality', () => {
    const template = makeMultiCabinTemplate();
    const layoutResult = calculateCabinLayout(B787_9, template.sections);
    if (!layoutResult.ok) {
      throw new Error(layoutResult.message);
    }
    const distanceKm = computeDistanceKm(JFK, LHR);
    const fleet: FleetState = {
      ...createEmptyFleetState(),
      airframes: [makeAirframe()],
      cabinTemplates: [template],
      routeAssignments: [
        makeAssignment({ assignmentId: 'asg-cargo', serviceMode: 'cargo', fares: {} }),
        makeAssignment({ assignmentId: 'asg-b', serviceMode: 'passenger' }),
        makeAssignment({ assignmentId: 'asg-A', serviceMode: 'both' }),
      ],
    };

    const edges = projectFleetToFlightEdges(fleet, makeWorld());
    expect(edges.map((edge) => edge.id)).toEqual(['asg-A', 'asg-b']);

    const edge = edges[0];
    expect(edge).toBeDefined();
    expect(edge?.flightMinutes).toBe(computeBlockMinutes(distanceKm, B787_9.cruiseSpeedKts));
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
    if (firstSection === undefined || firstConfig === undefined || projectedFirst === undefined) {
      throw new Error('Expected first cabin');
    }
    expect(projectedFirst.seatsOffered).toBe(Math.max(1, Math.round(firstSection.seats * 10)));
    expect(projectedFirst.fare).toBe(6000);
    expect(projectedFirst.quality).toBeCloseTo(
      computeCabinQuality({
        cabin: 'first',
        seatWidthIn: firstSection.seatWidthIn,
        pitchIn: firstConfig.pitchIn,
        seatType: firstConfig.seatType,
        amenities: firstConfig.amenities,
        aisleCount: B787_9.aisleCount,
        ageTurns: 12,
        expectedLifespanTurns: B787_9.expectedLifespanTurns,
        distanceKm,
      }),
      12,
    );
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
    expect(edges).toHaveLength(1);
    expect(edges[0]?.id).toBe('asg-dup');
    expect(edges[0]?.cabins[0]?.fare).toBe(250);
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
    expect(flightEdges).toHaveLength(1);

    const demandResult = resolveDemandTurn({
      ...world.demandInput,
      flightEdges,
    });
    expect(demandResult.ok).toBe(true);
    if (demandResult.ok) {
      expect(demandResult.snapshot.flightCabins.some((c) => c.flightEdgeId === 'asg-live-1')).toBe(
        true,
      );
    }
  });
});
