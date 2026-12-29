import { BufferAttribute, BufferGeometry, Color, LineBasicMaterial, LineSegments } from 'three';
import { OD_DEMAND_OVERLAY_DESCRIPTOR, OVERLAY_RENDER_CONFIG } from '@/renderer/globe/layersConfig';
import type { GlobeOverlay, GlobeOverlayContext } from '@/renderer/globe/types';
import {
  computeArcFrame,
  evaluateGreatCirclePoint,
  type ArcFrame,
} from '@/renderer/math/spherical';
import type { GlobeRenderState, GlobeViewModel, OdChordVM } from '@/renderer/types';
import { getSelectedAirportOdChords } from '@/renderer/viewModel';

export const OD_CHORD_SEGMENTS = 32;
const INITIAL_CHORD_CAPACITY = 40;

const OD_COLOR_HIGHLIGHT = 0xa78bfa;
const OD_COLOR_SPILL = 0xfb7185;
const OD_COLOR_DEFAULT = 0x818cf8;
const OD_COLOR_DIMMED = 0x334155;

export function createOdDemandOverlay(): GlobeOverlay {
  let geometry: BufferGeometry | null = null;
  let material: LineBasicMaterial | null = null;
  let lines: LineSegments | null = null;

  let positionAttr: BufferAttribute | null = null;
  let colorAttr: BufferAttribute | null = null;
  let positions = new Float32Array(0);
  let colors = new Float32Array(0);
  let chordCapacity = 0;

  let overlayVisible = OD_DEMAND_OVERLAY_DESCRIPTOR.defaultVisible;
  let vertexCount = 0;
  const scratchColor = new Color();

  const syncVisibility = (): void => {
    if (lines !== null) {
      lines.visible = overlayVisible && vertexCount > 0;
    }
  };

  const ensureCapacity = (chordCount: number): void => {
    if (geometry !== null && chordCount <= chordCapacity) {
      return;
    }
    const oldGeometry = geometry;
    const nextGeometry = new BufferGeometry();
    chordCapacity = Math.max(chordCount, Math.max(INITIAL_CHORD_CAPACITY, chordCapacity * 2));
    const maxVertices = chordCapacity * OD_CHORD_SEGMENTS * 2;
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
    descriptor: OD_DEMAND_OVERLAY_DESCRIPTOR,

    mount(ctx: GlobeOverlayContext): void {
      if (lines !== null) {
        return;
      }
      ensureCapacity(INITIAL_CHORD_CAPACITY);
      if (geometry === null) {
        return;
      }

      material = new LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
        depthWrite: OVERLAY_RENDER_CONFIG.odDemand.depthWrite,
      });

      lines = new LineSegments(geometry, material);
      lines.name = 'od-demand-lines';
      lines.renderOrder = OVERLAY_RENDER_CONFIG.odDemand.renderOrder;
      lines.frustumCulled = false;
      lines.visible = false;
      ctx.root.add(lines);
    },

    update(vm: GlobeViewModel, state: GlobeRenderState): void {
      if (geometry === null) {
        return;
      }

      const selectedAirportId = state.selected?.type === 'airport' ? state.selected.id : null;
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

      ensureCapacity(chordsToDraw.length);
      const baseRadius = OVERLAY_RENDER_CONFIG.odDemand.radius;
      const hasAirportSelection = selectedAirportId !== null;
      let cursor = 0;

      for (const chord of chordsToDraw) {
        const rawFrame = computeArcFrame(chord.startUnit, chord.endUnit);
        if (rawFrame === null) {
          continue;
        }
        const frame: ArcFrame = {
          ...rawFrame,
          archHeight: 0,
        };

        const isHighlighted = highlightedIds.has(chord.id);
        let colorHex = OD_COLOR_DEFAULT;
        if (isHighlighted) {
          colorHex = OD_COLOR_HIGHLIGHT;
        } else if (hasAirportSelection) {
          colorHex = OD_COLOR_DIMMED;
        } else if (chord.spilledDemand > 0) {
          colorHex = OD_COLOR_SPILL;
        }
        scratchColor.setHex(colorHex);

        let prevPoint = evaluateGreatCirclePoint(
          frame,
          chord.startUnit,
          chord.endUnit,
          0,
          0,
          1,
          baseRadius,
          0,
        );

        for (let step = 1; step <= OD_CHORD_SEGMENTS; step += 1) {
          const nextPoint = evaluateGreatCirclePoint(
            frame,
            chord.startUnit,
            chord.endUnit,
            step / OD_CHORD_SEGMENTS,
            0,
            1,
            baseRadius,
            0,
          );

          positions[cursor] = prevPoint.x;
          positions[cursor + 1] = prevPoint.y;
          positions[cursor + 2] = prevPoint.z;
          colors[cursor] = scratchColor.r;
          colors[cursor + 1] = scratchColor.g;
          colors[cursor + 2] = scratchColor.b;
          cursor += 3;

          positions[cursor] = nextPoint.x;
          positions[cursor + 1] = nextPoint.y;
          positions[cursor + 2] = nextPoint.z;
          colors[cursor] = scratchColor.r;
          colors[cursor + 1] = scratchColor.g;
          colors[cursor + 2] = scratchColor.b;
          cursor += 3;

          prevPoint = nextPoint;
        }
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
      chordCapacity = 0;
      vertexCount = 0;
    },
  };
}
