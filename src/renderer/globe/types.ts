import type { Group, Material } from 'three';
import type {
  QualityTier,
  RenderScheduler,
  ResourceRegistry,
  RuntimeViewportSize,
  SceneModule,
} from '@/renderer/runtime/types';
import type {
  CameraState,
  Disposable,
  GlobeRenderState,
  GlobeView,
  GlobeViewModel,
  OverlayDescriptor,
  TerrainPreset,
} from '@/renderer/types';

export interface GlobeOverlayContext {
  readonly root: Group;
  readonly scheduler: RenderScheduler;
  readonly resources: ResourceRegistry;
  readonly qualityTier: QualityTier;
  readonly getViewportSize: () => RuntimeViewportSize;
}

export interface GlobeOverlay extends Disposable {
  readonly descriptor: OverlayDescriptor;
  mount(ctx: GlobeOverlayContext): void;
  update(vm: GlobeViewModel, state: GlobeRenderState, ctx: GlobeOverlayContext): void;
  onResize?(ctx: GlobeOverlayContext): void;
  setVisible(visible: boolean): void;
}

export interface TerrainSource extends Disposable {
  readonly id: string;
  createMaterial(preset: TerrainPreset): Material;
  setPreset(preset: TerrainPreset): void;
}

export interface GlobeSceneView extends GlobeView, SceneModule {
  registerOverlay(overlay: GlobeOverlay): void;
  getCameraState(): CameraState;
}

export interface GlobeSceneOptions {
  readonly initialCamera?: CameraState;
  readonly terrainSource?: TerrainSource;
  readonly extraOverlays?: readonly GlobeOverlay[];
  readonly overrideOverlays?: readonly GlobeOverlay[];
  readonly includeDefaultOverlays?: boolean;
  readonly reducedMotion?: boolean;
}
