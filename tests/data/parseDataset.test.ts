import { describe, expect, it } from 'vitest';
import type { ScenarioSeed, WorldSeed } from '@/engine';
import {
  encodeScenarioSeed,
  encodeWorldSeed,
  type DatasetManifest,
  type RawDatasetFiles,
} from '@/data/codecs';
import { parseWorldDataset } from '@/data/parseDataset';

function createDatasetFiles(): RawDatasetFiles {
  const manifest: DatasetManifest = {
    schemaVersion: 1,
    datasetVersion: 'world-test-2026.1',
    asOf: '2026-12',
    baseYear: 2026,
    defaultScenarioId: 'default',
    attributions: [],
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

  const scenarioSeed: ScenarioSeed = {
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

  const encodedWorld = encodeWorldSeed(worldSeed);
  const encodedScenario = encodeScenarioSeed(scenarioSeed);
  if (!encodedWorld.ok || !encodedScenario.ok) {
    throw new Error('Fixture encoding failed.');
  }

  return {
    manifest,
    world: encodedWorld.value,
    scenario: encodedScenario.value,
  };
}

describe('parseWorldDataset', () => {
  it('parses a complete dataset using defaultScenarioId', () => {
    const result = parseWorldDataset(createDatasetFiles());
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.manifest.defaultScenarioId).toBe('default');
    expect(result.value.worldSeed.regions).toHaveLength(2);
    expect(result.value.scenarioSeed.id).toBe('default');
  });

  it('rejects unknown or forbidden scenarioId and scenario ID mismatch', () => {
    const files = createDatasetFiles();
    expect(parseWorldDataset(files, 'unknown').ok).toBe(false);
    expect(parseWorldDataset(files, '__proto__').ok).toBe(false);
    expect(parseWorldDataset(files, 'toString').ok).toBe(false);
    expect(parseWorldDataset(files, 'alt').ok).toBe(false);

    const altScenario = files.scenario.scenario as Record<string, unknown>;
    const altResult = parseWorldDataset(
      {
        ...files,
        scenario: {
          ...files.scenario,
          scenario: { ...altScenario, id: 'alt' },
        },
      },
      'alt',
    );
    expect(altResult.ok).toBe(true);
    if (altResult.ok) {
      expect(altResult.value.scenarioSeed.id).toBe('alt');
    }
  });

  it('accepts historical and boundary start years against manifest baseYear and rejects invalid years', () => {
    const files = createDatasetFiles();
    const scenario = files.scenario.scenario as Record<string, unknown>;

    for (const validYear of [1900, 1970, 1990, 2200]) {
      const result = parseWorldDataset({
        ...files,
        scenario: {
          ...files.scenario,
          scenario: { ...scenario, startYear: validYear },
        },
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.value.manifest.baseYear).toBe(2026);
        expect(result.value.scenarioSeed.startYear).toBe(validYear);
      }
    }

    for (const invalidYear of [1899, 2201, 1990.5, Number.NaN]) {
      const result = parseWorldDataset({
        ...files,
        scenario: {
          ...files.scenario,
          scenario: { ...scenario, startYear: invalidYear },
        },
      });
      expect(result).toEqual({ ok: false, message: 'Scenario configuration is invalid.' });
    }
  });

  it('rejects malformed root payloads and never throws on hostile getters', () => {
    expect(parseWorldDataset(null as unknown as RawDatasetFiles).ok).toBe(false);
    expect(parseWorldDataset([] as unknown as RawDatasetFiles).ok).toBe(false);
    const files = createDatasetFiles();
    expect(parseWorldDataset({ ...files, manifest: null }).ok).toBe(false);
    expect(
      parseWorldDataset({ ...files, world: null as unknown as RawDatasetFiles['world'] }).ok,
    ).toBe(false);
    expect(
      parseWorldDataset({ ...files, scenario: null as unknown as RawDatasetFiles['scenario'] }).ok,
    ).toBe(false);

    const hostile = {
      get manifest(): unknown {
        throw new Error('boom');
      },
      world: files.world,
      scenario: files.scenario,
    };
    const result = parseWorldDataset(hostile);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).not.toMatch(/boom|error/i);
    }
  });
});
