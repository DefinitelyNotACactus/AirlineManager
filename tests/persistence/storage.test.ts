import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  advanceTurn,
  createEmptyFleetState,
  createEmptyWorldDelta,
  createInitialState,
} from '@/engine';
import type { CampaignWorldDelta, FleetState, SimulationState } from '@/engine';
import {
  CURRENT_SCHEMA_VERSION,
  MAX_UINT32,
  SAVE_STORAGE_KEY,
  clearSave,
  deserializeSave,
  loadSave,
  saveGame,
  serializeSave,
} from '@/persistence';
import type { StorageLike } from '@/persistence';

function createMemoryStorage(): StorageLike & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string): string | null {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
  };
}

function makeRichWorldDelta(): CampaignWorldDelta {
  return {
    regions: {
      lon: {
        populationMul: 1.05,
        populationAdd: 1000,
        gdpPerCapitaMul: 1.02,
        gdpPerCapitaAdd: 500,
        tourismAppealMul: 1.1,
        tourismAppealAdd: 0.05,
        businessIndexMul: 0.95,
        businessIndexAdd: -0.02,
      },
    },
    airports: {
      lhr: {
        maxRunwayFt: 13000,
        minConnectionMinutes: 45,
        transferFrictionMinutes: 10,
        activeOverride: true,
      },
    },
    bridges: {
      'lon|lhr': {
        travelMinutes: 30,
        transitCost: 15.5,
        accessType: 'rail',
      },
    },
    affinities: {
      'fra|lon': {
        affinityMultiplierMul: 1.25,
        railCompetitionFactor: 0.4,
        oneWayShareOverride: 0,
      },
    },
    modifiers: [
      {
        id: 'mod-region-mul',
        targetType: 'region',
        targetId: 'lon',
        field: 'population',
        op: 'mul',
        value: 1.2,
        expiresTurn: 5,
      },
      {
        id: 'mod-country-add',
        targetType: 'country',
        targetId: 'GB',
        field: 'tourismAppeal',
        op: 'add',
        value: 0.1,
        expiresTurn: 6,
      },
      {
        id: 'mod-airport-add',
        targetType: 'airport',
        targetId: 'lhr',
        field: 'minConnectionMinutes',
        op: 'add',
        value: 15,
        expiresTurn: 7,
      },
      {
        id: 'mod-bridge-mul',
        targetType: 'bridge',
        targetId: 'lon|lhr',
        field: 'travelMinutes',
        op: 'mul',
        value: 1.1,
        expiresTurn: 8,
      },
      {
        id: 'mod-affinity-mul',
        targetType: 'affinity',
        targetId: 'fra|lon',
        field: 'affinityMultiplier',
        op: 'mul',
        value: 1.5,
        expiresTurn: 9,
      },
    ],
  };
}

function makeRichFleetState(): FleetState {
  return {
    nextAirframeSeq: 5,
    nextRouteSeq: 4,
    airframes: [
      {
        airframeId: 'af-000001',
        modelId: 'a320neo',
        ownerId: 'airline-a',
        ownershipType: 'owned',
        status: 'on_order',
        orderTurn: 2,
        deliveryTurn: 8,
        ageTurns: 0,
        flightHours: 0,
        condition: 1,
        cabinTemplateId: 'tpl-wide',
        homeBaseAirportId: 'lhr',
      },
      {
        airframeId: 'af-000002',
        modelId: 'b787_9',
        ownerId: 'airline-a',
        ownershipType: 'owned',
        status: 'active',
        orderTurn: 0,
        deliveryTurn: 6,
        ageTurns: 24,
        flightHours: 8400.5,
        condition: 0.91,
        cabinTemplateId: 'tpl-wide',
        homeBaseAirportId: 'lhr',
      },
      {
        airframeId: 'af-000003',
        modelId: 'b777f',
        ownerId: 'airline-a',
        ownershipType: 'owned',
        status: 'stored',
        orderTurn: 0,
        deliveryTurn: 4,
        ageTurns: 60,
        flightHours: 22100,
        condition: 0.72,
        cabinTemplateId: null,
        homeBaseAirportId: 'fra',
      },
      {
        airframeId: 'af-000004',
        modelId: 'c919',
        ownerId: 'airline-a',
        ownershipType: 'owned',
        status: 'retired',
        orderTurn: 0,
        deliveryTurn: 0,
        ageTurns: 300,
        flightHours: 65000,
        condition: 0.24,
        cabinTemplateId: null,
        homeBaseAirportId: null,
      },
    ],
    cabinTemplates: [
      {
        templateId: 'tpl-wide',
        airlineId: 'airline-a',
        modelId: 'b787_9',
        name: 'Long-Haul Flagship',
        sections: [
          {
            cabin: 'first',
            lengthShare: 0.12,
            abreastLayout: '1-1-1',
            pitchIn: 78,
            seatType: 'suite',
            amenities: { wifi: true, power: true, ife: true },
          },
          {
            cabin: 'business',
            lengthShare: 0.25,
            abreastLayout: '1-2-1',
            pitchIn: 48,
            seatType: 'lie_flat',
            amenities: { wifi: true, power: true, ife: true },
          },
          {
            cabin: 'premium_economy',
            lengthShare: 0.18,
            abreastLayout: '2-3-2',
            pitchIn: 38,
            seatType: 'recliner',
            amenities: { wifi: true, power: true, ife: false },
          },
          {
            cabin: 'economy',
            lengthShare: 0.45,
            abreastLayout: '3-3-3',
            pitchIn: 31,
            seatType: 'standard',
            amenities: { wifi: false, power: true, ife: true },
          },
        ],
      },
    ],
    manufacturerBacklog: {
      a320neo: { queuedUnits: 12 },
      b787_9: { queuedUnits: 0 },
    },
    routeAssignments: [
      {
        assignmentId: 'rt-pax',
        airframeId: 'af-000002',
        airlineId: 'airline-a',
        originAirportId: 'lhr',
        destinationAirportId: 'jfk',
        directionMode: 'round_trip',
        status: 'active',
        serviceMode: 'passenger',
        frequencyPerTurn: 14,
        fares: { economy: 650, premium_economy: 1200, business: 3400, first: 7200 },
        cargoRatePerTon: null,
        serviceByCabin: {
          economy: {
            light_snack: 'free',
            hot_meal: 'free',
            non_alcoholic_beverages: 'free',
            alcoholic_beverages: 'unavailable',
            headphones: 'free',
            blanket_and_pillow: 'free',
            amenity_kit: 'unavailable',
          },
          first: {
            light_snack: 'free',
            hot_meal: 'free',
            non_alcoholic_beverages: 'free',
            alcoholic_beverages: 'free',
            headphones: 'free',
            blanket_and_pillow: 'free',
            amenity_kit: 'free',
          },
        },
        groundQuality: 0.88,
      },
      {
        assignmentId: 'rt-cargo',
        airframeId: 'af-000003',
        airlineId: 'airline-a',
        originAirportId: 'fra',
        destinationAirportId: 'hkg',
        directionMode: 'one_way',
        status: 'paused',
        serviceMode: 'cargo',
        frequencyPerTurn: 8,
        fares: {},
        cargoRatePerTon: 2400,
        serviceByCabin: {},
        groundQuality: 0.75,
      },
      {
        assignmentId: 'rt-both',
        airframeId: 'af-000002',
        airlineId: 'airline-a',
        originAirportId: 'lhr',
        destinationAirportId: 'sin',
        directionMode: 'round_trip',
        status: 'active',
        serviceMode: 'both',
        frequencyPerTurn: 6,
        fares: { economy: 900, business: 4200 },
        cargoRatePerTon: 1800,
        serviceByCabin: {
          business: {
            light_snack: 'free',
            hot_meal: 'free',
            non_alcoholic_beverages: 'free',
            alcoholic_beverages: 'free',
            headphones: 'free',
            blanket_and_pillow: 'free',
            amenity_kit: 'free',
          },
        },
        groundQuality: 0.92,
      },
    ],
  };
}

describe('serializeSave and deserializeSave', () => {
  it('round-trips valid v2 simulation states including numeric boundaries, world deltas, and rich fleet state', () => {
    const progressed = advanceTurn(advanceTurn(createInitialState(2025)));
    const withWorldDeltaAndFleet = createInitialState(555, {
      datasetVersion: 'world-custom-2027.01',
      scenarioId: 'default',
      worldDelta: makeRichWorldDelta(),
      fleet: makeRichFleetState(),
      cashByAirline: {
        'airline-a': 12_500_000.5,
        'airline-b': -450_000,
        'airline-c': 0,
      },
    });
    const states: SimulationState[] = [
      createInitialState(0),
      progressed,
      withWorldDeltaAndFleet,
      {
        seed: MAX_UINT32,
        rngState: MAX_UINT32,
        turn: Number.MAX_SAFE_INTEGER,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: {},
      },
    ];

    expect(CURRENT_SCHEMA_VERSION).toBe(2);

    for (const state of states) {
      const json = serializeSave(state);
      const parsed: unknown = JSON.parse(json);
      expect(parsed).toEqual({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        state,
      });

      const restored = deserializeSave(json);
      expect(restored).toEqual({
        ok: true,
        state,
      });
    }
  });

  it('rejects v1 JSON saves with a calm message on deserializeSave', () => {
    const v1Json = JSON.stringify({
      schemaVersion: 1,
      state: { seed: 42, rngState: 99, turn: 12 },
    });

    const restored = deserializeSave(v1Json);
    expect(restored).toEqual({
      ok: false,
      message: 'This save file uses an older format that cannot be upgraded.',
    });
  });

  it('rejects corrupt JSON without throwing', () => {
    for (const corrupt of ['', '   ', '{broken', '{"schemaVersion":2']) {
      const result = deserializeSave(corrupt);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message.length).toBeGreaterThan(0);
        expect(result.message).not.toMatch(/SyntaxError|JSON/i);
      }
    }
  });

  it('rejects out-of-range numeric fields and unexpected extra properties', () => {
    const baseState = {
      seed: 0,
      rngState: 0,
      turn: 0,
      datasetVersion: DEFAULT_DATASET_VERSION,
      scenarioId: DEFAULT_SCENARIO_ID,
      worldDelta: createEmptyWorldDelta(),
      fleet: createEmptyFleetState(),
      cashByAirline: {},
    };
    const invalidPayloads = [
      { schemaVersion: 2, state: { ...baseState, turn: -1.5 } },
      { schemaVersion: 2, state: { ...baseState, turn: -1 } },
      { schemaVersion: 2, state: { ...baseState, turn: Number.MAX_SAFE_INTEGER + 2 } },
      { schemaVersion: 2, state: { ...baseState, seed: -1 } },
      { schemaVersion: 2, state: { ...baseState, seed: MAX_UINT32 + 1 } },
      { schemaVersion: 2, state: { ...baseState, rngState: 1.5 } },
      { schemaVersion: 2, state: { ...baseState, rngState: MAX_UINT32 + 1 } },
      { schemaVersion: 2, state: { ...baseState, extra: 1 } },
      { schemaVersion: 2, extra: true, state: baseState },
    ];

    for (const payload of invalidPayloads) {
      const result = deserializeSave(JSON.stringify(payload));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message.length).toBeGreaterThan(0);
        expect(result.message).not.toMatch(/ZodError|invalid_type/i);
      }
    }
  });

  it('rejects missing, non-integer, past, and future schema versions', () => {
    const invalidVersions = [
      { state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: '2', state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: 2.5, state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: 0, state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: -1, state: { seed: 1, rngState: 1, turn: 0 } },
      { schemaVersion: 3, state: { seed: 1, rngState: 1, turn: 0 } },
    ];

    for (const payload of invalidVersions) {
      const result = deserializeSave(JSON.stringify(payload));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('loadSave, saveGame, and clearSave', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns null state when no save exists yet', () => {
    const storage = createMemoryStorage();
    expect(loadSave(storage)).toEqual({ ok: true, state: null });
  });

  it('saves, loads, and clears a valid simulation state', () => {
    const storage = createMemoryStorage();
    const state = advanceTurn(createInitialState(99));

    expect(saveGame(state, storage)).toEqual({ ok: true });
    expect(storage.data.has(SAVE_STORAGE_KEY)).toBe(true);
    expect(loadSave(storage)).toEqual({ ok: true, state });
    expect(clearSave(storage)).toEqual({ ok: true });
    expect(loadSave(storage)).toEqual({ ok: true, state: null });
  });

  it('validates state before writing and does not call setItem on invalid state', () => {
    const setItem = vi.fn();
    const storage: StorageLike = {
      getItem: () => null,
      setItem,
      removeItem: () => undefined,
    };

    const result = saveGame(
      {
        seed: 0,
        rngState: 0,
        turn: -1.5,
        datasetVersion: DEFAULT_DATASET_VERSION,
        scenarioId: DEFAULT_SCENARIO_ID,
        worldDelta: createEmptyWorldDelta(),
        fleet: createEmptyFleetState(),
        cashByAirline: {},
      },
      storage,
    );

    expect(result.ok).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('handles storage quota and runtime errors calmly without throwing', () => {
    const quotaError = new Error('Quota exceeded');
    quotaError.name = 'QuotaExceededError';

    const quotaStorage: StorageLike = {
      getItem: () => {
        throw new Error('SECURITY_DENIED_READ');
      },
      setItem: () => {
        throw quotaError;
      },
      removeItem: () => {
        throw new Error('SECURITY_DENIED_DELETE');
      },
    };

    const loadResult = loadSave(quotaStorage);
    expect(loadResult.ok).toBe(false);
    if (!loadResult.ok) {
      expect(loadResult.message).not.toContain('SECURITY_DENIED_READ');
    }

    const saveResult = saveGame(createInitialState(1), quotaStorage);
    expect(saveResult.ok).toBe(false);
    if (!saveResult.ok) {
      expect(saveResult.message).toContain('full');
      expect(saveResult.message).not.toContain('QuotaExceededError');
    }

    const clearResult = clearSave(quotaStorage);
    expect(clearResult.ok).toBe(false);
    if (!clearResult.ok) {
      expect(clearResult.message).not.toContain('SECURITY_DENIED_DELETE');
    }
  });

  it('handles unavailable browser localStorage safely across loadSave, saveGame, and clearSave', () => {
    vi.stubGlobal('localStorage', undefined);

    expect(loadSave().ok).toBe(false);
    expect(saveGame(createInitialState(1)).ok).toBe(false);
    expect(clearSave().ok).toBe(false);
  });

  it('catches SecurityError thrown when accessing global localStorage getter', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        const err = new Error('Access denied');
        err.name = 'SecurityError';
        throw err;
      },
    });

    try {
      expect(loadSave().ok).toBe(false);
      expect(saveGame(createInitialState(1)).ok).toBe(false);
      expect(clearSave().ok).toBe(false);
    } finally {
      if (originalDescriptor !== undefined) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      } else {
        Reflect.deleteProperty(globalThis, 'localStorage');
      }
    }
  });
});
