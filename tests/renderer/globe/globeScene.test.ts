import { describe, expect, it, vi } from 'vitest';
import { resolveDemandTurn } from '@/engine';
import { resolveDiskWorld } from '@tests/helpers/loadDiskDataset';
import { CLICK_DRAG_THRESHOLD_PX, createGlobeScene } from '@/renderer/globe/globeScene';
import type { GlobeOverlay } from '@/renderer/globe/types';
import { createResourceRegistry } from '@/renderer/runtime/resourceRegistry';
import { createRenderScheduler } from '@/renderer/runtime/scheduler';
import type { SceneMountContext } from '@/renderer/runtime/types';
import { type GlobeRenderState, type GlobeViewModel, type SelectionEntity } from '@/renderer/types';
import { buildGlobeViewModel } from '@/renderer/viewModel';

interface TestHarness {
  readonly ctx: SceneMountContext;
  readonly canvas: HTMLCanvasElement;
  readonly renderOnce: ReturnType<typeof vi.fn>;
  readonly resources: ReturnType<typeof createResourceRegistry>;
  readonly cleanup: () => void;
}

function createHarness(reducedMotion = false): TestHarness {
  const hostElement = document.createElement('div');
  const canvas = document.createElement('canvas');
  hostElement.appendChild(canvas);
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 800,
    bottom: 600,
    width: 800,
    height: 600,
    toJSON: () => ({}),
  });

  const scheduler = createRenderScheduler({
    onFrame: () => false,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => undefined,
  });

  const resources = createResourceRegistry();
  const renderOnce = vi.fn();

  const ctx: SceneMountContext = {
    hostElement,
    canvas,
    scheduler,
    resources,
    qualityTier: 'high',
    reducedMotion,
    renderOnce,
    getViewportSize: () => ({ width: 800, height: 600, dpr: 1 }),
  };

  return {
    ctx,
    canvas,
    renderOnce,
    resources,
    cleanup: () => {
      resources.dispose();
      scheduler.dispose();
    },
  };
}

function buildTestViewModel(): GlobeViewModel {
  const world = resolveDiskWorld(0);
  const result = resolveDemandTurn(world.demandInput);
  if (!result.ok) {
    throw new Error('Expected valid demand snapshot for GlobeScene tests.');
  }
  return buildGlobeViewModel(world, result.snapshot, 0);
}

function dispatchPointer(
  target: EventTarget,
  type: string,
  init: {
    pointerId?: number;
    clientX: number;
    clientY: number;
    pointerType?: string;
    timeStamp?: number;
  },
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX,
    clientY: init.clientY,
  });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
  Object.defineProperty(event, 'pointerType', { value: init.pointerType ?? 'mouse' });
  if (init.timeStamp !== undefined) {
    Object.defineProperty(event, 'timeStamp', { value: init.timeStamp });
  }
  target.dispatchEvent(event);
}

function createMockOverlay(id: string): GlobeOverlay & {
  mounts: number;
  updates: number;
  disposals: number;
  visible: boolean;
  lastState: GlobeRenderState | null;
} {
  const overlay = {
    mounts: 0,
    updates: 0,
    disposals: 0,
    visible: true,
    lastState: null as GlobeRenderState | null,
    descriptor: {
      id,
      label: id,
      order: 99,
      defaultVisible: true,
      toggleable: true,
    },
    mount(): void {
      overlay.mounts += 1;
    },
    update(_vm: GlobeViewModel, state: GlobeRenderState): void {
      overlay.updates += 1;
      overlay.lastState = state;
    },
    setVisible(visible: boolean): void {
      overlay.visible = visible;
    },
    dispose(): void {
      overlay.disposals += 1;
    },
  };
  return overlay;
}

describe('GlobeScene', () => {
  it('supports registering custom overlays before and after mount with zero edits to GlobeScene', () => {
    const harness = createHarness();
    const vm = buildTestViewModel();
    const preOverlay = createMockOverlay('custom-pre');
    const postOverlay = createMockOverlay('custom-post');

    const scene = createGlobeScene({ extraOverlays: [preOverlay] });
    expect(scene.engineKind).toBe('webgl');
    expect(scene.id).toBe('globe');
    expect(scene.getOverlays().map((d) => d.id)).toContain('custom-pre');

    scene.mount(harness.ctx);
    expect(preOverlay.mounts).toBe(1);

    scene.setViewModel(vm);
    expect(preOverlay.updates).toBe(1);

    scene.registerOverlay(postOverlay);
    expect(postOverlay.mounts).toBe(1);
    expect(postOverlay.updates).toBe(1);

    scene.setOverlayVisible('custom-post', false);
    expect(postOverlay.visible).toBe(false);

    scene.setRenderState({
      filters: {
        airlineId: 'ALL',
        cabinClass: 'business',
        spillOnly: true,
        terrainPreset: 'slate',
      },
      selected: null,
      hovered: null,
      visibility: {
        'custom-pre': false,
        'custom-post': true,
      },
    });
    expect(preOverlay.visible).toBe(false);
    expect(postOverlay.visible).toBe(true);
    expect(postOverlay.lastState?.filters.terrainPreset).toBe('slate');

    scene.dispose();
    harness.cleanup();
    expect(preOverlay.disposals).toBe(1);
    expect(postOverlay.disposals).toBe(1);
    expect(harness.resources.getTrackedCount()).toBe(0);
  });

  it('distinguishes < 6 px clicks from >= 6 px drags and picks airports in perspective mode', () => {
    const harness = createHarness();
    const vm = buildTestViewModel();
    const targetAirport = vm.airports[0];
    if (targetAirport === undefined) {
      throw new Error('Expected at least one airport.');
    }

    const scene = createGlobeScene({
      initialCamera: { lat: targetAirport.lat, lon: targetAirport.lon, zoom: 1.5 },
    });
    const selections: (SelectionEntity | null)[] = [];
    scene.onSelect((entity) => {
      selections.push(entity);
    });

    scene.mount(harness.ctx);
    scene.setViewModel(vm);
    scene.renderFrame(1_000);

    dispatchPointer(harness.canvas, 'pointerdown', { clientX: 400, clientY: 300, timeStamp: 100 });
    dispatchPointer(harness.canvas, 'pointermove', {
      clientX: 400 + (CLICK_DRAG_THRESHOLD_PX - 2),
      clientY: 300,
      timeStamp: 116,
    });
    dispatchPointer(harness.canvas, 'pointerup', {
      clientX: 400 + (CLICK_DRAG_THRESHOLD_PX - 2),
      clientY: 300,
      timeStamp: 132,
    });

    expect(selections).toHaveLength(1);
    expect(selections[0]).toEqual({ type: 'airport', id: targetAirport.id });

    const beforeDrag = scene.getCameraState();
    dispatchPointer(harness.canvas, 'pointerdown', { clientX: 400, clientY: 300, timeStamp: 200 });
    dispatchPointer(harness.canvas, 'pointermove', { clientX: 440, clientY: 280, timeStamp: 216 });
    dispatchPointer(harness.canvas, 'pointerup', { clientX: 440, clientY: 280, timeStamp: 232 });

    expect(selections).toHaveLength(1);
    const afterDrag = scene.getCameraState();
    expect(afterDrag.lon).not.toBeCloseTo(beforeDrag.lon, 3);

    let now = 250;
    let active = true;
    let frames = 0;
    while (active && frames < 200) {
      active = scene.renderFrame(now);
      now += 16;
      frames += 1;
    }
    expect(active).toBe(false);
    expect(frames).toBeGreaterThan(1);

    scene.dispose();
    harness.cleanup();
  });

  it('suppresses sticky hover tooltips for touch pointers and cancels drag on pointercancel/blur', () => {
    const harness = createHarness();
    const vm = buildTestViewModel();
    const targetAirport = vm.airports[0];
    if (targetAirport === undefined) {
      throw new Error('Expected at least one airport.');
    }

    const scene = createGlobeScene({
      initialCamera: { lat: targetAirport.lat, lon: targetAirport.lon, zoom: 1.5 },
    });
    const hovers: (SelectionEntity | null)[] = [];
    const selections: (SelectionEntity | null)[] = [];
    scene.onHover((entity) => hovers.push(entity));
    scene.onSelect((entity) => selections.push(entity));

    scene.mount(harness.ctx);
    scene.setViewModel(vm);

    dispatchPointer(harness.canvas, 'pointermove', {
      clientX: 400,
      clientY: 300,
      pointerType: 'touch',
    });
    expect(hovers).toHaveLength(0);

    dispatchPointer(harness.canvas, 'pointermove', {
      clientX: 400,
      clientY: 300,
      pointerType: 'mouse',
    });
    expect(hovers.at(-1)).toEqual({ type: 'airport', id: targetAirport.id });

    dispatchPointer(harness.canvas, 'pointerdown', {
      clientX: 400,
      clientY: 300,
      pointerType: 'touch',
      timeStamp: 100,
    });
    dispatchPointer(harness.canvas, 'pointerup', {
      clientX: 400,
      clientY: 300,
      pointerType: 'touch',
      timeStamp: 120,
    });
    expect(selections.at(-1)).toEqual({ type: 'airport', id: targetAirport.id });
    expect(hovers.at(-1)).toBeNull();

    dispatchPointer(harness.canvas, 'pointerdown', { clientX: 400, clientY: 300, timeStamp: 200 });
    dispatchPointer(harness.canvas, 'pointermove', { clientX: 460, clientY: 300, timeStamp: 216 });
    dispatchPointer(harness.canvas, 'pointercancel', {
      clientX: 460,
      clientY: 300,
      timeStamp: 220,
    });
    expect(scene.renderFrame(240)).toBe(false);

    dispatchPointer(harness.canvas, 'pointerdown', { clientX: 400, clientY: 300, timeStamp: 300 });
    dispatchPointer(harness.canvas, 'pointermove', { clientX: 460, clientY: 300, timeStamp: 316 });
    window.dispatchEvent(new Event('blur'));
    expect(scene.renderFrame(340)).toBe(false);

    scene.dispose();
    harness.cleanup();
  });

  it('respects reducedMotion, instant focusView, and clamps wheel and pinch zoom', () => {
    const harness = createHarness(true);
    const scene = createGlobeScene({
      initialCamera: { lat: 0, lon: 0, zoom: 1 },
    });
    scene.mount(harness.ctx);

    scene.focusView({ lat: 40, lon: -70, zoom: 2.5 });
    expect(scene.renderFrame(1_000)).toBe(false);
    expect(scene.getCameraState()).toEqual({ lat: 40, lon: -70, zoom: 2.5 });

    harness.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -5_000, cancelable: true }));
    expect(scene.getCameraState().zoom).toBe(4);
    harness.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 5_000, cancelable: true }));
    expect(scene.getCameraState().zoom).toBe(0.72);

    dispatchPointer(harness.canvas, 'pointerdown', { pointerId: 1, clientX: 300, clientY: 300 });
    dispatchPointer(harness.canvas, 'pointerdown', { pointerId: 2, clientX: 400, clientY: 300 });
    dispatchPointer(harness.canvas, 'pointermove', { pointerId: 2, clientX: 500, clientY: 300 });
    expect(scene.getCameraState().zoom).toBeGreaterThan(0.72);
    dispatchPointer(harness.canvas, 'pointerup', { pointerId: 1, clientX: 300, clientY: 300 });
    dispatchPointer(harness.canvas, 'pointerup', { pointerId: 2, clientX: 500, clientY: 300 });

    scene.dispose();
    harness.cleanup();
  });

  it('animates focusView when reducedMotion is false and stops at target', () => {
    const harness = createHarness(false);
    const scene = createGlobeScene({
      initialCamera: { lat: 0, lon: 0, zoom: 1 },
    });
    scene.mount(harness.ctx);

    scene.focusView({ lat: 20, lon: 30, zoom: 2 });
    let active = true;
    let now = 1_000;
    let frames = 0;
    while (active && frames < 200) {
      active = scene.renderFrame(now);
      now += 16;
      frames += 1;
    }
    expect(active).toBe(false);
    expect(frames).toBeGreaterThan(1);
    expect(scene.getCameraState()).toEqual({ lat: 20, lon: 30, zoom: 2 });

    scene.focusView({ lat: -10, lon: -20, zoom: 1.5 }, true);
    expect(scene.getCameraState()).toEqual({ lat: -10, lon: -20, zoom: 1.5 });
    expect(scene.renderFrame(now)).toBe(false);

    scene.dispose();
    harness.cleanup();
  });

  it('applies intuitive drag signs, rejects >= 6 px round-trip jitter as clicks, and cancels on visibilitychange', () => {
    const harness = createHarness();
    const vm = buildTestViewModel();
    const targetAirport = vm.airports[0];
    if (targetAirport === undefined) {
      throw new Error('Expected at least one airport.');
    }

    const scene = createGlobeScene({
      initialCamera: { lat: targetAirport.lat, lon: targetAirport.lon, zoom: 1.5 },
    });
    const selections: (SelectionEntity | null)[] = [];
    scene.onSelect((entity) => selections.push(entity));

    scene.mount(harness.ctx);
    scene.setViewModel(vm);

    dispatchPointer(harness.canvas, 'pointerdown', { clientX: 400, clientY: 300, timeStamp: 100 });
    dispatchPointer(harness.canvas, 'pointermove', {
      clientX: 400 + CLICK_DRAG_THRESHOLD_PX + 2,
      clientY: 300,
      timeStamp: 116,
    });
    dispatchPointer(harness.canvas, 'pointermove', { clientX: 400, clientY: 300, timeStamp: 132 });
    dispatchPointer(harness.canvas, 'pointerup', { clientX: 400, clientY: 300, timeStamp: 148 });
    expect(selections).toHaveLength(0);

    scene.focusView({ lat: 0, lon: 0, zoom: 1.5 }, true);
    dispatchPointer(harness.canvas, 'pointerdown', { clientX: 400, clientY: 300, timeStamp: 200 });
    dispatchPointer(harness.canvas, 'pointermove', { clientX: 440, clientY: 330, timeStamp: 216 });
    const dragged = scene.getCameraState();
    expect(dragged.lon).toBeLessThan(0);
    expect(dragged.lat).toBeGreaterThan(0);

    const hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    hiddenSpy.mockRestore();
    expect(scene.renderFrame(232)).toBe(false);

    scene.dispose();
    harness.cleanup();
  });

  it('respects airports overlay visibility when picking entities', () => {
    const harness = createHarness();
    const vm = buildTestViewModel();
    const targetAirport = vm.airports[0];
    if (targetAirport === undefined) {
      throw new Error('Expected at least one airport.');
    }

    const airportsOverlay = createMockOverlay('airports');
    const scene = createGlobeScene({
      initialCamera: { lat: targetAirport.lat, lon: targetAirport.lon, zoom: 1.5 },
      overrideOverlays: [airportsOverlay],
    });
    const selections: (SelectionEntity | null)[] = [];
    scene.onSelect((entity) => selections.push(entity));

    scene.mount(harness.ctx);
    scene.setViewModel(vm);

    scene.setOverlayVisible('airports', false);
    dispatchPointer(harness.canvas, 'pointerdown', { clientX: 400, clientY: 300, timeStamp: 100 });
    dispatchPointer(harness.canvas, 'pointerup', { clientX: 400, clientY: 300, timeStamp: 120 });
    expect(selections.at(-1)?.type).not.toBe('airport');

    scene.setOverlayVisible('airports', true);
    dispatchPointer(harness.canvas, 'pointerdown', { clientX: 400, clientY: 300, timeStamp: 200 });
    dispatchPointer(harness.canvas, 'pointerup', { clientX: 400, clientY: 300, timeStamp: 220 });
    expect(selections.at(-1)).toEqual({ type: 'airport', id: targetAirport.id });

    scene.dispose();
    harness.cleanup();
  });

  it('preserves pre-mount setRenderState overlay visibility across mount and registerOverlay', () => {
    const harness = createHarness();
    const custom = createMockOverlay('custom-check');
    const late = createMockOverlay('custom-late');
    const scene = createGlobeScene({ extraOverlays: [custom] });

    scene.setRenderState({
      filters: {
        airlineId: 'ALL',
        cabinClass: 'ALL',
        spillOnly: false,
        terrainPreset: 'earth',
      },
      selected: null,
      hovered: null,
      visibility: {
        'custom-check': false,
      },
    });
    scene.registerOverlay(late);
    scene.mount(harness.ctx);

    expect(custom.visible).toBe(false);

    scene.dispose();
    harness.cleanup();
  });

  it('throws when extraOverlays duplicates a built-in overlay id or overrideOverlays targets an unknown id', () => {
    expect(() => {
      createGlobeScene({ extraOverlays: [createMockOverlay('airports')] });
    }).toThrow('Overlay "airports" is already registered.');

    expect(() => {
      createGlobeScene({ overrideOverlays: [createMockOverlay('nonexistent-overlay')] });
    }).toThrow('Override overlay id(s) did not match any built-in overlay: nonexistent-overlay.');

    expect(() => {
      createGlobeScene({
        overrideOverlays: [createMockOverlay('airports'), createMockOverlay('airports')],
      });
    }).toThrow('Override overlay "airports" is already specified.');
  });
});
