import { batch, createMemo, createSignal, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { fetchWorldDataset, type DataResult, type LoadedWorldDataset } from '@/data';
import {
  advanceTurn,
  createInitialState,
  resolveDemandTurn,
  resolveEffectiveWorld,
  type DemandEngineInput,
  type DemandEngineResult,
  type DemandSnapshot,
  type ResolvedWorld,
  type SimulationState,
} from '@/engine';
import { loadSave, saveGame, type StorageLike } from '@/persistence';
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
  type GlobeViewModel,
  type OverlayDescriptor,
  type OverlayVisibility,
  type RouteCorridorVM,
  type SelectionEntity,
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
import {
  DATASET_VERSION_MISMATCH_MESSAGE,
  SCENARIO_MISMATCH_MESSAGE,
  TURN_ERROR_MESSAGE,
  WORLD_LOADING_MESSAGE,
  WORLD_LOAD_ERROR_MESSAGE,
  WORLD_UNAVAILABLE_MESSAGE,
} from '@/ui/hudCopy';
import { InspectorDrawer } from '@/ui/InspectorDrawer';
import { OverlaysRail } from '@/ui/OverlaysRail';
import { StatusBanner, type StatusBannerTone } from '@/ui/StatusBanner';
import { TopBar } from '@/ui/TopBar';

export const DEFAULT_INITIAL_SEED = 202612;

export type DatasetLoader = (options?: {
  readonly signal?: AbortSignal;
}) => Promise<DataResult<LoadedWorldDataset>>;

export interface AppProps {
  buildStamp?: string;
  loadDataset?: DatasetLoader | undefined;
  storage?: StorageLike | undefined;
  initialSeed?: number | undefined;
  turnResolver?: ((input: DemandEngineInput) => DemandEngineResult) | undefined;
  loadWebGLGlobe?: (() => Promise<WebGLGlobeModule>) | undefined;
  loadCanvas2DGlobe?: (() => Promise<Canvas2DGlobeModule>) | undefined;
}

type LoadPhase = 'loading' | 'error' | 'ready';

type BannerKind = 'world-load' | 'turn' | 'viewport' | 'persistence';

interface ViewportBannerState {
  readonly message: string;
  readonly retryable: boolean;
}

interface ActiveBannerState {
  readonly message: string;
  readonly tone: StatusBannerTone;
  readonly retryTestId: string | undefined;
  readonly retryable: boolean;
  readonly dismissible: boolean;
  readonly kind: BannerKind;
}

interface ReadyContext {
  readonly dataset: LoadedWorldDataset;
  readonly simState: SimulationState;
  readonly resolvedWorld: ResolvedWorld;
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

const defaultLoadDataset: DatasetLoader = (options) =>
  fetchWorldDataset({
    baseUrl: import.meta.env.BASE_URL,
    ...(options?.signal !== undefined ? { signal: options.signal } : {}),
  });

function createInitialFilters(): GlobeFilters {
  return {
    airlineId: 'ALL',
    cabinClass: 'ALL',
    spillOnly: false,
    terrainPreset: 'earth',
  };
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

function resolveInitialCampaignState(
  loaded: LoadedWorldDataset,
  seed: number,
  storage: StorageLike | undefined,
): { readonly state: SimulationState; readonly notice: string | null } {
  const freshState = createInitialState(seed, {
    datasetVersion: loaded.manifest.datasetVersion,
    scenarioId: loaded.scenarioSeed.id,
  });
  const saveResult = loadSave(storage);
  if (!saveResult.ok) {
    return { state: freshState, notice: saveResult.message };
  }
  if (saveResult.state === null) {
    return { state: freshState, notice: null };
  }
  if (saveResult.state.scenarioId !== loaded.scenarioSeed.id) {
    return { state: freshState, notice: SCENARIO_MISMATCH_MESSAGE };
  }
  if (saveResult.state.datasetVersion !== loaded.manifest.datasetVersion) {
    return { state: saveResult.state, notice: DATASET_VERSION_MISMATCH_MESSAGE };
  }
  return { state: saveResult.state, notice: null };
}

function CompactHeader(): JSX.Element {
  return (
    <header class="z-20 flex w-full max-w-full shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/95 px-3 py-2 backdrop-blur-md lg:gap-4 lg:px-4">
      <div class="flex shrink-0 items-center gap-2.5">
        <div
          aria-hidden="true"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-400/30 bg-slate-900/90"
        >
          <svg viewBox="0 0 64 64" class="h-5 w-5" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M10 38L54 20L41 44L33 35L10 38Z" fill="#38bdf8" />
            <path d="M33 35L41 44L29 48L33 35Z" fill="#e0f2fe" />
          </svg>
        </div>
        <div class="leading-tight">
          <h1 class="text-sm font-bold tracking-tight text-white sm:text-base">AirlineManager</h1>
        </div>
      </div>
    </header>
  );
}

export function App(props: AppProps): JSX.Element {
  const buildStamp = (): string => props.buildStamp ?? getBuildStamp();
  const activeResolver = (): ((input: DemandEngineInput) => DemandEngineResult) =>
    props.turnResolver ?? resolveDemandTurn;

  const [loadPhase, setLoadPhase] = createSignal<LoadPhase>('loading');
  const [dataset, setDataset] = createSignal<LoadedWorldDataset | null>(null);
  const [simState, setSimState] = createSignal<SimulationState | null>(null);
  const [resolvedWorld, setResolvedWorld] = createSignal<ResolvedWorld | null>(null);
  const [snapshot, setSnapshot] = createSignal<DemandSnapshot>(EMPTY_DEMAND_SNAPSHOT);
  const [turnError, setTurnError] = createSignal<string | null>(null);
  const [persistenceNotice, setPersistenceNotice] = createSignal<string | null>(null);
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
  let loadGeneration = 0;
  let activeAbortController: AbortController | null = null;
  let isDisposed = false;

  const abortActiveLoad = (): void => {
    if (activeAbortController !== null) {
      activeAbortController.abort();
      activeAbortController = null;
    }
  };

  const readyContext = createMemo<ReadyContext | null>(() => {
    if (loadPhase() !== 'ready') {
      return null;
    }
    const currentDataset = dataset();
    const currentState = simState();
    const currentWorld = resolvedWorld();
    if (currentDataset === null || currentState === null || currentWorld === null) {
      return null;
    }
    return {
      dataset: currentDataset,
      simState: currentState,
      resolvedWorld: currentWorld,
    };
  });

  const viewModel = createMemo<GlobeViewModel | null>(() => {
    const ctx = readyContext();
    if (ctx === null) {
      return null;
    }
    return buildGlobeViewModel(ctx.resolvedWorld, snapshot(), ctx.simState.turn);
  });

  const readyState = createMemo(() => {
    const ctx = readyContext();
    const vm = viewModel();
    if (ctx === null || vm === null) {
      return null;
    }
    return {
      dataset: ctx.dataset,
      simState: ctx.simState,
      resolvedWorld: ctx.resolvedWorld,
      viewModel: vm,
    };
  });

  const renderState = createMemo<GlobeRenderState>(() => ({
    filters: filters(),
    selected: selected(),
    hovered: hovered(),
    visibility: visibility(),
  }));

  const turnLabel = createMemo(() => {
    const ctx = readyContext();
    if (ctx === null) {
      return '';
    }
    return formatTurnLabel(
      ctx.dataset.scenarioSeed.startYear,
      ctx.dataset.scenarioSeed.startMonthIndex,
      ctx.simState.turn,
    );
  });

  const playerAirlineName = createMemo(() => {
    const ctx = readyContext();
    if (ctx === null) {
      return '';
    }
    const playerAirlineId = ctx.resolvedWorld.playerAirlineId;
    return ctx.resolvedWorld.airlinesMeta[playerAirlineId]?.name ?? playerAirlineId;
  });

  const activeBanner = createMemo<ActiveBannerState | null>(() => {
    const phase = loadPhase();
    if (phase === 'error') {
      return {
        message: WORLD_LOAD_ERROR_MESSAGE,
        tone: 'error',
        retryTestId: 'btn-retry-world-load',
        retryable: true,
        dismissible: false,
        kind: 'world-load',
      };
    }
    if (phase === 'loading') {
      return null;
    }
    const currentTurnError = turnError();
    if (currentTurnError !== null) {
      return {
        message: currentTurnError,
        tone: 'error',
        retryTestId: undefined,
        retryable: false,
        dismissible: true,
        kind: 'turn',
      };
    }
    const currentViewport = viewportBanner();
    if (currentViewport !== null) {
      return {
        message: currentViewport.message,
        tone: currentViewport.retryable ? 'error' : 'warning',
        retryTestId: 'btn-retry-viewport',
        retryable: currentViewport.retryable,
        dismissible: true,
        kind: 'viewport',
      };
    }
    const currentPersistenceNotice = persistenceNotice();
    if (currentPersistenceNotice !== null) {
      return {
        message: currentPersistenceNotice,
        tone: 'warning',
        retryTestId: undefined,
        retryable: false,
        dismissible: true,
        kind: 'persistence',
      };
    }
    return null;
  });

  const startDatasetLoad = (): void => {
    abortActiveLoad();
    loadGeneration += 1;
    const currentGeneration = loadGeneration;
    const controller = new AbortController();
    activeAbortController = controller;

    batch(() => {
      setLoadPhase('loading');
      setTurnError(null);
      setViewportBanner(null);
      setPersistenceNotice(null);
    });

    const loader = props.loadDataset ?? defaultLoadDataset;

    void (async () => {
      let result: DataResult<LoadedWorldDataset>;
      try {
        result = await loader({ signal: controller.signal });
      } catch {
        if (isDisposed || currentGeneration !== loadGeneration || controller.signal.aborted) {
          return;
        }
        activeAbortController = null;
        setLoadPhase('error');
        return;
      }

      if (isDisposed || currentGeneration !== loadGeneration || controller.signal.aborted) {
        return;
      }

      activeAbortController = null;

      if (!result.ok) {
        setLoadPhase('error');
        return;
      }

      const loaded = result.value;
      const seed = props.initialSeed ?? DEFAULT_INITIAL_SEED;
      const campaign = resolveInitialCampaignState(loaded, seed, props.storage);
      const resolved = resolveEffectiveWorld(
        loaded.worldSeed,
        loaded.scenarioSeed,
        campaign.state.worldDelta,
        campaign.state.turn,
      );
      const demandResult = activeResolver()(resolved.demandInput);

      batch(() => {
        setDataset(loaded);
        setSimState(campaign.state);
        setResolvedWorld(resolved);
        setPersistenceNotice(campaign.notice);
        if (demandResult.ok) {
          setSnapshot(demandResult.snapshot);
          setTurnError(null);
        } else {
          setSnapshot(EMPTY_DEMAND_SNAPSHOT);
          setTurnError(TURN_ERROR_MESSAGE);
        }
        setLoadPhase('ready');
      });
    })();
  };

  const requestFocus = (target: CameraState, instant = false): void => {
    focusCounter += 1;
    setFocusRequest({ seq: focusCounter, target, instant });
  };

  const handleNextTurn = (): void => {
    const current = readyContext();
    if (current === null) {
      return;
    }
    const nextState = advanceTurn(current.simState);
    const nextResolved = resolveEffectiveWorld(
      current.dataset.worldSeed,
      current.dataset.scenarioSeed,
      nextState.worldDelta,
      nextState.turn,
    );
    const result = activeResolver()(nextResolved.demandInput);
    if (!result.ok) {
      setTurnError(TURN_ERROR_MESSAGE);
      return;
    }
    const saveResult = saveGame(nextState, props.storage);
    batch(() => {
      setSimState(nextState);
      setResolvedWorld(nextResolved);
      setSnapshot(result.snapshot);
      setTurnError(null);
      if (!saveResult.ok) {
        setPersistenceNotice(saveResult.message);
      }
    });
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

  const handleFocusRoute = (route: RouteCorridorVM): void => {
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

  const handleRetryWorldLoad = (): void => {
    startDatasetLoad();
  };

  const handleRetryViewport = (): void => {
    setViewportBanner(null);
    setRetrySeq((prev) => prev + 1);
  };

  const handleDismissBanner = (kind: BannerKind): void => {
    switch (kind) {
      case 'world-load':
        return;
      case 'turn':
        setTurnError(null);
        return;
      case 'viewport':
        setViewportBanner(null);
        return;
      case 'persistence':
        setPersistenceNotice(null);
        return;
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
    startDatasetLoad();
    onCleanup(() => {
      isDisposed = true;
      abortActiveLoad();
      window.removeEventListener('keydown', handleKeyDown);
    });
  });

  return (
    <div class="relative flex h-dvh w-full max-w-full flex-col overflow-hidden bg-slate-950 text-slate-100">
      <Show when={readyState()} fallback={<CompactHeader />}>
        {(ready) => (
          <TopBar
            playerAirlineName={playerAirlineName()}
            playerRevenue={ready().viewModel.playerRevenueTotal}
            playerBoarded={ready().viewModel.playerBoardedTotal}
            turnLabel={turnLabel()}
            previewBaseline={ready().resolvedWorld.previewBaseline}
            onNextTurn={handleNextTurn}
          />
        )}
      </Show>

      <Show when={activeBanner()}>
        {(banner) => (
          <div class="z-20 shrink-0 px-2 pt-1.5 sm:px-3">
            <StatusBanner
              message={banner().message}
              tone={banner().tone}
              retryTestId={banner().retryTestId}
              onRetry={
                banner().retryable
                  ? () => {
                      if (banner().kind === 'world-load') {
                        handleRetryWorldLoad();
                      } else {
                        handleRetryViewport();
                      }
                    }
                  : undefined
              }
              onDismiss={
                banner().dismissible
                  ? () => {
                      handleDismissBanner(banner().kind);
                    }
                  : undefined
              }
            />
          </div>
        )}
      </Show>

      <main class="relative min-h-0 flex-1 overflow-hidden">
        <Show when={loadPhase() === 'loading'}>
          <div
            data-testid="world-loading"
            role="status"
            class="flex h-full w-full items-center justify-center px-4 text-center"
          >
            <p class="text-sm font-medium text-slate-300">{WORLD_LOADING_MESSAGE}</p>
          </div>
        </Show>

        <Show when={loadPhase() === 'error'}>
          <div class="flex h-full w-full items-center justify-center px-4 text-center">
            <p class="text-sm font-medium text-slate-300">{WORLD_UNAVAILABLE_MESSAGE}</p>
          </div>
        </Show>

        <Show when={readyState()}>
          {(ready) => (
            <>
              <div class="absolute inset-0">
                <GlobeViewport
                  viewModel={ready().viewModel}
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
                  airlineIds={ready().viewModel.airlineIds}
                  airlinesById={ready().viewModel.airlinesById}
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
                  viewModel={ready().viewModel}
                  filters={filters()}
                  selected={selected()}
                  onSelect={setSelected}
                  onFocusAirport={handleFocusAirport}
                  onFocusRoute={handleFocusRoute}
                />
              </div>

              <div class="pointer-events-none absolute inset-x-0 bottom-0 z-20">
                <BottomDock
                  viewModel={ready().viewModel}
                  previewBaseline={ready().resolvedWorld.previewBaseline}
                  attributions={ready().dataset.manifest.attributions}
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
            </>
          )}
        </Show>
      </main>

      <footer class="z-20 shrink-0 border-t border-slate-800/80 bg-slate-950/95 px-4 py-1.5 text-center">
        <p class="font-mono text-xs tracking-wide text-slate-400">{buildStamp()}</p>
      </footer>
    </div>
  );
}
