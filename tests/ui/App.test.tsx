import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { DataResult, LoadedWorldDataset } from '@/data';
import * as engine from '@/engine';
import {
  createInitialState,
  createRoute,
  EMPTY_WORLD_DELTA,
  grantStarterAircraft,
  projectFleetToFlightEdges,
  rebaseAirframe,
  resolveDemandTurn,
  resolveEffectiveWorld,
  resolveSimulationTurn,
  ROUTE_RETURN_EDGE_SUFFIX,
  type ResolvedWorld,
  type SimulationState,
} from '@/engine';
import { loadSave, SAVE_STORAGE_KEY, serializeSave, type StorageLike } from '@/persistence';
import {
  CAMERA_PRESET_BRAZIL,
  CAMERA_PRESET_GLOBAL,
  INSPECTOR_FOCUS_ZOOM,
  type CameraState,
  type GlobeRenderState,
  type GlobeView,
  type GlobeViewModel,
  type OverlayDescriptor,
  type SelectionEntity,
} from '@/renderer/types';
import { buildGlobeViewModel } from '@/renderer/viewModel';
import { App } from '@/ui/App';
import { getBuildStamp } from '@/ui/buildInfo';
import { formatCargoTons, formatCurrency, formatInteger, formatPercent } from '@/ui/formatters';
import { ServiceStep } from '@/ui/routes/ServiceStep';
import {
  EMPTY_ATTRIBUTIONS_MESSAGE,
  HIDDEN_BY_FILTERS_NOTICE,
  DATASET_VERSION_MISMATCH_MESSAGE,
  NO_SERVICE_IN_CABIN_NOTICE,
  PURE_AIRSIDE_HUB_NOTICE,
  SCENARIO_MISMATCH_MESSAGE,
  TURN_ERROR_MESSAGE,
  WORLD_LOADING_MESSAGE,
} from '@/ui/hudCopy';
import { loadDiskDataset } from '@tests/helpers/loadDiskDataset';

afterEach(cleanup);

const DISK_DATASET = loadDiskDataset();

const TEST_OVERLAYS: readonly OverlayDescriptor[] = [
  { id: 'terrain', label: 'Terrain', order: 0, defaultVisible: true, toggleable: false },
  { id: 'borders', label: 'Borders', order: 1, defaultVisible: true, toggleable: true },
  { id: 'catchments', label: 'Catchments', order: 2, defaultVisible: true, toggleable: true },
  { id: 'odDemand', label: 'OD Demand', order: 3, defaultVisible: false, toggleable: true },
  { id: 'routes', label: 'Routes', order: 4, defaultVisible: true, toggleable: true },
  { id: 'airports', label: 'Airports', order: 5, defaultVisible: true, toggleable: true },
  { id: 'atmosphere', label: 'Atmosphere', order: 6, defaultVisible: true, toggleable: true },
];

interface MockGlobeHarness {
  readonly view: GlobeView;
  readonly setViewModel: ReturnType<typeof vi.fn<(vm: GlobeViewModel) => void>>;
  readonly setRenderState: ReturnType<typeof vi.fn<(state: GlobeRenderState) => void>>;
  readonly focusView: ReturnType<typeof vi.fn<(target: CameraState, instant?: boolean) => void>>;
  readonly dispose: ReturnType<typeof vi.fn<() => void>>;
  emitSelect(entity: SelectionEntity | null): void;
  emitHover(entity: SelectionEntity | null): void;
  emitRenderActivity(active: boolean): void;
  getLastRenderState(): GlobeRenderState | undefined;
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T) => void) | undefined;
  let rejectFn: ((error: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return {
    promise,
    resolve: (value) => {
      resolveFn?.(value);
    },
    reject: (error) => {
      rejectFn?.(error);
    },
  };
}

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

function createResolvedDiskLoader(
  dataset: LoadedWorldDataset = DISK_DATASET,
): () => Promise<DataResult<LoadedWorldDataset>> {
  return () => Promise.resolve({ ok: true, value: dataset });
}

function createMockGlobeHarness(engineKind: 'webgl' | 'canvas2d' = 'webgl'): MockGlobeHarness {
  const selectListeners = new Set<(entity: SelectionEntity | null) => void>();
  const hoverListeners = new Set<(entity: SelectionEntity | null) => void>();
  const activityListeners = new Set<(active: boolean) => void>();
  const statusListeners = new Set<(message: string | null) => void>();
  let lastRenderState: GlobeRenderState | undefined;

  const setViewModel = vi.fn<(vm: GlobeViewModel) => void>();
  const setRenderState = vi.fn<(state: GlobeRenderState) => void>((state) => {
    lastRenderState = state;
  });
  const focusView = vi.fn<(target: CameraState, instant?: boolean) => void>();
  const dispose = vi.fn<() => void>();

  const view: GlobeView = {
    engineKind,
    getOverlays: () => TEST_OVERLAYS,
    setViewModel,
    setRenderState,
    focusView,
    setOverlayVisible: vi.fn(),
    onSelect: (cb) => {
      selectListeners.add(cb);
      return () => {
        selectListeners.delete(cb);
      };
    },
    onHover: (cb) => {
      hoverListeners.add(cb);
      return () => {
        hoverListeners.delete(cb);
      };
    },
    onRenderActivity: (cb) => {
      activityListeners.add(cb);
      return () => {
        activityListeners.delete(cb);
      };
    },
    onStatusMessage: (cb) => {
      statusListeners.add(cb);
      return () => {
        statusListeners.delete(cb);
      };
    },
    dispose,
  };

  return {
    view,
    setViewModel,
    setRenderState,
    focusView,
    dispose,
    emitSelect: (entity) => {
      for (const listener of selectListeners) {
        listener(entity);
      }
    },
    emitHover: (entity) => {
      for (const listener of hoverListeners) {
        listener(entity);
      }
    },
    emitRenderActivity: (active) => {
      for (const listener of activityListeners) {
        listener(active);
      }
    },
    getLastRenderState: () => lastRenderState,
  };
}

function getTurnKpiValues(): (string | null)[] {
  return ['revenue', 'net-income', 'pax', 'cargo'].map(
    (metric) => screen.getByTestId(`kpi-${metric}-value`).textContent,
  );
}

function createRouteCampaign(retiring = false): { state: SimulationState; world: ResolvedWorld } {
  const initial = createInitialState(42, {
    worldDelta: {
      ...EMPTY_WORLD_DELTA,
      modifiers: [
        {
          id: 'extra-connection-time',
          targetType: 'airport',
          targetId: 'GRU',
          expiresTurn: 0,
          field: 'minConnectionMinutes',
          op: 'add',
          value: 20,
        },
      ],
    },
  });
  const world = resolveEffectiveWorld(
    DISK_DATASET.worldSeed,
    DISK_DATASET.scenarioSeed,
    initial.worldDelta,
    initial.turn,
  );
  const started = grantStarterAircraft(initial, world);
  const airframe = started?.fleet.airframes[0];
  const model = world.aircraftModelsById.a320neo;
  if (started === null || airframe === undefined || model === undefined) {
    throw new Error('Expected a starter A320neo for the settlement test.');
  }
  const based = rebaseAirframe(started, world, airframe.airframeId, 'GRU');
  if (!based.ok) {
    throw new Error(based.message);
  }
  const opened = createRoute(based.state, world, {
    airframeId: airframe.airframeId,
    airlineId: world.playerAirlineId,
    originAirportId: 'GRU',
    destinationAirportId: 'GIG',
    directionMode: 'round_trip',
    serviceMode: 'both',
    frequencyPerTurn: 4,
    fares: { economy: 80, premium_economy: 150, business: 250, first: 400 },
    cargoRatePerTon: 500,
  });
  if (!opened.ok) {
    throw new Error(opened.message);
  }
  if (!retiring) {
    return { state: opened.state, world };
  }
  const airframes = opened.state.fleet.airframes.map((frame) => ({
    ...frame,
    ageTurns: model.expectedLifespanTurns - 1,
  }));
  return { state: { ...opened.state, fleet: { ...opened.state.fleet, airframes } }, world };
}

function createConnectedRouteCampaign() {
  const { state, world } = createRouteCampaign();
  const [baseRoute] = state.fleet.routeAssignments;
  if (baseRoute === undefined) {
    throw new Error('Expected a route from the home base.');
  }
  const connected = createRoute(state, world, {
    ...baseRoute,
    originAirportId: 'GIG',
    destinationAirportId: 'BSB',
  });
  if (!connected.ok) {
    throw new Error(connected.message);
  }
  return { state: connected.state, world, baseRoute, connectedRoute: connected.route };
}

function openRouteTable(): HTMLElement {
  fireEvent.click(screen.getByTestId('dock-routes'));
  fireEvent.click(screen.getByRole('button', { name: 'View Routes' }));
  return screen.getByRole('dialog', { name: 'View Routes' });
}

async function renderCampaign(
  storage: StorageLike,
  dataset: LoadedWorldDataset = DISK_DATASET,
  turnResolver?: typeof resolveSimulationTurn,
  { view } = createMockGlobeHarness(),
) {
  const rendered = render(() => (
    <App
      loadDataset={createResolvedDiskLoader(dataset)}
      storage={storage}
      turnResolver={turnResolver}
      loadWebGLGlobe={() =>
        Promise.resolve({
          mountWebGLGlobe: () => ({ ok: true, view, onContextLost: () => () => undefined }),
        })
      }
    />
  ));
  await screen.findByTestId('btn-next-turn');
  return rendered;
}

describe('App starter aircraft', () => {
  it('persists exactly one starter at turn zero across reload', async () => {
    const storage = createMemoryStorage();
    const writeSave = vi.spyOn(storage, 'setItem');
    const { unmount } = await renderCampaign(storage);

    const saved = loadSave(storage);
    expect(saved).toMatchObject({
      ok: true,
      state: {
        turn: 0,
        fleet: {
          airframes: [
            {
              airframeId: 'af-000001',
              modelId: 'a320neo',
              ownerId: DISK_DATASET.scenarioSeed.playerAirlineId,
              homeBaseAirportId: null,
            },
          ],
          nextAirframeSeq: 2,
          routeAssignments: [],
        },
      },
    });
    expect(writeSave).toHaveBeenCalledTimes(1);
    unmount();

    await renderCampaign(storage);

    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Dec 2026');
    expect(loadSave(storage)).toEqual(saved);
    expect(writeSave).toHaveBeenCalledTimes(1);
  });

  it('preserves a saved empty default fleet even at turn zero', async () => {
    const state = createInitialState(42);
    const rawSave = serializeSave(state);
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, rawSave);
    const writeSave = vi.spyOn(storage, 'setItem');

    await renderCampaign(storage);

    expect(writeSave).not.toHaveBeenCalled();
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(rawSave);

    fireEvent.click(screen.getByTestId('btn-next-turn'));

    expect(loadSave(storage)).toMatchObject({ ok: true, state: { turn: 1, fleet: state.fleet } });
  });

  it('loads an older dataset save at its original turn without granting a starter', async () => {
    const state = {
      ...createInitialState(42, { datasetVersion: 'world-prototype-2026.12.1' }),
      turn: 7,
    };
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, serializeSave(state));
    const writeSave = vi.spyOn(storage, 'setItem');

    await renderCampaign(storage);

    expect(screen.getByTestId('status-banner').textContent).toContain(
      DATASET_VERSION_MISMATCH_MESSAGE,
    );
    expect(writeSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('btn-next-turn'));
    expect(loadSave(storage)).toMatchObject({ ok: true, state: { turn: 8, fleet: state.fleet } });
  });

  it.each([
    {
      label: 'a different scenario',
      rawSave: serializeSave(createInitialState(42, { scenarioId: 'other-scenario' })),
      notice: SCENARIO_MISMATCH_MESSAGE,
    },
    { label: 'a corrupt save', rawSave: '{invalid', notice: 'This save file could not be read.' },
  ])('starts a fresh session while preserving storage with $label', async ({ rawSave, notice }) => {
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, rawSave);
    const writeSave = vi.spyOn(storage, 'setItem');

    await renderCampaign(storage);

    expect(screen.getByTestId('status-banner').textContent).toContain(notice);
    expect(writeSave).not.toHaveBeenCalled();
    expect(storage.getItem(SAVE_STORAGE_KEY)).toBe(rawSave);

    fireEvent.click(screen.getByTestId('btn-next-turn'));

    expect(loadSave(storage)).toMatchObject({
      ok: true,
      state: { turn: 1, fleet: { airframes: [{ modelId: 'a320neo' }] } },
    });
    expect(screen.getByTestId('status-banner').textContent).toContain(notice);
  });

  it('keeps the starter in the session and shows a warning if its initial save fails', async () => {
    const storage = createMemoryStorage();
    vi.spyOn(storage, 'setItem').mockImplementationOnce(() => {
      throw new Error('Storage write failed');
    });

    await renderCampaign(storage);

    expect(screen.getByTestId('status-banner').textContent).toContain('Unable to save your game');
    expect(loadSave(storage)).toEqual({ ok: true, state: null });

    fireEvent.click(screen.getByTestId('btn-next-turn'));

    expect(loadSave(storage)).toMatchObject({
      ok: true,
      state: { turn: 1, fleet: { airframes: [{ modelId: 'a320neo' }] } },
    });
    expect(screen.queryByTestId('status-banner')).toBeNull();
  });

  it('keeps the new fleet empty if the starter model is missing', async () => {
    const storage = createMemoryStorage();
    const dataset: LoadedWorldDataset = {
      ...DISK_DATASET,
      worldSeed: { ...DISK_DATASET.worldSeed, aircraftModels: [] },
    };

    await renderCampaign(storage, dataset);

    expect(loadSave(storage)).toEqual({ ok: true, state: null });

    fireEvent.click(screen.getByTestId('btn-next-turn'));

    expect(loadSave(storage)).toMatchObject({
      ok: true,
      state: { turn: 1, fleet: { airframes: [], nextAirframeSeq: 1 } },
    });
  });

  it.each([0, 6])(
    'keeps the explicit starter grant after closing creation at turn %i',
    async (turn) => {
      const state = { ...createInitialState(42), turn };
      const storage = createMemoryStorage();
      storage.setItem(SAVE_STORAGE_KEY, serializeSave(state));
      const writeSave = vi.spyOn(storage, 'setItem');

      await renderCampaign(storage);
      fireEvent.click(screen.getByTestId('dock-routes'));
      fireEvent.click(screen.getByRole('button', { name: 'Create New Route' }));
      const creator = within(screen.getByRole('dialog', { name: 'Create New Route' }));
      fireEvent.click(creator.getByRole('button', { name: 'Continue to Aircraft' }));

      fireEvent.click(creator.getByRole('button', { name: 'Add Starter Aircraft' }));
      fireEvent.click(creator.getByRole('button', { name: 'Close' }));

      expect(loadSave(storage)).toMatchObject({
        ok: true,
        state: {
          turn,
          fleet: {
            airframes: [{ airframeId: 'af-000001', modelId: 'a320neo', homeBaseAirportId: null }],
            nextAirframeSeq: 2,
          },
        },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Create New Route' }));
      const reopenedCreator = within(screen.getByRole('dialog', { name: 'Create New Route' }));
      fireEvent.click(reopenedCreator.getByRole('button', { name: 'Continue to Aircraft' }));
      expect(reopenedCreator.queryByRole('button', { name: 'Add Starter Aircraft' })).toBeNull();
      expect(writeSave).toHaveBeenCalledTimes(1);
    },
  );

  it('stages an unbased aircraft home base without saving it before route creation', async () => {
    const storage = createMemoryStorage();
    await renderCampaign(storage);
    fireEvent.click(screen.getByTestId('dock-routes'));
    fireEvent.click(screen.getByRole('button', { name: 'Create New Route' }));
    const creator = within(screen.getByRole('dialog', { name: 'Create New Route' }));
    fireEvent.click(creator.getByRole('button', { name: 'Continue to Aircraft' }));
    fireEvent.click(creator.getByRole('button', { name: 'Back to Airports' }));
    expect(
      creator
        .getByRole('combobox', { name: 'Origin' })
        .querySelector('option:checked')
        ?.getAttribute('value'),
    ).toBe('GRU');
    expect(
      creator
        .getByRole('combobox', { name: 'Destination' })
        .querySelector('option:checked')
        ?.getAttribute('value'),
    ).toBe('GIG');
    fireEvent.click(creator.getByRole('button', { name: 'Continue to Aircraft' }));
    fireEvent.click(creator.getByRole('button', { name: 'Assign Home Base at GRU' }));
    fireEvent.click(creator.getByRole('button', { name: 'Close' }));

    expect(loadSave(storage)).toMatchObject({
      ok: true,
      state: { fleet: { airframes: [{ homeBaseAirportId: null }], routeAssignments: [] } },
    });
  });

  it('lists only active, owned aircraft with time left and explains rejected choices', async () => {
    const { state } = createRouteCampaign();
    const [airframe] = state.fleet.airframes;
    if (airframe === undefined) throw new Error('Expected an aircraft for the selection test.');
    const storage = createMemoryStorage();
    storage.setItem(
      SAVE_STORAGE_KEY,
      serializeSave({
        ...state,
        fleet: {
          ...state.fleet,
          airframes: [
            airframe,
            { ...airframe, airframeId: 'af-000002', ownerId: 'another-airline' },
            { ...airframe, airframeId: 'af-000003', status: 'retired' },
            { ...airframe, airframeId: 'af-000004' },
          ],
          nextAirframeSeq: 5,
          routeAssignments: state.fleet.routeAssignments.map((route) => ({
            ...route,
            frequencyPerTurn: 500,
          })),
        },
      }),
    );
    await renderCampaign(storage, {
      ...DISK_DATASET,
      worldSeed: {
        ...DISK_DATASET.worldSeed,
        airports: DISK_DATASET.worldSeed.airports.map((airport) =>
          airport.id === 'GIG' ? { ...airport, maxRunwayFt: null } : airport,
        ),
      },
    });

    fireEvent.click(screen.getByTestId('dock-routes'));
    fireEvent.click(screen.getByRole('button', { name: 'Create New Route' }));
    const creator = within(screen.getByRole('dialog', { name: 'Create New Route' }));
    fireEvent.click(creator.getByRole('button', { name: 'Continue to Aircraft' }));

    expect(creator.getByRole('heading', { level: 4 }).textContent).toContain('af-000004');
    expect(creator.getByRole('button', { name: 'Select Aircraft' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(creator.getByText(/runway/i).textContent).toContain('GIG');
    expect(creator.queryByRole('button', { name: 'Add Starter Aircraft' })).toBeNull();
  });

  it.each([1, 2])(
    'requires distinct endpoints with only %i active airports and no GRU',
    async (count) => {
      const alternative = DISK_DATASET.worldSeed.airports.find(
        (airport) => airport.id > 'GIG' && airport.id !== 'GRU',
      );
      if (alternative === undefined) throw new Error('Expected an airport sorted after GIG.');
      await renderCampaign(createMemoryStorage(), {
        ...DISK_DATASET,
        worldSeed: {
          ...DISK_DATASET.worldSeed,
          airports: DISK_DATASET.worldSeed.airports.map((airport) => ({
            ...airport,
            active: airport.id === 'GIG' || (count === 2 && airport.id === alternative.id),
          })),
        },
      });

      fireEvent.click(screen.getByTestId('dock-routes'));
      fireEvent.click(screen.getByRole('button', { name: 'Create New Route' }));
      const creator = within(screen.getByRole('dialog', { name: 'Create New Route' }));
      const next = creator.getByRole('button', { name: 'Continue to Aircraft' });
      if (count === 1) {
        expect(next.hasAttribute('disabled')).toBe(true);
      } else {
        const selectedAirport = (label: string) =>
          within(creator.getByRole('combobox', { name: label }))
            .getByRole('option', { selected: true })
            .getAttribute('value');
        expect(selectedAirport('Origin')).not.toBe(selectedAirport('Destination'));
        expect(next.hasAttribute('disabled')).toBe(false);
      }
    },
  );
});

describe('route service setup', () => {
  it('commits a staged base and route once, keeps rejected drafts for retry, then shows the route summary', async () => {
    const storage = createMemoryStorage();
    await renderCampaign(storage);
    const writeSave = vi.spyOn(storage, 'setItem');
    fireEvent.click(screen.getByTestId('dock-routes'));
    fireEvent.click(screen.getByRole('button', { name: 'Create New Route' }));
    const dialogElement = screen.getByRole('dialog', { name: 'Create New Route' });
    const dialog = within(dialogElement);
    fireEvent.click(dialog.getByRole('button', { name: 'Continue to Aircraft' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Assign Home Base at GRU' }));
    const service = within(dialog.getByTestId('route-service-step'));
    for (const fare of service.getAllByRole('spinbutton', { name: /fare/i })) {
      fireEvent.input(fare, { target: { value: '250' } });
    }
    fireEvent.input(service.getByRole('spinbutton', { name: 'Cargo rate per ton' }), {
      target: { value: '500' },
    });

    const create = vi.spyOn(engine, 'createRoute').mockImplementationOnce(() => ({
      ok: false,
      message: 'Choose another route.',
    }));
    onTestFinished(() => {
      create.mockRestore();
    });
    const confirm = service.getByRole('button', { name: 'Confirm & Open Route' });
    confirm.focus();
    fireEvent.click(confirm);

    expect(dialog.getByTestId('route-service-step')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Choose another route.');
    expect(loadSave(storage)).toMatchObject({
      ok: true,
      state: { fleet: { routeAssignments: [], airframes: [{ homeBaseAirportId: null }] } },
    });
    expect(writeSave).not.toHaveBeenCalled();

    expect(document.activeElement).toBe(confirm);
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(create).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('dialog', { name: 'Create New Route' })).toBe(dialogElement);
    expect(dialog.getByTestId('route-open-summary').textContent).toContain('GRU');
    expect(dialog.getByTestId('route-open-summary').textContent).toContain('GIG');
    expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Done' }));
    expect(dialogElement.contains(document.activeElement)).toBe(true);
    expect(loadSave(storage)).toMatchObject({
      ok: true,
      state: {
        fleet: {
          routeAssignments: [{ assignmentId: 'rt-000001', frequencyPerTurn: 4 }],
          airframes: [{ homeBaseAirportId: 'GRU' }],
        },
      },
    });
    expect(writeSave).toHaveBeenCalledTimes(1);
  });

  it('keeps a created route in session and shows an unsaved warning when persistence fails', async () => {
    const storage = createMemoryStorage();
    await renderCampaign(storage);
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    fireEvent.click(screen.getByTestId('dock-routes'));
    fireEvent.click(screen.getByRole('button', { name: 'Create New Route' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Create New Route' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Continue to Aircraft' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Assign Home Base at GRU' }));
    const service = within(dialog.getByTestId('route-service-step'));
    for (const fare of service.getAllByRole('spinbutton', { name: /fare/i })) {
      fireEvent.input(fare, { target: { value: '250' } });
    }
    fireEvent.input(service.getByRole('spinbutton', { name: 'Cargo rate per ton' }), {
      target: { value: '500' },
    });
    fireEvent.click(service.getByRole('button', { name: 'Confirm & Open Route' }));

    expect(dialog.getByTestId('route-open-summary')).toBeTruthy();
    expect(dialog.getByRole('status').textContent).toContain('Unable to save your game right now.');
    fireEvent.click(dialog.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('dock-routes'));
    fireEvent.click(screen.getByTestId('dock-routes'));
    fireEvent.click(screen.getByRole('button', { name: 'View Routes' }));
    expect(document.querySelector('[data-assignment-id="rt-000001"]')).toBeTruthy();
  });

  it('validates weekly bounds, offers seven cabin services, refreshes estimates, and retains drafts on back', async () => {
    await renderCampaign(createMemoryStorage());
    fireEvent.click(screen.getByTestId('dock-routes'));
    fireEvent.click(screen.getByRole('button', { name: 'Create New Route' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Create New Route' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Continue to Aircraft' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Assign Home Base at GRU' }));

    const service = within(dialog.getByTestId('route-service-step'));
    const frequency = service.getByRole('spinbutton', { name: 'Weekly rotations' });
    const maximum = Number(frequency.getAttribute('max'));
    const confirm = service.getByRole('button', { name: 'Confirm & Open Route' });
    expect(maximum).toBeGreaterThan(0);

    const cabinFare = service.getByRole('spinbutton', { name: /fare/i });
    const cargoRate = service.getByRole('spinbutton', { name: 'Cargo rate per ton' });
    fireEvent.input(cabinFare, { target: { value: '250' } });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.input(cargoRate, { target: { value: '500' } });
    expect(confirm.hasAttribute('disabled')).toBe(false);

    for (const invalidFrequency of ['0', '1.5', String(maximum + 1)]) {
      fireEvent.input(frequency, { target: { value: invalidFrequency } });
      expect(confirm.hasAttribute('disabled')).toBe(true);
      expect(service.queryByRole('region', { name: 'Per-turn estimate' })).toBeNull();
    }
    fireEvent.input(frequency, { target: { value: String(maximum) } });
    expect(confirm.hasAttribute('disabled')).toBe(false);
    fireEvent.input(frequency, { target: { value: '1' } });

    const estimate = within(service.getByRole('region', { name: 'Per-turn estimate' }));
    const initialRevenue = estimate.getByText(/^Revenue:/).textContent;
    fireEvent.input(cabinFare, { target: { value: '500' } });
    expect(estimate.getByText(/^Revenue:/).textContent).not.toBe(initialRevenue);
    const serviceChoices = service.getAllByRole('combobox');
    expect(serviceChoices).toHaveLength(7);
    for (const choice of serviceChoices) {
      const options = within(choice);
      expect(options.getByRole('option', { selected: true }).textContent).toBe('Unavailable');
      expect(options.getByRole('option', { name: 'Free' })).toBeTruthy();
    }
    const firstService = serviceChoices[0];
    if (firstService === undefined) throw new Error('Expected cabin service choices.');
    fireEvent.change(firstService, { target: { value: 'free' } });
    expect(firstService.querySelector('option:checked')?.getAttribute('value')).toBe('free');

    fireEvent.click(service.getByRole('button', { name: 'Back to Aircraft' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Assign Home Base at GRU' }));
    const retained = within(dialog.getByTestId('route-service-step'));
    expect(
      retained.getByRole('button', { name: 'Confirm & Open Route' }).hasAttribute('disabled'),
    ).toBe(false);
    expect(
      retained.getAllByRole('combobox')[0]?.querySelector('option:checked')?.getAttribute('value'),
    ).toBe('free');
  });

  it('disables the default new-route frequency when the aircraft has less than one rotation available', () => {
    const { state, world } = createRouteCampaign();
    const [route] = state.fleet.routeAssignments;
    if (route === undefined) throw new Error('Expected a route to fill the aircraft schedule.');
    const maximum = engine.computeMaxWeeklyRouteFrequency(
      state.fleet,
      route.airframeId,
      route.originAirportId,
      route.destinationAirportId,
      route.directionMode,
      world,
      route.assignmentId,
    );
    const fullSchedule: SimulationState = {
      ...state,
      fleet: {
        ...state.fleet,
        routeAssignments: [{ ...route, frequencyPerTurn: maximum * 4 }],
      },
    };
    const preview = resolveDemandTurn(world.demandInput);
    if (!preview.ok) throw new Error('Expected preview demand for route planning.');

    render(() => (
      <ServiceStep
        state={fullSchedule}
        world={world}
        snapshot={preview.snapshot}
        airframeId={route.airframeId}
        originAirportId={route.originAirportId}
        destinationAirportId={route.destinationAirportId}
        draft={{
          weeklyFrequency: '1',
          fares: { economy: '90' },
          cargoRatePerTon: '500',
          serviceByCabin: {},
        }}
        onDraftChange={vi.fn()}
        onBack={vi.fn()}
        onConfirm={vi.fn()}
      />
    ));
    expect(screen.getByRole('spinbutton', { name: 'Weekly rotations' }).getAttribute('max')).toBe(
      '0',
    );
    expect(
      screen.getByRole('button', { name: 'Confirm & Open Route' }).hasAttribute('disabled'),
    ).toBe(true);
    expect(screen.queryByRole('region', { name: 'Per-turn estimate' })).toBeNull();
  });

  it.each(['combi', 'freighter'] as const)(
    'configures %s cargo service and refreshes its estimate as the rate changes',
    async (role) => {
      const { state } = createRouteCampaign();
      const [airframe] = state.fleet.airframes;
      if (airframe === undefined) throw new Error('Expected an aircraft for service setup.');
      const storage = createMemoryStorage();
      storage.setItem(
        SAVE_STORAGE_KEY,
        serializeSave({
          ...state,
          fleet: {
            ...state.fleet,
            airframes: [
              {
                ...airframe,
                cabinTemplateId: role === 'freighter' ? null : airframe.cabinTemplateId,
              },
            ],
            routeAssignments: [],
          },
        }),
      );
      await renderCampaign(storage, {
        ...DISK_DATASET,
        worldSeed: {
          ...DISK_DATASET.worldSeed,
          aircraftModels: DISK_DATASET.worldSeed.aircraftModels.map((model) =>
            model.id === airframe.modelId ? { ...model, role } : model,
          ),
        },
      });

      fireEvent.click(screen.getByTestId('dock-routes'));
      fireEvent.click(screen.getByRole('button', { name: 'Create New Route' }));
      const dialog = within(screen.getByRole('dialog', { name: 'Create New Route' }));
      fireEvent.click(dialog.getByRole('button', { name: 'Continue to Aircraft' }));
      fireEvent.click(dialog.getByRole('button', { name: 'Select Aircraft' }));

      const service = within(dialog.getByTestId('route-service-step'));
      const rate = service.getByRole('spinbutton', { name: 'Cargo rate per ton' });
      const confirm = service.getByRole('button', { name: 'Confirm & Open Route' });
      const fare = service.queryByRole('spinbutton', { name: /fare/i });
      expect(rate).toHaveProperty('value', '');
      expect(confirm.hasAttribute('disabled')).toBe(true);
      if (role === 'combi') {
        if (fare === null) throw new Error('Expected a combi passenger fare.');
        expect(service.getAllByRole('combobox')).toHaveLength(7);
        fireEvent.input(fare, { target: { value: '250' } });
      } else {
        expect(fare).toBeNull();
        expect(service.queryByRole('combobox')).toBeNull();
      }
      fireEvent.input(rate, { target: { value: '9007199254740992' } });
      expect(confirm.hasAttribute('disabled')).toBe(true);
      expect(service.queryByRole('region', { name: 'Per-turn estimate' })).toBeNull();
      fireEvent.input(rate, { target: { value: '500' } });
      expect(confirm.hasAttribute('disabled')).toBe(false);

      const estimate = within(service.getByRole('region', { name: 'Per-turn estimate' }));
      expect(estimate.queryByText(/^Passengers:/) !== null).toBe(role === 'combi');
      expect(estimate.queryByText(/^Load:/) !== null).toBe(role === 'combi');
      expect(estimate.getByText(/^Cargo tons:/)).toBeTruthy();
      const originalRevenue = estimate.getByText(/^Revenue:/).textContent;
      fireEvent.input(rate, { target: { value: '1000' } });
      expect(estimate.getByText(/^Revenue:/).textContent).not.toBe(originalRevenue);
    },
  );

  it.each([false, true])(
    'resets service inputs only for an upstream change (%s)',
    async (change) => {
      const { state } = createRouteCampaign();
      const [airframe] = state.fleet.airframes;
      if (airframe === undefined) throw new Error('Expected an aircraft for service setup.');
      const storage = createMemoryStorage();
      storage.setItem(
        SAVE_STORAGE_KEY,
        serializeSave({
          ...state,
          fleet: {
            ...state.fleet,
            airframes: [airframe, { ...airframe, airframeId: 'af-000002' }],
            nextAirframeSeq: 3,
          },
        }),
      );
      await renderCampaign(storage);
      fireEvent.click(screen.getByTestId('dock-routes'));
      fireEvent.click(screen.getByRole('button', { name: 'Create New Route' }));
      const dialog = within(screen.getByRole('dialog', { name: 'Create New Route' }));
      fireEvent.click(dialog.getByRole('button', { name: 'Continue to Aircraft' }));
      const chooseAircraft = (alternate: boolean) => {
        const choices = dialog.getAllByRole('button', { name: 'Select Aircraft' });
        const choice = choices[alternate ? 1 : 0];
        if (choice === undefined) throw new Error('Expected two aircraft for service setup.');
        fireEvent.click(choice);
      };
      chooseAircraft(false);
      fireEvent.input(dialog.getByRole('spinbutton', { name: /fare/i }), {
        target: { value: '250' },
      });
      fireEvent.click(dialog.getByRole('button', { name: 'Back to Aircraft' }));
      if (!change) {
        fireEvent.click(dialog.getByRole('button', { name: 'Back to Airports' }));
        fireEvent.click(dialog.getByRole('button', { name: 'Continue to Aircraft' }));
      }
      chooseAircraft(change);
      const fare = dialog.getByRole('spinbutton', { name: /fare/i });
      expect(fare).toHaveProperty('value', change ? '' : '250');
    },
  );
});

describe('App Globe HUD', () => {
  it('renders compact loading shell with AirlineManager h1 and exclusive build-stamp footer before dataset resolves', async () => {
    const deferred = createDeferred<DataResult<LoadedWorldDataset>>();
    const harness = createMockGlobeHarness('webgl');

    render(() => (
      <App
        loadDataset={() => deferred.promise}
        storage={createMemoryStorage()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: harness.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('AirlineManager');
    expect(screen.getByTestId('world-loading').getAttribute('role')).toBe('status');
    expect(screen.getByTestId('world-loading').textContent).toBe(WORLD_LOADING_MESSAGE);
    expect(screen.queryByTestId('btn-next-turn')).toBeNull();
    expect(screen.queryByTestId('kpi-revenue')).toBeNull();

    const footer = screen.getByRole('contentinfo');
    expect(footer.textContent.trim()).toBe(getBuildStamp());
    expect(footer.querySelectorAll('button')).toHaveLength(0);
    expect(footer.querySelectorAll('a')).toHaveLength(0);

    deferred.resolve({ ok: true, value: DISK_DATASET });

    await waitFor(() => {
      expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Dec 2026');
    });
    expect(screen.queryByTestId('world-loading')).toBeNull();
  });

  it('renders the HUD with current cash and unavailable results before settlement', async () => {
    const harness = createMockGlobeHarness('webgl');
    render(() => (
      <App
        loadDataset={createResolvedDiskLoader()}
        storage={createMemoryStorage()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: harness.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('AirlineManager');
    expect(within(screen.getByRole('banner')).getByText('Meridian Air')).toBeTruthy();

    const footer = screen.getByRole('contentinfo');
    expect(footer.textContent.trim()).toBe(getBuildStamp());
    expect(footer.textContent.trim()).toMatch(/^Build v\d+\.\d+\.\d+ · ([0-9a-f]{7}|dev)$/);
    expect(footer.querySelectorAll('button')).toHaveLength(0);
    expect(footer.querySelectorAll('a')).toHaveLength(0);

    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Dec 2026');
    expect(screen.getByTestId('kpi-cash-value').textContent).toBe('$0');
    expect(getTurnKpiValues()).toEqual(['—', '—', '—', '—']);

    const header = within(screen.getByRole('banner'));
    for (const label of ['Passenger Revenue', 'Net Income', 'Boardings', 'Cargo']) {
      expect(header.getByText(`${label} (Last Turn)`)).toBeTruthy();
    }
    expect(header.queryByText('Preview')).toBeNull();
    expect(header.queryByText('Debt')).toBeNull();

    expect(harness.setViewModel).toHaveBeenCalled();
    expect(harness.setViewModel.mock.calls.at(-1)?.[0].turnNumber).toBe(0);

    expect(screen.getByTestId('render-state').textContent).toBe('Idle · 0 fps');
    expect(screen.getByTestId('render-state').getAttribute('data-render-state')).toBe('idle');

    harness.emitRenderActivity(true);
    expect(screen.getByTestId('render-state').textContent).toBe('Active');
    expect(screen.getByTestId('render-state').getAttribute('data-render-state')).toBe('active');
  });

  it('shows zero results after settling a turn with an empty fleet', async () => {
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, serializeSave(createInitialState(42)));
    await renderCampaign(storage);

    fireEvent.click(screen.getByTestId('btn-next-turn'));

    expect(screen.getByTestId('kpi-cash-value').textContent).toBe('$0');
    expect(getTurnKpiValues()).toEqual(['$0', '$0', '0', '0 t']);
  });

  it('shows player-only settled results and keeps cash but clears results on reload', async () => {
    const playerId = DISK_DATASET.scenarioSeed.playerAirlineId;
    const rivalId = 'andesjet';
    const initial = createInitialState(42, {
      cashByAirline: { [playerId]: 2_000_000, [rivalId]: 5_000_000 },
    });
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, serializeSave(initial));
    const writeSave = vi.spyOn(storage, 'setItem');
    const turnResolver = vi.fn<typeof resolveSimulationTurn>((state, world) => {
      const settled = resolveSimulationTurn(state, world);
      if (!settled.ok) {
        return settled;
      }
      const playerSummary = {
        airlineId: playerId,
        passengerRevenue: 2_000,
        cargoRevenue: 2_000,
        fuelCost: 304_000,
        maintenanceCost: 0,
        operatingCost: 304_000,
        serviceCost: 0,
        netIncome: -300_000,
      };
      const playerRoute = {
        assignmentId: 'ra-000001',
        airframeId: 'af-000001',
        airlineId: playerId,
        originAirportId: 'GRU',
        destinationAirportId: 'GIG',
        passengersBoarded: 42,
        cargoCarriedTons: 3,
        passengerRevenue: 1_200,
        cargoRevenue: 750,
        serviceCost: 0,
        grossContribution: 1_950,
      };
      return {
        ...settled,
        state: { ...settled.state, cashByAirline: { [playerId]: 1_700_000, [rivalId]: 5_900_000 } },
        financials: {
          byRoute: [
            {
              ...playerRoute,
              assignmentId: 'ra-000003',
              airlineId: rivalId,
              passengersBoarded: 300,
              cargoCarriedTons: 20,
              passengerRevenue: 900_000,
              cargoRevenue: 0,
              grossContribution: 900_000,
            },
            playerRoute,
            {
              ...playerRoute,
              assignmentId: 'ra-000002',
              passengersBoarded: 65,
              cargoCarriedTons: 5,
              passengerRevenue: 800,
              cargoRevenue: 1_250,
              grossContribution: 2_050,
            },
          ],
          byAirline: [
            {
              ...playerSummary,
              airlineId: rivalId,
              passengerRevenue: 900_000,
              cargoRevenue: 0,
              fuelCost: 0,
              operatingCost: 0,
              netIncome: 900_000,
            },
            playerSummary,
          ],
          totalPassengerRevenue: 902_000,
          totalCargoRevenue: 2_000,
          totalOperatingCost: 304_000,
          totalServiceCost: 0,
          totalNetIncome: 600_000,
        },
      };
    });
    const { unmount } = await renderCampaign(storage, DISK_DATASET, turnResolver);

    expect(screen.getByTestId('kpi-cash-value').textContent).toBe('$2.0M');
    expect(getTurnKpiValues()).toEqual(['—', '—', '—', '—']);
    expect(turnResolver).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('btn-next-turn'));

    expect(screen.getByTestId('kpi-cash-value').textContent).toBe('$1.7M');
    expect(getTurnKpiValues()).toEqual(['$2,000', '-$300,000', '107', '8 t']);
    expect(writeSave).toHaveBeenCalledTimes(1);
    unmount();

    await renderCampaign(storage, DISK_DATASET, turnResolver);

    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Jan 2027');
    expect(screen.getByTestId('kpi-cash-value').textContent).toBe('$1.7M');
    expect(getTurnKpiValues()).toEqual(['—', '—', '—', '—']);
    expect(turnResolver).toHaveBeenCalledTimes(1);
    expect(writeSave).toHaveBeenCalledTimes(1);
  });

  it('settles the current world and keeps pre-turn flight edges when the operating aircraft retires', async () => {
    const { state, world } = createRouteCampaign(true);
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, serializeSave(state));
    const writeSave = vi.spyOn(storage, 'setItem');
    const demandResolver = vi.fn(resolveDemandTurn);
    const turnResolver = vi
      .fn(resolveSimulationTurn)
      .mockImplementationOnce(resolveSimulationTurn)
      .mockReturnValueOnce({ ok: false, message: 'Synthetic settlement rejection' });
    const harness = createMockGlobeHarness('webgl');
    render(() => (
      <App
        loadDataset={createResolvedDiskLoader()}
        storage={storage}
        demandResolver={demandResolver}
        turnResolver={turnResolver}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: harness.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });
    expect(demandResolver).toHaveBeenCalledExactlyOnceWith(world.demandInput);
    expect(turnResolver).not.toHaveBeenCalled();
    expect(writeSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('btn-next-turn'));

    expect(turnResolver).toHaveBeenCalledExactlyOnceWith(state, world);
    const settlement = turnResolver.mock.results[0];
    if (settlement?.type !== 'return' || !settlement.value.ok) {
      throw new Error('Expected the route to settle.');
    }
    const settled = settlement.value;
    expect(writeSave).toHaveBeenCalledExactlyOnceWith(
      SAVE_STORAGE_KEY,
      serializeSave(settled.state),
    );
    expect(settled.state.fleet.routeAssignments).toEqual([]);
    expect(settled.state.fleet.airframes[0]?.status).toBe('retired');
    expect(settled.state.worldDelta.modifiers).toEqual([]);
    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Jan 2027');

    const nextWorld = resolveEffectiveWorld(
      DISK_DATASET.worldSeed,
      DISK_DATASET.scenarioSeed,
      settled.state.worldDelta,
      settled.state.turn,
    );
    const viewWorld = {
      ...nextWorld,
      demandInput: {
        ...nextWorld.demandInput,
        flightEdges: projectFleetToFlightEdges(state.fleet, world),
      },
    };
    const settledView = harness.setViewModel.mock.calls.at(-1)?.[0];
    expect(settledView).toEqual(
      buildGlobeViewModel(viewWorld, settled.demandSnapshot, 1, settled.cargoSnapshot),
    );
    expect(settledView?.routes).toHaveLength(1);
    expect(settledView?.routes[0]?.seatsOffered).toBeGreaterThan(0);
    expect(settledView?.routes[0]?.cargoCapacityTons).toBeGreaterThan(0);
    const settledCash = screen.getByTestId('kpi-cash-value').textContent;
    const settledKpiValues = getTurnKpiValues();

    fireEvent.click(screen.getByTestId('btn-next-turn'));

    expect(turnResolver).toHaveBeenNthCalledWith(2, settled.state, nextWorld);
    expect(demandResolver).toHaveBeenCalledTimes(1);
    expect(writeSave).toHaveBeenCalledTimes(1);
    expect(harness.setViewModel.mock.calls.at(-1)?.[0]).toBe(settledView);
    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Jan 2027');
    expect(screen.getByTestId('kpi-cash-value').textContent).toBe(settledCash);
    expect(getTurnKpiValues()).toEqual(settledKpiValues);
    expect(screen.getByTestId('status-banner').textContent).toContain(TURN_ERROR_MESSAGE);
  });

  it('renders dynamic overlay toggles, filters, and camera presets', async () => {
    const harness = createMockGlobeHarness('webgl');
    render(() => (
      <App
        loadDataset={createResolvedDiskLoader()}
        storage={createMemoryStorage()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: harness.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('overlay-toggle-borders')).toBeTruthy();
    });

    expect(screen.queryByTestId('overlay-toggle-terrain')).toBeNull();

    const odToggle = screen.getByTestId('overlay-toggle-odDemand');
    expect(odToggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(odToggle);
    expect(odToggle.getAttribute('aria-pressed')).toBe('true');
    expect(harness.getLastRenderState()?.visibility['odDemand']).toBe(true);

    const bordersToggle = screen.getByTestId('overlay-toggle-borders');
    expect(bordersToggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(bordersToggle);
    expect(bordersToggle.getAttribute('aria-pressed')).toBe('false');
    expect(harness.getLastRenderState()?.visibility['borders']).toBe(false);

    fireEvent.change(screen.getByTestId('filter-airline'), { target: { value: 'meridian' } });
    expect(harness.getLastRenderState()?.filters.airlineId).toBe('meridian');

    fireEvent.change(screen.getByTestId('filter-cabin'), { target: { value: 'business' } });
    expect(harness.getLastRenderState()?.filters.cabinClass).toBe('business');

    const spillBtn = screen.getByTestId('filter-spill-only');
    fireEvent.click(spillBtn);
    expect(spillBtn.getAttribute('aria-pressed')).toBe('true');
    expect(harness.getLastRenderState()?.filters.spillOnly).toBe(true);

    fireEvent.click(screen.getByTestId('filter-terrain'));
    expect(harness.getLastRenderState()?.filters.terrainPreset).toBe('slate');

    fireEvent.click(screen.getByTestId('btn-focus-brazil'));
    expect(harness.focusView).toHaveBeenLastCalledWith(CAMERA_PRESET_BRAZIL, false);

    fireEvent.click(screen.getByTestId('btn-focus-global'));
    expect(harness.focusView).toHaveBeenLastCalledWith(CAMERA_PRESET_GLOBAL, false);
  });

  it('opens all five dock previews and dismisses the HUD in Escape order', async () => {
    const harness = createMockGlobeHarness('webgl');
    render(() => (
      <App
        loadDataset={createResolvedDiskLoader()}
        storage={createMemoryStorage()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: harness.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    for (const moduleId of ['fleet', 'service', 'finance', 'markets', 'alliances']) {
      fireEvent.click(screen.getByTestId(`dock-${moduleId}`));
      const drawer = screen.getByTestId('preview-drawer');
      expect(drawer.textContent).toContain('Planned Feature · Preview');
    }

    harness.emitSelect({ type: 'airport', id: 'GRU' });
    expect(screen.getByTestId('inspector-drawer')).toBeTruthy();

    fireEvent.click(screen.getByTestId('btn-attribution'));
    const popover = screen.getByTestId('attribution-popover');
    expect(popover.textContent).toContain(DISK_DATASET.manifest.attributions[0]?.title ?? '');
    expect(popover.textContent).toContain('Natural Earth');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('attribution-popover')).toBeNull();
    expect(screen.getByTestId('inspector-drawer')).toBeTruthy();
    expect(screen.getByTestId('preview-drawer')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('inspector-drawer')).toBeNull();
    expect(screen.getByTestId('preview-drawer')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('preview-drawer')).toBeNull();
  });

  it('opens both route dialogs, blocks turns, and restores focus to each launcher', async () => {
    const turnResolver = vi.fn(resolveSimulationTurn);
    await renderCampaign(createMemoryStorage(), DISK_DATASET, turnResolver);

    const nextTurn = screen.getByTestId('btn-next-turn');
    const routesTab = screen.getByTestId('dock-routes');
    expect(routesTab.hasAttribute('aria-controls')).toBe(false);

    fireEvent.click(routesTab);
    const viewRoutes = screen.getByRole('button', { name: 'View Routes' });
    const createLauncher = screen.getByRole('button', { name: 'Create New Route' });
    expect(routesTab.getAttribute('aria-expanded')).toBe('true');
    expect(routesTab.getAttribute('aria-controls')).toBe(
      screen.getByRole('region', { name: 'Route actions' }).id,
    );
    expect(document.activeElement).toBe(viewRoutes);
    expect(screen.queryByTestId('preview-drawer')).toBeNull();

    fireEvent.click(screen.getByTestId('btn-attribution'));
    fireEvent.click(viewRoutes);
    const table = screen.getByRole('dialog', { name: 'View Routes' });
    const close = within(table).getByRole('button', { name: 'Close' });
    const emptyCreate = within(table).getByRole('button', { name: 'Create New Route' });
    expect(table.getAttribute('aria-modal')).toBe('true');
    expect(nextTurn.closest('[inert]')).not.toBeNull();
    expect(viewRoutes.closest('[inert]')).toBe(nextTurn.closest('[inert]'));
    expect(table.closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(close);
    expect(within(table).getByText('No route assignments yet.')).toBeTruthy();
    expect(fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(emptyCreate);
    expect(fireEvent.keyDown(emptyCreate, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(close);

    fireEvent.click(nextTurn);
    expect(turnResolver).not.toHaveBeenCalled();

    fireEvent.keyDown(close, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'View Routes' })).toBeNull();
    expect(screen.getByTestId('attribution-popover')).toBeTruthy();
    expect(nextTurn.closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(viewRoutes);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('attribution-popover')).toBeNull();
    expect(routesTab.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(viewRoutes);
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Create New Route' }),
    );
    const emptyCreator = screen.getByRole('dialog', { name: 'Create New Route' });
    const closeEmptyCreator = within(emptyCreator).getByRole('button', { name: 'Close' });
    expect(document.activeElement).toBe(closeEmptyCreator);
    fireEvent.click(closeEmptyCreator);
    expect(document.activeElement).toBe(viewRoutes);

    fireEvent.click(createLauncher);
    const creator = screen.getByRole('dialog', { name: 'Create New Route' });
    const closeCreator = within(creator).getByRole('button', { name: 'Close' });
    expect(document.activeElement).toBe(closeCreator);
    const airportStep = within(creator).getByTestId('route-airport-step');
    const originSelect = within(airportStep).getByRole('combobox', { name: 'Origin' });
    const destinationSelect = within(airportStep).getByRole('combobox', { name: 'Destination' });
    expect(originSelect.querySelector('option:checked')?.getAttribute('value')).not.toBe(
      destinationSelect.querySelector('option:checked')?.getAttribute('value'),
    );
    expect(within(airportStep).getByText('Suggested first route: GRU–GIG.')).toBeTruthy();
    expect(within(airportStep).getAllByText('Outbound OD potential').length).toBeGreaterThan(0);
    const unknownRunwayAirport = DISK_DATASET.worldSeed.airports.find(
      (airport) => airport.active && airport.maxRunwayFt === null,
    );
    if (unknownRunwayAirport !== undefined) {
      fireEvent.change(originSelect, { target: { value: unknownRunwayAirport.id } });
      expect(within(airportStep).getByText('Runway data unavailable')).toBeTruthy();
    }
    fireEvent.click(closeCreator);
    expect(screen.queryByRole('dialog', { name: 'Create New Route' })).toBeNull();
    expect(document.activeElement).toBe(createLauncher);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(routesTab.getAttribute('aria-expanded')).toBe('false');
    expect(routesTab.hasAttribute('aria-controls')).toBe(false);
    expect(screen.queryByRole('region', { name: 'Route actions' })).toBeNull();
  });

  it('lets either airport be the origin when only two airports are active', async () => {
    await renderCampaign(createMemoryStorage(), {
      ...DISK_DATASET,
      worldSeed: {
        ...DISK_DATASET.worldSeed,
        airports: DISK_DATASET.worldSeed.airports.map((airport) => ({
          ...airport,
          active: airport.id === 'GIG' || airport.id === 'GRU',
        })),
      },
    });

    fireEvent.click(screen.getByTestId('dock-routes'));
    fireEvent.click(screen.getByRole('button', { name: 'Create New Route' }));
    const step = within(screen.getByRole('dialog', { name: 'Create New Route' }));
    const originSelect = step.getByRole('combobox', { name: 'Origin' });
    const origin = within(originSelect);
    const destination = within(step.getByRole('combobox', { name: 'Destination' }));

    expect(origin.getAllByRole('option')).toHaveLength(2);
    expect(destination.getAllByRole('option')).toHaveLength(2);
    const currentDestination = destination.getByRole('option', { selected: true });
    const reverseOrigin = origin.getByRole('option', {
      name: currentDestination.textContent,
    });
    expect(reverseOrigin.hasAttribute('disabled')).toBe(false);
    fireEvent.change(originSelect, {
      target: { value: reverseOrigin.getAttribute('value') },
    });
    expect(origin.getByRole('option', { selected: true })).toBe(reverseOrigin);
    expect(destination.getByRole('option', { selected: true })).not.toBe(currentDestination);
  });

  it('pairs Inspector airports through the keyboard selector and globe in either direction', async () => {
    const harness = createMockGlobeHarness();
    await renderCampaign(createMemoryStorage(), DISK_DATASET, undefined, harness);
    harness.emitSelect({ type: 'airport', id: 'GRU' });

    const inspector = within(screen.getByTestId('inspector-drawer'));
    fireEvent.click(inspector.getByRole('button', { name: 'Choose Destination' }));
    const destinationSelect = inspector.getByRole('combobox', {
      name: 'Inspector destination airport',
    });
    expect(within(destinationSelect).queryByRole('option', { name: /GRU/ })).toBeNull();
    fireEvent.change(destinationSelect, { target: { value: 'GIG' } });

    expect(screen.queryByRole('dialog')).toBeNull();
    const create = inspector.getByRole('button', { name: 'Create New Route' });
    fireEvent.click(create);
    const createDialog = screen.getByRole('dialog', { name: 'Create New Route' });
    expect(within(createDialog).getByTestId('route-aircraft-step')).toBeTruthy();
    expect(within(createDialog).queryByTestId('route-airport-step')).toBeNull();
    const close = within(createDialog).getByRole('button', { name: 'Close' });
    expect(document.activeElement).toBe(close);
    fireEvent.click(close);
    expect(document.activeElement).toBe(create);

    harness.emitSelect({ type: 'airport', id: 'GIG' });
    const reverseInspector = within(screen.getByTestId('inspector-drawer'));
    fireEvent.click(reverseInspector.getByRole('button', { name: 'Choose Destination' }));
    harness.emitSelect({ type: 'airport', id: 'GRU' });
    fireEvent.click(reverseInspector.getByRole('button', { name: 'Create New Route' }));
    const reverseDialog = screen.getByRole('dialog', { name: 'Create New Route' });
    expect(within(reverseDialog).getByTestId('route-aircraft-step')).toBeTruthy();
    expect(within(reverseDialog).queryByTestId('route-airport-step')).toBeNull();
  });

  it('keeps Inspector creation endpoints locked when navigating back', async () => {
    const harness = createMockGlobeHarness();
    await renderCampaign(createMemoryStorage(), DISK_DATASET, undefined, harness);
    const inspector = () => within(screen.getByTestId('inspector-drawer'));
    harness.emitSelect({ type: 'airport', id: 'GRU' });
    fireEvent.click(inspector().getByRole('button', { name: 'Choose Destination' }));
    harness.emitSelect({ type: 'airport', id: 'GIG' });
    const create = inspector().queryByRole('button', { name: 'Create New Route' });
    if (create !== null) fireEvent.click(create);

    const dialog = within(screen.getByRole('dialog', { name: 'Create New Route' }));
    const back = dialog.queryByRole('button', { name: /^Back\b/ });
    if (back !== null) fireEvent.click(back);

    const editableEndpoints = screen
      .queryAllByRole<HTMLSelectElement>('combobox', { name: /^(Origin|Destination)$/ })
      .filter((endpoint) => !endpoint.disabled);
    expect(editableEndpoints).toEqual([]);
  });

  it('filters all reverse and paused player matches in the Inspector route table', async () => {
    const { state, baseRoute, connectedRoute } = createConnectedRouteCampaign();
    const storage = createMemoryStorage();
    storage.setItem(
      SAVE_STORAGE_KEY,
      serializeSave({
        ...state,
        fleet: {
          ...state.fleet,
          routeAssignments: [
            baseRoute,
            connectedRoute,
            { ...baseRoute, assignmentId: `${baseRoute.assignmentId}-parallel`, status: 'paused' },
            {
              ...baseRoute,
              assignmentId: `${baseRoute.assignmentId}-rival`,
              airlineId: 'andesjet',
            },
          ],
        },
      }),
    );
    const harness = createMockGlobeHarness();
    await renderCampaign(storage, DISK_DATASET, undefined, harness);
    harness.emitSelect({ type: 'airport', id: 'GIG' });
    const inspector = within(screen.getByTestId('inspector-drawer'));
    fireEvent.click(inspector.getByRole('button', { name: 'Choose Destination' }));
    fireEvent.change(inspector.getByRole('combobox', { name: 'Inspector destination airport' }), {
      target: { value: 'GRU' },
    });

    fireEvent.click(inspector.getByRole('button', { name: 'Manage Routes' }));
    const dialog = screen.getByRole('dialog', { name: 'View Routes' });
    const table = within(dialog);
    expect(table.getByText('Player assignments between GIG and GRU')).toBeTruthy();
    expect(table.getAllByRole('row')).toHaveLength(3);
    expect(table.getByText('Paused')).toBeTruthy();
    const showAll = table.queryByRole('button', { name: 'Show all' });
    if (showAll !== null) {
      fireEvent.click(showAll);
      expect(table.getAllByRole('row')).toHaveLength(4);
    }

    const pausedRow = table.getAllByRole('row').find((row) => within(row).queryByText('Paused'));
    if (pausedRow === undefined) throw new Error('Expected a paused parallel assignment.');
    fireEvent.click(within(pausedRow).getByRole('button', { name: 'Delete' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog', { name: 'Delete Route' })).getByRole('button', {
        name: 'Delete Route',
      }),
    );
    fireEvent.click(table.getByRole('button', { name: 'Close' }));
    const manage = inspector.getByRole('button', { name: /^Manage Route$/ });
    expect(document.activeElement).toBe(manage);
    fireEvent.click(manage);
    expect(screen.getByRole('dialog', { name: 'Edit Route' })).toBeTruthy();
  });

  it('opens the single paused player match when a rival also serves the Inspector pair', async () => {
    const { state, baseRoute } = createConnectedRouteCampaign();
    const storage = createMemoryStorage();
    storage.setItem(
      SAVE_STORAGE_KEY,
      serializeSave({
        ...state,
        fleet: {
          ...state.fleet,
          routeAssignments: [
            { ...baseRoute, status: 'paused', frequencyPerTurn: 5 },
            {
              ...baseRoute,
              assignmentId: `${baseRoute.assignmentId}-rival`,
              airlineId: 'andesjet',
            },
          ],
        },
      }),
    );
    const harness = createMockGlobeHarness();
    await renderCampaign(storage, DISK_DATASET, undefined, harness);
    harness.emitSelect({ type: 'airport', id: 'GIG' });
    const inspector = within(screen.getByTestId('inspector-drawer'));
    fireEvent.click(inspector.getByRole('button', { name: 'Choose Destination' }));
    harness.emitSelect({ type: 'airport', id: 'GRU' });
    fireEvent.click(inspector.getByRole('button', { name: 'Manage Route' }));

    const editor = within(screen.getByRole('dialog', { name: 'Edit Route' }));
    expect(
      editor.getByRole<HTMLInputElement>('spinbutton', { name: 'Weekly rotations' }).value,
    ).toBe('1.25');
  });

  it('keeps the pinned Inspector origin visible after an invalid globe pick', async () => {
    const { state } = createRouteCampaign();
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, serializeSave(state));
    const harness = createMockGlobeHarness();
    await renderCampaign(storage, DISK_DATASET, undefined, harness);
    const [corridor] = harness.setViewModel.mock.calls.at(-1)?.[0].routes ?? [];
    if (corridor === undefined) throw new Error('Expected a corridor for the invalid pick.');

    harness.emitSelect({ type: 'airport', id: 'GRU' });
    const inspector = within(screen.getByTestId('inspector-drawer'));
    const choose = inspector.getByRole('button', { name: 'Choose Destination' });
    fireEvent.click(choose);
    harness.emitSelect({ type: 'airport', id: 'GRU' });
    harness.emitSelect({ type: 'airport', id: 'GIG' });
    harness.emitSelect({ type: 'route', id: corridor.id });

    const destination = inspector.getByRole<HTMLSelectElement>('combobox', {
      name: 'Inspector destination airport',
    });
    expect(inspector.getByText(/different active airport/i)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    if (destination.value === '') {
      expect(inspector.queryByRole('button', { name: 'Create New Route' })).toBeNull();
    }
  });

  it('clears the proposed pair when the player clears the Inspector destination selector', async () => {
    const harness = createMockGlobeHarness();
    await renderCampaign(createMemoryStorage(), DISK_DATASET, undefined, harness);
    harness.emitSelect({ type: 'airport', id: 'GRU' });
    const inspector = within(screen.getByTestId('inspector-drawer'));
    fireEvent.click(inspector.getByRole('button', { name: 'Choose Destination' }));
    const destination = inspector.getByRole('combobox', { name: 'Inspector destination airport' });
    fireEvent.change(destination, { target: { value: 'GIG' } });
    expect(inspector.getByRole('button', { name: 'Create New Route' })).toBeTruthy();

    fireEvent.change(destination, { target: { value: '' } });

    expect(inspector.queryByRole('button', { name: 'Create New Route' })).toBeNull();
    expect(inspector.getByText(/origin GRU pinned/i)).toBeTruthy();
  });

  it('clears a pinned Inspector origin when selection is cleared or a turn advances', async () => {
    const harness = createMockGlobeHarness();
    await renderCampaign(createMemoryStorage(), DISK_DATASET, undefined, harness);
    harness.emitSelect({ type: 'airport', id: 'GRU' });
    fireEvent.click(
      within(screen.getByTestId('inspector-drawer')).getByRole('button', {
        name: 'Choose Destination',
      }),
    );
    fireEvent.click(
      within(screen.getByTestId('inspector-drawer')).getByRole('button', { name: 'Cancel' }),
    );
    expect(
      within(screen.getByTestId('inspector-drawer')).queryByRole('combobox', {
        name: 'Inspector destination airport',
      }),
    ).toBeNull();

    fireEvent.click(
      within(screen.getByTestId('inspector-drawer')).getByRole('button', {
        name: 'Choose Destination',
      }),
    );
    fireEvent.click(
      within(screen.getByTestId('inspector-drawer')).getByRole('button', {
        name: 'Close inspector',
      }),
    );
    expect(screen.queryByTestId('inspector-drawer')).toBeNull();

    harness.emitSelect({ type: 'airport', id: 'GRU' });
    fireEvent.click(
      within(screen.getByTestId('inspector-drawer')).getByRole('button', {
        name: 'Choose Destination',
      }),
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('inspector-drawer')).toBeNull();
    harness.emitSelect({ type: 'airport', id: 'GIG' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      within(screen.getByTestId('inspector-drawer')).queryByRole('combobox', {
        name: 'Inspector destination airport',
      }),
    ).toBeNull();

    fireEvent.click(
      within(screen.getByTestId('inspector-drawer')).getByRole('button', {
        name: 'Choose Destination',
      }),
    );
    fireEvent.click(screen.getByTestId('btn-next-turn'));
    expect(
      within(screen.getByTestId('inspector-drawer')).queryByRole('combobox', {
        name: 'Inspector destination airport',
      }),
    ).toBeNull();
  });

  it('shows current parallel assignments and each assignment’s own last-turn results', async () => {
    const { state } = createRouteCampaign();
    const route = state.fleet.routeAssignments[0];
    if (route === undefined) {
      throw new Error('Expected an open route in the campaign.');
    }
    const storage = createMemoryStorage();
    storage.setItem(
      SAVE_STORAGE_KEY,
      serializeSave({
        ...state,
        fleet: {
          ...state.fleet,
          routeAssignments: [
            route,
            {
              ...route,
              assignmentId: 'parallel-route',
              status: 'paused',
              directionMode: 'one_way',
              frequencyPerTurn: 5,
            },
          ],
        },
      }),
    );
    const turnResolver = vi.fn(resolveSimulationTurn);
    await renderCampaign(storage, DISK_DATASET, turnResolver);
    fireEvent.click(screen.getByTestId('dock-routes'));
    const opener = screen.getByRole('button', { name: 'View Routes' });
    fireEvent.click(opener);
    const before = within(screen.getByRole('table', { name: 'Route assignments' }));
    expect(before.getAllByRole('row')).toHaveLength(3);
    expect(before.getAllByText('—')).toHaveLength(12);
    expect(before.getByText('1 round trip / week')).toBeTruthy();
    expect(before.getByText('1.25 departures / week')).toBeTruthy();
    expect(before.getAllByText('Guarulhos Intl')).toHaveLength(2);
    expect(before.getAllByText('Galeão Intl')).toHaveLength(2);
    expect(before.getAllByText('af-000001')).toHaveLength(2);
    expect(before.getAllByText('Airbus A320neo')).toHaveLength(2);
    expect(before.getAllByText('Base GRU')).toHaveLength(2);
    expect(before.getAllByText('Single-leg block 0 h 54 min')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByTestId('btn-next-turn'));
    const result = turnResolver.mock.results[0];
    if (result?.type !== 'return' || !result.value.ok) {
      throw new Error('Expected a successful turn.');
    }
    const financials = result.value.financials.byRoute.find(
      (record) => record.assignmentId === route.assignmentId,
    );
    if (financials === undefined) {
      throw new Error('Expected financials for the active assignment.');
    }
    const cabins = result.value.demandSnapshot.flightCabins.filter(
      (cabin) =>
        cabin.flightEdgeId === route.assignmentId ||
        cabin.flightEdgeId === `${route.assignmentId}${ROUTE_RETURN_EDGE_SUFFIX}`,
    );
    const seats = cabins.reduce((sum, cabin) => sum + cabin.seatsOffered, 0);
    const boarded = cabins.reduce((sum, cabin) => sum + cabin.passengersBoarded, 0);

    fireEvent.click(opener);
    const after = within(screen.getByRole('table', { name: 'Route assignments' }));
    const active = after.getByRole('row', { name: /Active/ });
    const paused = after.getByRole('row', { name: /Paused/ });
    expect(Array.from(active.querySelectorAll('dd'), (metric) => metric.textContent)).toEqual([
      formatInteger(financials.passengersBoarded),
      formatCargoTons(financials.cargoCarriedTons),
      formatPercent(boarded / seats),
      formatCurrency(financials.passengerRevenue + financials.cargoRevenue),
      formatCurrency(financials.serviceCost),
      formatCurrency(financials.grossContribution),
    ]);
    expect(within(paused).getAllByText('—')).toHaveLength(6);
  });

  it('edits paused legacy assignments without normalizing untouched weekly frequency', async () => {
    const { state } = createRouteCampaign();
    const source = state.fleet.routeAssignments[0];
    if (source === undefined) throw new Error('Expected an open route in the campaign.');
    const legacyRoute = {
      ...source,
      status: 'paused' as const,
      directionMode: 'one_way' as const,
      serviceMode: 'passenger' as const,
      cargoRatePerTon: null,
      frequencyPerTurn: 5,
      groundQuality: 0.83,
      fares: { ...source.fares, first: 400 },
      serviceByCabin: {
        ...source.serviceByCabin,
        first: {
          light_snack: 'free',
          hot_meal: 'free',
          non_alcoholic_beverages: 'free',
          alcoholic_beverages: 'unavailable',
          headphones: 'unavailable',
          blanket_and_pillow: 'unavailable',
          amenity_kit: 'unavailable',
        },
      },
    } satisfies engine.RouteAssignment;
    const legacyState = {
      ...state,
      fleet: { ...state.fleet, routeAssignments: [legacyRoute] },
    };
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, serializeSave(legacyState));
    const writeSave = vi.spyOn(storage, 'setItem');
    await renderCampaign(storage);
    const dialog = openRouteTable();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }));
    const editor = screen.getByRole('dialog', { name: 'Edit Route' });
    const weeklyDepartures = within(editor).getByRole<HTMLInputElement>('spinbutton', {
      name: 'Weekly departures',
    });
    expect(weeklyDepartures.getAttribute('max')).toBeNull();
    expect(within(editor).queryByText(/Maximum:/)).toBeNull();
    expect(
      within(editor).getByText('Aircraft capacity is checked when this route resumes.'),
    ).toBeTruthy();
    expect(weeklyDepartures.value).toBe('1.25');
    expect(within(editor).queryByRole('spinbutton', { name: 'Cargo rate per ton' })).toBeNull();
    expect(within(editor).queryByRole('spinbutton', { name: 'first fare' })).toBeNull();
    fireEvent.input(within(editor).getByRole('spinbutton', { name: 'economy fare' }), {
      target: { value: '90' },
    });
    expect(
      within(editor).getByRole<HTMLInputElement>('spinbutton', { name: 'economy fare' }).value,
    ).toBe('90');
    fireEvent.click(within(editor).getByRole('button', { name: 'Save Route' }));
    expect(screen.queryByRole('alert')?.textContent).toBeUndefined();
    const updated = loadSave(storage);
    expect(writeSave).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: 'View Routes' })).toBeTruthy();
    expect(updated).toEqual({
      ok: true,
      state: {
        ...legacyState,
        fleet: {
          ...legacyState.fleet,
          routeAssignments: [{ ...legacyRoute, fares: { ...legacyRoute.fares, economy: 90 } }],
        },
      },
    });
  });

  it('keeps edited inputs after a rejection and saves a paused frequency above current capacity', async () => {
    const { state, world } = createRouteCampaign();
    const [route] = state.fleet.routeAssignments;
    if (route === undefined) throw new Error('Expected a route to edit.');
    const pausedState: SimulationState = {
      ...state,
      fleet: { ...state.fleet, routeAssignments: [{ ...route, status: 'paused' }] },
    };
    const updateRoute = vi.spyOn(engine, 'updateRoute').mockReturnValueOnce({
      ok: false,
      message: 'Check the route settings and try again.',
    });
    onTestFinished(() => {
      updateRoute.mockRestore();
    });
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, serializeSave(pausedState));
    const writeSave = vi.spyOn(storage, 'setItem');
    await renderCampaign(storage);

    const table = openRouteTable();
    fireEvent.click(within(table).getByRole('button', { name: 'Edit' }));
    const editor = within(screen.getByRole('dialog', { name: 'Edit Route' }));
    const frequency = editor.getByRole<HTMLInputElement>('spinbutton', { name: /Weekly/ });
    const fare = editor.getByRole<HTMLInputElement>('spinbutton', { name: 'economy fare' });
    const capacity = engine.computeMaxWeeklyRouteFrequency(
      pausedState.fleet,
      route.airframeId,
      route.originAirportId,
      route.destinationAirportId,
      route.directionMode,
      world,
      route.assignmentId,
    );
    const nextFrequency = String(capacity + 1);
    expect(frequency.getAttribute('max')).toBeNull();
    expect(editor.queryByText(/Maximum:/)).toBeNull();
    expect(editor.getByText('Aircraft capacity is checked when this route resumes.')).toBeTruthy();
    fireEvent.input(frequency, { target: { value: nextFrequency } });
    fireEvent.input(fare, { target: { value: '120' } });
    const save = editor.getByRole('button', { name: 'Save Route' });
    expect(save.hasAttribute('disabled')).toBe(false);
    fireEvent.click(save);

    expect(editor.getByRole('alert').textContent).toContain('Check the route settings');
    expect(frequency.value).toBe(nextFrequency);
    expect(fare.value).toBe('120');
    expect(writeSave).not.toHaveBeenCalled();
    expect(loadSave(storage)).toEqual({ ok: true, state: pausedState });

    fireEvent.click(save);
    expect(screen.getByRole('dialog', { name: 'View Routes' })).toBeTruthy();
    expect(writeSave).toHaveBeenCalledOnce();
    expect(loadSave(storage)).toMatchObject({
      ok: true,
      state: {
        fleet: {
          routeAssignments: [
            {
              assignmentId: route.assignmentId,
              status: 'paused',
              frequencyPerTurn: Number(nextFrequency) * 4,
              fares: { economy: 120 },
            },
          ],
        },
      },
    });
  });

  it('confirms a pause cascade and keeps a disconnected route paused on failed resume', async () => {
    const { state } = createConnectedRouteCampaign();
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, serializeSave(state));
    const writeSave = vi.spyOn(storage, 'setItem');
    const turnResolver = vi.fn(resolveSimulationTurn);
    await renderCampaign(storage, DISK_DATASET, turnResolver);
    fireEvent.click(screen.getByTestId('btn-next-turn'));
    const settled = loadSave(storage);
    writeSave.mockClear();

    const dialog = openRouteTable();
    const table = within(dialog);
    const baseRow = () => within(table.getByRole('row', { name: /GRU.*GIG/ }));
    const connectedRow = () => within(table.getByRole('row', { name: /GIG.*BSB/ }));
    const metrics = table.getAllByRole('definition').map((metric) => metric.textContent);
    expect(metrics).not.toContain('—');
    const pause = baseRow().getByRole('button', { name: 'Pause' });
    fireEvent.click(pause);

    const warning = within(screen.getByRole('alertdialog', { name: 'Pause Route' }));
    expect(warning.getByText('Pausing this route will also pause 1 connected route.')).toBeTruthy();
    const cancel = warning.getByRole('button', { name: 'Cancel' });
    const confirm = warning.getByRole('button', { name: 'Pause Route' });
    expect(dialog.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(cancel);
    expect(fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(confirm);
    expect(fireEvent.keyDown(confirm, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(cancel);

    fireEvent.click(screen.getByTestId('btn-next-turn'));
    expect(turnResolver).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(cancel, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(dialog.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(pause);
    expect(loadSave(storage)).toEqual(settled);
    expect(writeSave).not.toHaveBeenCalled();

    fireEvent.click(pause);
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Pause Route' }),
    );
    expect(table.getAllByText('Paused')).toHaveLength(2);
    expect(document.activeElement).toBe(baseRow().getByRole('button', { name: 'Resume' }));
    expect(table.getAllByRole('definition').map((metric) => metric.textContent)).toEqual(metrics);
    expect(writeSave).toHaveBeenCalledTimes(1);

    const pausedSave = loadSave(storage);
    expect(pausedSave).toMatchObject({
      ok: true,
      state: { fleet: { routeAssignments: [{ status: 'paused' }, { status: 'paused' }] } },
    });
    fireEvent.click(connectedRow().getByRole('button', { name: 'Resume' }));
    const error = table.getByRole('alert');
    expect(error.textContent).toContain('neither airport connects to its home base');
    const scrollArea = table
      .getByRole('table', { name: 'Route assignments' })
      .closest('.overflow-auto');
    expect(dialog.querySelector('header')?.contains(error)).toBe(true);
    expect(scrollArea?.contains(error)).toBe(false);
    expect(connectedRow().getByText('Paused')).toBeTruthy();
    expect(loadSave(storage)).toEqual(pausedSave);
    expect(writeSave).toHaveBeenCalledTimes(1);

    fireEvent.click(baseRow().getByRole('button', { name: 'Resume' }));
    expect(table.queryByRole('alert')).toBeNull();
    expect(baseRow().getByText('Active')).toBeTruthy();
    expect(document.activeElement).toBe(baseRow().getByRole('button', { name: 'Pause' }));
    fireEvent.click(connectedRow().getByRole('button', { name: 'Resume' }));
    expect(table.getAllByText('Active')).toHaveLength(2);
    expect(loadSave(storage)).toEqual(settled);
    expect(writeSave).toHaveBeenCalledTimes(3);
  });

  it('confirms orphan deletion and invalidates every deleted ID when a saved counter lags', async () => {
    const { state, baseRoute, connectedRoute } = createConnectedRouteCampaign();
    const storage = createMemoryStorage();
    storage.setItem(
      SAVE_STORAGE_KEY,
      serializeSave({ ...state, fleet: { ...state.fleet, nextRouteSeq: 1 } }),
    );
    const writeSave = vi.spyOn(storage, 'setItem');
    const deriveRows = vi.spyOn(engine, 'deriveAssignmentRows');
    onTestFinished(() => {
      deriveRows.mockRestore();
    });
    const harness = createMockGlobeHarness();
    await renderCampaign(storage, DISK_DATASET, undefined, harness);
    fireEvent.click(screen.getByTestId('btn-next-turn'));
    const metrics = getTurnKpiValues();
    const settledRoutes = harness.setViewModel.mock.calls.at(-1)?.[0].routes;
    expect(settledRoutes).toHaveLength(2);
    writeSave.mockClear();

    const dialog = openRouteTable();
    const table = within(dialog);
    const deleteButton = within(table.getByRole('row', { name: /GRU.*GIG/ })).getByRole('button', {
      name: 'Delete',
    });
    fireEvent.click(deleteButton);
    const warning = within(screen.getByRole('alertdialog', { name: 'Delete Route' }));
    expect(
      warning.getByText(
        'Removing GRU–GIG will also unassign 1 disconnected route unreachable from GRU.',
      ),
    ).toBeTruthy();
    fireEvent.click(warning.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(deleteButton);
    expect(table.getAllByText('Active')).toHaveLength(2);
    expect(writeSave).not.toHaveBeenCalled();

    fireEvent.click(deleteButton);
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete Route' }),
    );
    expect(table.getByText('No route assignments yet.')).toBeTruthy();
    expect(document.activeElement).toBe(dialog.querySelector('header button'));
    expect(getTurnKpiValues()).toEqual(metrics);
    expect(harness.setViewModel.mock.calls.at(-1)?.[0].routes).toEqual(settledRoutes);
    expect(writeSave).toHaveBeenCalledTimes(1);
    const saved = loadSave(storage);
    const latestRows = deriveRows.mock.calls.at(-1);
    if (!saved.ok || saved.state === null || latestRows === undefined) {
      throw new Error('Expected the post-deletion state and row context.');
    }
    expect(saved.state.fleet.routeAssignments).toEqual([]);
    const [, world, history, invalidatedIds] = latestRows;
    const reopenedBase = createRoute(saved.state, world, baseRoute);
    if (!reopenedBase.ok) {
      throw new Error(reopenedBase.message);
    }
    const reopenedConnected = createRoute(reopenedBase.state, world, connectedRoute);
    if (!reopenedConnected.ok) {
      throw new Error(reopenedConnected.message);
    }
    expect(reopenedBase.route.assignmentId).toBe(baseRoute.assignmentId);
    expect(reopenedConnected.route.assignmentId).toBe(connectedRoute.assignmentId);
    const staleRows = engine.deriveAssignmentRows(reopenedConnected.state.fleet, world, history);
    expect(staleRows).toHaveLength(2);
    expect(staleRows.map((row) => row.lastTurn)).not.toContain(null);
    expect(
      engine
        .deriveAssignmentRows(reopenedConnected.state.fleet, world, history, invalidatedIds)
        .map((row) => row.lastTurn),
    ).toEqual([null, null]);

    fireEvent.click(table.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByTestId('btn-next-turn'));
    fireEvent.click(screen.getByRole('button', { name: 'View Routes' }));
    expect(deriveRows.mock.calls.at(-1)?.[3]?.size).toBe(0);
  });

  it('preserves routes that become paused through an alternate inactive connection after deletion', async () => {
    const { state, world, baseRoute, connectedRoute } = createConnectedRouteCampaign();
    const alternate = createRoute(state, world, { ...baseRoute, destinationAirportId: 'BSB' });
    if (!alternate.ok) {
      throw new Error(alternate.message);
    }
    const paused = engine.pauseRoute(alternate.state, world, alternate.route.assignmentId);
    if (!paused.ok) {
      throw new Error(paused.message);
    }
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, serializeSave(paused.state));
    await renderCampaign(storage);

    const dialog = openRouteTable();
    const table = within(dialog);
    fireEvent.click(
      within(table.getByRole('row', { name: /GRU.*GIG/ })).getByRole('button', { name: 'Delete' }),
    );
    const warning = within(screen.getByRole('alertdialog', { name: 'Delete Route' }));
    expect(
      warning.getByText(
        'Removing GRU–GIG will pause 1 active route no longer connected via active flights.',
      ),
    ).toBeTruthy();
    fireEvent.click(warning.getByRole('button', { name: 'Delete Route' }));
    expect(table.queryByRole('row', { name: /GRU.*GIG/ })).toBeNull();
    expect(table.getAllByText('Paused')).toHaveLength(2);
    expect(loadSave(storage)).toMatchObject({
      ok: true,
      state: {
        fleet: {
          routeAssignments: [
            { ...connectedRoute, status: 'paused' },
            { ...alternate.route, status: 'paused' },
          ],
        },
      },
    });
  });

  it('restores the delete opener when route deletion is rejected', async () => {
    const { state } = createRouteCampaign();
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, serializeSave(state));
    const rejectDelete = vi
      .spyOn(engine, 'deleteRoute')
      .mockReturnValue({ ok: false, message: 'This route cannot be removed right now.' });
    onTestFinished(() => {
      rejectDelete.mockRestore();
    });
    await renderCampaign(storage);

    const dialog = openRouteTable();
    const table = within(dialog);
    const deleteButton = table.getByRole('button', { name: 'Delete' });
    fireEvent.click(deleteButton);
    fireEvent.click(
      within(screen.getByRole('alertdialog', { name: 'Delete Route' })).getByRole('button', {
        name: 'Delete Route',
      }),
    );

    expect(within(dialog).getByRole('alert').textContent).toContain('cannot be removed right now');
    expect(document.activeElement).toBe(deleteButton);
    expect(table.getByText('Active')).toBeTruthy();
    expect(loadSave(storage)).toEqual({ ok: true, state });
  });

  it('keeps a successful route action in the session when saving fails and clears the warning after a save', async () => {
    const { state } = createRouteCampaign();
    const storage = createMemoryStorage();
    storage.setItem(SAVE_STORAGE_KEY, serializeSave(state));
    const writeSave = vi.spyOn(storage, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    await renderCampaign(storage);

    const dialog = openRouteTable();
    const table = within(dialog);
    fireEvent.click(table.getByRole('button', { name: 'Pause' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(table.getByText('Paused')).toBeTruthy();
    const warning = table.getByRole('status');
    expect(warning.textContent).toContain('browser storage is full');
    const scrollArea = table
      .getByRole('table', { name: 'Route assignments' })
      .closest('.overflow-auto');
    expect(dialog.querySelector('header')?.contains(warning)).toBe(true);
    expect(scrollArea?.contains(warning)).toBe(false);
    expect(loadSave(storage)).toEqual({ ok: true, state });
    expect(writeSave).toHaveBeenCalledTimes(1);

    fireEvent.click(table.getByRole('button', { name: 'Resume' }));
    expect(table.getByText('Active')).toBeTruthy();
    expect(table.queryByRole('status')).toBeNull();
    expect(loadSave(storage)).toEqual({ ok: true, state });
    expect(writeSave).toHaveBeenCalledTimes(2);
  });

  it.each([
    { destinationLon: 90, expectedLon: 60 },
    { destinationLon: -150, expectedLon: 30 },
  ])(
    'focuses at longitude $expectedLon without corridor geometry',
    async ({ destinationLon, expectedLon }) => {
      const { state } = createRouteCampaign();
      const dataset: LoadedWorldDataset = {
        ...DISK_DATASET,
        worldSeed: {
          ...DISK_DATASET.worldSeed,
          airports: DISK_DATASET.worldSeed.airports.map((airport) => {
            if (airport.id === 'GRU') {
              return { ...airport, lat: 0, lon: 30 };
            }
            if (airport.id === 'GIG') {
              return { ...airport, lat: 0, lon: destinationLon };
            }
            return airport;
          }),
        },
        scenarioSeed: { ...DISK_DATASET.scenarioSeed, flightEdges: [] },
      };
      const storage = createMemoryStorage();
      storage.setItem(SAVE_STORAGE_KEY, serializeSave(state));
      const harness = createMockGlobeHarness();
      await renderCampaign(storage, dataset, undefined, harness);
      await waitFor(() => {
        expect(harness.setViewModel.mock.calls.at(-1)?.[0].routes).toEqual([]);
      });
      fireEvent.click(screen.getByTestId('dock-routes'));
      const opener = screen.getByRole('button', { name: 'View Routes' });
      fireEvent.click(opener);
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', {
          name: /Focus on globe.*GRU.*GIG/,
        }),
      );
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(opener);
      expect(harness.focusView).toHaveBeenCalledOnce();
      const target = harness.focusView.mock.calls[0]?.[0];
      expect(target?.lat).toBeCloseTo(0);
      expect(target?.lon).toBeCloseTo(expectedLon);
      expect(target?.zoom).toBe(INSPECTOR_FOCUS_ZOOM);
    },
  );

  it('keeps assignments with missing aircraft and endpoints visible', async () => {
    const { state } = createRouteCampaign();
    const storage = createMemoryStorage();
    storage.setItem(
      SAVE_STORAGE_KEY,
      serializeSave({
        ...state,
        fleet: {
          ...state.fleet,
          airframes: state.fleet.airframes.map((airframe) => ({
            ...airframe,
            modelId: 'missing-model',
          })),
          routeAssignments: state.fleet.routeAssignments.map((route) => ({
            ...route,
            destinationAirportId: 'missing-airport',
            status: 'paused',
          })),
        },
      }),
    );
    await renderCampaign(storage);
    fireEvent.click(screen.getByTestId('dock-routes'));
    fireEvent.click(screen.getByRole('button', { name: 'View Routes' }));
    const table = within(screen.getByRole('table', { name: 'Route assignments' }));
    const endpointButton = table.getByRole<HTMLButtonElement>('button', {
      name: /Focus on globe.*GRU/,
    });
    expect(endpointButton.disabled).toBe(true);
    expect(table.getByText('af-000001')).toBeTruthy();
    expect(table.getByText('Single-leg block —')).toBeTruthy();
    expect(table.getAllByText('—')).toHaveLength(8);
    expect(table.getByRole<HTMLButtonElement>('button', { name: 'Resume' }).disabled).toBe(true);
    fireEvent.click(table.getByRole('button', { name: 'Delete' }));
    const warning = within(screen.getByRole('alertdialog', { name: 'Delete Route' }));
    fireEvent.click(warning.getByRole('button', { name: 'Delete Route' }));
    expect(screen.getByText('No route assignments yet.')).toBeTruthy();
  });

  it('renders calm empty-state message when manifest attributions are empty', async () => {
    const emptyAttrDataset: LoadedWorldDataset = {
      ...DISK_DATASET,
      manifest: {
        ...DISK_DATASET.manifest,
        attributions: [],
      },
    };
    const harness = createMockGlobeHarness('webgl');

    render(() => (
      <App
        loadDataset={createResolvedDiskLoader(emptyAttrDataset)}
        storage={createMemoryStorage()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: harness.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    fireEvent.click(screen.getByTestId('btn-attribution'));
    const popover = screen.getByTestId('attribution-popover');
    expect(popover.textContent).toContain(EMPTY_ATTRIBUTIONS_MESSAGE);
  });

  it('shows Airport Inspector details, pure airside hub notice, route slices, and hidden-by-filter notice', async () => {
    const harness = createMockGlobeHarness('webgl');
    render(() => (
      <App
        loadDataset={createResolvedDiskLoader()}
        storage={createMemoryStorage()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: harness.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    harness.emitSelect({ type: 'airport', id: 'GRU' });
    const gruInspector = screen.getByTestId('inspector-drawer');
    expect(gruInspector.textContent).toContain('GRU');
    expect(gruInspector.textContent).toContain('CGH');
    expect(gruInspector.textContent).toContain('VCP');
    expect(gruInspector.textContent).toContain('Served Connections');

    harness.emitSelect({ type: 'airport', id: 'DOH' });
    expect(screen.getByTestId('pure-airside-hub-notice').textContent).toBe(PURE_AIRSIDE_HUB_NOTICE);

    const turn0 = resolveEffectiveWorld(
      DISK_DATASET.worldSeed,
      DISK_DATASET.scenarioSeed,
      EMPTY_WORLD_DELTA,
      0,
    );
    const turnResult = resolveDemandTurn(turn0.demandInput);
    expect(turnResult.ok).toBe(true);
    if (!turnResult.ok) {
      return;
    }
    const vm = buildGlobeViewModel(turn0, turnResult.snapshot, 0);
    const route = vm.routes.find((entry) => entry.airlineId === 'meridian');
    expect(route).toBeDefined();
    if (route === undefined) {
      return;
    }
    const routeLeg = route.forwardLeg ?? route.reverseLeg;
    const routeCabin = routeLeg?.cabins.economy;

    harness.emitSelect({ type: 'route', id: route.id });
    const routeInspector = screen.getByTestId('inspector-drawer');
    expect(routeInspector.textContent).toContain(route.minAirportId);
    expect(routeInspector.textContent).toContain(route.maxAirportId);
    expect(routeInspector.textContent).toContain('Passenger Mix');
    expect(routeInspector.textContent).toContain('By Segment');
    expect(routeInspector.textContent).toContain('By Cabin');
    expect(screen.queryByTestId('inspector-hidden-notice')).toBeNull();
    expect(
      within(routeInspector).getByRole('button', {
        name: `Inspect airport ${route.minAirportId}`,
      }).textContent,
    ).toBe(route.minAirportId);
    expect(
      within(routeInspector).getByRole('button', {
        name: `Inspect airport ${route.maxAirportId}`,
      }).textContent,
    ).toBe(route.maxAirportId);

    if (routeCabin !== undefined) {
      fireEvent.change(screen.getByTestId('filter-cabin'), { target: { value: 'economy' } });
      expect(routeInspector.textContent).toContain(formatPercent(routeCabin.loadFactor));
      expect(routeInspector.textContent).toContain(formatInteger(routeCabin.localPassengers));
    }

    fireEvent.change(screen.getByTestId('filter-airline'), { target: { value: 'eurowing' } });
    expect(screen.getByTestId('inspector-hidden-notice').textContent).toBe(
      HIDDEN_BY_FILTERS_NOTICE,
    );

    fireEvent.change(screen.getByTestId('filter-cabin'), { target: { value: 'first' } });
    if (route.cabins.first === undefined) {
      expect(routeInspector.textContent).toContain(NO_SERVICE_IN_CABIN_NOTICE);
    }
  });

  it('renders a custom build stamp inside footer when provided', async () => {
    const harness = createMockGlobeHarness('webgl');
    render(() => (
      <App
        buildStamp="Build v0.1.0 · a1b2c3d"
        loadDataset={createResolvedDiskLoader()}
        storage={createMemoryStorage()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: harness.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    expect(screen.getByRole('contentinfo').textContent.trim()).toBe('Build v0.1.0 · a1b2c3d');

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });
    expect(screen.getByRole('contentinfo').textContent.trim()).toBe('Build v0.1.0 · a1b2c3d');
  });
});
