import { Color, Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three';
import { OVERLAY_RENDER_CONFIG, TERRAIN_OVERLAY_DESCRIPTOR } from '@/renderer/globe/layersConfig';
import type { GlobeOverlay, GlobeOverlayContext, TerrainSource } from '@/renderer/globe/types';
import type { GlobeRenderState, GlobeViewModel, TerrainPreset } from '@/renderer/types';

interface TerrainPalette {
  readonly deepColor: number;
  readonly shallowColor: number;
  readonly rimColor: number;
  readonly terminatorColor: number;
  readonly ambient: number;
  readonly rimStrength: number;
}

const TERRAIN_PALETTES: Readonly<Record<TerrainPreset, TerrainPalette>> = {
  earth: {
    deepColor: 0x071a33,
    shallowColor: 0x123e6b,
    rimColor: 0x38bdf8,
    terminatorColor: 0x030b17,
    ambient: 0.42,
    rimStrength: 0.34,
  },
  slate: {
    deepColor: 0x0f172a,
    shallowColor: 0x1e293b,
    rimColor: 0x64748b,
    terminatorColor: 0x070d18,
    ambient: 0.48,
    rimStrength: 0.28,
  },
};

const TERRAIN_VERTEX_SHADER = `
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const TERRAIN_FRAGMENT_SHADER = `
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uRimColor;
uniform vec3 uTerminatorColor;
uniform vec3 uSunDir;
uniform float uAmbient;
uniform float uRimStrength;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vUv;

void main() {
  vec3 normal = normalize(vWorldNormal);
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float latBand = 1.0 - abs(vUv.y * 2.0 - 1.0);
  float bathymetry = smoothstep(0.05, 0.92, latBand);
  vec3 baseColor = mix(uDeepColor, uShallowColor, bathymetry * 0.85);
  float sunDot = dot(normal, normalize(uSunDir));
  float daylight = smoothstep(-0.35, 0.45, sunDot);
  vec3 litColor = mix(uTerminatorColor, baseColor, mix(uAmbient, 1.0, daylight));
  float rim = pow(clamp(1.0 - max(dot(normal, viewDir), 0.0), 0.0, 1.0), 3.0);
  vec3 finalColor = litColor + uRimColor * rim * uRimStrength;
  gl_FragColor = vec4(finalColor, 1.0);
}
`;

export function createProceduralTerrainSource(
  initialPreset: TerrainPreset = 'earth',
): TerrainSource {
  let activePreset: TerrainPreset = initialPreset;
  let material: ShaderMaterial | null = null;
  const initialPalette = TERRAIN_PALETTES[initialPreset];
  const deepColor = new Color(initialPalette.deepColor);
  const shallowColor = new Color(initialPalette.shallowColor);
  const rimColor = new Color(initialPalette.rimColor);
  const terminatorColor = new Color(initialPalette.terminatorColor);
  const sunDirection = new Vector3(0.65, 0.35, 0.67).normalize();

  const applyPalette = (target: ShaderMaterial, preset: TerrainPreset): void => {
    const palette = TERRAIN_PALETTES[preset];
    deepColor.setHex(palette.deepColor);
    shallowColor.setHex(palette.shallowColor);
    rimColor.setHex(palette.rimColor);
    terminatorColor.setHex(palette.terminatorColor);
    if (target.uniforms.uAmbient !== undefined) {
      target.uniforms.uAmbient.value = palette.ambient;
    }
    if (target.uniforms.uRimStrength !== undefined) {
      target.uniforms.uRimStrength.value = palette.rimStrength;
    }
  };

  return {
    id: 'procedural-ocean',

    createMaterial(preset: TerrainPreset): ShaderMaterial {
      if (material !== null) {
        material.dispose();
        material = null;
      }
      activePreset = preset;
      const palette = TERRAIN_PALETTES[preset];
      deepColor.setHex(palette.deepColor);
      shallowColor.setHex(palette.shallowColor);
      rimColor.setHex(palette.rimColor);
      terminatorColor.setHex(palette.terminatorColor);
      const created = new ShaderMaterial({
        vertexShader: TERRAIN_VERTEX_SHADER,
        fragmentShader: TERRAIN_FRAGMENT_SHADER,
        uniforms: {
          uDeepColor: { value: deepColor },
          uShallowColor: { value: shallowColor },
          uRimColor: { value: rimColor },
          uTerminatorColor: { value: terminatorColor },
          uSunDir: { value: sunDirection },
          uAmbient: { value: palette.ambient },
          uRimStrength: { value: palette.rimStrength },
        },
        depthWrite: OVERLAY_RENDER_CONFIG.terrain.depthWrite,
        depthTest: true,
      });
      material = created;
      return created;
    },

    setPreset(preset: TerrainPreset): void {
      if (activePreset === preset) {
        return;
      }
      activePreset = preset;
      if (material !== null) {
        applyPalette(material, preset);
      }
    },

    dispose(): void {
      if (material !== null) {
        material.dispose();
        material = null;
      }
    },
  };
}

export function createTerrainOverlay(source?: TerrainSource): GlobeOverlay {
  const terrainSource = source ?? createProceduralTerrainSource('earth');
  let activePreset: TerrainPreset = 'earth';
  let geometry: SphereGeometry | null = null;
  let mesh: Mesh | null = null;

  return {
    descriptor: TERRAIN_OVERLAY_DESCRIPTOR,

    mount(ctx: GlobeOverlayContext): void {
      if (mesh !== null) {
        return;
      }
      const widthSegments = ctx.qualityTier === 'low' ? 48 : 64;
      const heightSegments = ctx.qualityTier === 'low' ? 32 : 48;
      geometry = new SphereGeometry(
        OVERLAY_RENDER_CONFIG.terrain.radius,
        widthSegments,
        heightSegments,
      );
      const material = terrainSource.createMaterial(activePreset);
      mesh = new Mesh(geometry, material);
      mesh.name = 'terrain-mesh';
      mesh.renderOrder = OVERLAY_RENDER_CONFIG.terrain.renderOrder;
      ctx.root.add(mesh);
    },

    update(_vm: GlobeViewModel, state: GlobeRenderState): void {
      activePreset = state.filters.terrainPreset;
      terrainSource.setPreset(activePreset);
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
      if (geometry !== null) {
        geometry.dispose();
        geometry = null;
      }
      terrainSource.dispose();
    },
  };
}
