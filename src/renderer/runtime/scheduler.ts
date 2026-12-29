import type { RenderScheduler } from '@/renderer/runtime/types';

export interface RenderSchedulerOptions {
  readonly onFrame: (nowMs: number) => boolean;
  readonly requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  readonly cancelAnimationFrame?: (handle: number) => void;
  readonly now?: () => number;
}

export function createRenderScheduler(options: RenderSchedulerOptions): RenderScheduler {
  const requestRaf =
    options.requestAnimationFrame ??
    ((callback: FrameRequestCallback): number => window.requestAnimationFrame(callback));
  const cancelRaf =
    options.cancelAnimationFrame ??
    ((handle: number): void => {
      window.cancelAnimationFrame(handle);
    });
  const now = options.now ?? ((): number => performance.now());

  const activeLoops = new Set<string>();
  const listeners = new Set<(active: boolean) => void>();

  let disposed = false;
  let paused = false;
  let hidden = typeof document !== 'undefined' ? document.hidden : false;
  let dirty = false;
  let inFrame = false;
  let active = false;
  let rafHandle: number | null = null;

  const setActive = (nextActive: boolean): void => {
    if (active === nextActive) {
      return;
    }
    active = nextActive;
    for (const listener of listeners) {
      listener(active);
    }
  };

  const cancelPendingRaf = (): void => {
    if (rafHandle === null) {
      return;
    }
    const handle = rafHandle;
    rafHandle = null;
    cancelRaf(handle);
  };

  const shouldRun = (): boolean => {
    return !disposed && !paused && !hidden && (dirty || activeLoops.size > 0);
  };

  const hasPendingRaf = (): boolean => rafHandle !== null;

  const queueRaf = (): void => {
    if (hasPendingRaf() || disposed) {
      return;
    }
    setActive(true);
    if (hasPendingRaf() || !shouldRun()) {
      return;
    }
    rafHandle = requestRaf(runFrame);
  };

  const scheduleIfNeeded = (): void => {
    if (!shouldRun()) {
      cancelPendingRaf();
      if (!inFrame) {
        setActive(false);
      }
      return;
    }
    if (!inFrame) {
      queueRaf();
    }
  };

  function runFrame(): void {
    rafHandle = null;
    if (disposed || paused || hidden) {
      setActive(false);
      return;
    }

    dirty = false;
    inFrame = true;
    try {
      const wantsAnotherFrame = options.onFrame(now());
      if (wantsAnotherFrame) {
        dirty = true;
      }
    } finally {
      inFrame = false;
      if (shouldRun()) {
        queueRaf();
      } else {
        setActive(false);
      }
    }
  }

  const handleVisibilityChange = (): void => {
    if (typeof document === 'undefined' || disposed) {
      return;
    }
    hidden = document.hidden;
    scheduleIfNeeded();
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return {
    invalidate(): void {
      if (disposed) {
        return;
      }
      dirty = true;
      scheduleIfNeeded();
    },
    setActiveLoop(key: string, loopActive: boolean): void {
      if (disposed) {
        return;
      }
      if (loopActive) {
        activeLoops.add(key);
      } else {
        activeLoops.delete(key);
      }
      scheduleIfNeeded();
    },
    setPaused(nextPaused: boolean): void {
      if (disposed) {
        return;
      }
      paused = nextPaused;
      scheduleIfNeeded();
    },
    isIdle(): boolean {
      return !active;
    },
    onStateChange(listener: (isActive: boolean) => void): () => void {
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      dirty = false;
      activeLoops.clear();
      cancelPendingRaf();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      setActive(false);
      listeners.clear();
    },
  };
}
