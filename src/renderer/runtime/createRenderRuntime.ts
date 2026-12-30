import { WebGLRenderer } from 'three';
import {
  detectQualityTier,
  detectReducedMotion,
  resolveMaxDpr,
} from '@/renderer/runtime/qualityTier';
import { createResourceRegistry } from '@/renderer/runtime/resourceRegistry';
import { createRenderScheduler } from '@/renderer/runtime/scheduler';
import type {
  RenderRuntime,
  RenderRuntimeOptions,
  RenderRuntimeResult,
  RenderScheduler,
  ResourceRegistry,
  RuntimeViewportSize,
  SceneModule,
  WebGLRendererFactoryParams,
  WebGLRendererLike,
} from '@/renderer/runtime/types';

interface ScopedSchedulerHandle {
  readonly scheduler: RenderScheduler;
  suspend(): void;
  resume(): void;
  dispose(): void;
}

interface SceneEntry {
  readonly resources: ResourceRegistry;
  readonly schedulerHandle: ScopedSchedulerHandle;
}

function captureError(error: unknown, current: Error | undefined): Error {
  if (current !== undefined) {
    return current;
  }
  return error instanceof Error ? error : new Error(String(error));
}

function createDefaultRenderer(params: WebGLRendererFactoryParams): WebGLRendererLike {
  return new WebGLRenderer({
    canvas: params.canvas,
    context: params.context,
    antialias: params.antialias,
    alpha: params.alpha,
    powerPreference: params.powerPreference,
  });
}

function readViewportSize(
  hostElement: HTMLElement,
  qualityTier: RenderRuntime['qualityTier'],
): RuntimeViewportSize {
  const rect = hostElement.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width > 0 ? rect.width : hostElement.clientWidth || 1));
  const height = Math.max(
    1,
    Math.floor(rect.height > 0 ? rect.height : hostElement.clientHeight || 1),
  );
  const dpr = resolveMaxDpr(qualityTier, window.devicePixelRatio);
  return { width, height, dpr };
}

function createScopedScheduler(
  root: RenderScheduler,
  prefix: string,
  isCurrent: () => boolean,
  canUnpause: () => boolean,
): ScopedSchedulerHandle {
  let disposed = false;
  let suspended = false;
  const activeLoopKeys = new Set<string>();
  const listenerUnsubs = new Map<(active: boolean) => void, () => void>();

  const toScopedKey = (key: string): string => `${prefix}:${key}`;

  const clearLoops = (): void => {
    for (const key of activeLoopKeys) {
      root.setActiveLoop(toScopedKey(key), false);
    }
    activeLoopKeys.clear();
  };

  const unsubscribeAll = (): void => {
    for (const unsub of listenerUnsubs.values()) {
      unsub();
    }
  };

  const scheduler: RenderScheduler = {
    invalidate(): void {
      if (disposed || suspended || !isCurrent()) {
        return;
      }
      root.invalidate();
    },
    setActiveLoop(key: string, active: boolean): void {
      if (disposed || suspended || !isCurrent()) {
        return;
      }
      if (active) {
        activeLoopKeys.add(key);
      } else {
        activeLoopKeys.delete(key);
      }
      root.setActiveLoop(toScopedKey(key), active);
    },
    setPaused(nextPaused: boolean): void {
      if (disposed || suspended || !isCurrent()) {
        return;
      }
      if (nextPaused) {
        root.setPaused(true);
      } else if (canUnpause()) {
        root.setPaused(false);
      }
    },
    isIdle(): boolean {
      return root.isIdle();
    },
    onStateChange(listener: (active: boolean) => void): () => void {
      if (disposed) {
        return (): void => undefined;
      }
      const existing = listenerUnsubs.get(listener);
      if (existing !== undefined) {
        existing();
      }
      const rootUnsub =
        !suspended && isCurrent() ? root.onStateChange(listener) : (): void => undefined;
      listenerUnsubs.set(listener, rootUnsub);
      return (): void => {
        const currentUnsub = listenerUnsubs.get(listener);
        if (currentUnsub !== undefined) {
          listenerUnsubs.delete(listener);
          currentUnsub();
        }
      };
    },
    dispose(): void {
      handle.dispose();
    },
  };

  const handle: ScopedSchedulerHandle = {
    scheduler,
    suspend(): void {
      if (suspended) {
        return;
      }
      suspended = true;
      clearLoops();
      unsubscribeAll();
      for (const listener of listenerUnsubs.keys()) {
        listenerUnsubs.set(listener, (): void => undefined);
      }
    },
    resume(): void {
      if (disposed || !suspended) {
        return;
      }
      suspended = false;
      for (const listener of Array.from(listenerUnsubs.keys())) {
        listenerUnsubs.set(listener, root.onStateChange(listener));
      }
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      suspended = true;
      clearLoops();
      unsubscribeAll();
      listenerUnsubs.clear();
    },
  };

  return handle;
}

function disposeSceneEntry(scene: SceneModule, entry: SceneEntry): void {
  let firstError: Error | undefined;
  try {
    entry.schedulerHandle.dispose();
  } catch (error) {
    firstError = captureError(error, firstError);
  }
  try {
    scene.dispose();
  } catch (error) {
    firstError = captureError(error, firstError);
  }
  try {
    entry.resources.dispose();
  } catch (error) {
    firstError = captureError(error, firstError);
  }
  if (firstError !== undefined) {
    throw firstError;
  }
}

export function createRenderRuntime(options: RenderRuntimeOptions = {}): RenderRuntimeResult {
  const qualityTier = options.qualityTier ?? detectQualityTier();
  const reducedMotion = options.reducedMotion ?? detectReducedMotion();
  const antialias = qualityTier !== 'low';
  const ownsCanvas = options.canvas === undefined;
  const canvas = options.canvas ?? document.createElement('canvas');
  if (ownsCanvas) {
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
  }

  let context: WebGL2RenderingContext | null;
  try {
    context = canvas.getContext('webgl2', {
      antialias,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch {
    return { ok: false, reason: 'webgl-unavailable' };
  }

  if (context === null) {
    return { ok: false, reason: 'webgl-unavailable' };
  }

  const rendererFactory = options.rendererFactory ?? createDefaultRenderer;
  const renderer = rendererFactory({
    canvas,
    context,
    antialias,
    alpha: false,
    powerPreference: 'high-performance',
  });

  let viewportWidth = 1;
  let viewportHeight = 1;
  let viewportDpr = resolveMaxDpr(qualityTier, window.devicePixelRatio);
  renderer.setPixelRatio(viewportDpr);

  let disposed = false;
  let paused = false;
  let contextLost = false;
  let activeScene: SceneModule | null = null;
  let activeHost: HTMLElement | null = null;
  let activeEntry: SceneEntry | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let nextSceneToken = 1;

  const warmEntries = new Map<SceneModule, SceneEntry>();
  const contextLostListeners = new Set<() => void>();
  const contextRestoredListeners = new Set<() => void>();

  const scheduler = createRenderScheduler({
    onFrame: (nowMs: number): boolean => {
      if (disposed || paused || contextLost || activeScene === null) {
        return false;
      }
      return activeScene.renderFrame(nowMs);
    },
    ...(options.requestAnimationFrame !== undefined
      ? { requestAnimationFrame: options.requestAnimationFrame }
      : {}),
    ...(options.cancelAnimationFrame !== undefined
      ? { cancelAnimationFrame: options.cancelAnimationFrame }
      : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });

  const syncSchedulerPaused = (): void => {
    scheduler.setPaused(paused || contextLost || activeScene === null);
  };

  syncSchedulerPaused();

  const disconnectResizeObserver = (): void => {
    if (resizeObserver === null) {
      return;
    }
    resizeObserver.disconnect();
    resizeObserver = null;
  };

  const syncViewportSize = (force: boolean): void => {
    if (disposed || activeHost === null || activeScene === null) {
      return;
    }
    const next = readViewportSize(activeHost, qualityTier);
    if (
      !force &&
      next.width === viewportWidth &&
      next.height === viewportHeight &&
      next.dpr === viewportDpr
    ) {
      return;
    }
    viewportWidth = next.width;
    viewportHeight = next.height;
    viewportDpr = next.dpr;
    renderer.setPixelRatio(viewportDpr);
    renderer.setSize(viewportWidth, viewportHeight, false);
    activeScene.resize(viewportWidth, viewportHeight, viewportDpr);
    scheduler.invalidate();
  };

  const connectResizeObserver = (hostElement: HTMLElement): void => {
    disconnectResizeObserver();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      syncViewportSize(false);
    });
    observer.observe(hostElement);
    resizeObserver = observer;
  };

  const handleWindowResize = (): void => {
    syncViewportSize(false);
  };

  const handleContextLost = (event: Event): void => {
    event.preventDefault();
    contextLost = true;
    syncSchedulerPaused();
    activeScene?.setPaused(true);
    for (const listener of contextLostListeners) {
      listener();
    }
  };

  const handleContextRestored = (): void => {
    contextLost = false;
    if (!disposed && !paused && activeScene !== null) {
      syncSchedulerPaused();
      activeScene.setPaused(false);
      scheduler.invalidate();
    }
    for (const listener of contextRestoredListeners) {
      listener();
    }
  };

  window.addEventListener('resize', handleWindowResize);
  canvas.addEventListener('webglcontextlost', handleContextLost);
  canvas.addEventListener('webglcontextrestored', handleContextRestored);

  const detachCurrentScene = (keepWarm = false): void => {
    if (activeScene === null || activeEntry === null) {
      return;
    }
    const scene = activeScene;
    const entry = activeEntry;
    activeScene = null;
    activeHost = null;
    activeEntry = null;
    disconnectResizeObserver();
    entry.schedulerHandle.suspend();
    syncSchedulerPaused();

    if (renderer.domElement.parentElement !== null) {
      renderer.domElement.parentElement.removeChild(renderer.domElement);
    }

    let pauseError: Error | undefined;
    try {
      scene.setPaused(true);
    } catch (error) {
      pauseError = captureError(error, pauseError);
    }

    if (keepWarm && !disposed) {
      warmEntries.set(scene, entry);
      if (pauseError !== undefined) {
        throw pauseError;
      }
      return;
    }

    warmEntries.delete(scene);
    try {
      disposeSceneEntry(scene, entry);
    } catch (error) {
      pauseError = captureError(error, pauseError);
    }
    if (pauseError !== undefined) {
      throw pauseError;
    }
  };

  const attachScene = (scene: SceneModule, hostElement: HTMLElement): void => {
    if (disposed) {
      return;
    }

    if (activeScene === scene) {
      if (renderer.domElement.parentElement !== hostElement) {
        hostElement.appendChild(renderer.domElement);
      }
      activeHost = hostElement;
      connectResizeObserver(hostElement);
      syncViewportSize(true);
      syncSchedulerPaused();
      scene.setPaused(paused || contextLost);
      scheduler.invalidate();
      return;
    }

    if (activeScene !== null) {
      detachCurrentScene(false);
    }

    if (renderer.domElement.parentElement !== hostElement) {
      hostElement.appendChild(renderer.domElement);
    }

    const warmEntry = warmEntries.get(scene);
    if (warmEntry !== undefined) {
      warmEntries.delete(scene);
      activeScene = scene;
      activeHost = hostElement;
      activeEntry = warmEntry;
      warmEntry.schedulerHandle.resume();
      connectResizeObserver(hostElement);
      syncViewportSize(true);
      syncSchedulerPaused();
      scene.setPaused(paused || contextLost);
      scheduler.invalidate();
      return;
    }

    const resources = createResourceRegistry();
    const sceneToken = nextSceneToken;
    nextSceneToken += 1;
    const schedulerHandle = createScopedScheduler(
      scheduler,
      `scene-${String(sceneToken)}`,
      () => activeScene === scene && !disposed,
      () => !disposed && !paused && !contextLost && activeScene === scene,
    );
    const entry: SceneEntry = { resources, schedulerHandle };

    activeScene = scene;
    activeHost = hostElement;
    activeEntry = entry;

    const initialSize = readViewportSize(hostElement, qualityTier);
    viewportWidth = initialSize.width;
    viewportHeight = initialSize.height;
    viewportDpr = initialSize.dpr;
    renderer.setPixelRatio(viewportDpr);
    renderer.setSize(viewportWidth, viewportHeight, false);

    try {
      scene.mount({
        get hostElement(): HTMLElement {
          return activeHost ?? hostElement;
        },
        canvas: renderer.domElement,
        scheduler: schedulerHandle.scheduler,
        resources,
        qualityTier,
        reducedMotion,
        renderOnce(threeScene, camera): void {
          if (!disposed && !contextLost) {
            renderer.render(threeScene, camera);
          }
        },
        getViewportSize(): RuntimeViewportSize {
          return {
            width: viewportWidth,
            height: viewportHeight,
            dpr: viewportDpr,
          };
        },
      });
    } catch (error) {
      activeScene = null;
      activeHost = null;
      activeEntry = null;
      schedulerHandle.dispose();
      syncSchedulerPaused();
      if (renderer.domElement.parentElement !== null) {
        renderer.domElement.parentElement.removeChild(renderer.domElement);
      }
      resources.dispose();
      throw error instanceof Error ? error : new Error(String(error));
    }

    connectResizeObserver(hostElement);
    scene.resize(viewportWidth, viewportHeight, viewportDpr);
    syncSchedulerPaused();
    scene.setPaused(paused || contextLost);
    scheduler.invalidate();
  };

  const runtime: RenderRuntime = {
    get qualityTier() {
      return qualityTier;
    },
    get contextLost() {
      return contextLost;
    },
    attachScene,
    detachCurrentScene,
    setPaused(nextPaused: boolean): void {
      if (disposed) {
        return;
      }
      paused = nextPaused;
      syncSchedulerPaused();
      activeScene?.setPaused(paused || contextLost);
    },
    onContextLost(listener: () => void): () => void {
      contextLostListeners.add(listener);
      return (): void => {
        contextLostListeners.delete(listener);
      };
    },
    onContextRestored(listener: () => void): () => void {
      contextRestoredListeners.add(listener);
      return (): void => {
        contextRestoredListeners.delete(listener);
      };
    },
    getActiveSceneId(): string | null {
      return activeScene === null ? null : activeScene.id;
    },
    isIdle(): boolean {
      return scheduler.isIdle();
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      let firstError: Error | undefined;
      const runStep = (fn: () => void): void => {
        try {
          fn();
        } catch (error) {
          firstError = captureError(error, firstError);
        }
      };

      runStep(() => {
        detachCurrentScene(false);
      });
      const pendingWarm = Array.from(warmEntries.entries());
      warmEntries.clear();
      for (const [scene, entry] of pendingWarm) {
        runStep(() => {
          disposeSceneEntry(scene, entry);
        });
      }
      runStep(() => {
        scheduler.dispose();
      });
      runStep(() => {
        disconnectResizeObserver();
      });
      runStep(() => {
        window.removeEventListener('resize', handleWindowResize);
      });
      runStep(() => {
        canvas.removeEventListener('webglcontextlost', handleContextLost);
      });
      runStep(() => {
        canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      });
      contextLostListeners.clear();
      contextRestoredListeners.clear();
      runStep(() => {
        renderer.dispose();
      });
      runStep(() => {
        if (renderer.domElement.parentElement !== null) {
          renderer.domElement.parentElement.removeChild(renderer.domElement);
        }
      });
      if (firstError !== undefined) {
        throw firstError;
      }
    },
  };

  return { ok: true, runtime };
}
