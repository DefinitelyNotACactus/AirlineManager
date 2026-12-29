import { createMemo, createSignal, onCleanup, onMount, Show, untrack, type JSX } from 'solid-js';
import { advanceWorldMonth, WORLD_SNAPSHOT } from '@/data/worldSnapshot';
import {
  resolveDemandTurn,
  type DemandEngineInput,
  type DemandEngineResult,
  type DemandSnapshot,
} from '@/engine';
import {
  computeArcFrame,
  evaluateGreatCirclePoint,
  normalizeVec3,
  unitVec3ToLatLon,
} from '@/renderer/math/spherical';
import {
  CAMERA_PRESET_BRAZIL,
  CAMERA_PRESET_GLOBAL,
  INSPECTOR_FOCUS_ZOOM,
  type AirportNodeVM,
  type CameraState,
  type GlobeFilters,
  type GlobeRenderState,
  type GlobeView,
  type OverlayDescriptor,
  type OverlayVisibility,
  type RouteArcVM,
  type SelectionEntity,
  type WorldSnapshot,
} from '@/renderer/types';
import { buildGlobeViewModel } from '@/renderer/viewModel';
import { BottomDock, type DockModuleId } from '@/ui/BottomDock';
import { getBuildStamp } from '@/ui/buildInfo';
import { formatTurnLabel } from '@/ui/formatters';
import {
  GlobeViewport,
  type Canvas2DGlobeModule,
  type FocusRequest,
  type WebGLGlobeModule,
} from '@/ui/GlobeViewport';
import { TURN_ERROR_MESSAGE } from '@/ui/hudCopy';
import { InspectorDrawer } from '@/ui/InspectorDrawer';
import { OverlaysRail } from '@/ui/OverlaysRail';
import { StatusBanner, type StatusBannerTone } from '@/ui/StatusBanner';
import { TopBar } from '@/ui/TopBar';

export interface AppProps {
  buildStamp?: string;
  world?: WorldSnapshot;
  turnResolver?: (input: DemandEngineInput) => DemandEngineResult;
  loadWebGLGlobe?: (() => Promise<WebGLGlobeModule>) | undefined;
  loadCanvas2DGlobe?: (() => Promise<Canvas2DGlobeModule>) | undefined;
}

const EMPTY_DEMAND_SNAPSHOT: DemandSnapshot = {
  odMarkets: [],
  flightCabins: [],
  regionAirlines: [],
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
};

function createInitialFilters(): GlobeFilters {
  return {
    airlineId: 'ALL',
    cabinClass: 'ALL',
    spillOnly: false,
    terrainPreset: 'earth',
  };
}

function resolveInitialTurnState(
  world: WorldSnapshot,
  resolver: (input: DemandEngineInput) => DemandEngineResult,
): { readonly snapshot: DemandSnapshot; readonly errorMessage: string | null } {
  const result = resolver(advanceWorldMonth(world, 1));
  if (result.ok) {
    return { snapshot: result.snapshot, errorMessage: null };
  }
  return { snapshot: EMPTY_DEMAND_SNAPSHOT, errorMessage: TURN_ERROR_MESSAGE };
}

function mergeOverlayVisibility(
  descriptors: readonly OverlayDescriptor[],
  current: OverlayVisibility,
): OverlayVisibility {
  const next: Record<string, boolean> = { ...current };
  for (const descriptor of descriptors) {
    if (next[descriptor.id] === undefined) {
      next[descriptor.id] = descriptor.toggleable ? descriptor.defaultVisible : true;
    }
  }
  return next;
}

interface ViewportBannerState {
  readonly message: string;
  readonly retryable: boolean;
}

export function App(props: AppProps): JSX.Element {
  const buildStamp = (): string => props.buildStamp ?? getBuildStamp();
  const activeWorld = (): WorldSnapshot => props.world ?? WORLD_SNAPSHOT;
  const activeResolver = (): ((input: DemandEngineInput) => DemandEngineResult) =>
    props.turnResolver ?? resolveDemandTurn;

  const initialTurn = untrack(() => resolveInitialTurnState(activeWorld(), activeResolver()));

  const [turnNumber, setTurnNumber] = createSignal(1);
  const [snapshot, setSnapshot] = createSignal<DemandSnapshot>(initialTurn.snapshot);
  const [turnError, setTurnError] = createSignal<string | null>(initialTurn.errorMessage);
  const [viewportBanner, setViewportBanner] = createSignal<ViewportBannerState | null>(null);
  const [retrySeq, setRetrySeq] = createSignal(0);

  const [filters, setFilters] = createSignal<GlobeFilters>(createInitialFilters());
  const [selected, setSelected] = createSignal<SelectionEntity | null>(null);
  const [hovered, setHovered] = createSignal<SelectionEntity | null>(null);
  const [visibility, setVisibility] = createSignal<OverlayVisibility>({});
  const [overlays, setOverlays] = createSignal<readonly OverlayDescriptor[]>([]);
  const [engineKind, setEngineKind] = createSignal<'webgl' | 'canvas2d' | null>(null);
  const [renderActive, setRenderActive] = createSignal(false);
  const [focusRequest, setFocusRequest] = createSignal<FocusRequest | null>(null);
  const [activeDockModule, setActiveDockModule] = createSignal<DockModuleId | null>(null);
  const [attributionOpen, setAttributionOpen] = createSignal(false);

  let focusCounter = 0;

  const viewModel = createMemo(() => buildGlobeViewModel(activeWorld(), snapshot(), turnNumber()));

  const renderState = createMemo<GlobeRenderState>(() => ({
    filters: filters(),
    selected: selected(),
    hovered: hovered(),
    visibility: visibility(),
  }));

  const turnLabel = createMemo(() => {
    const world = activeWorld();
    return formatTurnLabel(world.startYear, world.startMonthIndex, turnNumber());
  });

  const playerAirlineName = createMemo(() => {
    const world = activeWorld();
    return world.airlinesMeta[world.playerAirlineId]?.name ?? world.playerAirlineId;
  });

  const activeBanner = createMemo<{
    readonly message: string;
    readonly tone: StatusBannerTone;
    readonly retryable: boolean;
    readonly kind: 'turn' | 'viewport';
  } | null>(() => {
    const currentTurnError = turnError();
    if (currentTurnError !== null) {
      return { message: currentTurnError, tone: 'error', retryable: false, kind: 'turn' };
    }
    const currentViewport = viewportBanner();
    if (currentViewport !== null) {
      return {
        message: currentViewport.message,
        tone: currentViewport.retryable ? 'error' : 'warning',
        retryable: currentViewport.retryable,
        kind: 'viewport',
      };
    }
    return null;
  });

  const requestFocus = (target: CameraState, instant = false): void => {
    focusCounter += 1;
    setFocusRequest({ seq: focusCounter, target, instant });
  };

  const handleNextTurn = (): void => {
    const nextTurn = turnNumber() + 1;
    const result = activeResolver()(advanceWorldMonth(activeWorld(), nextTurn));
    if (!result.ok) {
      setTurnError(TURN_ERROR_MESSAGE);
      return;
    }
    setTurnNumber(nextTurn);
    setSnapshot(result.snapshot);
    setTurnError(null);
  };

  const handleViewReady = (view: GlobeView | null): void => {
    if (view === null) {
      setEngineKind(null);
      setRenderActive(false);
      return;
    }
    const descriptors = view.getOverlays();
    setOverlays(descriptors);
    setVisibility((prev) => mergeOverlayVisibility(descriptors, prev));
  };

  const handleToggleOverlay = (overlayId: string): void => {
    const descriptor = overlays().find((entry) => entry.id === overlayId);
    if (descriptor !== undefined && !descriptor.toggleable) {
      return;
    }
    const current = visibility()[overlayId] ?? descriptor?.defaultVisible ?? true;
    setVisibility((prev) => ({ ...prev, [overlayId]: !current }));
  };

  const handleFocusAirport = (airport: AirportNodeVM): void => {
    requestFocus({ lat: airport.lat, lon: airport.lon, zoom: INSPECTOR_FOCUS_ZOOM });
  };

  const handleFocusRoute = (route: RouteArcVM): void => {
    const frame = computeArcFrame(route.startUnit, route.endUnit);
    const midpoint =
      frame !== null
        ? evaluateGreatCirclePoint(frame, route.startUnit, route.endUnit, 0.5, 0)
        : {
            x: route.startUnit.x + route.endUnit.x,
            y: route.startUnit.y + route.endUnit.y,
            z: route.startUnit.z + route.endUnit.z,
          };
    const unitMidpoint = normalizeVec3(midpoint);
    const coords = unitVec3ToLatLon(unitMidpoint);
    requestFocus({ lat: coords.lat, lon: coords.lon, zoom: INSPECTOR_FOCUS_ZOOM });
  };

  const handleRetryViewport = (): void => {
    setViewportBanner(null);
    setRetrySeq((prev) => prev + 1);
  };

  const handleDismissBanner = (kind: 'turn' | 'viewport'): void => {
    if (kind === 'turn') {
      setTurnError(null);
    } else {
      setViewportBanner(null);
    }
  };

  onMount(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      if (attributionOpen()) {
        event.preventDefault();
        setAttributionOpen(false);
        return;
      }
      if (selected() !== null) {
        event.preventDefault();
        setSelected(null);
        return;
      }
      if (activeDockModule() !== null) {
        event.preventDefault();
        setActiveDockModule(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    onCleanup(() => {
      window.removeEventListener('keydown', handleKeyDown);
    });
  });

  return (
    <div class="relative flex h-dvh w-full max-w-full flex-col overflow-hidden bg-slate-950 text-slate-100">
      <TopBar
        playerAirlineName={playerAirlineName()}
        playerRevenue={viewModel().playerRevenueTotal}
        playerBoarded={viewModel().playerBoardedTotal}
        turnLabel={turnLabel()}
        previewBaseline={activeWorld().previewBaseline}
        onNextTurn={handleNextTurn}
      />

      <Show when={activeBanner()}>
        {(banner) => (
          <div class="z-20 shrink-0 px-2 pt-1.5 sm:px-3">
            <StatusBanner
              message={banner().message}
              tone={banner().tone}
              onRetry={banner().retryable ? handleRetryViewport : undefined}
              onDismiss={() => {
                handleDismissBanner(banner().kind);
              }}
            />
          </div>
        )}
      </Show>

      <main class="relative min-h-0 flex-1 overflow-hidden">
        <div class="absolute inset-0">
          <GlobeViewport
            viewModel={viewModel()}
            renderState={renderState()}
            focusRequest={focusRequest()}
            retrySeq={retrySeq()}
            loadWebGLGlobe={props.loadWebGLGlobe}
            loadCanvas2DGlobe={props.loadCanvas2DGlobe}
            onViewReady={handleViewReady}
            onSelect={setSelected}
            onHover={setHovered}
            onRenderActivity={setRenderActive}
            onEngineKindChange={setEngineKind}
            onStatus={(message, retryable) => {
              if (message === null) {
                setViewportBanner(null);
                return;
              }
              setViewportBanner({ message, retryable: retryable === true });
            }}
          />
        </div>

        <div class="pointer-events-none absolute top-2 bottom-16 left-2 z-10 sm:top-3 sm:left-3">
          <OverlaysRail
            overlays={overlays()}
            visibility={visibility()}
            filters={filters()}
            airlineIds={viewModel().airlineIds}
            airlinesById={viewModel().airlinesById}
            engineKind={engineKind()}
            renderActive={renderActive()}
            onToggleOverlay={handleToggleOverlay}
            onFiltersChange={setFilters}
            onFocusGlobal={() => {
              requestFocus(CAMERA_PRESET_GLOBAL);
            }}
            onFocusBrazil={() => {
              requestFocus(CAMERA_PRESET_BRAZIL);
            }}
          />
        </div>

        <div class="pointer-events-none absolute top-2 right-2 bottom-16 z-20 sm:top-3 sm:right-3 sm:z-10">
          <InspectorDrawer
            viewModel={viewModel()}
            filters={filters()}
            selected={selected()}
            onSelect={setSelected}
            onFocusAirport={handleFocusAirport}
            onFocusRoute={handleFocusRoute}
          />
        </div>

        <div class="pointer-events-none absolute inset-x-0 bottom-0 z-20">
          <BottomDock
            viewModel={viewModel()}
            previewBaseline={activeWorld().previewBaseline}
            activeModule={activeDockModule()}
            attributionOpen={attributionOpen()}
            onSelectModule={setActiveDockModule}
            onToggleAttribution={() => {
              setAttributionOpen((prev) => !prev);
            }}
            onCloseAttribution={() => {
              setAttributionOpen(false);
            }}
          />
        </div>
      </main>

      <footer class="z-20 shrink-0 border-t border-slate-800/80 bg-slate-950/95 px-4 py-1.5 text-center">
        <p class="font-mono text-xs tracking-wide text-slate-400">{buildStamp()}</p>
      </footer>
    </div>
  );
}
