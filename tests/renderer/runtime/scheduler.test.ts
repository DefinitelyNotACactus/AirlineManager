import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRenderScheduler } from '@/renderer/runtime/scheduler';

interface FakeRafHarness {
  readonly requestAnimationFrame: (callback: FrameRequestCallback) => number;
  readonly cancelAnimationFrame: (handle: number) => void;
  readonly pendingCount: () => number;
  readonly cancelledHandles: readonly number[];
  readonly flushNext: (timestamp?: number) => boolean;
}

function createFakeRaf(): FakeRafHarness {
  let nextHandle = 1;
  const callbacks = new Map<number, FrameRequestCallback>();
  const cancelledHandles: number[] = [];

  return {
    requestAnimationFrame(callback: FrameRequestCallback): number {
      const handle = nextHandle;
      nextHandle += 1;
      callbacks.set(handle, callback);
      return handle;
    },
    cancelAnimationFrame(handle: number): void {
      cancelledHandles.push(handle);
      callbacks.delete(handle);
    },
    pendingCount(): number {
      return callbacks.size;
    },
    cancelledHandles,
    flushNext(timestamp = 16): boolean {
      const firstEntry = callbacks.entries().next();
      if (firstEntry.done) {
        return false;
      }
      const [handle, callback] = firstEntry.value;
      callbacks.delete(handle);
      callback(timestamp);
      return true;
    },
  };
}

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('createRenderScheduler', () => {
  afterEach(() => {
    setDocumentHidden(false);
  });

  it('starts idle and returns to 0 fps idle after a single frame settles', () => {
    const raf = createFakeRaf();
    const stateChanges: boolean[] = [];
    let currentTime = 100;
    const onFrame = vi.fn((nowMs: number) => nowMs < 110);

    const scheduler = createRenderScheduler({
      onFrame,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => currentTime,
    });
    scheduler.onStateChange((active) => {
      stateChanges.push(active);
    });

    expect(scheduler.isIdle()).toBe(true);
    expect(raf.pendingCount()).toBe(0);

    scheduler.invalidate();
    scheduler.invalidate();

    expect(scheduler.isIdle()).toBe(false);
    expect(raf.pendingCount()).toBe(1);
    expect(stateChanges).toEqual([true]);

    currentTime = 105;
    expect(raf.flushNext(currentTime)).toBe(true);
    expect(onFrame).toHaveBeenCalledTimes(1);
    expect(onFrame).toHaveBeenLastCalledWith(105);
    expect(scheduler.isIdle()).toBe(false);
    expect(raf.pendingCount()).toBe(1);

    currentTime = 120;
    expect(raf.flushNext(currentTime)).toBe(true);
    expect(onFrame).toHaveBeenCalledTimes(2);
    expect(scheduler.isIdle()).toBe(true);
    expect(raf.pendingCount()).toBe(0);
    expect(stateChanges).toEqual([true, false]);

    scheduler.dispose();
  });

  it('coalesces invalidate calls made during a frame into one next frame', () => {
    const raf = createFakeRaf();
    const stateChanges: boolean[] = [];
    let reInvalidate = true;
    let schedulerRef: ReturnType<typeof createRenderScheduler> | null = null;

    const scheduler = createRenderScheduler({
      onFrame: () => {
        if (reInvalidate) {
          reInvalidate = false;
          schedulerRef?.invalidate();
        }
        return false;
      },
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 50,
    });
    schedulerRef = scheduler;
    scheduler.onStateChange((active) => {
      stateChanges.push(active);
    });

    scheduler.invalidate();
    expect(raf.pendingCount()).toBe(1);

    raf.flushNext(50);
    expect(raf.pendingCount()).toBe(1);
    expect(scheduler.isIdle()).toBe(false);
    expect(stateChanges).toEqual([true]);

    raf.flushNext(66);
    expect(raf.pendingCount()).toBe(0);
    expect(scheduler.isIdle()).toBe(true);
    expect(stateChanges).toEqual([true, false]);

    scheduler.dispose();
  });

  it('keeps scheduling while any active loop is registered and cancels cleanly when cleared', () => {
    const raf = createFakeRaf();
    const onFrame = vi.fn(() => false);

    const scheduler = createRenderScheduler({
      onFrame,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 0,
    });

    scheduler.setActiveLoop('spin', true);
    expect(scheduler.isIdle()).toBe(false);
    expect(raf.pendingCount()).toBe(1);

    raf.flushNext(16);
    expect(onFrame).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(1);

    scheduler.setActiveLoop('spin', false);
    expect(raf.pendingCount()).toBe(0);
    expect(raf.cancelledHandles).toHaveLength(1);
    expect(scheduler.isIdle()).toBe(true);

    scheduler.dispose();
  });

  it('pauses on document visibilitychange and resumes when visible again', () => {
    const raf = createFakeRaf();
    const onFrame = vi.fn(() => false);

    const scheduler = createRenderScheduler({
      onFrame,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 0,
    });

    scheduler.invalidate();
    expect(raf.pendingCount()).toBe(1);
    expect(scheduler.isIdle()).toBe(false);

    setDocumentHidden(true);
    expect(raf.pendingCount()).toBe(0);
    expect(scheduler.isIdle()).toBe(true);

    setDocumentHidden(false);
    expect(raf.pendingCount()).toBe(1);
    expect(scheduler.isIdle()).toBe(false);

    raf.flushNext(32);
    expect(onFrame).toHaveBeenCalledTimes(1);
    expect(scheduler.isIdle()).toBe(true);

    scheduler.dispose();
  });

  it('pauses and resumes cleanly via setPaused', () => {
    const raf = createFakeRaf();
    const onFrame = vi.fn(() => false);

    const scheduler = createRenderScheduler({
      onFrame,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 0,
    });

    scheduler.setPaused(true);
    scheduler.invalidate();
    expect(raf.pendingCount()).toBe(0);
    expect(scheduler.isIdle()).toBe(true);

    scheduler.setPaused(false);
    expect(raf.pendingCount()).toBe(1);
    expect(scheduler.isIdle()).toBe(false);

    scheduler.dispose();
  });

  it('cancels pending RAF and removes visibilitychange listener on dispose', () => {
    const raf = createFakeRaf();
    const removeListenerSpy = vi.spyOn(document, 'removeEventListener');
    const onFrame = vi.fn(() => false);

    const scheduler = createRenderScheduler({
      onFrame,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 0,
    });

    scheduler.invalidate();
    expect(raf.pendingCount()).toBe(1);

    scheduler.dispose();
    scheduler.dispose();

    expect(raf.pendingCount()).toBe(0);
    expect(raf.cancelledHandles).toHaveLength(1);
    expect(scheduler.isIdle()).toBe(true);
    expect(removeListenerSpy).toHaveBeenCalledWith('visibilitychange', expect.any(Function));

    scheduler.invalidate();
    expect(raf.pendingCount()).toBe(0);

    removeListenerSpy.mockRestore();
  });

  it('stops notifying unsubscribed onStateChange listeners and emits false on active dispose', () => {
    const raf = createFakeRaf();
    const eventsA: boolean[] = [];
    const eventsB: boolean[] = [];

    const scheduler = createRenderScheduler({
      onFrame: () => false,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 0,
    });

    const unsubA = scheduler.onStateChange((active) => {
      eventsA.push(active);
    });
    scheduler.onStateChange((active) => {
      eventsB.push(active);
    });

    scheduler.invalidate();
    expect(eventsA).toEqual([true]);
    expect(eventsB).toEqual([true]);

    unsubA();
    scheduler.dispose();

    expect(eventsA).toEqual([true]);
    expect(eventsB).toEqual([true, false]);
  });

  it('keeps running across multiple active loop keys until all keys are cleared', () => {
    const raf = createFakeRaf();
    const onFrame = vi.fn(() => false);

    const scheduler = createRenderScheduler({
      onFrame,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 0,
    });

    scheduler.setActiveLoop('drag', true);
    scheduler.setActiveLoop('flyTo', true);
    expect(raf.pendingCount()).toBe(1);

    scheduler.setActiveLoop('drag', false);
    expect(raf.pendingCount()).toBe(1);
    expect(scheduler.isIdle()).toBe(false);

    raf.flushNext(16);
    expect(onFrame).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(1);

    scheduler.setActiveLoop('flyTo', false);
    expect(raf.pendingCount()).toBe(0);
    expect(scheduler.isIdle()).toBe(true);

    scheduler.dispose();
  });

  it('settles back to idle if onFrame throws and respects initial hidden document state', () => {
    const raf = createFakeRaf();
    setDocumentHidden(true);

    const scheduler = createRenderScheduler({
      onFrame: () => {
        throw new Error('frame boom');
      },
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: () => 0,
    });

    scheduler.invalidate();
    expect(raf.pendingCount()).toBe(0);
    expect(scheduler.isIdle()).toBe(true);

    setDocumentHidden(false);
    expect(raf.pendingCount()).toBe(1);

    expect(() => {
      raf.flushNext(16);
    }).toThrow('frame boom');

    expect(raf.pendingCount()).toBe(0);
    expect(scheduler.isIdle()).toBe(true);

    scheduler.dispose();
  });
});
