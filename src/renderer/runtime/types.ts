import type { Camera, Scene } from 'three';
import type { Disposable } from '@/renderer/types';

export type QualityTier = 'low' | 'medium' | 'high';

export interface RenderScheduler extends Disposable {
  invalidate(): void;
  setActiveLoop(key: string, active: boolean): void;
  setPaused(paused: boolean): void;
  isIdle(): boolean;
  onStateChange(listener: (active: boolean) => void): () => void;
}

export interface ResourceRegistry extends Disposable {
  register(item: Disposable): void;
  registerCleanup(fn: () => void): void;
  getTrackedCount(): number;
  dispose(): void;
}

export interface RuntimeViewportSize {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
}

export interface SceneMountContext {
  readonly hostElement: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly scheduler: RenderScheduler;
  readonly resources: ResourceRegistry;
  readonly qualityTier: QualityTier;
  readonly reducedMotion: boolean;
  renderOnce(scene: Scene, camera: Camera): void;
  getViewportSize(): RuntimeViewportSize;
}

export interface SceneModule extends Disposable {
  readonly id: string;
  mount(ctx: SceneMountContext): void;
  resize(width: number, height: number, dpr: number): void;
  renderFrame(nowMs: number): boolean;
  setPaused(paused: boolean): void;
}

export interface WebGLRendererLike {
  readonly domElement: HTMLCanvasElement;
  setPixelRatio(value: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  render(scene: Scene, camera: Camera): void;
  dispose(): void;
}

export interface WebGLRendererFactoryParams {
  readonly canvas: HTMLCanvasElement;
  readonly context: WebGL2RenderingContext;
  readonly antialias: boolean;
  readonly alpha: false;
  readonly powerPreference: 'high-performance';
}

export type WebGLRendererFactory = (params: WebGLRendererFactoryParams) => WebGLRendererLike;

export interface RenderRuntimeOptions {
  readonly qualityTier?: QualityTier;
  readonly reducedMotion?: boolean;
  readonly canvas?: HTMLCanvasElement;
  readonly rendererFactory?: WebGLRendererFactory;
  readonly requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  readonly cancelAnimationFrame?: (handle: number) => void;
  readonly now?: () => number;
}

export interface RenderRuntime extends Disposable {
  readonly qualityTier: QualityTier;
  readonly contextLost: boolean;
  attachScene(scene: SceneModule, hostElement: HTMLElement): void;
  detachCurrentScene(keepWarm?: boolean): void;
  setPaused(paused: boolean): void;
  onContextLost(listener: () => void): () => void;
  onContextRestored(listener: () => void): () => void;
  getActiveSceneId(): string | null;
  isIdle(): boolean;
}

export type RenderRuntimeResult =
  | { readonly ok: true; readonly runtime: RenderRuntime }
  | { readonly ok: false; readonly reason: 'webgl-unavailable' };
