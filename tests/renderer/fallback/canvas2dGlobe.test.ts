import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resolveDemandTurn,
  type DemandSnapshot,
  type FlightCabinSnapshot,
  type FlightEdge,
  type ResolvedWorld,
} from '@/engine';
import { resolveDiskWorld } from '@tests/helpers/loadDiskDataset';
import {
  CANVAS2D_CLICK_DRAG_THRESHOLD_PX,
  createCanvas2DGlobe,
} from '@/renderer/fallback/canvas2dGlobe';
import { projectPoint } from '@/renderer/math/cameraMath';
import { colorHexToCss, getRouteLoadColorHex } from '@/renderer/math/colors';
import { latLonToUnitVec3 } from '@/renderer/math/spherical';
import type { WorldBordersData } from '@/renderer/shared/worldBorders';
import {
  AIRPORT_PIN_RADIUS,
  CAMERA_PRESET_BRAZIL,
  GLOBE_RADIUS,
  type CameraState,
  type GlobeRenderState,
  type GlobeViewModel,
  type SelectionEntity,
} from '@/renderer/types';
import { buildGlobeViewModel, resolveRouteSlice } from '@/renderer/viewModel';

interface FakeGradient {
  readonly stops: Array<{ offset: number; color: string }>;
  addColorStop(offset: number, color: string): void;
}

interface RecordedStroke {
  readonly strokeStyle: string | FakeGradient;
  readonly lineWidth: number;
  readonly globalAlpha: number;
}

interface Mock2DContextHarness {
  readonly ctx: CanvasRenderingContext2D;
  readonly fillStyles: string[];
  readonly strokeStyles: string[];
  readonly lineWidths: number[];
  readonly strokes: RecordedStroke[];
  readonly gradients: FakeGradient[];
  readonly transformCalls: Array<readonly [number, number, number, number, number, number]>;
  readonly fillRectCalls: Array<readonly [number, number, number, number]>;
  readonly arcRadii: number[];
  readonly counts: {
    fillRect: number;
    arc: number;
    moveTo: number;
    lineTo: number;
    stroke: number;
    fill: number;
    clip: number;
    save: number;
    restore: number;
    setTransform: number;
  };
  reset(): void;
}

function createMock2DContext(): Mock2DContextHarness {
  const fillStyles: string[] = [];
  const strokeStyles: string[] = [];
  const lineWidths: number[] = [];
  const strokes: RecordedStroke[] = [];
  const gradients: FakeGradient[] = [];
  const transformCalls: Array<readonly [number, number, number, number, number, number]> = [];
  const fillRectCalls: Array<readonly [number, number, number, number]> = [];
  const arcRadii: number[] = [];
  const counts = {
    fillRect: 0,
    arc: 0,
    moveTo: 0,
    lineTo: 0,
    stroke: 0,
    fill: 0,
    clip: 0,
    save: 0,
    restore: 0,
    setTransform: 0,
  };

  let currentFillStyle: string | FakeGradient = '';
  let currentStrokeStyle: string | FakeGradient = '';
  let currentLineWidth = 1;

  const ctx = {
    globalAlpha: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    get fillStyle(): string | FakeGradient {
      return currentFillStyle;
    },
    set fillStyle(value: string | FakeGradient) {
      currentFillStyle = value;
      if (typeof value === 'string') {
        fillStyles.push(value);
      }
    },
    get strokeStyle(): string | FakeGradient {
      return currentStrokeStyle;
    },
    set strokeStyle(value: string | FakeGradient) {
      currentStrokeStyle = value;
      if (typeof value === 'string') {
        strokeStyles.push(value);
      }
    },
    get lineWidth(): number {
      return currentLineWidth;
    },
    set lineWidth(value: number) {
      currentLineWidth = value;
      lineWidths.push(value);
    },
    setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => {
      counts.setTransform += 1;
      transformCalls.push([a, b, c, d, e, f]);
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      counts.fillRect += 1;
      fillRectCalls.push([x, y, w, h]);
    },
    beginPath: () => undefined,
    arc: (_x: number, _y: number, radius: number) => {
      counts.arc += 1;
      arcRadii.push(radius);
    },
    moveTo: () => {
      counts.moveTo += 1;
    },
    lineTo: () => {
      counts.lineTo += 1;
    },
    stroke: () => {
      counts.stroke += 1;
      strokes.push({
        strokeStyle: currentStrokeStyle,
        lineWidth: currentLineWidth,
        globalAlpha: ctx.globalAlpha,
      });
    },
    fill: () => {
      counts.fill += 1;
    },
    clip: () => {
      counts.clip += 1;
    },
    save: () => {
      counts.save += 1;
    },
    restore: () => {
      counts.restore += 1;
    },
    createRadialGradient: (): FakeGradient => {
      const stops: Array<{ offset: number; color: string }> = [];
      const gradient: FakeGradient = {
        stops,
        addColorStop(offset: number, color: string): void {
          stops.push({ offset, color });
        },
      };
      gradients.push(gradient);
      return gradient;
    },
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    fillStyles,
    strokeStyles,
    lineWidths,
    strokes,
    gradients,
    transformCalls,
    fillRectCalls,
    arcRadii,
    counts,
    reset: () => {
      fillStyles.length = 0;
      strokeStyles.length = 0;
      lineWidths.length = 0;
      strokes.length = 0;
      gradients.length = 0;
      transformCalls.length = 0;
      fillRectCalls.length = 0;
      arcRadii.length = 0;
      counts.fillRect = 0;
      counts.arc = 0;
      counts.moveTo = 0;
      counts.lineTo = 0;
      counts.stroke = 0;
      counts.fill = 0;
      counts.clip = 0;
      counts.save = 0;
      counts.restore = 0;
      counts.setTransform = 0;
    },
  };
}

interface RafController {
  readonly pendingCount: () => number;
  readonly requestAnimationFrame: (cb: FrameRequestCallback) => number;
  readonly cancelAnimationFrame: (id: number) => void;
  readonly now: () => number;
  readonly flushNext: (dtMs?: number) => boolean;
  readonly flushAll: (dtMs?: number, maxFrames?: number) => number;
}

function createRafController(startMs = 0): RafController {
  let currentMs = startMs;
  let nextId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();

  const flushNext = (dtMs = 16): boolean => {
    const first = callbacks.entries().next();
    if (first.done) {
      return false;
    }
    const [id, callback] = first.value;
    callbacks.delete(id);
    currentMs += dtMs;
    callback(currentMs);
    return true;
  };

  return {
    pendingCount: () => callbacks.size,
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      const id = nextId;
      nextId += 1;
      callbacks.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      callbacks.delete(id);
    },
    now: () => currentMs,
    flushNext,
    flushAll: (dtMs = 16, maxFrames = 300) => {
      let ran = 0;
      while (ran < maxFrames && flushNext(dtMs)) {
        ran += 1;
      }
      return ran;
    },
  };
}

function buildTestViewModel(): GlobeViewModel {
  const world = resolveDiskWorld(0);
  const result = resolveDemandTurn(world.demandInput);
  if (!result.ok) {
    throw new Error('Expected valid demand snapshot for Canvas2DGlobe tests.');
  }
  return buildGlobeViewModel(world, result.snapshot, 0);
}

function buildEmptyViewModel(base: GlobeViewModel): GlobeViewModel {
  return {
    ...base,
    airports: [],
    airportsById: {},
    routes: [],
    routesById: {},
    odChords: [],
    allOdChords: [],
    odChordsByRegion: {},
    bridges: [],
    regionsById: {},
  };
}

function buildSampleBorders(): WorldBordersData {
  const frontA = latLonToUnitVec3({ lat: 0, lon: 0 });
  const frontB = latLonToUnitVec3({ lat: 10, lon: 10 });
  const backA = latLonToUnitVec3({ lat: 0, lon: 180 });
  const backB = latLonToUnitVec3({ lat: 10, lon: 170 });
  return {
    polylines: [],
    segmentPositions: new Float32Array([
      frontA.x,
      frontA.y,
      frontA.z,
      frontB.x,
      frontB.y,
      frontB.z,
      backA.x,
      backA.y,
      backA.z,
      backB.x,
      backB.y,
      backB.z,
    ]),
    segmentCount: 2,
  };
}

function createHost(
  width = 800,
  height = 600,
): {
  readonly host: HTMLDivElement;
  readonly mock2d: Mock2DContextHarness;
  readonly canvas: HTMLCanvasElement;
} {
  const host = document.createElement('div');
  const canvas = document.createElement('canvas');
  const mock2d = createMock2DContext();
  const rect = {
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  };
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(rect);
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rect);
  vi.spyOn(canvas, 'getContext').mockReturnValue(mock2d.ctx);
  host.appendChild(canvas);
  return { host, mock2d, canvas };
}

function createDefaultRenderState(overrides?: Partial<GlobeRenderState>): GlobeRenderState {
  return {
    filters: {
      airlineId: 'ALL',
      cabinClass: 'ALL',
      spillOnly: false,
      terrainPreset: 'earth',
    },
    selected: null,
    hovered: null,
    visibility: {},
    ...overrides,
  };
}

function dispatchPointer(
  target: EventTarget,
  type: string,
  init: {
    pointerId?: number;
    clientX: number;
    clientY: number;
    pointerType?: string;
    button?: number;
    timeStamp?: number;
  },
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX,
    clientY: init.clientY,
    button: init.button ?? 0,
  });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
  Object.defineProperty(event, 'pointerType', { value: init.pointerType ?? 'mouse' });
  if (init.timeStamp !== undefined) {
    Object.defineProperty(event, 'timeStamp', { value: init.timeStamp });
  }
  target.dispatchEvent(event);
}

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
}

describe('Canvas2DGlobe', () => {
  afterEach(() => {
    setDocumentHidden(false);
    vi.restoreAllMocks();
  });

  it('matches GlobeView contract and built-in overlay descriptor parity', () => {
    const { host, canvas } = createHost();
    const raf = createRafController();
    const globe = createCanvas2DGlobe(host, {
      canvas,
      bordersData: buildSampleBorders(),
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });

    expect(globe.engineKind).toBe('canvas2d');
    const overlays = globe.getOverlays();
    expect(overlays.map((entry) => entry.id)).toEqual([
      'terrain',
      'borders',
      'catchments',
      'odDemand',
      'routes',
      'airports',
      'atmosphere',
    ]);
    expect(overlays.map((entry) => entry.order)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(overlays.find((entry) => entry.id === 'terrain')?.toggleable).toBe(false);
    expect(overlays.find((entry) => entry.id === 'odDemand')?.defaultVisible).toBe(false);

    globe.dispose();
  });

  it('creates and removes its own full-bleed canvas cleanly on idempotent dispose', () => {
    const host = document.createElement('div');
    const mock2d = createMock2DContext();
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreate(tagName);
      if (tagName === 'canvas') {
        vi.spyOn(el as HTMLCanvasElement, 'getContext').mockReturnValue(mock2d.ctx);
      }
      return el;
    });

    const raf = createRafController();
    const globe = createCanvas2DGlobe(host, {
      bordersData: buildSampleBorders(),
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });

    const created = host.querySelector('canvas');
    expect(created).not.toBeNull();
    expect(created?.style.width).toBe('100%');
    expect(created?.style.height).toBe('100%');
    expect(raf.pendingCount()).toBe(1);

    globe.dispose();
    globe.dispose();

    expect(host.querySelectorAll('canvas')).toHaveLength(0);
    expect(raf.pendingCount()).toBe(0);
  });

  it('preserves caller-provided canvas on dispose and removes window/document listeners', () => {
    const { host, canvas } = createHost();
    const raf = createRafController();
    const winRemove = vi.spyOn(window, 'removeEventListener');
    const docRemove = vi.spyOn(document, 'removeEventListener');

    const globe = createCanvas2DGlobe(host, {
      canvas,
      bordersData: buildSampleBorders(),
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });

    globe.dispose();

    expect(host.contains(canvas)).toBe(true);
    expect(winRemove).toHaveBeenCalledWith('blur', expect.any(Function));
    expect(docRemove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });

  it('renders ocean sphere, borders, catchments, OD chords, routes, pins, and respects terrain preset', () => {
    const { host, canvas, mock2d } = createHost(800, 600);
    const raf = createRafController();
    const vm = buildTestViewModel();
    const globe = createCanvas2DGlobe(host, {
      canvas,
      initialCamera: CAMERA_PRESET_BRAZIL,
      bordersData: buildSampleBorders(),
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });

    globe.setViewModel(vm);
    const selectedAirport = vm.airports.find((airport) => airport.id === 'GRU') ?? vm.airports[0];
    expect(selectedAirport).toBeDefined();

    globe.setRenderState(
      createDefaultRenderState({
        filters: {
          airlineId: 'ALL',
          cabinClass: 'ALL',
          spillOnly: false,
          terrainPreset: 'earth',
        },
        selected:
          selectedAirport !== undefined ? { type: 'airport', id: selectedAirport.id } : null,
        visibility: { odDemand: true },
      }),
    );

    mock2d.reset();
    raf.flushNext(16);

    expect(mock2d.counts.fillRect).toBe(1);
    expect(mock2d.counts.clip).toBe(1);
    expect(mock2d.counts.stroke).toBeGreaterThan(2);
    expect(mock2d.fillStyles).toContain('#030914');
    expect(mock2d.gradients.length).toBeGreaterThanOrEqual(2);

    const earthStops = mock2d.gradients.flatMap((g) => g.stops.map((s) => s.color));
    expect(earthStops).toContain('#071a33');

    globe.setRenderState(
      createDefaultRenderState({
        filters: {
          airlineId: 'ALL',
          cabinClass: 'economy',
          spillOnly: false,
          terrainPreset: 'slate',
        },
        selected: null,
        visibility: { terrain: false, atmosphere: false, borders: false },
      }),
    );

    mock2d.reset();
    raf.flushNext(16);

    expect(mock2d.fillStyles).toContain('#060b14');
    expect(mock2d.counts.clip).toBe(0);
    expect(mock2d.gradients).toHaveLength(1);
    const slateStops = mock2d.gradients.flatMap((g) => g.stops.map((s) => s.color));
    expect(slateStops).toContain('#0f172a');

    const economyRoute = vm.routes.find((route) => route.cabins.economy !== undefined);
    if (economyRoute !== undefined) {
      const slice = resolveRouteSlice(economyRoute, 'economy');
      expect(slice).not.toBeNull();
      if (slice !== null) {
        expect(mock2d.strokeStyles).toContain(colorHexToCss(slice.colorHex));
      }
    }

    globe.dispose();
  });

  it('draws only visible front-hemisphere border segments and ignores non-toggleable terrain off', () => {
    const { host, canvas, mock2d } = createHost(800, 600);
    const raf = createRafController();
    const globe = createCanvas2DGlobe(host, {
      canvas,
      initialCamera: { lat: 0, lon: 0, zoom: 1 },
      bordersData: buildSampleBorders(),
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });

    globe.setOverlayVisible('terrain', false);
    globe.setOverlayVisible('atmosphere', false);
    mock2d.reset();
    raf.flushNext(16);

    expect(mock2d.counts.moveTo).toBe(1);
    expect(mock2d.counts.lineTo).toBe(1);
    expect(mock2d.gradients).toHaveLength(1);

    globe.dispose();
  });

  it('handles 0-route and 0-airport view models cleanly without throwing', () => {
    const { host, canvas, mock2d } = createHost(800, 600);
    const raf = createRafController();
    const emptyVm = buildEmptyViewModel(buildTestViewModel());
    const globe = createCanvas2DGlobe(host, {
      canvas,
      bordersData: buildSampleBorders(),
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });

    globe.setViewModel(emptyVm);
    globe.setOverlayVisible('odDemand', true);
    mock2d.reset();

    expect(() => raf.flushNext(16)).not.toThrow();
    expect(mock2d.counts.fillRect).toBe(1);

    globe.dispose();
  });

  it('merges partial visibility updates without dropping unspecified overlays', () => {
    const { host, canvas, mock2d } = createHost(800, 600);
    const raf = createRafController();
    const globe = createCanvas2DGlobe(host, {
      canvas,
      bordersData: buildSampleBorders(),
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });

    globe.setOverlayVisible('borders', false);
    globe.setRenderState(
      createDefaultRenderState({
        visibility: { odDemand: true, unknownOverlay: true, terrain: false },
      }),
    );

    mock2d.reset();
    raf.flushNext(16);

    expect(mock2d.counts.clip).toBe(0);
    expect(mock2d.gradients.length).toBeGreaterThanOrEqual(2);

    globe.dispose();
  });

  it('picks airports and routes using orthographic projection, respects visibility/filters, and distinguishes click vs drag', () => {
    const { host, canvas } = createHost(800, 600);
    const raf = createRafController();
    const vm = buildTestViewModel();
    const airport = vm.airports[0];
    expect(airport).toBeDefined();
    if (airport === undefined) {
      return;
    }

    const camera: CameraState = { lat: airport.lat, lon: airport.lon, zoom: 1.5 };
    const globe = createCanvas2DGlobe(host, {
      canvas,
      initialCamera: camera,
      bordersData: buildSampleBorders(),
      reducedMotion: true,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });

    globe.setViewModel(vm);
    raf.flushAll(16);

    const screen = projectPoint(
      {
        x: airport.unitPos.x * AIRPORT_PIN_RADIUS,
        y: airport.unitPos.y * AIRPORT_PIN_RADIUS,
        z: airport.unitPos.z * AIRPORT_PIN_RADIUS,
      },
      camera,
      { width: 800, height: 600 },
      'orthographic',
      GLOBE_RADIUS,
    );
    expect(screen.visible).toBe(true);

    const selected: Array<SelectionEntity | null> = [];
    globe.onSelect((entity) => selected.push(entity));

    dispatchPointer(canvas, 'pointerdown', {
      clientX: screen.x,
      clientY: screen.y,
      button: 2,
      timeStamp: 100,
    });
    dispatchPointer(canvas, 'pointerup', {
      clientX: screen.x,
      clientY: screen.y,
      button: 2,
      timeStamp: 120,
    });
    expect(selected).toHaveLength(0);

    dispatchPointer(canvas, 'pointerdown', {
      clientX: screen.x,
      clientY: screen.y,
      timeStamp: 200,
    });
    dispatchPointer(canvas, 'pointerup', {
      clientX: screen.x + 2,
      clientY: screen.y + 1,
      timeStamp: 220,
    });
    expect(selected).toHaveLength(1);
    expect(selected[0]).toEqual({ type: 'airport', id: airport.id });

    globe.setOverlayVisible('airports', false);
    globe.setOverlayVisible('routes', false);
    dispatchPointer(canvas, 'pointerdown', {
      clientX: screen.x,
      clientY: screen.y,
      timeStamp: 300,
    });
    dispatchPointer(canvas, 'pointerup', {
      clientX: screen.x,
      clientY: screen.y,
      timeStamp: 320,
    });
    expect(selected).toHaveLength(2);
    expect(selected[1]).toBeNull();

    dispatchPointer(canvas, 'pointerdown', {
      clientX: 400,
      clientY: 300,
      timeStamp: 400,
    });
    dispatchPointer(canvas, 'pointermove', {
      clientX: 400 + CANVAS2D_CLICK_DRAG_THRESHOLD_PX + 20,
      clientY: 300 + 10,
      timeStamp: 420,
    });
    dispatchPointer(canvas, 'pointerup', {
      clientX: 400 + CANVAS2D_CLICK_DRAG_THRESHOLD_PX + 20,
      clientY: 300 + 10,
      timeStamp: 430,
    });
    expect(selected).toHaveLength(2);

    const shifted = projectPoint(
      {
        x: airport.unitPos.x * AIRPORT_PIN_RADIUS,
        y: airport.unitPos.y * AIRPORT_PIN_RADIUS,
        z: airport.unitPos.z * AIRPORT_PIN_RADIUS,
      },
      camera,
      { width: 800, height: 600 },
      'orthographic',
      GLOBE_RADIUS,
    );
    expect(shifted.x).toBeGreaterThan(0);

    globe.dispose();
  });

  it('suppresses touch ghost hover and cancels drag/velocity on pointercancel, blur, and visibilitychange', () => {
    const { host, canvas } = createHost(800, 600);
    const raf = createRafController();
    const vm = buildTestViewModel();
    const airport = vm.airports[0];
    expect(airport).toBeDefined();
    if (airport === undefined) {
      return;
    }

    const camera: CameraState = { lat: airport.lat, lon: airport.lon, zoom: 1.5 };
    const globe = createCanvas2DGlobe(host, {
      canvas,
      initialCamera: camera,
      bordersData: buildSampleBorders(),
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });
    globe.setViewModel(vm);
    raf.flushAll(16);

    const screen = projectPoint(
      {
        x: airport.unitPos.x * AIRPORT_PIN_RADIUS,
        y: airport.unitPos.y * AIRPORT_PIN_RADIUS,
        z: airport.unitPos.z * AIRPORT_PIN_RADIUS,
      },
      camera,
      { width: 800, height: 600 },
      'orthographic',
      GLOBE_RADIUS,
    );

    const hovered: Array<SelectionEntity | null> = [];
    globe.onHover((entity) => hovered.push(entity));

    dispatchPointer(canvas, 'pointermove', {
      clientX: screen.x,
      clientY: screen.y,
      pointerType: 'touch',
    });
    expect(hovered).toHaveLength(0);

    dispatchPointer(canvas, 'pointermove', {
      clientX: screen.x,
      clientY: screen.y,
      pointerType: 'mouse',
    });
    expect(hovered).toContainEqual({ type: 'airport', id: airport.id });

    dispatchPointer(canvas, 'pointerdown', {
      clientX: screen.x,
      clientY: screen.y,
      pointerType: 'touch',
      timeStamp: 100,
    });
    dispatchPointer(canvas, 'pointerup', {
      clientX: screen.x,
      clientY: screen.y,
      pointerType: 'touch',
      timeStamp: 120,
    });
    expect(hovered[hovered.length - 1]).toBeNull();

    dispatchPointer(canvas, 'pointerdown', { clientX: 400, clientY: 300, timeStamp: 200 });
    dispatchPointer(canvas, 'pointermove', { clientX: 440, clientY: 320, timeStamp: 216 });
    dispatchPointer(canvas, 'pointercancel', { clientX: 440, clientY: 320, timeStamp: 220 });
    raf.flushAll(16);
    expect(raf.pendingCount()).toBe(0);

    dispatchPointer(canvas, 'pointerdown', { clientX: 400, clientY: 300, timeStamp: 300 });
    dispatchPointer(canvas, 'pointermove', { clientX: 430, clientY: 300, timeStamp: 316 });
    window.dispatchEvent(new Event('blur'));
    raf.flushAll(16);
    expect(raf.pendingCount()).toBe(0);

    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, cancelable: true }));
    expect(raf.pendingCount()).toBe(1);

    setDocumentHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(raf.pendingCount()).toBe(0);

    setDocumentHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(raf.pendingCount()).toBe(1);
    raf.flushAll(16);
    expect(raf.pendingCount()).toBe(0);

    globe.dispose();
  });

  it('supports two-finger pinch zoom and settles to 0 fps idle RAF loop', () => {
    const { host, canvas } = createHost(800, 600);
    const raf = createRafController();
    const activityEvents: boolean[] = [];

    const globe = createCanvas2DGlobe(host, {
      canvas,
      bordersData: buildSampleBorders(),
      reducedMotion: false,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });
    globe.onRenderActivity((active) => activityEvents.push(active));

    expect(raf.pendingCount()).toBe(1);
    raf.flushNext(16);
    expect(raf.pendingCount()).toBe(0);
    expect(activityEvents).toEqual([false]);

    globe.focusView(CAMERA_PRESET_BRAZIL, false);
    expect(activityEvents).toEqual([false, true]);
    const animatedFrames = raf.flushAll(16, 200);
    expect(animatedFrames).toBeGreaterThan(1);
    expect(raf.pendingCount()).toBe(0);
    expect(activityEvents[activityEvents.length - 1]).toBe(false);

    dispatchPointer(canvas, 'pointerdown', {
      pointerId: 1,
      clientX: 300,
      clientY: 300,
      pointerType: 'touch',
      timeStamp: 100,
    });
    dispatchPointer(canvas, 'pointerdown', {
      pointerId: 2,
      clientX: 400,
      clientY: 300,
      pointerType: 'touch',
      timeStamp: 105,
    });
    dispatchPointer(canvas, 'pointermove', {
      pointerId: 2,
      clientX: 500,
      clientY: 300,
      pointerType: 'touch',
      timeStamp: 120,
    });
    dispatchPointer(canvas, 'pointerup', {
      pointerId: 1,
      clientX: 300,
      clientY: 300,
      pointerType: 'touch',
      timeStamp: 130,
    });
    dispatchPointer(canvas, 'pointerup', {
      pointerId: 2,
      clientX: 500,
      clientY: 300,
      pointerType: 'touch',
      timeStamp: 135,
    });

    expect(raf.pendingCount()).toBe(1);
    raf.flushAll(16);
    expect(raf.pendingCount()).toBe(0);

    globe.dispose();
  });

  it('snaps focusView in one frame when reducedMotion is true', () => {
    const { host, canvas } = createHost(800, 600);
    const raf = createRafController();
    const globe = createCanvas2DGlobe(host, {
      canvas,
      bordersData: buildSampleBorders(),
      reducedMotion: true,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });
    raf.flushAll(16);

    globe.focusView(CAMERA_PRESET_BRAZIL, false);
    expect(raf.pendingCount()).toBe(1);
    const frames = raf.flushAll(16);
    expect(frames).toBe(1);
    expect(raf.pendingCount()).toBe(0);

    globe.dispose();
  });

  it('picks routes via orthographic projection, filters hidden routes, and rotates camera on drag', () => {
    const { host, canvas } = createHost(800, 600);
    const raf = createRafController();
    const vm = buildTestViewModel();
    const route = vm.routes[0];
    expect(route).toBeDefined();
    if (route === undefined) {
      return;
    }

    const midUnit = {
      x: (route.startUnit.x + route.endUnit.x) * 0.5,
      y: (route.startUnit.y + route.endUnit.y) * 0.5,
      z: (route.startUnit.z + route.endUnit.z) * 0.5,
    };
    const midLen = Math.hypot(midUnit.x, midUnit.y, midUnit.z);
    const midNorm = { x: midUnit.x / midLen, y: midUnit.y / midLen, z: midUnit.z / midLen };
    const lat = (Math.asin(Math.max(-1, Math.min(1, midNorm.y))) * 180) / Math.PI;
    const rawTheta = Math.atan2(midNorm.z, -midNorm.x);
    const theta = rawTheta < 0 ? rawTheta + Math.PI * 2 : rawTheta;
    const lon = (theta * 180) / Math.PI - 180;

    const camera: CameraState = { lat, lon, zoom: 1.8 };
    const globe = createCanvas2DGlobe(host, {
      canvas,
      initialCamera: camera,
      bordersData: buildSampleBorders(),
      reducedMotion: true,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });
    globe.setViewModel(vm);
    globe.setOverlayVisible('airports', false);
    raf.flushAll(16);

    const routeMidScreen = projectPoint(
      {
        x: midNorm.x * route.apexRadius,
        y: midNorm.y * route.apexRadius,
        z: midNorm.z * route.apexRadius,
      },
      camera,
      { width: 800, height: 600 },
      'orthographic',
      GLOBE_RADIUS,
    );
    expect(routeMidScreen.visible).toBe(true);

    const selected: Array<SelectionEntity | null> = [];
    globe.onSelect((entity) => selected.push(entity));

    dispatchPointer(canvas, 'pointerdown', {
      clientX: routeMidScreen.x,
      clientY: routeMidScreen.y,
      timeStamp: 100,
    });
    dispatchPointer(canvas, 'pointerup', {
      clientX: routeMidScreen.x,
      clientY: routeMidScreen.y,
      timeStamp: 110,
    });
    expect(selected).toHaveLength(1);
    expect(selected[0]?.type).toBe('route');

    globe.setRenderState(
      createDefaultRenderState({
        filters: {
          airlineId: 'NON_EXISTENT_AIRLINE',
          cabinClass: 'ALL',
          spillOnly: false,
          terrainPreset: 'earth',
        },
        visibility: { airports: false, routes: true },
      }),
    );
    dispatchPointer(canvas, 'pointerdown', {
      clientX: routeMidScreen.x,
      clientY: routeMidScreen.y,
      timeStamp: 200,
    });
    dispatchPointer(canvas, 'pointerup', {
      clientX: routeMidScreen.x,
      clientY: routeMidScreen.y,
      timeStamp: 210,
    });
    expect(selected[1]).toBeNull();

    const originAirport = vm.airportsById[route.minAirportId];
    if (originAirport !== undefined) {
      const originCamera: CameraState = {
        lat: originAirport.lat,
        lon: originAirport.lon,
        zoom: 1.5,
      };
      globe.focusView(originCamera, true);
      globe.setOverlayVisible('airports', true);
      raf.flushAll(16);

      const dx = 60;
      const dy = 40;
      dispatchPointer(canvas, 'pointerdown', {
        clientX: 400,
        clientY: 300,
        timeStamp: 300,
      });
      dispatchPointer(canvas, 'pointermove', {
        clientX: 400 + dx,
        clientY: 300 + dy,
        timeStamp: 350,
      });
      dispatchPointer(canvas, 'pointerup', {
        clientX: 400 + dx,
        clientY: 300 + dy,
        timeStamp: 550,
      });

      const degPerPx = 140 / 600 / 1.5;
      const rotatedCamera: CameraState = {
        lat: originCamera.lat + dy * degPerPx,
        lon: originCamera.lon - dx * degPerPx,
        zoom: 1.5,
      };
      const expectedAirportPos = projectPoint(
        {
          x: originAirport.unitPos.x * AIRPORT_PIN_RADIUS,
          y: originAirport.unitPos.y * AIRPORT_PIN_RADIUS,
          z: originAirport.unitPos.z * AIRPORT_PIN_RADIUS,
        },
        rotatedCamera,
        { width: 800, height: 600 },
        'orthographic',
        GLOBE_RADIUS,
      );
      expect(expectedAirportPos.x).toBeGreaterThan(400);
      expect(expectedAirportPos.y).toBeGreaterThan(300);

      dispatchPointer(canvas, 'pointerdown', {
        clientX: expectedAirportPos.x,
        clientY: expectedAirportPos.y,
        timeStamp: 600,
      });
      dispatchPointer(canvas, 'pointerup', {
        clientX: expectedAirportPos.x,
        clientY: expectedAirportPos.y,
        timeStamp: 610,
      });
      expect(selected[2]).toEqual({ type: 'airport', id: originAirport.id });
    }

    globe.dispose();
  });

  it('handles null 2d context gracefully and emits calm status message without queueing RAF', () => {
    const host = document.createElement('div');
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getContext').mockReturnValue(null);
    const raf = createRafController();

    const globe = createCanvas2DGlobe(host, {
      canvas,
      bordersData: buildSampleBorders(),
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });

    const messages: Array<string | null> = [];
    globe.onStatusMessage((msg) => messages.push(msg));

    expect(messages).toEqual(['2D map rendering is unavailable in this browser.']);
    expect(raf.pendingCount()).toBe(0);

    globe.setOverlayVisible('routes', false);
    expect(raf.pendingCount()).toBe(0);

    globe.dispose();
  });

  it('cleans up RAF, ResizeObserver, listeners, and owned canvas even if hover or activity listeners throw on dispose', () => {
    const host = document.createElement('div');
    const mock2d = createMock2DContext();
    const rect = {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    };
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(rect);
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = origCreate(tagName);
      if (tagName === 'canvas') {
        vi.spyOn(el as HTMLCanvasElement, 'getContext').mockReturnValue(mock2d.ctx);
        vi.spyOn(el as HTMLCanvasElement, 'getBoundingClientRect').mockReturnValue(rect);
      }
      return el;
    });

    const disconnectSpy = vi.fn();
    const observeSpy = vi.fn();
    const originalResizeObserver = globalThis.ResizeObserver;
    class StubResizeObserver {
      observe = observeSpy;
      disconnect = disconnectSpy;
      unobserve = vi.fn();
    }
    vi.stubGlobal('ResizeObserver', StubResizeObserver);

    try {
      const winRemove = vi.spyOn(window, 'removeEventListener');
      const docRemove = vi.spyOn(document, 'removeEventListener');
      const raf = createRafController();
      const vm = buildTestViewModel();
      const airport = vm.airports[0];
      expect(airport).toBeDefined();
      if (airport === undefined) {
        return;
      }

      const camera: CameraState = { lat: airport.lat, lon: airport.lon, zoom: 1.5 };
      const globe = createCanvas2DGlobe(host, {
        initialCamera: camera,
        bordersData: buildSampleBorders(),
        requestAnimationFrame: raf.requestAnimationFrame,
        cancelAnimationFrame: raf.cancelAnimationFrame,
        now: raf.now,
      });
      globe.setViewModel(vm);
      raf.flushAll(16);

      const screen = projectPoint(
        {
          x: airport.unitPos.x * AIRPORT_PIN_RADIUS,
          y: airport.unitPos.y * AIRPORT_PIN_RADIUS,
          z: airport.unitPos.z * AIRPORT_PIN_RADIUS,
        },
        camera,
        { width: 800, height: 600 },
        'orthographic',
        GLOBE_RADIUS,
      );
      const createdCanvas = host.querySelector('canvas');
      expect(createdCanvas).not.toBeNull();
      if (createdCanvas === null) {
        return;
      }
      dispatchPointer(createdCanvas, 'pointermove', {
        clientX: screen.x,
        clientY: screen.y,
        pointerType: 'mouse',
      });

      globe.onHover(() => {
        throw new Error('hover listener failure');
      });
      globe.onRenderActivity((active) => {
        if (!active) {
          throw new Error('activity listener failure');
        }
      });
      globe.setOverlayVisible('odDemand', true);
      expect(raf.pendingCount()).toBe(1);

      try {
        globe.dispose();
      } catch {
        void 0;
      }

      expect(raf.pendingCount()).toBe(0);
      expect(disconnectSpy).toHaveBeenCalledTimes(1);
      expect(host.querySelectorAll('canvas')).toHaveLength(0);
      expect(winRemove).toHaveBeenCalledWith('blur', expect.any(Function));
      expect(docRemove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));

      globe.setOverlayVisible('routes', false);
      globe.focusView(CAMERA_PRESET_BRAZIL, true);
      expect(raf.pendingCount()).toBe(0);
    } finally {
      vi.stubGlobal('ResizeObserver', originalResizeObserver);
    }
  });

  it('scales backing store by DPR without exponential growth when layout rects are zero and picks in CSS pixels', () => {
    const { host, canvas, mock2d } = createHost(800, 600);
    const raf = createRafController();
    const vm = buildTestViewModel();
    const airport = vm.airports[0];
    expect(airport).toBeDefined();
    if (airport === undefined) {
      return;
    }

    const camera: CameraState = { lat: airport.lat, lon: airport.lon, zoom: 1.5 };
    const globe = createCanvas2DGlobe(host, {
      canvas,
      initialCamera: camera,
      devicePixelRatio: 2,
      bordersData: buildSampleBorders(),
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });
    globe.setViewModel(vm);
    mock2d.reset();
    raf.flushAll(16);

    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);
    expect(mock2d.transformCalls).toContainEqual([2, 0, 0, 2, 0, 0]);

    const screen = projectPoint(
      {
        x: airport.unitPos.x * AIRPORT_PIN_RADIUS,
        y: airport.unitPos.y * AIRPORT_PIN_RADIUS,
        z: airport.unitPos.z * AIRPORT_PIN_RADIUS,
      },
      camera,
      { width: 800, height: 600 },
      'orthographic',
      GLOBE_RADIUS,
    );
    const selected: Array<SelectionEntity | null> = [];
    globe.onSelect((entity) => selected.push(entity));
    dispatchPointer(canvas, 'pointerdown', {
      clientX: screen.x,
      clientY: screen.y,
      timeStamp: 100,
    });
    dispatchPointer(canvas, 'pointerup', {
      clientX: screen.x,
      clientY: screen.y,
      timeStamp: 110,
    });
    expect(selected).toEqual([{ type: 'airport', id: airport.id }]);
    globe.dispose();

    const unlaidHost = document.createElement('div');
    const unlaidCanvas = document.createElement('canvas');
    unlaidCanvas.width = 300;
    unlaidCanvas.height = 150;
    const unlaidMock = createMock2DContext();
    vi.spyOn(unlaidCanvas, 'getContext').mockReturnValue(unlaidMock.ctx);
    unlaidHost.appendChild(unlaidCanvas);
    const unlaidRaf = createRafController();
    const unlaidGlobe = createCanvas2DGlobe(unlaidHost, {
      canvas: unlaidCanvas,
      devicePixelRatio: 2,
      bordersData: buildSampleBorders(),
      requestAnimationFrame: unlaidRaf.requestAnimationFrame,
      cancelAnimationFrame: unlaidRaf.cancelAnimationFrame,
      now: unlaidRaf.now,
    });

    unlaidRaf.flushAll(16);
    const widthAfterFirst = unlaidCanvas.width;
    const heightAfterFirst = unlaidCanvas.height;

    for (let i = 0; i < 5; i += 1) {
      unlaidGlobe.setOverlayVisible('borders', i % 2 === 0);
      unlaidRaf.flushAll(16);
    }

    expect(unlaidCanvas.width).toBe(widthAfterFirst);
    expect(unlaidCanvas.height).toBe(heightAfterFirst);
    unlaidGlobe.dispose();
  });

  it('uses canvas bounding rect consistently for rendering and picking when host has padding', () => {
    const host = document.createElement('div');
    const canvas = document.createElement('canvas');
    const mock2d = createMock2DContext();
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 840,
      bottom: 640,
      width: 840,
      height: 640,
      toJSON: () => ({}),
    });
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 20,
      y: 20,
      left: 20,
      top: 20,
      right: 820,
      bottom: 620,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    });
    vi.spyOn(canvas, 'getContext').mockReturnValue(mock2d.ctx);
    host.appendChild(canvas);

    const raf = createRafController();
    const vm = buildTestViewModel();
    const airport = vm.airports[0];
    expect(airport).toBeDefined();
    if (airport === undefined) {
      return;
    }

    const camera: CameraState = { lat: airport.lat, lon: airport.lon, zoom: 1.5 };
    const globe = createCanvas2DGlobe(host, {
      canvas,
      initialCamera: camera,
      devicePixelRatio: 1,
      bordersData: buildSampleBorders(),
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });
    globe.setViewModel(vm);
    mock2d.reset();
    raf.flushAll(16);

    expect(canvas.width).toBe(800);
    expect(canvas.height).toBe(600);
    expect(mock2d.fillRectCalls).toContainEqual([0, 0, 800, 600]);

    const screen = projectPoint(
      {
        x: airport.unitPos.x * AIRPORT_PIN_RADIUS,
        y: airport.unitPos.y * AIRPORT_PIN_RADIUS,
        z: airport.unitPos.z * AIRPORT_PIN_RADIUS,
      },
      camera,
      { width: 800, height: 600 },
      'orthographic',
      GLOBE_RADIUS,
    );
    const selected: Array<SelectionEntity | null> = [];
    globe.onSelect((entity) => selected.push(entity));
    dispatchPointer(canvas, 'pointerdown', {
      clientX: 20 + screen.x,
      clientY: 20 + screen.y,
      timeStamp: 100,
    });
    dispatchPointer(canvas, 'pointerup', {
      clientX: 20 + screen.x,
      clientY: 20 + screen.y,
      timeStamp: 110,
    });
    expect(selected).toEqual([{ type: 'airport', id: airport.id }]);

    globe.dispose();
  });

  it('rejects round-trip jitter beyond click threshold and clamps wheel zoom within bounds', () => {
    const { host, canvas, mock2d } = createHost(800, 600);
    const raf = createRafController();
    const vm = buildTestViewModel();
    const airport = vm.airports[0];
    expect(airport).toBeDefined();
    if (airport === undefined) {
      return;
    }

    const camera: CameraState = { lat: airport.lat, lon: airport.lon, zoom: 1.5 };
    const globe = createCanvas2DGlobe(host, {
      canvas,
      initialCamera: camera,
      bordersData: buildSampleBorders(),
      reducedMotion: true,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });
    globe.setViewModel(vm);
    raf.flushAll(16);

    const screen = projectPoint(
      {
        x: airport.unitPos.x * AIRPORT_PIN_RADIUS,
        y: airport.unitPos.y * AIRPORT_PIN_RADIUS,
        z: airport.unitPos.z * AIRPORT_PIN_RADIUS,
      },
      camera,
      { width: 800, height: 600 },
      'orthographic',
      GLOBE_RADIUS,
    );

    const selected: Array<SelectionEntity | null> = [];
    globe.onSelect((entity) => selected.push(entity));

    dispatchPointer(canvas, 'pointerdown', {
      clientX: screen.x,
      clientY: screen.y,
      timeStamp: 100,
    });
    dispatchPointer(canvas, 'pointermove', {
      clientX: screen.x + CANVAS2D_CLICK_DRAG_THRESHOLD_PX + 2,
      clientY: screen.y,
      timeStamp: 110,
    });
    dispatchPointer(canvas, 'pointermove', {
      clientX: screen.x,
      clientY: screen.y,
      timeStamp: 120,
    });
    dispatchPointer(canvas, 'pointerup', {
      clientX: screen.x,
      clientY: screen.y,
      timeStamp: 130,
    });
    expect(selected).toHaveLength(0);

    mock2d.reset();
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100000, cancelable: true }));
    raf.flushAll(16);
    expect(mock2d.arcRadii.some((r) => Math.abs(r - 600 * 0.36 * 4.0) < 1e-6)).toBe(true);

    mock2d.reset();
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100000, cancelable: true }));
    raf.flushAll(16);
    expect(mock2d.arcRadii.some((r) => Math.abs(r - 600 * 0.36 * 0.72) < 1e-6)).toBe(true);

    globe.dispose();
  });

  it('strokes each bidirectional corridor once with volume-scaled width, bottleneck color, and airport adjacency', () => {
    const { host, canvas, mock2d } = createHost(800, 600);
    const raf = createRafController();
    const baseWorld = resolveDiskWorld(0);
    const apA = baseWorld.demandInput.airports.find((a) => a.active);
    const apB = baseWorld.demandInput.airports.find((a) => a.active && a.id !== apA?.id);
    const apC = baseWorld.demandInput.airports.find(
      (a) => a.active && a.id !== apA?.id && a.id !== apB?.id,
    );
    if (apA === undefined || apB === undefined || apC === undefined) {
      throw new Error('Expected at least three active airports.');
    }

    const makeEdge = (
      id: string,
      originAirportId: string,
      destinationAirportId: string,
      airlineId: string,
    ): FlightEdge => ({
      id,
      airlineId,
      originAirportId,
      destinationAirportId,
      frequencyPerTurn: 14,
      flightMinutes: 120,
      reliability: 0.9,
      groundQuality: 0.8,
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.7 }],
    });

    const makeCabin = (
      flightEdgeId: string,
      originAirportId: string,
      destinationAirportId: string,
      airlineId: string,
      seatsOffered: number,
      passengersBoarded: number,
      spilledDemand: number,
    ): FlightCabinSnapshot => ({
      flightEdgeId,
      airlineId,
      originAirportId,
      destinationAirportId,
      cabin: 'economy',
      seatsOffered,
      passengersBoarded,
      localPassengers: passengersBoarded,
      connectingPassengers: 0,
      roundTripPassengers: passengersBoarded,
      oneWayPassengers: 0,
      passengersBySegment: { budget: passengersBoarded, leisure: 0, business: 0, first: 0 },
      loadFactor: seatsOffered > 0 ? passengersBoarded / seatsOffered : 0,
      revenue: passengersBoarded * 100,
      spilledDemand,
    });

    const buildVm = (
      edges: readonly FlightEdge[],
      cabins: readonly FlightCabinSnapshot[],
    ): GlobeViewModel => {
      const world: ResolvedWorld = {
        ...baseWorld,
        demandInput: { ...baseWorld.demandInput, flightEdges: edges },
      };
      const snapshot: DemandSnapshot = {
        flightCabins: cabins,
        odMarkets: [],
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
      return buildGlobeViewModel(world, snapshot, 0);
    };

    const lowVm = buildVm(
      [makeEdge('e-ab', apA.id, apB.id, 'AZ')],
      [makeCabin('e-ab', apA.id, apB.id, 'AZ', 4_000, 1_600, 0)],
    );
    const biVm = buildVm(
      [makeEdge('e-ab', apA.id, apB.id, 'AZ'), makeEdge('e-ba', apB.id, apA.id, 'AZ')],
      [
        makeCabin('e-ab', apA.id, apB.id, 'AZ', 6_000, 2_400, 0),
        makeCabin('e-ba', apB.id, apA.id, 'AZ', 10_000, 9_500, 10),
      ],
    );
    expect(biVm.routes).toHaveLength(1);
    const corridor = biVm.routes[0];
    if (corridor === undefined) {
      throw new Error('Expected single bidirectional corridor.');
    }

    const globe = createCanvas2DGlobe(host, {
      canvas,
      initialCamera: { lat: (apA.lat + apB.lat) * 0.5, lon: (apA.lon + apB.lon) * 0.5, zoom: 1.5 },
      bordersData: buildSampleBorders(),
      reducedMotion: true,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });

    const renderRouteStrokes = (vm: GlobeViewModel, state: GlobeRenderState): RecordedStroke[] => {
      globe.setViewModel(vm);
      globe.setRenderState(
        createDefaultRenderState({
          ...state,
          visibility: {
            atmosphere: false,
            borders: false,
            catchments: false,
            odDemand: false,
            airports: false,
            routes: true,
          },
        }),
      );
      mock2d.reset();
      raf.flushNext(16);
      return mock2d.strokes.slice(1);
    };

    const lowStrokes = renderRouteStrokes(lowVm, createDefaultRenderState());
    expect(lowStrokes).toHaveLength(1);
    expect(lowStrokes[0]?.lineWidth).toBeCloseTo(1.2 + (4_000 / 20_000) * 1.4, 5);
    expect(lowStrokes[0]?.globalAlpha).toBeCloseTo(0.78, 5);

    const biStrokes = renderRouteStrokes(biVm, createDefaultRenderState());
    expect(biStrokes).toHaveLength(1);
    const baseBiWidth = 1.2 + (16_000 / 20_000) * 1.4;
    expect(biStrokes[0]?.lineWidth).toBeCloseTo(baseBiWidth, 5);
    expect(biStrokes[0]?.lineWidth).toBeGreaterThan(lowStrokes[0]?.lineWidth ?? 0);
    expect(biStrokes[0]?.globalAlpha).toBeCloseTo(0.92, 5);
    expect(biStrokes[0]?.strokeStyle).toBe(colorHexToCss(getRouteLoadColorHex(0.95, 10)));

    const adjSelectedMin = renderRouteStrokes(
      biVm,
      createDefaultRenderState({ selected: { type: 'airport', id: corridor.minAirportId } }),
    );
    expect(adjSelectedMin[0]?.lineWidth).toBeCloseTo(baseBiWidth + 0.5, 5);
    expect(adjSelectedMin[0]?.globalAlpha).toBeCloseTo(0.92, 5);

    const adjSelectedMax = renderRouteStrokes(
      biVm,
      createDefaultRenderState({ selected: { type: 'airport', id: corridor.maxAirportId } }),
    );
    expect(adjSelectedMax[0]?.lineWidth).toBeCloseTo(baseBiWidth + 0.5, 5);
    expect(adjSelectedMax[0]?.globalAlpha).toBeCloseTo(0.92, 5);

    const adjHovered = renderRouteStrokes(
      biVm,
      createDefaultRenderState({ hovered: { type: 'airport', id: corridor.minAirportId } }),
    );
    expect(adjHovered[0]?.lineWidth).toBeCloseTo(baseBiWidth + 0.3, 5);
    expect(adjHovered[0]?.globalAlpha).toBeCloseTo(0.88, 5);

    const dimmed = renderRouteStrokes(
      biVm,
      createDefaultRenderState({ selected: { type: 'airport', id: apC.id } }),
    );
    expect(dimmed[0]?.lineWidth).toBeCloseTo(1.2, 5);
    expect(dimmed[0]?.globalAlpha).toBeCloseTo(0.28, 5);

    const selectedRoute = renderRouteStrokes(
      biVm,
      createDefaultRenderState({ selected: { type: 'route', id: corridor.id } }),
    );
    expect(selectedRoute[0]?.lineWidth).toBeCloseTo(baseBiWidth + 1.4, 5);
    expect(selectedRoute[0]?.globalAlpha).toBeCloseTo(1, 5);

    const hoveredRoute = renderRouteStrokes(
      biVm,
      createDefaultRenderState({ hovered: { type: 'route', id: corridor.id } }),
    );
    expect(hoveredRoute[0]?.lineWidth).toBeCloseTo(baseBiWidth + 0.8, 5);
    expect(hoveredRoute[0]?.globalAlpha).toBeCloseTo(0.96, 5);

    globe.dispose();
  });

  it('uses bottleneck loadFactor color without spill, caps width at 20k seats, and highlights hovered maxAirportId', () => {
    const { host, canvas, mock2d } = createHost(800, 600);
    const raf = createRafController();
    const baseWorld = resolveDiskWorld(0);
    const apA = baseWorld.demandInput.airports.find((a) => a.active);
    const apB = baseWorld.demandInput.airports.find((a) => a.active && a.id !== apA?.id);
    if (apA === undefined || apB === undefined) {
      throw new Error('Expected at least two active airports.');
    }

    const world: ResolvedWorld = {
      ...baseWorld,
      demandInput: {
        ...baseWorld.demandInput,
        flightEdges: [
          {
            id: 'e-ab',
            airlineId: 'AZ',
            originAirportId: apA.id,
            destinationAirportId: apB.id,
            frequencyPerTurn: 14,
            flightMinutes: 120,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.7 }],
          },
          {
            id: 'e-ba',
            airlineId: 'AZ',
            originAirportId: apB.id,
            destinationAirportId: apA.id,
            frequencyPerTurn: 14,
            flightMinutes: 120,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.7 }],
          },
        ],
      },
    };
    const snapshot: DemandSnapshot = {
      flightCabins: [
        {
          flightEdgeId: 'e-ab',
          airlineId: 'AZ',
          originAirportId: apA.id,
          destinationAirportId: apB.id,
          cabin: 'economy',
          seatsOffered: 15_000,
          passengersBoarded: 6_000,
          localPassengers: 6_000,
          connectingPassengers: 0,
          roundTripPassengers: 6_000,
          oneWayPassengers: 0,
          passengersBySegment: { budget: 6_000, leisure: 0, business: 0, first: 0 },
          loadFactor: 0.4,
          revenue: 600_000,
          spilledDemand: 0,
        },
        {
          flightEdgeId: 'e-ba',
          airlineId: 'AZ',
          originAirportId: apB.id,
          destinationAirportId: apA.id,
          cabin: 'economy',
          seatsOffered: 15_000,
          passengersBoarded: 14_250,
          localPassengers: 14_250,
          connectingPassengers: 0,
          roundTripPassengers: 14_250,
          oneWayPassengers: 0,
          passengersBySegment: { budget: 14_250, leisure: 0, business: 0, first: 0 },
          loadFactor: 0.95,
          revenue: 1_425_000,
          spilledDemand: 0,
        },
      ],
      odMarkets: [],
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
    const vm = buildGlobeViewModel(world, snapshot, 0);
    const corridor = vm.routes[0];
    if (corridor === undefined) {
      throw new Error('Expected single bidirectional corridor.');
    }

    const globe = createCanvas2DGlobe(host, {
      canvas,
      initialCamera: { lat: (apA.lat + apB.lat) * 0.5, lon: (apA.lon + apB.lon) * 0.5, zoom: 1.5 },
      bordersData: buildSampleBorders(),
      reducedMotion: true,
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
      now: raf.now,
    });

    const renderRouteStrokes = (state: GlobeRenderState): RecordedStroke[] => {
      globe.setViewModel(vm);
      globe.setRenderState(
        createDefaultRenderState({
          ...state,
          visibility: {
            atmosphere: false,
            borders: false,
            catchments: false,
            odDemand: false,
            airports: false,
            routes: true,
          },
        }),
      );
      mock2d.reset();
      raf.flushNext(16);
      return mock2d.strokes.slice(1);
    };

    const baseStrokes = renderRouteStrokes(createDefaultRenderState());
    expect(baseStrokes).toHaveLength(1);
    expect(baseStrokes[0]?.lineWidth).toBeCloseTo(1.2 + 1.4, 5);
    expect(baseStrokes[0]?.globalAlpha).toBeCloseTo(0.78, 5);

    const expectedBottleneckCss = colorHexToCss(getRouteLoadColorHex(0.95, 0));
    const weightedWrongCss = colorHexToCss(getRouteLoadColorHex((6_000 + 14_250) / 30_000, 0));
    expect(expectedBottleneckCss).not.toBe(weightedWrongCss);
    expect(baseStrokes[0]?.strokeStyle).toBe(expectedBottleneckCss);

    const hoveredMax = renderRouteStrokes(
      createDefaultRenderState({ hovered: { type: 'airport', id: corridor.maxAirportId } }),
    );
    expect(hoveredMax[0]?.lineWidth).toBeCloseTo(1.2 + 1.4 + 0.3, 5);
    expect(hoveredMax[0]?.globalAlpha).toBeCloseTo(0.88, 5);

    globe.dispose();
  });
});
