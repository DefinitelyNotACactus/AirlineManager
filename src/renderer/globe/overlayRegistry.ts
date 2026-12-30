import { compareUtf16 } from '@/engine';
import type { GlobeOverlay, GlobeOverlayContext } from '@/renderer/globe/types';
import type {
  GlobeRenderState,
  GlobeViewModel,
  OverlayDescriptor,
  OverlayVisibility,
} from '@/renderer/types';

export interface OverlayRegistry {
  register(overlay: GlobeOverlay): void;
  getDescriptors(): readonly OverlayDescriptor[];
  getVisibility(): OverlayVisibility;
  mountAll(ctx: GlobeOverlayContext): void;
  updateAll(vm: GlobeViewModel | null, state: GlobeRenderState, ctx: GlobeOverlayContext): void;
  notifyResize(ctx: GlobeOverlayContext): void;
  setVisible(id: string, visible: boolean): boolean;
  disposeAll(): void;
}

interface OverlayEntry {
  readonly overlay: GlobeOverlay;
  mounted: boolean;
  visible: boolean;
}

function compareDescriptors(a: OverlayDescriptor, b: OverlayDescriptor): number {
  if (a.order !== b.order) {
    return a.order - b.order;
  }
  return compareUtf16(a.id, b.id);
}

export function createOverlayRegistry(): OverlayRegistry {
  const entriesById = new Map<string, OverlayEntry>();
  const registrationOrder: OverlayEntry[] = [];
  let currentCtx: GlobeOverlayContext | null = null;
  let lastVm: GlobeViewModel | null = null;
  let lastState: GlobeRenderState | null = null;

  const getVisibility = (): OverlayVisibility => {
    const result: Record<string, boolean> = {};
    for (const entry of registrationOrder) {
      result[entry.overlay.descriptor.id] = entry.visible;
    }
    return result;
  };

  const resolveEffectiveVisibility = (
    descriptor: OverlayDescriptor,
    requested: boolean,
  ): boolean => {
    if (!descriptor.toggleable) {
      return true;
    }
    return requested;
  };

  const mountEntry = (entry: OverlayEntry, ctx: GlobeOverlayContext): void => {
    if (entry.mounted) {
      return;
    }
    entry.overlay.mount(ctx);
    entry.mounted = true;
    entry.overlay.setVisible(entry.visible);
    if (lastVm !== null && lastState !== null) {
      entry.overlay.update(lastVm, { ...lastState, visibility: getVisibility() }, ctx);
    }
  };

  return {
    register(overlay: GlobeOverlay): void {
      const id = overlay.descriptor.id;
      if (entriesById.has(id)) {
        throw new Error(`Overlay "${id}" is already registered.`);
      }
      const initialVisibility = resolveEffectiveVisibility(
        overlay.descriptor,
        lastState?.visibility[id] ?? overlay.descriptor.defaultVisible,
      );
      const entry: OverlayEntry = {
        overlay,
        mounted: false,
        visible: initialVisibility,
      };
      entriesById.set(id, entry);
      registrationOrder.push(entry);
      if (currentCtx !== null) {
        mountEntry(entry, currentCtx);
      }
    },

    getDescriptors(): readonly OverlayDescriptor[] {
      return registrationOrder.map((entry) => entry.overlay.descriptor).sort(compareDescriptors);
    },

    getVisibility,

    mountAll(ctx: GlobeOverlayContext): void {
      currentCtx = ctx;
      const ordered = [...registrationOrder].sort((a, b) =>
        compareDescriptors(a.overlay.descriptor, b.overlay.descriptor),
      );
      for (const entry of ordered) {
        mountEntry(entry, ctx);
      }
    },

    updateAll(vm: GlobeViewModel | null, state: GlobeRenderState, ctx: GlobeOverlayContext): void {
      currentCtx = ctx;
      lastVm = vm;
      for (const entry of registrationOrder) {
        const descriptor = entry.overlay.descriptor;
        const requested = state.visibility[descriptor.id];
        const nextVisible = resolveEffectiveVisibility(
          descriptor,
          requested !== undefined ? requested : entry.visible,
        );
        if (nextVisible !== entry.visible) {
          entry.visible = nextVisible;
          if (entry.mounted) {
            entry.overlay.setVisible(nextVisible);
          }
        }
      }
      const mergedState: GlobeRenderState = {
        ...state,
        visibility: getVisibility(),
      };
      lastState = mergedState;
      if (vm === null) {
        return;
      }
      for (const entry of registrationOrder) {
        if (entry.mounted) {
          entry.overlay.update(vm, mergedState, ctx);
        }
      }
    },

    notifyResize(ctx: GlobeOverlayContext): void {
      currentCtx = ctx;
      for (const entry of registrationOrder) {
        if (entry.mounted) {
          entry.overlay.onResize?.(ctx);
        }
      }
    },

    setVisible(id: string, visible: boolean): boolean {
      const entry = entriesById.get(id);
      if (entry === undefined) {
        return false;
      }
      const nextVisible = resolveEffectiveVisibility(entry.overlay.descriptor, visible);
      if (nextVisible === entry.visible) {
        return false;
      }
      entry.visible = nextVisible;
      if (entry.mounted) {
        entry.overlay.setVisible(nextVisible);
      }
      if (lastState !== null) {
        lastState = {
          ...lastState,
          visibility: getVisibility(),
        };
      }
      return true;
    },

    disposeAll(): void {
      let firstError: Error | undefined;
      for (let i = registrationOrder.length - 1; i >= 0; i -= 1) {
        const entry = registrationOrder[i];
        if (entry === undefined) {
          continue;
        }
        if (entry.mounted) {
          try {
            entry.overlay.dispose();
          } catch (error) {
            if (firstError === undefined) {
              firstError = error instanceof Error ? error : new Error(String(error));
            }
          }
          entry.mounted = false;
        }
      }
      currentCtx = null;
      if (firstError !== undefined) {
        throw firstError;
      }
    },
  };
}
