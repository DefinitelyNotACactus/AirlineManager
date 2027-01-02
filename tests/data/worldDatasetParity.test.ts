import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  EMPTY_WORLD_DELTA,
  buildDefaultCabinTemplate,
  compareUtf16,
  createEmptyFleetState,
  createInitialState,
  createRoute,
  formatTurnLabel,
  rebaseAirframe,
  resolveDemandTurn,
  resolveEffectiveWorld,
  type DemandDiagnostics,
} from '@/engine';
import { loadDiskDataset, loadDiskJson, resolveDiskWorld } from '@tests/helpers/loadDiskDataset';

interface RawTableShape {
  readonly schemaVersion: number;
  readonly table: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly unknown[])[];
}

interface GoldenTurnExpectation {
  readonly turn: number;
  readonly label: string;
  readonly diagnostics: DemandDiagnostics;
  readonly odMarketsLength: number;
  readonly flightCabinsLength: number;
  readonly regionAirlinesLength: number;
}

const GOLDEN_PREVIEW_BASELINE = {
  cash: 148_500_000,
  profitLoss: 12_400_000,
  debt: 62_000_000,
  cargoTons: 4_820,
};

const GOLDEN_ERA_CONFIG = {
  maxStops: 1,
  minShareCutoff: 0.005,
  maxSpilloverIterations: 10,
  spilloverResidualThreshold: 0.01,
};

const GOLDEN_TURNS: readonly GoldenTurnExpectation[] = [
  {
    turn: 0,
    label: 'Dec 2026',
    diagnostics: {
      totalSystemPotentialDemand: 6628910.657513744,
      reachablePotentialDemand: 4305900.549825194,
      evaluatedOdPairs: 229,
      reachablePaths: 443,
      candidateItineraries: 3170,
      iterationsRun: 5,
      residualSpill: 0,
      totalBoardedTrips: 357384,
      totalDoNotFlyDemand: 3948516.5498251934,
    },
    odMarketsLength: 229,
    flightCabinsLength: 358,
    regionAirlinesLength: 47,
  },
  {
    turn: 5,
    label: 'May 2027',
    diagnostics: {
      totalSystemPotentialDemand: 7262263.267516522,
      reachablePotentialDemand: 4719015.935750847,
      evaluatedOdPairs: 229,
      reachablePaths: 443,
      candidateItineraries: 3170,
      iterationsRun: 4,
      residualSpill: 0,
      totalBoardedTrips: 356473,
      totalDoNotFlyDemand: 4362542.935750849,
    },
    odMarketsLength: 229,
    flightCabinsLength: 358,
    regionAirlinesLength: 47,
  },
  {
    turn: 11,
    label: 'Nov 2027',
    diagnostics: {
      totalSystemPotentialDemand: 6798616.977888129,
      reachablePotentialDemand: 4416594.483864842,
      evaluatedOdPairs: 229,
      reachablePaths: 443,
      candidateItineraries: 3170,
      iterationsRun: 4,
      residualSpill: 0,
      totalBoardedTrips: 357407,
      totalDoNotFlyDemand: 4059187.4838648434,
    },
    odMarketsLength: 229,
    flightCabinsLength: 358,
    regionAirlinesLength: 47,
  },
];

function readRawTable(relativePath: string): RawTableShape {
  const raw = loadDiskJson(relativePath);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`Expected table object at ${relativePath}`);
  }
  if (!('schemaVersion' in raw) || typeof raw.schemaVersion !== 'number') {
    throw new Error(`Expected schemaVersion at ${relativePath}`);
  }
  if (!('table' in raw) || typeof raw.table !== 'string') {
    throw new Error(`Expected table name at ${relativePath}`);
  }
  if (!('columns' in raw) || !Array.isArray(raw.columns)) {
    throw new Error(`Expected columns array at ${relativePath}`);
  }
  if (!('rows' in raw) || !Array.isArray(raw.rows)) {
    throw new Error(`Expected rows array at ${relativePath}`);
  }
  const columns: string[] = [];
  for (const column of raw.columns) {
    if (typeof column !== 'string') {
      throw new Error(`Expected string column header at ${relativePath}`);
    }
    columns.push(column);
  }
  const rows: (readonly unknown[])[] = [];
  for (const row of raw.rows) {
    if (!Array.isArray(row)) {
      throw new Error(`Expected array row at ${relativePath}`);
    }
    rows.push(row);
  }
  return {
    schemaVersion: raw.schemaVersion,
    table: raw.table,
    columns,
    rows,
  };
}

function columnIndex(table: RawTableShape, column: string): number {
  const index = table.columns.indexOf(column);
  if (index === -1) {
    throw new Error(`Missing column "${column}" in table "${table.table}"`);
  }
  return index;
}

function expectStrictlySorted(keys: readonly string[], label: string): void {
  for (let i = 1; i < keys.length; i += 1) {
    const prev = keys[i - 1];
    const curr = keys[i];
    if (prev === undefined || curr === undefined) {
      throw new Error(`Missing key in ${label}`);
    }
    expect(compareUtf16(prev, curr), `${label}: "${prev}" < "${curr}"`).toBeLessThan(0);
  }
}

describe('static tabular world dataset on disk', () => {
  it('stores all 13 files with valid schemas, strict UTF-16 sorting, and expected counts', () => {
    const dataset = loadDiskDataset();
    expect(dataset.manifest.schemaVersion).toBe(1);
    expect(dataset.manifest.datasetVersion).toBe(DEFAULT_DATASET_VERSION);
    expect(dataset.manifest.asOf).toBe('2026-12');
    expect(dataset.manifest.baseYear).toBe(2026);
    expect(dataset.manifest.defaultScenarioId).toBe(DEFAULT_SCENARIO_ID);

    expect(dataset.manifest.attributions).toHaveLength(4);
    for (const entry of dataset.manifest.attributions) {
      expect(entry.title.trim().length).toBeGreaterThan(0);
      expect(entry.source.trim().length).toBeGreaterThan(0);
      expect(entry.license.trim().length).toBeGreaterThan(0);
      expect(entry.summary.trim().length).toBeGreaterThan(0);
    }
    const naturalEarth = dataset.manifest.attributions.find(
      (entry) => entry.id === 'natural-earth-world-atlas',
    );
    expect(naturalEarth?.source).toContain('Natural Earth');
    expect(naturalEarth?.license).toContain('Public Domain');
    const runwaySource = dataset.manifest.attributions.find(
      (entry) => entry.id === 'decea-rotaer-runway-dimensions',
    );
    for (const icao of ['SBGR', 'SBGL', 'SBBR']) {
      expect(runwaySource?.source).toContain(`https://aisweb.decea.mil.br/?codigo=${icao}`);
    }

    const { worldFiles } = dataset.manifest;
    for (const filePath of [
      worldFiles.regions,
      worldFiles.airports,
      worldFiles.bridges,
      worldFiles.affinities,
      worldFiles.timeline,
      worldFiles.manufacturers,
      worldFiles.aircraftModels,
    ]) {
      expect(filePath.startsWith('data/')).toBe(false);
    }
    const defaultScenarioFiles = dataset.manifest.scenarios[DEFAULT_SCENARIO_ID];
    expect(defaultScenarioFiles).toBeDefined();
    if (defaultScenarioFiles === undefined) {
      return;
    }
    for (const filePath of [
      defaultScenarioFiles.scenario,
      defaultScenarioFiles.airlines,
      defaultScenarioFiles.flightEdges,
      defaultScenarioFiles.flightCabins,
      defaultScenarioFiles.brandMemories,
    ]) {
      expect(filePath.startsWith('data/')).toBe(false);
    }

    expect(dataset.worldSeed.regions).toHaveLength(23);
    expect(dataset.worldSeed.airports).toHaveLength(31);
    expect(dataset.worldSeed.bridges).toHaveLength(30);
    expect(dataset.worldSeed.affinities).toHaveLength(11);
    expect(dataset.worldSeed.timeline).toHaveLength(0);
    expect(dataset.worldSeed.manufacturers.map((m) => m.id)).toEqual(['airbus', 'boeing', 'comac']);
    expect(dataset.worldSeed.aircraftModels.map((m) => m.id)).toEqual([
      'a320neo',
      'b777f',
      'b787_9',
      'c919',
    ]);
    expect(dataset.scenarioSeed.airlines).toHaveLength(6);
    expect(dataset.scenarioSeed.flightEdges).toHaveLength(112);
    expect(dataset.scenarioSeed.brandMemories).toHaveLength(20);
    expect(dataset.scenarioSeed.alliances).toHaveLength(2);
    expect(dataset.scenarioSeed.eraConfig).toStrictEqual(GOLDEN_ERA_CONFIG);

    const bridgedAirports = new Set(dataset.worldSeed.bridges.map((b) => b.airportId));
    const pureAirsideHubs = dataset.worldSeed.airports.filter((a) => !bridgedAirports.has(a.id));
    expect(pureAirsideHubs.map((a) => a.id)).toEqual(['DOH']);

    const regionsTable = readRawTable('world/regions.json');
    expect(regionsTable.table).toBe('regions');
    const regionIdIdx = columnIndex(regionsTable, 'id');
    expectStrictlySorted(
      regionsTable.rows.map((row) => String(row[regionIdIdx])),
      'regions',
    );

    const airportsTable = readRawTable('world/airports.json');
    expect(airportsTable.table).toBe('airports');
    const airportIdIdx = columnIndex(airportsTable, 'id');
    expectStrictlySorted(
      airportsTable.rows.map((row) => String(row[airportIdIdx])),
      'airports',
    );

    const bridgesTable = readRawTable('world/bridges.json');
    expect(bridgesTable.table).toBe('bridges');
    const bridgeRegionIdx = columnIndex(bridgesTable, 'regionId');
    const bridgeAirportIdx = columnIndex(bridgesTable, 'airportId');
    expectStrictlySorted(
      bridgesTable.rows.map(
        (row) => `${String(row[bridgeRegionIdx])}|${String(row[bridgeAirportIdx])}`,
      ),
      'bridges',
    );

    const affinitiesTable = readRawTable('world/affinities.json');
    expect(affinitiesTable.table).toBe('affinities');
    const affAIdx = columnIndex(affinitiesTable, 'regionAId');
    const affBIdx = columnIndex(affinitiesTable, 'regionBId');
    const affRailIdx = columnIndex(affinitiesTable, 'railCompetitionFactor');
    const affOneWayIdx = columnIndex(affinitiesTable, 'oneWayShareOverride');
    for (const row of affinitiesTable.rows) {
      expect(compareUtf16(String(row[affAIdx]), String(row[affBIdx]))).toBeLessThan(0);
      expect(row[affRailIdx] === null || typeof row[affRailIdx] === 'number').toBe(true);
      expect(row[affOneWayIdx] === null || typeof row[affOneWayIdx] === 'number').toBe(true);
    }
    expectStrictlySorted(
      affinitiesTable.rows.map((row) => `${String(row[affAIdx])}|${String(row[affBIdx])}`),
      'affinities',
    );

    const timelineTable = readRawTable('world/timeline.json');
    expect(timelineTable.table).toBe('timeline');
    expect(timelineTable.columns).toEqual([
      'id',
      'year',
      'monthIndex',
      'targetType',
      'targetId',
      'field',
      'op',
      'value',
    ]);
    expect(timelineTable.rows).toHaveLength(0);

    const manufacturersTable = readRawTable('world/manufacturers.json');
    expect(manufacturersTable.table).toBe('manufacturers');
    const manufacturerIdIdx = columnIndex(manufacturersTable, 'id');
    expectStrictlySorted(
      manufacturersTable.rows.map((row) => String(row[manufacturerIdIdx])),
      'manufacturers',
    );

    const aircraftModelsTable = readRawTable('world/aircraft-models.json');
    expect(aircraftModelsTable.table).toBe('aircraft_models');
    const modelIdIdx = columnIndex(aircraftModelsTable, 'id');
    const modelCertsIdx = columnIndex(aircraftModelsTable, 'certifications');
    expectStrictlySorted(
      aircraftModelsTable.rows.map((row) => String(row[modelIdIdx])),
      'aircraft_models',
    );
    for (const row of aircraftModelsTable.rows) {
      const tokens = String(row[modelCertsIdx]).split('|');
      expectStrictlySorted(tokens, `certifications:${String(row[modelIdIdx])}`);
    }

    const airlinesTable = readRawTable('scenarios/default/airlines.json');
    expect(airlinesTable.table).toBe('airlines');
    const airlineIdIdx = columnIndex(airlinesTable, 'id');
    const airlineColorIdx = columnIndex(airlinesTable, 'colorHex');
    for (const row of airlinesTable.rows) {
      expect(String(row[airlineColorIdx])).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    expectStrictlySorted(
      airlinesTable.rows.map((row) => String(row[airlineIdIdx])),
      'airlines',
    );

    const edgesTable = readRawTable('scenarios/default/flight-edges.json');
    expect(edgesTable.table).toBe('flight_edges');
    const edgeIdIdx = columnIndex(edgesTable, 'id');
    expectStrictlySorted(
      edgesTable.rows.map((row) => String(row[edgeIdIdx])),
      'flight_edges',
    );

    const cabinsTable = readRawTable('scenarios/default/flight-cabins.json');
    expect(cabinsTable.table).toBe('flight_cabins');
    expect(cabinsTable.rows).toHaveLength(358);
    const cabinEdgeIdx = columnIndex(cabinsTable, 'flightEdgeId');
    const cabinClassIdx = columnIndex(cabinsTable, 'cabin');
    expectStrictlySorted(
      cabinsTable.rows.map((row) => `${String(row[cabinEdgeIdx])}|${String(row[cabinClassIdx])}`),
      'flight_cabins',
    );

    const memoriesTable = readRawTable('scenarios/default/brand-memories.json');
    expect(memoriesTable.table).toBe('brand_memories');
    const memAirlineIdx = columnIndex(memoriesTable, 'airlineId');
    const memRegionIdx = columnIndex(memoriesTable, 'regionId');
    expectStrictlySorted(
      memoriesTable.rows.map((row) => `${String(row[memAirlineIdx])}|${String(row[memRegionIdx])}`),
      'brand_memories',
    );
  });

  it('allows A320neo bases and routes at the documented runways and rejects an unknown runway', () => {
    const world = resolveDiskWorld();
    const model = world.aircraftModelsById['a320neo'];
    if (model === undefined) {
      throw new Error('Missing shipped A320neo model');
    }
    const cabinTemplate = buildDefaultCabinTemplate(world.playerAirlineId, model);
    if (cabinTemplate === null) {
      throw new Error('Missing default A320neo cabin template');
    }
    const airframeId = 'af-000001';
    const state = createInitialState(1, {
      fleet: {
        ...createEmptyFleetState(),
        nextAirframeSeq: 2,
        cabinTemplates: [cabinTemplate],
        airframes: [
          {
            airframeId,
            modelId: model.id,
            ownerId: world.playerAirlineId,
            ownershipType: 'owned',
            status: 'active',
            orderTurn: 0,
            deliveryTurn: 0,
            ageTurns: 0,
            flightHours: 0,
            condition: 1,
            cabinTemplateId: cabinTemplate.templateId,
            homeBaseAirportId: null,
          },
        ],
      },
    });

    for (const [airportId, lengthFt] of Object.entries({ GRU: 12139, GIG: 13123, BSB: 10827 })) {
      expect(world.airportsMeta[airportId]?.maxRunwayFt).toBe(lengthFt);
      expect(rebaseAirframe(state, world, airframeId, airportId).ok).toBe(true);
    }
    const based = rebaseAirframe(state, world, airframeId, 'GRU');
    if (!based.ok) {
      throw new Error(based.message);
    }
    const draft = {
      airframeId,
      airlineId: world.playerAirlineId,
      originAirportId: 'GRU',
      destinationAirportId: 'GIG',
      directionMode: 'round_trip',
      serviceMode: 'both',
      frequencyPerTurn: 4,
      fares: { economy: 100 },
      cargoRatePerTon: 250,
    } satisfies Parameters<typeof createRoute>[2];
    expect(createRoute(based.state, world, draft).ok).toBe(true);
    expect(createRoute(based.state, world, { ...draft, destinationAirportId: 'BSB' }).ok).toBe(
      true,
    );
    expect(world.airportsMeta['CGH']?.maxRunwayFt).toBeNull();
    expect(createRoute(based.state, world, { ...draft, destinationAirportId: 'CGH' })).toEqual({
      ok: false,
      message: 'CGH has no verified runway length on record for Airbus A320neo.',
    });
  });

  it('satisfies golden metadata, turn labels, diagnostics, snapshot lengths, and seasonal variation for turns 0, 5, and 11', () => {
    const dataset = loadDiskDataset();
    const lonSeasonalityByTurn = new Map<number, number>();
    const sydSeasonalityByTurn = new Map<number, number>();
    const potentialDemandByTurn = new Map<number, number>();

    for (const golden of GOLDEN_TURNS) {
      const resolved = resolveEffectiveWorld(
        dataset.worldSeed,
        dataset.scenarioSeed,
        EMPTY_WORLD_DELTA,
        golden.turn,
      );
      expect(resolveDiskWorld(golden.turn)).toEqual(resolved);
      expect(resolved.warnings).toEqual([]);
      expect(resolved.previewBaseline).toStrictEqual(GOLDEN_PREVIEW_BASELINE);
      expect(resolved.asOf).toBe('2026-12');
      expect(resolved.startYear).toBe(2026);
      expect(resolved.startMonthIndex).toBe(11);
      expect(resolved.playerAirlineId).toBe('meridian');

      expect(formatTurnLabel(resolved.startYear, resolved.startMonthIndex, golden.turn)).toBe(
        golden.label,
      );

      expect(Object.keys(resolved.airportsMeta)).toHaveLength(31);
      for (const airport of dataset.worldSeed.airports) {
        const meta = resolved.airportsMeta[airport.id];
        expect(meta).toBeDefined();
        expect(meta?.iata).toBe(airport.id);
        expect(meta?.icao).toMatch(/^[A-Z0-9]{4}$/);
        expect([1, 2, 3]).toContain(meta?.displayTier);
      }

      expect(Object.keys(resolved.regionsMeta)).toHaveLength(23);
      for (const region of dataset.worldSeed.regions) {
        const meta = resolved.regionsMeta[region.id];
        expect(meta).toBeDefined();
        expect(meta?.landmassId).not.toBeNull();
        expect(meta?.landmassId.length).toBeGreaterThan(0);
        expect(meta?.languageGroup).not.toBeNull();
        expect(meta?.languageGroup.length).toBeGreaterThan(0);
      }

      expect(Object.keys(resolved.bridgesMeta)).toHaveLength(30);
      for (const bridge of dataset.worldSeed.bridges) {
        const bridgeMeta = resolved.bridgesMeta[`${bridge.regionId}|${bridge.airportId}`];
        expect(bridgeMeta).toBeDefined();
        expect(bridgeMeta?.accessType).not.toBeNull();
      }

      expect(Object.keys(resolved.airlinesMeta)).toHaveLength(6);
      expect(Object.keys(resolved.manufacturersById).sort(compareUtf16)).toEqual([
        'airbus',
        'boeing',
        'comac',
      ]);
      expect(Object.keys(resolved.aircraftModelsById).sort(compareUtf16)).toEqual([
        'a320neo',
        'b777f',
        'b787_9',
        'c919',
      ]);
      expect(resolved.aircraftModelsById['c919']?.certifications).toEqual(['CAAC']);
      expect(resolved.aircraftModelsById['b777f']?.role).toBe('freighter');
      expect(resolved.aircraftModelsById['b787_9']?.aisleCount).toBe(2);

      const lon = resolved.demandInput.regions.find((region) => region.id === 'lon');
      const syd = resolved.demandInput.regions.find((region) => region.id === 'syd');
      expect(lon).toBeDefined();
      expect(syd).toBeDefined();
      if (lon !== undefined && syd !== undefined) {
        lonSeasonalityByTurn.set(golden.turn, lon.seasonalityFactor);
        sydSeasonalityByTurn.set(golden.turn, syd.seasonalityFactor);
      }

      const result = resolveDemandTurn(resolved.demandInput);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      expect(result.snapshot.diagnostics).toStrictEqual(golden.diagnostics);
      expect(result.snapshot.odMarkets).toHaveLength(golden.odMarketsLength);
      expect(result.snapshot.flightCabins).toHaveLength(golden.flightCabinsLength);
      expect(result.snapshot.regionAirlines).toHaveLength(golden.regionAirlinesLength);
      potentialDemandByTurn.set(
        golden.turn,
        result.snapshot.diagnostics.totalSystemPotentialDemand,
      );
    }

    expect(lonSeasonalityByTurn.get(5)).toBeGreaterThan(lonSeasonalityByTurn.get(0) ?? Infinity);
    expect(lonSeasonalityByTurn.get(5)).toBeGreaterThan(lonSeasonalityByTurn.get(11) ?? Infinity);
    expect(sydSeasonalityByTurn.get(0)).toBeGreaterThan(sydSeasonalityByTurn.get(5) ?? Infinity);
    expect(sydSeasonalityByTurn.get(11)).toBeGreaterThan(sydSeasonalityByTurn.get(5) ?? Infinity);
    expect(new Set(potentialDemandByTurn.values()).size).toBe(3);
  }, 30_000);

  it('rejects escaping paths and unknown or prototype-polluting scenario IDs in disk loader helper', () => {
    expect(() => loadDiskJson('../package.json')).toThrow(/escapes data root/i);
    expect(() => loadDiskJson('../data-sibling/manifest.json')).toThrow(/escapes data root/i);
    expect(() => loadDiskJson('/etc/passwd')).toThrow(/escapes data root/i);
    expect(() => loadDiskJson('')).toThrow(/escapes data root/i);
    expect(() => loadDiskJson('.')).toThrow(/escapes data root/i);

    expect(() => loadDiskDataset('nonexistent-scenario')).toThrow(/scenario not found/i);
    expect(() => loadDiskDataset('__proto__')).toThrow(/scenario not found/i);
    expect(() => loadDiskDataset('constructor')).toThrow(/scenario not found/i);
    expect(() => loadDiskDataset('toString')).toThrow(/scenario not found/i);
  });
});
