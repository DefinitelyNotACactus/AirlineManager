import { describe, expect, it, vi } from 'vitest';
import { createResourceRegistry } from '@/renderer/runtime/resourceRegistry';

describe('createResourceRegistry', () => {
  it('tracks count and disposes items in strict LIFO order', () => {
    const registry = createResourceRegistry();
    const order: string[] = [];

    expect(registry.getTrackedCount()).toBe(0);

    registry.register({
      dispose() {
        order.push('first');
      },
    });
    registry.registerCleanup(() => {
      order.push('second');
    });
    registry.register({
      dispose() {
        order.push('third');
      },
    });

    expect(registry.getTrackedCount()).toBe(3);

    registry.dispose();

    expect(order).toEqual(['third', 'second', 'first']);
    expect(registry.getTrackedCount()).toBe(0);
  });

  it('is idempotent across repeated dispose calls', () => {
    const registry = createResourceRegistry();
    const disposeSpy = vi.fn();

    registry.register({ dispose: disposeSpy });
    registry.dispose();
    registry.dispose();

    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(registry.getTrackedCount()).toBe(0);
  });

  it('disposes remaining items in LIFO order even when one throws', () => {
    const registry = createResourceRegistry();
    const order: string[] = [];

    registry.registerCleanup(() => {
      order.push('first');
    });
    registry.registerCleanup(() => {
      order.push('boom');
      throw new Error('dispose failed');
    });
    registry.registerCleanup(() => {
      order.push('third');
    });

    expect(() => {
      registry.dispose();
    }).toThrow('dispose failed');

    expect(order).toEqual(['third', 'boom', 'first']);
    expect(registry.getTrackedCount()).toBe(0);
  });

  it('preserves this binding when disposing object methods', () => {
    const registry = createResourceRegistry();
    let disposedCount = 0;

    const item = {
      label: 'mesh',
      dispose() {
        if (this.label === 'mesh') {
          disposedCount += 1;
        }
      },
    };

    registry.register(item);
    registry.dispose();

    expect(disposedCount).toBe(1);
  });
});
