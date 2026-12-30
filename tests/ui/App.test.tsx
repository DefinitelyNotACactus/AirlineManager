import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataResult, LoadedWorldDataset } from '@/data';
import {
  EMPTY_WORLD_DELTA,
  resolveDemandTurn,
  resolveEffectiveWorld,
  type ResolvedWorld,
} from '@/engine';
import type { StorageLike } from '@/persistence';
import {
  CAMERA_PRESET_BRAZIL,
  CAMERA_PRESET_GLOBAL,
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
import { formatInteger, formatMillions, formatPercent } from '@/ui/formatters';
import {
  EMPTY_ATTRIBUTIONS_MESSAGE,
  HIDDEN_BY_FILTERS_NOTICE,
  NO_SERVICE_IN_CABIN_NOTICE,
  PREVIEW_TOOLTIP,
  PURE_AIRSIDE_HUB_NOTICE,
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

function getTurnPlayerTotals(turn: number): {
  revenue: number;
  boarded: number;
  resolved: ResolvedWorld;
} {
  const resolved = resolveEffectiveWorld(
    DISK_DATASET.worldSeed,
    DISK_DATASET.scenarioSeed,
    EMPTY_WORLD_DELTA,
    turn,
  );
  const result = resolveDemandTurn(resolved.demandInput);
  if (!result.ok) {
    throw new Error(`Expected turn ${String(turn)} world dataset to resolve cleanly.`);
  }
  let revenue = 0;
  let boarded = 0;
  for (const cabin of result.snapshot.flightCabins) {
    if (cabin.airlineId === resolved.playerAirlineId) {
      revenue += cabin.revenue;
      boarded += cabin.passengersBoarded;
    }
  }
  return { revenue, boarded, resolved };
}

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

  it('renders AirlineManager h1, exclusive build-stamp footer, live KPIs, and tagged preview KPIs', async () => {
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

    const turn0 = getTurnPlayerTotals(0);
    expect(screen.getByTestId('kpi-revenue-value').textContent).toBe(formatMillions(turn0.revenue));
    expect(screen.getByTestId('kpi-pax-value').textContent).toBe(formatInteger(turn0.boarded));
    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Dec 2026');

    expect(harness.setViewModel).toHaveBeenCalled();
    expect(harness.setViewModel.mock.calls.at(-1)?.[0].turnNumber).toBe(0);

    for (const previewTestId of ['kpi-cash', 'kpi-profit-loss', 'kpi-debt', 'kpi-cargo']) {
      const el = screen.getByTestId(previewTestId);
      expect(el.getAttribute('data-preview')).toBe('true');
      expect(el.getAttribute('title')).toBe(PREVIEW_TOOLTIP);
      expect(el.textContent).toContain('Preview');
    }

    expect(screen.getByTestId('render-state').textContent).toBe('Idle · 0 fps');
    expect(screen.getByTestId('render-state').getAttribute('data-render-state')).toBe('idle');

    harness.emitRenderActivity(true);
    expect(screen.getByTestId('render-state').textContent).toBe('Active');
    expect(screen.getByTestId('render-state').getAttribute('data-render-state')).toBe('active');
  });

  it('updates live KPIs, turn date, and 0-based view model turnNumber on Next Turn', async () => {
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

    const turn1 = getTurnPlayerTotals(1);
    fireEvent.click(screen.getByTestId('btn-next-turn'));

    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Jan 2027');
    expect(screen.getByTestId('kpi-revenue-value').textContent).toBe(formatMillions(turn1.revenue));
    expect(screen.getByTestId('kpi-pax-value').textContent).toBe(formatInteger(turn1.boarded));
    expect(harness.setViewModel.mock.calls.at(-1)?.[0].turnNumber).toBe(1);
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

  it('opens all 6 dock preview drawers, attribution popover, and dismisses in strict LIFO Escape order', async () => {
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

    for (const moduleId of ['routes', 'fleet', 'service', 'finance', 'markets', 'alliances']) {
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

    const turn0 = getTurnPlayerTotals(0);
    const turnResult = resolveDemandTurn(turn0.resolved.demandInput);
    expect(turnResult.ok).toBe(true);
    if (!turnResult.ok) {
      return;
    }
    const vm = buildGlobeViewModel(turn0.resolved, turnResult.snapshot, 0);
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
