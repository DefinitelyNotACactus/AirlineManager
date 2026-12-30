import { FORBIDDEN_RECORD_KEYS } from '@/engine';
import {
  decodeManifest,
  decodeScenarioSeed,
  decodeWorldSeed,
  type LoadedWorldDataset,
  type RawDatasetFiles,
} from '@/data/codecs';
import type { DataResult } from '@/data/tabular';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseWorldDataset(
  rawFiles: RawDatasetFiles,
  scenarioId?: string,
): DataResult<LoadedWorldDataset> {
  try {
    if (!isRecord(rawFiles)) {
      return { ok: false, message: 'Unable to load world data. Please try again.' };
    }
    const manifestResult = decodeManifest(rawFiles.manifest);
    if (!manifestResult.ok) {
      return manifestResult;
    }
    const manifest = manifestResult.value;
    const requestedScenarioId = scenarioId ?? manifest.defaultScenarioId;
    if (
      FORBIDDEN_RECORD_KEYS.includes(requestedScenarioId) ||
      !Object.prototype.hasOwnProperty.call(manifest.scenarios, requestedScenarioId)
    ) {
      return { ok: false, message: 'The requested scenario could not be found.' };
    }
    if (!isRecord(rawFiles.world) || !isRecord(rawFiles.scenario)) {
      return { ok: false, message: 'Unable to load world data. Please try again.' };
    }
    const worldResult = decodeWorldSeed(rawFiles.world, {
      datasetVersion: manifest.datasetVersion,
      asOf: manifest.asOf,
      baseYear: manifest.baseYear,
    });
    if (!worldResult.ok) {
      return worldResult;
    }
    const scenarioResult = decodeScenarioSeed(rawFiles.scenario, worldResult.value);
    if (!scenarioResult.ok) {
      return scenarioResult;
    }
    if (scenarioResult.value.id !== requestedScenarioId) {
      return { ok: false, message: 'Loaded scenario does not match the requested scenario.' };
    }
    return {
      ok: true,
      value: {
        manifest,
        worldSeed: worldResult.value,
        scenarioSeed: scenarioResult.value,
      },
    };
  } catch {
    return { ok: false, message: 'Unable to load world data. Please try again.' };
  }
}
