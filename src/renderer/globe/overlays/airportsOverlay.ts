import {
  CircleGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  RingGeometry,
  Vector3,
} from 'three';
import { AIRPORTS_OVERLAY_DESCRIPTOR, OVERLAY_RENDER_CONFIG } from '@/renderer/globe/layersConfig';
import type { GlobeOverlay, GlobeOverlayContext } from '@/renderer/globe/types';
import type {
  AirportNodeVM,
  GlobeRenderState,
  GlobeViewModel,
  SelectionEntity,
} from '@/renderer/types';

const INITIAL_PIN_CAPACITY = 64;
const INITIAL_HALO_CAPACITY = 16;

const PIN_RADIUS = 0.0085;
const PIN_SEGMENTS = 16;
const HALO_INNER_RADIUS = 0.0115;
const HALO_OUTER_RADIUS = 0.018;
const HALO_SEGMENTS = 24;

const PIN_COLOR_SELECTED = 0xf8fafc;
const PIN_COLOR_HOVERED = 0xfde68a;
const PIN_COLOR_SIBLING = 0x60a5fa;
const PIN_COLOR_SPILL = 0xf43f5e;
const PIN_COLOR_PURE_HUB = 0xc084fc;
const PIN_COLOR_HUB = 0x38bdf8;
const PIN_COLOR_DEFAULT = 0x93c5fd;

const HALO_COLOR_SELECTED = 0xf8fafc;
const HALO_COLOR_HOVERED = 0xfbbf24;
const HALO_COLOR_SIBLING = 0x38bdf8;

const DEFAULT_NORMAL = new Vector3(0, 0, 1);

function getAirportId(entity: SelectionEntity | null): string | null {
  if (entity === null || entity.type !== 'airport') {
    return null;
  }
  return entity.id;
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
): number {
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

function resolvePinScale(
  airport: AirportNodeVM,
  isSelected: boolean,
  isHovered: boolean,
  isSibling: boolean,
): number {
  if (isSelected) {
    return 1.35;
  }
  if (isHovered) {
    return 1.22;
  }
  if (isSibling) {
    return 1.12;
  }
  if (airport.isPureAirsideHub) {
    return 1.15;
  }
  if (airport.routeCount >= 6) {
    return 1.18;
  }
  if (airport.routeCount >= 3) {
    return 1.05;
  }
  return 0.92;
}

export function createAirportsOverlay(): GlobeOverlay {
  let ctxRef: GlobeOverlayContext | null = null;
  let pinGeometry: CircleGeometry | null = null;
  let pinMaterial: MeshBasicMaterial | null = null;
  let pinsMesh: InstancedMesh | null = null;
  let pinCapacity = 0;

  let haloGeometry: RingGeometry | null = null;
  let haloMaterial: MeshBasicMaterial | null = null;
  let halosMesh: InstancedMesh | null = null;
  let haloCapacity = 0;

  let overlayVisible = AIRPORTS_OVERLAY_DESCRIPTOR.defaultVisible;
  let pinCount = 0;
  let haloCount = 0;

  const scratchPos = new Vector3();
  const scratchNormal = new Vector3();
  const scratchQuat = new Quaternion();
  const scratchScale = new Vector3();
  const scratchMatrix = new Matrix4();
  const scratchColor = new Color();

  const syncVisibility = (): void => {
    if (pinsMesh !== null) {
      pinsMesh.visible = overlayVisible && pinCount > 0;
    }
    if (halosMesh !== null) {
      halosMesh.visible = overlayVisible && haloCount > 0;
    }
  };

  const buildPinsMesh = (ctx: GlobeOverlayContext, capacity: number): void => {
    if (pinsMesh !== null) {
      pinsMesh.parent?.remove(pinsMesh);
      pinsMesh.dispose();
      pinsMesh = null;
    }
    if (pinGeometry === null) {
      pinGeometry = new CircleGeometry(PIN_RADIUS, PIN_SEGMENTS);
    }
    if (pinMaterial === null) {
      pinMaterial = new MeshBasicMaterial({
        color: 0xffffff,
        depthWrite: OVERLAY_RENDER_CONFIG.airports.depthWrite,
      });
    }
    pinCapacity = capacity;
    pinsMesh = new InstancedMesh(pinGeometry, pinMaterial, capacity);
    pinsMesh.name = 'airports-pins';
    pinsMesh.renderOrder = OVERLAY_RENDER_CONFIG.airports.renderOrder;
    pinsMesh.frustumCulled = false;
    pinsMesh.count = 0;
    pinsMesh.visible = false;
    ctx.root.add(pinsMesh);
  };

  const buildHalosMesh = (ctx: GlobeOverlayContext, capacity: number): void => {
    if (halosMesh !== null) {
      halosMesh.parent?.remove(halosMesh);
      halosMesh.dispose();
      halosMesh = null;
    }
    if (haloGeometry === null) {
      haloGeometry = new RingGeometry(HALO_INNER_RADIUS, HALO_OUTER_RADIUS, HALO_SEGMENTS);
    }
    if (haloMaterial === null) {
      haloMaterial = new MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
    }
    haloCapacity = capacity;
    halosMesh = new InstancedMesh(haloGeometry, haloMaterial, capacity);
    halosMesh.name = 'airports-halos';
    halosMesh.renderOrder = OVERLAY_RENDER_CONFIG.airports.renderOrder;
    halosMesh.frustumCulled = false;
    halosMesh.count = 0;
    halosMesh.visible = false;
    ctx.root.add(halosMesh);
  };

  const setOrientedInstance = (
    mesh: InstancedMesh,
    index: number,
    airport: AirportNodeVM,
    scale: number,
    colorHex: number,
  ): void => {
    const radius = OVERLAY_RENDER_CONFIG.airports.radius;
    scratchNormal.set(airport.unitPos.x, airport.unitPos.y, airport.unitPos.z).normalize();
    scratchPos.copy(scratchNormal).multiplyScalar(radius);
    scratchQuat.setFromUnitVectors(DEFAULT_NORMAL, scratchNormal);
    scratchScale.set(scale, scale, 1);
    scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
    mesh.setMatrixAt(index, scratchMatrix);
    scratchColor.setHex(colorHex);
    mesh.setColorAt(index, scratchColor);
  };

  return {
    descriptor: AIRPORTS_OVERLAY_DESCRIPTOR,

    mount(ctx: GlobeOverlayContext): void {
      if (ctxRef !== null) {
        return;
      }
      ctxRef = ctx;
      buildPinsMesh(ctx, INITIAL_PIN_CAPACITY);
      buildHalosMesh(ctx, INITIAL_HALO_CAPACITY);
      syncVisibility();
    },

    update(vm: GlobeViewModel, state: GlobeRenderState, ctx: GlobeOverlayContext): void {
      ctxRef = ctx;
      const airports = vm.airports;
      if (pinsMesh === null || airports.length > pinCapacity) {
        const nextCapacity = Math.max(
          airports.length,
          Math.max(INITIAL_PIN_CAPACITY, pinCapacity * 2),
        );
        buildPinsMesh(ctx, nextCapacity);
      }

      const selectedId = getAirportId(state.selected);
      const hoveredId = getAirportId(state.hovered);
      const selectedSiblings = collectCatchmentSiblingIds(vm, selectedId);

      const haloEntries: { airport: AirportNodeVM; scale: number; colorHex: number }[] = [];

      if (pinsMesh !== null) {
        for (let i = 0; i < airports.length; i += 1) {
          const airport = airports[i];
          if (airport === undefined) {
            continue;
          }
          const isSelected = airport.id === selectedId;
          const isHovered = airport.id === hoveredId;
          const isSibling = selectedSiblings.has(airport.id);
          const colorHex = resolvePinColor(airport, isSelected, isHovered, isSibling);
          const scale = resolvePinScale(airport, isSelected, isHovered, isSibling);
          setOrientedInstance(pinsMesh, i, airport, scale, colorHex);

          if (isSelected) {
            haloEntries.push({ airport, scale: 1.35, colorHex: HALO_COLOR_SELECTED });
          } else if (isHovered) {
            haloEntries.push({ airport, scale: 1.2, colorHex: HALO_COLOR_HOVERED });
          } else if (isSibling) {
            haloEntries.push({ airport, scale: 1.1, colorHex: HALO_COLOR_SIBLING });
          }
        }
        pinCount = airports.length;
        pinsMesh.count = pinCount;
        pinsMesh.instanceMatrix.needsUpdate = true;
        if (pinsMesh.instanceColor !== null) {
          pinsMesh.instanceColor.needsUpdate = true;
        }
      }

      if (halosMesh === null || haloEntries.length > haloCapacity) {
        const nextCapacity = Math.max(
          haloEntries.length,
          Math.max(INITIAL_HALO_CAPACITY, haloCapacity * 2),
        );
        buildHalosMesh(ctx, nextCapacity);
      }

      if (halosMesh !== null) {
        for (let i = 0; i < haloEntries.length; i += 1) {
          const entry = haloEntries[i];
          if (entry === undefined) {
            continue;
          }
          setOrientedInstance(halosMesh, i, entry.airport, entry.scale, entry.colorHex);
        }
        haloCount = haloEntries.length;
        halosMesh.count = haloCount;
        halosMesh.instanceMatrix.needsUpdate = true;
        if (halosMesh.instanceColor !== null) {
          halosMesh.instanceColor.needsUpdate = true;
        }
      }

      syncVisibility();
    },

    setVisible(visible: boolean): void {
      overlayVisible = visible;
      syncVisibility();
    },

    dispose(): void {
      if (pinsMesh !== null) {
        pinsMesh.parent?.remove(pinsMesh);
        pinsMesh.dispose();
        pinsMesh = null;
      }
      if (halosMesh !== null) {
        halosMesh.parent?.remove(halosMesh);
        halosMesh.dispose();
        halosMesh = null;
      }
      if (pinGeometry !== null) {
        pinGeometry.dispose();
        pinGeometry = null;
      }
      if (pinMaterial !== null) {
        pinMaterial.dispose();
        pinMaterial = null;
      }
      if (haloGeometry !== null) {
        haloGeometry.dispose();
        haloGeometry = null;
      }
      if (haloMaterial !== null) {
        haloMaterial.dispose();
        haloMaterial = null;
      }
      pinCapacity = 0;
      haloCapacity = 0;
      pinCount = 0;
      haloCount = 0;
      ctxRef = null;
    },
  };
}
