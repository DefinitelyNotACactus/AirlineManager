import { describe, expect, it } from 'vitest';
import { EMPTY_WORLD_DELTA, resolveEffectiveWorld } from '@/engine';
import type { ScenarioSeed, TimelineEvent, WorldSeed } from '@/engine';
import {
  decodeManifest,
  decodeScenarioSeed,
  decodeWorldSeed,
  encodeScenarioSeed,
  encodeWorldSeed,
  type DatasetManifest,
  type RawScenarioFiles,
  type RawWorldFiles,
} from '@/data/codecs';
import type { TabularFile } from '@/data/tabular';

function createValidManifest(): DatasetManifest {
  return {
    schemaVersion: 1,
    datasetVersion: 'world-test-2026.1',
    asOf: '2026-12',
    baseYear: 2026,
    defaultScenarioId: 'default',
    attributions: [
      {
        id: 'attr-1',
        title: 'Test Data',
        source: 'Fixture',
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
    },
  };
}

function createValidWorldSeed(): WorldSeed {
  return {
    datasetVersion: 'world-test-2026.1',
    asOf: '2026-12',
    baseYear: 2026,
    regions: [
      {
        id: 'reg-par',
        name: 'Paris',
        countryCode: 'FR',
        lat: 48.8566,
        lon: 2.3522,
        population: 12_000_000,
        gdpPerCapita: 52_000,
        tourismAppeal: 0.9,
        businessIndex: 0.85,
        seasonalityBase: 1,
        seasonalityProfile: 'auto',
        landmassId: 'eurasia',
        languageGroup: 'french',
      },
      {
        id: 'reg-lon',
        name: 'London',
        countryCode: 'GB',
        lat: 51.5072,
        lon: -0.1276,
        population: 14_000_000,
        gdpPerCapita: 58_000,
        tourismAppeal: 0.85,
        businessIndex: 0.95,
        seasonalityBase: 1,
        seasonalityProfile: 'auto',
        landmassId: 'great-britain',
        languageGroup: 'english',
      },
    ],
    airports: [
      {
        id: 'apt-lhr',
        iata: 'LHR',
        icao: 'EGLL',
        name: 'Heathrow',
        city: 'London',
        countryCode: 'GB',
        lat: 51.47,
        lon: -0.4543,
        elevationFt: 83,
        maxRunwayFt: 12_799,
        displayTier: 1,
        active: true,
        minConnectionMinutes: 60,
        transferFrictionMinutes: 12,
        openedYear: 1946,
        closedYear: null,
      },
      {
        id: 'apt-cdg',
        iata: 'CDG',
        icao: 'LFPG',
        name: 'Charles de Gaulle',
        city: 'Paris',
        countryCode: 'FR',
        lat: 49.0097,
        lon: 2.5479,
        elevationFt: 392,
        maxRunwayFt: 13_829,
        displayTier: 1,
        active: true,
        minConnectionMinutes: 55,
        transferFrictionMinutes: 10,
        openedYear: 1974,
        closedYear: null,
      },
    ],
    bridges: [
      {
        regionId: 'reg-par',
        airportId: 'apt-cdg',
        travelMinutes: 35,
        transitCost: 14,
        accessType: 'rail',
      },
      {
        regionId: 'reg-lon',
        airportId: 'apt-lhr',
        travelMinutes: 25,
        transitCost: 22,
        accessType: null,
      },
    ],
    affinities: [
      {
        regionAId: 'reg-lon',
        regionBId: 'reg-par',
        affinityMultiplier: 1.4,
        railCompetitionFactor: 0.7,
        oneWayShareOverride: null,
      },
    ],
    timeline: [
      {
        id: 'ev-rwy',
        year: 2027,
        monthIndex: 2,
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'maxRunwayFt',
        op: 'floor',
        value: 13_000,
      },
      {
        id: 'ev-pop',
        year: 2027,
        monthIndex: 0,
        targetType: 'region',
        targetId: 'reg-lon',
        field: 'population',
        op: 'mul',
        value: 1.02,
      },
    ],
    manufacturers: [
      { id: 'boeing', name: 'Boeing', countryCode: 'US', foundedYear: 1916, closedYear: null },
      { id: 'airbus', name: 'Airbus', countryCode: 'FR', foundedYear: 1970, closedYear: null },
    ],
    aircraftModels: [
      {
        id: 'b777f',
        manufacturerId: 'boeing',
        family: '777',
        name: 'Boeing 777F',
        role: 'freighter',
        launchYear: 2009,
        endOfProductionYear: null,
        cruiseSpeedKts: 484,
        rangeKm: 9200,
        minRunwayFt: 9800,
        certifications: ['FAA', 'EASA'],
        cabinLengthIn: 0,
        cabinWidthIn: 0,
        aisleCount: 0,
        aisleWidthIn: 0,
        galleyLavLengthIn: 0,
        maxExitLimit: 0,
        bellyCargoTons: 0,
        totalCargoTons: 102,
        listPrice: 352_300_000,
        fuelBurnPerHour: 6800,
        baseMaintenancePerTurn: 420_000,
        baseMaintenancePerFlightHour: 1450,
        expectedLifespanTurns: 360,
        baseLeadTurns: 10,
        monthlyProductionRate: 3,
      },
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
        certifications: ['FAA', 'CAAC', 'EASA'],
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
}

function createValidScenarioSeed(): ScenarioSeed {
  return {
    id: 'default',
    name: 'Default 2026',
    startYear: 2026,
    startMonthIndex: 11,
    playerAirlineId: 'meridian',
    eraConfig: {
      maxStops: 1,
      ultraRemoteDistanceKm: 9000,
      maxCircuityRatio: 1.6,
      maxElapsedTimeRatio: 2.5,
      otaAwarenessFloorBudget: 0.5,
      otaAwarenessFloorLeisure: 0.25,
      hsrMaxDistanceKm: 800,
      hsrCompetitiveness: 0.45,
      minShareCutoff: 0.005,
      maxSpilloverIterations: 10,
      spilloverResidualThreshold: 0.01,
    },
    alliances: [{ id: 'alliance-one', airlineIds: ['meridian', 'atlas'] }],
    previewBaseline: { cash: 100_000, profitLoss: 5000, debt: 20_000, cargoTons: 120 },
    airlines: [
      { id: 'meridian', name: 'Meridian Air', iataCode: 'MR', colorHex: 0x0f8cff },
      { id: 'atlas', name: 'Atlas Wings', iataCode: 'AT', colorHex: 0x1122aa },
    ],
    flightEdges: [
      {
        id: 'edge-2',
        airlineId: 'atlas',
        originAirportId: 'apt-cdg',
        destinationAirportId: 'apt-lhr',
        frequencyPerTurn: 30,
        flightMinutes: 75,
        reliability: 0.94,
        groundQuality: 0.8,
        cabins: [
          { cabin: 'business', seatsOffered: 24, fare: 410, quality: 0.85 },
          { cabin: 'economy', seatsOffered: 140, fare: 120, quality: 0.65 },
        ],
      },
      {
        id: 'edge-1',
        airlineId: 'meridian',
        originAirportId: 'apt-lhr',
        destinationAirportId: 'apt-cdg',
        frequencyPerTurn: 45,
        flightMinutes: 70,
        reliability: 0.96,
        groundQuality: 0.82,
        cabins: [
          { cabin: 'first', seatsOffered: 8, fare: 950, quality: 0.95 },
          { cabin: 'premium_economy', seatsOffered: 24, fare: 280, quality: 0.78 },
          { cabin: 'economy', seatsOffered: 150, fare: 110, quality: 0.66 },
          { cabin: 'business', seatsOffered: 32, fare: 430, quality: 0.88 },
        ],
      },
    ],
    brandMemories: [
      {
        airlineId: 'meridian',
        regionId: 'reg-lon',
        awareness: 0.9,
        reputation: 0.85,
        ffpLockIn: 0.5,
      },
      {
        airlineId: 'atlas',
        regionId: 'reg-par',
        awareness: 0.8,
        reputation: 0.75,
        ffpLockIn: 0.4,
      },
    ],
  };
}

function replaceRow(
  table: TabularFile,
  rowIndex: number,
  columnName: string,
  value: unknown,
): TabularFile {
  const colIndex = table.columns.indexOf(columnName);
  const rows = table.rows.map((row, idx) =>
    idx === rowIndex ? row.map((cell, cIdx) => (cIdx === colIndex ? value : cell)) : [...row],
  );
  return { ...table, rows };
}

function appendRow(table: TabularFile, row: readonly unknown[]): TabularFile {
  return { ...table, rows: [...table.rows, [...row]] };
}

function createEncodedWorld(): RawWorldFiles {
  const encoded = encodeWorldSeed(createValidWorldSeed());
  if (!encoded.ok) {
    throw new Error(encoded.message);
  }
  return encoded.value;
}

function createEncodedScenario(): RawScenarioFiles {
  const encoded = encodeScenarioSeed(createValidScenarioSeed());
  if (!encoded.ok) {
    throw new Error(encoded.message);
  }
  return encoded.value;
}

function buildTimelineRow(
  overrides: Partial<{
    id: string;
    year: number;
    monthIndex: number;
    targetType: string;
    targetId: string;
    field: string;
    op: string;
    value: unknown;
  }>,
): readonly unknown[] {
  return [
    overrides.id ?? 'ev-test',
    overrides.year ?? 2027,
    overrides.monthIndex ?? 1,
    overrides.targetType ?? 'region',
    overrides.targetId ?? 'reg-lon',
    overrides.field ?? 'population',
    overrides.op ?? 'mul',
    overrides.value === undefined ? 1.05 : overrides.value,
  ];
}

describe('manifest codec', () => {
  it('decodes a valid manifest', () => {
    const manifest = createValidManifest();
    expect(decodeManifest(manifest)).toEqual({ ok: true, value: manifest });
  });

  it('rejects invalid relative paths, URI schemes, data/ prefix, empty scenarios, and missing defaultScenarioId', () => {
    const invalidPaths = [
      '',
      '  ',
      ' world/regions.json',
      '/world/regions.json',
      './world/regions.json',
      '../world/regions.json',
      'world/../regions.json',
      'world\\regions.json',
      'world//regions.json',
      'world/regions.json/',
      'data/world/regions.json',
      'data',
      'https://example.com/regions.json',
      'http:regions.json',
      'file:///etc/passwd',
      'data:application/json,{}',
      'world/./regions.json',
      'world:regions.json',
      'world/regions.json?v=1',
      'world/regions.json#frag',
    ];
    for (const badPath of invalidPaths) {
      const manifest = createValidManifest();
      const result = decodeManifest({
        ...manifest,
        worldFiles: { ...manifest.worldFiles, regions: badPath },
      });
      expect(result.ok).toBe(false);
    }

    const base = createValidManifest();
    expect(decodeManifest({ ...base, scenarios: {} }).ok).toBe(false);
    expect(decodeManifest({ ...base, scenarios: null }).ok).toBe(false);
    expect(decodeManifest({ ...base, defaultScenarioId: 'missing' }).ok).toBe(false);
    expect(decodeManifest({ ...base, defaultScenarioId: 'toString' }).ok).toBe(false);
    expect(
      decodeManifest({
        ...base,
        scenarios: { 'bad id!': base.scenarios['default'] },
      }).ok,
    ).toBe(false);
    for (const forbidden of ['__proto__', 'constructor', 'prototype']) {
      const forbiddenScenarios: unknown = JSON.parse(
        `{"${forbidden}":${JSON.stringify(base.scenarios['default'])},"default":${JSON.stringify(base.scenarios['default'])}}`,
      );
      expect(
        decodeManifest({
          ...base,
          scenarios: forbiddenScenarios,
        }).ok,
      ).toBe(false);
    }
    const protoRootManifest: unknown = JSON.parse(
      `{"__proto__":{"polluted":true},${JSON.stringify(base).slice(1)}`,
    );
    expect(decodeManifest(protoRootManifest).ok).toBe(false);
    expect(decodeManifest(Object.create(base)).ok).toBe(false);
  });
});

describe('world seed codec', () => {
  it('round-trips world seed with deterministic primary-key sorting', () => {
    const seed = createValidWorldSeed();
    const encoded = encodeWorldSeed(seed);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) {
      return;
    }
    expect(encoded.value.regions.rows.map((r) => r[0])).toEqual(['reg-lon', 'reg-par']);
    expect(encoded.value.airports.rows.map((r) => r[0])).toEqual(['apt-cdg', 'apt-lhr']);
    expect(encoded.value.bridges.rows.map((r) => `${String(r[0])}|${String(r[1])}`)).toEqual([
      'reg-lon|apt-lhr',
      'reg-par|apt-cdg',
    ]);
    expect(encoded.value.timeline.rows.map((r) => r[0])).toEqual(['ev-pop', 'ev-rwy']);
    expect(encoded.value.manufacturers.rows.map((r) => r[0])).toEqual(['airbus', 'boeing']);
    expect(encoded.value.aircraftModels.rows.map((r) => r[0])).toEqual(['a320neo', 'b777f']);
    expect(encoded.value.aircraftModels.rows[0]?.[10]).toBe('CAAC|EASA|FAA');
    expect(encoded.value.aircraftModels.rows[1]?.[10]).toBe('EASA|FAA');

    const decoded = decodeWorldSeed(encoded.value, {
      datasetVersion: seed.datasetVersion,
      asOf: seed.asOf,
      baseYear: seed.baseYear,
    });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.value.regions.map((r) => r.id)).toEqual(['reg-lon', 'reg-par']);
    expect(decoded.value.timeline.map((e) => e.id)).toEqual(['ev-pop', 'ev-rwy']);
    expect(decoded.value.manufacturers.map((m) => m.id)).toEqual(['airbus', 'boeing']);
    expect(decoded.value.aircraftModels.map((m) => m.id)).toEqual(['a320neo', 'b777f']);
    expect(decoded.value.aircraftModels[0]?.certifications).toEqual(['CAAC', 'EASA', 'FAA']);
    expect(decoded.value.aircraftModels[1]?.certifications).toEqual(['EASA', 'FAA']);
  });

  it('supports every valid R4 timeline matrix combination', () => {
    const baseSeed = createValidWorldSeed();
    const events: readonly TimelineEvent[] = [
      {
        id: 't1',
        year: 2027,
        monthIndex: 0,
        targetType: 'region',
        targetId: 'reg-lon',
        field: 'population',
        op: 'mul',
        value: 1.1,
      },
      {
        id: 't2',
        year: 2027,
        monthIndex: 0,
        targetType: 'region',
        targetId: 'reg-lon',
        field: 'gdpPerCapita',
        op: 'add',
        value: 500,
      },
      {
        id: 't3',
        year: 2027,
        monthIndex: 0,
        targetType: 'region',
        targetId: 'reg-lon',
        field: 'tourismAppeal',
        op: 'mul',
        value: 0,
      },
      {
        id: 't4',
        year: 2027,
        monthIndex: 0,
        targetType: 'region',
        targetId: 'reg-lon',
        field: 'businessIndex',
        op: 'add',
        value: -0.1,
      },
      {
        id: 't5',
        year: 2027,
        monthIndex: 1,
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'maxRunwayFt',
        op: 'floor',
        value: 13_500,
      },
      {
        id: 't6',
        year: 2027,
        monthIndex: 1,
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'minConnectionMinutes',
        op: 'ceil',
        value: 45,
      },
      {
        id: 't7',
        year: 2027,
        monthIndex: 1,
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'transferFrictionMinutes',
        op: 'ceil',
        value: 0,
      },
      {
        id: 't8',
        year: 2027,
        monthIndex: 1,
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'active',
        op: 'lifecycle',
        value: false,
      },
      {
        id: 't9',
        year: 2027,
        monthIndex: 2,
        targetType: 'bridge',
        targetId: 'reg-lon|apt-lhr',
        field: 'travelMinutes',
        op: 'ceil',
        value: 20,
      },
      {
        id: 't10',
        year: 2027,
        monthIndex: 2,
        targetType: 'bridge',
        targetId: 'reg-lon|apt-lhr',
        field: 'transitCost',
        op: 'ceil',
        value: 0,
      },
      {
        id: 't11',
        year: 2027,
        monthIndex: 3,
        targetType: 'affinity',
        targetId: 'reg-lon|reg-par',
        field: 'affinityMultiplier',
        op: 'mul',
        value: 1.25,
      },
      {
        id: 't12',
        year: 2027,
        monthIndex: 3,
        targetType: 'affinity',
        targetId: 'reg-lon|reg-par',
        field: 'railCompetitionFactor',
        op: 'set',
        value: 0.5,
      },
      {
        id: 't13',
        year: 2027,
        monthIndex: 3,
        targetType: 'affinity',
        targetId: 'reg-lon|reg-par',
        field: 'oneWayShareOverride',
        op: 'set',
        value: null,
      },
    ];
    const encoded = encodeWorldSeed({ ...baseSeed, timeline: events });
    expect(encoded.ok).toBe(true);
  });

  it('rejects invalid timeline rows and dangling timeline targets', () => {
    const base = encodeWorldSeed(createValidWorldSeed());
    if (!base.ok) {
      throw new Error(base.message);
    }
    const meta = { datasetVersion: 'v1', asOf: '2026-12', baseYear: 2026 };
    const invalidRows: readonly (readonly unknown[])[] = [
      buildTimelineRow({ targetType: 'region', targetId: 'bad id' }),
      buildTimelineRow({ targetType: 'region', targetId: '__proto__' }),
      buildTimelineRow({ targetType: 'region', op: 'set' }),
      buildTimelineRow({ targetType: 'region', value: 'x' }),
      buildTimelineRow({ targetType: 'region', field: 'population', op: 'mul', value: 0 }),
      buildTimelineRow({ targetType: 'region', field: 'tourismAppeal', op: 'mul', value: -0.1 }),
      buildTimelineRow({ targetType: 'region', field: 'unknownField', op: 'mul', value: 1 }),
      buildTimelineRow({ targetType: 'region', targetId: 'reg-missing' }),
      buildTimelineRow({ targetType: 'airport', targetId: 'bad id' }),
      buildTimelineRow({
        targetType: 'airport',
        targetId: 'apt-missing',
        field: 'maxRunwayFt',
        op: 'floor',
        value: 9000,
      }),
      buildTimelineRow({
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'maxRunwayFt',
        op: 'ceil',
        value: 9000,
      }),
      buildTimelineRow({
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'maxRunwayFt',
        op: 'floor',
        value: 9000.5,
      }),
      buildTimelineRow({
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'minConnectionMinutes',
        op: 'floor',
        value: 45,
      }),
      buildTimelineRow({
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'minConnectionMinutes',
        op: 'ceil',
        value: 0,
      }),
      buildTimelineRow({
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'transferFrictionMinutes',
        op: 'ceil',
        value: -1,
      }),
      buildTimelineRow({
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'active',
        op: 'set',
        value: true,
      }),
      buildTimelineRow({
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'active',
        op: 'lifecycle',
        value: 1,
      }),
      buildTimelineRow({
        targetType: 'airport',
        targetId: 'apt-lhr',
        field: 'unknownField',
        op: 'ceil',
        value: 1,
      }),
      buildTimelineRow({
        targetType: 'bridge',
        targetId: 'invalid-composite',
        field: 'travelMinutes',
        op: 'ceil',
        value: 10,
      }),
      buildTimelineRow({
        targetType: 'bridge',
        targetId: '__proto__|apt-lhr',
        field: 'travelMinutes',
        op: 'ceil',
        value: 10,
      }),
      buildTimelineRow({
        targetType: 'bridge',
        targetId: 'reg-lon|apt-lhr',
        field: 'travelMinutes',
        op: 'mul',
        value: 2,
      }),
      buildTimelineRow({
        targetType: 'bridge',
        targetId: 'reg-lon|apt-lhr',
        field: 'travelMinutes',
        op: 'ceil',
        value: 0,
      }),
      buildTimelineRow({
        targetType: 'bridge',
        targetId: 'reg-lon|apt-lhr',
        field: 'transitCost',
        op: 'ceil',
        value: -1,
      }),
      buildTimelineRow({
        targetType: 'bridge',
        targetId: 'reg-lon|apt-lhr',
        field: 'unknownField',
        op: 'ceil',
        value: 1,
      }),
      buildTimelineRow({
        targetType: 'bridge',
        targetId: 'reg-lon|apt-cdg',
        field: 'travelMinutes',
        op: 'ceil',
        value: 10,
      }),
      buildTimelineRow({
        targetType: 'affinity',
        targetId: 'reg-par|reg-lon',
        field: 'affinityMultiplier',
        op: 'mul',
        value: 1.1,
      }),
      buildTimelineRow({
        targetType: 'affinity',
        targetId: 'reg-lon|reg-par',
        field: 'affinityMultiplier',
        op: 'mul',
        value: 0,
      }),
      buildTimelineRow({
        targetType: 'affinity',
        targetId: 'reg-lon|reg-par',
        field: 'railCompetitionFactor',
        op: 'mul',
        value: 0.5,
      }),
      buildTimelineRow({
        targetType: 'affinity',
        targetId: 'reg-lon|reg-par',
        field: 'railCompetitionFactor',
        op: 'set',
        value: 1.5,
      }),
      buildTimelineRow({
        targetType: 'affinity',
        targetId: 'reg-lon|reg-par',
        field: 'unknownField',
        op: 'set',
        value: null,
      }),
      buildTimelineRow({
        targetType: 'affinity',
        targetId: 'reg-a|reg-b',
        field: 'affinityMultiplier',
        op: 'mul',
        value: 1.1,
      }),
    ];
    for (const badRow of invalidRows) {
      const world: RawWorldFiles = {
        ...base.value,
        timeline: appendRow(base.value.timeline, badRow),
      };
      expect(decodeWorldSeed(world, meta).ok).toBe(false);
    }

    const dupTimeline: RawWorldFiles = {
      ...base.value,
      timeline: appendRow(
        base.value.timeline,
        buildTimelineRow({ id: 'ev-pop', year: 2027, monthIndex: 0 }),
      ),
    };
    expect(decodeWorldSeed(dupTimeline, meta).ok).toBe(false);
  });

  it('rejects duplicate PKs, bad years, bad codes, non-canonical affinities, and dangling FKs', () => {
    const base = encodeWorldSeed(createValidWorldSeed());
    if (!base.ok) {
      throw new Error(base.message);
    }
    const meta = { datasetVersion: 'v1', asOf: '2026-12', baseYear: 2026 };
    expect(decodeWorldSeed(base.value, { ...meta, datasetVersion: '  ' }).ok).toBe(false);

    const dupRegion: RawWorldFiles = {
      ...base.value,
      regions: appendRow(base.value.regions, base.value.regions.rows[0] ?? []),
    };
    expect(decodeWorldSeed(dupRegion, meta).ok).toBe(false);

    const dupAirport: RawWorldFiles = {
      ...base.value,
      airports: appendRow(base.value.airports, base.value.airports.rows[0] ?? []),
    };
    expect(decodeWorldSeed(dupAirport, meta).ok).toBe(false);

    const badYears: RawWorldFiles = {
      ...base.value,
      airports: replaceRow(
        replaceRow(base.value.airports, 0, 'openedYear', 2020),
        0,
        'closedYear',
        2019,
      ),
    };
    expect(decodeWorldSeed(badYears, meta).ok).toBe(false);

    const badIata: RawWorldFiles = {
      ...base.value,
      airports: replaceRow(base.value.airports, 0, 'iata', 'lh'),
    };
    expect(decodeWorldSeed(badIata, meta).ok).toBe(false);

    const badIcao: RawWorldFiles = {
      ...base.value,
      airports: replaceRow(base.value.airports, 0, 'icao', 'egll'),
    };
    expect(decodeWorldSeed(badIcao, meta).ok).toBe(false);

    const badCountry: RawWorldFiles = {
      ...base.value,
      regions: replaceRow(base.value.regions, 0, 'countryCode', 'gb'),
    };
    expect(decodeWorldSeed(badCountry, meta).ok).toBe(false);

    const badBridgeFk: RawWorldFiles = {
      ...base.value,
      bridges: replaceRow(base.value.bridges, 0, 'airportId', 'apt-missing'),
    };
    expect(decodeWorldSeed(badBridgeFk, meta).ok).toBe(false);

    const dupBridge: RawWorldFiles = {
      ...base.value,
      bridges: appendRow(base.value.bridges, base.value.bridges.rows[0] ?? []),
    };
    expect(decodeWorldSeed(dupBridge, meta).ok).toBe(false);

    const reversedAffinity: RawWorldFiles = {
      ...base.value,
      affinities: replaceRow(
        replaceRow(base.value.affinities, 0, 'regionAId', 'reg-par'),
        0,
        'regionBId',
        'reg-lon',
      ),
    };
    expect(decodeWorldSeed(reversedAffinity, meta).ok).toBe(false);

    const missingAffinityRegion: RawWorldFiles = {
      ...base.value,
      affinities: replaceRow(base.value.affinities, 0, 'regionBId', 'reg-zzz'),
    };
    expect(decodeWorldSeed(missingAffinityRegion, meta).ok).toBe(false);

    const dupAffinity: RawWorldFiles = {
      ...base.value,
      affinities: appendRow(base.value.affinities, base.value.affinities.rows[0] ?? []),
    };
    expect(decodeWorldSeed(dupAffinity, meta).ok).toBe(false);

    const invalidEncode = encodeWorldSeed({
      ...createValidWorldSeed(),
      affinities: [
        {
          regionAId: 'reg-par',
          regionBId: 'reg-lon',
          affinityMultiplier: 1.2,
          railCompetitionFactor: null,
          oneWayShareOverride: null,
        },
      ],
    });
    expect(invalidEncode.ok).toBe(false);
  });
});

describe('scenario seed codec', () => {
  it('round-trips scenario seed, converts #RRGGBB <-> 0xRRGGBB, and sorts cabins by CABIN_RANK', () => {
    const world = createValidWorldSeed();
    const scenario = createValidScenarioSeed();
    const encoded = encodeScenarioSeed(scenario);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) {
      return;
    }
    const meridianRow = encoded.value.airlines.rows.find((r) => r[0] === 'meridian');
    expect(meridianRow?.[3]).toBe('#0F8CFF');
    expect(encoded.value.airlines.rows.map((r) => r[0])).toEqual(['atlas', 'meridian']);
    expect(encoded.value.flightEdges.rows.map((r) => r[0])).toEqual(['edge-1', 'edge-2']);

    const decoded = decodeScenarioSeed(encoded.value, world);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    const decodedMeridian = decoded.value.airlines.find((a) => a.id === 'meridian');
    expect(decodedMeridian?.colorHex).toBe(0x0f8cff);
    const decodedEdge1 = decoded.value.flightEdges.find((e) => e.id === 'edge-1');
    expect(decodedEdge1?.cabins.map((c) => c.cabin)).toEqual([
      'economy',
      'premium_economy',
      'business',
      'first',
    ]);
  });

  it('accepts historical and boundary scenario start years and rejects invalid years calmly', () => {
    const world = createValidWorldSeed();
    const base = encodeScenarioSeed(createValidScenarioSeed());
    if (!base.ok) {
      throw new Error(base.message);
    }

    for (const validYear of [1900, 1970, 1990, 2200]) {
      const decoded = decodeScenarioSeed(
        {
          ...base.value,
          scenario: { ...base.value.scenario, startYear: validYear },
        },
        world,
      );
      expect(decoded.ok).toBe(true);
      if (decoded.ok) {
        expect(decoded.value.startYear).toBe(validYear);
      }
    }

    for (const invalidYear of [1899, 2201, 1990.5, Number.NaN]) {
      const decoded = decodeScenarioSeed(
        {
          ...base.value,
          scenario: { ...base.value.scenario, startYear: invalidYear },
        },
        world,
      );
      expect(decoded).toEqual({ ok: false, message: 'Scenario configuration is invalid.' });
    }
  });

  it('rejects non-finite and non-numeric startYear on decode and enforces bounds on encode', () => {
    const world = createValidWorldSeed();
    const scenario = createValidScenarioSeed();
    const base = encodeScenarioSeed(scenario);
    if (!base.ok) {
      throw new Error(base.message);
    }

    const nonNumericOrNonFinite: readonly unknown[] = [
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '1990',
      null,
    ];
    for (const invalidYear of nonNumericOrNonFinite) {
      const decoded = decodeScenarioSeed(
        {
          ...base.value,
          scenario: { ...base.value.scenario, startYear: invalidYear },
        },
        world,
      );
      expect(decoded).toEqual({ ok: false, message: 'Scenario configuration is invalid.' });
    }

    for (const validYear of [1900, 1970, 1990, 2200]) {
      const encoded = encodeScenarioSeed({ ...scenario, startYear: validYear });
      expect(encoded.ok).toBe(true);
      if (encoded.ok) {
        expect(encoded.value.scenario.startYear).toBe(validYear);
      }
    }

    for (const invalidYear of [
      1899,
      2201,
      1990.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const encoded = encodeScenarioSeed({ ...scenario, startYear: invalidYear });
      expect(encoded).toEqual({ ok: false, message: 'Scenario configuration is invalid.' });
    }
  });

  it('folds only timeline events up to the resolved historical turn date', () => {
    const baseWorld = createValidWorldSeed();
    const timeline: readonly TimelineEvent[] = [
      {
        id: 'ev-1970',
        year: 1970,
        monthIndex: 0,
        targetType: 'region',
        targetId: 'reg-par',
        field: 'population',
        op: 'add',
        value: 100,
      },
      {
        id: 'ev-1990',
        year: 1990,
        monthIndex: 0,
        targetType: 'region',
        targetId: 'reg-par',
        field: 'population',
        op: 'add',
        value: 200,
      },
      {
        id: 'ev-2026',
        year: 2026,
        monthIndex: 0,
        targetType: 'region',
        targetId: 'reg-par',
        field: 'population',
        op: 'add',
        value: 400,
      },
    ];
    const encodedWorld = encodeWorldSeed({ ...baseWorld, baseYear: 2026, timeline });
    const encodedScenario = encodeScenarioSeed({
      ...createValidScenarioSeed(),
      startYear: 1970,
      startMonthIndex: 0,
    });
    if (!encodedWorld.ok || !encodedScenario.ok) {
      throw new Error('Fixture encoding failed.');
    }

    const decodedWorld = decodeWorldSeed(encodedWorld.value, {
      datasetVersion: baseWorld.datasetVersion,
      asOf: baseWorld.asOf,
      baseYear: 2026,
    });
    expect(decodedWorld.ok).toBe(true);
    if (!decodedWorld.ok) {
      return;
    }

    const decodedScenario = decodeScenarioSeed(encodedScenario.value, decodedWorld.value);
    expect(decodedScenario.ok).toBe(true);
    if (!decodedScenario.ok) {
      return;
    }

    const resolved1970 = resolveEffectiveWorld(
      decodedWorld.value,
      decodedScenario.value,
      EMPTY_WORLD_DELTA,
      0,
    );
    expect(resolved1970.demandInput.regions.find((r) => r.id === 'reg-par')?.population).toBe(
      12_000_100,
    );

    const resolved1990 = resolveEffectiveWorld(
      decodedWorld.value,
      decodedScenario.value,
      EMPTY_WORLD_DELTA,
      240,
    );
    expect(resolved1990.demandInput.regions.find((r) => r.id === 'reg-par')?.population).toBe(
      12_000_300,
    );

    const resolved2026 = resolveEffectiveWorld(
      decodedWorld.value,
      decodedScenario.value,
      EMPTY_WORLD_DELTA,
      672,
    );
    expect(resolved2026.demandInput.regions.find((r) => r.id === 'reg-par')?.population).toBe(
      12_000_700,
    );
  });

  it('rejects invalid colorHex, self-loops, missing cabins, duplicate PKs, and dangling FKs', () => {
    const world = createValidWorldSeed();
    const badColorEncode = encodeScenarioSeed({
      ...createValidScenarioSeed(),
      airlines: [
        { id: 'meridian', name: 'Meridian Air', iataCode: 'MR', colorHex: 0x1000000 },
        { id: 'atlas', name: 'Atlas Wings', iataCode: 'AT', colorHex: 0x1122aa },
      ],
    });
    expect(badColorEncode.ok).toBe(false);

    const badScenarioEncode = encodeScenarioSeed({
      ...createValidScenarioSeed(),
      startMonthIndex: 12,
    });
    expect(badScenarioEncode.ok).toBe(false);

    const base = encodeScenarioSeed(createValidScenarioSeed());
    if (!base.ok) {
      throw new Error(base.message);
    }

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          scenario: { ...base.value.scenario, playerAirlineId: 'ghost' },
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          scenario: {
            ...base.value.scenario,
            alliances: [
              { id: 'a1', airlineIds: ['meridian'] },
              { id: 'a1', airlineIds: ['atlas'] },
            ],
          },
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          scenario: {
            ...base.value.scenario,
            alliances: [{ id: 'a1', airlineIds: ['ghost'] }],
          },
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          airlines: replaceRow(base.value.airlines, 0, 'colorHex', '0F8CFF'),
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          airlines: appendRow(base.value.airlines, base.value.airlines.rows[0] ?? []),
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          flightEdges: appendRow(base.value.flightEdges, base.value.flightEdges.rows[0] ?? []),
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          flightEdges: replaceRow(base.value.flightEdges, 0, 'airlineId', 'ghost'),
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          flightEdges: replaceRow(base.value.flightEdges, 0, 'destinationAirportId', 'apt-lhr'),
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          flightEdges: replaceRow(base.value.flightEdges, 0, 'destinationAirportId', 'apt-zzz'),
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          flightCabins: appendRow(base.value.flightCabins, base.value.flightCabins.rows[0] ?? []),
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          flightCabins: replaceRow(base.value.flightCabins, 0, 'flightEdgeId', 'edge-missing'),
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          flightCabins: {
            ...base.value.flightCabins,
            rows: base.value.flightCabins.rows.filter((r) => r[0] !== 'edge-2'),
          },
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          brandMemories: replaceRow(base.value.brandMemories, 0, 'airlineId', 'ghost'),
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          brandMemories: replaceRow(base.value.brandMemories, 0, 'regionId', 'reg-zzz'),
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          brandMemories: appendRow(
            base.value.brandMemories,
            base.value.brandMemories.rows[0] ?? [],
          ),
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          scenario: null,
        },
        world,
      ).ok,
    ).toBe(false);

    expect(
      decodeScenarioSeed(
        {
          ...base.value,
          scenario: Object.create(base.value.scenario),
        },
        world,
      ).ok,
    ).toBe(false);
  });

  it('re-exports encoded fixtures compatible with direct decode calls', () => {
    const worldFiles = createEncodedWorld();
    const scenarioFiles = createEncodedScenario();
    const worldResult = decodeWorldSeed(worldFiles, {
      datasetVersion: 'world-test-2026.1',
      asOf: '2026-12',
      baseYear: 2026,
    });
    expect(worldResult.ok).toBe(true);
    if (!worldResult.ok) {
      return;
    }
    expect(decodeScenarioSeed(scenarioFiles, worldResult.value).ok).toBe(true);
  });

  it('handles hex padding edge cases, lowercase hex, nullable airport/affinity zeroes, partial eraConfig, and timeline sort tie-breakers', () => {
    const baseWorld = createValidWorldSeed();
    const firstAirport = baseWorld.airports[0];
    if (firstAirport === undefined) {
      throw new Error('Expected seed airport.');
    }
    const edgeWorld: WorldSeed = {
      ...baseWorld,
      airports: [
        {
          ...firstAirport,
          id: 'apt-dead-sea',
          iata: null,
          icao: null,
          elevationFt: -1240,
          maxRunwayFt: null,
          displayTier: 4,
          openedYear: 1990,
          closedYear: 1990,
        },
        ...baseWorld.airports,
      ],
      affinities: [
        {
          regionAId: 'reg-lon',
          regionBId: 'reg-par',
          affinityMultiplier: 1.2,
          railCompetitionFactor: 0,
          oneWayShareOverride: 0,
        },
      ],
      timeline: [
        {
          id: 'ev-a',
          year: 2027,
          monthIndex: 10,
          targetType: 'region',
          targetId: 'reg-lon',
          field: 'population',
          op: 'add',
          value: -100,
        },
        {
          id: 'ev-z',
          year: 2027,
          monthIndex: 2,
          targetType: 'region',
          targetId: 'reg-lon',
          field: 'population',
          op: 'add',
          value: 50,
        },
        {
          id: 'ev-b',
          year: 2027,
          monthIndex: 2,
          targetType: 'region',
          targetId: 'reg-lon',
          field: 'population',
          op: 'add',
          value: 25,
        },
        {
          id: 'ev-a',
          year: 2026,
          monthIndex: 11,
          targetType: 'region',
          targetId: 'reg-lon',
          field: 'population',
          op: 'add',
          value: 10,
        },
      ],
    };

    const encodedWorld = encodeWorldSeed(edgeWorld);
    expect(encodedWorld.ok).toBe(true);
    if (!encodedWorld.ok) {
      return;
    }
    expect(
      encodedWorld.value.timeline.rows.map(
        (r) => `${String(r[1])}-${String(r[2])}-${String(r[0])}`,
      ),
    ).toEqual(['2026-11-ev-a', '2027-2-ev-b', '2027-2-ev-z', '2027-10-ev-a']);

    const decodedWorld = decodeWorldSeed(encodedWorld.value, {
      datasetVersion: edgeWorld.datasetVersion,
      asOf: edgeWorld.asOf,
      baseYear: edgeWorld.baseYear,
    });
    expect(decodedWorld.ok).toBe(true);
    if (!decodedWorld.ok) {
      return;
    }
    const deadSea = decodedWorld.value.airports.find((a) => a.id === 'apt-dead-sea');
    expect(deadSea).toMatchObject({
      iata: null,
      icao: null,
      elevationFt: -1240,
      maxRunwayFt: null,
      displayTier: 4,
      openedYear: 1990,
      closedYear: 1990,
    });
    expect(decodedWorld.value.affinities[0]).toMatchObject({
      railCompetitionFactor: 0,
      oneWayShareOverride: 0,
    });

    const selfAffinity: RawWorldFiles = {
      ...encodedWorld.value,
      affinities: replaceRow(encodedWorld.value.affinities, 0, 'regionBId', 'reg-lon'),
    };
    expect(
      decodeWorldSeed(selfAffinity, {
        datasetVersion: edgeWorld.datasetVersion,
        asOf: edgeWorld.asOf,
        baseYear: edgeWorld.baseYear,
      }).ok,
    ).toBe(false);

    const boolAffinitySet: RawWorldFiles = {
      ...encodedWorld.value,
      timeline: appendRow(
        encodedWorld.value.timeline,
        buildTimelineRow({
          id: 'ev-bool-aff',
          targetType: 'affinity',
          targetId: 'reg-lon|reg-par',
          field: 'railCompetitionFactor',
          op: 'set',
          value: true,
        }),
      ),
    };
    expect(
      decodeWorldSeed(boolAffinitySet, {
        datasetVersion: edgeWorld.datasetVersion,
        asOf: edgeWorld.asOf,
        baseYear: edgeWorld.baseYear,
      }).ok,
    ).toBe(false);

    const baseScenario = createValidScenarioSeed();
    const hexScenario: ScenarioSeed = {
      ...baseScenario,
      eraConfig: { maxStops: 1, minShareCutoff: 0.005 },
      airlines: [
        { id: 'meridian', name: 'Meridian Air', iataCode: 'MR', colorHex: 0x000000 },
        { id: 'atlas', name: 'Atlas Wings', iataCode: 'AT', colorHex: 0x0000ff },
      ],
    };
    const encodedScenario = encodeScenarioSeed(hexScenario);
    expect(encodedScenario.ok).toBe(true);
    if (!encodedScenario.ok) {
      return;
    }
    const meridianHex = encodedScenario.value.airlines.rows.find((r) => r[0] === 'meridian')?.[3];
    const atlasHex = encodedScenario.value.airlines.rows.find((r) => r[0] === 'atlas')?.[3];
    expect(meridianHex).toBe('#000000');
    expect(atlasHex).toBe('#0000FF');

    const lowercaseHexScenario: RawScenarioFiles = {
      ...encodedScenario.value,
      airlines: replaceRow(encodedScenario.value.airlines, 0, 'colorHex', '#abcdef'),
    };
    const decodedLower = decodeScenarioSeed(lowercaseHexScenario, decodedWorld.value);
    expect(decodedLower.ok).toBe(true);
    if (decodedLower.ok) {
      expect(decodedLower.value.airlines[0]?.colorHex).toBe(0xabcdef);
      expect(Object.keys(decodedLower.value.eraConfig).sort()).toEqual([
        'maxStops',
        'minShareCutoff',
      ]);
    }

    for (const badColor of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        encodeScenarioSeed({
          ...hexScenario,
          airlines: [
            { id: 'meridian', name: 'Meridian Air', iataCode: 'MR', colorHex: badColor },
            { id: 'atlas', name: 'Atlas Wings', iataCode: 'AT', colorHex: 0x0000ff },
          ],
        }).ok,
      ).toBe(false);
    }

    const emptyEraScenario = decodeScenarioSeed(
      {
        ...encodedScenario.value,
        scenario: { ...encodedScenario.value.scenario, eraConfig: {} },
      },
      decodedWorld.value,
    );
    expect(emptyEraScenario.ok).toBe(true);
    if (emptyEraScenario.ok) {
      expect(emptyEraScenario.value.eraConfig).toEqual({});
    }
  });

  it('validates manufacturer and aircraft model constraints on encode and decode', () => {
    const baseSeed = createValidWorldSeed();
    const meta = {
      datasetVersion: baseSeed.datasetVersion,
      asOf: baseSeed.asOf,
      baseYear: baseSeed.baseYear,
    };
    const encoded = encodeWorldSeed(baseSeed);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) {
      return;
    }

    const dupManufacturer = decodeWorldSeed(
      {
        ...encoded.value,
        manufacturers: appendRow(encoded.value.manufacturers, [
          'airbus',
          'Airbus Copy',
          'FR',
          1970,
          null,
        ]),
      },
      meta,
    );
    expect(dupManufacturer.ok).toBe(false);

    const badManufacturerYears = decodeWorldSeed(
      {
        ...encoded.value,
        manufacturers: replaceRow(encoded.value.manufacturers, 0, 'closedYear', 1969),
      },
      meta,
    );
    expect(badManufacturerYears.ok).toBe(false);

    const outOfRangeManufacturerYear = decodeWorldSeed(
      {
        ...encoded.value,
        manufacturers: replaceRow(encoded.value.manufacturers, 0, 'foundedYear', 1849),
      },
      meta,
    );
    expect(outOfRangeManufacturerYear.ok).toBe(false);

    const dupModel = decodeWorldSeed(
      {
        ...encoded.value,
        aircraftModels: appendRow(
          encoded.value.aircraftModels,
          encoded.value.aircraftModels.rows[0] ?? [],
        ),
      },
      meta,
    );
    expect(dupModel.ok).toBe(false);

    const unknownManufacturer = decodeWorldSeed(
      {
        ...encoded.value,
        aircraftModels: replaceRow(encoded.value.aircraftModels, 0, 'manufacturerId', 'embraer'),
      },
      meta,
    );
    expect(unknownManufacturer.ok).toBe(false);

    const badProdYears = decodeWorldSeed(
      {
        ...encoded.value,
        aircraftModels: replaceRow(encoded.value.aircraftModels, 0, 'endOfProductionYear', 2015),
      },
      meta,
    );
    expect(badProdYears.ok).toBe(false);

    for (const badCerts of ['', 'FAA|INVALID', 'FAA|FAA']) {
      const badCertDecode = decodeWorldSeed(
        {
          ...encoded.value,
          aircraftModels: replaceRow(encoded.value.aircraftModels, 0, 'certifications', badCerts),
        },
        meta,
      );
      expect(badCertDecode.ok).toBe(false);
    }

    const unsortedCertsDecode = decodeWorldSeed(
      {
        ...encoded.value,
        aircraftModels: replaceRow(encoded.value.aircraftModels, 0, 'certifications', 'FAA|CAAC'),
      },
      meta,
    );
    expect(unsortedCertsDecode.ok).toBe(true);
    if (unsortedCertsDecode.ok) {
      expect(unsortedCertsDecode.value.aircraftModels[0]?.certifications).toEqual(['CAAC', 'FAA']);
    }

    const passengerModel = baseSeed.aircraftModels.find((m) => m.id === 'a320neo');
    const freighterModel = baseSeed.aircraftModels.find((m) => m.id === 'b777f');
    expect(passengerModel).toBeDefined();
    expect(freighterModel).toBeDefined();
    if (passengerModel === undefined || freighterModel === undefined) {
      return;
    }

    expect(
      encodeWorldSeed({
        ...baseSeed,
        aircraftModels: [{ ...passengerModel, certifications: [] }, freighterModel],
      }).ok,
    ).toBe(false);
    expect(
      encodeWorldSeed({
        ...baseSeed,
        aircraftModels: [{ ...passengerModel, certifications: ['FAA', 'FAA'] }, freighterModel],
      }).ok,
    ).toBe(false);
    expect(
      encodeWorldSeed({
        ...baseSeed,
        aircraftModels: [
          {
            ...passengerModel,
            certifications: ['FAA', 'INVALID' as unknown as 'FAA'],
          },
          freighterModel,
        ],
      }).ok,
    ).toBe(false);

    const invalidFreighterCases: readonly (typeof freighterModel)[] = [
      { ...freighterModel, maxExitLimit: 1 },
      { ...freighterModel, aisleCount: 1 },
      { ...freighterModel, bellyCargoTons: 5 },
      { ...freighterModel, totalCargoTons: 0 },
    ];
    for (const invalidFreighter of invalidFreighterCases) {
      expect(
        encodeWorldSeed({
          ...baseSeed,
          aircraftModels: [passengerModel, invalidFreighter],
        }).ok,
      ).toBe(false);
    }

    const invalidPassengerCases: readonly (typeof passengerModel)[] = [
      { ...passengerModel, maxExitLimit: 0 },
      { ...passengerModel, galleyLavLengthIn: passengerModel.cabinLengthIn },
      { ...passengerModel, aisleWidthIn: passengerModel.cabinWidthIn },
      { ...passengerModel, totalCargoTons: passengerModel.bellyCargoTons + 1 },
    ];
    for (const invalidPassenger of invalidPassengerCases) {
      expect(
        encodeWorldSeed({
          ...baseSeed,
          aircraftModels: [invalidPassenger, freighterModel],
        }).ok,
      ).toBe(false);
    }

    const validCombi = {
      ...passengerModel,
      id: 'b747_combi',
      role: 'combi' as const,
      bellyCargoTons: 15,
      totalCargoTons: 40,
    };
    const encodedCombi = encodeWorldSeed({
      ...baseSeed,
      aircraftModels: [validCombi, freighterModel],
    });
    expect(encodedCombi.ok).toBe(true);

    const invalidCombiCases = [
      { ...validCombi, maxExitLimit: 0 },
      { ...validCombi, galleyLavLengthIn: validCombi.cabinLengthIn },
      { ...validCombi, aisleWidthIn: validCombi.cabinWidthIn },
      { ...validCombi, totalCargoTons: 10 },
      { ...validCombi, bellyCargoTons: 0, totalCargoTons: 0 },
    ];
    for (const invalidCombi of invalidCombiCases) {
      expect(
        encodeWorldSeed({
          ...baseSeed,
          aircraftModels: [invalidCombi, freighterModel],
        }).ok,
      ).toBe(false);
    }
  });

  it('rejects malformed certification tokens, direct decode role violations, non-finite numbers, and leaked errors', () => {
    const baseSeed = createValidWorldSeed();
    const meta = {
      datasetVersion: baseSeed.datasetVersion,
      asOf: baseSeed.asOf,
      baseYear: baseSeed.baseYear,
    };
    const encoded = encodeWorldSeed(baseSeed);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) {
      return;
    }

    const assertCalm = (result: { readonly ok: boolean; readonly message?: string }): void => {
      expect(result.ok).toBe(false);
      if (!result.ok && result.message !== undefined) {
        expect(result.message.length).toBeGreaterThan(0);
        expect(result.message).not.toMatch(/Zod|Error:|stack|TypeError|SyntaxError/i);
      }
    };

    for (const badCerts of [
      'FAA|',
      '|FAA',
      'FAA||EASA',
      ' FAA',
      'FAA ',
      ' FAA|EASA',
      '__proto__',
      'constructor',
      'toString',
      '   ',
    ]) {
      assertCalm(
        decodeWorldSeed(
          {
            ...encoded.value,
            aircraftModels: replaceRow(encoded.value.aircraftModels, 0, 'certifications', badCerts),
          },
          meta,
        ),
      );
    }

    const passengerModel = baseSeed.aircraftModels.find((m) => m.id === 'a320neo');
    const freighterModel = baseSeed.aircraftModels.find((m) => m.id === 'b777f');
    expect(passengerModel).toBeDefined();
    expect(freighterModel).toBeDefined();
    if (passengerModel === undefined || freighterModel === undefined) {
      return;
    }

    const unsortedInput = ['FAA', 'DEFAULT', 'CAAC'] as const;
    const certsCopy = [...unsortedInput];
    const encodedDefault = encodeWorldSeed({
      ...baseSeed,
      aircraftModels: [{ ...passengerModel, certifications: certsCopy }, freighterModel],
    });
    expect(encodedDefault.ok).toBe(true);
    expect(certsCopy).toEqual(['FAA', 'DEFAULT', 'CAAC']);
    if (encodedDefault.ok) {
      expect(encodedDefault.value.aircraftModels.rows[0]?.[10]).toBe('CAAC|DEFAULT|FAA');
    }

    assertCalm(
      decodeWorldSeed(
        {
          ...encoded.value,
          aircraftModels: replaceRow(encoded.value.aircraftModels, 1, 'maxExitLimit', 1),
        },
        meta,
      ),
    );
    assertCalm(
      decodeWorldSeed(
        {
          ...encoded.value,
          aircraftModels: replaceRow(encoded.value.aircraftModels, 0, 'totalCargoTons', 99),
        },
        meta,
      ),
    );
    assertCalm(
      decodeWorldSeed(
        {
          ...encoded.value,
          aircraftModels: replaceRow(
            replaceRow(
              replaceRow(encoded.value.aircraftModels, 0, 'role', 'combi'),
              0,
              'bellyCargoTons',
              20,
            ),
            0,
            'totalCargoTons',
            10,
          ),
        },
        meta,
      ),
    );

    for (const nonFinite of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assertCalm(
        decodeWorldSeed(
          {
            ...encoded.value,
            aircraftModels: replaceRow(encoded.value.aircraftModels, 0, 'rangeKm', nonFinite),
          },
          meta,
        ),
      );
      assertCalm(
        encodeWorldSeed({
          ...baseSeed,
          aircraftModels: [{ ...passengerModel, rangeKm: nonFinite }, freighterModel],
        }),
      );
      assertCalm(
        encodeWorldSeed({
          ...baseSeed,
          aircraftModels: [{ ...passengerModel, totalCargoTons: nonFinite }, freighterModel],
        }),
      );
    }

    expect(
      encodeWorldSeed({
        ...baseSeed,
        manufacturers: [
          { id: 'airbus', name: 'Airbus', countryCode: 'FR', foundedYear: 1850, closedYear: 1850 },
          { id: 'boeing', name: 'Boeing', countryCode: 'US', foundedYear: 1916, closedYear: 2200 },
        ],
        aircraftModels: [
          { ...passengerModel, launchYear: 1900, endOfProductionYear: 1900 },
          { ...freighterModel, launchYear: 2009, endOfProductionYear: 2200 },
        ],
      }).ok,
    ).toBe(true);

    for (const badYear of [1849, 2201]) {
      assertCalm(
        encodeWorldSeed({
          ...baseSeed,
          manufacturers: [
            {
              id: 'airbus',
              name: 'Airbus',
              countryCode: 'FR',
              foundedYear: badYear,
              closedYear: null,
            },
            {
              id: 'boeing',
              name: 'Boeing',
              countryCode: 'US',
              foundedYear: 1916,
              closedYear: null,
            },
          ],
        }),
      );
    }
    for (const badLaunch of [1899, 2201]) {
      assertCalm(
        encodeWorldSeed({
          ...baseSeed,
          aircraftModels: [
            { ...passengerModel, launchYear: badLaunch, endOfProductionYear: null },
            freighterModel,
          ],
        }),
      );
    }
    assertCalm(
      encodeWorldSeed({
        ...baseSeed,
        aircraftModels: [{ ...passengerModel, manufacturerId: 'unknown' }, freighterModel],
      }),
    );
    assertCalm(
      encodeWorldSeed({
        ...baseSeed,
        manufacturers: [
          { id: 'airbus', name: 'Airbus', countryCode: 'FR', foundedYear: 1970, closedYear: null },
          { id: 'boeing', name: 'Boeing', countryCode: 'US', foundedYear: 1916, closedYear: null },
          { id: 'airbus', name: 'Dup', countryCode: 'FR', foundedYear: 1970, closedYear: null },
        ],
      }),
    );
    for (const forbidden of ['__proto__', 'constructor', 'prototype']) {
      assertCalm(
        encodeWorldSeed({
          ...baseSeed,
          manufacturers: [
            ...baseSeed.manufacturers,
            {
              id: forbidden,
              name: 'Bad',
              countryCode: 'US',
              foundedYear: 1950,
              closedYear: null,
            },
          ],
        }),
      );
      assertCalm(
        encodeWorldSeed({
          ...baseSeed,
          aircraftModels: [...baseSeed.aircraftModels, { ...passengerModel, id: forbidden }],
        }),
      );
    }
  });
});
