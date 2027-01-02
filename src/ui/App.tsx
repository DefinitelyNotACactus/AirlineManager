import {
  batch,
  createMemo,
  createRenderEffect,
  createSignal,
  onCleanup,
  onMount,
  Show,
  type JSX,
} from 'solid-js';
import { fetchWorldDataset, type DataResult, type LoadedWorldDataset } from '@/data';
import {
  createInitialState,
  createRoute,
  deleteRoute,
  deriveAssignmentRows,
  formatRouteRemovalPreviewMessage,
  grantStarterAircraft,
  pauseRoute,
  previewRoutePause,
  previewRouteRemoval,
  projectFleetToFlightEdges,
  resolveDemandTurn,
  resolveEffectiveWorld,
  resolveSimulationTurn,
  resumeRoute,
  updateRoute,
  type CargoSnapshot,
  type DemandSnapshot,
  type FlightEdge,
  type ResolvedWorld,
  type RouteAssignmentRow,
  type SimulationState,
  type TurnFinancialSnapshot,
} from '@/engine';
import { loadSave, saveGame, type StorageLike } from '@/persistence';
import {
  computeArcFrame,
  evaluateGreatCirclePoint,
  latLonToUnitVec3,
  normalizeVec3,
  unitVec3ToLatLon,
} from '@/renderer/math/spherical';
import {
  CAMERA_PRESET_BRAZIL,
  CAMERA_PRESET_GLOBAL,
  INSPECTOR_FOCUS_ZOOM,
  type CameraState,
  type GlobeFilters,
  type GlobeRenderState,
  type GlobeView,
  type GlobeViewModel,
  type LatLon,
  type AirportNodeVM,
  type OverlayDescriptor,
  type OverlayVisibility,
  type RouteCorridorVM,
  type SelectionEntity,
} from '@/renderer/types';
import { buildGlobeViewModel } from '@/renderer/viewModel';
import { BottomDock, type DockModuleId, type RouteWorkspaceKind } from '@/ui/BottomDock';
import { getBuildStamp } from '@/ui/buildInfo';
import { formatInteger, formatTurnLabel } from '@/ui/formatters';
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
import { RouteDialog } from '@/ui/routes/RouteDialog';
import { RouteTable, type RouteTableAction } from '@/ui/routes/RouteTable';
import { RouteOpenedSummary } from '@/ui/routes/RouteOpenedSummary';
import { StatusBanner, type StatusBannerTone } from '@/ui/StatusBanner';
import { TopBar } from '@/ui/TopBar';
import { AirportStep } from '@/ui/routes/AirportStep';
import { AircraftStep } from '@/ui/routes/AircraftStep';
import { ServiceStep, type ServiceDraft } from '@/ui/routes/ServiceStep';
import type { RouteAssignment } from '@/engine';

export const DEFAULT_INITIAL_SEED = 202612;

export type DatasetLoader = (options?: {
  readonly signal?: AbortSignal;
}) => Promise<DataResult<LoadedWorldDataset>>;

export interface AppProps {
  buildStamp?: string;
  loadDataset?: DatasetLoader | undefined;
  storage?: StorageLike | undefined;
  initialSeed?: number | undefined;
  demandResolver?: typeof resolveDemandTurn | undefined;
  turnResolver?: typeof resolveSimulationTurn | undefined;
  loadWebGLGlobe?: (() => Promise<WebGLGlobeModule>) | undefined;
  loadCanvas2DGlobe?: (() => Promise<Canvas2DGlobeModule>) | undefined;
}

type LoadPhase = 'loading' | 'error' | 'ready';

type BannerKind = 'world-load' | 'turn' | 'viewport' | 'persistence' | 'save';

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

interface LastTurnResults {
  readonly demandSnapshot: DemandSnapshot;
  readonly cargoSnapshot: CargoSnapshot;
  readonly financials: TurnFinancialSnapshot;
  readonly flightEdges: readonly FlightEdge[];
}

interface RouteWorkspace {
  readonly kind: RouteWorkspaceKind | 'edit';
  readonly opener: HTMLElement;
}

interface RouteSetup {
  readonly step: 'airports' | 'aircraft' | 'service';
  readonly lockedEndpoints: boolean;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly airframeId: string | null;
  readonly stagedState: SimulationState | null;
  readonly serviceDraft: ServiceDraft | null;
  readonly confirmedAssignment: RouteAssignment | null;
}

interface PendingRouteAction {
  readonly action: 'pause' | 'delete';
  readonly assignmentId: string;
  readonly opener: HTMLButtonElement;
  readonly message: string;
}

type MutatingRouteAction = Exclude<RouteTableAction, 'edit'>;

const ROUTE_ACTIONS = {
  pause: (...args: Parameters<typeof pauseRoute>) => pauseRoute(...args),
  resume: (...args: Parameters<typeof resumeRoute>) => resumeRoute(...args),
  delete: (...args: Parameters<typeof deleteRoute>) => deleteRoute(...args),
};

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
): { readonly state: SimulationState; readonly notice: string | null; readonly isFresh: boolean } {
  const saveResult = loadSave(storage);
  if (saveResult.ok && saveResult.state?.scenarioId === loaded.scenarioSeed.id) {
    return {
      state: saveResult.state,
      notice:
        saveResult.state.datasetVersion === loaded.manifest.datasetVersion
          ? null
          : DATASET_VERSION_MISMATCH_MESSAGE,
      isFresh: false,
    };
  }
  const state = createInitialState(seed, {
    datasetVersion: loaded.manifest.datasetVersion,
    scenarioId: loaded.scenarioSeed.id,
  });
  const notice = saveResult.ok
    ? saveResult.state === null
      ? null
      : SCENARIO_MISMATCH_MESSAGE
    : saveResult.message;
  return { state, notice, isFresh: true };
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

  const [loadPhase, setLoadPhase] = createSignal<LoadPhase>('loading');
  const [dataset, setDataset] = createSignal<LoadedWorldDataset | null>(null);
  const [simState, setSimState] = createSignal<SimulationState | null>(null);
  const [resolvedWorld, setResolvedWorld] = createSignal<ResolvedWorld | null>(null);
  const [previewSnapshot, setPreviewSnapshot] = createSignal(EMPTY_DEMAND_SNAPSHOT);
  const [lastTurn, setLastTurn] = createSignal<LastTurnResults | null>(null);
  const [invalidatedAssignmentIds, setInvalidatedAssignmentIds] = createSignal<ReadonlySet<string>>(
    new Set(),
  );
  const [turnError, setTurnError] = createSignal<string | null>(null);
  const [persistenceNotice, setPersistenceNotice] = createSignal<string | null>(null);
  const [saveWarning, setSaveWarning] = createSignal<string | null>(null);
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
  const [routeWorkspace, setRouteWorkspace] = createSignal<RouteWorkspace | null>(null);
  const [pendingRouteAction, setPendingRouteAction] = createSignal<PendingRouteAction | null>(null);
  const [routeActionError, setRouteActionError] = createSignal<string | null>(null);
  const [routeSetup, setRouteSetup] = createSignal<RouteSetup | null>(null);
  const [pairOriginAirportId, setPairOriginAirportId] = createSignal<string | null>(null);
  const [pairDestinationAirportId, setPairDestinationAirportId] = createSignal<string | null>(null);
  const [pairingFeedback, setPairingFeedback] = createSignal<string | null>(null);
  const [pairFilter, setPairFilter] = createSignal<readonly [string, string] | null>(null);
  const [editingRoute, setEditingRoute] = createSignal<RouteAssignment | null>(null);
  const [editingDraft, setEditingDraft] = createSignal<ServiceDraft | null>(null);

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

  const pairMatches = createMemo((): readonly RouteAssignment[] => {
    const originId = pairOriginAirportId();
    const destinationId = pairDestinationAirportId();
    const context = readyContext();
    if (originId === null || destinationId === null || context === null) return [];
    return context.simState.fleet.routeAssignments.filter(
      (assignment) =>
        assignment.airlineId === context.resolvedWorld.playerAirlineId &&
        ((assignment.originAirportId === originId &&
          assignment.destinationAirportId === destinationId) ||
          (assignment.originAirportId === destinationId &&
            assignment.destinationAirportId === originId)),
    );
  });

  const routeRows = createMemo(() => {
    const ctx = readyContext();
    const rows =
      ctx === null || routeWorkspace()?.kind !== 'table'
        ? []
        : deriveAssignmentRows(
            ctx.simState.fleet,
            ctx.resolvedWorld,
            lastTurn(),
            invalidatedAssignmentIds(),
          );
    const pair = pairFilter();
    return pair === null
      ? rows
      : rows.filter(
          ({ assignment }) =>
            (assignment.originAirportId === pair[0] &&
              assignment.destinationAirportId === pair[1]) ||
            (assignment.originAirportId === pair[1] && assignment.destinationAirportId === pair[0]),
        );
  });

  const viewModel = createMemo<GlobeViewModel | null>(() => {
    const ctx = readyContext();
    if (ctx === null) {
      return null;
    }
    const settled = lastTurn();
    if (settled === null) {
      return buildGlobeViewModel(ctx.resolvedWorld, previewSnapshot(), ctx.simState.turn);
    }
    const viewWorld = {
      ...ctx.resolvedWorld,
      demandInput: { ...ctx.resolvedWorld.demandInput, flightEdges: settled.flightEdges },
    };
    return buildGlobeViewModel(
      viewWorld,
      settled.demandSnapshot,
      ctx.simState.turn,
      settled.cargoSnapshot,
    );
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

  const playerCash = createMemo(() => {
    const ctx = readyContext();
    if (ctx === null) {
      return 0;
    }
    const { playerAirlineId } = ctx.resolvedWorld;
    const { cashByAirline } = ctx.simState;
    return Object.hasOwn(cashByAirline, playerAirlineId)
      ? (cashByAirline[playerAirlineId] ?? 0)
      : 0;
  });

  const playerTurnMetrics = createMemo(() => {
    const ctx = readyContext();
    const settled = lastTurn();
    if (ctx === null || settled === null) {
      return null;
    }
    const { playerAirlineId } = ctx.resolvedWorld;
    const summary = settled.financials.byAirline.find(
      (airline) => airline.airlineId === playerAirlineId,
    );
    let passengersBoarded = 0;
    let cargoCarriedTons = 0;
    for (const route of settled.financials.byRoute) {
      if (route.airlineId === playerAirlineId) {
        passengersBoarded += route.passengersBoarded;
        cargoCarriedTons += route.cargoCarriedTons;
      }
    }
    return {
      passengerRevenue: summary?.passengerRevenue ?? 0,
      netIncome: summary?.netIncome ?? 0,
      passengersBoarded,
      cargoCarriedTons,
    };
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
    const currentSaveWarning = saveWarning();
    if (currentSaveWarning !== null) {
      return {
        message: currentSaveWarning,
        tone: 'warning',
        retryTestId: undefined,
        retryable: false,
        dismissible: true,
        kind: 'save',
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
      setSaveWarning(null);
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
      const demandResult = (props.demandResolver ?? resolveDemandTurn)(resolved.demandInput);
      const starterState = campaign.isFresh ? grantStarterAircraft(campaign.state, resolved) : null;
      const starterSaveResult =
        starterState !== null && campaign.notice === null
          ? saveGame(starterState, props.storage)
          : null;

      batch(() => {
        setDataset(loaded);
        setSimState(starterState ?? campaign.state);
        setResolvedWorld(resolved);
        setPersistenceNotice(campaign.notice);
        setSaveWarning(starterSaveResult?.ok === false ? starterSaveResult.message : null);
        setLastTurn(null);
        setInvalidatedAssignmentIds(new Set<string>());
        if (demandResult.ok) {
          setPreviewSnapshot(demandResult.snapshot);
          setTurnError(null);
        } else {
          setPreviewSnapshot(EMPTY_DEMAND_SNAPSHOT);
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

  const commitState = (nextState: SimulationState): void => {
    const saveResult = saveGame(nextState, props.storage);
    setSimState(nextState);
    setSaveWarning(saveResult.ok ? null : saveResult.message);
  };

  const confirmRouteCreation = (assignment: RouteAssignment): void => {
    const current = readyContext();
    const setup = routeSetup();
    if (
      current === null ||
      setup === null ||
      setup.confirmedAssignment !== null ||
      setup.step !== 'service'
    ) {
      return;
    }
    const result = createRoute(
      setup.stagedState ?? current.simState,
      current.resolvedWorld,
      assignment,
    );
    if (!result.ok) {
      setRouteActionError(result.message);
      return;
    }
    batch(() => {
      setRouteActionError(null);
      commitState(result.state);
      setRouteSetup((active) =>
        active === null ? null : { ...active, confirmedAssignment: result.route },
      );
    });
  };

  const saveRouteEdit = (assignment: RouteAssignment): void => {
    const current = readyContext();
    const existing = editingRoute();
    if (current === null || existing === null || routeWorkspace()?.kind !== 'edit') return;
    const result = updateRoute(current.simState, current.resolvedWorld, existing.assignmentId, {
      frequencyPerTurn: assignment.frequencyPerTurn,
      fares: assignment.fares,
      cargoRatePerTon: assignment.cargoRatePerTon,
      serviceByCabin: assignment.serviceByCabin,
    });
    if (!result.ok) {
      setRouteActionError(result.message);
      return;
    }
    batch(() => {
      setRouteActionError(null);
      commitState(result.state);
      setEditingRoute(null);
      setEditingDraft(null);
      setRouteWorkspace((workspace) =>
        workspace === null ? null : { ...workspace, kind: 'table' },
      );
    });
  };

  const handleNextTurn = (): void => {
    const current = readyContext();
    if (current === null || routeWorkspace() !== null) {
      return;
    }
    const result = (props.turnResolver ?? resolveSimulationTurn)(
      current.simState,
      current.resolvedWorld,
    );
    if (!result.ok) {
      setTurnError(TURN_ERROR_MESSAGE);
      return;
    }
    const flightEdges = projectFleetToFlightEdges(current.simState.fleet, current.resolvedWorld);
    const nextResolved = resolveEffectiveWorld(
      current.dataset.worldSeed,
      current.dataset.scenarioSeed,
      result.state.worldDelta,
      result.state.turn,
    );
    batch(() => {
      cancelAirportPairing();
      setPairFilter(null);
      commitState(result.state);
      setResolvedWorld(nextResolved);
      setLastTurn({
        demandSnapshot: result.demandSnapshot,
        cargoSnapshot: result.cargoSnapshot,
        financials: result.financials,
        flightEdges,
      });
      setInvalidatedAssignmentIds(new Set<string>());
      setTurnError(null);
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

  const handleFocusAirport = (airport: LatLon): void => {
    requestFocus({ lat: airport.lat, lon: airport.lon, zoom: INSPECTOR_FOCUS_ZOOM });
  };

  const handleFocusRoute = (
    { startUnit, endUnit }: Pick<RouteCorridorVM, 'startUnit' | 'endUnit'>,
    antipodalOrigin?: LatLon,
  ): void => {
    const frame = computeArcFrame(startUnit, endUnit);
    if (frame?.isAntipodal === true && antipodalOrigin !== undefined) {
      handleFocusAirport(antipodalOrigin);
      return;
    }
    const midpoint =
      frame !== null
        ? evaluateGreatCirclePoint(frame, startUnit, endUnit, 0.5, 0)
        : {
            x: startUnit.x + endUnit.x,
            y: startUnit.y + endUnit.y,
            z: startUnit.z + endUnit.z,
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

  const closeRouteWorkspace = (): void => {
    if (pendingRouteAction() !== null) {
      return;
    }
    const opener = routeWorkspace()?.opener;
    batch(() => {
      setRouteWorkspace(null);
      setRouteActionError(null);
    });
    opener?.focus();
  };

  const executeRouteAction = (
    action: MutatingRouteAction,
    assignmentId: string,
    opener: HTMLButtonElement,
  ): void => {
    const current = readyContext();
    if (current === null || routeWorkspace()?.kind !== 'table') {
      return;
    }
    const dialog = opener.closest<HTMLElement>('[role="dialog"]');
    const close = dialog?.querySelector<HTMLButtonElement>('header button');
    const result = ROUTE_ACTIONS[action](current.simState, current.resolvedWorld, assignmentId);
    batch(() => {
      setPendingRouteAction(null);
      setRouteActionError(result.ok ? null : result.message);
      if (result.ok) {
        commitState(result.state);
        if ('removedRouteIds' in result) {
          setInvalidatedAssignmentIds((ids) => new Set([...ids, ...result.removedRouteIds]));
        }
      }
    });
    if (!result.ok) {
      (opener.isConnected ? opener : close)?.focus();
      return;
    }
    const assignmentRow = Array.from(
      dialog?.querySelectorAll<HTMLTableRowElement>('[data-assignment-id]') ?? [],
    ).find((row) => row.dataset.assignmentId === assignmentId);
    const updatedAction = assignmentRow?.querySelector<HTMLButtonElement>(
      '[data-route-status-action]',
    );
    const focusTarget =
      updatedAction !== null && updatedAction !== undefined && !updatedAction.disabled
        ? updatedAction
        : close;
    (focusTarget ?? opener).focus();
  };

  const handleRouteAction = (
    action: RouteTableAction,
    row: RouteAssignmentRow,
    opener: HTMLButtonElement,
  ): void => {
    const current = readyContext();
    if (current === null || routeWorkspace()?.kind !== 'table' || pendingRouteAction() !== null) {
      return;
    }
    if (action === 'edit') {
      setEditingRoute(row.assignment);
      setEditingDraft(null);
      setRouteActionError(null);
      setRouteWorkspace((workspace) =>
        workspace === null ? null : { ...workspace, kind: 'edit' },
      );
      return;
    }
    const { assignmentId, airframeId, originAirportId, destinationAirportId } = row.assignment;
    const { fleet } = current.simState;
    if (action === 'delete') {
      const preview = previewRouteRemoval(fleet, airframeId, assignmentId);
      const message = formatRouteRemovalPreviewMessage(
        row.origin?.metadata?.iata ?? originAirportId,
        row.destination?.metadata?.iata ?? destinationAirportId,
        row.homeBase?.iata ?? row.homeBase?.id ?? null,
        preview,
      );
      setPendingRouteAction({
        action,
        assignmentId,
        opener,
        message: message ?? 'This will remove the selected route from your schedule.',
      });
      return;
    }
    if (action === 'pause') {
      const { autoPausedRouteIds } = previewRoutePause(fleet, airframeId, assignmentId);
      const count = autoPausedRouteIds.length;
      if (count > 0) {
        setPendingRouteAction({
          action,
          assignmentId,
          opener,
          message: `Pausing this route will also pause ${formatInteger(count)} connected ${count === 1 ? 'route' : 'routes'}.`,
        });
        return;
      }
    }
    executeRouteAction(action, assignmentId, opener);
  };

  const cancelRouteAction = (): void => {
    const pending = pendingRouteAction();
    setPendingRouteAction(null);
    pending?.opener.focus();
  };

  const confirmRouteAction = (): void => {
    const pending = pendingRouteAction();
    if (pending !== null) {
      executeRouteAction(pending.action, pending.assignmentId, pending.opener);
    }
  };

  const routeConfirmation = () => {
    const pending = pendingRouteAction();
    if (pending === null) {
      return undefined;
    }
    const label = pending.action === 'pause' ? 'Pause Route' : 'Delete Route';
    return {
      title: label,
      message: pending.message,
      confirmLabel: label,
      onConfirm: confirmRouteAction,
      onCancel: cancelRouteAction,
    };
  };

  const handleFocusEndpoints = (origin: LatLon, destination: LatLon): void => {
    if (pendingRouteAction() !== null) {
      return;
    }
    closeRouteWorkspace();
    handleFocusRoute(
      { startUnit: latLonToUnitVec3(origin), endUnit: latLonToUnitVec3(destination) },
      origin,
    );
  };

  const cancelAirportPairing = (): void => {
    setPairOriginAirportId(null);
    setPairDestinationAirportId(null);
    setPairingFeedback(null);
  };

  const completeAirportPair = (destination: AirportNodeVM): void => {
    const originId = pairOriginAirportId();
    const context = readyContext();
    if (originId === null || context === null) return;
    if (destination.id === originId) {
      setPairDestinationAirportId(null);
      setPairingFeedback('Choose a different active airport for the destination.');
      setSelected({ type: 'airport', id: originId });
      return;
    }
    setPairDestinationAirportId(destination.id);
    setPairingFeedback(null);
    setSelected({ type: 'airport', id: destination.id });
  };

  const clearAirportPairDestination = (): void => {
    const originId = pairOriginAirportId();
    if (originId === null) return;
    setPairDestinationAirportId(null);
    setPairingFeedback(null);
    setSelected({ type: 'airport', id: originId });
  };

  const openPairedWorkspace = (opener: HTMLElement): void => {
    const originId = pairOriginAirportId();
    const destinationId = pairDestinationAirportId();
    const context = readyContext();
    if (originId === null || destinationId === null || context === null) return;
    const matches = pairMatches();
    if (matches.length === 0) {
      setPairFilter(null);
      setRouteSetup({
        step: 'aircraft',
        lockedEndpoints: true,
        originAirportId: originId,
        destinationAirportId: destinationId,
        airframeId: null,
        stagedState: null,
        serviceDraft: null,
        confirmedAssignment: null,
      });
      setRouteWorkspace({ kind: 'create', opener });
      return;
    }
    if (matches.length === 1) {
      const [assignment] = matches;
      if (assignment === undefined) return;
      setPairFilter(null);
      setEditingRoute(assignment);
      setEditingDraft(null);
      setRouteWorkspace({ kind: 'edit', opener });
      return;
    }
    setPairFilter([originId, destinationId]);
    setRouteWorkspace({ kind: 'table', opener });
  };

  const handleInspectorSelection = (entity: SelectionEntity | null): void => {
    if (entity === null) {
      cancelAirportPairing();
      setSelected(null);
      return;
    }
    const originId = pairOriginAirportId();
    if (originId !== null) {
      if (entity.type !== 'airport') {
        setPairingFeedback('Select a different active airport for the destination.');
        setSelected({ type: 'airport', id: originId });
        return;
      }
      const destination = viewModel()?.airportsById[entity.id];
      if (destination !== undefined) completeAirportPair(destination);
      return;
    }
    setSelected(entity);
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
      case 'save':
        setSaveWarning(null);
        return;
    }
  };

  onMount(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) {
        return;
      }
      if (pendingRouteAction() !== null) {
        event.preventDefault();
        cancelRouteAction();
        return;
      }
      if (routeWorkspace() !== null) {
        event.preventDefault();
        closeRouteWorkspace();
        return;
      }
      if (attributionOpen()) {
        event.preventDefault();
        setAttributionOpen(false);
        return;
      }
      if (selected() !== null) {
        event.preventDefault();
        if (pairOriginAirportId() !== null) {
          cancelAirportPairing();
        }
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
    <div
      ref={(hud) => {
        createRenderEffect(() => {
          hud.toggleAttribute('inert', routeWorkspace() !== null);
        });
      }}
      class="relative flex h-dvh w-full max-w-full flex-col overflow-hidden bg-slate-950 text-slate-100"
    >
      <Show when={readyContext()} fallback={<CompactHeader />}>
        <TopBar
          playerAirlineName={playerAirlineName()}
          playerCash={playerCash()}
          lastTurn={playerTurnMetrics()}
          turnLabel={turnLabel()}
          onNextTurn={handleNextTurn}
        />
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
                  onSelect={handleInspectorSelection}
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
                  onSelect={handleInspectorSelection}
                  onFocusAirport={handleFocusAirport}
                  onFocusRoute={handleFocusRoute}
                  pairOriginAirportId={pairOriginAirportId()}
                  onChooseDestination={(origin) => {
                    setPairOriginAirportId(origin.id);
                    setPairDestinationAirportId(null);
                    setPairingFeedback(null);
                    setSelected({ type: 'airport', id: origin.id });
                    handleFocusAirport(origin);
                  }}
                  onCancelPairing={cancelAirportPairing}
                  onCompleteAirportPair={completeAirportPair}
                  onClearAirportPairDestination={clearAirportPairDestination}
                  pairDestinationAirportId={pairDestinationAirportId()}
                  pairMatchCount={pairMatches().length}
                  pairingFeedback={pairingFeedback()}
                  onOpenPairedWorkspace={openPairedWorkspace}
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
                  onOpenRouteWorkspace={(kind, opener) => {
                    cancelAirportPairing();
                    setPairFilter(null);
                    setRouteSetup(null);
                    setRouteWorkspace({ kind, opener });
                  }}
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

      <Show when={routeWorkspace()?.kind} keyed>
        {(kind) => (
          <RouteDialog
            title={
              kind === 'table' ? 'View Routes' : kind === 'edit' ? 'Edit Route' : 'Create New Route'
            }
            onClose={closeRouteWorkspace}
            confirmation={routeConfirmation()}
            error={routeActionError()}
            warning={saveWarning()}
          >
            <Show when={kind === 'table'}>
              <RouteTable
                rows={routeRows()}
                filteredPair={pairFilter()}
                onClearFilter={() => setPairFilter(null)}
                onAction={handleRouteAction}
                onFocusEndpoints={handleFocusEndpoints}
                onCreate={() => {
                  setRouteSetup(null);
                  setRouteWorkspace((current) =>
                    current === null ? null : { ...current, kind: 'create' },
                  );
                }}
              />
            </Show>
            <Show when={kind === 'edit'}>
              <Show when={readyContext()}>
                {(context) => {
                  const route = editingRoute();
                  return route === null ? null : (
                    <ServiceStep
                      state={context().simState}
                      world={context().resolvedWorld}
                      snapshot={lastTurn()?.demandSnapshot ?? previewSnapshot()}
                      airframeId={route.airframeId}
                      originAirportId={route.originAirportId}
                      destinationAirportId={route.destinationAirportId}
                      editing={route}
                      draft={editingDraft()}
                      onDraftChange={setEditingDraft}
                      onBack={() => {
                        setEditingRoute(null);
                        setEditingDraft(null);
                        setRouteActionError(null);
                        setRouteWorkspace((workspace) =>
                          workspace === null ? null : { ...workspace, kind: 'table' },
                        );
                      }}
                      onConfirm={saveRouteEdit}
                    />
                  );
                }}
              </Show>
            </Show>
            <Show when={kind === 'create' ? readyContext() : null}>
              {(context) => (
                <Show when={viewModel()}>
                  {(currentViewModel) => (
                    <>
                      <Show when={routeSetup()?.step === 'service' && routeSetup() !== null}>
                        <Show
                          when={routeSetup()?.confirmedAssignment}
                          fallback={
                            <ServiceStep
                              state={routeSetup()?.stagedState ?? context().simState}
                              world={context().resolvedWorld}
                              snapshot={lastTurn()?.demandSnapshot ?? previewSnapshot()}
                              airframeId={routeSetup()?.airframeId ?? ''}
                              originAirportId={routeSetup()?.originAirportId ?? ''}
                              destinationAirportId={routeSetup()?.destinationAirportId ?? ''}
                              draft={routeSetup()?.serviceDraft ?? null}
                              onDraftChange={(serviceDraft) =>
                                setRouteSetup((current) =>
                                  current === null ? null : { ...current, serviceDraft },
                                )
                              }
                              onBack={() =>
                                setRouteSetup((current) =>
                                  current === null ? null : { ...current, step: 'aircraft' },
                                )
                              }
                              onConfirm={confirmRouteCreation}
                            />
                          }
                        >
                          {(assignment) => (
                            <RouteOpenedSummary
                              assignment={assignment()}
                              state={context().simState}
                              world={context().resolvedWorld}
                              onDone={closeRouteWorkspace}
                            />
                          )}
                        </Show>
                      </Show>
                      <Show when={routeSetup()?.step === 'aircraft' && routeSetup() !== null}>
                        <AircraftStep
                          state={context().simState}
                          world={context().resolvedWorld}
                          originAirportId={routeSetup()?.originAirportId ?? ''}
                          destinationAirportId={routeSetup()?.destinationAirportId ?? ''}
                          lockedEndpoints={routeSetup()?.lockedEndpoints === true}
                          onBack={() =>
                            setRouteSetup((current) =>
                              current === null ? null : { ...current, step: 'airports' },
                            )
                          }
                          onSelect={(airframeId, stagedState) =>
                            setRouteSetup((current) =>
                              current === null
                                ? null
                                : {
                                    ...current,
                                    step: 'service',
                                    airframeId,
                                    stagedState,
                                    serviceDraft:
                                      current.airframeId === airframeId
                                        ? current.serviceDraft
                                        : null,
                                    confirmedAssignment: null,
                                  },
                            )
                          }
                          canGrantStarter={
                            grantStarterAircraft(context().simState, context().resolvedWorld) !==
                            null
                          }
                          onGrantStarter={() => {
                            const nextState = grantStarterAircraft(
                              context().simState,
                              context().resolvedWorld,
                            );
                            if (nextState !== null) commitState(nextState);
                          }}
                        />
                      </Show>
                      <Show when={routeSetup()?.step === 'airports' || routeSetup() === null}>
                        <AirportStep
                          world={context().resolvedWorld}
                          state={context().simState}
                          viewModel={currentViewModel()}
                          snapshot={lastTurn()?.demandSnapshot ?? previewSnapshot()}
                          settled={lastTurn() !== null}
                          initialOriginAirportId={routeSetup()?.originAirportId ?? ''}
                          initialDestinationAirportId={routeSetup()?.destinationAirportId ?? ''}
                          onContinue={(originAirportId, destinationAirportId) =>
                            setRouteSetup((current) => {
                              const samePair =
                                current?.originAirportId === originAirportId &&
                                current.destinationAirportId === destinationAirportId;
                              return {
                                step: 'aircraft',
                                lockedEndpoints: false,
                                originAirportId,
                                destinationAirportId,
                                airframeId: samePair ? current.airframeId : null,
                                stagedState: samePair ? current.stagedState : null,
                                serviceDraft: samePair ? current.serviceDraft : null,
                                confirmedAssignment: null,
                              };
                            })
                          }
                        />
                      </Show>
                    </>
                  )}
                </Show>
              )}
            </Show>
          </RouteDialog>
        )}
      </Show>
    </div>
  );
}
