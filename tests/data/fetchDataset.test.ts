import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScenarioSeed, WorldSeed } from '@/engine';
import {
  TABULAR_SCHEMA_VERSION,
  decodeManifest,
  decodeScenarioSeed,
  decodeTable,
  decodeWorldSeed,
  encodeScenarioSeed,
  encodeTable,
  encodeWorldSeed,
  fetchWorldDataset,
  parseWorldDataset,
  type DatasetManifest,
  type EncodedScenarioSingleton,
  type FetchLike,
} from '@/data';

interface DatasetFixture {
  readonly manifest: DatasetManifest;
  readonly altScenario: EncodedScenarioSingleton;
  readonly urlMap: ReadonlyMap<string, unknown>;
}

function createFixture(basePrefix = '/AirlineManager/data/'): DatasetFixture {
  const manifest: DatasetManifest = {
    schemaVersion: 1,
    datasetVersion: 'world-test-2026.1',
    asOf: '2026-12',
    baseYear: 2026,
    defaultScenarioId: 'default',
    attributions: [
      {
        id: 'attr-1',
        title: 'Test Source',
        source: 'Test',
        license: 'MIT',
        summary: 'Unit test dataset.',
      },
    ],
    worldFiles: {
      regions: 'world/regions.json',
      airports: 'world/airports.json',
      bridges: 'world/bridges.json',
      affinities: 'world/affinities.json',
      timeline: 'world/timeline.json',
      manufacturers: 'world/manufacturers.json',
      aircraftModels: 'world/aircraft-models.json',
    },
    scenarios: {
      default: {
        scenario: 'scenarios/default/scenario.json',
        airlines: 'scenarios/default/airlines.json',
        flightEdges: 'scenarios/default/flight-edges.json',
        flightCabins: 'scenarios/default/flight-cabins.json',
        brandMemories: 'scenarios/default/brand-memories.json',
      },
      alt: {
        scenario: 'scenarios/alt/scenario.json',
        airlines: 'scenarios/alt/airlines.json',
        flightEdges: 'scenarios/alt/flight-edges.json',
        flightCabins: 'scenarios/alt/flight-cabins.json',
        brandMemories: 'scenarios/alt/brand-memories.json',
      },
    },
  };

  const worldSeed: WorldSeed = {
    datasetVersion: manifest.datasetVersion,
    asOf: manifest.asOf,
    baseYear: manifest.baseYear,
    regions: [
      {
        id: 'reg-a',
        name: 'Alpha',
        countryCode: 'US',
        lat: 40,
        lon: -74,
        population: 8_000_000,
        gdpPerCapita: 70_000,
        tourismAppeal: 0.8,
        businessIndex: 0.9,
        seasonalityBase: 1,
        seasonalityProfile: 'auto',
        landmassId: 'north-america',
        languageGroup: 'english',
      },
      {
        id: 'reg-b',
        name: 'Beta',
        countryCode: 'GB',
        lat: 51.5,
        lon: -0.1,
        population: 9_000_000,
        gdpPerCapita: 55_000,
        tourismAppeal: 0.85,
        businessIndex: 0.88,
        seasonalityBase: 1,
        seasonalityProfile: 'auto',
        landmassId: 'great-britain',
        languageGroup: 'english',
      },
    ],
    airports: [
      {
        id: 'apt-a',
        iata: 'AAA',
        icao: 'KAAA',
        name: 'Alpha Intl',
        city: 'Alpha',
        countryCode: 'US',
        lat: 40,
        lon: -74,
        elevationFt: 10,
        maxRunwayFt: 12_000,
        displayTier: 1,
        active: true,
        minConnectionMinutes: 60,
        transferFrictionMinutes: 10,
        openedYear: 1950,
        closedYear: null,
      },
      {
        id: 'apt-b',
        iata: 'BBB',
        icao: 'EGBB',
        name: 'Beta Intl',
        city: 'Beta',
        countryCode: 'GB',
        lat: 51.5,
        lon: -0.1,
        elevationFt: 50,
        maxRunwayFt: 11_000,
        displayTier: 1,
        active: true,
        minConnectionMinutes: 50,
        transferFrictionMinutes: 8,
        openedYear: 1960,
        closedYear: null,
      },
    ],
    bridges: [
      {
        regionId: 'reg-a',
        airportId: 'apt-a',
        travelMinutes: 30,
        transitCost: 15,
        accessType: 'rail',
      },
      {
        regionId: 'reg-b',
        airportId: 'apt-b',
        travelMinutes: 25,
        transitCost: 12,
        accessType: 'urban',
      },
    ],
    affinities: [],
    timeline: [],
    manufacturers: [
      { id: 'airbus', name: 'Airbus', countryCode: 'FR', foundedYear: 1970, closedYear: null },
    ],
    aircraftModels: [
      {
        id: 'a320neo',
        manufacturerId: 'airbus',
        family: 'A320neo',
        name: 'Airbus A320neo',
        role: 'passenger',
        launchYear: 2016,
        endOfProductionYear: null,
        cruiseSpeedKts: 447,
        rangeKm: 6300,
        minRunwayFt: 6800,
        certifications: ['EASA', 'FAA'],
        cabinLengthIn: 1080,
        cabinWidthIn: 126,
        aisleCount: 1,
        aisleWidthIn: 18,
        galleyLavLengthIn: 180,
        maxExitLimit: 194,
        bellyCargoTons: 16.5,
        totalCargoTons: 16.5,
        listPrice: 110_600_000,
        fuelBurnPerHour: 2400,
        baseMaintenancePerTurn: 180_000,
        baseMaintenancePerFlightHour: 620,
        expectedLifespanTurns: 300,
        baseLeadTurns: 6,
        monthlyProductionRate: 12,
      },
    ],
  };

  const defaultScenarioSeed: ScenarioSeed = {
    id: 'default',
    name: 'Default',
    startYear: 2026,
    startMonthIndex: 11,
    playerAirlineId: 'meridian',
    eraConfig: { maxStops: 1 },
    alliances: [],
    previewBaseline: { cash: 10_000, profitLoss: 0, debt: 0, cargoTons: 0 },
    airlines: [{ id: 'meridian', name: 'Meridian', iataCode: 'MR', colorHex: 0x0055ff }],
    flightEdges: [
      {
        id: 'e1',
        airlineId: 'meridian',
        originAirportId: 'apt-a',
        destinationAirportId: 'apt-b',
        frequencyPerTurn: 10,
        flightMinutes: 400,
        reliability: 0.95,
        groundQuality: 0.8,
        cabins: [{ cabin: 'economy', seatsOffered: 180, fare: 500, quality: 0.7 }],
      },
    ],
    brandMemories: [],
  };

  const altScenarioSeed: ScenarioSeed = {
    ...defaultScenarioSeed,
    id: 'alt',
    name: 'Alternate',
    startYear: 2027,
  };

  const encodedWorld = encodeWorldSeed(worldSeed);
  const encodedDefault = encodeScenarioSeed(defaultScenarioSeed);
  const encodedAlt = encodeScenarioSeed(altScenarioSeed);
  if (!encodedWorld.ok || !encodedDefault.ok || !encodedAlt.ok) {
    throw new Error('Fixture encoding failed.');
  }

  const urlMap = new Map<string, unknown>([
    [`${basePrefix}manifest.json`, manifest],
    [`${basePrefix}world/regions.json`, encodedWorld.value.regions],
    [`${basePrefix}world/airports.json`, encodedWorld.value.airports],
    [`${basePrefix}world/bridges.json`, encodedWorld.value.bridges],
    [`${basePrefix}world/affinities.json`, encodedWorld.value.affinities],
    [`${basePrefix}world/timeline.json`, encodedWorld.value.timeline],
    [`${basePrefix}world/manufacturers.json`, encodedWorld.value.manufacturers],
    [`${basePrefix}world/aircraft-models.json`, encodedWorld.value.aircraftModels],
    [`${basePrefix}scenarios/default/scenario.json`, encodedDefault.value.scenario],
    [`${basePrefix}scenarios/default/airlines.json`, encodedDefault.value.airlines],
    [`${basePrefix}scenarios/default/flight-edges.json`, encodedDefault.value.flightEdges],
    [`${basePrefix}scenarios/default/flight-cabins.json`, encodedDefault.value.flightCabins],
    [`${basePrefix}scenarios/default/brand-memories.json`, encodedDefault.value.brandMemories],
    [`${basePrefix}scenarios/alt/scenario.json`, encodedAlt.value.scenario],
    [`${basePrefix}scenarios/alt/airlines.json`, encodedAlt.value.airlines],
    [`${basePrefix}scenarios/alt/flight-edges.json`, encodedAlt.value.flightEdges],
    [`${basePrefix}scenarios/alt/flight-cabins.json`, encodedAlt.value.flightCabins],
    [`${basePrefix}scenarios/alt/brand-memories.json`, encodedAlt.value.brandMemories],
  ]);

  return {
    manifest,
    altScenario: encodedAlt.value.scenario,
    urlMap,
  };
}

function createJsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createFetchMock(
  urlMap: ReadonlyMap<string, unknown>,
  override?: (url: string) => Response | Promise<Response> | undefined,
): { readonly fetchFn: FetchLike; readonly calls: readonly string[] } {
  const calls: string[] = [];
  const fetchFn: FetchLike = async (input) => {
    calls.push(input);
    const overridden = override?.(input);
    if (overridden !== undefined) {
      return await overridden;
    }
    if (!urlMap.has(input)) {
      return new Response('Not Found', { status: 404 });
    }
    return createJsonResponse(urlMap.get(input));
  };
  return { fetchFn, calls };
}

function assertCalmMessage(message: string): void {
  expect(message.length).toBeGreaterThan(0);
  expect(message).not.toMatch(/https?:\/\//i);
  expect(message).not.toMatch(/manifest\.json|regions\.json|airports\.json/i);
  expect(message).not.toMatch(/Error:|stack|SyntaxError|TypeError|404|500|Zod/i);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('src/data barrel exports', () => {
  it('re-exports public codec, parser, and fetch APIs', () => {
    expect(TABULAR_SCHEMA_VERSION).toBe(1);
    expect(typeof encodeTable).toBe('function');
    expect(typeof decodeTable).toBe('function');
    expect(typeof decodeManifest).toBe('function');
    expect(typeof decodeWorldSeed).toBe('function');
    expect(typeof decodeScenarioSeed).toBe('function');
    expect(typeof encodeWorldSeed).toBe('function');
    expect(typeof encodeScenarioSeed).toBe('function');
    expect(typeof parseWorldDataset).toBe('function');
    expect(typeof fetchWorldDataset).toBe('function');
  });
});

describe('fetchWorldDataset', () => {
  it('loads default scenario in parallel after fetching manifest', async () => {
    const fixture = createFixture('/AirlineManager/data/');
    const { fetchFn, calls } = createFetchMock(fixture.urlMap);

    const result = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.manifest.defaultScenarioId).toBe('default');
    expect(result.value.worldSeed.regions).toHaveLength(2);
    expect(result.value.worldSeed.manufacturers).toHaveLength(1);
    expect(result.value.worldSeed.aircraftModels).toHaveLength(1);
    expect(result.value.scenarioSeed.id).toBe('default');
    expect(calls).toHaveLength(13);
    expect(calls[0]).toBe('/AirlineManager/data/manifest.json');
    expect(calls).toContain('/AirlineManager/data/world/regions.json');
    expect(calls).toContain('/AirlineManager/data/world/manufacturers.json');
    expect(calls).toContain('/AirlineManager/data/world/aircraft-models.json');
    expect(calls).toContain('/AirlineManager/data/scenarios/default/brand-memories.json');
  });

  it('loads an explicitly requested non-default scenario', async () => {
    const fixture = createFixture('/AirlineManager/data/');
    const { fetchFn, calls } = createFetchMock(fixture.urlMap);

    const result = await fetchWorldDataset({
      baseUrl: '/AirlineManager',
      scenarioId: 'alt',
      fetchFn,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.scenarioSeed.id).toBe('alt');
    expect(result.value.scenarioSeed.startYear).toBe(2027);
    expect(calls).toContain('/AirlineManager/data/scenarios/alt/scenario.json');
    expect(calls).not.toContain('/AirlineManager/data/scenarios/default/scenario.json');
  });

  it.each([
    { baseUrl: '/AirlineManager', expectedPrefix: '/AirlineManager/data/' },
    { baseUrl: '/AirlineManager/', expectedPrefix: '/AirlineManager/data/' },
    { baseUrl: '/AirlineManager///', expectedPrefix: '/AirlineManager/data/' },
    { baseUrl: '  /AirlineManager/  ', expectedPrefix: '/AirlineManager/data/' },
    { baseUrl: '', expectedPrefix: '/data/' },
    { baseUrl: '   ', expectedPrefix: '/data/' },
    { baseUrl: '/', expectedPrefix: '/data/' },
    { baseUrl: '///', expectedPrefix: '/data/' },
    { baseUrl: '.', expectedPrefix: './data/' },
    { baseUrl: './', expectedPrefix: './data/' },
    { baseUrl: './nested/app', expectedPrefix: './nested/app/data/' },
    { baseUrl: './nested/app/', expectedPrefix: './nested/app/data/' },
    {
      baseUrl: 'https://example.test/AirlineManager',
      expectedPrefix: 'https://example.test/AirlineManager/data/',
    },
  ])('normalizes baseUrl "$baseUrl" to "$expectedPrefix"', async ({ baseUrl, expectedPrefix }) => {
    const fixture = createFixture(expectedPrefix);
    const { fetchFn, calls } = createFetchMock(fixture.urlMap);

    const result = await fetchWorldDataset({ baseUrl, fetchFn });

    expect(result.ok).toBe(true);
    expect(calls[0]).toBe(`${expectedPrefix}manifest.json`);
  });

  it('uses global fetch when fetchFn is omitted and handles unavailable global fetch', async () => {
    const fixture = createFixture('/AirlineManager/data/');
    const { fetchFn } = createFetchMock(fixture.urlMap);
    vi.stubGlobal('fetch', fetchFn);

    const assignableCheck: FetchLike = fetch;
    expect(typeof assignableCheck).toBe('function');

    const okResult = await fetchWorldDataset({ baseUrl: '/AirlineManager/' });
    expect(okResult.ok).toBe(true);

    vi.stubGlobal('fetch', undefined);
    const unavailableResult = await fetchWorldDataset({ baseUrl: '/AirlineManager/' });
    expect(unavailableResult.ok).toBe(false);
    if (!unavailableResult.ok) {
      assertCalmMessage(unavailableResult.message);
    }
  });

  it('returns calm errors on manifest HTTP failure, network error, invalid JSON, and bad schema', async () => {
    const fixture = createFixture('/AirlineManager/data/');

    const http404 = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: createFetchMock(fixture.urlMap, (url) =>
        url.endsWith('manifest.json') ? new Response('missing', { status: 404 }) : undefined,
      ).fetchFn,
    });
    expect(http404.ok).toBe(false);
    if (!http404.ok) {
      assertCalmMessage(http404.message);
    }

    const http500 = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: createFetchMock(fixture.urlMap, (url) =>
        url.endsWith('manifest.json') ? new Response('boom', { status: 500 }) : undefined,
      ).fetchFn,
    });
    expect(http500.ok).toBe(false);
    if (!http500.ok) {
      assertCalmMessage(http500.message);
    }

    const networkReject = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: createFetchMock(fixture.urlMap, (url) =>
        url.endsWith('manifest.json') ? Promise.reject(new Error('Network Error')) : undefined,
      ).fetchFn,
    });
    expect(networkReject.ok).toBe(false);
    if (!networkReject.ok) {
      assertCalmMessage(networkReject.message);
    }

    const badJson = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: createFetchMock(fixture.urlMap, (url) =>
        url.endsWith('manifest.json') ? new Response('{not json', { status: 200 }) : undefined,
      ).fetchFn,
    });
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) {
      assertCalmMessage(badJson.message);
    }

    const badSchema = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: createFetchMock(fixture.urlMap, (url) =>
        url.endsWith('manifest.json') ? createJsonResponse({ schemaVersion: 99 }) : undefined,
      ).fetchFn,
    });
    expect(badSchema.ok).toBe(false);
    if (!badSchema.ok) {
      assertCalmMessage(badSchema.message);
    }
  });

  it.each(['unknown', '', '__proto__', 'prototype', 'toString', 'constructor', 'valueOf'])(
    'rejects scenarioId "%s" without fetching world or scenario tables',
    async (scenarioId) => {
      const fixture = createFixture('/AirlineManager/data/');
      const { fetchFn, calls } = createFetchMock(fixture.urlMap);

      const result = await fetchWorldDataset({
        baseUrl: '/AirlineManager/',
        scenarioId,
        fetchFn,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        assertCalmMessage(result.message);
      }
      expect(calls).toEqual(['/AirlineManager/data/manifest.json']);
    },
  );

  it.each([
    'world/regions.json',
    'world/airports.json',
    'world/bridges.json',
    'world/affinities.json',
    'world/timeline.json',
    'world/manufacturers.json',
    'world/aircraft-models.json',
    'scenarios/default/scenario.json',
    'scenarios/default/airlines.json',
    'scenarios/default/flight-edges.json',
    'scenarios/default/flight-cabins.json',
    'scenarios/default/brand-memories.json',
  ])('returns calm errors when %s fails HTTP, network, or JSON parsing', async (relativePath) => {
    const fixture = createFixture('/AirlineManager/data/');

    const httpResult = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: createFetchMock(fixture.urlMap, (url) =>
        url.endsWith(relativePath) ? new Response('fail', { status: 500 }) : undefined,
      ).fetchFn,
    });
    expect(httpResult.ok).toBe(false);
    if (!httpResult.ok) {
      assertCalmMessage(httpResult.message);
    }

    const rejectResult = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: createFetchMock(fixture.urlMap, (url) =>
        url.endsWith(relativePath) ? Promise.reject(new Error('socket hang up')) : undefined,
      ).fetchFn,
    });
    expect(rejectResult.ok).toBe(false);
    if (!rejectResult.ok) {
      assertCalmMessage(rejectResult.message);
    }

    const jsonResult = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: createFetchMock(fixture.urlMap, (url) =>
        url.endsWith(relativePath) ? new Response('broken-json', { status: 200 }) : undefined,
      ).fetchFn,
    });
    expect(jsonResult.ok).toBe(false);
    if (!jsonResult.ok) {
      assertCalmMessage(jsonResult.message);
    }
  });

  it('propagates cross-table integrity failures calmly via parseWorldDataset', async () => {
    const fixture = createFixture('/AirlineManager/data/');
    const { fetchFn } = createFetchMock(fixture.urlMap, (url) => {
      if (url.endsWith('world/bridges.json')) {
        return createJsonResponse({
          schemaVersion: 1,
          table: 'bridges',
          columns: ['regionId', 'airportId', 'travelMinutes', 'transitCost', 'accessType'],
          rows: [['missing-region', 'apt-a', 20, 10, 'rail']],
        });
      }
      return undefined;
    });

    const result = await fetchWorldDataset({ baseUrl: '/AirlineManager/', fetchFn });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      assertCalmMessage(result.message);
    }
  });

  it('forwards AbortSignal, rejects already-aborted signal immediately, and stops after manifest abort', async () => {
    const fixture = createFixture('/AirlineManager/data/');
    const abortedController = new AbortController();
    abortedController.abort();
    const { fetchFn: unusedFetch, calls: abortedCalls } = createFetchMock(fixture.urlMap);

    const earlyAbort = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: unusedFetch,
      signal: abortedController.signal,
    });
    expect(earlyAbort.ok).toBe(false);
    if (!earlyAbort.ok) {
      assertCalmMessage(earlyAbort.message);
    }
    expect(abortedCalls).toHaveLength(0);

    const liveController = new AbortController();
    const seenSignals: (AbortSignal | undefined)[] = [];
    const forwardingFetch: FetchLike = (input, init) => {
      seenSignals.push(init?.signal);
      if (!fixture.urlMap.has(input)) {
        return Promise.resolve(new Response('Not Found', { status: 404 }));
      }
      return Promise.resolve(createJsonResponse(fixture.urlMap.get(input)));
    };

    const okResult = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: forwardingFetch,
      signal: liveController.signal,
    });
    expect(okResult.ok).toBe(true);
    expect(seenSignals).toHaveLength(13);
    for (const signal of seenSignals) {
      expect(signal).toBe(liveController.signal);
    }

    const midController = new AbortController();
    const midCalls: string[] = [];
    const midAbortFetch: FetchLike = (input) => {
      midCalls.push(input);
      if (input.endsWith('manifest.json')) {
        midController.abort();
      }
      return Promise.resolve(createJsonResponse(fixture.urlMap.get(input)));
    };
    const midAbortResult = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: midAbortFetch,
      signal: midController.signal,
    });
    expect(midAbortResult.ok).toBe(false);
    if (!midAbortResult.ok) {
      assertCalmMessage(midAbortResult.message);
    }
    expect(midCalls).toEqual(['/AirlineManager/data/manifest.json']);
  });

  it('dispatches all 12 world and scenario fetches concurrently only after manifest resolves', async () => {
    const fixture = createFixture('/AirlineManager/data/');
    const pendingResolvers: (() => void)[] = [];
    const calls: string[] = [];
    let releaseManifest: (() => void) | undefined;

    const deferredFetch: FetchLike = (input) => {
      calls.push(input);
      if (input.endsWith('manifest.json')) {
        return new Promise<Response>((resolve) => {
          releaseManifest = () => {
            resolve(createJsonResponse(fixture.urlMap.get(input)));
          };
        });
      }
      return new Promise<Response>((resolve) => {
        pendingResolvers.push(() => {
          resolve(createJsonResponse(fixture.urlMap.get(input)));
        });
      });
    };

    const resultPromise = fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: deferredFetch,
    });

    expect(calls).toEqual(['/AirlineManager/data/manifest.json']);
    expect(pendingResolvers).toHaveLength(0);
    expect(releaseManifest).toBeDefined();
    releaseManifest?.();

    await vi.waitFor(() => {
      expect(pendingResolvers).toHaveLength(12);
    });
    expect(calls).toHaveLength(13);

    for (const resolve of pendingResolvers) {
      resolve();
    }

    const result = await resultPromise;
    expect(result.ok).toBe(true);
  });

  it('returns calm error when signal aborts during the parallel table fetches', async () => {
    const fixture = createFixture('/AirlineManager/data/');
    const controller = new AbortController();

    const abortDuringParallelFetch: FetchLike = (input) => {
      if (input.endsWith('world/airports.json')) {
        controller.abort();
      }
      return Promise.resolve(createJsonResponse(fixture.urlMap.get(input)));
    };

    const result = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: abortDuringParallelFetch,
      signal: controller.signal,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      assertCalmMessage(result.message);
    }
  });

  it('catches synchronous throws from fetchFn and invokes fetchFn with undefined this', async () => {
    const fixture = createFixture('/AirlineManager/data/');
    const throwingFetch: FetchLike = () => {
      throw new TypeError('sync transport error');
    };

    const syncErrorResult = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: throwingFetch,
    });
    expect(syncErrorResult.ok).toBe(false);
    if (!syncErrorResult.ok) {
      assertCalmMessage(syncErrorResult.message);
    }

    const observedThis: unknown[] = [];
    const receiverCheckingFetch: FetchLike = function (this: unknown, input) {
      observedThis.push(this);
      return Promise.resolve(createJsonResponse(fixture.urlMap.get(input)));
    };

    const okResult = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      fetchFn: receiverCheckingFetch,
    });
    expect(okResult.ok).toBe(true);
    expect(observedThis).toHaveLength(13);
    for (const receiver of observedThis) {
      expect(receiver).toBeUndefined();
    }
  });

  it('rejects non-object JSON payloads, unsafe manifest paths, and mismatched scenario ids calmly', async () => {
    const fixture = createFixture('/AirlineManager/data/');

    for (const primitivePayload of [null, 42, 'text', []]) {
      const primitiveManifestResult = await fetchWorldDataset({
        baseUrl: '/AirlineManager/',
        fetchFn: createFetchMock(fixture.urlMap, (url) =>
          url.endsWith('manifest.json') ? createJsonResponse(primitivePayload) : undefined,
        ).fetchFn,
      });
      expect(primitiveManifestResult.ok).toBe(false);
      if (!primitiveManifestResult.ok) {
        assertCalmMessage(primitiveManifestResult.message);
      }
    }

    for (const unsafePath of [
      '../escape.json',
      'https://evil.test/regions.json',
      'data/world/regions.json',
    ]) {
      const unsafeManifest: DatasetManifest = {
        ...fixture.manifest,
        worldFiles: {
          ...fixture.manifest.worldFiles,
          regions: unsafePath,
        },
      };
      const { fetchFn, calls } = createFetchMock(fixture.urlMap, (url) =>
        url.endsWith('manifest.json') ? createJsonResponse(unsafeManifest) : undefined,
      );
      const unsafeResult = await fetchWorldDataset({ baseUrl: '/AirlineManager/', fetchFn });
      expect(unsafeResult.ok).toBe(false);
      if (!unsafeResult.ok) {
        assertCalmMessage(unsafeResult.message);
      }
      expect(calls).toEqual(['/AirlineManager/data/manifest.json']);
    }

    const mismatchedScenarioResult = await fetchWorldDataset({
      baseUrl: '/AirlineManager/',
      scenarioId: 'alt',
      fetchFn: createFetchMock(fixture.urlMap, (url) =>
        url.endsWith('scenarios/alt/scenario.json')
          ? createJsonResponse({ ...fixture.altScenario, id: 'default' })
          : undefined,
      ).fetchFn,
    });
    expect(mismatchedScenarioResult.ok).toBe(false);
    if (!mismatchedScenarioResult.ok) {
      assertCalmMessage(mismatchedScenarioResult.message);
    }
  });
});
