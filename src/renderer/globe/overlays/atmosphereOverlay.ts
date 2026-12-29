import { AdditiveBlending, BackSide, Color, Mesh, ShaderMaterial, SphereGeometry } from 'three';
import {
  ATMOSPHERE_OVERLAY_DESCRIPTOR,
  OVERLAY_RENDER_CONFIG,
} from '@/renderer/globe/layersConfig';
import type { GlobeOverlay, GlobeOverlayContext } from '@/renderer/globe/types';
import type { GlobeRenderState, GlobeViewModel, TerrainPreset } from '@/renderer/types';

interface AtmospherePalette {
  readonly glowColor: number;
  readonly intensity: number;
}

const ATMOSPHERE_PALETTES: Readonly<Record<TerrainPreset, AtmospherePalette>> = {
  earth: {
    glowColor: 0x38bdf8,
    intensity: 0.72,
  },
  slate: {
    glowColor: 0x94a3b8,
    intensity: 0.42,
  },
};

const ATMOSPHERE_VERTEX_SHADER = `
varying vec3 vViewNormal;
varying vec3 vViewDir;

void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vViewNormal = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const ATMOSPHERE_MAX_RIM = Math.sqrt(
  Math.max(
    0,
    1 - (OVERLAY_RENDER_CONFIG.terrain.radius / OVERLAY_RENDER_CONFIG.atmosphere.radius) ** 2,
  ),
);

const ATMOSPHERE_FRAGMENT_SHADER = `
uniform vec3 uGlowColor;
uniform float uIntensity;
uniform float uPower;
uniform float uMaxRim;

varying vec3 vViewNormal;
varying vec3 vViewDir;

void main() {
  float rawRim = -dot(normalize(vViewNormal), normalize(vViewDir));
  float rim = clamp(rawRim / max(uMaxRim, 0.001), 0.0, 1.0);
  float glow = pow(rim, uPower) * uIntensity;
  gl_FragColor = vec4(uGlowColor, glow);
}
`;

export function createAtmosphereOverlay(): GlobeOverlay {
  let geometry: SphereGeometry | null = null;
  let material: ShaderMaterial | null = null;
  let mesh: Mesh | null = null;
  let activePreset: TerrainPreset = 'earth';
  const glowColor = new Color(ATMOSPHERE_PALETTES.earth.glowColor);

  const applyPreset = (preset: TerrainPreset): void => {
    if (activePreset === preset || material === null) {
      activePreset = preset;
      return;
    }
    activePreset = preset;
    const palette = ATMOSPHERE_PALETTES[preset];
    glowColor.setHex(palette.glowColor);
    if (material.uniforms.uIntensity !== undefined) {
      material.uniforms.uIntensity.value = palette.intensity;
    }
  };

  return {
    descriptor: ATMOSPHERE_OVERLAY_DESCRIPTOR,

    mount(ctx: GlobeOverlayContext): void {
      if (mesh !== null) {
        return;
      }
      const widthSegments = ctx.qualityTier === 'low' ? 48 : 64;
      const heightSegments = ctx.qualityTier === 'low' ? 32 : 48;
      geometry = new SphereGeometry(
        OVERLAY_RENDER_CONFIG.atmosphere.radius,
        widthSegments,
        heightSegments,
      );
      const palette = ATMOSPHERE_PALETTES[activePreset];
      glowColor.setHex(palette.glowColor);
      material = new ShaderMaterial({
        vertexShader: ATMOSPHERE_VERTEX_SHADER,
        fragmentShader: ATMOSPHERE_FRAGMENT_SHADER,
        uniforms: {
          uGlowColor: { value: glowColor },
          uIntensity: { value: palette.intensity },
          uPower: { value: 3.2 },
          uMaxRim: { value: ATMOSPHERE_MAX_RIM },
        },
        side: BackSide,
        transparent: true,
        depthWrite: OVERLAY_RENDER_CONFIG.atmosphere.depthWrite,
        blending: AdditiveBlending,
      });
      mesh = new Mesh(geometry, material);
      mesh.name = 'atmosphere-mesh';
      mesh.renderOrder = OVERLAY_RENDER_CONFIG.atmosphere.renderOrder;
      ctx.root.add(mesh);
    },

    update(_vm: GlobeViewModel, state: GlobeRenderState): void {
      applyPreset(state.filters.terrainPreset);
    },

    setVisible(visible: boolean): void {
      if (mesh !== null) {
        mesh.visible = visible;
      }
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
    },
  };
}
