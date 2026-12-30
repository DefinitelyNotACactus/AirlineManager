import {
  BufferAttribute,
  Color,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Vector2,
} from 'three';
import { OVERLAY_RENDER_CONFIG, ROUTES_OVERLAY_DESCRIPTOR } from '@/renderer/globe/layersConfig';
import type { GlobeOverlay, GlobeOverlayContext } from '@/renderer/globe/types';
import {
  ROUTE_BASE_RADIUS,
  ROUTE_LANE_OFFSET,
  ROUTE_MAX_ARCH_HEIGHT,
  type GlobeRenderState,
  type GlobeViewModel,
  type RouteArcVM,
} from '@/renderer/types';
import { isRouteVisible, resolveRouteSlice } from '@/renderer/viewModel';

export const ROUTE_RIBBON_SEGMENTS = 48;
const INITIAL_ROUTE_CAPACITY = 128;

const ROUTES_VERTEX_SHADER = `
const float PI = 3.14159265358979323846;
const float BASE_RADIUS = ${ROUTE_BASE_RADIUS.toFixed(4)};
const float MAX_ARCH_HEIGHT = ${ROUTE_MAX_ARCH_HEIGHT.toFixed(4)};
const float LANE_OFFSET = ${ROUTE_LANE_OFFSET.toFixed(4)};
const float COINCIDENT_SIN_EPS = 1e-5;
const float DT = ${(1 / ROUTE_RIBBON_SEGMENTS).toFixed(8)};

uniform vec2 uViewport;

attribute float aT;
attribute float aSide;
attribute vec3 aStart;
attribute vec3 aEnd;
attribute vec4 aParams;
attribute vec3 aColor;

varying vec3 vColor;
varying float vAlpha;
varying float vEdge;

vec3 evalRoutePosition(vec3 a, vec3 b, float t, float archHeight, float laneRank) {
  float dotAB = clamp(dot(a, b), -1.0, 1.0);
  float omega = acos(dotAB);
  float sinOmega = sin(omega);

  vec3 n;
  vec3 pBase;
  if (sinOmega < COINCIDENT_SIN_EPS && dotAB < 0.0) {
    vec3 rRef = abs(a.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    n = normalize(cross(a, rRef));
    vec3 u = normalize(cross(n, a));
    pBase = cos(PI * t) * a + sin(PI * t) * u;
  } else if (sinOmega < COINCIDENT_SIN_EPS) {
    n = vec3(0.0, 1.0, 0.0);
    pBase = a;
  } else {
    float safeSin = max(sinOmega, COINCIDENT_SIN_EPS);
    vec3 rawCross = cross(a, b);
    float crossLen = length(rawCross);
    n = crossLen > 1e-6 ? rawCross / crossLen : vec3(0.0, 1.0, 0.0);
    pBase = (sin((1.0 - t) * omega) / safeSin) * a + (sin(t * omega) / safeSin) * b;
  }

  float sinPiT = sin(PI * t);
  vec3 pDir = normalize(pBase + laneRank * LANE_OFFSET * sinPiT * n);
  float clampedArch = min(archHeight, MAX_ARCH_HEIGHT);
  float r = BASE_RADIUS + clampedArch * sinPiT;
  return r * pDir;
}

void main() {
  float archHeight = aParams.x;
  float laneRank = aParams.y;
  float halfWidthPx = aParams.z;
  float alpha = aParams.w;

  vec3 worldPos = evalRoutePosition(aStart, aEnd, aT, archHeight, laneRank);
  vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);

  float tPrev = max(0.0, aT - DT);
  float tNext = min(1.0, aT + DT);
  vec3 posPrev = evalRoutePosition(aStart, aEnd, tPrev, archHeight, laneRank);
  vec3 posNext = evalRoutePosition(aStart, aEnd, tNext, archHeight, laneRank);
  vec4 clipPrev = projectionMatrix * modelViewMatrix * vec4(posPrev, 1.0);
  vec4 clipNext = projectionMatrix * modelViewMatrix * vec4(posNext, 1.0);

  vec2 ndcPrev = clipPrev.xy / max(abs(clipPrev.w), 1e-5);
  vec2 ndcNext = clipNext.xy / max(abs(clipNext.w), 1e-5);
  vec2 safeViewport = max(uViewport, vec2(1.0, 1.0));
  vec2 delta = (ndcNext - ndcPrev) * safeViewport;
  float deltaLen = length(delta);
  vec2 dir = deltaLen < 1e-6 ? vec2(1.0, 0.0) : delta / deltaLen;
  vec2 perp = vec2(-dir.y, dir.x);

  vec2 offsetNdc = perp * (halfWidthPx * 2.0 / safeViewport) * aSide * clipPos.w;
  gl_Position = vec4(clipPos.xy + offsetNdc, clipPos.z, clipPos.w);

  vColor = aColor;
  vAlpha = alpha;
  vEdge = aSide;
}
`;

const ROUTES_FRAGMENT_SHADER = `
varying vec3 vColor;
varying float vAlpha;
varying float vEdge;

void main() {
  float edgeFade = 1.0 - smoothstep(0.65, 1.0, abs(vEdge));
  gl_FragColor = vec4(vColor, vAlpha * edgeFade);
  #include <colorspace_fragment>
}
`;

function createRibbonBaseGeometry(): InstancedBufferGeometry {
  const stations = ROUTE_RIBBON_SEGMENTS + 1;
  const vertexCount = stations * 2;
  const positions = new Float32Array(vertexCount * 3);
  const tValues = new Float32Array(vertexCount);
  const sides = new Float32Array(vertexCount);
  const indices = new Uint16Array(ROUTE_RIBBON_SEGMENTS * 6);

  for (let i = 0; i < stations; i += 1) {
    const t = i / ROUTE_RIBBON_SEGMENTS;
    const leftIdx = i * 2;
    const rightIdx = leftIdx + 1;
    tValues[leftIdx] = t;
    tValues[rightIdx] = t;
    sides[leftIdx] = -1;
    sides[rightIdx] = 1;
    positions[leftIdx * 3] = t;
    positions[leftIdx * 3 + 1] = -1;
    positions[rightIdx * 3] = t;
    positions[rightIdx * 3 + 1] = 1;
  }

  let cursor = 0;
  for (let i = 0; i < ROUTE_RIBBON_SEGMENTS; i += 1) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices[cursor] = a;
    indices[cursor + 1] = b;
    indices[cursor + 2] = c;
    indices[cursor + 3] = b;
    indices[cursor + 4] = d;
    indices[cursor + 5] = c;
    cursor += 6;
  }

  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('aT', new BufferAttribute(tValues, 1));
  geometry.setAttribute('aSide', new BufferAttribute(sides, 1));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.instanceCount = 0;
  return geometry;
}

function resolveRouteStyle(
  route: RouteArcVM,
  spilledDemand: number,
  seatsOffered: number,
  state: GlobeRenderState,
): { readonly halfWidthPx: number; readonly alpha: number } {
  const hasSelection = state.selected !== null;
  const isSelectedRoute = state.selected?.type === 'route' && state.selected.id === route.id;
  const isHoveredRoute = state.hovered?.type === 'route' && state.hovered.id === route.id;
  const touchesSelectedAirport =
    state.selected?.type === 'airport' &&
    (route.originAirportId === state.selected.id ||
      route.destinationAirportId === state.selected.id);
  const touchesHoveredAirport =
    state.hovered?.type === 'airport' &&
    (route.originAirportId === state.hovered.id || route.destinationAirportId === state.hovered.id);

  const volumeBoost = Math.min(1, seatsOffered / 20_000) * 0.9;
  let halfWidthPx = 1.15 + volumeBoost;
  let alpha = spilledDemand > 0 ? 0.88 : 0.68;

  if (isSelectedRoute) {
    halfWidthPx += 1.6;
    alpha = 1;
  } else if (isHoveredRoute) {
    halfWidthPx += 1.15;
    alpha = 0.95;
  } else if (touchesSelectedAirport) {
    halfWidthPx += 0.7;
    alpha = 0.92;
  } else if (touchesHoveredAirport) {
    halfWidthPx += 0.5;
    alpha = 0.88;
  } else if (hasSelection) {
    alpha = 0.22;
  }

  return { halfWidthPx, alpha };
}

export function createRoutesOverlay(): GlobeOverlay {
  let geometry: InstancedBufferGeometry | null = null;
  let material: ShaderMaterial | null = null;
  let mesh: Mesh | null = null;

  let startAttr: InstancedBufferAttribute | null = null;
  let endAttr: InstancedBufferAttribute | null = null;
  let paramsAttr: InstancedBufferAttribute | null = null;
  let colorAttr: InstancedBufferAttribute | null = null;
  let startArray = new Float32Array(0);
  let endArray = new Float32Array(0);
  let paramsArray = new Float32Array(0);
  let colorArray = new Float32Array(0);
  let capacity = 0;

  let overlayVisible = ROUTES_OVERLAY_DESCRIPTOR.defaultVisible;
  let visibleCount = 0;
  const viewportUniform = new Vector2(800, 600);
  const scratchColor = new Color();

  const syncVisibility = (): void => {
    if (mesh !== null) {
      mesh.visible = overlayVisible && visibleCount > 0;
    }
  };

  const syncViewport = (ctx: GlobeOverlayContext): void => {
    const size = ctx.getViewportSize();
    viewportUniform.set(Math.max(1, size.width), Math.max(1, size.height));
  };

  const allocateInstanceBuffers = (nextCapacity: number): void => {
    const oldGeometry = geometry;
    const nextGeometry = createRibbonBaseGeometry();

    capacity = nextCapacity;
    startArray = new Float32Array(nextCapacity * 3);
    endArray = new Float32Array(nextCapacity * 3);
    paramsArray = new Float32Array(nextCapacity * 4);
    colorArray = new Float32Array(nextCapacity * 3);

    startAttr = new InstancedBufferAttribute(startArray, 3);
    endAttr = new InstancedBufferAttribute(endArray, 3);
    paramsAttr = new InstancedBufferAttribute(paramsArray, 4);
    colorAttr = new InstancedBufferAttribute(colorArray, 3);

    nextGeometry.setAttribute('aStart', startAttr);
    nextGeometry.setAttribute('aEnd', endAttr);
    nextGeometry.setAttribute('aParams', paramsAttr);
    nextGeometry.setAttribute('aColor', colorAttr);

    geometry = nextGeometry;
    if (mesh !== null) {
      mesh.geometry = nextGeometry;
    }
    if (oldGeometry !== null) {
      oldGeometry.dispose();
    }
  };

  return {
    descriptor: ROUTES_OVERLAY_DESCRIPTOR,

    mount(ctx: GlobeOverlayContext): void {
      if (mesh !== null) {
        return;
      }
      syncViewport(ctx);
      allocateInstanceBuffers(INITIAL_ROUTE_CAPACITY);
      if (geometry === null) {
        return;
      }

      material = new ShaderMaterial({
        vertexShader: ROUTES_VERTEX_SHADER,
        fragmentShader: ROUTES_FRAGMENT_SHADER,
        uniforms: {
          uViewport: { value: viewportUniform },
        },
        transparent: true,
        depthWrite: OVERLAY_RENDER_CONFIG.routes.depthWrite,
        side: DoubleSide,
      });

      mesh = new Mesh(geometry, material);
      mesh.name = 'routes-ribbons';
      mesh.renderOrder = OVERLAY_RENDER_CONFIG.routes.renderOrder;
      mesh.frustumCulled = false;
      mesh.visible = false;
      ctx.root.add(mesh);
    },

    update(vm: GlobeViewModel, state: GlobeRenderState, ctx: GlobeOverlayContext): void {
      syncViewport(ctx);
      if (geometry === null) {
        return;
      }

      const matchingRoutes: RouteArcVM[] = [];
      for (const route of vm.routes) {
        if (isRouteVisible(route, state.filters)) {
          matchingRoutes.push(route);
        }
      }

      if (matchingRoutes.length > capacity) {
        const nextCapacity = Math.max(
          matchingRoutes.length,
          Math.max(INITIAL_ROUTE_CAPACITY, capacity * 2),
        );
        allocateInstanceBuffers(nextCapacity);
      }

      let count = 0;
      for (const route of matchingRoutes) {
        const slice = resolveRouteSlice(route, state.filters.cabinClass);
        if (slice === null) {
          continue;
        }
        const style = resolveRouteStyle(route, slice.spilledDemand, slice.seatsOffered, state);
        const clampedArch = Math.min(ROUTE_MAX_ARCH_HEIGHT, Math.max(0, route.archHeight));

        const vec3Offset = count * 3;
        startArray[vec3Offset] = route.startUnit.x;
        startArray[vec3Offset + 1] = route.startUnit.y;
        startArray[vec3Offset + 2] = route.startUnit.z;

        endArray[vec3Offset] = route.endUnit.x;
        endArray[vec3Offset + 1] = route.endUnit.y;
        endArray[vec3Offset + 2] = route.endUnit.z;

        const vec4Offset = count * 4;
        paramsArray[vec4Offset] = clampedArch;
        paramsArray[vec4Offset + 1] = route.laneRank;
        paramsArray[vec4Offset + 2] = style.halfWidthPx;
        paramsArray[vec4Offset + 3] = style.alpha;

        scratchColor.setHex(slice.colorHex);
        colorArray[vec3Offset] = scratchColor.r;
        colorArray[vec3Offset + 1] = scratchColor.g;
        colorArray[vec3Offset + 2] = scratchColor.b;

        count += 1;
      }

      visibleCount = count;
      geometry.instanceCount = count;

      if (count > 0) {
        if (startAttr !== null) {
          startAttr.needsUpdate = true;
        }
        if (endAttr !== null) {
          endAttr.needsUpdate = true;
        }
        if (paramsAttr !== null) {
          paramsAttr.needsUpdate = true;
        }
        if (colorAttr !== null) {
          colorAttr.needsUpdate = true;
        }
      }

      syncVisibility();
    },

    onResize(ctx: GlobeOverlayContext): void {
      syncViewport(ctx);
    },

    setVisible(visible: boolean): void {
      overlayVisible = visible;
      syncVisibility();
    },

    dispose(): void {
      if (mesh !== null) {
        mesh.parent?.remove(mesh);
        mesh = null;
      }
      if (material !== null) {
        material.dispose();
        material = null;
      }
      if (geometry !== null) {
        geometry.dispose();
        geometry = null;
      }
      startAttr = null;
      endAttr = null;
      paramsAttr = null;
      colorAttr = null;
      startArray = new Float32Array(0);
      endArray = new Float32Array(0);
      paramsArray = new Float32Array(0);
      colorArray = new Float32Array(0);
      capacity = 0;
      visibleCount = 0;
    },
  };
}
