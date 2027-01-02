import { describe, expect, it } from 'vitest';
import {
  buildDefaultCabinTemplate,
  calculateCabinLayout,
  createInitialState,
  EMPTY_FLEET_STATE,
  grantStarterAircraft,
  type FleetState,
  type RouteAssignment,
} from '@/engine';
import { resolveDiskWorld } from '@tests/helpers/loadDiskDataset';

const world = resolveDiskWorld();
const initialState = Object.freeze(
  createInitialState(42, {
    fleet: EMPTY_FLEET_STATE,
    cashByAirline: Object.freeze({ [world.playerAirlineId]: 100 }),
  }),
);

function starterModel() {
  const model = world.aircraftModelsById.a320neo;
  if (model === undefined) {
    throw new Error('Expected the shipped A320neo model');
  }
  return model;
}

describe('grantStarterAircraft', () => {
  it('allocates one owned, unbased airframe with a valid default cabin', () => {
    const granted = grantStarterAircraft(initialState, world);
    if (granted === null) {
      throw new Error('Expected the starter aircraft to be granted');
    }

    const model = starterModel();
    const template = buildDefaultCabinTemplate(world.playerAirlineId, model);
    if (template === null) {
      throw new Error('Expected a valid starter cabin template');
    }

    expect(calculateCabinLayout(model, template.sections).ok).toBe(true);
    expect(granted).toEqual({
      ...initialState,
      fleet: {
        ...EMPTY_FLEET_STATE,
        nextAirframeSeq: 2,
        airframes: [
          {
            airframeId: 'af-000001',
            modelId: 'a320neo',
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
      },
    });
    expect(granted.cashByAirline).toBe(initialState.cashByAirline);
    expect(initialState.fleet).toBe(EMPTY_FLEET_STATE);
    expect(grantStarterAircraft(granted, world)).toBeNull();
  });

  it('allows a later grant in an eligible campaign with an exhausted backlog', () => {
    const turn = 28;
    const backlog = { a320neo: { queuedUnits: 0 } };
    const state = {
      ...initialState,
      turn,
      fleet: { ...EMPTY_FLEET_STATE, manufacturerBacklog: backlog },
    };
    const laterWorld = { ...world, playerAirlineId: 'current-player' };
    const granted = grantStarterAircraft(state, laterWorld);

    expect(granted?.turn).toBe(turn);
    expect(granted?.fleet.airframes[0]).toMatchObject({
      ownerId: laterWorld.playerAirlineId,
      orderTurn: turn,
      deliveryTurn: turn,
    });
    expect(granted?.fleet.cabinTemplates[0]?.airlineId).toBe(laterWorld.playerAirlineId);
    expect(granted?.fleet.manufacturerBacklog).toBe(backlog);
  });

  it('rejects nondefault campaigns and worlds', () => {
    const custom = { scenarioId: 'custom' };

    expect(grantStarterAircraft({ ...initialState, ...custom }, world)).toBeNull();
    expect(grantStarterAircraft(initialState, { ...world, ...custom })).toBeNull();
  });

  it('leaves the fleet empty when the model or its cabin layout is unavailable', () => {
    expect(grantStarterAircraft(initialState, { ...world, aircraftModelsById: {} })).toBeNull();
    const modelWithoutCabin = { ...starterModel(), cabinWidthIn: 0 };
    expect(
      grantStarterAircraft(initialState, {
        ...world,
        aircraftModelsById: { a320neo: modelWithoutCabin },
      }),
    ).toBeNull();
  });

  it('rejects existing airframes, templates and assignments independently', () => {
    const granted = grantStarterAircraft(initialState, world);
    if (granted === null) {
      throw new Error('Expected the starter aircraft to be granted');
    }
    const assignment: RouteAssignment = {
      assignmentId: 'rt-000001',
      airframeId: 'af-000001',
      airlineId: world.playerAirlineId,
      originAirportId: 'gru',
      destinationAirportId: 'gig',
      directionMode: 'round_trip',
      status: 'paused',
      serviceMode: 'passenger',
      frequencyPerTurn: 4,
      fares: { economy: 100 },
      cargoRatePerTon: null,
      serviceByCabin: {},
      groundQuality: 1,
    };

    const existingRecords: readonly Partial<FleetState>[] = [
      { airframes: granted.fleet.airframes },
      { cabinTemplates: granted.fleet.cabinTemplates },
      { routeAssignments: [assignment] },
    ];
    for (const records of existingRecords) {
      const state = { ...initialState, fleet: { ...EMPTY_FLEET_STATE, ...records } };
      expect(grantStarterAircraft(state, world)).toBeNull();
    }
  });

  it.each([
    { nextAirframeSeq: 2 },
    { nextRouteSeq: 2 },
    { manufacturerBacklog: { b777f: { queuedUnits: 1 } } },
  ])('rejects an empty fleet with prior activity in %j', (activity) => {
    const state = { ...initialState, fleet: { ...EMPTY_FLEET_STATE, ...activity } };

    expect(grantStarterAircraft(state, world)).toBeNull();
  });
});
