import type { ResourceRegistry } from '@/renderer/runtime/types';
import type { Disposable } from '@/renderer/types';

export function createResourceRegistry(): ResourceRegistry {
  let cleanups: (() => void)[] = [];

  return {
    register(item: Disposable): void {
      cleanups.push(() => {
        item.dispose();
      });
    },
    registerCleanup(fn: () => void): void {
      cleanups.push(fn);
    },
    getTrackedCount(): number {
      return cleanups.length;
    },
    dispose(): void {
      if (cleanups.length === 0) {
        return;
      }
      const pending = cleanups;
      cleanups = [];
      let firstError: Error | undefined;
      for (let i = pending.length - 1; i >= 0; i -= 1) {
        const cleanup = pending[i];
        if (cleanup === undefined) {
          continue;
        }
        try {
          cleanup();
        } catch (error) {
          if (firstError === undefined) {
            firstError = error instanceof Error ? error : new Error(String(error));
          }
        }
      }
      if (firstError !== undefined) {
        throw firstError;
      }
    },
  };
}
