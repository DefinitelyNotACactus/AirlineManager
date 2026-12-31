import { FORBIDDEN_RECORD_KEYS } from '@/engine';
import { decodeManifest, type LoadedWorldDataset, type RawDatasetFiles } from '@/data/codecs';
import { parseWorldDataset } from '@/data/parseDataset';
import type { DataResult } from '@/data/tabular';

export type FetchLike = (
  input: string,
  init?: { readonly signal?: AbortSignal },
) => Promise<Response>;

export interface FetchWorldDatasetOptions {
  readonly baseUrl: string;
  readonly scenarioId?: string | undefined;
  readonly fetchFn?: FetchLike | undefined;
  readonly signal?: AbortSignal | undefined;
}

const LOAD_FAILED_MESSAGE = 'Unable to load world data. Please try again.';
const SCENARIO_NOT_FOUND_MESSAGE = 'The requested scenario could not be found.';

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (trimmed.length === 0) {
    return '/';
  }
  const withoutTrailingSlashes = trimmed.replace(/\/+$/, '');
  return withoutTrailingSlashes.length === 0 ? '/' : `${withoutTrailingSlashes}/`;
}

function resolveFetchFn(fetchFn: FetchLike | undefined): FetchLike | null {
  if (fetchFn !== undefined) {
    return fetchFn;
  }
  if (typeof fetch === 'function') {
    return fetch;
  }
  return null;
}

async function fetchJson(
  fetchImpl: FetchLike,
  url: string,
  signal: AbortSignal | undefined,
): Promise<DataResult<unknown>> {
  try {
    const response = signal === undefined ? await fetchImpl(url) : await fetchImpl(url, { signal });
    if (!response.ok) {
      return { ok: false, message: LOAD_FAILED_MESSAGE };
    }
    const payload: unknown = await response.json();
    return { ok: true, value: payload };
  } catch {
    return { ok: false, message: LOAD_FAILED_MESSAGE };
  }
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

export async function fetchWorldDataset(
  options: FetchWorldDatasetOptions,
): Promise<DataResult<LoadedWorldDataset>> {
  if (isAborted(options.signal)) {
    return { ok: false, message: LOAD_FAILED_MESSAGE };
  }
  const fetchImpl = resolveFetchFn(options.fetchFn);
  if (fetchImpl === null) {
    return { ok: false, message: LOAD_FAILED_MESSAGE };
  }
  const dataBaseUrl = `${normalizeBaseUrl(options.baseUrl)}data/`;
  const manifestJsonResult = await fetchJson(
    fetchImpl,
    `${dataBaseUrl}manifest.json`,
    options.signal,
  );
  if (isAborted(options.signal)) {
    return { ok: false, message: LOAD_FAILED_MESSAGE };
  }
  if (!manifestJsonResult.ok) {
    return manifestJsonResult;
  }
  const manifestResult = decodeManifest(manifestJsonResult.value);
  if (!manifestResult.ok) {
    return manifestResult;
  }
  const manifest = manifestResult.value;
  const targetScenarioId = options.scenarioId ?? manifest.defaultScenarioId;
  if (
    FORBIDDEN_RECORD_KEYS.includes(targetScenarioId) ||
    !Object.prototype.hasOwnProperty.call(manifest.scenarios, targetScenarioId)
  ) {
    return { ok: false, message: SCENARIO_NOT_FOUND_MESSAGE };
  }
  const scenarioFiles = manifest.scenarios[targetScenarioId];
  if (scenarioFiles === undefined) {
    return { ok: false, message: SCENARIO_NOT_FOUND_MESSAGE };
  }
  const { worldFiles } = manifest;
  const [
    regionsResult,
    airportsResult,
    bridgesResult,
    affinitiesResult,
    timelineResult,
    manufacturersResult,
    aircraftModelsResult,
    scenarioResult,
    airlinesResult,
    flightEdgesResult,
    flightCabinsResult,
    brandMemoriesResult,
  ] = await Promise.all([
    fetchJson(fetchImpl, `${dataBaseUrl}${worldFiles.regions}`, options.signal),
    fetchJson(fetchImpl, `${dataBaseUrl}${worldFiles.airports}`, options.signal),
    fetchJson(fetchImpl, `${dataBaseUrl}${worldFiles.bridges}`, options.signal),
    fetchJson(fetchImpl, `${dataBaseUrl}${worldFiles.affinities}`, options.signal),
    fetchJson(fetchImpl, `${dataBaseUrl}${worldFiles.timeline}`, options.signal),
    fetchJson(fetchImpl, `${dataBaseUrl}${worldFiles.manufacturers}`, options.signal),
    fetchJson(fetchImpl, `${dataBaseUrl}${worldFiles.aircraftModels}`, options.signal),
    fetchJson(fetchImpl, `${dataBaseUrl}${scenarioFiles.scenario}`, options.signal),
    fetchJson(fetchImpl, `${dataBaseUrl}${scenarioFiles.airlines}`, options.signal),
    fetchJson(fetchImpl, `${dataBaseUrl}${scenarioFiles.flightEdges}`, options.signal),
    fetchJson(fetchImpl, `${dataBaseUrl}${scenarioFiles.flightCabins}`, options.signal),
    fetchJson(fetchImpl, `${dataBaseUrl}${scenarioFiles.brandMemories}`, options.signal),
  ]);
  if (isAborted(options.signal)) {
    return { ok: false, message: LOAD_FAILED_MESSAGE };
  }
  if (!regionsResult.ok) {
    return regionsResult;
  }
  if (!airportsResult.ok) {
    return airportsResult;
  }
  if (!bridgesResult.ok) {
    return bridgesResult;
  }
  if (!affinitiesResult.ok) {
    return affinitiesResult;
  }
  if (!timelineResult.ok) {
    return timelineResult;
  }
  if (!manufacturersResult.ok) {
    return manufacturersResult;
  }
  if (!aircraftModelsResult.ok) {
    return aircraftModelsResult;
  }
  if (!scenarioResult.ok) {
    return scenarioResult;
  }
  if (!airlinesResult.ok) {
    return airlinesResult;
  }
  if (!flightEdgesResult.ok) {
    return flightEdgesResult;
  }
  if (!flightCabinsResult.ok) {
    return flightCabinsResult;
  }
  if (!brandMemoriesResult.ok) {
    return brandMemoriesResult;
  }
  const rawFiles: RawDatasetFiles = {
    manifest: manifestJsonResult.value,
    world: {
      regions: regionsResult.value,
      airports: airportsResult.value,
      bridges: bridgesResult.value,
      affinities: affinitiesResult.value,
      timeline: timelineResult.value,
      manufacturers: manufacturersResult.value,
      aircraftModels: aircraftModelsResult.value,
    },
    scenario: {
      scenario: scenarioResult.value,
      airlines: airlinesResult.value,
      flightEdges: flightEdgesResult.value,
      flightCabins: flightCabinsResult.value,
      brandMemories: brandMemoriesResult.value,
    },
  };
  return parseWorldDataset(rawFiles, targetScenarioId);
}
