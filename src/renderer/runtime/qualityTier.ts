import type { QualityTier } from '@/renderer/runtime/types';

function readDeviceMemory(): number | undefined {
  if (typeof navigator === 'undefined') {
    return undefined;
  }
  if ('deviceMemory' in navigator && typeof navigator.deviceMemory === 'number') {
    return navigator.deviceMemory;
  }
  return undefined;
}

export function detectQualityTier(): QualityTier {
  if (typeof navigator === 'undefined') {
    return 'medium';
  }
  const rawCores = navigator.hardwareConcurrency;
  const cores = Number.isFinite(rawCores) && rawCores > 0 ? rawCores : 4;
  const memory = readDeviceMemory();

  if (cores <= 2 || (memory !== undefined && memory <= 2)) {
    return 'low';
  }
  if (cores >= 8 && (memory === undefined || memory >= 8)) {
    return 'high';
  }
  return 'medium';
}

export function detectReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function resolveMaxDpr(qualityTier: QualityTier, devicePixelRatio: number): number {
  const safeDpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const cap = qualityTier === 'low' ? 1.5 : 2;
  return Math.min(safeDpr, cap);
}
