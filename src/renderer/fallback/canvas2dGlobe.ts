import {
  CAMERA_MIN_VELOCITY_DEG_PER_SEC,
  clampCameraState,
  clampCameraZoom,
  computeCameraBasis,
  ORTHO_RADIUS_FACTOR,
  projectPointWithBasis,
  stepCameraDamping,
  stepCameraFlyTo,
  type CameraBasis,
  type CameraVelocity,
} from '@/renderer/math/cameraMath';
import { colorHexToCss } from '@/renderer/math/colors';
import { pickEntity } from '@/renderer/math/picking';
import {
  computeArcFrame,
  evaluateGreatCirclePoint,
  type ArcFrame,
} from '@/renderer/math/spherical';
import { getWorldBorders, type WorldBordersData } from '@/renderer/shared/worldBorders';
import {
  AIRPORT_PIN_RADIUS,
  ATMOSPHERE_RADIUS,
  BORDERS_RADIUS,
  CAMERA_PRESET_GLOBAL,
  CATCHMENT_RADIUS,
  GLOBE_RADIUS,
  OD_DEMAND_RADIUS,
  ROUTE_BASE_RADIUS,
  ROUTE_LANE_OFFSET,
  type AirportNodeVM,
  type CameraState,
  type GlobeRenderState,
  type GlobeView,
  type GlobeViewModel,
  type OdChordVM,
  type OverlayDescriptor,
  type OverlayVisibility,
  type PointerKind,
  type RouteCorridorVM,
  type SelectionEntity,
  type TerrainPreset,
  type ViewportSize,
} from '@/renderer/types';
import {
  filterVisibleRoutes,
  getSelectedAirportOdChords,
  resolveRouteSlice,
} from '@/renderer/viewModel';

export const CANVAS2D_CLICK_DRAG_THRESHOLD_PX = 6;

const MAX_FRAME_DT_SEC = 0.1;
const MAX_ANGULAR_VELOCITY_DEG_PER_SEC = 360;
const VELOCITY_STALE_MS = 120;
const WHEEL_ZOOM_SENSITIVITY = 0.0015;
const BASE_DRAG_DEG_PER_VIEWPORT_HEIGHT = 140;
const ROUTE_ARC_SEGMENTS = 24;
const OD_ARC_SEGMENTS = 24;
const CONTEXT_UNAVAILABLE_MESSAGE = '2D map rendering is unavailable in this browser.';

const BUILT_IN_OVERLAY_DESCRIPTORS: readonly OverlayDescriptor[] = [
  { id: 'terrain', label: 'Terrain', order: 0, defaultVisible: true, toggleable: false },
  { id: 'borders', label: 'Borders', order: 1, defaultVisible: true, toggleable: true },
  { id: 'catchments', label: 'Catchments', order: 2, defaultVisible: true, toggleable: true },
  { id: 'odDemand', label: 'OD Demand', order: 3, defaultVisible: false, toggleable: true },
  { id: 'routes', label: 'Routes', order: 4, defaultVisible: true, toggleable: true },
  { id: 'airports', label: 'Airports', order: 5, defaultVisible: true, toggleable: true },
  { id: 'atmosphere', label: 'Atmosphere', order: 6, defaultVisible: true, toggleable: true },
];

interface Canvas2DPalette {
  readonly background: string;
  readonly oceanDeep: string;
  readonly oceanShallow: string;
  readonly oceanEdge: string;
  readonly rim: string;
  readonly borderStroke: string;
  readonly atmosphereInner: string;
  readonly atmosphereOuter: string;
}

const PALETTES: Readonly<Record<TerrainPreset, Canvas2DPalette>> = {
  earth: {
    background: '#030914',
    oceanDeep: '#071a33',
    oceanShallow: '#123e6b',
    oceanEdge: '#030b17',
    rim: 'rgba(56, 189, 248, 0.35)',
    borderStroke: 'rgba(96, 165, 250, 0.58)',
    atmosphereInner: 'rgba(56, 189, 248, 0.24)',
    atmosphereOuter: 'rgba(56, 189, 248, 0)',
  },
  slate: {
    background: '#060b14',
    oceanDeep: '#0f172a',
    oceanShallow: '#1e293b',
    oceanEdge: '#070d18',
    rim: 'rgba(100, 116, 139, 0.32)',
    borderStroke: 'rgba(148, 163, 184, 0.64)',
    atmosphereInner: 'rgba(100, 116, 139, 0.2)',
    atmosphereOuter: 'rgba(100, 116, 139, 0)',
  },
};

const BRIDGE_COLOR_SELECTED = '#38bdf8';
const BRIDGE_COLOR_HOVERED = '#fbbf24';
const BRIDGE_COLOR_DEFAULT = '#2dd4bf';
const BRIDGE_COLOR_DIMMED = '#1e293b';

const OD_COLOR_HIGHLIGHT = '#a78bfa';
const OD_COLOR_SPILL = '#fb7185';
const OD_COLOR_DEFAULT = '#818cf8';
const OD_COLOR_DIMMED = '#334155';

const PIN_COLOR_SELECTED = '#f8fafc';
const PIN_COLOR_HOVERED = '#fde68a';
const PIN_COLOR_SIBLING = '#60a5fa';
const PIN_COLOR_SPILL = '#f43f5e';
const PIN_COLOR_PURE_HUB = '#c084fc';
const PIN_COLOR_HUB = '#38bdf8';
const PIN_COLOR_DEFAULT = '#93c5fd';

const HALO_COLOR_SELECTED = '#f8fafc';
const HALO_COLOR_HOVERED = '#fbbf24';
const HALO_COLOR_SIBLING = '#38bdf8';

export interface Canvas2DGlobeOptions {
  readonly initialCamera?: CameraState;
  readonly bordersData?: WorldBordersData;
  readonly reducedMotion?: boolean;
  readonly requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  readonly cancelAnimationFrame?: (handle: number) => void;
  readonly now?: () => number;
  readonly devicePixelRatio?: number;
  readonly canvas?: HTMLCanvasElement;
}

interface ActivePointer {
  x: number;
  y: number;
  readonly startX: number;
  readonly startY: number;
  readonly pointerType: string;
  lastTimeMs: number;
}

function createDescriptorMap(
  descriptors: readonly OverlayDescriptor[],
): ReadonlyMap<string, OverlayDescriptor> {
  const map = new Map<string, OverlayDescriptor>();
  for (const descriptor of descriptors) {
    map.set(descriptor.id, descriptor);
  }
  return map;
}

function createDefaultVisibility(descriptors: readonly OverlayDescriptor[]): OverlayVisibility {
  const visibility: Record<string, boolean> = {};
  for (const descriptor of descriptors) {
    visibility[descriptor.id] = descriptor.toggleable ? descriptor.defaultVisible : true;
  }
  return visibility;
}

function createInitialRenderState(visibility: OverlayVisibility): GlobeRenderState {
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

function getAirportId(entity: SelectionEntity | null): string | null {
  if (entity === null || entity.type !== 'airport') {
    return null;
  }
  return entity.id;
}

function getRouteId(entity: SelectionEntity | null): string | null {
  if (entity === null || entity.type !== 'route') {
    return null;
  }
  return entity.id;
}

function collectAirportRegionIds(
  vm: GlobeViewModel,
  entity: SelectionEntity | null,
): ReadonlySet<string> {
  const regionIds = new Set<string>();
  if (entity === null || entity.type !== 'airport') {
    return regionIds;
  }
  const airport = vm.airportsById[entity.id];
  if (airport === undefined) {
    return regionIds;
  }
  for (const regionId of airport.regionIds) {
    regionIds.add(regionId);
  }
  return regionIds;
}

function collectCatchmentSiblingIds(
  vm: GlobeViewModel,
  airportId: string | null,
): ReadonlySet<string> {
  const siblings = new Set<string>();
  if (airportId === null) {
    return siblings;
  }
  const airport = vm.airportsById[airportId];
  if (airport === undefined) {
    return siblings;
  }
  for (const regionId of airport.regionIds) {
    const region = vm.regionsById[regionId];
    if (region === undefined) {
      continue;
    }
    for (const candidateId of region.airportIds) {
      if (candidateId !== airportId) {
        siblings.add(candidateId);
      }
    }
  }
  return siblings;
}

function resolvePinColor(
  airport: AirportNodeVM,
  isSelected: boolean,
  isHovered: boolean,
  isSibling: boolean,
): string {
  if (isSelected) {
    return PIN_COLOR_SELECTED;
  }
  if (isHovered) {
    return PIN_COLOR_HOVERED;
  }
  if (isSibling) {
    return PIN_COLOR_SIBLING;
  }
  if (airport.spilledTotal > 0) {
    return PIN_COLOR_SPILL;
  }
  if (airport.isPureAirsideHub) {
    return PIN_COLOR_PURE_HUB;
  }
  if (airport.routeCount >= 4) {
    return PIN_COLOR_HUB;
  }
  return PIN_COLOR_DEFAULT;
}

function resolvePinRadiusPx(
  airport: AirportNodeVM,
  isSelected: boolean,
  isHovered: boolean,
  isSibling: boolean,
): number {
  if (isSelected) {
    return 5.5;
  }
  if (isHovered) {
    return 4.8;
  }
  if (isSibling) {
    return 4.2;
  }
  if (airport.isPureAirsideHub) {
    return 4.2;
  }
  if (airport.routeCount >= 6) {
    return 4.4;
  }
  if (airport.routeCount >= 3) {
    return 3.8;
  }
  return 3.2;
}

interface ViewportRect extends ViewportSize {
  readonly left: number;
  readonly top: number;
}

function measureViewportRect(
  hostElement: HTMLElement,
  canvas: HTMLCanvasElement,
  appliedDpr: number,
): ViewportRect {
  const canvasRect = canvas.getBoundingClientRect();
  if (canvasRect.width > 0 && canvasRect.height > 0) {
    return {
      left: canvasRect.left,
      top: canvasRect.top,
      width: canvasRect.width,
      height: canvasRect.height,
    };
  }
  const hostRect = hostElement.getBoundingClientRect();
  if (hostRect.width > 0 && hostRect.height > 0) {
    return {
      left: hostRect.left,
      top: hostRect.top,
      width: hostRect.width,
      height: hostRect.height,
    };
  }
  if (hostElement.clientWidth > 0 && hostElement.clientHeight > 0) {
    return {
      left: 0,
      top: 0,
      width: hostElement.clientWidth,
      height: hostElement.clientHeight,
    };
  }
  if (canvas.width > 0 && canvas.height > 0) {
    const safeDpr = appliedDpr > 0 ? appliedDpr : 1;
    return {
      left: 0,
      top: 0,
      width: canvas.width / safeDpr,
      height: canvas.height / safeDpr,
    };
  }
  return { left: 0, top: 0, width: 1, height: 1 };
}

function strokeArcPolyline(
  ctx: CanvasRenderingContext2D,
  frame: ArcFrame,
  startUnit: RouteCorridorVM['startUnit'],
  endUnit: RouteCorridorVM['endUnit'],
  segments: number,
  laneRank: number,
  baseRadius: number,
  laneOffset: number,
  basis: CameraBasis,
  viewport: ViewportSize,
): void {
  let drawing = false;
  ctx.beginPath();
  for (let i = 0; i <= segments; i += 1) {
    const pt = evaluateGreatCirclePoint(
      frame,
      startUnit,
      endUnit,
      i / segments,
      laneRank,
      GLOBE_RADIUS,
      baseRadius,
      laneOffset,
    );
    const projected = projectPointWithBasis(pt, basis, viewport, 'orthographic', GLOBE_RADIUS);
    if (!projected.visible) {
      drawing = false;
      continue;
    }
    if (!drawing) {
      ctx.moveTo(projected.x, projected.y);
      drawing = true;
    } else {
      ctx.lineTo(projected.x, projected.y);
    }
  }
  ctx.stroke();
}

function drawTerrainSphere(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  radiusPx: number,
  palette: Canvas2DPalette,
): void {
  const lightX = centerX + radiusPx * 0.28;
  const lightY = centerY - radiusPx * 0.24;
  const gradient = ctx.createRadialGradient(
    lightX,
    lightY,
    radiusPx * 0.08,
    centerX,
    centerY,
    radiusPx,
  );
  gradient.addColorStop(0, palette.oceanShallow);
  gradient.addColorStop(0.7, palette.oceanDeep);
  gradient.addColorStop(1, palette.oceanEdge);

  ctx.beginPath();
  ctx.arc(centerX, centerY, radiusPx, 0, Math.PI * 2);
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.rim;
  ctx.stroke();
}

function drawAtmosphereHalo(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  radiusPx: number,
  palette: Canvas2DPalette,
): void {
  const outerRadius = radiusPx * ATMOSPHERE_RADIUS;
  const glow = ctx.createRadialGradient(
    centerX,
    centerY,
    radiusPx * 0.96,
    centerX,
    centerY,
    outerRadius,
  );
  glow.addColorStop(0, palette.atmosphereInner);
  glow.addColorStop(1, palette.atmosphereOuter);

  ctx.beginPath();
  ctx.arc(centerX, centerY, outerRadius, 0, Math.PI * 2);
  ctx.fillStyle = glow;
  ctx.fill();
}

function drawBordersLayer(
  ctx: CanvasRenderingContext2D,
  borders: WorldBordersData,
  basis: CameraBasis,
  viewport: ViewportSize,
  palette: Canvas2DPalette,
): void {
  const positions = borders.segmentPositions;
  if (positions.length < 6) {
    return;
  }

  ctx.beginPath();
  for (let i = 0; i + 5 < positions.length; i += 6) {
    const ax = positions[i];
    const ay = positions[i + 1];
    const az = positions[i + 2];
    const bx = positions[i + 3];
    const by = positions[i + 4];
    const bz = positions[i + 5];
    if (
      ax === undefined ||
      ay === undefined ||
      az === undefined ||
      bx === undefined ||
      by === undefined ||
      bz === undefined
    ) {
      continue;
    }

    const start = projectPointWithBasis(
      { x: ax * BORDERS_RADIUS, y: ay * BORDERS_RADIUS, z: az * BORDERS_RADIUS },
      basis,
      viewport,
      'orthographic',
      GLOBE_RADIUS,
    );
    if (!start.visible) {
      continue;
    }
    const end = projectPointWithBasis(
      { x: bx * BORDERS_RADIUS, y: by * BORDERS_RADIUS, z: bz * BORDERS_RADIUS },
      basis,
      viewport,
      'orthographic',
      GLOBE_RADIUS,
    );
    if (!end.visible) {
      continue;
    }
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
  }

  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.borderStroke;
  ctx.stroke();
}

function drawCatchmentsLayer(
  ctx: CanvasRenderingContext2D,
  vm: GlobeViewModel,
  state: GlobeRenderState,
  basis: CameraBasis,
  viewport: ViewportSize,
): void {
  if (vm.bridges.length === 0) {
    return;
  }

  const selectedRegions = collectAirportRegionIds(vm, state.selected);
  const hoveredRegions = collectAirportRegionIds(vm, state.hovered);
  const hasHighlight = selectedRegions.size > 0 || hoveredRegions.size > 0;

  ctx.save();
  ctx.globalAlpha = 0.65;
  ctx.lineWidth = 1.2;

  for (const bridge of vm.bridges) {
    const start = projectPointWithBasis(
      {
        x: bridge.regionUnit.x * CATCHMENT_RADIUS,
        y: bridge.regionUnit.y * CATCHMENT_RADIUS,
        z: bridge.regionUnit.z * CATCHMENT_RADIUS,
      },
      basis,
      viewport,
      'orthographic',
      GLOBE_RADIUS,
    );
    if (!start.visible) {
      continue;
    }
    const end = projectPointWithBasis(
      {
        x: bridge.airportUnit.x * CATCHMENT_RADIUS,
        y: bridge.airportUnit.y * CATCHMENT_RADIUS,
        z: bridge.airportUnit.z * CATCHMENT_RADIUS,
      },
      basis,
      viewport,
      'orthographic',
      GLOBE_RADIUS,
    );
    if (!end.visible) {
      continue;
    }

    const isSelected = selectedRegions.has(bridge.regionId);
    const isHovered = hoveredRegions.has(bridge.regionId);
    if (isSelected) {
      ctx.strokeStyle = BRIDGE_COLOR_SELECTED;
    } else if (isHovered) {
      ctx.strokeStyle = BRIDGE_COLOR_HOVERED;
    } else if (hasHighlight) {
      ctx.strokeStyle = BRIDGE_COLOR_DIMMED;
    } else {
      ctx.strokeStyle = BRIDGE_COLOR_DEFAULT;
    }

    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
  }

  ctx.restore();
}

function drawOdDemandLayer(
  ctx: CanvasRenderingContext2D,
  vm: GlobeViewModel,
  state: GlobeRenderState,
  basis: CameraBasis,
  viewport: ViewportSize,
): void {
  const selectedAirportId = getAirportId(state.selected);
  const highlightedIds = new Set<string>();
  const chordsToDraw: OdChordVM[] = [];
  const seenIds = new Set<string>();

  if (selectedAirportId !== null) {
    const selectedChords = getSelectedAirportOdChords(vm, selectedAirportId);
    for (const chord of selectedChords) {
      highlightedIds.add(chord.id);
      if (!seenIds.has(chord.id)) {
        seenIds.add(chord.id);
        chordsToDraw.push(chord);
      }
    }
  }

  for (const chord of vm.odChords) {
    if (!seenIds.has(chord.id)) {
      seenIds.add(chord.id);
      chordsToDraw.push(chord);
    }
  }

  if (chordsToDraw.length === 0) {
    return;
  }

  const hasAirportSelection = selectedAirportId !== null;
  const normalChords: OdChordVM[] = [];
  const highlightedChords: OdChordVM[] = [];
  for (const chord of chordsToDraw) {
    if (highlightedIds.has(chord.id)) {
      highlightedChords.push(chord);
    } else {
      normalChords.push(chord);
    }
  }

  ctx.save();
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = 1.25;

  const drawChord = (chord: OdChordVM, isHighlighted: boolean): void => {
    const rawFrame = computeArcFrame(chord.startUnit, chord.endUnit);
    if (rawFrame === null) {
      return;
    }
    const flatFrame: ArcFrame = { ...rawFrame, archHeight: 0 };

    if (isHighlighted) {
      ctx.strokeStyle = OD_COLOR_HIGHLIGHT;
    } else if (hasAirportSelection) {
      ctx.strokeStyle = OD_COLOR_DIMMED;
    } else if (chord.spilledDemand > 0) {
      ctx.strokeStyle = OD_COLOR_SPILL;
    } else {
      ctx.strokeStyle = OD_COLOR_DEFAULT;
    }

    strokeArcPolyline(
      ctx,
      flatFrame,
      chord.startUnit,
      chord.endUnit,
      OD_ARC_SEGMENTS,
      0,
      OD_DEMAND_RADIUS,
      0,
      basis,
      viewport,
    );
  };

  for (const chord of normalChords) {
    drawChord(chord, false);
  }
  for (const chord of highlightedChords) {
    drawChord(chord, true);
  }

  ctx.restore();
}

function drawRouteArc(
  ctx: CanvasRenderingContext2D,
  route: RouteCorridorVM,
  state: GlobeRenderState,
  hasSelection: boolean,
  selectedRouteId: string | null,
  hoveredRouteId: string | null,
  selectedAirportId: string | null,
  hoveredAirportId: string | null,
  basis: CameraBasis,
  viewport: ViewportSize,
): void {
  const slice = resolveRouteSlice(route, state.filters.cabinClass);
  if (slice === null) {
    return;
  }
  const frame = computeArcFrame(route.startUnit, route.endUnit);
  if (frame === null) {
    return;
  }

  const isSelected = route.id === selectedRouteId;
  const isHovered = route.id === hoveredRouteId;
  const touchesSelectedAirport =
    selectedAirportId !== null &&
    (route.minAirportId === selectedAirportId || route.maxAirportId === selectedAirportId);
  const touchesHoveredAirport =
    hoveredAirportId !== null &&
    (route.minAirportId === hoveredAirportId || route.maxAirportId === hoveredAirportId);

  const volumeFactor = Math.min(1, slice.seatsOffered / 20_000);
  let lineWidth = 1.2 + volumeFactor * 1.4;
  let alpha = slice.spilledDemand > 0 ? 0.92 : 0.78;

  if (isSelected) {
    lineWidth += 1.4;
    alpha = 1;
  } else if (isHovered) {
    lineWidth += 0.8;
    alpha = 0.96;
  } else if (touchesSelectedAirport) {
    lineWidth += 0.5;
    alpha = 0.92;
  } else if (touchesHoveredAirport) {
    lineWidth += 0.3;
    alpha = 0.88;
  } else if (hasSelection) {
    lineWidth = 1.2;
    alpha = 0.28;
  }

  ctx.globalAlpha = alpha;
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = colorHexToCss(slice.colorHex);
  strokeArcPolyline(
    ctx,
    frame,
    route.startUnit,
    route.endUnit,
    ROUTE_ARC_SEGMENTS,
    route.laneRank,
    ROUTE_BASE_RADIUS,
    ROUTE_LANE_OFFSET,
    basis,
    viewport,
  );
}

function drawRoutesLayer(
  ctx: CanvasRenderingContext2D,
  vm: GlobeViewModel,
  state: GlobeRenderState,
  basis: CameraBasis,
  viewport: ViewportSize,
): void {
  const visibleRoutes = filterVisibleRoutes(vm.routes, state.filters);
  if (visibleRoutes.length === 0) {
    return;
  }

  const selectedRouteId = getRouteId(state.selected);
  const hoveredRouteId = getRouteId(state.hovered);
  const selectedAirportId = getAirportId(state.selected);
  const hoveredAirportId = getAirportId(state.hovered);
  const hasSelection = state.selected !== null;
  let hoveredRoute: RouteCorridorVM | null = null;
  let selectedRoute: RouteCorridorVM | null = null;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const route of visibleRoutes) {
    if (route.id === selectedRouteId) {
      selectedRoute = route;
      continue;
    }
    if (route.id === hoveredRouteId) {
      hoveredRoute = route;
      continue;
    }
    drawRouteArc(
      ctx,
      route,
      state,
      hasSelection,
      selectedRouteId,
      hoveredRouteId,
      selectedAirportId,
      hoveredAirportId,
      basis,
      viewport,
    );
  }

  if (hoveredRoute !== null) {
    drawRouteArc(
      ctx,
      hoveredRoute,
      state,
      hasSelection,
      selectedRouteId,
      hoveredRouteId,
      selectedAirportId,
      hoveredAirportId,
      basis,
      viewport,
    );
  }
  if (selectedRoute !== null) {
    drawRouteArc(
      ctx,
      selectedRoute,
      state,
      hasSelection,
      selectedRouteId,
      hoveredRouteId,
      selectedAirportId,
      hoveredAirportId,
      basis,
      viewport,
    );
  }

  ctx.restore();
}

function drawAirportsLayer(
  ctx: CanvasRenderingContext2D,
  vm: GlobeViewModel,
  state: GlobeRenderState,
  basis: CameraBasis,
  viewport: ViewportSize,
): void {
  if (vm.airports.length === 0) {
    return;
  }

  const selectedId = getAirportId(state.selected);
  const hoveredId = getAirportId(state.hovered);
  const selectedSiblings = collectCatchmentSiblingIds(vm, selectedId);

  const drawAirport = (
    airport: AirportNodeVM,
    isSelected: boolean,
    isHovered: boolean,
    isSibling: boolean,
  ): void => {
    const projected = projectPointWithBasis(
      {
        x: airport.unitPos.x * AIRPORT_PIN_RADIUS,
        y: airport.unitPos.y * AIRPORT_PIN_RADIUS,
        z: airport.unitPos.z * AIRPORT_PIN_RADIUS,
      },
      basis,
      viewport,
      'orthographic',
      GLOBE_RADIUS,
    );
    if (!projected.visible) {
      return;
    }

    const radiusPx = resolvePinRadiusPx(airport, isSelected, isHovered, isSibling);

    if (isSelected || isHovered || isSibling) {
      ctx.beginPath();
      ctx.arc(projected.x, projected.y, radiusPx + 4, 0, Math.PI * 2);
      ctx.lineWidth = isSelected ? 2 : 1.5;
      ctx.strokeStyle = isSelected
        ? HALO_COLOR_SELECTED
        : isHovered
          ? HALO_COLOR_HOVERED
          : HALO_COLOR_SIBLING;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(projected.x, projected.y, radiusPx, 0, Math.PI * 2);
    ctx.fillStyle = resolvePinColor(airport, isSelected, isHovered, isSibling);
    ctx.fill();
  };

  const siblingAirports: AirportNodeVM[] = [];
  let hoveredAirport: AirportNodeVM | null = null;
  let selectedAirport: AirportNodeVM | null = null;

  ctx.save();
  for (const airport of vm.airports) {
    if (airport.id === selectedId) {
      selectedAirport = airport;
      continue;
    }
    if (airport.id === hoveredId) {
      hoveredAirport = airport;
      continue;
    }
    if (selectedSiblings.has(airport.id)) {
      siblingAirports.push(airport);
      continue;
    }
    drawAirport(airport, false, false, false);
  }
  for (const airport of siblingAirports) {
    drawAirport(airport, false, false, true);
  }
  if (hoveredAirport !== null) {
    drawAirport(hoveredAirport, false, true, selectedSiblings.has(hoveredAirport.id));
  }
  if (selectedAirport !== null) {
    drawAirport(selectedAirport, true, false, false);
  }
  ctx.restore();
}

export function createCanvas2DGlobe(
  hostElement: HTMLElement,
  options: Canvas2DGlobeOptions = {},
): GlobeView {
  const descriptors = BUILT_IN_OVERLAY_DESCRIPTORS;
  const descriptorById = createDescriptorMap(descriptors);

  const ownsCanvas = options.canvas === undefined;
  const canvas = options.canvas ?? document.createElement('canvas');
  if (ownsCanvas) {
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    hostElement.appendChild(canvas);
  }

  const ctx = canvas.getContext('2d');
  const raf = options.requestAnimationFrame ?? ((cb) => window.requestAnimationFrame(cb));
  const caf =
    options.cancelAnimationFrame ??
    ((id) => {
      window.cancelAnimationFrame(id);
    });
  const now = options.now ?? (() => performance.now());

  let cameraState: CameraState = clampCameraState(options.initialCamera ?? CAMERA_PRESET_GLOBAL);
  let velocity: CameraVelocity = { latPerSec: 0, lonPerSec: 0 };
  let flyToTarget: CameraState | null = null;
  let lastFrameMs: number | null = null;
  let rafId: number | null = null;
  let dirty = false;
  let renderActive = false;
  let disposed = false;
  let appliedDpr = 1;

  let currentVm: GlobeViewModel | null = null;
  let currentState: GlobeRenderState = createInitialRenderState(
    createDefaultVisibility(descriptors),
  );
  let lastHovered: SelectionEntity | null = null;
  let movedBeyondThreshold = false;
  let lastPinchDistance: number | null = null;
  let lastMoveTimeMs = 0;
  let resolvedBorders: WorldBordersData | null = options.bordersData ?? null;
  let lastStatusMessage: string | null = ctx === null ? CONTEXT_UNAVAILABLE_MESSAGE : null;

  const activePointers = new Map<number, ActivePointer>();
  const selectListeners = new Set<(entity: SelectionEntity | null) => void>();
  const hoverListeners = new Set<(entity: SelectionEntity | null) => void>();
  const renderActivityListeners = new Set<(active: boolean) => void>();
  const statusListeners = new Set<(message: string | null) => void>();

  const isReducedMotion = (): boolean => {
    if (options.reducedMotion !== undefined) {
      return options.reducedMotion;
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  };

  const resolveDpr = (): number => {
    const rawDpr =
      options.devicePixelRatio ??
      (typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1);
    return Math.max(1, Math.min(2, rawDpr));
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
    if (renderActive === active) {
      return;
    }
    renderActive = active;
    for (const listener of renderActivityListeners) {
      listener(active);
    }
  };

  const emitStatus = (message: string | null): void => {
    lastStatusMessage = message;
    for (const listener of statusListeners) {
      listener(message);
    }
  };

  const cancelScheduledFrame = (): void => {
    if (rafId !== null) {
      caf(rafId);
      rafId = null;
    }
  };

  const cancelInteraction = (): void => {
    activePointers.clear();
    movedBeyondThreshold = false;
    lastPinchDistance = null;
    velocity = { latPerSec: 0, lonPerSec: 0 };
    lastFrameMs = null;
    emitHover(null);
  };

  const hasPendingAnimation = (): boolean => {
    if (flyToTarget !== null) {
      return true;
    }
    return (
      activePointers.size === 0 &&
      (Math.abs(velocity.latPerSec) >= CAMERA_MIN_VELOCITY_DEG_PER_SEC ||
        Math.abs(velocity.lonPerSec) >= CAMERA_MIN_VELOCITY_DEG_PER_SEC)
    );
  };

  const getBordersData = (): WorldBordersData => {
    if (resolvedBorders === null) {
      resolvedBorders = getWorldBorders();
    }
    return resolvedBorders;
  };

  const renderScene = (): void => {
    if (ctx === null) {
      return;
    }
    const viewportRect = measureViewportRect(hostElement, canvas, appliedDpr);
    const viewport: ViewportSize = { width: viewportRect.width, height: viewportRect.height };
    const dpr = resolveDpr();
    const targetWidth = Math.max(1, Math.round(viewport.width * dpr));
    const targetHeight = Math.max(1, Math.round(viewport.height * dpr));
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    appliedDpr = dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const palette = PALETTES[currentState.filters.terrainPreset];
    const basis = computeCameraBasis(cameraState);
    const centerX = viewport.width / 2;
    const centerY = viewport.height / 2;
    const globeRadiusPx =
      Math.min(viewport.width, viewport.height) * ORTHO_RADIUS_FACTOR * basis.zoom;

    ctx.fillStyle = palette.background;
    ctx.fillRect(0, 0, viewport.width, viewport.height);

    if (currentState.visibility.atmosphere !== false) {
      drawAtmosphereHalo(ctx, centerX, centerY, globeRadiusPx, palette);
    }

    drawTerrainSphere(ctx, centerX, centerY, globeRadiusPx, palette);

    if (currentState.visibility.borders !== false) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(centerX, centerY, globeRadiusPx * BORDERS_RADIUS, 0, Math.PI * 2);
      ctx.clip();
      drawBordersLayer(ctx, getBordersData(), basis, viewport, palette);
      ctx.restore();
    }

    if (currentVm !== null) {
      if (currentState.visibility.catchments !== false) {
        drawCatchmentsLayer(ctx, currentVm, currentState, basis, viewport);
      }
      if (currentState.visibility.odDemand === true) {
        drawOdDemandLayer(ctx, currentVm, currentState, basis, viewport);
      }
      if (currentState.visibility.routes !== false) {
        drawRoutesLayer(ctx, currentVm, currentState, basis, viewport);
      }
      if (currentState.visibility.airports !== false) {
        drawAirportsLayer(ctx, currentVm, currentState, basis, viewport);
      }
    }
  };

  const runFrame = (frameTimeMs: number): void => {
    rafId = null;
    if (disposed || document.hidden || ctx === null) {
      lastFrameMs = null;
      emitRenderActivity(false);
      return;
    }

    const currentTimeMs = Number.isFinite(frameTimeMs) ? frameTimeMs : now();
    const dtSec =
      lastFrameMs === null
        ? 0
        : Math.min(MAX_FRAME_DT_SEC, Math.max(0, (currentTimeMs - lastFrameMs) / 1000));
    lastFrameMs = currentTimeMs;

    let keepAnimating = false;
    if (flyToTarget !== null) {
      const step = stepCameraFlyTo(cameraState, flyToTarget, dtSec, isReducedMotion());
      cameraState = step.camera;
      if (!step.active) {
        flyToTarget = null;
      }
      keepAnimating = step.active;
      dirty = true;
    } else if (
      activePointers.size === 0 &&
      (Math.abs(velocity.latPerSec) >= CAMERA_MIN_VELOCITY_DEG_PER_SEC ||
        Math.abs(velocity.lonPerSec) >= CAMERA_MIN_VELOCITY_DEG_PER_SEC)
    ) {
      const step = stepCameraDamping(cameraState, velocity, dtSec);
      cameraState = step.camera;
      velocity = step.velocity;
      keepAnimating = step.active;
      dirty = true;
    }

    if (dirty) {
      dirty = false;
      renderScene();
    }

    if (keepAnimating) {
      rafId = raf(runFrame);
      emitRenderActivity(true);
    } else {
      lastFrameMs = null;
      emitRenderActivity(false);
    }
  };

  const invalidate = (): void => {
    if (disposed || ctx === null) {
      return;
    }
    dirty = true;
    if (document.hidden) {
      cancelScheduledFrame();
      lastFrameMs = null;
      emitRenderActivity(false);
      return;
    }
    if (rafId === null) {
      emitRenderActivity(true);
      rafId = raf(runFrame);
    }
  };

  const pickAtClientPoint = (
    clientX: number,
    clientY: number,
    pointerKind: PointerKind,
  ): SelectionEntity | null => {
    if (currentVm === null) {
      return null;
    }
    const viewportRect = measureViewportRect(hostElement, canvas, appliedDpr);
    const width = viewportRect.width;
    const height = viewportRect.height;
    const pointerX = clientX - viewportRect.left;
    const pointerY = clientY - viewportRect.top;
    const airports = currentState.visibility.airports !== false ? currentVm.airports : [];
    const routes =
      currentState.visibility.routes !== false
        ? filterVisibleRoutes(currentVm.routes, currentState.filters)
        : [];

    const hit = pickEntity({
      projectionMode: 'orthographic',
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

  const handlePointerDown = (event: PointerEvent): void => {
    if (disposed) {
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
    if (disposed) {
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
        invalidate();
      }
      lastPinchDistance = nextPinch;
      emitHover(null);
      return;
    }

    const totalTravel = Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY);
    if (!movedBeyondThreshold && totalTravel < CANVAS2D_CLICK_DRAG_THRESHOLD_PX) {
      return;
    }

    movedBeyondThreshold = true;
    emitHover(null);

    const dx = event.clientX - prevX;
    const dy = event.clientY - prevY;
    const viewport = measureViewportRect(hostElement, canvas, appliedDpr);
    const degPerPx =
      BASE_DRAG_DEG_PER_VIEWPORT_HEIGHT / Math.max(200, viewport.height) / cameraState.zoom;
    const deltaLon = -dx * degPerPx;
    const deltaLat = dy * degPerPx;

    cameraState = clampCameraState({
      lat: cameraState.lat + deltaLat,
      lon: cameraState.lon + deltaLon,
      zoom: cameraState.zoom,
    });

    const dtSec = (event.timeStamp - prevTimeMs) / 1000;
    if (dtSec > 0 && dtSec <= MAX_FRAME_DT_SEC) {
      velocity = {
        latPerSec: clampVelocity(deltaLat / dtSec),
        lonPerSec: clampVelocity(deltaLon / dtSec),
      };
      lastMoveTimeMs = event.timeStamp;
    }
    invalidate();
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
    const totalTravel = Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY);
    const isTouch = pointer.pointerType === 'touch';
    activePointers.delete(event.pointerId);
    if (activePointers.size < 2) {
      lastPinchDistance = null;
    }

    if (wasSinglePointer) {
      const isClick = !movedBeyondThreshold && totalTravel < CANVAS2D_CLICK_DRAG_THRESHOLD_PX;
      movedBeyondThreshold = false;
      if (isClick) {
        velocity = { latPerSec: 0, lonPerSec: 0 };
        if (isTouch) {
          emitHover(null);
        }
        emitSelect(
          pickAtClientPoint(event.clientX, event.clientY, resolvePointerKind(pointer.pointerType)),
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
          invalidate();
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
    if (disposed) {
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
    invalidate();
  };

  const handleBlur = (): void => {
    cancelInteraction();
  };

  const handleVisibilityChange = (): void => {
    if (document.hidden) {
      cancelInteraction();
      cancelScheduledFrame();
      emitRenderActivity(false);
    } else if (!disposed && (dirty || hasPendingAnimation())) {
      invalidate();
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

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      invalidate();
    });
    resizeObserver.observe(hostElement);
  }

  if (ctx === null) {
    emitStatus(CONTEXT_UNAVAILABLE_MESSAGE);
  } else {
    invalidate();
  }

  return {
    engineKind: 'canvas2d',

    getOverlays(): readonly OverlayDescriptor[] {
      return descriptors;
    },

    setViewModel(vm: GlobeViewModel): void {
      if (disposed) {
        return;
      }
      currentVm = vm;
      invalidate();
    },

    setRenderState(state: GlobeRenderState): void {
      if (disposed) {
        return;
      }
      const nextVisibility: Record<string, boolean> = { ...currentState.visibility };
      for (const [id, visible] of Object.entries(state.visibility)) {
        const descriptor = descriptorById.get(id);
        if (descriptor === undefined) {
          continue;
        }
        nextVisibility[id] = descriptor.toggleable ? visible : true;
      }
      currentState = {
        filters: state.filters,
        selected: state.selected,
        hovered: state.hovered,
        visibility: nextVisibility,
      };
      invalidate();
    },

    focusView(target: CameraState, instant = false): void {
      if (disposed) {
        return;
      }
      const clamped = clampCameraState(target);
      velocity = { latPerSec: 0, lonPerSec: 0 };
      lastFrameMs = null;
      if (instant || isReducedMotion()) {
        cameraState = clamped;
        flyToTarget = null;
      } else {
        flyToTarget = clamped;
      }
      invalidate();
    },

    setOverlayVisible(overlayId: string, visible: boolean): void {
      if (disposed) {
        return;
      }
      const descriptor = descriptorById.get(overlayId);
      if (descriptor === undefined || !descriptor.toggleable) {
        return;
      }
      currentState = {
        ...currentState,
        visibility: {
          ...currentState.visibility,
          [overlayId]: visible,
        },
      };
      invalidate();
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
      if (disposed) {
        return (): void => undefined;
      }
      statusListeners.add(cb);
      if (lastStatusMessage !== null) {
        cb(lastStatusMessage);
      }
      return (): void => {
        statusListeners.delete(cb);
      };
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      flyToTarget = null;
      const cleanupErrors: unknown[] = [];
      const runCleanup = (step: () => void): void => {
        try {
          step();
        } catch (err) {
          cleanupErrors.push(err);
        }
      };

      runCleanup(() => {
        cancelInteraction();
      });
      runCleanup(() => {
        cancelScheduledFrame();
      });
      runCleanup(() => {
        emitRenderActivity(false);
      });
      runCleanup(() => {
        if (resizeObserver !== null) {
          resizeObserver.disconnect();
          resizeObserver = null;
        }
      });
      runCleanup(() => {
        canvas.removeEventListener('pointerdown', handlePointerDown);
        canvas.removeEventListener('pointermove', handlePointerMove);
        canvas.removeEventListener('pointerup', handlePointerUp);
        canvas.removeEventListener('pointercancel', handlePointerCancel);
        canvas.removeEventListener('pointerleave', handlePointerLeave);
        canvas.removeEventListener('wheel', handleWheel);
        window.removeEventListener('blur', handleBlur);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      });
      runCleanup(() => {
        if (ownsCanvas && canvas.parentNode !== null) {
          canvas.parentNode.removeChild(canvas);
        }
      });
      selectListeners.clear();
      hoverListeners.clear();
      renderActivityListeners.clear();
      statusListeners.clear();

      if (cleanupErrors.length > 0) {
        throw cleanupErrors[0];
      }
    },
  };
}
