import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import type { JSX } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataResult, LoadedWorldDataset } from '@/data';
import {
  EMPTY_WORLD_DELTA,
  createInitialState,
  resolveDemandTurn,
  resolveEffectiveWorld,
  type DemandEngineInput,
  type DemandEngineResult,
} from '@/engine';
import { SAVE_STORAGE_KEY, loadSave, serializeSave, type StorageLike } from '@/persistence';
import type {
  AirportNodeVM,
  CabinSliceVM,
  CameraState,
  GlobeFilters,
  GlobeRenderState,
  GlobeView,
  GlobeViewModel,
  OverlayDescriptor,
  RouteCorridorVM,
  RouteLegVM,
  SelectionEntity,
} from '@/renderer/types';
import { buildGlobeViewModel } from '@/renderer/viewModel';
import { App, DEFAULT_INITIAL_SEED } from '@/ui/App';
import { AppErrorBoundary } from '@/ui/ErrorBoundary';
import { GlobeViewport } from '@/ui/GlobeViewport';
import { InspectorDrawer } from '@/ui/InspectorDrawer';
import { StatusBanner } from '@/ui/StatusBanner';
import { formatBuildStamp, getBuildStamp } from '@/ui/buildInfo';
import { formatInteger, formatMillions } from '@/ui/formatters';
import {
  CANVAS2D_FALLBACK_MESSAGE,
  CHUNK_LOAD_ERROR_MESSAGE,
  DATASET_VERSION_MISMATCH_MESSAGE,
  HIDDEN_BY_FILTERS_NOTICE,
  NO_SERVICE_IN_CABIN_NOTICE,
  SCENARIO_MISMATCH_MESSAGE,
  TURN_ERROR_MESSAGE,
  WORLD_LOAD_ERROR_MESSAGE,
  WORLD_UNAVAILABLE_MESSAGE,
} from '@/ui/hudCopy';
import { loadDiskDataset } from '@tests/helpers/loadDiskDataset';

afterEach(cleanup);

const DISK_DATASET = loadDiskDataset();

const MINIMAL_OVERLAYS: readonly OverlayDescriptor[] = [
  { id: 'terrain', label: 'Terrain', order: 0, defaultVisible: true, toggleable: false },
  { id: 'routes', label: 'Routes', order: 4, defaultVisible: true, toggleable: true },
];

function makeThrowingComponent(thrownValue: unknown): () => JSX.Element {
  return function ThrowingChild(): JSX.Element {
    throw thrownValue;
  };
}

function createMemoryStorage(initialEntries?: Readonly<Record<string, string>>): StorageLike {
  const store = new Map<string, string>(
    initialEntries !== undefined ? Object.entries(initialEntries) : [],
  );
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

function createStubView(
  engineKind: 'webgl' | 'canvas2d',
  options: { readonly throwOnDispose?: boolean } = {},
): {
  readonly view: GlobeView;
  readonly setViewModel: ReturnType<typeof vi.fn<(vm: GlobeViewModel) => void>>;
  readonly setRenderState: ReturnType<typeof vi.fn<(state: GlobeRenderState) => void>>;
  readonly focusView: ReturnType<typeof vi.fn<(target: CameraState, instant?: boolean) => void>>;
  readonly dispose: ReturnType<typeof vi.fn<() => void>>;
  emitSelect(entity: SelectionEntity | null): void;
  emitHover(entity: SelectionEntity | null): void;
} {
  const dispose = vi.fn<() => void>(() => {
    if (options.throwOnDispose === true) {
      throw new Error('WebGL dispose error on lost context');
    }
  });
  const setViewModel = vi.fn<(vm: GlobeViewModel) => void>();
  const setRenderState = vi.fn<(state: GlobeRenderState) => void>();
  const focusView = vi.fn<(target: CameraState, instant?: boolean) => void>();
  const selectListeners = new Set<(entity: SelectionEntity | null) => void>();
  const hoverListeners = new Set<(entity: SelectionEntity | null) => void>();
  const view: GlobeView = {
    engineKind,
    getOverlays: () => MINIMAL_OVERLAYS,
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
    onRenderActivity: () => () => undefined,
    onStatusMessage: () => () => undefined,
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
  };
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

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('App adversarial dataset loading and cancellation checks', () => {
  it('shows calm error shell with single retry button on ok: false dataset result and recovers on Retry', async () => {
    const webgl = createStubView('webgl');
    let attempt = 0;

    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={() => {
          attempt += 1;
          if (attempt === 1) {
            return Promise.resolve({
              ok: false,
              message: 'ERR_INTERNAL_MANIFEST: /secret/path.json',
            });
          }
          return Promise.resolve({ ok: true, value: DISK_DATASET });
        }}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('btn-retry-world-load')).toBeTruthy();
    });

    expect(screen.getAllByTestId('btn-retry-world-load')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AirlineManager');
    expect(screen.getByRole('contentinfo').textContent.trim()).toBe(getBuildStamp());
    expect(screen.getByTestId('status-banner').textContent).toContain(WORLD_LOAD_ERROR_MESSAGE);
    expect(screen.getByTestId('status-banner').textContent).not.toContain('ERR_INTERNAL_MANIFEST');
    expect(screen.getByRole('main').textContent).toContain(WORLD_UNAVAILABLE_MESSAGE);
    expect(screen.queryByRole('button', { name: 'Dismiss status message' })).toBeNull();

    fireEvent.click(screen.getByTestId('btn-retry-world-load'));

    await waitFor(() => {
      expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Dec 2026');
    });
    expect(screen.queryByTestId('status-banner')).toBeNull();
  });

  it('catches rejected loadDataset promises without leaking raw error details', async () => {
    const { container } = render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={() => Promise.reject(new Error('ERR_RAW_FETCH_FAILURE: socket reset'))}
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('btn-retry-world-load')).toBeTruthy();
    });

    expect(screen.getByTestId('status-banner').textContent).toContain(WORLD_LOAD_ERROR_MESSAGE);
    expect(container.textContent).not.toContain('ERR_RAW_FETCH_FAILURE');
    expect(container.textContent).not.toContain('socket reset');
  });

  it('issues a fresh AbortSignal on Retry after an initial rejection and recovers cleanly', async () => {
    const first = createDeferred<DataResult<LoadedWorldDataset>>();
    const second = createDeferred<DataResult<LoadedWorldDataset>>();
    const signals: (AbortSignal | undefined)[] = [];
    const webgl = createStubView('webgl');

    let callCount = 0;
    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={(options) => {
          signals.push(options?.signal);
          callCount += 1;
          return callCount === 1 ? first.promise : second.promise;
        }}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    expect(callCount).toBe(1);
    expect(signals[0]?.aborted).toBe(false);

    first.reject(new Error('network blip'));
    await waitFor(() => {
      expect(screen.getByTestId('btn-retry-world-load')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('btn-retry-world-load'));
    expect(callCount).toBe(2);
    expect(signals[1]).not.toBe(signals[0]);
    expect(signals[1]?.aborted).toBe(false);

    const freshDataset: LoadedWorldDataset = {
      ...DISK_DATASET,
      scenarioSeed: {
        ...DISK_DATASET.scenarioSeed,
        startYear: 2027,
        startMonthIndex: 0,
      },
    };
    second.resolve({ ok: true, value: freshDataset });

    await waitFor(() => {
      expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Jan 2027');
    });
  });

  it('aborts in-flight dataset load on unmount and ignores late settlement', async () => {
    const deferred = createDeferred<DataResult<LoadedWorldDataset>>();
    let capturedSignal: AbortSignal | undefined;
    const resolverSpy = vi.fn<(input: DemandEngineInput) => DemandEngineResult>(resolveDemandTurn);

    const { unmount } = render(() => (
      <App
        storage={createMemoryStorage()}
        turnResolver={resolverSpy}
        loadDataset={(options) => {
          capturedSignal = options?.signal;
          return deferred.promise;
        }}
      />
    ));

    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);

    deferred.resolve({ ok: true, value: DISK_DATASET });
    await flushMicrotasks();

    expect(resolverSpy).not.toHaveBeenCalled();
  });

  it('catches synchronous throws from loadDataset calmly and recovers on Retry', async () => {
    const webgl = createStubView('webgl');
    let attempt = 0;

    const { container } = render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={() => {
          attempt += 1;
          if (attempt === 1) {
            throw new Error('ERR_SYNC_LOADER_BOOM: internal stack detail');
          }
          return Promise.resolve({ ok: true, value: DISK_DATASET });
        }}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('btn-retry-world-load')).toBeTruthy();
    });

    expect(screen.getByTestId('status-banner').textContent).toContain(WORLD_LOAD_ERROR_MESSAGE);
    expect(container.textContent).not.toContain('ERR_SYNC_LOADER_BOOM');
    expect(container.textContent).not.toContain('internal stack detail');

    fireEvent.click(screen.getByTestId('btn-retry-world-load'));

    await waitFor(() => {
      expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Dec 2026');
    });
    expect(screen.queryByTestId('status-banner')).toBeNull();
  });

  it('ignores late loadDataset rejection after unmount without unhandled errors', async () => {
    const deferred = createDeferred<DataResult<LoadedWorldDataset>>();
    let capturedSignal: AbortSignal | undefined;

    const { unmount } = render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={(options) => {
          capturedSignal = options?.signal;
          return deferred.promise;
        }}
      />
    ));

    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);

    deferred.reject(new Error('late failure after unmount'));
    await flushMicrotasks();
    expect(screen.queryByTestId('status-banner')).toBeNull();
  });
});

describe('App persistence lifecycle and banner precedence checks', () => {
  it('resumes a matching save cleanly without showing a warning banner', async () => {
    const savedState = {
      ...createInitialState(DEFAULT_INITIAL_SEED, {
        datasetVersion: DISK_DATASET.manifest.datasetVersion,
        scenarioId: DISK_DATASET.scenarioSeed.id,
      }),
      turn: 2,
    };
    const storage = createMemoryStorage({ [SAVE_STORAGE_KEY]: serializeSave(savedState) });
    const webgl = createStubView('webgl');

    render(() => (
      <App
        storage={storage}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Feb 2027');
    });
    expect(screen.queryByTestId('status-banner')).toBeNull();
  });

  it('resumes save on datasetVersion mismatch and shows a dismissible warning banner', async () => {
    const savedState = {
      ...createInitialState(DEFAULT_INITIAL_SEED, {
        datasetVersion: 'old-dataset-version',
        scenarioId: DISK_DATASET.scenarioSeed.id,
      }),
      turn: 3,
    };
    const storage = createMemoryStorage({ [SAVE_STORAGE_KEY]: serializeSave(savedState) });
    const webgl = createStubView('webgl');

    render(() => (
      <App
        storage={storage}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Mar 2027');
    });
    expect(screen.getByTestId('status-banner').textContent).toContain(
      DATASET_VERSION_MISMATCH_MESSAGE,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss status message' }));
    expect(screen.queryByTestId('status-banner')).toBeNull();
  });

  it('starts a fresh campaign on scenarioId mismatch with a dismissible warning banner', async () => {
    const savedState = {
      ...createInitialState(DEFAULT_INITIAL_SEED, {
        datasetVersion: DISK_DATASET.manifest.datasetVersion,
        scenarioId: 'other-scenario',
      }),
      turn: 5,
    };
    const storage = createMemoryStorage({ [SAVE_STORAGE_KEY]: serializeSave(savedState) });
    const webgl = createStubView('webgl');

    render(() => (
      <App
        storage={storage}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Dec 2026');
    });
    expect(screen.getByTestId('status-banner').textContent).toContain(SCENARIO_MISMATCH_MESSAGE);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss status message' }));
    expect(screen.queryByTestId('status-banner')).toBeNull();
  });

  it('falls back to fresh campaign with a warning banner when storage contains corrupt JSON', async () => {
    const storage = createMemoryStorage({ [SAVE_STORAGE_KEY]: '{not valid json' });
    const webgl = createStubView('webgl');

    render(() => (
      <App
        storage={storage}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Dec 2026');
    });
    expect(screen.getByTestId('status-banner').getAttribute('role')).toBe('status');
    expect(screen.getByTestId('status-banner').textContent).toContain('could not be read');
  });

  it('falls back to fresh campaign with a warning banner when storage getItem throws', async () => {
    const brokenStorage: StorageLike = {
      getItem: () => {
        throw new Error('storage blocked');
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    const webgl = createStubView('webgl');

    render(() => (
      <App
        storage={brokenStorage}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Dec 2026');
    });
    expect(screen.getByTestId('status-banner').textContent).toContain(
      'Unable to load your saved game',
    );
  });

  it('persists updated state on Next Turn and keeps the advanced turn if saveGame fails', async () => {
    const storage = createMemoryStorage();
    const webgl = createStubView('webgl');

    render(() => (
      <App
        storage={storage}
        initialSeed={42}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    fireEvent.click(screen.getByTestId('btn-next-turn'));
    const loaded = loadSave(storage);
    expect(loaded.ok).toBe(true);
    if (loaded.ok && loaded.state !== null) {
      expect(loaded.state.seed).toBe(42);
      expect(loaded.state.turn).toBe(1);
      expect(loaded.state.datasetVersion).toBe(DISK_DATASET.manifest.datasetVersion);
      expect(loaded.state.scenarioId).toBe(DISK_DATASET.scenarioSeed.id);
    }

    cleanup();

    const failingSaveStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        const quotaError = new Error('quota');
        quotaError.name = 'QuotaExceededError';
        throw quotaError;
      },
      removeItem: () => undefined,
    };

    render(() => (
      <App
        storage={failingSaveStorage}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    fireEvent.click(screen.getByTestId('btn-next-turn'));
    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Jan 2027');
    expect(screen.getByTestId('status-banner').textContent).toContain('browser storage is full');
  }, 15_000);

  it('enforces strict banner precedence: turnError > viewportBanner > persistenceNotice', async () => {
    const savedState = createInitialState(DEFAULT_INITIAL_SEED, {
      datasetVersion: 'old-version',
      scenarioId: DISK_DATASET.scenarioSeed.id,
    });
    const storage = createMemoryStorage({ [SAVE_STORAGE_KEY]: serializeSave(savedState) });
    const canvas2d = createStubView('canvas2d');
    let failTurn = false;

    render(() => (
      <App
        storage={storage}
        loadDataset={createResolvedDiskLoader()}
        turnResolver={(input) => {
          if (failTurn) {
            return { ok: false, message: 'turn failed' };
          }
          return resolveDemandTurn(input);
        }}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({ ok: false, reason: 'webgl-unavailable' }),
          })
        }
        loadCanvas2DGlobe={() =>
          Promise.resolve({
            createCanvas2DGlobe: () => canvas2d.view,
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('canvas2d');
    });

    expect(screen.getByTestId('status-banner').textContent).toContain(CANVAS2D_FALLBACK_MESSAGE);

    failTurn = true;
    fireEvent.click(screen.getByTestId('btn-next-turn'));
    expect(screen.getByTestId('status-banner').textContent).toContain(TURN_ERROR_MESSAGE);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss status message' }));
    expect(screen.getByTestId('status-banner').textContent).toContain(CANVAS2D_FALLBACK_MESSAGE);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss status message' }));
    expect(screen.getByTestId('status-banner').textContent).toContain(
      DATASET_VERSION_MISMATCH_MESSAGE,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss status message' }));
    expect(screen.queryByTestId('status-banner')).toBeNull();
  });

  it('calls storage.getItem once on ready load, hydrates turn 3 viewModel and KPIs immediately, and skips saveGame when Next Turn fails', async () => {
    const savedState = {
      ...createInitialState(DEFAULT_INITIAL_SEED, {
        datasetVersion: DISK_DATASET.manifest.datasetVersion,
        scenarioId: DISK_DATASET.scenarioSeed.id,
      }),
      turn: 3,
    };
    const backing = new Map<string, string>([[SAVE_STORAGE_KEY, serializeSave(savedState)]]);
    const getItemSpy = vi.fn<(key: string) => string | null>((key) => backing.get(key) ?? null);
    const setItemSpy = vi.fn<(key: string, value: string) => void>((key, value) => {
      backing.set(key, value);
    });
    const storage: StorageLike = {
      getItem: getItemSpy,
      setItem: setItemSpy,
      removeItem: (key) => {
        backing.delete(key);
      },
    };
    const webgl = createStubView('webgl');
    let failTurn = false;

    const turn3World = resolveEffectiveWorld(
      DISK_DATASET.worldSeed,
      DISK_DATASET.scenarioSeed,
      EMPTY_WORLD_DELTA,
      3,
    );
    const turn3Demand = resolveDemandTurn(turn3World.demandInput);
    expect(turn3Demand.ok).toBe(true);
    if (!turn3Demand.ok) {
      return;
    }
    const turn3Revenue = turn3Demand.snapshot.flightCabins
      .filter((entry) => entry.airlineId === turn3World.playerAirlineId)
      .reduce((sum, entry) => sum + entry.revenue, 0);
    const turn3Boarded = turn3Demand.snapshot.flightCabins
      .filter((entry) => entry.airlineId === turn3World.playerAirlineId)
      .reduce((sum, entry) => sum + entry.passengersBoarded, 0);

    let loadAttempt = 0;
    render(() => (
      <App
        storage={storage}
        loadDataset={() => {
          loadAttempt += 1;
          if (loadAttempt === 1) {
            return Promise.resolve({ ok: false, message: 'temporary failure' });
          }
          return Promise.resolve({ ok: true, value: DISK_DATASET });
        }}
        turnResolver={(input) => {
          if (failTurn) {
            return { ok: false, message: 'failed next turn' };
          }
          return resolveDemandTurn(input);
        }}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('btn-retry-world-load')).toBeTruthy();
    });
    expect(getItemSpy).toHaveBeenCalledTimes(0);

    fireEvent.click(screen.getByTestId('btn-retry-world-load'));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    expect(getItemSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Mar 2027');
    expect(screen.getByTestId('kpi-revenue-value').textContent).toBe(formatMillions(turn3Revenue));
    expect(screen.getByTestId('kpi-pax-value').textContent).toBe(formatInteger(turn3Boarded));
    expect(webgl.setViewModel.mock.calls.at(-1)?.[0].turnNumber).toBe(3);

    failTurn = true;
    fireEvent.click(screen.getByTestId('btn-next-turn'));
    expect(screen.getByTestId('status-banner').textContent).toContain(TURN_ERROR_MESSAGE);
    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Mar 2027');
    expect(setItemSpy).toHaveBeenCalledTimes(0);
  });

  it('recovers cleanly on Next Turn after an initial turn resolver failure while preserving banner precedence over persistenceNotice', async () => {
    const savedState = createInitialState(DEFAULT_INITIAL_SEED, {
      datasetVersion: 'legacy-dataset-version',
      scenarioId: DISK_DATASET.scenarioSeed.id,
    });
    const storage = createMemoryStorage({ [SAVE_STORAGE_KEY]: serializeSave(savedState) });
    const webgl = createStubView('webgl');
    let failTurn = true;

    render(() => (
      <App
        storage={storage}
        loadDataset={createResolvedDiskLoader()}
        turnResolver={(input) => {
          if (failTurn) {
            return { ok: false, message: 'initial boot error' };
          }
          return resolveDemandTurn(input);
        }}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    expect(screen.getByTestId('status-banner').textContent).toContain(TURN_ERROR_MESSAGE);
    expect(screen.getByTestId('kpi-pax-value').textContent).toBe('0');

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss status message' }));
    expect(screen.getByTestId('status-banner').textContent).toContain(
      DATASET_VERSION_MISMATCH_MESSAGE,
    );

    failTurn = false;
    fireEvent.click(screen.getByTestId('btn-next-turn'));
    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Jan 2027');
    expect(webgl.setViewModel.mock.calls.at(-1)?.[0].turnNumber).toBe(1);
  });

  it('uses btn-retry-viewport as StatusBanner default retryTestId and honors custom retryTestId', () => {
    const onRetry = vi.fn();
    const { unmount } = render(() => (
      <StatusBanner message="Viewport warning" tone="error" onRetry={onRetry} />
    ));

    const defaultRetryBtn = screen.getByTestId('btn-retry-viewport');
    fireEvent.click(defaultRetryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
    unmount();

    render(() => (
      <StatusBanner
        message="World load error"
        tone="error"
        retryTestId="btn-retry-world-load"
        onRetry={onRetry}
      />
    ));
    const customRetryBtn = screen.getByTestId('btn-retry-world-load');
    fireEvent.click(customRetryBtn);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
});

describe('App adversarial turn and viewport resilience checks', () => {
  it('preserves turn number and last valid snapshot when Next Turn returns ok: false, and clears on recovery', async () => {
    const webgl = createStubView('webgl');
    let failNext = false;
    const resolver = vi.fn<(input: DemandEngineInput) => DemandEngineResult>((input) => {
      if (failNext) {
        return { ok: false, message: 'synthetic failure' };
      }
      return resolveDemandTurn(input);
    });

    const initialWorld = resolveEffectiveWorld(
      DISK_DATASET.worldSeed,
      DISK_DATASET.scenarioSeed,
      EMPTY_WORLD_DELTA,
      0,
    );
    const initialResult = resolveDemandTurn(initialWorld.demandInput);
    expect(initialResult.ok).toBe(true);
    if (!initialResult.ok) {
      return;
    }
    const initialPax = initialResult.snapshot.flightCabins
      .filter((entry) => entry.airlineId === initialWorld.playerAirlineId)
      .reduce((sum, entry) => sum + entry.passengersBoarded, 0);

    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        turnResolver={resolver}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    failNext = true;
    fireEvent.click(screen.getByTestId('btn-next-turn'));

    expect(screen.getByTestId('status-banner').textContent).toContain(TURN_ERROR_MESSAGE);
    expect(screen.getByTestId('kpi-turn').textContent).toContain('Dec 2026');
    expect(screen.getByTestId('kpi-pax').textContent).toContain(formatInteger(initialPax));

    failNext = false;
    fireEvent.click(screen.getByTestId('btn-next-turn'));
    expect(screen.queryByTestId('status-banner')).toBeNull();
    expect(screen.getByTestId('kpi-turn').textContent).toContain('Jan 2027');
  });

  it('handles initial turn ok: false gracefully without crashing', async () => {
    const webgl = createStubView('webgl');
    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        turnResolver={() => ({ ok: false, message: 'boot failure' })}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('status-banner').textContent).toContain(TURN_ERROR_MESSAGE);
    });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AirlineManager');
    expect(screen.getByTestId('kpi-pax').textContent).toContain('0');
  });

  it('falls back cleanly to Canvas2D when mountWebGLGlobe returns webgl-unavailable', async () => {
    const canvas2d = createStubView('canvas2d');
    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({ ok: false, reason: 'webgl-unavailable' }),
          })
        }
        loadCanvas2DGlobe={() =>
          Promise.resolve({
            createCanvas2DGlobe: () => canvas2d.view,
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('canvas2d');
    });
    expect(screen.getByTestId('status-banner').textContent).toContain(CANVAS2D_FALLBACK_MESSAGE);
  });

  it('falls back cleanly to Canvas2D when mountWebGLGlobe throws', async () => {
    const canvas2d = createStubView('canvas2d');
    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => {
              throw new Error('WebGL driver error');
            },
          })
        }
        loadCanvas2DGlobe={() =>
          Promise.resolve({
            createCanvas2DGlobe: () => canvas2d.view,
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('canvas2d');
    });
    expect(screen.getByTestId('status-banner').textContent).toContain(CANVAS2D_FALLBACK_MESSAGE);
  });

  it('disposes WebGL and falls back to Canvas2D on webglcontextlost', async () => {
    const webgl = createStubView('webgl');
    const canvas2d = createStubView('canvas2d');
    let contextLostHandler: (() => void) | undefined;

    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: (cb) => {
                contextLostHandler = cb;
                return () => {
                  contextLostHandler = undefined;
                };
              },
            }),
          })
        }
        loadCanvas2DGlobe={() =>
          Promise.resolve({
            createCanvas2DGlobe: () => canvas2d.view,
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    contextLostHandler?.();

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('canvas2d');
    });
    expect(webgl.dispose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('status-banner').textContent).toContain(CANVAS2D_FALLBACK_MESSAGE);
  });

  it('shows calm chunk-load error with Retry and recovers when chunk loads on retry', async () => {
    const webgl = createStubView('webgl');
    let attempt = 0;

    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() => {
          attempt += 1;
          if (attempt === 1) {
            return Promise.reject(new Error('network chunk failed'));
          }
          return Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          });
        }}
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('btn-retry-viewport')).toBeTruthy();
    });
    expect(screen.getByTestId('status-banner').textContent).toContain(CHUNK_LOAD_ERROR_MESSAGE);

    fireEvent.click(screen.getByTestId('btn-retry-viewport'));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });
    expect(screen.queryByTestId('status-banner')).toBeNull();
  });

  it('does not mount a late-resolving WebGL module after unmount', async () => {
    const deferred = createDeferred<{
      mountWebGLGlobe: () => {
        readonly ok: true;
        readonly view: GlobeView;
        readonly onContextLost: (cb: () => void) => () => void;
      };
    }>();
    const mountSpy = vi.fn();
    const webgl = createStubView('webgl');

    const { unmount } = render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() => deferred.promise}
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Dec 2026');
    });

    unmount();

    deferred.resolve({
      mountWebGLGlobe: () => {
        mountSpy();
        return {
          ok: true,
          view: webgl.view,
          onContextLost: () => () => undefined,
        };
      },
    });
    await flushMicrotasks();

    expect(mountSpy).not.toHaveBeenCalled();
  });

  it('renders and clears non-blocking hover tooltip from view events', async () => {
    const webgl = createStubView('webgl');
    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    webgl.emitHover({ type: 'airport', id: 'GRU' });
    expect(screen.getByTestId('hover-tooltip').textContent).toContain('GRU');

    webgl.emitHover(null);
    expect(screen.queryByTestId('hover-tooltip')).toBeNull();
  });

  it('syncs updated turn ViewModel, overlay visibility, and filters immediately onto Canvas2D after mid-session webglcontextlost', async () => {
    const webgl = createStubView('webgl');
    const canvas2d = createStubView('canvas2d');
    let contextLostHandler: (() => void) | undefined;

    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: (cb) => {
                contextLostHandler = cb;
                return () => {
                  contextLostHandler = undefined;
                };
              },
            }),
          })
        }
        loadCanvas2DGlobe={() =>
          Promise.resolve({
            createCanvas2DGlobe: () => canvas2d.view,
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    fireEvent.click(screen.getByTestId('btn-next-turn'));
    fireEvent.click(screen.getByTestId('overlay-toggle-routes'));
    fireEvent.change(screen.getByTestId('filter-airline'), { target: { value: 'meridian' } });
    fireEvent.change(screen.getByTestId('filter-cabin'), { target: { value: 'business' } });

    contextLostHandler?.();

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('canvas2d');
    });

    expect(canvas2d.setViewModel).toHaveBeenCalled();
    const receivedVm = canvas2d.setViewModel.mock.calls.at(-1)?.[0];
    expect(receivedVm?.turnNumber).toBe(1);

    expect(canvas2d.setRenderState).toHaveBeenCalled();
    const receivedState = canvas2d.setRenderState.mock.calls.at(-1)?.[0];
    expect(receivedState?.visibility['routes']).toBe(false);
    expect(receivedState?.filters.airlineId).toBe('meridian');
    expect(receivedState?.filters.cabinClass).toBe('business');
  });

  it('still falls back to Canvas2D and clears hover tooltip if WebGL dispose throws during webglcontextlost', async () => {
    const webgl = createStubView('webgl', { throwOnDispose: true });
    const canvas2d = createStubView('canvas2d');
    let contextLostHandler: (() => void) | undefined;

    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: (cb) => {
                contextLostHandler = cb;
                return () => {
                  contextLostHandler = undefined;
                };
              },
            }),
          })
        }
        loadCanvas2DGlobe={() =>
          Promise.resolve({
            createCanvas2DGlobe: () => canvas2d.view,
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    webgl.emitHover({ type: 'airport', id: 'GRU' });
    expect(screen.getByTestId('hover-tooltip')).toBeTruthy();

    expect(() => {
      contextLostHandler?.();
    }).not.toThrow();

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('canvas2d');
    });
    expect(screen.queryByTestId('hover-tooltip')).toBeNull();
    expect(screen.getByTestId('status-banner').textContent).toContain(CANVAS2D_FALLBACK_MESSAGE);
  });

  it('does not mount Canvas2D if unmounted while fallback chunk is still loading', async () => {
    const deferredCanvas2D = createDeferred<{
      readonly createCanvas2DGlobe: (hostElement: HTMLElement) => GlobeView;
    }>();
    const createCanvasSpy = vi.fn();
    const canvas2d = createStubView('canvas2d');

    const { unmount } = render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({ ok: false, reason: 'webgl-unavailable' }),
          })
        }
        loadCanvas2DGlobe={() => deferredCanvas2D.promise}
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('status-banner').textContent).toContain(CANVAS2D_FALLBACK_MESSAGE);
    });

    unmount();

    deferredCanvas2D.resolve({
      createCanvas2DGlobe: () => {
        createCanvasSpy();
        return canvas2d.view;
      },
    });
    await flushMicrotasks();

    expect(createCanvasSpy).not.toHaveBeenCalled();
  });

  it('handles missing cabin slice cleanly in Route Inspector and supports Airport filter/sibling/endpoint navigation', async () => {
    const webgl = createStubView('webgl');
    const world = resolveEffectiveWorld(
      DISK_DATASET.worldSeed,
      DISK_DATASET.scenarioSeed,
      EMPTY_WORLD_DELTA,
      0,
    );
    const turn0 = resolveDemandTurn(world.demandInput);
    expect(turn0.ok).toBe(true);
    if (!turn0.ok) {
      return;
    }
    const vm = buildGlobeViewModel(world, turn0.snapshot, 0);
    const routeWithoutFirst = vm.routes.find((route) => route.cabins.first === undefined);
    expect(routeWithoutFirst).toBeDefined();
    if (routeWithoutFirst === undefined) {
      return;
    }

    render(() => (
      <App
        storage={createMemoryStorage()}
        loadDataset={createResolvedDiskLoader()}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });

    webgl.emitSelect({ type: 'route', id: routeWithoutFirst.id });
    fireEvent.change(screen.getByTestId('filter-cabin'), { target: { value: 'first' } });

    const inspector = screen.getByTestId('inspector-drawer');
    expect(screen.getByTestId('inspector-hidden-notice').textContent).toBe(
      HIDDEN_BY_FILTERS_NOTICE,
    );
    expect(inspector.textContent).toContain(NO_SERVICE_IN_CABIN_NOTICE);
    expect(inspector.textContent).not.toContain('Seats Offered');

    fireEvent.click(within(inspector).getByRole('button', { name: 'Focus' }));
    expect(webgl.focusView).toHaveBeenCalled();

    const minJumpButton = within(inspector).getByRole('button', {
      name: `Inspect airport ${routeWithoutFirst.minAirportId}`,
    });
    expect(minJumpButton.textContent).toBe(routeWithoutFirst.minAirportId);
    fireEvent.click(minJumpButton);
    expect(inspector.textContent).toContain(routeWithoutFirst.minAirportId);

    webgl.emitSelect({ type: 'airport', id: 'GRU' });
    fireEvent.change(screen.getByTestId('filter-airline'), { target: { value: 'meridian' } });
    const catchmentsSection = within(inspector)
      .getByRole('heading', { name: 'Ground Catchments' })
      .closest('section');
    expect(catchmentsSection).not.toBeNull();
    expect(catchmentsSection?.textContent).toContain('Meridian Air');
    expect(catchmentsSection?.textContent).not.toContain('EuroWing');

    fireEvent.click(within(inspector).getByRole('button', { name: 'CGH' }));
    expect(inspector.textContent).toContain('CGH');
    expect(webgl.focusView).toHaveBeenCalled();
  });
});

describe('AppErrorBoundary adversarial checks', () => {
  it('catches an Error with stack trace and internal code without leaking details to DOM', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReload = vi.fn();
    const errorWithStack = new Error('ERR_INTERNAL_500: database handle exhausted');
    errorWithStack.stack =
      'Error: ERR_INTERNAL_500: database handle exhausted\n    at secretFrame (file:///internal/engine.ts:99:13)';
    const CrashingWithError = makeThrowingComponent(errorWithStack);

    try {
      const { container } = render(() => (
        <AppErrorBoundary onReload={onReload}>
          <CrashingWithError />
        </AppErrorBoundary>
      ));

      const main = screen.getByRole('main');
      const alert = screen.getByRole('alert');
      expect(main.contains(alert)).toBe(true);

      const expectedCopy =
        'Something went wrong while loading AirlineManager. Reload the page to try again.';
      expect(screen.getByText(expectedCopy).textContent.trim()).toBe(expectedCopy);

      const reloadButton = screen.getByRole('button', { name: 'Reload' });
      expect(reloadButton.getAttribute('type')).toBe('button');
      expect(reloadButton.textContent.trim()).toBe('Reload');

      const domText = container.textContent;
      const domHtml = container.innerHTML;
      for (const forbidden of [
        'ERR_INTERNAL_500',
        'database handle exhausted',
        'secretFrame',
        'internal/engine.ts',
        'Error:',
        'ThrowingChild',
      ]) {
        expect(domText).not.toContain(forbidden);
        expect(domHtml).not.toContain(forbidden);
      }

      fireEvent.click(reloadButton);
      fireEvent.click(reloadButton);
      expect(onReload).toHaveBeenCalledTimes(2);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('catches non-Error thrown strings without leaking the payload', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReload = vi.fn();
    const CrashingWithString = makeThrowingComponent('ERR_PANIC_STRING_777: raw secret trace');

    try {
      const { container } = render(() => (
        <AppErrorBoundary onReload={onReload}>
          <CrashingWithString />
        </AppErrorBoundary>
      ));

      expect(screen.getByRole('alert')).toBeTruthy();
      expect(
        screen.getByText(
          'Something went wrong while loading AirlineManager. Reload the page to try again.',
        ),
      ).toBeTruthy();

      const domText = container.textContent;
      const domHtml = container.innerHTML;
      expect(domText).not.toContain('ERR_PANIC_STRING_777');
      expect(domText).not.toContain('raw secret trace');
      expect(domHtml).not.toContain('ERR_PANIC_STRING_777');

      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      expect(onReload).toHaveBeenCalledTimes(1);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('catches non-Error thrown plain objects and primitives without leaking keys or values', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReload = vi.fn();
    const CrashingWithObject = makeThrowingComponent({
      code: 'ERR_OBJ_901',
      detail: 'internal_secret_payload',
      stack: 'at hiddenStackFrame:1:1',
    });

    try {
      const { container } = render(() => (
        <AppErrorBoundary onReload={onReload}>
          <CrashingWithObject />
        </AppErrorBoundary>
      ));

      expect(screen.getByRole('alert')).toBeTruthy();
      expect(
        screen.getByText(
          'Something went wrong while loading AirlineManager. Reload the page to try again.',
        ),
      ).toBeTruthy();

      const domText = container.textContent;
      const domHtml = container.innerHTML;
      for (const forbidden of [
        'ERR_OBJ_901',
        'internal_secret_payload',
        'hiddenStackFrame',
        '[object Object]',
      ]) {
        expect(domText).not.toContain(forbidden);
        expect(domHtml).not.toContain(forbidden);
      }

      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      expect(onReload).toHaveBeenCalledTimes(1);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});

describe('buildInfo adversarial checks', () => {
  it('formats dev and 7-char lowercase hex SHAs cleanly with middle dot separator', () => {
    expect(formatBuildStamp('0.1.0', 'dev')).toBe('Build v0.1.0 \u00b7 dev');
    expect(formatBuildStamp('0.1.0', '0000000')).toBe('Build v0.1.0 \u00b7 0000000');
    expect(formatBuildStamp('0.1.0', 'abcdef1')).toBe('Build v0.1.0 \u00b7 abcdef1');
    expect(formatBuildStamp('10.20.30', 'fffffff')).toBe('Build v10.20.30 \u00b7 fffffff');
  });

  it('handles edge-case version prefixes and whitespace safely', () => {
    expect(formatBuildStamp('V2.4.6', 'dev')).toBe('Build v2.4.6 \u00b7 dev');
    expect(formatBuildStamp('v', '   ')).toBe('Build v0.0.0 \u00b7 dev');
    expect(formatBuildStamp('   ', '9a8b7c6')).toBe('Build v0.0.0 \u00b7 9a8b7c6');
  });

  it('returns the formatted injected build globals from getBuildStamp', () => {
    expect(getBuildStamp()).toBe(formatBuildStamp(__APP_VERSION__, __GIT_SHA__));
    expect(getBuildStamp()).toMatch(/^Build v\d+\.\d+\.\d+ \u00b7 ([0-9a-f]{7}|dev)$/);
  });
});

function makeCabinSlice(
  cabin: CabinSliceVM['cabin'],
  seats: number,
  boarded: number,
  revenue: number,
  spill: number,
): CabinSliceVM {
  return {
    cabin,
    seatsOffered: seats,
    passengersBoarded: boarded,
    localPassengers: boarded,
    connectingPassengers: 0,
    roundTripPassengers: boarded,
    oneWayPassengers: 0,
    passengersBySegment: {
      budget: boarded,
      leisure: 0,
      business: 0,
      first: 0,
    },
    loadFactor: seats > 0 ? boarded / seats : 0,
    revenue,
    spilledDemand: spill,
    colorHex: spill > 0 ? 0xf43f5e : 0x38bdf8,
  };
}

function makeLeg(
  originAirportId: string,
  destinationAirportId: string,
  cabins: Readonly<Partial<Record<CabinSliceVM['cabin'], CabinSliceVM>>>,
  cabinMask: number,
): RouteLegVM {
  let seatsOffered = 0;
  let passengersBoarded = 0;
  let revenue = 0;
  let spilledDemand = 0;
  for (const slice of Object.values(cabins)) {
    seatsOffered += slice.seatsOffered;
    passengersBoarded += slice.passengersBoarded;
    revenue += slice.revenue;
    spilledDemand += slice.spilledDemand;
  }
  return {
    originAirportId,
    destinationAirportId,
    flightEdgeIds: [`edge-${originAirportId}-${destinationAirportId}`],
    cabinMask,
    seatsOffered,
    passengersBoarded,
    localPassengers: passengersBoarded,
    connectingPassengers: 0,
    roundTripPassengers: passengersBoarded,
    oneWayPassengers: 0,
    passengersBySegment: {
      budget: passengersBoarded,
      leisure: 0,
      business: 0,
      first: 0,
    },
    loadFactor: seatsOffered > 0 ? passengersBoarded / seatsOffered : 0,
    revenue,
    spilledDemand,
    colorHex: spilledDemand > 0 ? 0xf43f5e : 0x38bdf8,
    cabins,
  };
}

function makeCorridor(
  airlineId: string,
  airlineName: string,
  minAirportId: string,
  maxAirportId: string,
  forwardLeg: RouteLegVM | null,
  reverseLeg: RouteLegVM | null,
): RouteCorridorVM {
  const present: RouteLegVM[] = [];
  if (forwardLeg !== null) {
    present.push(forwardLeg);
  }
  if (reverseLeg !== null) {
    present.push(reverseLeg);
  }
  const seatsOffered = present.reduce((sum, leg) => sum + leg.seatsOffered, 0);
  const passengersBoarded = present.reduce((sum, leg) => sum + leg.passengersBoarded, 0);
  const revenue = present.reduce((sum, leg) => sum + leg.revenue, 0);
  const spilledDemand = present.reduce((sum, leg) => sum + leg.spilledDemand, 0);
  const loadFactor = present.reduce((max, leg) => Math.max(max, leg.loadFactor), 0);
  const cabinMask = present.reduce((mask, leg) => mask | leg.cabinMask, 0);
  const cabins: Partial<Record<CabinSliceVM['cabin'], CabinSliceVM>> = {};
  for (const leg of present) {
    for (const slice of Object.values(leg.cabins)) {
      const cabinKey = slice.cabin;
      const existing = cabins[cabinKey];
      if (existing === undefined) {
        cabins[cabinKey] = slice;
      } else {
        cabins[cabinKey] = {
          ...existing,
          seatsOffered: existing.seatsOffered + slice.seatsOffered,
          passengersBoarded: existing.passengersBoarded + slice.passengersBoarded,
          localPassengers: existing.localPassengers + slice.localPassengers,
          roundTripPassengers: existing.roundTripPassengers + slice.roundTripPassengers,
          passengersBySegment: {
            budget: existing.passengersBySegment.budget + slice.passengersBySegment.budget,
            leisure: 0,
            business: 0,
            first: 0,
          },
          loadFactor: Math.max(existing.loadFactor, slice.loadFactor),
          revenue: existing.revenue + slice.revenue,
          spilledDemand: existing.spilledDemand + slice.spilledDemand,
        };
      }
    }
  }
  return {
    id: `${airlineId}|${minAirportId}|${maxAirportId}`,
    airlineId,
    airlineName,
    minAirportId,
    maxAirportId,
    startUnit: { x: 1, y: 0, z: 0 },
    endUnit: { x: 0, y: 1, z: 0 },
    distanceKm: 1200,
    angularSeparationRad: 0.2,
    archHeight: 0.02,
    apexRadius: 1.03,
    laneRank: 0,
    forwardLeg,
    reverseLeg,
    cabinMask,
    seatsOffered,
    passengersBoarded,
    localPassengers: passengersBoarded,
    connectingPassengers: 0,
    roundTripPassengers: passengersBoarded,
    oneWayPassengers: 0,
    passengersBySegment: {
      budget: passengersBoarded,
      leisure: 0,
      business: 0,
      first: 0,
    },
    loadFactor,
    revenue,
    spilledDemand,
    colorHex: spilledDemand > 0 ? 0xf43f5e : 0x38bdf8,
    cabins,
  };
}

function makeAirport(id: string, name: string, routeCount: number): AirportNodeVM {
  return {
    id,
    name,
    city: name,
    countryCode: 'ZZ',
    lat: 0,
    lon: 0,
    unitPos: { x: 1, y: 0, z: 0 },
    regionIds: [],
    isPureAirsideHub: true,
    boardedTotal: 1000,
    spilledTotal: 50,
    routeCount,
    airlineIds: ['alpha', 'beta'],
  };
}

function createSyntheticCorridorViewModel(): GlobeViewModel {
  const airports = [
    makeAirport('AAA', 'Alpha Hub', 3),
    makeAirport('BBB', 'Bravo Hub', 1),
    makeAirport('CCC', 'Charlie Hub', 2),
  ];
  const asymmetricTwoWay = makeCorridor(
    'alpha',
    'Alpha Air',
    'AAA',
    'CCC',
    makeLeg(
      'AAA',
      'CCC',
      {
        economy: makeCabinSlice('economy', 1000, 900, 90_000, 50),
        business: makeCabinSlice('business', 200, 150, 60_000, 0),
      },
      5,
    ),
    makeLeg(
      'CCC',
      'AAA',
      {
        economy: makeCabinSlice('economy', 800, 400, 40_000, 0),
      },
      1,
    ),
  );
  const oneWayReverse = makeCorridor(
    'beta',
    'Beta Jet',
    'AAA',
    'CCC',
    null,
    makeLeg(
      'CCC',
      'AAA',
      {
        economy: makeCabinSlice('economy', 500, 500, 50_000, 25),
      },
      1,
    ),
  );
  const oneWayForward = makeCorridor(
    'alpha',
    'Alpha Air',
    'AAA',
    'BBB',
    makeLeg(
      'AAA',
      'BBB',
      {
        economy: makeCabinSlice('economy', 600, 300, 30_000, 0),
      },
      1,
    ),
    null,
  );
  const routes = [asymmetricTwoWay, oneWayReverse, oneWayForward];
  const airportsById = Object.fromEntries(airports.map((a) => [a.id, a]));
  const routesById = Object.fromEntries(routes.map((r) => [r.id, r]));

  return {
    turnNumber: 0,
    airports,
    airportsById,
    routes,
    routesById,
    odChords: [],
    allOdChords: [],
    odChordsByRegion: {},
    bridges: [],
    regionsById: {},
    airlineIds: ['alpha', 'beta'],
    airlinesById: {
      alpha: { id: 'alpha', name: 'Alpha Air', iataCode: 'AA', colorHex: 0x38bdf8 },
      beta: { id: 'beta', name: 'Beta Jet', iataCode: 'BJ', colorHex: 0xf97316 },
    },
    playerAirlineId: 'alpha',
    playerBoardedTotal: 0,
    playerRevenueTotal: 0,
    playerSpilledTotal: 0,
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
    warnings: [],
  };
}

const DEFAULT_FILTERS: GlobeFilters = {
  airlineId: 'ALL',
  cabinClass: 'ALL',
  spillOnly: false,
  terrainPreset: 'earth',
};

describe('Dual-leg corridor hover tooltip, inspector, and airport overview', () => {
  it('renders two-way, one-way, and missing-cabin hover tooltips with spill suffix', async () => {
    const vm = createSyntheticCorridorViewModel();
    const webgl = createStubView('webgl');

    const { unmount } = render(() => (
      <GlobeViewport
        viewModel={vm}
        renderState={{
          filters: DEFAULT_FILTERS,
          selected: null,
          hovered: null,
          visibility: {},
        }}
        focusRequest={null}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webgl.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(webgl.setViewModel).toHaveBeenCalled();
    });

    webgl.emitHover({ type: 'route', id: 'alpha|AAA|CCC' });
    const tooltip = screen.getByTestId('hover-tooltip');
    expect(tooltip.textContent).toContain('AAA ↔ CCC');
    expect(tooltip.textContent).toContain('Alpha Air');
    expect(tooltip.textContent).toContain('AAA → CCC: 1,050/1,200 · 87.5% · 50 spill');
    expect(tooltip.textContent).toContain('CCC → AAA: 400/800 · 50.0%');
    expect(tooltip.textContent).not.toContain('CCC → AAA: 400/800 · 50.0% ·');

    webgl.emitHover({ type: 'route', id: 'beta|AAA|CCC' });
    expect(tooltip.textContent).toContain('CCC → AAA');
    expect(tooltip.textContent).not.toContain('AAA ↔ CCC');
    expect(tooltip.textContent).toContain('Beta Jet');
    expect(tooltip.textContent).toContain('CCC → AAA: 500/500 · 100.0% · 25 spill');

    unmount();
    cleanup();

    const webglFiltered = createStubView('webgl');
    render(() => (
      <GlobeViewport
        viewModel={vm}
        renderState={{
          filters: { ...DEFAULT_FILTERS, cabinClass: 'business' },
          selected: null,
          hovered: null,
          visibility: {},
        }}
        focusRequest={null}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webglFiltered.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(webglFiltered.setViewModel).toHaveBeenCalled();
    });

    webglFiltered.emitHover({ type: 'route', id: 'alpha|AAA|CCC' });
    const businessTooltip = screen.getByTestId('hover-tooltip');
    expect(businessTooltip.textContent).toContain('AAA → CCC');
    expect(businessTooltip.textContent).toContain('AAA → CCC: 150/200 · 75.0%');
    expect(businessTooltip.textContent).not.toContain('CCC → AAA');

    webglFiltered.emitHover({ type: 'route', id: 'beta|AAA|CCC' });
    expect(businessTooltip.textContent).toContain('CCC → AAA');
    expect(businessTooltip.textContent).toContain(NO_SERVICE_IN_CABIN_NOTICE);

    cleanup();

    const webglNone = createStubView('webgl');
    render(() => (
      <GlobeViewport
        viewModel={vm}
        renderState={{
          filters: { ...DEFAULT_FILTERS, cabinClass: 'first' },
          selected: null,
          hovered: null,
          visibility: {},
        }}
        focusRequest={null}
        loadWebGLGlobe={() =>
          Promise.resolve({
            mountWebGLGlobe: () => ({
              ok: true,
              view: webglNone.view,
              onContextLost: () => () => undefined,
            }),
          })
        }
      />
    ));

    await waitFor(() => {
      expect(webglNone.setViewModel).toHaveBeenCalled();
    });

    webglNone.emitHover({ type: 'route', id: 'alpha|AAA|CCC' });
    expect(screen.getByTestId('hover-tooltip').textContent).toContain('AAA ↔ CCC');
    expect(screen.getByTestId('hover-tooltip').textContent).toContain(NO_SERVICE_IN_CABIN_NOTICE);
  });

  it('renders structural corridor header, One-way badge, per-cabin breakdown, and asymmetric cabin fallback', () => {
    const vm = createSyntheticCorridorViewModel();
    const onSelect = vi.fn();
    const onFocusAirport = vi.fn();
    const onFocusRoute = vi.fn();

    const { unmount } = render(() => (
      <InspectorDrawer
        viewModel={vm}
        filters={DEFAULT_FILTERS}
        selected={{ type: 'route', id: 'alpha|AAA|CCC' }}
        onSelect={onSelect}
        onFocusAirport={onFocusAirport}
        onFocusRoute={onFocusRoute}
      />
    ));

    const inspector = screen.getByTestId('inspector-drawer');
    expect(within(inspector).getByRole('heading', { level: 2 }).textContent).toBe('AAA ↔ CCC');
    expect(inspector.textContent).not.toContain('One-way');

    const forwardCard = screen.getByTestId('corridor-leg-AAA-CCC');
    const byCabinSection = within(forwardCard)
      .getByRole('heading', { name: 'By Cabin' })
      .closest('div');
    expect(byCabinSection).not.toBeNull();
    const byCabinText = byCabinSection?.textContent ?? '';
    expect(byCabinText).toContain('Economy');
    expect(byCabinText).toContain('900/1,000 · 90.0% · $90,000 · 50 spill');
    expect(byCabinText).toContain('Business');
    expect(byCabinText).toContain('150/200 · 75.0% · $60,000');
    expect(byCabinText.indexOf('Economy')).toBeLessThan(byCabinText.indexOf('Business'));

    const reverseCard = screen.getByTestId('corridor-leg-CCC-AAA');
    expect(reverseCard.textContent).toContain('400/800 · 50.0% · $40,000');

    const jumpMin = within(inspector).getByRole('button', { name: 'Inspect airport AAA' });
    const jumpMax = within(inspector).getByRole('button', { name: 'Inspect airport CCC' });
    expect(jumpMin.textContent).toBe('AAA');
    expect(jumpMax.textContent).toBe('CCC');
    fireEvent.click(jumpMax);
    expect(onSelect).toHaveBeenLastCalledWith({ type: 'airport', id: 'CCC' });
    expect(onFocusAirport).toHaveBeenLastCalledWith(vm.airportsById['CCC']);
    unmount();

    const { unmount: unmountAsym } = render(() => (
      <InspectorDrawer
        viewModel={vm}
        filters={{ ...DEFAULT_FILTERS, cabinClass: 'business' }}
        selected={{ type: 'route', id: 'alpha|AAA|CCC' }}
        onSelect={onSelect}
        onFocusAirport={onFocusAirport}
        onFocusRoute={onFocusRoute}
      />
    ));
    const asymInspector = screen.getByTestId('inspector-drawer');
    expect(within(asymInspector).getByRole('heading', { level: 2 }).textContent).toBe('AAA ↔ CCC');
    expect(asymInspector.textContent).not.toContain('By Cabin');
    const asymCard = screen.getByTestId('corridor-leg-AAA-CCC');
    expect(asymCard.textContent).toContain('200');
    expect(asymCard.textContent).toContain('150');
    expect(asymCard.textContent).toContain('75.0%');
    expect(asymCard.textContent).toContain('$60,000');
    expect(screen.queryByTestId('corridor-leg-CCC-AAA')).toBeNull();
    expect(asymInspector.textContent).toContain(`CCC → AAA: ${NO_SERVICE_IN_CABIN_NOTICE}`);
    unmountAsym();

    render(() => (
      <InspectorDrawer
        viewModel={vm}
        filters={DEFAULT_FILTERS}
        selected={{ type: 'route', id: 'beta|AAA|CCC' }}
        onSelect={onSelect}
        onFocusAirport={onFocusAirport}
        onFocusRoute={onFocusRoute}
      />
    ));
    const oneWayInspector = screen.getByTestId('inspector-drawer');
    expect(within(oneWayInspector).getByRole('heading', { level: 2 }).textContent).toBe(
      'CCC → AAA',
    );
    expect(oneWayInspector.textContent).toContain('One-way');
    expect(screen.getByTestId('corridor-leg-CCC-AAA').textContent).toContain('500');
    expect(screen.queryByTestId('corridor-leg-AAA-CCC')).toBeNull();
  });

  it('lists unfiltered Served Connections sorted by partner then airline with relative DEP/ARR orientation', () => {
    const vm = createSyntheticCorridorViewModel();
    const onSelect = vi.fn();

    const { unmount } = render(() => (
      <InspectorDrawer
        viewModel={vm}
        filters={{
          airlineId: 'beta',
          cabinClass: 'first',
          spillOnly: true,
          terrainPreset: 'earth',
        }}
        selected={{ type: 'airport', id: 'AAA' }}
        onSelect={onSelect}
        onFocusAirport={vi.fn()}
        onFocusRoute={vi.fn()}
      />
    ));

    const inspector = screen.getByTestId('inspector-drawer');
    expect(within(inspector).getByRole('heading', { name: 'Served Connections (3)' })).toBeTruthy();
    const listItems = within(inspector).getAllByRole('listitem');
    expect(listItems).toHaveLength(3);
    const firstItem = listItems[0];
    const secondItem = listItems[1];
    const thirdItem = listItems[2];
    expect(firstItem).toBeDefined();
    expect(secondItem).toBeDefined();
    expect(thirdItem).toBeDefined();
    if (firstItem === undefined || secondItem === undefined || thirdItem === undefined) {
      return;
    }
    expect(firstItem.textContent).toContain('BBB');
    expect(firstItem.textContent).toContain('300/600 · 50.0%');
    expect(firstItem.textContent).toContain('—');
    expect(firstItem.textContent.indexOf('300/600 · 50.0%')).toBeLessThan(
      firstItem.textContent.indexOf('—'),
    );

    expect(secondItem.textContent).toContain('CCC');
    expect(secondItem.textContent).toContain('Alpha Air');
    expect(secondItem.textContent).toContain('1,050/1,200 · 87.5%');
    expect(secondItem.textContent).toContain('50 spill');
    expect(secondItem.textContent).toContain('400/800 · 50.0%');
    expect(secondItem.textContent.indexOf('1,050/1,200 · 87.5%')).toBeLessThan(
      secondItem.textContent.indexOf('400/800 · 50.0%'),
    );

    expect(thirdItem.textContent).toContain('CCC');
    expect(thirdItem.textContent).toContain('Beta Jet');
    expect(thirdItem.textContent).toContain('—');
    expect(thirdItem.textContent).toContain('500/500 · 100.0%');
    expect(thirdItem.textContent).toContain('25 spill');
    expect(thirdItem.textContent.indexOf('—')).toBeLessThan(
      thirdItem.textContent.indexOf('500/500 · 100.0%'),
    );

    const rowButton = within(secondItem).getByRole('button');
    fireEvent.click(rowButton);
    expect(onSelect).toHaveBeenLastCalledWith({ type: 'route', id: 'alpha|AAA|CCC' });
    unmount();

    render(() => (
      <InspectorDrawer
        viewModel={vm}
        filters={DEFAULT_FILTERS}
        selected={{ type: 'airport', id: 'CCC' }}
        onSelect={onSelect}
        onFocusAirport={vi.fn()}
        onFocusRoute={vi.fn()}
      />
    ));

    const cccInspector = screen.getByTestId('inspector-drawer');
    expect(
      within(cccInspector).getByRole('heading', { name: 'Served Connections (2)' }),
    ).toBeTruthy();
    const cccItems = within(cccInspector).getAllByRole('listitem');
    const cccFirst = cccItems[0];
    const cccSecond = cccItems[1];
    expect(cccFirst).toBeDefined();
    expect(cccSecond).toBeDefined();
    if (cccFirst === undefined || cccSecond === undefined) {
      return;
    }
    expect(cccFirst.textContent).toContain('Alpha Air');
    const alphaDepIdx = cccFirst.textContent.indexOf('400/800 · 50.0%');
    const alphaArrIdx = cccFirst.textContent.indexOf('1,050/1,200 · 87.5%');
    expect(alphaDepIdx).toBeGreaterThan(-1);
    expect(alphaArrIdx).toBeGreaterThan(alphaDepIdx);

    const betaDepIdx = cccSecond.textContent.indexOf('500/500 · 100.0%');
    const betaArrIdx = cccSecond.textContent.indexOf('—');
    expect(betaDepIdx).toBeGreaterThan(-1);
    expect(betaArrIdx).toBeGreaterThan(betaDepIdx);
  });
});
