import { Group, PerspectiveCamera, Scene } from 'three';
import { createDefaultOverlayVisibility } from '@/renderer/globe/layersConfig';
import { createOverlayRegistry } from '@/renderer/globe/overlayRegistry';
import { createAirportsOverlay } from '@/renderer/globe/overlays/airportsOverlay';
import { createAtmosphereOverlay } from '@/renderer/globe/overlays/atmosphereOverlay';
import { createBordersOverlay } from '@/renderer/globe/overlays/bordersOverlay';
import { createCatchmentsOverlay } from '@/renderer/globe/overlays/catchmentsOverlay';
import { createOdDemandOverlay } from '@/renderer/globe/overlays/odDemandOverlay';
import { createRoutesOverlay } from '@/renderer/globe/overlays/routesOverlay';
import { createTerrainOverlay } from '@/renderer/globe/overlays/terrainOverlay';
import type {
  GlobeOverlay,
  GlobeOverlayContext,
  GlobeSceneOptions,
  GlobeSceneView,
} from '@/renderer/globe/types';
import {
  CAMERA_MIN_VELOCITY_DEG_PER_SEC,
  clampCameraState,
  clampCameraZoom,
  computeCameraBasis,
  stepCameraDamping,
  stepCameraFlyTo,
  type CameraVelocity,
} from '@/renderer/math/cameraMath';
import { pickEntity } from '@/renderer/math/picking';
import { createRenderRuntime } from '@/renderer/runtime/createRenderRuntime';
import type { SceneMountContext } from '@/renderer/runtime/types';
import {
  CAMERA_FAR,
  CAMERA_FOV_DEG,
  CAMERA_NEAR,
  CAMERA_PRESET_GLOBAL,
  type CameraState,
  type GlobeRenderState,
  type GlobeView,
  type GlobeViewModel,
  type OverlayDescriptor,
  type PointerKind,
  type SelectionEntity,
} from '@/renderer/types';
import { filterVisibleRoutes } from '@/renderer/viewModel';

export const CLICK_DRAG_THRESHOLD_PX = 6;
const MAX_FRAME_DT_SEC = 0.1;
const MAX_ANGULAR_VELOCITY_DEG_PER_SEC = 360;
const VELOCITY_STALE_MS = 120;
const WHEEL_ZOOM_SENSITIVITY = 0.0015;
const BASE_DRAG_DEG_PER_VIEWPORT_HEIGHT = 140;

interface ActivePointer {
  x: number;
  y: number;
  readonly startX: number;
  readonly startY: number;
  readonly pointerType: string;
  lastTimeMs: number;
}

function createInitialRenderState(visibility: GlobeRenderState['visibility']): GlobeRenderState {
  return {
    filters: {
      airlineId: 'ALL',
      cabinClass: 'ALL',
      spillOnly: false,
      terrainPreset: 'earth',
    },
    selected: null,
    hovered: null,
    visibility,
  };
}

function isSameEntity(a: SelectionEntity | null, b: SelectionEntity | null): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  return a.type === b.type && a.id === b.id;
}

function clampVelocity(value: number): number {
  if (value > MAX_ANGULAR_VELOCITY_DEG_PER_SEC) {
    return MAX_ANGULAR_VELOCITY_DEG_PER_SEC;
  }
  if (value < -MAX_ANGULAR_VELOCITY_DEG_PER_SEC) {
    return -MAX_ANGULAR_VELOCITY_DEG_PER_SEC;
  }
  return value;
}

function resolvePointerKind(pointerType: string): PointerKind {
  return pointerType === 'touch' ? 'touch' : 'mouse';
}

function getPinchDistance(pointers: ReadonlyMap<number, ActivePointer>): number | null {
  const values = Array.from(pointers.values());
  const first = values[0];
  const second = values[1];
  if (first === undefined || second === undefined) {
    return null;
  }
  return Math.hypot(second.x - first.x, second.y - first.y);
}

export function createGlobeScene(options: GlobeSceneOptions = {}): GlobeSceneView {
  const registry = createOverlayRegistry();
  const overrideMap = new Map<string, GlobeOverlay>();
  for (const overlay of options.overrideOverlays ?? []) {
    const id = overlay.descriptor.id;
    if (overrideMap.has(id)) {
      throw new Error(`Override overlay "${id}" is already specified.`);
    }
    overrideMap.set(id, overlay);
  }
  const registerBuiltIn = (id: string, create: () => GlobeOverlay): void => {
    const replacement = overrideMap.get(id);
    if (replacement !== undefined) {
      overrideMap.delete(id);
      registry.register(replacement);
      return;
    }
    registry.register(create());
  };
  if (options.includeDefaultOverlays !== false) {
    registerBuiltIn('terrain', () => createTerrainOverlay(options.terrainSource));
    registerBuiltIn('borders', () => createBordersOverlay());
    registerBuiltIn('catchments', () => createCatchmentsOverlay());
    registerBuiltIn('odDemand', () => createOdDemandOverlay());
    registerBuiltIn('routes', () => createRoutesOverlay());
    registerBuiltIn('airports', () => createAirportsOverlay());
    registerBuiltIn('atmosphere', () => createAtmosphereOverlay());
  }
  if (overrideMap.size > 0) {
    const unusedIds = Array.from(overrideMap.keys()).join(', ');
    throw new Error(`Override overlay id(s) did not match any built-in overlay: ${unusedIds}.`);
  }
  if (options.extraOverlays !== undefined) {
    for (const overlay of options.extraOverlays) {
      registry.register(overlay);
    }
  }

  let cameraState: CameraState = clampCameraState(options.initialCamera ?? CAMERA_PRESET_GLOBAL);
  let velocity: CameraVelocity = { latPerSec: 0, lonPerSec: 0 };
  let flyToTarget: CameraState | null = null;
  let lastFrameMs: number | null = null;
  let paused = false;
  let disposed = false;

  let mountCtx: SceneMountContext | null = null;
  let overlayCtx: GlobeOverlayContext | null = null;
  let latestViewportSize: { width: number; height: number; dpr: number } | null = null;
  let threeScene: Scene | null = null;
  let threeCamera: PerspectiveCamera | null = null;
  let detachListeners: (() => void) | null = null;
  let unsubSchedulerState: (() => void) | null = null;

  let currentVm: GlobeViewModel | null = null;
  let currentState: GlobeRenderState = createInitialRenderState(
    createDefaultOverlayVisibility(registry.getDescriptors()),
  );
  let lastHovered: SelectionEntity | null = null;
  let movedBeyondThreshold = false;
  let lastPinchDistance: number | null = null;
  let lastMoveTimeMs = 0;

  const activePointers = new Map<number, ActivePointer>();
  const selectListeners = new Set<(entity: SelectionEntity | null) => void>();
  const hoverListeners = new Set<(entity: SelectionEntity | null) => void>();
  const renderActivityListeners = new Set<(active: boolean) => void>();
  const statusListeners = new Set<(message: string | null) => void>();

  const isReducedMotion = (): boolean => {
    if (options.reducedMotion !== undefined) {
      return options.reducedMotion;
    }
    return mountCtx?.reducedMotion ?? false;
  };

  const emitSelect = (entity: SelectionEntity | null): void => {
    for (const listener of selectListeners) {
      listener(entity);
    }
  };

  const emitHover = (entity: SelectionEntity | null): void => {
    if (isSameEntity(lastHovered, entity)) {
      return;
    }
    lastHovered = entity;
    for (const listener of hoverListeners) {
      listener(entity);
    }
  };

  const emitRenderActivity = (active: boolean): void => {
    for (const listener of renderActivityListeners) {
      listener(active);
    }
  };

  const updateCameraTransform = (): void => {
    if (threeCamera === null) {
      return;
    }
    const basis = computeCameraBasis(cameraState);
    threeCamera.position.set(basis.eye.x, basis.eye.y, basis.eye.z);
    threeCamera.lookAt(0, 0, 0);
  };

  const cancelInteraction = (): void => {
    activePointers.clear();
    movedBeyondThreshold = false;
    lastPinchDistance = null;
    velocity = { latPerSec: 0, lonPerSec: 0 };
    flyToTarget = null;
    lastFrameMs = null;
    emitHover(null);
  };

  const getViewportDimensions = (): { width: number; height: number } => {
    if (mountCtx === null) {
      return { width: 1, height: 1 };
    }
    const size = mountCtx.getViewportSize();
    return {
      width: Math.max(1, size.width),
      height: Math.max(1, size.height),
    };
  };

  const pickAtClientPoint = (
    clientX: number,
    clientY: number,
    pointerKind: PointerKind,
  ): SelectionEntity | null => {
    if (currentVm === null || mountCtx === null) {
      return null;
    }
    const canvas = mountCtx.canvas;
    const rect = canvas.getBoundingClientRect();
    const fallback = getViewportDimensions();
    const width = rect.width > 0 ? rect.width : fallback.width;
    const height = rect.height > 0 ? rect.height : fallback.height;
    const pointerX = clientX - rect.left;
    const pointerY = clientY - rect.top;
    const visibility = registry.getVisibility();
    const airports = visibility.airports !== false ? currentVm.airports : [];
    const routes =
      visibility.routes !== false
        ? filterVisibleRoutes(currentVm.routes, currentState.filters)
        : [];

    const hit = pickEntity({
      projectionMode: 'perspective',
      camera: cameraState,
      viewport: { width, height },
      pointerX,
      pointerY,
      pointerKind,
      airports,
      routes,
    });
    if (hit === null) {
      return null;
    }
    return { type: hit.type, id: hit.id };
  };

  const attachCanvasListeners = (canvas: HTMLCanvasElement): (() => void) => {
    const handlePointerDown = (event: PointerEvent): void => {
      if (disposed || paused) {
        return;
      }
      if (event.pointerType === 'mouse' && event.button !== 0) {
        return;
      }
      if (typeof canvas.setPointerCapture === 'function') {
        try {
          canvas.setPointerCapture(event.pointerId);
        } catch {
          void 0;
        }
      }
      const isFirstPointer = activePointers.size === 0;
      activePointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
        startX: event.clientX,
        startY: event.clientY,
        pointerType: event.pointerType,
        lastTimeMs: event.timeStamp,
      });
      if (isFirstPointer) {
        movedBeyondThreshold = false;
      }
      velocity = { latPerSec: 0, lonPerSec: 0 };
      flyToTarget = null;
      lastFrameMs = null;
      if (activePointers.size >= 2) {
        lastPinchDistance = getPinchDistance(activePointers);
        movedBeyondThreshold = true;
      }
    };

    const handlePointerMove = (event: PointerEvent): void => {
      if (disposed || paused) {
        return;
      }
      const pointer = activePointers.get(event.pointerId);
      if (pointer === undefined) {
        if (event.pointerType === 'touch') {
          return;
        }
        emitHover(pickAtClientPoint(event.clientX, event.clientY, 'mouse'));
        return;
      }

      const prevX = pointer.x;
      const prevY = pointer.y;
      const prevTimeMs = pointer.lastTimeMs;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      pointer.lastTimeMs = event.timeStamp;

      if (activePointers.size >= 2) {
        const nextPinch = getPinchDistance(activePointers);
        if (nextPinch !== null && lastPinchDistance !== null && lastPinchDistance > 0) {
          cameraState = clampCameraState({
            lat: cameraState.lat,
            lon: cameraState.lon,
            zoom: clampCameraZoom(cameraState.zoom * (nextPinch / lastPinchDistance)),
          });
          updateCameraTransform();
          mountCtx?.scheduler.invalidate();
        }
        lastPinchDistance = nextPinch;
        emitHover(null);
        return;
      }

      const totalTravel = Math.hypot(
        event.clientX - pointer.startX,
        event.clientY - pointer.startY,
      );
      if (!movedBeyondThreshold && totalTravel < CLICK_DRAG_THRESHOLD_PX) {
        return;
      }

      movedBeyondThreshold = true;
      emitHover(null);

      const dx = event.clientX - prevX;
      const dy = event.clientY - prevY;
      const viewport = getViewportDimensions();
      const degPerPx =
        BASE_DRAG_DEG_PER_VIEWPORT_HEIGHT / Math.max(200, viewport.height) / cameraState.zoom;
      const deltaLon = -dx * degPerPx;
      const deltaLat = dy * degPerPx;

      cameraState = clampCameraState({
        lat: cameraState.lat + deltaLat,
        lon: cameraState.lon + deltaLon,
        zoom: cameraState.zoom,
      });
      updateCameraTransform();

      const dtSec = (event.timeStamp - prevTimeMs) / 1000;
      if (dtSec > 0 && dtSec <= MAX_FRAME_DT_SEC) {
        velocity = {
          latPerSec: clampVelocity(deltaLat / dtSec),
          lonPerSec: clampVelocity(deltaLon / dtSec),
        };
        lastMoveTimeMs = event.timeStamp;
      }
      mountCtx?.scheduler.invalidate();
    };

    const handlePointerUp = (event: PointerEvent): void => {
      const pointer = activePointers.get(event.pointerId);
      if (pointer === undefined) {
        return;
      }
      if (typeof canvas.releasePointerCapture === 'function') {
        try {
          canvas.releasePointerCapture(event.pointerId);
        } catch {
          void 0;
        }
      }
      const wasSinglePointer = activePointers.size === 1;
      const totalTravel = Math.hypot(
        event.clientX - pointer.startX,
        event.clientY - pointer.startY,
      );
      const isTouch = pointer.pointerType === 'touch';
      activePointers.delete(event.pointerId);
      if (activePointers.size < 2) {
        lastPinchDistance = null;
      }

      if (wasSinglePointer) {
        const isClick = !movedBeyondThreshold && totalTravel < CLICK_DRAG_THRESHOLD_PX;
        movedBeyondThreshold = false;
        if (isClick) {
          velocity = { latPerSec: 0, lonPerSec: 0 };
          if (isTouch) {
            emitHover(null);
          }
          emitSelect(
            pickAtClientPoint(
              event.clientX,
              event.clientY,
              resolvePointerKind(pointer.pointerType),
            ),
          );
        } else {
          if (isTouch) {
            emitHover(null);
          }
          const isStale = event.timeStamp - lastMoveTimeMs > VELOCITY_STALE_MS;
          const hasVelocity =
            Math.abs(velocity.latPerSec) >= CAMERA_MIN_VELOCITY_DEG_PER_SEC ||
            Math.abs(velocity.lonPerSec) >= CAMERA_MIN_VELOCITY_DEG_PER_SEC;
          if (isReducedMotion() || isStale || !hasVelocity) {
            velocity = { latPerSec: 0, lonPerSec: 0 };
          } else {
            lastFrameMs = null;
            mountCtx?.scheduler.invalidate();
          }
        }
      }
    };

    const handlePointerCancel = (): void => {
      cancelInteraction();
    };

    const handlePointerLeave = (): void => {
      if (activePointers.size === 0) {
        emitHover(null);
      }
    };

    const handleWheel = (event: WheelEvent): void => {
      if (disposed || paused) {
        return;
      }
      event.preventDefault();
      flyToTarget = null;
      const zoomFactor = Math.exp(-event.deltaY * WHEEL_ZOOM_SENSITIVITY);
      cameraState = clampCameraState({
        lat: cameraState.lat,
        lon: cameraState.lon,
        zoom: clampCameraZoom(cameraState.zoom * zoomFactor),
      });
      updateCameraTransform();
      mountCtx?.scheduler.invalidate();
    };

    const handleBlur = (): void => {
      cancelInteraction();
    };

    const handleVisibilityChange = (): void => {
      if (document.hidden) {
        cancelInteraction();
      }
    };

    canvas.addEventListener('pointerdown', handlePointerDown);
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('pointercancel', handlePointerCancel);
    canvas.addEventListener('pointerleave', handlePointerLeave);
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return (): void => {
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointercancel', handlePointerCancel);
      canvas.removeEventListener('pointerleave', handlePointerLeave);
      canvas.removeEventListener('wheel', handleWheel);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  };

  const cleanupMount = (): void => {
    cancelInteraction();
    if (unsubSchedulerState !== null) {
      unsubSchedulerState();
      unsubSchedulerState = null;
    }
    if (detachListeners !== null) {
      detachListeners();
      detachListeners = null;
    }
    try {
      registry.disposeAll();
    } finally {
      threeScene = null;
      threeCamera = null;
      overlayCtx = null;
      mountCtx = null;
      latestViewportSize = null;
    }
  };

  return {
    id: 'globe',
    engineKind: 'webgl',

    registerOverlay(overlay: GlobeOverlay): void {
      registry.register(overlay);
      currentState = {
        ...currentState,
        visibility: registry.getVisibility(),
      };
      mountCtx?.scheduler.invalidate();
    },

    getCameraState(): CameraState {
      return cameraState;
    },

    getOverlays(): readonly OverlayDescriptor[] {
      return registry.getDescriptors();
    },

    mount(ctx: SceneMountContext): void {
      if (disposed) {
        return;
      }
      if (mountCtx !== null) {
        cleanupMount();
      }
      mountCtx = ctx;
      const size = ctx.getViewportSize();
      latestViewportSize = { width: size.width, height: size.height, dpr: size.dpr };
      const aspect = Math.max(1, size.width) / Math.max(1, size.height);
      const scene = new Scene();
      const camera = new PerspectiveCamera(CAMERA_FOV_DEG, aspect, CAMERA_NEAR, CAMERA_FAR);
      const root = new Group();
      root.name = 'globe-root';
      scene.add(root);

      threeScene = scene;
      threeCamera = camera;
      overlayCtx = {
        root,
        scheduler: ctx.scheduler,
        resources: ctx.resources,
        qualityTier: ctx.qualityTier,
        getViewportSize: () => latestViewportSize ?? ctx.getViewportSize(),
      };

      updateCameraTransform();
      registry.mountAll(overlayCtx);
      registry.updateAll(currentVm, currentState, overlayCtx);

      detachListeners = attachCanvasListeners(ctx.canvas);
      unsubSchedulerState = ctx.scheduler.onStateChange((active) => {
        emitRenderActivity(active);
      });
      ctx.resources.registerCleanup(() => {
        if (detachListeners !== null) {
          detachListeners();
          detachListeners = null;
        }
        if (unsubSchedulerState !== null) {
          unsubSchedulerState();
          unsubSchedulerState = null;
        }
      });

      ctx.scheduler.invalidate();
    },

    resize(width: number, height: number, dpr?: number): void {
      const nextDpr = dpr ?? latestViewportSize?.dpr ?? mountCtx?.getViewportSize().dpr ?? 1;
      latestViewportSize = { width, height, dpr: nextDpr };
      if (threeCamera === null) {
        return;
      }
      threeCamera.aspect = Math.max(1, width) / Math.max(1, height);
      threeCamera.updateProjectionMatrix();
      if (overlayCtx !== null) {
        registry.notifyResize(overlayCtx);
      }
      mountCtx?.scheduler.invalidate();
    },

    renderFrame(nowMs: number): boolean {
      if (disposed || mountCtx === null || threeScene === null || threeCamera === null) {
        return false;
      }

      const dtSec =
        lastFrameMs === null
          ? 0
          : Math.min(MAX_FRAME_DT_SEC, Math.max(0, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      let keepAnimating = false;
      if (flyToTarget !== null) {
        const step = stepCameraFlyTo(cameraState, flyToTarget, dtSec, isReducedMotion());
        cameraState = step.camera;
        if (!step.active) {
          flyToTarget = null;
        }
        keepAnimating = step.active;
      } else if (
        activePointers.size === 0 &&
        (Math.abs(velocity.latPerSec) >= CAMERA_MIN_VELOCITY_DEG_PER_SEC ||
          Math.abs(velocity.lonPerSec) >= CAMERA_MIN_VELOCITY_DEG_PER_SEC)
      ) {
        const step = stepCameraDamping(cameraState, velocity, dtSec);
        cameraState = step.camera;
        velocity = step.velocity;
        keepAnimating = step.active;
      }

      updateCameraTransform();
      mountCtx.renderOnce(threeScene, threeCamera);

      if (!keepAnimating) {
        lastFrameMs = null;
      }
      return keepAnimating;
    },

    setPaused(nextPaused: boolean): void {
      paused = nextPaused;
      if (paused) {
        cancelInteraction();
      }
    },

    setViewModel(vm: GlobeViewModel): void {
      currentVm = vm;
      if (overlayCtx !== null) {
        registry.updateAll(currentVm, currentState, overlayCtx);
      }
      mountCtx?.scheduler.invalidate();
    },

    setRenderState(state: GlobeRenderState): void {
      for (const [id, visible] of Object.entries(state.visibility)) {
        registry.setVisible(id, visible);
      }
      const mergedState: GlobeRenderState = {
        ...state,
        visibility: registry.getVisibility(),
      };
      currentState = mergedState;
      if (overlayCtx !== null) {
        registry.updateAll(currentVm, mergedState, overlayCtx);
      }
      mountCtx?.scheduler.invalidate();
    },

    focusView(target: CameraState, instant = false): void {
      const clamped = clampCameraState(target);
      velocity = { latPerSec: 0, lonPerSec: 0 };
      lastFrameMs = null;
      if (instant || isReducedMotion()) {
        cameraState = clamped;
        flyToTarget = null;
        updateCameraTransform();
      } else {
        flyToTarget = clamped;
      }
      mountCtx?.scheduler.invalidate();
    },

    setOverlayVisible(overlayId: string, visible: boolean): void {
      registry.setVisible(overlayId, visible);
      currentState = {
        ...currentState,
        visibility: registry.getVisibility(),
      };
      mountCtx?.scheduler.invalidate();
    },

    onSelect(cb: (entity: SelectionEntity | null) => void): () => void {
      selectListeners.add(cb);
      return (): void => {
        selectListeners.delete(cb);
      };
    },

    onHover(cb: (entity: SelectionEntity | null) => void): () => void {
      hoverListeners.add(cb);
      return (): void => {
        hoverListeners.delete(cb);
      };
    },

    onRenderActivity(cb: (active: boolean) => void): () => void {
      renderActivityListeners.add(cb);
      return (): void => {
        renderActivityListeners.delete(cb);
      };
    },

    onStatusMessage(cb: (message: string | null) => void): () => void {
      statusListeners.add(cb);
      return (): void => {
        statusListeners.delete(cb);
      };
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      try {
        cleanupMount();
      } finally {
        selectListeners.clear();
        hoverListeners.clear();
        renderActivityListeners.clear();
        statusListeners.clear();
      }
    },
  };
}

export type MountWebGLGlobeResult =
  | {
      readonly ok: true;
      readonly view: GlobeView;
      readonly onContextLost: (cb: () => void) => () => void;
    }
  | { readonly ok: false; readonly reason: 'webgl-unavailable' };

export function mountWebGLGlobe(hostElement: HTMLElement): MountWebGLGlobeResult {
  const runtimeResult = createRenderRuntime();
  if (!runtimeResult.ok) {
    return { ok: false, reason: 'webgl-unavailable' };
  }
  const runtime = runtimeResult.runtime;
  let scene: GlobeSceneView | undefined;
  try {
    scene = createGlobeScene();
    runtime.attachScene(scene, hostElement);
  } catch (error) {
    if (scene !== undefined) {
      try {
        scene.dispose();
      } catch {
        void 0;
      }
    }
    try {
      runtime.dispose();
    } catch {
      void 0;
    }
    throw error;
  }

  const mountedScene = scene;
  let disposed = false;
  const view: GlobeView = {
    engineKind: 'webgl',
    getOverlays: (): readonly OverlayDescriptor[] => mountedScene.getOverlays(),
    setViewModel: (vm: GlobeViewModel): void => {
      mountedScene.setViewModel(vm);
    },
    setRenderState: (state: GlobeRenderState): void => {
      mountedScene.setRenderState(state);
    },
    focusView: (target: CameraState, instant?: boolean): void => {
      mountedScene.focusView(target, instant);
    },
    setOverlayVisible: (overlayId: string, visible: boolean): void => {
      mountedScene.setOverlayVisible(overlayId, visible);
    },
    onSelect: (cb: (entity: SelectionEntity | null) => void): (() => void) =>
      mountedScene.onSelect(cb),
    onHover: (cb: (entity: SelectionEntity | null) => void): (() => void) =>
      mountedScene.onHover(cb),
    onRenderActivity: (cb: (active: boolean) => void): (() => void) =>
      mountedScene.onRenderActivity(cb),
    onStatusMessage: (cb: (message: string | null) => void): (() => void) =>
      mountedScene.onStatusMessage(cb),
    dispose: (): void => {
      if (disposed) {
        return;
      }
      disposed = true;
      let firstError: Error | undefined;
      const recordError = (error: unknown): void => {
        if (firstError === undefined) {
          firstError = error instanceof Error ? error : new Error(String(error));
        }
      };
      try {
        runtime.detachCurrentScene(false);
      } catch (error) {
        recordError(error);
      }
      try {
        mountedScene.dispose();
      } catch (error) {
        recordError(error);
      }
      try {
        runtime.dispose();
      } catch (error) {
        recordError(error);
      }
      if (firstError !== undefined) {
        throw firstError;
      }
    },
  };

  return {
    ok: true,
    view,
    onContextLost: (cb: () => void): (() => void) => runtime.onContextLost(cb),
  };
}
