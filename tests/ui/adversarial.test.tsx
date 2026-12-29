import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import type { JSX } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { advanceWorldMonth, WORLD_SNAPSHOT } from '@/data/worldSnapshot';
import { resolveDemandTurn, type DemandEngineInput, type DemandEngineResult } from '@/engine';
import type {
  CameraState,
  GlobeRenderState,
  GlobeView,
  GlobeViewModel,
  OverlayDescriptor,
  SelectionEntity,
} from '@/renderer/types';
import { buildGlobeViewModel } from '@/renderer/viewModel';
import { App } from '@/ui/App';
import { AppErrorBoundary } from '@/ui/ErrorBoundary';
import { formatBuildStamp, getBuildStamp } from '@/ui/buildInfo';
import { formatInteger } from '@/ui/formatters';
import {
  CANVAS2D_FALLBACK_MESSAGE,
  CHUNK_LOAD_ERROR_MESSAGE,
  HIDDEN_BY_FILTERS_NOTICE,
  TURN_ERROR_MESSAGE,
} from '@/ui/hudCopy';

afterEach(cleanup);

const MINIMAL_OVERLAYS: readonly OverlayDescriptor[] = [
  { id: 'terrain', label: 'Terrain', order: 0, defaultVisible: true, toggleable: false },
  { id: 'routes', label: 'Routes', order: 4, defaultVisible: true, toggleable: true },
];

function makeThrowingComponent(thrownValue: unknown): () => JSX.Element {
  return function ThrowingChild(): JSX.Element {
    throw thrownValue;
  };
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

    const initialResult = resolveDemandTurn(advanceWorldMonth(WORLD_SNAPSHOT, 1));
    expect(initialResult.ok).toBe(true);
    if (!initialResult.ok) {
      return;
    }
    const initialPax = initialResult.snapshot.flightCabins
      .filter((entry) => entry.airlineId === WORLD_SNAPSHOT.playerAirlineId)
      .reduce((sum, entry) => sum + entry.passengersBoarded, 0);

    render(() => (
      <App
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

  it('handles initial turn ok: false gracefully without crashing', () => {
    const webgl = createStubView('webgl');
    render(() => (
      <App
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

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AirlineManager');
    expect(screen.getByTestId('status-banner').textContent).toContain(TURN_ERROR_MESSAGE);
    expect(screen.getByTestId('kpi-pax').textContent).toContain('0');
  });

  it('falls back cleanly to Canvas2D when mountWebGLGlobe returns webgl-unavailable', async () => {
    const canvas2d = createStubView('canvas2d');
    render(() => (
      <App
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

    const { unmount } = render(() => <App loadWebGLGlobe={() => deferred.promise} />);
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
    await Promise.resolve();
    await Promise.resolve();

    expect(mountSpy).not.toHaveBeenCalled();
  });

  it('renders and clears non-blocking hover tooltip from view events', async () => {
    const webgl = createStubView('webgl');
    render(() => (
      <App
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
    expect(receivedVm?.turnNumber).toBe(2);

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
    await Promise.resolve();
    await Promise.resolve();

    expect(createCanvasSpy).not.toHaveBeenCalled();
  });

  it('handles missing cabin slice cleanly in Route Inspector and supports Airport filter/sibling/endpoint navigation', async () => {
    const webgl = createStubView('webgl');
    const turn1 = resolveDemandTurn(advanceWorldMonth(WORLD_SNAPSHOT, 1));
    expect(turn1.ok).toBe(true);
    if (!turn1.ok) {
      return;
    }
    const vm = buildGlobeViewModel(WORLD_SNAPSHOT, turn1.snapshot, 1);
    const routeWithoutFirst = vm.routes.find((route) => route.cabins.first === undefined);
    expect(routeWithoutFirst).toBeDefined();
    if (routeWithoutFirst === undefined) {
      return;
    }

    render(() => (
      <App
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
    expect(inspector.textContent).toContain('This route does not offer the selected cabin class.');
    expect(inspector.textContent).not.toContain('Seats Offered');

    fireEvent.click(within(inspector).getByRole('button', { name: 'Focus' }));
    expect(webgl.focusView).toHaveBeenCalled();

    fireEvent.click(
      within(inspector).getByRole('button', {
        name: `Origin: ${routeWithoutFirst.originAirportId}`,
      }),
    );
    expect(inspector.textContent).toContain(routeWithoutFirst.originAirportId);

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
