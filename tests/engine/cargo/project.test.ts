import { describe, expect, it } from 'vitest';
import {
  computeBlockMinutes,
  computeDistanceKm,
  computeEffectiveCargoTons,
  createEmptyFleetState,
  PAYLOAD_RANGE_KNEE_RATIO,
  PAYLOAD_RANGE_MAX_TAPER,
  projectFleetToCargoEdges,
} from '@/engine';
import type {
  AircraftModelSeed,
  AirframeInstance,
  AirportNode,
  FleetState,
  ResolvedWorld,
  RouteAssignment,
} from '@/engine';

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

const COMBI_747: AircraftModelSeed = {
  id: 'b747_400m',
  manufacturerId: 'boeing',
  family: '747',
  name: 'Boeing 747-400M',
  role: 'combi',
  launchYear: 1989,
  endOfProductionYear: 2009,
  cruiseSpeedKts: 493,
  rangeKm: 12000,
  minRunwayFt: 10500,
  certifications: ['EASA', 'FAA'],
  cabinLengthIn: 1700,
  cabinWidthIn: 210,
  aisleCount: 2,
  aisleWidthIn: 18,
  galleyLavLengthIn: 260,
  maxExitLimit: 320,
  bellyCargoTons: 18,
  totalCargoTons: 65,
  listPrice: 230_000_000,
  fuelBurnPerHour: 9500,
  baseMaintenancePerTurn: 500_000,
  baseMaintenancePerFlightHour: 1900,
  expectedLifespanTurns: 360,
  baseLeadTurns: 10,
  monthlyProductionRate: 2,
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

const NRT: AirportNode = {
  id: 'NRT',
  lat: 35.7647,
  lon: 140.3864,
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
      airports: [JFK, LHR, NRT, CLOSED],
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
      [B777F.id]: B777F,
      [COMBI_747.id]: COMBI_747,
    },
    previewBaseline: { cash: 0, profitLoss: 0, debt: 0, cargoTons: 0 },
    warnings: [],
    ...overrides,
  };
}

function makeAirframe(overrides: Partial<AirframeInstance> = {}): AirframeInstance {
  return {
    airframeId: 'af-000001',
    modelId: B777F.id,
    ownerId: 'air_1',
    ownershipType: 'owned',
    status: 'active',
    orderTurn: 0,
    deliveryTurn: 8,
    ageTurns: 18,
    flightHours: 3600,
    condition: 0.92,
    cabinTemplateId: null,
    homeBaseAirportId: null,
    ...overrides,
  };
}

function makeAssignment(overrides: Partial<RouteAssignment> = {}): RouteAssignment {
  return {
    assignmentId: 'cargo-1',
    airframeId: 'af-000001',
    airlineId: 'air_1',
    originAirportId: 'JFK',
    destinationAirportId: 'LHR',
    directionMode: 'round_trip',
    status: 'active',
    serviceMode: 'cargo',
    frequencyPerTurn: 10,
    fares: {},
    cargoRatePerTon: 1200,
    serviceByCabin: {},
    groundQuality: 0.75,
    ...overrides,
  };
}

describe('computeEffectiveCargoTons', () => {
  it('handles role and serviceMode compatibility across freighter, passenger, and combi models', () => {
    expect(computeEffectiveCargoTons(B777F, 'cargo', 1000)).toBe(102);
    expect(computeEffectiveCargoTons(B777F, 'both', 1000)).toBe(0);
    expect(computeEffectiveCargoTons(B777F, 'passenger', 1000)).toBe(0);

    expect(computeEffectiveCargoTons(A320NEO, 'both', 1000)).toBe(16.5);
    expect(computeEffectiveCargoTons(A320NEO, 'cargo', 1000)).toBe(0);
    expect(computeEffectiveCargoTons(A320NEO, 'passenger', 1000)).toBe(0);

    expect(computeEffectiveCargoTons(COMBI_747, 'cargo', 1000)).toBe(65);
    expect(computeEffectiveCargoTons(COMBI_747, 'both', 1000)).toBe(18);
    expect(computeEffectiveCargoTons(COMBI_747, 'passenger', 1000)).toBe(0);
  });

  it('stays flat up to the 75% range knee and tapers linearly to 35% of base at 100% range', () => {
    const kneeDistance = B777F.rangeKm * PAYLOAD_RANGE_KNEE_RATIO;
    const midTaperDistance = B777F.rangeKm * 0.875;

    expect(computeEffectiveCargoTons(B777F, 'cargo', 0)).toBe(102);
    expect(computeEffectiveCargoTons(B777F, 'cargo', kneeDistance)).toBe(102);
    expect(computeEffectiveCargoTons(B777F, 'cargo', midTaperDistance)).toBeCloseTo(
      102 * (1 - 0.5 * PAYLOAD_RANGE_MAX_TAPER),
      10,
    );
    expect(computeEffectiveCargoTons(B777F, 'cargo', B777F.rangeKm)).toBeCloseTo(
      102 * (1 - PAYLOAD_RANGE_MAX_TAPER),
      10,
    );
  });

  it('returns 0 for invalid, negative, out-of-range distances and degenerate model values', () => {
    expect(computeEffectiveCargoTons(B777F, 'cargo', B777F.rangeKm + 0.1)).toBe(0);
    expect(computeEffectiveCargoTons(B777F, 'cargo', -1)).toBe(0);
    expect(computeEffectiveCargoTons(B777F, 'cargo', Number.NaN)).toBe(0);
    expect(computeEffectiveCargoTons(B777F, 'cargo', Number.POSITIVE_INFINITY)).toBe(0);
    expect(computeEffectiveCargoTons({ ...B777F, rangeKm: 0 }, 'cargo', 0)).toBe(0);
    expect(computeEffectiveCargoTons({ ...B777F, rangeKm: Number.NaN }, 'cargo', 100)).toBe(0);
    expect(computeEffectiveCargoTons({ ...B777F, totalCargoTons: 0 }, 'cargo', 100)).toBe(0);
    expect(computeEffectiveCargoTons({ ...A320NEO, bellyCargoTons: -5 }, 'both', 100)).toBe(0);
  });
});

describe('projectFleetToCargoEdges', () => {
  it('projects freighter cargo, passenger belly-cargo, and combi legs sorted by assignmentId', () => {
    const jfkLhrKm = computeDistanceKm(JFK, LHR);
    const fleet: FleetState = {
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({ airframeId: 'af-freighter', modelId: B777F.id }),
        makeAirframe({
          airframeId: 'af-pax',
          modelId: A320NEO.id,
          cabinTemplateId: 'tpl-1',
          condition: 0.9,
          ageTurns: 15,
        }),
        makeAirframe({
          airframeId: 'af-combi',
          modelId: COMBI_747.id,
          cabinTemplateId: 'tpl-2',
          condition: 0.85,
          ageTurns: 36,
        }),
      ],
      routeAssignments: [
        makeAssignment({
          assignmentId: 'c-pax-only',
          airframeId: 'af-pax',
          serviceMode: 'passenger',
        }),
        makeAssignment({
          assignmentId: 'c-combi-both',
          airframeId: 'af-combi',
          serviceMode: 'both',
          frequencyPerTurn: 4,
        }),
        makeAssignment({
          assignmentId: 'c-combi-cargo',
          airframeId: 'af-combi',
          serviceMode: 'cargo',
          frequencyPerTurn: 2,
        }),
        makeAssignment({
          assignmentId: 'c-A-freighter',
          airframeId: 'af-freighter',
          serviceMode: 'cargo',
          frequencyPerTurn: 8,
        }),
        makeAssignment({
          assignmentId: 'c-belly',
          airframeId: 'af-pax',
          serviceMode: 'both',
          frequencyPerTurn: 6,
        }),
      ],
    };

    const edges = projectFleetToCargoEdges(fleet, makeWorld());
    expect(edges.map((edge) => edge.id)).toEqual([
      'c-A-freighter',
      'c-belly',
      'c-combi-both',
      'c-combi-cargo',
    ]);

    const freighterEdge = edges[0];
    expect(freighterEdge?.serviceMode).toBe('cargo');
    expect(freighterEdge?.cargoCapacityTons).toBeCloseTo(102 * 8, 10);
    expect(freighterEdge?.flightMinutes).toBe(computeBlockMinutes(jfkLhrKm, B777F.cruiseSpeedKts));
    expect(freighterEdge?.reliability).toBeCloseTo(
      0.65 + 0.34 * 0.92 - 0.1 * (18 / B777F.expectedLifespanTurns),
      10,
    );

    expect(edges[1]?.serviceMode).toBe('both');
    expect(edges[1]?.cargoCapacityTons).toBeCloseTo(
      computeEffectiveCargoTons(A320NEO, 'both', jfkLhrKm) * 6,
      10,
    );
    expect(edges[2]?.cargoCapacityTons).toBeCloseTo(18 * 4, 10);
    expect(edges[3]?.cargoCapacityTons).toBeCloseTo(65 * 2, 10);
  });

  it('skips invalid, duplicate, out-of-range, forbidden, inactive, and overflow assignments', () => {
    const world = makeWorld({
      demandInput: {
        regions: [],
        airports: [JFK, LHR, NRT, CLOSED, { ...JFK, id: '__proto__' }],
        groundBridges: [],
        flightEdges: [],
      },
      aircraftModelsById: {
        ...makeWorld().aircraftModelsById,
        bad_life: { ...B777F, id: 'bad_life', expectedLifespanTurns: Number.NaN },
        bad_speed: { ...B777F, id: 'bad_speed', cruiseSpeedKts: 1e-320 },
      },
    });

    const fleet: FleetState = {
      ...createEmptyFleetState(),
      airframes: [
        makeAirframe({ airframeId: 'af-ok', modelId: B777F.id }),
        makeAirframe({ airframeId: 'af-ok', modelId: B777F.id, status: 'retired' }),
        makeAirframe({ airframeId: 'af-stored', modelId: B777F.id, status: 'stored' }),
        makeAirframe({ airframeId: 'af-pax', modelId: A320NEO.id }),
        makeAirframe({ airframeId: 'af-forbidden-model', modelId: '__proto__' }),
        makeAirframe({
          airframeId: 'af-nan-life',
          modelId: 'bad_life',
          condition: Number.NaN,
          ageTurns: 0,
        }),
        makeAirframe({ airframeId: 'af-bad-speed', modelId: 'bad_speed' }),
        makeAirframe({ airframeId: 'af-high-cond', modelId: B777F.id, condition: 2, ageTurns: 0 }),
      ],
      routeAssignments: [
        makeAssignment({ assignmentId: '   ', airframeId: 'af-ok' }),
        makeAssignment({ assignmentId: '__proto__', airframeId: 'af-ok' }),
        makeAssignment({ assignmentId: 'dup', airframeId: 'af-ok', frequencyPerTurn: 0 }),
        makeAssignment({ assignmentId: 'dup', airframeId: 'af-ok', frequencyPerTurn: 5 }),
        makeAssignment({ assignmentId: 'dup', airframeId: 'af-ok', frequencyPerTurn: 99 }),
        makeAssignment({ assignmentId: 'wrong-owner', airframeId: 'af-ok', airlineId: 'other' }),
        makeAssignment({ assignmentId: 'stored', airframeId: 'af-stored' }),
        makeAssignment({ assignmentId: 'forbidden-model', airframeId: 'af-forbidden-model' }),
        makeAssignment({
          assignmentId: 'same-airport',
          airframeId: 'af-ok',
          originAirportId: 'JFK',
          destinationAirportId: 'JFK',
        }),
        makeAssignment({
          assignmentId: 'closed-airport',
          airframeId: 'af-ok',
          originAirportId: 'OLD',
          destinationAirportId: 'LHR',
        }),
        makeAssignment({
          assignmentId: 'out-of-range',
          airframeId: 'af-ok',
          originAirportId: 'JFK',
          destinationAirportId: 'NRT',
        }),
        makeAssignment({
          assignmentId: 'pax-as-cargo',
          airframeId: 'af-pax',
          serviceMode: 'cargo',
        }),
        makeAssignment({
          assignmentId: 'freighter-as-both',
          airframeId: 'af-ok',
          serviceMode: 'both',
        }),
        makeAssignment({
          assignmentId: 'overflow-cap',
          airframeId: 'af-ok',
          frequencyPerTurn: Number.MAX_VALUE,
        }),
        makeAssignment({ assignmentId: 'overflow-speed', airframeId: 'af-bad-speed' }),
        makeAssignment({ assignmentId: 'nan-life', airframeId: 'af-nan-life' }),
        makeAssignment({ assignmentId: 'high-cond', airframeId: 'af-high-cond' }),
      ],
    };

    const edges = projectFleetToCargoEdges(fleet, world);
    expect(edges.map((edge) => edge.id)).toEqual(['dup', 'high-cond', 'nan-life']);
    expect(edges[0]?.frequencyPerTurn).toBe(5);
    expect(edges[1]?.reliability).toBe(0.99);
    expect(edges[2]?.reliability).toBe(0.5);
  });
});
