import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  SphereGeometry,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import { resolveDemandTurn } from '@/engine';
import { resolveDiskWorld } from '@tests/helpers/loadDiskDataset';
import {
  BUILT_IN_OVERLAY_DESCRIPTORS,
  createDefaultOverlayVisibility,
  OVERLAY_RENDER_CONFIG,
} from '@/renderer/globe/layersConfig';
import { createOverlayRegistry } from '@/renderer/globe/overlayRegistry';
import { createAtmosphereOverlay } from '@/renderer/globe/overlays/atmosphereOverlay';
import { createBordersOverlay } from '@/renderer/globe/overlays/bordersOverlay';
import {
  createProceduralTerrainSource,
  createTerrainOverlay,
} from '@/renderer/globe/overlays/terrainOverlay';
import type { GlobeOverlay, GlobeOverlayContext, TerrainSource } from '@/renderer/globe/types';
import { createResourceRegistry } from '@/renderer/runtime/resourceRegistry';
import { createRenderScheduler } from '@/renderer/runtime/scheduler';
import {
  ATMOSPHERE_RADIUS,
  BORDERS_RADIUS,
  GLOBE_RADIUS,
  type GlobeRenderState,
  type GlobeViewModel,
  type TerrainPreset,
} from '@/renderer/types';
import { buildGlobeViewModel } from '@/renderer/viewModel';

function createTestContext(qualityTier: GlobeOverlayContext['qualityTier'] = 'high'): {
  ctx: GlobeOverlayContext;
  root: Group;
  dispose: () => void;
} {
  const root = new Group();
  const scheduler = createRenderScheduler({
    onFrame: () => false,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => undefined,
  });
  const resources = createResourceRegistry();
  const ctx: GlobeOverlayContext = {
    root,
    scheduler,
    resources,
    qualityTier,
    getViewportSize: () => ({ width: 800, height: 600, dpr: 1 }),
  };
  return {
    ctx,
    root,
    dispose: () => {
      scheduler.dispose();
      resources.dispose();
    },
  };
}

function createSampleViewModel(): GlobeViewModel {
  const world = resolveDiskWorld(0);
  const result = resolveDemandTurn(world.demandInput);
  if (!result.ok) {
    throw new Error('Expected valid demand snapshot for base overlay tests.');
  }
  return buildGlobeViewModel(world, result.snapshot, 0);
}

function createRenderState(
  preset: TerrainPreset,
  visibility: GlobeRenderState['visibility'] = {},
): GlobeRenderState {
  return {
    filters: {
      airlineId: 'ALL',
      cabinClass: 'ALL',
      spillOnly: false,
      terrainPreset: preset,
    },
    selected: null,
    hovered: null,
    visibility,
  };
}

describe('layersConfig', () => {
  it('defines all 7 built-in overlays with exact order, radii, and defaults', () => {
    expect(BUILT_IN_OVERLAY_DESCRIPTORS.map((d) => d.id)).toEqual([
      'terrain',
      'borders',
      'catchments',
      'odDemand',
      'routes',
      'airports',
      'atmosphere',
    ]);
    expect(OVERLAY_RENDER_CONFIG.terrain).toEqual({
      radius: 1,
      renderOrder: 0,
      depthWrite: true,
    });
    expect(OVERLAY_RENDER_CONFIG.borders).toEqual({
      radius: 1.002,
      renderOrder: 1,
      depthWrite: false,
    });
    expect(OVERLAY_RENDER_CONFIG.catchments.radius).toBe(1.004);
    expect(OVERLAY_RENDER_CONFIG.odDemand.radius).toBe(1.0055);
    expect(OVERLAY_RENDER_CONFIG.routes.radius).toBe(1.0065);
    expect(OVERLAY_RENDER_CONFIG.airports.radius).toBe(1.008);
    expect(OVERLAY_RENDER_CONFIG.atmosphere).toEqual({
      radius: 1.06,
      renderOrder: 6,
      depthWrite: false,
    });

    const visibility = createDefaultOverlayVisibility(BUILT_IN_OVERLAY_DESCRIPTORS);
    expect(visibility.terrain).toBe(true);
    expect(visibility.odDemand).toBe(false);
    expect(visibility.routes).toBe(true);
  });
});

describe('base overlays', () => {
  it('mounts procedural terrain with zero uTime uniform, preset updates, and clean disposal', () => {
    const { ctx, root, dispose } = createTestContext('low');
    const vm = createSampleViewModel();
    const overlay = createTerrainOverlay();

    overlay.mount(ctx);
    expect(root.children).toHaveLength(1);
    const mesh = root.children[0];
    expect(mesh).toBeInstanceOf(Mesh);
    if (!(mesh instanceof Mesh)) {
      throw new Error('Expected Mesh.');
    }
    expect(mesh.renderOrder).toBe(0);
    expect(mesh.geometry).toBeInstanceOf(SphereGeometry);
    if (mesh.geometry instanceof SphereGeometry) {
      expect(mesh.geometry.parameters.radius).toBe(GLOBE_RADIUS);
      expect(mesh.geometry.parameters.widthSegments).toBe(48);
    }
    expect(mesh.material).toBeInstanceOf(ShaderMaterial);
    if (mesh.material instanceof ShaderMaterial) {
      expect(mesh.material.depthWrite).toBe(true);
      expect('uTime' in mesh.material.uniforms).toBe(false);
      const earthDeep: unknown = mesh.material.uniforms.uDeepColor?.value;
      expect(earthDeep).toBeInstanceOf(Color);
      const earthHex = earthDeep instanceof Color ? earthDeep.getHex() : -1;

      overlay.update(vm, createRenderState('slate'), ctx);
      const slateDeep: unknown = mesh.material.uniforms.uDeepColor?.value;
      const slateHex = slateDeep instanceof Color ? slateDeep.getHex() : -1;
      expect(slateHex).not.toBe(earthHex);
    }

    overlay.setVisible(false);
    expect(mesh.visible).toBe(false);
    overlay.dispose();
    expect(root.children).toHaveLength(0);
    dispose();
  });

  it('supports injecting a custom TerrainSource into TerrainOverlay', () => {
    const { ctx, root, dispose } = createTestContext();
    const vm = createSampleViewModel();
    const setPreset = vi.fn();
    const disposeSource = vi.fn();
    const customMaterial = new MeshBasicMaterial({ color: 0xff0000 });
    const customSource: TerrainSource = {
      id: 'custom-test-terrain',
      createMaterial: () => customMaterial,
      setPreset,
      dispose: () => {
        customMaterial.dispose();
        disposeSource();
      },
    };
    const overlay = createTerrainOverlay(customSource);
    overlay.mount(ctx);
    overlay.update(vm, createRenderState('slate'), ctx);
    expect(setPreset).toHaveBeenCalledWith('slate');
    expect(root.children).toHaveLength(1);
    overlay.dispose();
    expect(disposeSource).toHaveBeenCalledTimes(1);
    dispose();

    const source = createProceduralTerrainSource('earth');
    const mat = source.createMaterial('slate');
    expect(mat).toBeInstanceOf(ShaderMaterial);
    source.setPreset('earth');
    source.dispose();
  });

  it('mounts atmosphere halo as BackSide Fresnel with zero uTime uniform at 1.0600 R', () => {
    const { ctx, root, dispose } = createTestContext();
    const vm = createSampleViewModel();
    const overlay = createAtmosphereOverlay();

    overlay.mount(ctx);
    const mesh = root.children[0];
    expect(mesh).toBeInstanceOf(Mesh);
    if (!(mesh instanceof Mesh)) {
      throw new Error('Expected Mesh.');
    }
    expect(mesh.renderOrder).toBe(6);
    if (mesh.geometry instanceof SphereGeometry) {
      expect(mesh.geometry.parameters.radius).toBe(ATMOSPHERE_RADIUS);
    }
    if (mesh.material instanceof ShaderMaterial) {
      expect(mesh.material.side).toBe(BackSide);
      expect(mesh.material.depthWrite).toBe(false);
      expect(mesh.material.transparent).toBe(true);
      expect('uTime' in mesh.material.uniforms).toBe(false);
      const expectedMaxRim = Math.sqrt(1 - (GLOBE_RADIUS / ATMOSPHERE_RADIUS) ** 2);
      const maxRimValue: unknown = mesh.material.uniforms.uMaxRim?.value;
      expect(typeof maxRimValue).toBe('number');
      expect(maxRimValue).toBeCloseTo(expectedMaxRim, 6);
    }

    overlay.update(vm, createRenderState('slate'), ctx);
    overlay.setVisible(false);
    expect(mesh.visible).toBe(false);
    overlay.dispose();
    expect(root.children).toHaveLength(0);
    dispose();
  });

  it('mounts borders as a single LineSegments draw call scaled to 1.0020 R', () => {
    const { ctx, root, dispose } = createTestContext();
    const vm = createSampleViewModel();
    const overlay = createBordersOverlay({
      polylines: [],
      segmentPositions: new Float32Array([1, 0, 0, 0, 1, 0]),
      segmentCount: 1,
    });

    overlay.mount(ctx);
    expect(root.children).toHaveLength(1);
    const lines = root.children[0];
    expect(lines).toBeInstanceOf(LineSegments);
    if (!(lines instanceof LineSegments)) {
      throw new Error('Expected LineSegments.');
    }
    expect(lines.renderOrder).toBe(1);
    expect(lines.geometry).toBeInstanceOf(BufferGeometry);
    if (lines.geometry instanceof BufferGeometry) {
      const positionAttr: unknown = lines.geometry.getAttribute('position');
      expect(positionAttr).toBeInstanceOf(BufferAttribute);
      if (positionAttr instanceof BufferAttribute) {
        expect(
          Math.hypot(positionAttr.getX(0), positionAttr.getY(0), positionAttr.getZ(0)),
        ).toBeCloseTo(BORDERS_RADIUS, 5);
      }
    }
    expect(lines.material).toBeInstanceOf(LineBasicMaterial);
    if (lines.material instanceof LineBasicMaterial) {
      expect(lines.material.depthWrite).toBe(false);
      const earthColor = lines.material.color.getHex();
      overlay.update(vm, createRenderState('slate'), ctx);
      expect(lines.material.color.getHex()).not.toBe(earthColor);
    }

    overlay.setVisible(false);
    expect(lines.visible).toBe(false);
    overlay.dispose();
    expect(root.children).toHaveLength(0);
    dispose();
  });
});

describe('overlayRegistry', () => {
  it('enforces uniqueness, sorts descriptors, mounts late overlays, guards non-toggleables, and disposes LIFO', () => {
    const { ctx, dispose } = createTestContext();
    const vm = createSampleViewModel();
    const registry = createOverlayRegistry();
    const disposeOrder: string[] = [];

    const makeMock = (
      id: string,
      order: number,
      toggleable: boolean,
      throwOnDispose = false,
    ): GlobeOverlay & { mountedCount: number; updatedCount: number; visible: boolean } => {
      const state = {
        mountedCount: 0,
        updatedCount: 0,
        visible: true,
        descriptor: { id, label: id, order, defaultVisible: true, toggleable },
        mount(): void {
          state.mountedCount += 1;
        },
        update(): void {
          state.updatedCount += 1;
        },
        setVisible(visible: boolean): void {
          state.visible = visible;
        },
        dispose(): void {
          disposeOrder.push(id);
          if (throwOnDispose) {
            throw new Error('Boom');
          }
        },
      };
      return state;
    };

    const beta = makeMock('beta', 2, true);
    const alpha = makeMock('alpha', 2, false);
    const late = makeMock('late', 1, true, true);

    registry.register(beta);
    registry.register(alpha);
    expect(() => {
      registry.register(beta);
    }).toThrow(/already registered/);

    registry.mountAll(ctx);
    registry.updateAll(vm, createRenderState('earth', { alpha: false, beta: false }), ctx);
    expect(alpha.visible).toBe(true);
    expect(beta.visible).toBe(false);
    expect(registry.setVisible('alpha', false)).toBe(false);
    expect(alpha.visible).toBe(true);

    registry.register(late);
    expect(late.mountedCount).toBe(1);
    expect(late.updatedCount).toBe(1);
    expect(registry.getDescriptors().map((d) => d.id)).toEqual(['late', 'alpha', 'beta']);

    expect(() => {
      registry.disposeAll();
    }).toThrow(/Boom/);
    expect(disposeOrder).toEqual(['late', 'alpha', 'beta']);
    dispose();
  });
});
