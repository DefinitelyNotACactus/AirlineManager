import { describe, expect, it } from 'vitest';
import {
  computeBlockMinutes,
  computeDistanceKm,
  createInitialState,
  deriveAssignmentRows,
  grantStarterAircraft,
  type AirframeInstance,
  type FleetState,
  type FlightCabinSnapshot,
  type RouteAssignment,
  type RouteAssignmentHistory,
  type RouteFinancialRecord,
} from '@/engine';
import { resolveDiskWorld } from '@tests/helpers/loadDiskDataset';

const world = resolveDiskWorld();
const { playerAirlineId } = world;
const starter = grantStarterAircraft(createInitialState(42), world)?.fleet.airframes[0];
if (starter === undefined) {
  throw new Error('Expected a starter airframe');
}
const airframe: AirframeInstance = { ...starter, homeBaseAirportId: 'GRU' };

function assignment(overrides: Partial<RouteAssignment> = {}): RouteAssignment {
  return {
    assignmentId: 'rt-000001',
    airlineId: playerAirlineId,
    airframeId: airframe.airframeId,
    originAirportId: 'GRU',
    destinationAirportId: 'GIG',
    directionMode: 'round_trip',
    status: 'active',
    serviceMode: 'both',
    frequencyPerTurn: 7,
    fares: { economy: 120 },
    cargoRatePerTon: 250,
    serviceByCabin: {},
    groundQuality: 0.7,
    ...overrides,
  };
}

function fleet(
  routeAssignments: readonly RouteAssignment[],
  airframes: readonly AirframeInstance[] = [airframe],
): FleetState {
  return { ...createInitialState(42).fleet, airframes, routeAssignments };
}

function financials(route: RouteAssignment): RouteFinancialRecord {
  return {
    assignmentId: route.assignmentId,
    airframeId: route.airframeId,
    airlineId: route.airlineId,
    originAirportId: route.originAirportId,
    destinationAirportId: route.destinationAirportId,
    passengersBoarded: 140,
    cargoCarriedTons: 5,
    passengerRevenue: 1000,
    cargoRevenue: 200,
    serviceCost: 60,
    grossContribution: 1140,
  };
}

function cabin(
  flightEdgeId: string,
  seatsOffered: number,
  passengersBoarded: number,
  overrides: Partial<FlightCabinSnapshot> = {},
): FlightCabinSnapshot {
  return {
    flightEdgeId,
    airlineId: playerAirlineId,
    originAirportId: 'GRU',
    destinationAirportId: 'GIG',
    cabin: 'economy',
    seatsOffered,
    passengersBoarded,
    localPassengers: passengersBoarded,
    connectingPassengers: 0,
    roundTripPassengers: 0,
    oneWayPassengers: passengersBoarded,
    passengersBySegment: { budget: passengersBoarded, leisure: 0, business: 0, first: 0 },
    loadFactor: 0,
    revenue: 0,
    spilledDemand: 0,
    ...overrides,
  };
}

function history(
  byRoute: readonly RouteFinancialRecord[],
  flightCabins: readonly FlightCabinSnapshot[] = [],
): RouteAssignmentHistory {
  return { financials: { byRoute }, demandSnapshot: { flightCabins } };
}

describe('deriveAssignmentRows', () => {
  it('keeps player-only parallel and paused assignments with exact weekly frequency and single-leg minutes', () => {
    const active = assignment();
    const paused = assignment({
      assignmentId: 'rt-000002',
      originAirportId: 'GIG',
      destinationAirportId: 'GRU',
      directionMode: 'one_way',
      status: 'paused',
      serviceMode: 'passenger',
      frequencyPerTurn: 5,
    });
    const competitor = assignment({ assignmentId: 'rt-000003', airlineId: 'rival' });
    const model = world.aircraftModelsById[airframe.modelId];
    const gru = world.demandInput.airports.find(({ id }) => id === 'GRU');
    const gig = world.demandInput.airports.find(({ id }) => id === 'GIG');
    if (model === undefined || gru === undefined || gig === undefined) {
      throw new Error('Expected the shipped aircraft and airports');
    }
    const blockMinutes = computeBlockMinutes(computeDistanceKm(gru, gig), model.cruiseSpeedKts);
    const rows = deriveAssignmentRows(fleet([active, competitor, paused]), world);

    expect(rows).toEqual([
      {
        assignment: active,
        origin: { node: gru, metadata: world.airportsMeta.GRU },
        destination: { node: gig, metadata: world.airportsMeta.GIG },
        homeBase: world.airportsMeta.GRU,
        model,
        weeklyFrequency: 1.75,
        blockMinutes,
        hasRequiredRouteData: true,
        lastTurn: null,
      },
      {
        assignment: paused,
        origin: { node: gig, metadata: world.airportsMeta.GIG },
        destination: { node: gru, metadata: world.airportsMeta.GRU },
        homeBase: world.airportsMeta.GRU,
        model,
        weeklyFrequency: 1.25,
        blockMinutes,
        hasRequiredRouteData: true,
        lastTurn: null,
      },
    ]);
    expect(deriveAssignmentRows(fleet([competitor]), world)).toEqual([]);
  });

  it('joins by player and assignment ID, weighting all cabin and direction loads by seats', () => {
    const first = assignment();
    const parallel = assignment({ assignmentId: 'rt-000002', serviceMode: 'passenger' });
    const result = history(
      [
        { ...financials(parallel), passengersBoarded: 0, cargoCarriedTons: 0 },
        financials(first),
        { ...financials(first), airlineId: 'rival', passengersBoarded: 900 },
      ],
      [
        cabin(first.assignmentId, 100, 100),
        cabin(first.assignmentId, 25, 15, { cabin: 'business' }),
        cabin(`${first.assignmentId}:return`, 75, 25, {
          originAirportId: 'GIG',
          destinationAirportId: 'GRU',
          spilledDemand: 0.01,
        }),
        cabin(parallel.assignmentId, 100, 0),
        cabin(`${first.assignmentId}0`, 100, 100),
        cabin(first.assignmentId, 1000, 900, { airlineId: 'rival' }),
      ],
    );
    const rows = deriveAssignmentRows(fleet([first, parallel]), world, result);

    expect(rows[0]?.lastTurn).toEqual({
      passengersBoarded: 140,
      cargoCarriedTons: 5,
      revenue: 1200,
      serviceCost: 60,
      grossContribution: 1140,
      loadFactor: 0.7,
      hasSpill: true,
    });
    expect(rows[1]?.lastTurn).toMatchObject({
      passengersBoarded: 0,
      cargoCarriedTons: null,
      loadFactor: 0,
      hasSpill: false,
    });
  });

  it('uses dashes for missing data, zero seat denominators and passenger metrics on cargo routes', () => {
    const zeroSeats = assignment();
    const cargo = assignment({ assignmentId: 'rt-000002', serviceMode: 'cargo' });
    const cabinOnly = assignment({ assignmentId: 'rt-000003' });
    const rows = deriveAssignmentRows(
      fleet([zeroSeats, cargo, cabinOnly]),
      world,
      history(
        [{ ...financials(zeroSeats), passengersBoarded: 0 }, financials(cargo)],
        [cabin(zeroSeats.assignmentId, 0, 0), cabin(cabinOnly.assignmentId, 25, 10)],
      ),
    );

    expect(rows[0]?.lastTurn).toMatchObject({
      passengersBoarded: 0,
      loadFactor: null,
      hasSpill: false,
    });
    expect(rows[1]?.lastTurn).toMatchObject({
      passengersBoarded: null,
      cargoCarriedTons: 5,
      serviceCost: null,
      loadFactor: null,
      hasSpill: null,
    });
    expect(rows[2]?.lastTurn).toEqual({
      passengersBoarded: null,
      cargoCarriedTons: null,
      revenue: null,
      serviceCost: null,
      grossContribution: null,
      loadFactor: 0.4,
      hasSpill: false,
    });
  });

  it('keeps results after editing and pausing and suppresses every invalidated ID when reused', () => {
    const first = assignment();
    const edited = { ...first, frequencyPerTurn: 5, status: 'paused' } satisfies RouteAssignment;
    const reused = assignment({ assignmentId: 'rt-000002' });
    const reusedOrphan = assignment({ assignmentId: 'rt-000003' });
    const lastTurn = history(
      [financials(first), financials(reused), financials(reusedOrphan)],
      [cabin(first.assignmentId, 200, 140), cabin(reused.assignmentId, 200, 140)],
    );
    const currentFleet = fleet([edited, reused, reusedOrphan]);
    const invalidatedIds = new Set([reused.assignmentId, reusedOrphan.assignmentId]);

    const rows = deriveAssignmentRows(currentFleet, world, lastTurn, invalidatedIds);
    expect(rows[0]).toMatchObject({
      assignment: edited,
      weeklyFrequency: 1.25,
      lastTurn: { loadFactor: 0.7 },
    });
    expect(rows[1]?.lastTurn).toBeNull();
    expect(rows[2]?.lastTurn).toBeNull();
    expect(deriveAssignmentRows(currentFleet, world, lastTurn)[1]?.lastTurn).toMatchObject({
      loadFactor: 0.7,
    });
  });

  it('retains assignments with missing airframes, models, coordinates or display metadata', () => {
    const missingAirframe = assignment({ airframeId: 'unknown' });
    const missingOrigin = assignment({ assignmentId: 'rt-000002', originAirportId: 'unknown' });
    const missingDestination = assignment({
      assignmentId: 'rt-000003',
      destinationAirportId: 'unknown',
    });
    const missingModel = assignment({ assignmentId: 'rt-000004', airframeId: 'af-custom' });
    const noDisplayMetadata = assignment({
      assignmentId: 'rt-000005',
      destinationAirportId: 'BSB',
    });
    const bsb = world.demandInput.airports.find(({ id }) => id === 'BSB');
    const airportsMeta = Object.fromEntries(
      Object.entries(world.airportsMeta).filter(([airportId]) => airportId !== 'BSB'),
    );
    const rows = deriveAssignmentRows(
      fleet(
        [missingAirframe, missingOrigin, missingDestination, missingModel, noDisplayMetadata],
        [
          airframe,
          { ...airframe, airframeId: 'af-custom', modelId: 'constructor', homeBaseAirportId: null },
        ],
      ),
      { ...world, airportsMeta },
    );

    expect(rows).toMatchObject([
      {
        assignment: missingAirframe,
        model: null,
        homeBase: null,
        blockMinutes: null,
        hasRequiredRouteData: false,
      },
      { assignment: missingOrigin, origin: null, blockMinutes: null, hasRequiredRouteData: false },
      {
        assignment: missingDestination,
        destination: null,
        blockMinutes: null,
        hasRequiredRouteData: false,
      },
      {
        assignment: missingModel,
        model: null,
        homeBase: null,
        blockMinutes: null,
        hasRequiredRouteData: false,
      },
      {
        assignment: noDisplayMetadata,
        destination: { node: bsb, metadata: null },
        hasRequiredRouteData: false,
      },
    ]);
    expect(rows[4]?.blockMinutes).toBeGreaterThan(0);
  });
});
