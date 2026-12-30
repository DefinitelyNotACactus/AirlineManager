import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
  untrack,
  type JSX,
} from 'solid-js';
import type { MountWebGLGlobeResult } from '@/renderer/globe/globeScene';
import type {
  CameraState,
  GlobeRenderState,
  GlobeView,
  GlobeViewModel,
  RouteCorridorVM,
  RouteLegVM,
  SelectionEntity,
} from '@/renderer/types';
import { resolveLegSlice, type RouteSliceMetrics } from '@/renderer/viewModel';
import { formatInteger, formatPercent } from '@/ui/formatters';
import {
  CANVAS2D_FALLBACK_MESSAGE,
  CHUNK_LOAD_ERROR_MESSAGE,
  NO_SERVICE_IN_CABIN_NOTICE,
} from '@/ui/hudCopy';

interface TooltipContent {
  readonly primary: string;
  readonly secondary: string;
  readonly lines: readonly string[];
}

function formatLegTooltipLine(leg: RouteLegVM, slice: RouteSliceMetrics): string {
  const spillSuffix =
    slice.spilledDemand > 0 ? ` · ${formatInteger(slice.spilledDemand)} spill` : '';
  return `${leg.originAirportId} → ${leg.destinationAirportId}: ${formatInteger(slice.passengersBoarded)}/${formatInteger(slice.seatsOffered)} · ${formatPercent(slice.loadFactor)}${spillSuffix}`;
}

function getStructuralCorridorHeading(corridor: RouteCorridorVM): string {
  if (corridor.forwardLeg !== null && corridor.reverseLeg !== null) {
    return `${corridor.minAirportId} ↔ ${corridor.maxAirportId}`;
  }
  const singleLeg = corridor.forwardLeg ?? corridor.reverseLeg;
  if (singleLeg !== null) {
    return `${singleLeg.originAirportId} → ${singleLeg.destinationAirportId}`;
  }
  return `${corridor.minAirportId} ↔ ${corridor.maxAirportId}`;
}

export interface WebGLGlobeModule {
  readonly mountWebGLGlobe: (hostElement: HTMLElement) => MountWebGLGlobeResult;
}

export interface Canvas2DGlobeModule {
  readonly createCanvas2DGlobe: (hostElement: HTMLElement) => GlobeView;
}

export interface FocusRequest {
  readonly seq: number;
  readonly target: CameraState;
  readonly instant?: boolean;
}

export interface GlobeViewportProps {
  viewModel: GlobeViewModel;
  renderState: GlobeRenderState;
  focusRequest: FocusRequest | null;
  retrySeq?: number;
  onViewReady?: (view: GlobeView | null) => void;
  onSelect?: (entity: SelectionEntity | null) => void;
  onHover?: (entity: SelectionEntity | null) => void;
  onRenderActivity?: (active: boolean) => void;
  onEngineKindChange?: (kind: 'webgl' | 'canvas2d') => void;
  onStatus?: (message: string | null, retryable?: boolean) => void;
  loadWebGLGlobe?: (() => Promise<WebGLGlobeModule>) | undefined;
  loadCanvas2DGlobe?: (() => Promise<Canvas2DGlobeModule>) | undefined;
}

const defaultLoadWebGLGlobe = (): Promise<WebGLGlobeModule> =>
  import('@/renderer/globe/globeScene');

const defaultLoadCanvas2DGlobe = (): Promise<Canvas2DGlobeModule> =>
  import('@/renderer/fallback/canvas2dGlobe');

export function GlobeViewport(props: GlobeViewportProps): JSX.Element {
  const [hoveredEntity, setHoveredEntity] = createSignal<SelectionEntity | null>(null);
  let hostElement: HTMLDivElement | undefined;
  let activeView: GlobeView | null = null;
  let viewCleanups: (() => void)[] = [];
  let unsubContextLost: (() => void) | null = null;
  let disposed = false;
  let generation = 0;

  const isStale = (gen: number): boolean => disposed || gen !== generation;

  const teardownActiveView = (): void => {
    if (unsubContextLost !== null) {
      unsubContextLost();
      unsubContextLost = null;
    }
    const cleanups = viewCleanups;
    viewCleanups = [];
    for (const unsub of cleanups) {
      unsub();
    }
    const prev = activeView;
    activeView = null;
    try {
      if (prev !== null) {
        prev.dispose();
      }
    } catch {
      void 0;
    } finally {
      setHoveredEntity(null);
      untrack(() => {
        props.onHover?.(null);
      });
    }
  };

  const attachView = (view: GlobeView): void => {
    activeView = view;
    const unsubSelect = view.onSelect((entity) => {
      untrack(() => {
        props.onSelect?.(entity);
      });
    });
    const unsubHover = view.onHover((entity) => {
      setHoveredEntity(entity);
      untrack(() => {
        props.onHover?.(entity);
      });
    });
    const unsubActivity = view.onRenderActivity((active) => {
      untrack(() => {
        props.onRenderActivity?.(active);
      });
    });
    const unsubStatus = view.onStatusMessage((message) => {
      if (message !== null) {
        untrack(() => {
          props.onStatus?.(message, false);
        });
      }
    });
    viewCleanups = [unsubSelect, unsubHover, unsubActivity, unsubStatus];

    untrack(() => {
      view.setViewModel(props.viewModel);
      view.setRenderState(props.renderState);
      if (props.focusRequest !== null) {
        view.focusView(props.focusRequest.target, props.focusRequest.instant);
      }
    });

    props.onEngineKindChange?.(view.engineKind);
    props.onViewReady?.(view);
  };

  const mountCanvas2DFallback = async (gen: number, host: HTMLDivElement): Promise<void> => {
    props.onStatus?.(CANVAS2D_FALLBACK_MESSAGE, false);
    const loadCanvas2D = props.loadCanvas2DGlobe ?? defaultLoadCanvas2DGlobe;
    let mod: Canvas2DGlobeModule;
    try {
      mod = await loadCanvas2D();
    } catch {
      if (!isStale(gen)) {
        props.onStatus?.(CHUNK_LOAD_ERROR_MESSAGE, true);
        props.onViewReady?.(null);
      }
      return;
    }

    if (isStale(gen)) {
      return;
    }

    let fallbackView: GlobeView;
    try {
      fallbackView = mod.createCanvas2DGlobe(host);
    } catch {
      if (!isStale(gen)) {
        props.onStatus?.(CHUNK_LOAD_ERROR_MESSAGE, true);
        props.onViewReady?.(null);
      }
      return;
    }

    if (isStale(gen)) {
      fallbackView.dispose();
      return;
    }

    teardownActiveView();
    try {
      attachView(fallbackView);
    } catch {
      teardownActiveView();
      try {
        fallbackView.dispose();
      } catch {
        void 0;
      }
      if (!isStale(gen)) {
        props.onStatus?.(CHUNK_LOAD_ERROR_MESSAGE, true);
        props.onViewReady?.(null);
      }
    }
  };

  const mountPreferredEngine = async (gen: number, host: HTMLDivElement): Promise<void> => {
    const loadWebGL = props.loadWebGLGlobe ?? defaultLoadWebGLGlobe;
    let mod: WebGLGlobeModule;
    try {
      mod = await loadWebGL();
    } catch {
      if (!isStale(gen)) {
        props.onStatus?.(CHUNK_LOAD_ERROR_MESSAGE, true);
        props.onViewReady?.(null);
      }
      return;
    }

    if (isStale(gen)) {
      return;
    }

    let result: MountWebGLGlobeResult;
    try {
      result = mod.mountWebGLGlobe(host);
    } catch {
      if (!isStale(gen)) {
        await mountCanvas2DFallback(gen, host);
      }
      return;
    }

    if (!result.ok) {
      if (!isStale(gen)) {
        await mountCanvas2DFallback(gen, host);
      }
      return;
    }

    if (isStale(gen)) {
      result.view.dispose();
      return;
    }

    teardownActiveView();
    const handleContextLost = (): void => {
      if (isStale(gen)) {
        return;
      }
      teardownActiveView();
      untrack(() => {
        props.onRenderActivity?.(false);
      });
      void mountCanvas2DFallback(gen, host);
    };
    try {
      attachView(result.view);
      unsubContextLost = result.onContextLost(handleContextLost);
    } catch {
      teardownActiveView();
      try {
        result.view.dispose();
      } catch {
        void 0;
      }
      if (!isStale(gen)) {
        await mountCanvas2DFallback(gen, host);
      }
    }
  };

  createEffect(() => {
    const retry = props.retrySeq ?? 0;
    const host = hostElement;
    if (host === undefined || retry < 0) {
      return;
    }
    generation += 1;
    const currentGen = generation;
    teardownActiveView();
    props.onRenderActivity?.(false);
    void mountPreferredEngine(currentGen, host);
  });

  createEffect(() => {
    const vm = props.viewModel;
    if (activeView !== null) {
      activeView.setViewModel(vm);
    }
  });

  createEffect(() => {
    const state = props.renderState;
    if (activeView !== null) {
      activeView.setRenderState(state);
    }
  });

  createEffect(() => {
    const request = props.focusRequest;
    if (request !== null && activeView !== null) {
      activeView.focusView(request.target, request.instant);
    }
  });

  onCleanup(() => {
    disposed = true;
    generation += 1;
    teardownActiveView();
  });

  const hoverTooltip = createMemo<TooltipContent | null>(() => {
    const entity = hoveredEntity();
    if (entity === null) {
      return null;
    }
    if (entity.type === 'airport') {
      const airport = props.viewModel.airportsById[entity.id];
      if (airport === undefined) {
        return null;
      }
      return {
        primary: `${airport.id} · ${airport.name}`,
        secondary: `${formatInteger(airport.boardedTotal)} pax`,
        lines: [],
      };
    }
    const route = props.viewModel.routesById[entity.id];
    if (route === undefined) {
      return null;
    }
    const cabinFilter = props.renderState.filters.cabinClass;
    const matchedLegs: { readonly leg: RouteLegVM; readonly slice: RouteSliceMetrics }[] = [];
    if (route.forwardLeg !== null) {
      const forwardSlice = resolveLegSlice(route.forwardLeg, cabinFilter);
      if (forwardSlice !== null) {
        matchedLegs.push({ leg: route.forwardLeg, slice: forwardSlice });
      }
    }
    if (route.reverseLeg !== null) {
      const reverseSlice = resolveLegSlice(route.reverseLeg, cabinFilter);
      if (reverseSlice !== null) {
        matchedLegs.push({ leg: route.reverseLeg, slice: reverseSlice });
      }
    }
    if (matchedLegs.length === 2) {
      return {
        primary: `${route.minAirportId} ↔ ${route.maxAirportId}`,
        secondary: route.airlineName,
        lines: matchedLegs.map((entry) => formatLegTooltipLine(entry.leg, entry.slice)),
      };
    }
    const singleMatched = matchedLegs[0];
    if (singleMatched !== undefined) {
      return {
        primary: `${singleMatched.leg.originAirportId} → ${singleMatched.leg.destinationAirportId}`,
        secondary: route.airlineName,
        lines: [formatLegTooltipLine(singleMatched.leg, singleMatched.slice)],
      };
    }
    return {
      primary: getStructuralCorridorHeading(route),
      secondary: route.airlineName,
      lines: [NO_SERVICE_IN_CABIN_NOTICE],
    };
  });

  return (
    <div class="relative h-full w-full overflow-hidden bg-slate-950">
      <div
        ref={(el) => {
          hostElement = el;
        }}
        data-testid="globe-viewport"
        class="h-full w-full touch-none [&>canvas]:block [&>canvas]:h-full [&>canvas]:w-full"
      />

      <Show when={hoverTooltip()}>
        {(tooltip) => (
          <div
            data-testid="hover-tooltip"
            class="pointer-events-none absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-lg border border-slate-700/90 bg-slate-950/92 px-3 py-1.5 text-center shadow-xl backdrop-blur-md"
          >
            <p class="font-mono text-xs font-semibold text-white">{tooltip().primary}</p>
            <p class="text-[11px] text-sky-300">{tooltip().secondary}</p>
            <Show when={tooltip().lines.length > 0}>
              <div class="mt-1 space-y-0.5 border-t border-slate-800/80 pt-1">
                <For each={tooltip().lines}>
                  {(line) => (
                    <p class="font-mono text-[10px] text-slate-200 tabular-nums">{line}</p>
                  )}
                </For>
              </div>
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
}
