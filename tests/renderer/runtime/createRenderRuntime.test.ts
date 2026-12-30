import { PerspectiveCamera, Scene } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRenderRuntime } from '@/renderer/runtime/createRenderRuntime';
import {
  detectQualityTier,
  detectReducedMotion,
  resolveMaxDpr,
} from '@/renderer/runtime/qualityTier';
import type {
  SceneModule,
  SceneMountContext,
  WebGLRendererFactoryParams,
  WebGLRendererLike,
} from '@/renderer/runtime/types';

interface FakeRafHarness {
  readonly requestAnimationFrame: (callback: FrameRequestCallback) => number;
  readonly cancelAnimationFrame: (handle: number) => void;
  readonly pendingCount: () => number;
  readonly flushAll: () => void;
}

function createFakeRaf(): FakeRafHarness {
  let nextHandle = 1;
  const callbacks = new Map<number, FrameRequestCallback>();

  return {
    requestAnimationFrame(callback: FrameRequestCallback): number {
      const handle = nextHandle;
      nextHandle += 1;
      callbacks.set(handle, callback);
      return handle;
    },
    cancelAnimationFrame(handle: number): void {
      callbacks.delete(handle);
    },
    pendingCount(): number {
      return callbacks.size;
    },
    flushAll(): void {
      const entries = Array.from(callbacks.entries());
      callbacks.clear();
      for (const [, callback] of entries) {
        callback(16);
      }
    },
  };
}

function createMockWebGLCanvas(supportsWebGL2: boolean): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const getContextMock = vi.fn((contextId: string) => {
    if (!supportsWebGL2 || contextId !== 'webgl2') {
      return null;
    }
    return {};
  });
  Object.defineProperty(canvas, 'getContext', {
    configurable: true,
    value: getContextMock,
  });
  return canvas;
}

function createMockRenderer(
  params: WebGLRendererFactoryParams,
): WebGLRendererLike & { disposeSpy: ReturnType<typeof vi.fn<() => void>> } {
  const disposeSpy = vi.fn<() => void>();
  return {
    domElement: params.canvas,
    setPixelRatio: vi.fn(),
    setSize: vi.fn(),
    render: vi.fn(),
    dispose: disposeSpy,
    disposeSpy,
  };
}

function createMockScene(id: string): SceneModule & {
  mountSpy: ReturnType<typeof vi.fn<(ctx: SceneMountContext) => void>>;
  resizeSpy: ReturnType<typeof vi.fn<(width: number, height: number, dpr: number) => void>>;
  renderFrameSpy: ReturnType<typeof vi.fn<(nowMs: number) => boolean>>;
  setPausedSpy: ReturnType<typeof vi.fn<(paused: boolean) => void>>;
  disposeSpy: ReturnType<typeof vi.fn<() => void>>;
  getContext: () => SceneMountContext | null;
} {
  let capturedContext: SceneMountContext | null = null;
  const mountSpy = vi.fn<(ctx: SceneMountContext) => void>((ctx) => {
    capturedContext = ctx;
  });
  const resizeSpy = vi.fn<(width: number, height: number, dpr: number) => void>();
  const renderFrameSpy = vi.fn<(nowMs: number) => boolean>(() => false);
  const setPausedSpy = vi.fn<(paused: boolean) => void>();
  const disposeSpy = vi.fn<() => void>();

  return {
    id,
    mount: mountSpy,
    resize: resizeSpy,
    renderFrame: renderFrameSpy,
    setPaused: setPausedSpy,
    dispose: disposeSpy,
    mountSpy,
    resizeSpy,
    renderFrameSpy,
    setPausedSpy,
    disposeSpy,
    getContext: () => capturedContext,
  };
}

describe('qualityTier helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('caps DPR based on quality tier and handles invalid inputs', () => {
    expect(resolveMaxDpr('low', 3)).toBe(1.5);
    expect(resolveMaxDpr('medium', 3)).toBe(2);
    expect(resolveMaxDpr('high', 2.5)).toBe(2);
    expect(resolveMaxDpr('high', 1.25)).toBe(1.25);
    expect(resolveMaxDpr('high', 0)).toBe(1);
    expect(resolveMaxDpr('low', Number.NaN)).toBe(1);
  });

  it('detects quality tier and reduced motion safely in jsdom', () => {
    Object.defineProperty(navigator, 'hardwareConcurrency', {
      configurable: true,
      value: 2,
    });
    expect(detectQualityTier()).toBe('low');

    Object.defineProperty(navigator, 'hardwareConcurrency', {
      configurable: true,
      value: 8,
    });
    expect(detectQualityTier()).toBe('high');

    expect(detectReducedMotion()).toBe(false);
  });
});

describe('createRenderRuntime', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns webgl-unavailable without calling rendererFactory or console.error when WebGL2 is missing', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const rendererFactory = vi.fn(createMockRenderer);
    const canvas = createMockWebGLCanvas(false);

    const result = createRenderRuntime({
      canvas,
      rendererFactory,
    });

    expect(result).toEqual({ ok: false, reason: 'webgl-unavailable' });
    expect(rendererFactory).toHaveBeenCalledTimes(0);
    expect(consoleErrorSpy).toHaveBeenCalledTimes(0);
  });

  it('reuses a single WebGLRenderer across multiple scene attach and detach cycles', () => {
    const canvas = createMockWebGLCanvas(true);
    const rendererInstances: (WebGLRendererLike & {
      disposeSpy: ReturnType<typeof vi.fn<() => void>>;
    })[] = [];
    const rendererFactory = vi.fn((params: WebGLRendererFactoryParams) => {
      const instance = createMockRenderer(params);
      rendererInstances.push(instance);
      return instance;
    });
    const raf = createFakeRaf();

    const result = createRenderRuntime({
      canvas,
      qualityTier: 'medium',
      reducedMotion: true,
      rendererFactory,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 10,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const { runtime } = result;
    const hostA = document.createElement('div');
    const hostB = document.createElement('div');
    const sceneA = createMockScene('globe');
    const sceneB = createMockScene('showroom');
    const resourceCleanupA = vi.fn();
    const resourceCleanupB = vi.fn();

    runtime.attachScene(sceneA, hostA);
    expect(runtime.getActiveSceneId()).toBe('globe');
    expect(canvas.parentElement).toBe(hostA);
    sceneA.getContext()?.resources.registerCleanup(resourceCleanupA);

    runtime.detachCurrentScene(true);
    expect(runtime.getActiveSceneId()).toBeNull();
    expect(canvas.parentElement).toBeNull();
    expect(resourceCleanupA).toHaveBeenCalledTimes(0);
    expect(sceneA.disposeSpy).toHaveBeenCalledTimes(0);

    runtime.attachScene(sceneB, hostB);
    expect(runtime.getActiveSceneId()).toBe('showroom');
    expect(canvas.parentElement).toBe(hostB);
    sceneB.getContext()?.resources.registerCleanup(resourceCleanupB);

    runtime.attachScene(sceneA, hostA);
    expect(runtime.getActiveSceneId()).toBe('globe');
    expect(canvas.parentElement).toBe(hostA);
    expect(sceneA.mountSpy).toHaveBeenCalledTimes(1);
    expect(sceneB.disposeSpy).toHaveBeenCalledTimes(1);
    expect(resourceCleanupB).toHaveBeenCalledTimes(1);
    expect(rendererFactory).toHaveBeenCalledTimes(1);

    runtime.dispose();
    expect(runtime.getActiveSceneId()).toBeNull();
    expect(sceneA.disposeSpy).toHaveBeenCalledTimes(1);
    expect(resourceCleanupA).toHaveBeenCalledTimes(1);
    expect(rendererInstances[0]?.disposeSpy).toHaveBeenCalledTimes(1);
    expect(canvas.parentElement).toBeNull();
    expect(raf.pendingCount()).toBe(0);
  });

  it('handles webglcontextlost and webglcontextrestored cleanly', () => {
    const canvas = createMockWebGLCanvas(true);
    const raf = createFakeRaf();
    const rendererFactory = vi.fn(createMockRenderer);
    const lostSpy = vi.fn();
    const restoredSpy = vi.fn();

    const result = createRenderRuntime({
      canvas,
      qualityTier: 'high',
      rendererFactory,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 25,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const { runtime } = result;
    const unsubscribeLost = runtime.onContextLost(lostSpy);
    runtime.onContextRestored(restoredSpy);

    const host = document.createElement('div');
    const scene = createMockScene('globe');
    runtime.attachScene(scene, host);
    expect(raf.pendingCount()).toBe(1);
    expect(runtime.isIdle()).toBe(false);

    const lostEvent = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lostEvent);

    expect(lostEvent.defaultPrevented).toBe(true);
    expect(runtime.contextLost).toBe(true);
    expect(raf.pendingCount()).toBe(0);
    expect(runtime.isIdle()).toBe(true);
    expect(lostSpy).toHaveBeenCalledTimes(1);

    unsubscribeLost();
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(lostSpy).toHaveBeenCalledTimes(1);

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(runtime.contextLost).toBe(false);
    expect(restoredSpy).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(1);
    expect(runtime.isIdle()).toBe(false);

    raf.flushAll();
    expect(scene.renderFrameSpy).toHaveBeenCalledTimes(1);
    expect(runtime.isIdle()).toBe(true);

    runtime.dispose();
  });

  it('removes listeners, cancels pending RAF, and leaves zero tracked disposables on dispose', () => {
    const canvas = createMockWebGLCanvas(true);
    const raf = createFakeRaf();
    const windowRemoveSpy = vi.spyOn(window, 'removeEventListener');
    const canvasRemoveSpy = vi.spyOn(canvas, 'removeEventListener');
    const documentRemoveSpy = vi.spyOn(document, 'removeEventListener');
    const rendererFactory = vi.fn(createMockRenderer);

    const result = createRenderRuntime({
      canvas,
      qualityTier: 'low',
      rendererFactory,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 0,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const { runtime } = result;
    const host = document.createElement('div');
    const scene = createMockScene('globe');
    const cleanup = vi.fn();

    runtime.attachScene(scene, host);
    const resources = scene.getContext()?.resources;
    resources?.registerCleanup(cleanup);
    expect(resources?.getTrackedCount()).toBe(1);
    expect(raf.pendingCount()).toBe(1);

    runtime.detachCurrentScene(false);
    expect(resources?.getTrackedCount()).toBe(0);
    expect(cleanup).toHaveBeenCalledTimes(1);

    runtime.dispose();
    runtime.dispose();

    expect(raf.pendingCount()).toBe(0);
    expect(windowRemoveSpy).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(canvasRemoveSpy).toHaveBeenCalledWith('webglcontextlost', expect.any(Function));
    expect(canvasRemoveSpy).toHaveBeenCalledWith('webglcontextrestored', expect.any(Function));
    expect(documentRemoveSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });

  it('cancels pending RAF and clears scene active loops on detachCurrentScene', () => {
    const canvas = createMockWebGLCanvas(true);
    const raf = createFakeRaf();
    const rendererFactory = vi.fn(createMockRenderer);

    const result = createRenderRuntime({
      canvas,
      qualityTier: 'medium',
      rendererFactory,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 0,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const { runtime } = result;
    const hostA = document.createElement('div');
    const hostB = document.createElement('div');
    const sceneA = createMockScene('sceneA');
    const sceneB = createMockScene('sceneB');

    runtime.attachScene(sceneA, hostA);
    sceneA.getContext()?.scheduler.setActiveLoop('orbit-damping', true);
    expect(raf.pendingCount()).toBe(1);
    expect(runtime.isIdle()).toBe(false);

    runtime.detachCurrentScene(false);
    expect(raf.pendingCount()).toBe(0);
    expect(runtime.isIdle()).toBe(true);

    runtime.attachScene(sceneB, hostB);
    expect(raf.pendingCount()).toBe(1);
    raf.flushAll();
    expect(sceneB.renderFrameSpy).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(0);
    expect(runtime.isIdle()).toBe(true);

    runtime.dispose();
  });

  it('still cleans up warm scenes, listeners, scheduler, and renderer if active scene dispose throws', () => {
    const canvas = createMockWebGLCanvas(true);
    const raf = createFakeRaf();
    const windowRemoveSpy = vi.spyOn(window, 'removeEventListener');
    const canvasRemoveSpy = vi.spyOn(canvas, 'removeEventListener');
    const documentRemoveSpy = vi.spyOn(document, 'removeEventListener');
    let rendererDisposeSpy: ReturnType<typeof vi.fn<() => void>> | null = null;
    const rendererFactory = vi.fn((params: WebGLRendererFactoryParams) => {
      const mock = createMockRenderer(params);
      rendererDisposeSpy = mock.disposeSpy;
      return mock;
    });

    const result = createRenderRuntime({
      canvas,
      qualityTier: 'medium',
      rendererFactory,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 0,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const { runtime } = result;
    const host = document.createElement('div');
    const warmScene = createMockScene('warm');
    const warmCleanup = vi.fn();
    const activeScene = createMockScene('broken');
    activeScene.disposeSpy.mockImplementation(() => {
      throw new Error('active dispose failed');
    });

    runtime.attachScene(warmScene, host);
    warmScene.getContext()?.resources.registerCleanup(warmCleanup);
    runtime.detachCurrentScene(true);

    runtime.attachScene(activeScene, host);

    expect(() => {
      runtime.dispose();
    }).toThrow('active dispose failed');

    expect(warmScene.disposeSpy).toHaveBeenCalledTimes(1);
    expect(warmCleanup).toHaveBeenCalledTimes(1);
    expect(rendererDisposeSpy).not.toBeNull();
    expect(rendererDisposeSpy).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(0);
    expect(windowRemoveSpy).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(canvasRemoveSpy).toHaveBeenCalledWith('webglcontextlost', expect.any(Function));
    expect(canvasRemoveSpy).toHaveBeenCalledWith('webglcontextrestored', expect.any(Function));
    expect(documentRemoveSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });

  it('connects and disconnects ResizeObserver, handles post-dispose attach, pause across restore, and renderOnce guards', () => {
    const canvas = createMockWebGLCanvas(true);
    const raf = createFakeRaf();
    const rendererInstances: (WebGLRendererLike & {
      disposeSpy: ReturnType<typeof vi.fn<() => void>>;
      renderSpy: ReturnType<typeof vi.fn>;
    })[] = [];
    const rendererFactory = vi.fn((params: WebGLRendererFactoryParams) => {
      const renderSpy = vi.fn();
      const disposeSpy = vi.fn<() => void>();
      const instance = {
        domElement: params.canvas,
        setPixelRatio: vi.fn(),
        setSize: vi.fn(),
        render: renderSpy,
        dispose: disposeSpy,
        disposeSpy,
        renderSpy,
      };
      rendererInstances.push(instance);
      return instance;
    });

    const observed: Element[] = [];
    const disconnectSpy = vi.fn();
    const resizeCallbacks: ResizeObserverCallback[] = [];
    const originalResizeObserver = globalThis.ResizeObserver;

    class MockResizeObserver implements ResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb);
      }
      observe(target: Element): void {
        observed.push(target);
      }
      unobserve(): void {}
      disconnect(): void {
        disconnectSpy();
      }
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    try {
      const result = createRenderRuntime({
        canvas,
        qualityTier: 'high',
        rendererFactory,
        requestAnimationFrame: raf.requestAnimationFrame,
        cancelAnimationFrame: raf.cancelAnimationFrame,
        now: () => 0,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      const { runtime } = result;
      const host = document.createElement('div');
      let hostWidth = 640;
      let hostHeight = 400;
      vi.spyOn(host, 'getBoundingClientRect').mockImplementation(() => ({
        width: hostWidth,
        height: hostHeight,
        top: 0,
        left: 0,
        bottom: hostHeight,
        right: hostWidth,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }));

      const scene = createMockScene('globe');
      runtime.attachScene(scene, host);
      expect(observed).toEqual([host]);
      expect(scene.resizeSpy).toHaveBeenLastCalledWith(640, 400, expect.any(Number));

      hostWidth = 1024;
      hostHeight = 768;
      const activeResizeCb = resizeCallbacks[0];
      expect(activeResizeCb).toBeDefined();
      activeResizeCb?.([], new MockResizeObserver(() => {}));
      expect(scene.resizeSpy).toHaveBeenLastCalledWith(1024, 768, expect.any(Number));

      const threeScene = new Scene();
      const camera = new PerspectiveCamera();
      scene.getContext()?.renderOnce(threeScene, camera);
      expect(rendererInstances[0]?.renderSpy).toHaveBeenCalledTimes(1);

      runtime.setPaused(true);
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
      scene.getContext()?.renderOnce(threeScene, camera);
      expect(rendererInstances[0]?.renderSpy).toHaveBeenCalledTimes(1);

      canvas.dispatchEvent(new Event('webglcontextrestored'));
      expect(runtime.contextLost).toBe(false);
      expect(raf.pendingCount()).toBe(0);
      expect(runtime.isIdle()).toBe(true);

      runtime.dispose();
      expect(disconnectSpy).toHaveBeenCalled();

      scene.getContext()?.renderOnce(threeScene, camera);
      expect(rendererInstances[0]?.renderSpy).toHaveBeenCalledTimes(1);

      const postDisposeScene = createMockScene('after');
      runtime.attachScene(postDisposeScene, host);
      expect(postDisposeScene.mountSpy).toHaveBeenCalledTimes(0);
      expect(runtime.getActiveSceneId()).toBeNull();
    } finally {
      vi.stubGlobal('ResizeObserver', originalResizeObserver);
    }
  });

  it('styles an owned canvas to fill its host cleanly at Retina DPR without mutating a caller-provided canvas', () => {
    const originalDpr = window.devicePixelRatio;
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      value: 2,
    });

    const originalCreateElement = document.createElement.bind(document);
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
      const element = originalCreateElement(tagName);
      if (element instanceof HTMLCanvasElement) {
        Object.defineProperty(element, 'getContext', {
          configurable: true,
          value: (contextId: string) => (contextId === 'webgl2' ? {} : null),
        });
      }
      return element;
    });

    try {
      const ownedRendererInstances: {
        domElement: HTMLCanvasElement;
        setPixelRatio: ReturnType<typeof vi.fn>;
        setSize: ReturnType<typeof vi.fn>;
      }[] = [];
      const raf = createFakeRaf();
      const ownedResult = createRenderRuntime({
        qualityTier: 'high',
        rendererFactory: (params) => {
          const setPixelRatio = vi.fn();
          const setSize = vi.fn();
          ownedRendererInstances.push({ domElement: params.canvas, setPixelRatio, setSize });
          return {
            domElement: params.canvas,
            setPixelRatio,
            setSize,
            render: vi.fn(),
            dispose: vi.fn(),
          };
        },
        requestAnimationFrame: raf.requestAnimationFrame,
        cancelAnimationFrame: raf.cancelAnimationFrame,
        now: () => 0,
      });

      expect(ownedResult.ok).toBe(true);
      if (ownedResult.ok) {
        const ownedRenderer = ownedRendererInstances[0];
        expect(ownedRenderer).toBeDefined();
        expect(ownedRenderer?.domElement.style.width).toBe('100%');
        expect(ownedRenderer?.domElement.style.height).toBe('100%');
        expect(ownedRenderer?.domElement.style.display).toBe('block');
        expect(ownedRenderer?.domElement.style.touchAction).toBe('none');

        const host = document.createElement('div');
        vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
          width: 800,
          height: 600,
          top: 0,
          left: 0,
          bottom: 600,
          right: 800,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        });
        ownedResult.runtime.attachScene(createMockScene('retina'), host);
        expect(ownedRenderer?.setPixelRatio).toHaveBeenLastCalledWith(2);
        expect(ownedRenderer?.setSize).toHaveBeenLastCalledWith(800, 600, false);
        ownedResult.runtime.dispose();
      }

      const providedCanvas = createMockWebGLCanvas(true);
      const providedResult = createRenderRuntime({
        canvas: providedCanvas,
        qualityTier: 'high',
        rendererFactory: createMockRenderer,
        requestAnimationFrame: raf.requestAnimationFrame,
        cancelAnimationFrame: raf.cancelAnimationFrame,
        now: () => 0,
      });

      expect(providedResult.ok).toBe(true);
      expect(providedCanvas.style.width).toBe('');
      expect(providedCanvas.style.height).toBe('');
      expect(providedCanvas.style.display).toBe('');
      expect(providedCanvas.style.touchAction).toBe('');
      if (providedResult.ok) {
        providedResult.runtime.dispose();
      }
    } finally {
      createElementSpy.mockRestore();
      Object.defineProperty(window, 'devicePixelRatio', {
        configurable: true,
        value: originalDpr,
      });
    }
  });
});
