import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import {
  decodeManifest,
  parseWorldDataset,
  type LoadedWorldDataset,
  type RawDatasetFiles,
} from '@/data';
import {
  EMPTY_WORLD_DELTA,
  FORBIDDEN_RECORD_KEYS,
  resolveEffectiveWorld,
  type CampaignWorldDelta,
  type ResolvedWorld,
} from '@/engine';

const DATA_ROOT = resolve(process.cwd(), 'public', 'data');

export function loadDiskJson(relativePath: string): unknown {
  const fullPath = resolve(DATA_ROOT, relativePath);
  if (!fullPath.startsWith(`${DATA_ROOT}${sep}`)) {
    throw new Error(`Dataset path escapes data root: ${relativePath}`);
  }
  const rawText = readFileSync(fullPath, 'utf8');
  return JSON.parse(rawText);
}

export function loadDiskDataset(scenarioId?: string): LoadedWorldDataset {
  const rawManifest = loadDiskJson('manifest.json');
  const manifestResult = decodeManifest(rawManifest);
  if (!manifestResult.ok) {
    throw new Error(`Invalid manifest on disk: ${manifestResult.message}`);
  }
  const manifest = manifestResult.value;
  const targetScenarioId = scenarioId ?? manifest.defaultScenarioId;
  if (
    FORBIDDEN_RECORD_KEYS.includes(targetScenarioId) ||
    !Object.prototype.hasOwnProperty.call(manifest.scenarios, targetScenarioId)
  ) {
    throw new Error(`Scenario not found in manifest: ${targetScenarioId}`);
  }
  const scenarioFiles = manifest.scenarios[targetScenarioId];
  if (scenarioFiles === undefined) {
    throw new Error(`Scenario file map missing: ${targetScenarioId}`);
  }

  const rawFiles: RawDatasetFiles = {
    manifest: rawManifest,
    world: {
      regions: loadDiskJson(manifest.worldFiles.regions),
      airports: loadDiskJson(manifest.worldFiles.airports),
      bridges: loadDiskJson(manifest.worldFiles.bridges),
      affinities: loadDiskJson(manifest.worldFiles.affinities),
      timeline: loadDiskJson(manifest.worldFiles.timeline),
      manufacturers: loadDiskJson(manifest.worldFiles.manufacturers),
      aircraftModels: loadDiskJson(manifest.worldFiles.aircraftModels),
    },
    scenario: {
      scenario: loadDiskJson(scenarioFiles.scenario),
      airlines: loadDiskJson(scenarioFiles.airlines),
      flightEdges: loadDiskJson(scenarioFiles.flightEdges),
      flightCabins: loadDiskJson(scenarioFiles.flightCabins),
      brandMemories: loadDiskJson(scenarioFiles.brandMemories),
    },
  };

  const parsed = parseWorldDataset(rawFiles, targetScenarioId);
  if (!parsed.ok) {
    throw new Error(`Failed to parse disk dataset: ${parsed.message}`);
  }
  return parsed.value;
}

export function resolveDiskWorld(
  turn = 0,
  delta: CampaignWorldDelta = EMPTY_WORLD_DELTA,
  scenarioId?: string,
): ResolvedWorld {
  const dataset = loadDiskDataset(scenarioId);
  return resolveEffectiveWorld(dataset.worldSeed, dataset.scenarioSeed, delta, turn);
}
