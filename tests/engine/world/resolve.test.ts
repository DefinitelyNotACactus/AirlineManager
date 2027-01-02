import { describe, expect, it } from 'vitest';
import {
  COMPOSITE_KEY_PATTERN,
  COUNTRY_CODE_PATTERN,
  EMPTY_WORLD_DELTA,
  ENTITY_ID_PATTERN,
  FORBIDDEN_RECORD_KEYS,
  computeSeasonalFactor,
  createEmptyWorldDelta,
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  resolveEffectiveWorld,
} from '@/engine';
import type { CampaignWorldDelta, ScenarioSeed, WorldSeed } from '@/engine';

function createBaseWorldSeed(overrides?: Partial<WorldSeed>): WorldSeed {
  return {
    datasetVersion: DEFAULT_DATASET_VERSION,
    asOf: '2026-12',
    baseYear: 2020,
    regions: [
      {
        id: 'nyc',
        name: 'New York Metro',
        countryCode: 'US',
        lat: 40.71,
        lon: -74.01,
        population: 20_000_000,
        gdpPerCapita: 70_000,
        tourismAppeal: 0.8,
        businessIndex: 0.9,
        seasonalityBase: 1.0,
        seasonalityProfile: 'auto',
        landmassId: 'north-america',
        languageGroup: 'english',
      },
      {
        id: 'mia',
        name: 'Miami',
        countryCode: 'US',
        lat: 25.76,
        lon: -80.19,
        population: 6_000_000,
        gdpPerCapita: 60_000,
        tourismAppeal: 0.85,
        businessIndex: 0.7,
        seasonalityBase: 1.0,
        seasonalityProfile: 'auto',
        landmassId: 'north-america',
        languageGroup: 'english',
      },
      {
        id: 'lon',
        name: 'London',
        countryCode: 'GB',
        lat: 51.51,
        lon: -0.13,
        population: 14_000_000,
        gdpPerCapita: 64_000,
        tourismAppeal: 0.88,
        businessIndex: 0.92,
        seasonalityBase: 1.0,
        seasonalityProfile: 'auto',
        landmassId: 'europe',
        languageGroup: 'english',
      },
    ],
    airports: [
      {
        id: 'JFK',
        iata: 'JFK',
        icao: 'KJFK',
        name: 'John F. Kennedy Intl',
        city: 'New York',
        countryCode: 'US',
        lat: 40.64,
        lon: -73.78,
        elevationFt: 13,
        maxRunwayFt: 12_000,
        displayTier: 1,
        active: true,
        minConnectionMinutes: 75,
        transferFrictionMinutes: 25,
        openedYear: 1948,
        closedYear: 2050,
      },
      {
        id: 'LHR',
        iata: 'LHR',
        icao: 'EGLL',
        name: 'Heathrow',
        city: 'London',
        countryCode: 'GB',
        lat: 51.47,
        lon: -0.45,
        elevationFt: 83,
        maxRunwayFt: null,
        displayTier: 1,
        active: true,
        minConnectionMinutes: 65,
        transferFrictionMinutes: 20,
        openedYear: 1946,
        closedYear: null,
      },
    ],
    bridges: [
      {
        regionId: 'nyc',
        airportId: 'JFK',
        travelMinutes: 48,
        transitCost: 22,
        accessType: 'metro',
      },
      {
        regionId: 'lon',
        airportId: 'LHR',
        travelMinutes: 36,
        transitCost: 24,
        accessType: 'rail',
      },
    ],
    affinities: [
      {
        regionAId: 'lon',
        regionBId: 'nyc',
        affinityMultiplier: 1.5,
        railCompetitionFactor: 0.2,
        oneWayShareOverride: null,
      },
      {
        regionAId: 'mia',
        regionBId: 'nyc',
        affinityMultiplier: 1.2,
        railCompetitionFactor: null,
        oneWayShareOverride: 0.35,
      },
    ],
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
    ...overrides,
  };
}

function createBaseScenarioSeed(): ScenarioSeed {
  return {
    id: DEFAULT_SCENARIO_ID,
    name: 'Default 2026',
    startYear: 2026,
    startMonthIndex: 11,
    playerAirlineId: 'meridian',
    eraConfig: { maxStops: 1, minShareCutoff: 0.005 },
    alliances: [{ id: 'global', airlineIds: ['meridian'] }],
    previewBaseline: { cash: 100_000, profitLoss: 10_000, debt: 50_000, cargoTons: 500 },
    airlines: [{ id: 'meridian', name: 'Meridian Air', iataCode: 'MD', colorHex: 0x38bdf8 }],
    flightEdges: [
      {
        id: 'md-jfk-lhr',
        airlineId: 'meridian',
        originAirportId: 'JFK',
        destinationAirportId: 'LHR',
        frequencyPerTurn: 10,
        flightMinutes: 430,
        reliability: 0.95,
        groundQuality: 0.88,
        cabins: [{ cabin: 'economy', seatsOffered: 200, fare: 450, quality: 0.7 }],
      },
    ],
    brandMemories: [
      { airlineId: 'meridian', regionId: 'nyc', awareness: 0.8, reputation: 0.85, ffpLockIn: 0.3 },
    ],
  };
}

describe('engine/world/types', () => {
  it('exposes shared constants and patterns', () => {
    expect(DEFAULT_DATASET_VERSION).toBe('world-prototype-2026.12.2');
    expect(DEFAULT_SCENARIO_ID).toBe('default');
    expect(ENTITY_ID_PATTERN.test('nyc_metro-1')).toBe(true);
    expect(ENTITY_ID_PATTERN.test('bad id')).toBe(false);
    expect(COUNTRY_CODE_PATTERN.test('US')).toBe(true);
    expect(COUNTRY_CODE_PATTERN.test('us')).toBe(false);
    expect(COMPOSITE_KEY_PATTERN.test('lon|nyc')).toBe(true);
    expect(COMPOSITE_KEY_PATTERN.test('lon:nyc')).toBe(false);
    expect(FORBIDDEN_RECORD_KEYS).toEqual(['__proto__', 'constructor', 'prototype']);
    expect(Object.isFrozen(FORBIDDEN_RECORD_KEYS)).toBe(true);
  });

  it('deeply freezes EMPTY_WORLD_DELTA and returns fresh objects from createEmptyWorldDelta', () => {
    expect(Object.isFrozen(EMPTY_WORLD_DELTA)).toBe(true);
    expect(Object.isFrozen(EMPTY_WORLD_DELTA.regions)).toBe(true);
    expect(Object.isFrozen(EMPTY_WORLD_DELTA.airports)).toBe(true);
    expect(Object.isFrozen(EMPTY_WORLD_DELTA.bridges)).toBe(true);
    expect(Object.isFrozen(EMPTY_WORLD_DELTA.affinities)).toBe(true);
    expect(Object.isFrozen(EMPTY_WORLD_DELTA.modifiers)).toBe(true);

    const a = createEmptyWorldDelta();
    const b = createEmptyWorldDelta();
    expect(a).toEqual(EMPTY_WORLD_DELTA);
    expect(a).not.toBe(b);
    expect(a.regions).not.toBe(b.regions);
    expect(a.airports).not.toBe(b.airports);
    expect(a.bridges).not.toBe(b.bridges);
    expect(a.affinities).not.toBe(b.affinities);
    expect(a.modifiers).not.toBe(b.modifiers);
  });
});

describe('engine/world/resolve', () => {
  it('resolves baseline world without mutation and computes seasonality non-cumulatively', () => {
    const world = createBaseWorldSeed();
    const scenario = createBaseScenarioSeed();
    const worldBefore = structuredClone(world);
    const scenarioBefore = structuredClone(scenario);

    const resolvedTurn0 = resolveEffectiveWorld(world, scenario, EMPTY_WORLD_DELTA, 0);
    const resolvedTurn6 = resolveEffectiveWorld(world, scenario, EMPTY_WORLD_DELTA, 6);

    expect(resolvedTurn0.warnings).toEqual([]);
    expect(resolvedTurn0.datasetVersion).toBe(world.datasetVersion);
    expect(resolvedTurn0.scenarioId).toBe(scenario.id);
    expect(resolvedTurn0.asOf).toBe('2026-12');
    expect(resolvedTurn0.startYear).toBe(2026);
    expect(resolvedTurn0.startMonthIndex).toBe(11);
    expect(resolvedTurn0.playerAirlineId).toBe('meridian');

    const nycTurn0 = resolvedTurn0.demandInput.regions[0];
    const nycTurn6 = resolvedTurn6.demandInput.regions[0];
    expect(nycTurn0?.seasonalityFactor).toBeCloseTo(computeSeasonalFactor(1.0, 40.71, 11), 10);
    expect(nycTurn6?.seasonalityFactor).toBeCloseTo(computeSeasonalFactor(1.0, 40.71, 5), 10);

    expect(resolvedTurn0.airportsMeta['JFK']?.maxRunwayFt).toBe(12_000);
    expect(resolvedTurn0.airportsMeta['LHR']?.maxRunwayFt).toBeNull();
    expect(resolvedTurn0.demandInput.airports[0]?.active).toBe(true);
    expect(resolvedTurn0.airportsMeta['JFK']?.openedYear).toBe(1948);
    expect(resolvedTurn0.airportsMeta['JFK']?.closedYear).toBe(2050);
    expect(resolvedTurn0.bridgesMeta['nyc|JFK']?.accessType).toBe('metro');
    expect(resolvedTurn0.regionsMeta['nyc']?.landmassId).toBe('north-america');
    expect(resolvedTurn0.airlinesMeta['meridian']?.colorHex).toBe(0x38bdf8);
    expect(resolvedTurn0.manufacturersById['airbus']?.name).toBe('Airbus');
    expect(resolvedTurn0.aircraftModelsById['a320neo']?.certifications).toEqual(['EASA', 'FAA']);
    expect(resolvedTurn0.manufacturersById['airbus']).not.toBe(world.manufacturers[0]);
    expect(resolvedTurn0.aircraftModelsById['a320neo']).not.toBe(world.aircraftModels[0]);
    expect(resolvedTurn0.aircraftModelsById['a320neo']?.certifications).not.toBe(
      world.aircraftModels[0]?.certifications,
    );

    const lonNyc = resolvedTurn0.demandInput.affinities?.[0];
    expect(lonNyc).toEqual({
      regionAId: 'lon',
      regionBId: 'nyc',
      affinityMultiplier: 1.5,
      railCompetitionFactor: 0.2,
    });
    expect(Object.prototype.hasOwnProperty.call(lonNyc, 'oneWayShareOverride')).toBe(false);

    const miaNyc = resolvedTurn0.demandInput.affinities?.[1];
    expect(miaNyc).toEqual({
      regionAId: 'mia',
      regionBId: 'nyc',
      affinityMultiplier: 1.2,
      oneWayShareOverride: 0.35,
    });
    expect(Object.prototype.hasOwnProperty.call(miaNyc, 'railCompetitionFactor')).toBe(false);

    expect(world).toEqual(worldBefore);
    expect(scenario).toEqual(scenarioBefore);
  });

  it('stacks region timeline, campaign, country modifiers, and clamps outputs', () => {
    const world = createBaseWorldSeed({
      timeline: [
        {
          id: 'tl-pop-mul',
          year: 2025,
          monthIndex: 5,
          targetType: 'region',
          targetId: 'nyc',
          field: 'population',
          op: 'mul',
          value: 1.1,
        },
        {
          id: 'tl-pop-add',
          year: 2026,
          monthIndex: 11,
          targetType: 'region',
          targetId: 'nyc',
          field: 'population',
          op: 'add',
          value: 100_000,
        },
        {
          id: 'tl-gdp-mul',
          year: 2026,
          monthIndex: 0,
          targetType: 'region',
          targetId: 'nyc',
          field: 'gdpPerCapita',
          op: 'mul',
          value: 1.05,
        },
        {
          id: 'tl-tour-add',
          year: 2026,
          monthIndex: 0,
          targetType: 'region',
          targetId: 'nyc',
          field: 'tourismAppeal',
          op: 'add',
          value: 0.1,
        },
        {
          id: 'tl-biz-mul',
          year: 2026,
          monthIndex: 0,
          targetType: 'region',
          targetId: 'nyc',
          field: 'businessIndex',
          op: 'mul',
          value: 0.5,
        },
        {
          id: 'tl-future-same-year',
          year: 2027,
          monthIndex: 2,
          targetType: 'region',
          targetId: 'nyc',
          field: 'population',
          op: 'mul',
          value: 5,
        },
        {
          id: 'tl-future-year',
          year: 2028,
          monthIndex: 0,
          targetType: 'region',
          targetId: 'nyc',
          field: 'population',
          op: 'mul',
          value: 5,
        },
      ],
    });
    const scenario = createBaseScenarioSeed();
    const delta: CampaignWorldDelta = {
      regions: {
        nyc: {
          populationMul: 1.05,
          populationAdd: 50_000,
          gdpPerCapitaMul: 1.2,
          gdpPerCapitaAdd: 1_000,
          tourismAppealMul: 2,
          tourismAppealAdd: 0.5,
          businessIndexMul: 0.5,
          businessIndexAdd: -0.9,
        },
      },
      airports: {},
      bridges: {},
      affinities: {},
      modifiers: [
        {
          id: 'mod-us-pop',
          targetType: 'country',
          targetId: 'US',
          field: 'population',
          op: 'mul',
          value: 1.02,
          expiresTurn: 1,
        },
        {
          id: 'mod-us-gdp-expired',
          targetType: 'country',
          targetId: 'US',
          field: 'gdpPerCapita',
          op: 'mul',
          value: 5,
          expiresTurn: 0,
        },
        {
          id: 'mod-nyc-pop-add',
          targetType: 'region',
          targetId: 'nyc',
          field: 'population',
          op: 'add',
          value: 10_000,
          expiresTurn: 2,
        },
      ],
    };

    const resolved = resolveEffectiveWorld(world, scenario, delta, 1);
    expect(resolved.warnings).toEqual([]);

    const nyc = resolved.demandInput.regions[0];
    const mia = resolved.demandInput.regions[1];
    const lon = resolved.demandInput.regions[2];

    expect(nyc?.population).toBe(
      Math.round(20_000_000 * 1.1 * 1.05 * 1.02 + 100_000 + 50_000 + 10_000),
    );
    expect(nyc?.gdpPerCapita).toBeCloseTo(70_000 * 1.05 * 1.2 * 1 + 1_000, 6);
    expect(nyc?.tourismAppeal).toBe(1);
    expect(nyc?.businessIndex).toBe(0);

    expect(mia?.population).toBe(Math.round(6_000_000 * 1.02));
    expect(mia?.gdpPerCapita).toBe(60_000);
    expect(lon?.population).toBe(14_000_000);
  });

  it('applies high-water marks, timed disruptions, and lifecycle precedence on airports and bridges', () => {
    const world = createBaseWorldSeed({
      timeline: [
        {
          id: 'tl-rwy-jfk-low',
          year: 2024,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'JFK',
          field: 'maxRunwayFt',
          op: 'floor',
          value: 10_000,
        },
        {
          id: 'tl-rwy-jfk-high',
          year: 2025,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'JFK',
          field: 'maxRunwayFt',
          op: 'floor',
          value: 13_500,
        },
        {
          id: 'tl-rwy-lhr',
          year: 2025,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'LHR',
          field: 'maxRunwayFt',
          op: 'floor',
          value: 11_000,
        },
        {
          id: 'tl-mct-jfk',
          year: 2025,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'JFK',
          field: 'minConnectionMinutes',
          op: 'ceil',
          value: 60,
        },
        {
          id: 'tl-fric-jfk',
          year: 2025,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'JFK',
          field: 'transferFrictionMinutes',
          op: 'ceil',
          value: 18,
        },
        {
          id: 'tl-life-b',
          year: 2026,
          monthIndex: 5,
          targetType: 'airport',
          targetId: 'JFK',
          field: 'active',
          op: 'lifecycle',
          value: false,
        },
        {
          id: 'tl-life-a',
          year: 2026,
          monthIndex: 5,
          targetType: 'airport',
          targetId: 'JFK',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
        {
          id: 'tl-life-lhr',
          year: 2026,
          monthIndex: 10,
          targetType: 'airport',
          targetId: 'LHR',
          field: 'active',
          op: 'lifecycle',
          value: false,
        },
        {
          id: 'tl-br-time',
          year: 2025,
          monthIndex: 0,
          targetType: 'bridge',
          targetId: 'nyc|JFK',
          field: 'travelMinutes',
          op: 'ceil',
          value: 40,
        },
        {
          id: 'tl-br-cost',
          year: 2025,
          monthIndex: 0,
          targetType: 'bridge',
          targetId: 'nyc|JFK',
          field: 'transitCost',
          op: 'ceil',
          value: 18,
        },
      ],
    });
    const scenario = createBaseScenarioSeed();
    const delta: CampaignWorldDelta = {
      regions: {},
      airports: {
        JFK: {
          maxRunwayFt: 14_572,
          minConnectionMinutes: 50,
          transferFrictionMinutes: 15,
          activeOverride: true,
        },
        LHR: {
          maxRunwayFt: 9_000,
        },
      },
      bridges: {
        'nyc|JFK': {
          travelMinutes: 30,
          transitCost: 12,
          accessType: 'rail',
        },
      },
      affinities: {},
      modifiers: [
        {
          id: 'mod-jfk-mct',
          targetType: 'airport',
          targetId: 'JFK',
          field: 'minConnectionMinutes',
          op: 'mul',
          value: 1.5,
          expiresTurn: 0,
        },
        {
          id: 'mod-jfk-fric',
          targetType: 'airport',
          targetId: 'JFK',
          field: 'transferFrictionMinutes',
          op: 'add',
          value: 5,
          expiresTurn: 0,
        },
        {
          id: 'mod-br-time',
          targetType: 'bridge',
          targetId: 'nyc|JFK',
          field: 'travelMinutes',
          op: 'mul',
          value: 1.2,
          expiresTurn: 0,
        },
        {
          id: 'mod-br-cost',
          targetType: 'bridge',
          targetId: 'nyc|JFK',
          field: 'transitCost',
          op: 'add',
          value: -50,
          expiresTurn: 0,
        },
      ],
    };

    const resolved = resolveEffectiveWorld(world, scenario, delta, 0);
    expect(resolved.warnings).toEqual([]);

    expect(resolved.airportsMeta['JFK']?.maxRunwayFt).toBe(14_572);
    expect(resolved.airportsMeta['LHR']?.maxRunwayFt).toBe(11_000);

    const jfk = resolved.demandInput.airports[0];
    const lhr = resolved.demandInput.airports[1];
    expect(jfk?.minConnectionMinutes).toBe(Math.round(50 * 1.5));
    expect(jfk?.transferFrictionMinutes).toBe(20);
    expect(jfk?.active).toBe(true);
    expect(lhr?.active).toBe(false);

    const nycJfk = resolved.demandInput.groundBridges[0];
    expect(nycJfk?.travelMinutes).toBeCloseTo(30 * 1.2, 10);
    expect(nycJfk?.transitCost).toBe(0);
    expect(resolved.bridgesMeta['nyc|JFK']?.accessType).toBe('rail');
  });

  it('resolves corridor affinity stacking, explicit zero override, and null clearing', () => {
    const world = createBaseWorldSeed({
      timeline: [
        {
          id: 'tl-aff-mul',
          year: 2025,
          monthIndex: 0,
          targetType: 'affinity',
          targetId: 'lon|nyc',
          field: 'affinityMultiplier',
          op: 'mul',
          value: 0.2,
        },
        {
          id: 'tl-aff-rail-clear',
          year: 2026,
          monthIndex: 1,
          targetType: 'affinity',
          targetId: 'lon|nyc',
          field: 'railCompetitionFactor',
          op: 'set',
          value: null,
        },
        {
          id: 'tl-aff-ow-set',
          year: 2026,
          monthIndex: 2,
          targetType: 'affinity',
          targetId: 'lon|nyc',
          field: 'oneWayShareOverride',
          op: 'set',
          value: 0.4,
        },
        {
          id: 'tl-mia-ow-clear',
          year: 2026,
          monthIndex: 2,
          targetType: 'affinity',
          targetId: 'mia|nyc',
          field: 'oneWayShareOverride',
          op: 'set',
          value: null,
        },
      ],
    });
    const scenario = createBaseScenarioSeed();
    const delta: CampaignWorldDelta = {
      regions: {},
      airports: {},
      bridges: {},
      affinities: {
        'lon|nyc': {
          affinityMultiplierMul: 0.1,
          railCompetitionFactor: 0,
        },
      },
      modifiers: [
        {
          id: 'mod-aff-low',
          targetType: 'affinity',
          targetId: 'lon|nyc',
          field: 'affinityMultiplier',
          op: 'mul',
          value: 0.5,
          expiresTurn: 3,
        },
      ],
    };

    const resolved = resolveEffectiveWorld(world, scenario, delta, 0);
    const lonNyc = resolved.demandInput.affinities?.[0];
    const miaNyc = resolved.demandInput.affinities?.[1];

    expect(lonNyc?.affinityMultiplier).toBe(0.05);
    expect(lonNyc?.railCompetitionFactor).toBe(0);
    expect(lonNyc?.oneWayShareOverride).toBe(0.4);

    expect(miaNyc?.affinityMultiplier).toBe(1.2);
    expect(Object.prototype.hasOwnProperty.call(miaNyc, 'oneWayShareOverride')).toBe(false);
  });

  it('ignores orphan deltas, orphan modifiers, orphan timeline events, and forbidden keys with deterministic warnings', () => {
    const world = createBaseWorldSeed({
      timeline: [
        {
          id: 'tl-bad-reg',
          year: 2025,
          monthIndex: 0,
          targetType: 'region',
          targetId: 'unknown-region',
          field: 'population',
          op: 'add',
          value: 100,
        },
        {
          id: 'tl-bad-apt',
          year: 2025,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'ZZZ',
          field: 'maxRunwayFt',
          op: 'floor',
          value: 8_000,
        },
        {
          id: 'tl-bad-br',
          year: 2025,
          monthIndex: 0,
          targetType: 'bridge',
          targetId: 'nyc|ZZZ',
          field: 'travelMinutes',
          op: 'ceil',
          value: 10,
        },
        {
          id: 'tl-bad-aff',
          year: 2025,
          monthIndex: 0,
          targetType: 'affinity',
          targetId: 'aaa|bbb',
          field: 'affinityMultiplier',
          op: 'mul',
          value: 1.5,
        },
      ],
    });
    const scenario = createBaseScenarioSeed();
    const protoRegions = JSON.parse(
      '{"__proto__":{"populationMul":2},"ghost":{"populationAdd":1}}',
    ) as Record<string, { populationMul?: number; populationAdd?: number }>;
    const delta: CampaignWorldDelta = {
      regions: protoRegions,
      airports: { ZZZ: { maxRunwayFt: 9_000 } },
      bridges: { 'nyc|ZZZ': { travelMinutes: 15 } },
      affinities: { 'aaa|bbb': { affinityMultiplierMul: 2 } },
      modifiers: [
        {
          id: 'mod-bad-reg',
          targetType: 'region',
          targetId: 'ghost',
          field: 'population',
          op: 'mul',
          value: 1.1,
          expiresTurn: 1,
        },
        {
          id: 'mod-bad-country',
          targetType: 'country',
          targetId: 'XX',
          field: 'gdpPerCapita',
          op: 'mul',
          value: 1.1,
          expiresTurn: 1,
        },
        {
          id: 'mod-bad-apt',
          targetType: 'airport',
          targetId: 'ZZZ',
          field: 'minConnectionMinutes',
          op: 'add',
          value: 10,
          expiresTurn: 1,
        },
        {
          id: 'mod-bad-br',
          targetType: 'bridge',
          targetId: 'nyc|ZZZ',
          field: 'transitCost',
          op: 'add',
          value: 5,
          expiresTurn: 1,
        },
        {
          id: 'mod-bad-aff',
          targetType: 'affinity',
          targetId: 'aaa|bbb',
          field: 'affinityMultiplier',
          op: 'mul',
          value: 1.2,
          expiresTurn: 1,
        },
      ],
    };

    const resolved = resolveEffectiveWorld(world, scenario, delta, 0);
    expect(resolved.warnings).toEqual([
      'Ignored campaign delta for unknown region "__proto__".',
      'Ignored campaign delta for unknown region "ghost".',
      'Ignored campaign delta for unknown airport "ZZZ".',
      'Ignored campaign delta for unknown ground bridge "nyc|ZZZ".',
      'Ignored campaign delta for unknown corridor affinity "aaa|bbb".',
      'Ignored timeline event "tl-bad-aff" for unknown corridor affinity "aaa|bbb".',
      'Ignored timeline event "tl-bad-apt" for unknown airport "ZZZ".',
      'Ignored timeline event "tl-bad-br" for unknown ground bridge "nyc|ZZZ".',
      'Ignored timeline event "tl-bad-reg" for unknown region "unknown-region".',
      'Ignored modifier "mod-bad-aff" for unknown corridor affinity "aaa|bbb".',
      'Ignored modifier "mod-bad-apt" for unknown airport "ZZZ".',
      'Ignored modifier "mod-bad-br" for unknown ground bridge "nyc|ZZZ".',
      'Ignored modifier "mod-bad-country" for country "XX" with no matching regions.',
      'Ignored modifier "mod-bad-reg" for unknown region "ghost".',
    ]);
  });

  it('sorts timeline events deterministically when year and month match', () => {
    const world = createBaseWorldSeed({
      timeline: [
        {
          id: 'event-b',
          year: 2026,
          monthIndex: 6,
          targetType: 'airport',
          targetId: 'JFK',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
        {
          id: 'event-a',
          year: 2026,
          monthIndex: 6,
          targetType: 'airport',
          targetId: 'JFK',
          field: 'active',
          op: 'lifecycle',
          value: false,
        },
      ],
    });
    const scenario = createBaseScenarioSeed();
    const resolved = resolveEffectiveWorld(world, scenario, EMPTY_WORLD_DELTA, 0);
    expect(resolved.demandInput.airports[0]?.active).toBe(true);
  });

  it('orders timeline events across different years and handles country modifier stacking', () => {
    const world = createBaseWorldSeed({
      timeline: [
        {
          id: 'late-year',
          year: 2026,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'LHR',
          field: 'active',
          op: 'lifecycle',
          value: false,
        },
        {
          id: 'early-year',
          year: 2024,
          monthIndex: 11,
          targetType: 'airport',
          targetId: 'LHR',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
      ],
    });
    const scenario = createBaseScenarioSeed();
    const delta: CampaignWorldDelta = {
      regions: {},
      airports: {},
      bridges: {},
      affinities: {},
      modifiers: [
        {
          id: 'm1',
          targetType: 'country',
          targetId: 'US',
          field: 'tourismAppeal',
          op: 'add',
          value: 0.05,
          expiresTurn: 5,
        },
        {
          id: 'm2',
          targetType: 'country',
          targetId: 'US',
          field: 'tourismAppeal',
          op: 'mul',
          value: 0.5,
          expiresTurn: 5,
        },
      ],
    };

    const resolved = resolveEffectiveWorld(world, scenario, delta, 0);
    expect(resolved.demandInput.airports[1]?.active).toBe(false);
    expect(resolved.demandInput.regions[0]?.tourismAppeal).toBeCloseTo(0.8 * 0.5 + 0.05, 10);
    expect(resolved.demandInput.regions[1]?.tourismAppeal).toBeCloseTo(0.85 * 0.5 + 0.05, 10);
  });

  it('clamps non-finite, negative, and fractional turns consistently in resolveEffectiveWorld', () => {
    const world = createBaseWorldSeed({
      timeline: [
        {
          id: 'tl-jan-2027',
          year: 2027,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'LHR',
          field: 'active',
          op: 'lifecycle',
          value: false,
        },
      ],
    });
    const scenario = createBaseScenarioSeed();
    const delta: CampaignWorldDelta = {
      regions: {},
      airports: {},
      bridges: {},
      affinities: {},
      modifiers: [
        {
          id: 'mod-turn-0-only',
          targetType: 'region',
          targetId: 'nyc',
          field: 'population',
          op: 'add',
          value: 500_000,
          expiresTurn: 0,
        },
      ],
    };

    const baselineTurn0 = resolveEffectiveWorld(world, scenario, delta, 0);
    expect(resolveEffectiveWorld(world, scenario, delta, -5)).toEqual(baselineTurn0);
    expect(resolveEffectiveWorld(world, scenario, delta, Number.NaN)).toEqual(baselineTurn0);
    expect(resolveEffectiveWorld(world, scenario, delta, Number.POSITIVE_INFINITY)).toEqual(
      baselineTurn0,
    );
    expect(resolveEffectiveWorld(world, scenario, delta, Number.NEGATIVE_INFINITY)).toEqual(
      baselineTurn0,
    );
    expect(resolveEffectiveWorld(world, scenario, delta, 0.99)).toEqual(baselineTurn0);

    const turn1 = resolveEffectiveWorld(world, scenario, delta, 1);
    expect(resolveEffectiveWorld(world, scenario, delta, 1.9)).toEqual(turn1);
    expect(baselineTurn0.demandInput.airports[1]?.active).toBe(true);
    expect(baselineTurn0.demandInput.regions[0]?.population).toBe(20_500_000);
    expect(turn1.demandInput.airports[1]?.active).toBe(false);
    expect(turn1.demandInput.regions[0]?.population).toBe(20_000_000);
  });

  it('enforces non-overriding high-water marks, zero multipliers, lower clamps, and false activeOverride', () => {
    const world = createBaseWorldSeed({
      bridges: [
        {
          regionId: 'nyc',
          airportId: 'JFK',
          travelMinutes: 48,
          transitCost: 22,
          accessType: null,
        },
        {
          regionId: 'lon',
          airportId: 'LHR',
          travelMinutes: 36,
          transitCost: 24,
          accessType: null,
        },
      ],
      timeline: [
        {
          id: 'tl-lhr-open',
          year: 2026,
          monthIndex: 6,
          targetType: 'airport',
          targetId: 'LHR',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
        {
          id: 'tl-nyc-mul-1',
          year: 2026,
          monthIndex: 6,
          targetType: 'region',
          targetId: 'nyc',
          field: 'population',
          op: 'mul',
          value: 1.5,
        },
        {
          id: 'tl-nyc-mul-2',
          year: 2026,
          monthIndex: 6,
          targetType: 'region',
          targetId: 'nyc',
          field: 'population',
          op: 'mul',
          value: 2,
        },
        {
          id: 'tl-nyc-add-1',
          year: 2026,
          monthIndex: 6,
          targetType: 'region',
          targetId: 'nyc',
          field: 'population',
          op: 'add',
          value: 100,
        },
        {
          id: 'tl-nyc-add-2',
          year: 2026,
          monthIndex: 6,
          targetType: 'region',
          targetId: 'nyc',
          field: 'population',
          op: 'add',
          value: -40,
        },
      ],
    });
    const scenario = createBaseScenarioSeed();
    const delta: CampaignWorldDelta = {
      regions: {
        mia: {
          populationAdd: -999_999_999,
          gdpPerCapitaAdd: -999_999,
          tourismAppealMul: 0,
          businessIndexMul: 0,
        },
      },
      airports: {
        JFK: {
          maxRunwayFt: 9_000,
          minConnectionMinutes: 90,
          transferFrictionMinutes: 40,
        },
        LHR: {
          maxRunwayFt: 8_500,
          transferFrictionMinutes: 0,
          activeOverride: false,
        },
      },
      bridges: {
        'nyc|JFK': {
          travelMinutes: 80,
          transitCost: 50,
          accessType: 'urban',
        },
        'lon|LHR': {
          transitCost: 0,
        },
      },
      affinities: {},
      modifiers: [
        {
          id: 'mod-jfk-mct-drop',
          targetType: 'airport',
          targetId: 'JFK',
          field: 'minConnectionMinutes',
          op: 'add',
          value: -500,
          expiresTurn: 0,
        },
        {
          id: 'mod-nyc-jfk-travel-drop',
          targetType: 'bridge',
          targetId: 'nyc|JFK',
          field: 'travelMinutes',
          op: 'add',
          value: -500,
          expiresTurn: 0,
        },
      ],
    };

    const resolved = resolveEffectiveWorld(world, scenario, delta, 0);
    expect(resolved.warnings).toEqual([]);

    const nyc = resolved.demandInput.regions[0];
    const mia = resolved.demandInput.regions[1];
    expect(nyc?.population).toBe(20_000_000 * 3 + 60);
    expect(mia?.population).toBe(1);
    expect(mia?.gdpPerCapita).toBe(1);
    expect(Object.is(mia?.tourismAppeal, 0)).toBe(true);
    expect(Object.is(mia?.businessIndex, 0)).toBe(true);

    expect(resolved.airportsMeta['JFK']?.maxRunwayFt).toBe(12_000);
    expect(resolved.airportsMeta['LHR']?.maxRunwayFt).toBe(8_500);
    expect(resolved.demandInput.airports[0]?.minConnectionMinutes).toBe(1);
    expect(resolved.demandInput.airports[0]?.transferFrictionMinutes).toBe(25);
    expect(resolved.demandInput.airports[1]?.transferFrictionMinutes).toBe(0);
    expect(resolved.demandInput.airports[1]?.active).toBe(false);

    expect(resolved.demandInput.groundBridges[0]?.travelMinutes).toBe(1);
    expect(resolved.demandInput.groundBridges[0]?.transitCost).toBe(22);
    expect(resolved.bridgesMeta['nyc|JFK']?.accessType).toBe('urban');
    expect(resolved.demandInput.groundBridges[1]?.transitCost).toBe(0);
    expect(resolved.bridgesMeta['lon|LHR']?.accessType).toBeNull();
  });

  it('handles sequential affinity set/null transitions and explicit zero overrides from timeline and campaign', () => {
    const world = createBaseWorldSeed({
      timeline: [
        {
          id: 'tl-set-1',
          year: 2025,
          monthIndex: 0,
          targetType: 'affinity',
          targetId: 'lon|nyc',
          field: 'railCompetitionFactor',
          op: 'set',
          value: 0.45,
        },
        {
          id: 'tl-set-2-clear',
          year: 2026,
          monthIndex: 0,
          targetType: 'affinity',
          targetId: 'lon|nyc',
          field: 'railCompetitionFactor',
          op: 'set',
          value: null,
        },
        {
          id: 'tl-ow-set-nonzero',
          year: 2025,
          monthIndex: 0,
          targetType: 'affinity',
          targetId: 'lon|nyc',
          field: 'oneWayShareOverride',
          op: 'set',
          value: 0.4,
        },
        {
          id: 'tl-mia-rail-zero',
          year: 2026,
          monthIndex: 0,
          targetType: 'affinity',
          targetId: 'mia|nyc',
          field: 'railCompetitionFactor',
          op: 'set',
          value: 0,
        },
        {
          id: 'tl-mia-ow-clear-then-set-1',
          year: 2025,
          monthIndex: 0,
          targetType: 'affinity',
          targetId: 'mia|nyc',
          field: 'oneWayShareOverride',
          op: 'set',
          value: null,
        },
        {
          id: 'tl-mia-ow-clear-then-set-2',
          year: 2026,
          monthIndex: 1,
          targetType: 'affinity',
          targetId: 'mia|nyc',
          field: 'oneWayShareOverride',
          op: 'set',
          value: 0.6,
        },
      ],
    });
    const scenario = createBaseScenarioSeed();
    const delta: CampaignWorldDelta = {
      regions: {},
      airports: {},
      bridges: {},
      affinities: {
        'lon|nyc': {
          oneWayShareOverride: 0,
        },
      },
      modifiers: [],
    };

    const resolved = resolveEffectiveWorld(world, scenario, delta, 0);
    const lonNyc = resolved.demandInput.affinities?.[0];
    const miaNyc = resolved.demandInput.affinities?.[1];

    expect(Object.prototype.hasOwnProperty.call(lonNyc, 'railCompetitionFactor')).toBe(false);
    expect(lonNyc?.oneWayShareOverride).toBe(0);
    expect(miaNyc?.railCompetitionFactor).toBe(0);
    expect(miaNyc?.oneWayShareOverride).toBe(0.6);
  });

  it('produces identical output regardless of timeline/modifier input order and guards inherited prototype keys', () => {
    const worldA = createBaseWorldSeed({
      regions: [
        {
          id: 'toString',
          name: 'Inherited Key Region',
          countryCode: 'US',
          lat: 40.71,
          lon: -74.01,
          population: 1_000_000,
          gdpPerCapita: 50_000,
          tourismAppeal: 0.5,
          businessIndex: 0.5,
          seasonalityBase: 1.0,
          seasonalityProfile: 'auto',
          landmassId: 'north-america',
          languageGroup: 'english',
        },
      ],
      airports: [],
      bridges: [],
      affinities: [],
      timeline: [
        {
          id: 'b',
          year: 2026,
          monthIndex: 3,
          targetType: 'region',
          targetId: 'toString',
          field: 'population',
          op: 'add',
          value: 200,
        },
        {
          id: 'a',
          year: 2026,
          monthIndex: 3,
          targetType: 'region',
          targetId: 'toString',
          field: 'population',
          op: 'mul',
          value: 1.2,
        },
      ],
    });
    const worldB: WorldSeed = {
      ...worldA,
      timeline: [...worldA.timeline].reverse(),
    };
    const scenario = createBaseScenarioSeed();
    const regionsWithForbidden: Record<string, { populationMul?: number }> = {};
    Object.defineProperty(regionsWithForbidden, 'constructor', {
      value: { populationMul: 9 },
      enumerable: true,
    });
    Object.defineProperty(regionsWithForbidden, 'prototype', {
      value: { populationMul: 9 },
      enumerable: true,
    });
    const modifiersForward: CampaignWorldDelta['modifiers'] = [
      {
        id: 'm2',
        targetType: 'region',
        targetId: 'toString',
        field: 'population',
        op: 'add',
        value: 50,
        expiresTurn: 2,
      },
      {
        id: 'm1',
        targetType: 'country',
        targetId: 'US',
        field: 'population',
        op: 'mul',
        value: 1.1,
        expiresTurn: 2,
      },
    ];
    const deltaA: CampaignWorldDelta = {
      regions: regionsWithForbidden,
      airports: {},
      bridges: {},
      affinities: {},
      modifiers: modifiersForward,
    };
    const deltaB: CampaignWorldDelta = {
      ...deltaA,
      modifiers: [...modifiersForward].reverse(),
    };

    const resolvedA = resolveEffectiveWorld(worldA, scenario, deltaA, 0);
    const resolvedB = resolveEffectiveWorld(worldB, scenario, deltaB, 0);

    expect(resolvedA).toEqual(resolvedB);
    expect(resolvedA.demandInput.regions[0]?.population).toBe(
      Math.round(1_000_000 * 1.2 * 1.1 + 200 + 50),
    );
    expect(resolvedA.warnings).toEqual([
      'Ignored campaign delta for unknown region "constructor".',
      'Ignored campaign delta for unknown region "prototype".',
    ]);
  });

  it('gates airport availability using inclusive openedYear and exclusive closedYear boundaries', () => {
    const scenario: ScenarioSeed = {
      ...createBaseScenarioSeed(),
      startYear: 1999,
      startMonthIndex: 11,
    };
    const world = createBaseWorldSeed({
      airports: [
        {
          id: 'OPN',
          iata: 'OPN',
          icao: 'KOPN',
          name: 'Opening Airport',
          city: 'Open City',
          countryCode: 'US',
          lat: 40,
          lon: -74,
          elevationFt: 10,
          maxRunwayFt: 10_000,
          displayTier: 1,
          active: true,
          minConnectionMinutes: 60,
          transferFrictionMinutes: 20,
          openedYear: 2000,
          closedYear: 2002,
        },
        {
          id: 'SAM',
          iata: 'SAM',
          icao: 'KSAM',
          name: 'Same Year Airport',
          city: 'Same City',
          countryCode: 'US',
          lat: 41,
          lon: -75,
          elevationFt: 10,
          maxRunwayFt: 10_000,
          displayTier: 1,
          active: true,
          minConnectionMinutes: 60,
          transferFrictionMinutes: 20,
          openedYear: 2000,
          closedYear: 2000,
        },
        {
          id: 'OFF',
          iata: 'OFF',
          icao: 'KOFF',
          name: 'Disabled Airport',
          city: 'Off City',
          countryCode: 'US',
          lat: 42,
          lon: -76,
          elevationFt: 10,
          maxRunwayFt: 10_000,
          displayTier: 1,
          active: false,
          minConnectionMinutes: 60,
          transferFrictionMinutes: 20,
          openedYear: 1990,
          closedYear: 2050,
        },
        {
          id: 'UNB',
          iata: 'UNB',
          icao: 'KUNB',
          name: 'Unbounded Airport',
          city: 'Unbounded City',
          countryCode: 'US',
          lat: 43,
          lon: -77,
          elevationFt: 10,
          maxRunwayFt: 10_000,
          displayTier: 1,
          active: true,
          minConnectionMinutes: 60,
          transferFrictionMinutes: 20,
          openedYear: null,
          closedYear: null,
        },
      ],
      bridges: [],
      affinities: [],
    });

    const turn1999 = resolveEffectiveWorld(world, scenario, EMPTY_WORLD_DELTA, 0);
    const turn2000 = resolveEffectiveWorld(world, scenario, EMPTY_WORLD_DELTA, 1);
    const turn2001 = resolveEffectiveWorld(world, scenario, EMPTY_WORLD_DELTA, 13);
    const turn2002 = resolveEffectiveWorld(world, scenario, EMPTY_WORLD_DELTA, 25);

    const activeMap = (resolved: ReturnType<typeof resolveEffectiveWorld>) =>
      Object.fromEntries(resolved.demandInput.airports.map((a) => [a.id, a.active]));

    expect(activeMap(turn1999)).toEqual({ OPN: false, SAM: false, OFF: false, UNB: true });
    expect(activeMap(turn2000)).toEqual({ OPN: true, SAM: false, OFF: false, UNB: true });
    expect(activeMap(turn2001)).toEqual({ OPN: true, SAM: false, OFF: false, UNB: true });
    expect(activeMap(turn2002)).toEqual({ OPN: false, SAM: false, OFF: false, UNB: true });
  });

  it('applies chronological precedence across date boundaries, lifecycle events, and activeOverride', () => {
    const baseScenario = createBaseScenarioSeed();
    const makeScenarioAtYear = (year: number): ScenarioSeed => ({
      ...baseScenario,
      startYear: year,
      startMonthIndex: 0,
    });
    const makeAirport = (
      id: string,
      openedYear: number | null,
      closedYear: number | null,
      active = true,
    ) => ({
      id,
      iata: id,
      icao: `K${id}`,
      name: `Airport ${id}`,
      city: `City ${id}`,
      countryCode: 'US',
      lat: 40,
      lon: -74,
      elevationFt: 10,
      maxRunwayFt: 10_000,
      displayTier: 1 as const,
      active,
      minConnectionMinutes: 60,
      transferFrictionMinutes: 20,
      openedYear,
      closedYear,
    });

    const world = createBaseWorldSeed({
      airports: [
        makeAirport('STL', 1960, 2010),
        makeAirport('HR1', 1960, 2010),
        makeAirport('HR2', 1960, 2010),
        makeAirport('SCH', 2000, null),
        makeAirport('SCO', 2000, null, false),
        makeAirport('DLY', 2000, null),
      ],
      bridges: [],
      affinities: [],
      timeline: [
        {
          id: 'stl-close-1980',
          year: 1980,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'STL',
          field: 'active',
          op: 'lifecycle',
          value: false,
        },
        {
          id: 'stl-reopen-1982',
          year: 1982,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'STL',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
        {
          id: 'hr1-extend-2010',
          year: 2010,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'HR1',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
        {
          id: 'hr2-extend-2012',
          year: 2012,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'HR2',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
        {
          id: 'sch-delay-1995',
          year: 1995,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'SCH',
          field: 'active',
          op: 'lifecycle',
          value: false,
        },
        {
          id: 'sco-delay-1995',
          year: 1995,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'SCO',
          field: 'active',
          op: 'lifecycle',
          value: false,
        },
        {
          id: 'dly-delay-2000',
          year: 2000,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'DLY',
          field: 'active',
          op: 'lifecycle',
          value: false,
        },
      ],
    });

    const activeById = (resolved: ReturnType<typeof resolveEffectiveWorld>) =>
      Object.fromEntries(resolved.demandInput.airports.map((a) => [a.id, a.active]));

    expect(
      activeById(resolveEffectiveWorld(world, makeScenarioAtYear(1999), EMPTY_WORLD_DELTA, 0)),
    ).toEqual({
      STL: true,
      HR1: true,
      HR2: true,
      SCH: false,
      SCO: false,
      DLY: false,
    });

    expect(
      activeById(resolveEffectiveWorld(world, makeScenarioAtYear(2000), EMPTY_WORLD_DELTA, 0)),
    ).toEqual({
      STL: true,
      HR1: true,
      HR2: true,
      SCH: true,
      SCO: false,
      DLY: false,
    });

    expect(
      activeById(resolveEffectiveWorld(world, makeScenarioAtYear(2009), EMPTY_WORLD_DELTA, 0)),
    ).toEqual({
      STL: true,
      HR1: true,
      HR2: true,
      SCH: true,
      SCO: false,
      DLY: false,
    });

    expect(
      activeById(resolveEffectiveWorld(world, makeScenarioAtYear(2010), EMPTY_WORLD_DELTA, 0)),
    ).toEqual({
      STL: false,
      HR1: true,
      HR2: false,
      SCH: true,
      SCO: false,
      DLY: false,
    });

    expect(
      activeById(resolveEffectiveWorld(world, makeScenarioAtYear(2012), EMPTY_WORLD_DELTA, 0)),
    ).toEqual({
      STL: false,
      HR1: true,
      HR2: true,
      SCH: true,
      SCO: false,
      DLY: false,
    });

    const overrideDelta: CampaignWorldDelta = {
      ...EMPTY_WORLD_DELTA,
      airports: {
        STL: { activeOverride: true },
        HR1: { activeOverride: false },
        SCH: { activeOverride: true },
        DLY: { activeOverride: true },
      },
    };
    expect(
      activeById(resolveEffectiveWorld(world, makeScenarioAtYear(2012), overrideDelta, 0)),
    ).toEqual({
      STL: true,
      HR1: false,
      HR2: true,
      SCH: true,
      SCO: false,
      DLY: true,
    });
    expect(
      activeById(resolveEffectiveWorld(world, makeScenarioAtYear(1999), overrideDelta, 0)),
    ).toEqual({
      STL: true,
      HR1: false,
      HR2: true,
      SCH: true,
      SCO: false,
      DLY: true,
    });
  });

  it('handles mid-year lifecycle events, same-year multiple events, same-year bounds with prior reopen, and active=false lifecycle timing', () => {
    const scenario: ScenarioSeed = {
      ...createBaseScenarioSeed(),
      startYear: 1999,
      startMonthIndex: 11,
    };
    const makeAirport = (
      id: string,
      openedYear: number | null,
      closedYear: number | null,
      active = true,
    ) => ({
      id,
      iata: id,
      icao: `K${id}`,
      name: `Airport ${id}`,
      city: `City ${id}`,
      countryCode: 'US',
      lat: 40,
      lon: -74,
      elevationFt: 10,
      maxRunwayFt: 10_000,
      displayTier: 1 as const,
      active,
      minConnectionMinutes: 60,
      transferFrictionMinutes: 20,
      openedYear,
      closedYear,
    });

    const world = createBaseWorldSeed({
      airports: [
        makeAirport('SMY', 2000, 2000, true),
        makeAirport('PRE', 2000, null, false),
        makeAirport('PST', 2000, null, false),
        makeAirport('MID', 1960, 2000, true),
        makeAirport('OPM', 2000, null, true),
        makeAirport('MUL', 1960, 2000, true),
      ],
      bridges: [],
      affinities: [],
      timeline: [
        {
          id: 'smy-reopen-1995',
          year: 1995,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'SMY',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
        {
          id: 'pre-open-1995',
          year: 1995,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'PRE',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
        {
          id: 'pst-open-2000',
          year: 2000,
          monthIndex: 0,
          targetType: 'airport',
          targetId: 'PST',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
        {
          id: 'mid-extend-2000-jul',
          year: 2000,
          monthIndex: 6,
          targetType: 'airport',
          targetId: 'MID',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
        {
          id: 'opm-delay-2000-jul',
          year: 2000,
          monthIndex: 6,
          targetType: 'airport',
          targetId: 'OPM',
          field: 'active',
          op: 'lifecycle',
          value: false,
        },
        {
          id: 'mul-close-2000-mar',
          year: 2000,
          monthIndex: 2,
          targetType: 'airport',
          targetId: 'MUL',
          field: 'active',
          op: 'lifecycle',
          value: false,
        },
        {
          id: 'mul-reopen-2000-sep',
          year: 2000,
          monthIndex: 8,
          targetType: 'airport',
          targetId: 'MUL',
          field: 'active',
          op: 'lifecycle',
          value: true,
        },
      ],
    });

    const activeById = (turn: number) =>
      Object.fromEntries(
        resolveEffectiveWorld(world, scenario, EMPTY_WORLD_DELTA, turn).demandInput.airports.map(
          (a) => [a.id, a.active],
        ),
      );

    expect(activeById(0)).toEqual({
      SMY: true,
      PRE: true,
      PST: false,
      MID: true,
      OPM: false,
      MUL: true,
    });
    expect(activeById(1)).toEqual({
      SMY: false,
      PRE: false,
      PST: true,
      MID: false,
      OPM: true,
      MUL: false,
    });
    expect(activeById(3)).toEqual({
      SMY: false,
      PRE: false,
      PST: true,
      MID: false,
      OPM: true,
      MUL: false,
    });
    expect(activeById(6)).toEqual({
      SMY: false,
      PRE: false,
      PST: true,
      MID: false,
      OPM: true,
      MUL: false,
    });
    expect(activeById(7)).toEqual({
      SMY: false,
      PRE: false,
      PST: true,
      MID: true,
      OPM: false,
      MUL: false,
    });
    expect(activeById(9)).toEqual({
      SMY: false,
      PRE: false,
      PST: true,
      MID: true,
      OPM: false,
      MUL: true,
    });
  });

  it('skips forbidden prototype keys when indexing manufacturers and aircraft models', () => {
    const baseWorld = createBaseWorldSeed();
    const baseModel = baseWorld.aircraftModels[0];
    const baseManufacturer = baseWorld.manufacturers[0];
    expect(baseModel).toBeDefined();
    expect(baseManufacturer).toBeDefined();
    if (baseModel === undefined || baseManufacturer === undefined) {
      return;
    }

    const world = createBaseWorldSeed({
      manufacturers: [
        baseManufacturer,
        { ...baseManufacturer, id: '__proto__' },
        { ...baseManufacturer, id: 'constructor' },
        { ...baseManufacturer, id: 'prototype' },
      ],
      aircraftModels: [
        baseModel,
        { ...baseModel, id: '__proto__' },
        { ...baseModel, id: 'constructor' },
        { ...baseModel, id: 'prototype' },
      ],
    });
    const resolved = resolveEffectiveWorld(world, createBaseScenarioSeed(), EMPTY_WORLD_DELTA, 0);

    expect(Object.keys(resolved.manufacturersById)).toEqual(['airbus']);
    expect(Object.keys(resolved.aircraftModelsById)).toEqual(['a320neo']);
    expect(Object.prototype.hasOwnProperty.call(resolved.manufacturersById, 'constructor')).toBe(
      false,
    );
    expect(Object.prototype.hasOwnProperty.call(resolved.aircraftModelsById, 'prototype')).toBe(
      false,
    );
  });
});
