import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATA_ATTRIBUTIONS } from '@/data/attribution';
import { advanceWorldMonth, WORLD_SNAPSHOT } from '@/data/worldSnapshot';
import { resolveDemandTurn } from '@/engine';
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
import { App } from '@/ui/App';
import { getBuildStamp } from '@/ui/buildInfo';
import { formatInteger, formatMillions, formatPercent } from '@/ui/formatters';
import { HIDDEN_BY_FILTERS_NOTICE, PREVIEW_TOOLTIP, PURE_AIRSIDE_HUB_NOTICE } from '@/ui/hudCopy';

afterEach(cleanup);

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

function getInitialPlayerTotals(): { revenue: number; boarded: number } {
  const result = resolveDemandTurn(advanceWorldMonth(WORLD_SNAPSHOT, 1));
  if (!result.ok) {
    throw new Error('Expected initial world snapshot to resolve cleanly.');
  }
  let revenue = 0;
  let boarded = 0;
  for (const cabin of result.snapshot.flightCabins) {
    if (cabin.airlineId === WORLD_SNAPSHOT.playerAirlineId) {
      revenue += cabin.revenue;
      boarded += cabin.passengersBoarded;
    }
  }
  return { revenue, boarded };
}

function getTurnTwoPlayerTotals(): { revenue: number; boarded: number } {
  const result = resolveDemandTurn(advanceWorldMonth(WORLD_SNAPSHOT, 2));
  if (!result.ok) {
    throw new Error('Expected turn 2 world snapshot to resolve cleanly.');
  }
  let revenue = 0;
  let boarded = 0;
  for (const cabin of result.snapshot.flightCabins) {
    if (cabin.airlineId === WORLD_SNAPSHOT.playerAirlineId) {
      revenue += cabin.revenue;
      boarded += cabin.passengersBoarded;
    }
  }
  return { revenue, boarded };
}

describe('App Globe HUD', () => {
  it('renders AirlineManager h1, exclusive build-stamp footer, live KPIs, and tagged preview KPIs', async () => {
    const harness = createMockGlobeHarness('webgl');
    render(() => (
      <App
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
    expect(within(screen.getByRole('banner')).getByText('Meridian Air')).toBeTruthy();

    const footer = screen.getByRole('contentinfo');
    expect(footer.textContent.trim()).toBe(getBuildStamp());
    expect(footer.textContent.trim()).toMatch(/^Build v\d+\.\d+\.\d+ · ([0-9a-f]{7}|dev)$/);
    expect(footer.querySelectorAll('button')).toHaveLength(0);
    expect(footer.querySelectorAll('a')).toHaveLength(0);

    const turn1 = getInitialPlayerTotals();
    expect(screen.getByTestId('kpi-revenue-value').textContent).toBe(formatMillions(turn1.revenue));
    expect(screen.getByTestId('kpi-pax-value').textContent).toBe(formatInteger(turn1.boarded));
    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Dec 2026');

    for (const previewTestId of ['kpi-cash', 'kpi-profit-loss', 'kpi-debt', 'kpi-cargo']) {
      const el = screen.getByTestId(previewTestId);
      expect(el.getAttribute('data-preview')).toBe('true');
      expect(el.getAttribute('title')).toBe(PREVIEW_TOOLTIP);
      expect(el.textContent).toContain('Preview');
    }

    await waitFor(() => {
      expect(screen.getByTestId('render-engine-kind').textContent).toBe('webgl');
    });
    expect(screen.getByTestId('render-state').textContent).toBe('Idle · 0 fps');
    expect(screen.getByTestId('render-state').getAttribute('data-render-state')).toBe('idle');

    harness.emitRenderActivity(true);
    expect(screen.getByTestId('render-state').textContent).toBe('Active');
    expect(screen.getByTestId('render-state').getAttribute('data-render-state')).toBe('active');
  });

  it('updates live KPIs and turn date on Next Turn', async () => {
    const harness = createMockGlobeHarness('webgl');
    render(() => (
      <App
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

    const turn2 = getTurnTwoPlayerTotals();
    fireEvent.click(screen.getByTestId('btn-next-turn'));

    expect(screen.getByTestId('kpi-turn-value').textContent).toBe('Jan 2027');
    expect(screen.getByTestId('kpi-revenue-value').textContent).toBe(formatMillions(turn2.revenue));
    expect(screen.getByTestId('kpi-pax-value').textContent).toBe(formatInteger(turn2.boarded));
  });

  it('renders dynamic overlay toggles, filters, and camera presets', async () => {
    const harness = createMockGlobeHarness('webgl');
    render(() => (
      <App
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
    expect(popover.textContent).toContain(DATA_ATTRIBUTIONS[0]?.title ?? '');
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

  it('shows Airport Inspector details, pure airside hub notice, route slices, and hidden-by-filter notice', async () => {
    const harness = createMockGlobeHarness('webgl');
    render(() => (
      <App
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
    expect(gruInspector.textContent).toContain('Served Routes');

    harness.emitSelect({ type: 'airport', id: 'DOH' });
    expect(screen.getByTestId('pure-airside-hub-notice').textContent).toBe(PURE_AIRSIDE_HUB_NOTICE);

    const route = WORLD_SNAPSHOT.demandInput.flightEdges.find(
      (edge) => edge.airlineId === 'meridian',
    );
    expect(route).toBeDefined();
    if (route === undefined) {
      return;
    }

    const turnResult = resolveDemandTurn(advanceWorldMonth(WORLD_SNAPSHOT, 1));
    expect(turnResult.ok).toBe(true);
    if (!turnResult.ok) {
      return;
    }
    const routeCabin = turnResult.snapshot.flightCabins.find(
      (entry) => entry.flightEdgeId === route.id && entry.cabin === 'economy',
    );

    harness.emitSelect({ type: 'route', id: route.id });
    const routeInspector = screen.getByTestId('inspector-drawer');
    expect(routeInspector.textContent).toContain(route.originAirportId);
    expect(routeInspector.textContent).toContain(route.destinationAirportId);
    expect(routeInspector.textContent).toContain('Passenger Mix');
    expect(routeInspector.textContent).toContain('By Segment');
    expect(screen.queryByTestId('inspector-hidden-notice')).toBeNull();

    if (routeCabin !== undefined) {
      fireEvent.change(screen.getByTestId('filter-cabin'), { target: { value: 'economy' } });
      expect(routeInspector.textContent).toContain(formatPercent(routeCabin.loadFactor));
      expect(routeInspector.textContent).toContain(formatInteger(routeCabin.localPassengers));
    }

    fireEvent.change(screen.getByTestId('filter-airline'), { target: { value: 'eurowing' } });
    expect(screen.getByTestId('inspector-hidden-notice').textContent).toBe(
      HIDDEN_BY_FILTERS_NOTICE,
    );
  });

  it('renders a custom build stamp inside footer when provided', () => {
    const harness = createMockGlobeHarness('webgl');
    render(() => (
      <App
        buildStamp="Build v0.1.0 · a1b2c3d"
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
  });
});
