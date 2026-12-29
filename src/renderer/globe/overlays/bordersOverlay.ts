import { BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments } from 'three';
import { BORDERS_OVERLAY_DESCRIPTOR, OVERLAY_RENDER_CONFIG } from '@/renderer/globe/layersConfig';
import type { GlobeOverlay, GlobeOverlayContext } from '@/renderer/globe/types';
import { getWorldBorders, type WorldBordersData } from '@/renderer/shared/worldBorders';
import type { GlobeRenderState, GlobeViewModel, TerrainPreset } from '@/renderer/types';

interface BorderPalette {
  readonly colorHex: number;
  readonly opacity: number;
}

const BORDER_PALETTES: Readonly<Record<TerrainPreset, BorderPalette>> = {
  earth: {
    colorHex: 0x60a5fa,
    opacity: 0.56,
  },
  slate: {
    colorHex: 0x94a3b8,
    opacity: 0.64,
  },
};

export function createBordersOverlay(bordersData?: WorldBordersData): GlobeOverlay {
  let geometry: BufferGeometry | null = null;
  let material: LineBasicMaterial | null = null;
  let lines: LineSegments | null = null;
  let activePreset: TerrainPreset = 'earth';

  const applyPreset = (preset: TerrainPreset): void => {
    if (activePreset === preset || material === null) {
      activePreset = preset;
      return;
    }
    activePreset = preset;
    const palette = BORDER_PALETTES[preset];
    material.color.setHex(palette.colorHex);
    material.opacity = palette.opacity;
  };

  return {
    descriptor: BORDERS_OVERLAY_DESCRIPTOR,

    mount(ctx: GlobeOverlayContext): void {
      if (lines !== null) {
        return;
      }
      const resolved = bordersData ?? getWorldBorders();
      const radius = OVERLAY_RENDER_CONFIG.borders.radius;
      const sourcePositions = resolved.segmentPositions;
      const scaledPositions = new Float32Array(sourcePositions.length);
      for (let i = 0; i < sourcePositions.length; i += 1) {
        const value = sourcePositions[i];
        scaledPositions[i] = value === undefined ? 0 : value * radius;
      }

      geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(scaledPositions, 3));
      const palette = BORDER_PALETTES[activePreset];
      material = new LineBasicMaterial({
        color: palette.colorHex,
        transparent: true,
        opacity: palette.opacity,
        depthWrite: OVERLAY_RENDER_CONFIG.borders.depthWrite,
      });
      lines = new LineSegments(geometry, material);
      lines.name = 'borders-lines';
      lines.renderOrder = OVERLAY_RENDER_CONFIG.borders.renderOrder;
      ctx.root.add(lines);
    },

    update(_vm: GlobeViewModel, state: GlobeRenderState): void {
      applyPreset(state.filters.terrainPreset);
    },

    setVisible(visible: boolean): void {
      if (lines !== null) {
        lines.visible = visible;
      }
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
    },
  };
}
