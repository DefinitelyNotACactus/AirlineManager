import { BufferAttribute, BufferGeometry, Color, LineBasicMaterial, LineSegments } from 'three';
import {
  CATCHMENTS_OVERLAY_DESCRIPTOR,
  OVERLAY_RENDER_CONFIG,
} from '@/renderer/globe/layersConfig';
import type { GlobeOverlay, GlobeOverlayContext } from '@/renderer/globe/types';
import type { GlobeRenderState, GlobeViewModel, SelectionEntity } from '@/renderer/types';

const INITIAL_BRIDGE_CAPACITY = 64;

const BRIDGE_COLOR_SELECTED = 0x38bdf8;
const BRIDGE_COLOR_HOVERED = 0xfbbf24;
const BRIDGE_COLOR_DEFAULT = 0x2dd4bf;
const BRIDGE_COLOR_DIMMED = 0x1e293b;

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

export function createCatchmentsOverlay(): GlobeOverlay {
  let geometry: BufferGeometry | null = null;
  let material: LineBasicMaterial | null = null;
  let lines: LineSegments | null = null;

  let positionAttr: BufferAttribute | null = null;
  let colorAttr: BufferAttribute | null = null;
  let positions = new Float32Array(0);
  let colors = new Float32Array(0);
  let bridgeCapacity = 0;

  let overlayVisible = CATCHMENTS_OVERLAY_DESCRIPTOR.defaultVisible;
  let vertexCount = 0;
  const scratchColor = new Color();

  const syncVisibility = (): void => {
    if (lines !== null) {
      lines.visible = overlayVisible && vertexCount > 0;
    }
  };

  const ensureCapacity = (bridgeCount: number): void => {
    if (geometry !== null && bridgeCount <= bridgeCapacity) {
      return;
    }
    const oldGeometry = geometry;
    const nextGeometry = new BufferGeometry();
    bridgeCapacity = Math.max(bridgeCount, Math.max(INITIAL_BRIDGE_CAPACITY, bridgeCapacity * 2));
    const maxVertices = bridgeCapacity * 2;
    positions = new Float32Array(maxVertices * 3);
    colors = new Float32Array(maxVertices * 3);
    positionAttr = new BufferAttribute(positions, 3);
    colorAttr = new BufferAttribute(colors, 3);
    nextGeometry.setAttribute('position', positionAttr);
    nextGeometry.setAttribute('color', colorAttr);
    nextGeometry.setDrawRange(0, 0);

    geometry = nextGeometry;
    if (lines !== null) {
      lines.geometry = nextGeometry;
    }
    if (oldGeometry !== null) {
      oldGeometry.dispose();
    }
  };

  return {
    descriptor: CATCHMENTS_OVERLAY_DESCRIPTOR,

    mount(ctx: GlobeOverlayContext): void {
      if (lines !== null) {
        return;
      }
      ensureCapacity(INITIAL_BRIDGE_CAPACITY);
      if (geometry === null) {
        return;
      }

      material = new LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.65,
        depthWrite: OVERLAY_RENDER_CONFIG.catchments.depthWrite,
      });

      lines = new LineSegments(geometry, material);
      lines.name = 'catchments-lines';
      lines.renderOrder = OVERLAY_RENDER_CONFIG.catchments.renderOrder;
      lines.frustumCulled = false;
      lines.visible = false;
      ctx.root.add(lines);
    },

    update(vm: GlobeViewModel, state: GlobeRenderState): void {
      if (geometry === null) {
        return;
      }

      const bridges = vm.bridges;
      ensureCapacity(bridges.length);

      const selectedRegions = collectAirportRegionIds(vm, state.selected);
      const hoveredRegions = collectAirportRegionIds(vm, state.hovered);
      const hasHighlight = selectedRegions.size > 0 || hoveredRegions.size > 0;
      const radius = OVERLAY_RENDER_CONFIG.catchments.radius;
      let cursor = 0;

      for (const bridge of bridges) {
        const isSelected = selectedRegions.has(bridge.regionId);
        const isHovered = hoveredRegions.has(bridge.regionId);
        let colorHex = BRIDGE_COLOR_DEFAULT;
        if (isSelected) {
          colorHex = BRIDGE_COLOR_SELECTED;
        } else if (isHovered) {
          colorHex = BRIDGE_COLOR_HOVERED;
        } else if (hasHighlight) {
          colorHex = BRIDGE_COLOR_DIMMED;
        }
        scratchColor.setHex(colorHex);

        positions[cursor] = bridge.regionUnit.x * radius;
        positions[cursor + 1] = bridge.regionUnit.y * radius;
        positions[cursor + 2] = bridge.regionUnit.z * radius;
        colors[cursor] = scratchColor.r;
        colors[cursor + 1] = scratchColor.g;
        colors[cursor + 2] = scratchColor.b;
        cursor += 3;

        positions[cursor] = bridge.airportUnit.x * radius;
        positions[cursor + 1] = bridge.airportUnit.y * radius;
        positions[cursor + 2] = bridge.airportUnit.z * radius;
        colors[cursor] = scratchColor.r;
        colors[cursor + 1] = scratchColor.g;
        colors[cursor + 2] = scratchColor.b;
        cursor += 3;
      }

      vertexCount = cursor / 3;
      geometry.setDrawRange(0, vertexCount);

      if (vertexCount > 0) {
        if (positionAttr !== null) {
          positionAttr.needsUpdate = true;
        }
        if (colorAttr !== null) {
          colorAttr.needsUpdate = true;
        }
      }

      syncVisibility();
    },

    setVisible(visible: boolean): void {
      overlayVisible = visible;
      syncVisibility();
    },

    dispose(): void {
      if (lines !== null) {
        lines.parent?.remove(lines);
        lines = null;
      }
      if (material !== null) {
        material.dispose();
        material = null;
      }
      if (geometry !== null) {
        geometry.dispose();
        geometry = null;
      }
      positionAttr = null;
      colorAttr = null;
      positions = new Float32Array(0);
      colors = new Float32Array(0);
      bridgeCapacity = 0;
      vertexCount = 0;
    },
  };
}
