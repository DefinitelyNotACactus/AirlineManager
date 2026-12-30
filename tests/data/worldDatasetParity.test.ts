import { describe, expect, it } from 'vitest';
import { DATA_ATTRIBUTIONS } from '@/data/attribution';
import {
  WORLD_SNAPSHOT,
  advanceWorldMonth,
  formatTurnLabel as legacyFormatTurnLabel,
} from '@/data/worldSnapshot';
import {
  CABIN_RANK,
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  EMPTY_WORLD_DELTA,
  compareUtf16,
  formatTurnLabel,
  resolveDemandTurn,
  resolveEffectiveWorld,
  type DemandEngineInput,
  type RegionAffinity,
} from '@/engine';
import { loadDiskDataset, loadDiskJson, resolveDiskWorld } from '@tests/helpers/loadDiskDataset';

interface RawTableShape {
  readonly schemaVersion: number;
  readonly table: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly unknown[])[];
}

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

function normalizeAffinity(affinity: RegionAffinity): RegionAffinity {
  const ordered = compareUtf16(affinity.regionAId, affinity.regionBId) < 0;
  return {
    regionAId: ordered ? affinity.regionAId : affinity.regionBId,
    regionBId: ordered ? affinity.regionBId : affinity.regionAId,
    affinityMultiplier: affinity.affinityMultiplier,
    ...(affinity.railCompetitionFactor !== undefined
      ? { railCompetitionFactor: affinity.railCompetitionFactor }
      : {}),
    ...(affinity.oneWayShareOverride !== undefined
      ? { oneWayShareOverride: affinity.oneWayShareOverride }
      : {}),
  };
}

function canonicalizeDemandInput(input: DemandEngineInput): DemandEngineInput {
  const regions = [...input.regions].sort((a, b) => compareUtf16(a.id, b.id));
  const airports = [...input.airports].sort((a, b) => compareUtf16(a.id, b.id));
  const groundBridges = [...input.groundBridges].sort((a, b) =>
    compareUtf16(`${a.regionId}|${a.airportId}`, `${b.regionId}|${b.airportId}`),
  );
  const affinities = (input.affinities ?? [])
    .map(normalizeAffinity)
    .sort((a, b) => compareUtf16(`${a.regionAId}|${a.regionBId}`, `${b.regionAId}|${b.regionBId}`));
  const flightEdges = [...input.flightEdges]
    .map((edge) => ({
      ...edge,
      cabins: [...edge.cabins].sort((a, b) => CABIN_RANK[a.cabin] - CABIN_RANK[b.cabin]),
    }))
    .sort((a, b) => compareUtf16(a.id, b.id));
  const brandMemories = [...(input.brandMemories ?? [])].sort((a, b) =>
    compareUtf16(`${a.airlineId}|${a.regionId}`, `${b.airlineId}|${b.regionId}`),
  );
  const alliances = [...(input.alliances ?? [])]
    .map((alliance) => ({
      ...alliance,
      airlineIds: [...alliance.airlineIds].sort(compareUtf16),
    }))
    .sort((a, b) => compareUtf16(a.id, b.id));

  return {
    regions,
    affinities,
    airports,
    groundBridges,
    flightEdges,
    brandMemories,
    alliances,
    ...(input.eraConfig !== undefined ? { eraConfig: { ...input.eraConfig } } : {}),
  };
}

describe('static tabular world dataset on disk', () => {
  it('stores all 11 files with valid schemas, strict UTF-16 sorting, and expected counts', () => {
    const dataset = loadDiskDataset();
    expect(dataset.manifest.schemaVersion).toBe(1);
    expect(dataset.manifest.datasetVersion).toBe(DEFAULT_DATASET_VERSION);
    expect(dataset.manifest.asOf).toBe('2026-12');
    expect(dataset.manifest.baseYear).toBe(2026);
    expect(dataset.manifest.defaultScenarioId).toBe(DEFAULT_SCENARIO_ID);
    expect(dataset.manifest.attributions).toEqual(DATA_ATTRIBUTIONS);

    const { worldFiles } = dataset.manifest;
    for (const filePath of [
      worldFiles.regions,
      worldFiles.airports,
      worldFiles.bridges,
      worldFiles.affinities,
      worldFiles.timeline,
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
    expect(dataset.scenarioSeed.airlines).toHaveLength(6);
    expect(dataset.scenarioSeed.flightEdges).toHaveLength(112);
    expect(dataset.scenarioSeed.brandMemories).toHaveLength(20);
    expect(dataset.scenarioSeed.alliances).toHaveLength(2);
    expect(dataset.scenarioSeed.eraConfig).toEqual(WORLD_SNAPSHOT.demandInput.eraConfig);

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

  it('matches WORLD_SNAPSHOT metadata, turn labels, DemandEngineInput, and DemandSnapshot bit-for-bit across turns 0, 5, and 11', () => {
    const dataset = loadDiskDataset();
    const expectedLabels = new Map<number, string>([
      [0, 'Dec 2026'],
      [5, 'May 2027'],
      [11, 'Nov 2027'],
    ]);

    for (const turn of [0, 5, 11]) {
      const legacyTurn = turn + 1;
      const resolved = resolveEffectiveWorld(
        dataset.worldSeed,
        dataset.scenarioSeed,
        EMPTY_WORLD_DELTA,
        turn,
      );
      expect(resolveDiskWorld(turn)).toEqual(resolved);
      expect(resolved.warnings).toEqual([]);
      expect(resolved.previewBaseline).toEqual(WORLD_SNAPSHOT.previewBaseline);
      expect(resolved.asOf).toBe(WORLD_SNAPSHOT.asOf);
      expect(resolved.startYear).toBe(WORLD_SNAPSHOT.startYear);
      expect(resolved.startMonthIndex).toBe(WORLD_SNAPSHOT.startMonthIndex);
      expect(resolved.playerAirlineId).toBe(WORLD_SNAPSHOT.playerAirlineId);

      const newLabel = formatTurnLabel(resolved.startYear, resolved.startMonthIndex, turn);
      const oldLabel = legacyFormatTurnLabel(
        WORLD_SNAPSHOT.startYear,
        WORLD_SNAPSHOT.startMonthIndex,
        legacyTurn,
      );
      expect(newLabel).toBe(expectedLabels.get(turn));
      expect(newLabel).toBe(oldLabel);

      expect(Object.keys(resolved.airportsMeta).sort(compareUtf16)).toEqual(
        Object.keys(WORLD_SNAPSHOT.airportsMeta).sort(compareUtf16),
      );
      for (const [id, legacyMeta] of Object.entries(WORLD_SNAPSHOT.airportsMeta)) {
        const meta = resolved.airportsMeta[id];
        expect(meta).toBeDefined();
        expect({
          id: meta?.id,
          name: meta?.name,
          city: meta?.city,
          countryCode: meta?.countryCode,
        }).toStrictEqual(legacyMeta);
        expect(meta?.iata).toBe(id);
        expect(meta?.icao).toMatch(/^[A-Z0-9]{4}$/);
        expect([1, 2, 3]).toContain(meta?.displayTier);
      }

      expect(Object.keys(resolved.regionsMeta).sort(compareUtf16)).toEqual(
        Object.keys(WORLD_SNAPSHOT.regionsMeta).sort(compareUtf16),
      );
      for (const [id, legacyMeta] of Object.entries(WORLD_SNAPSHOT.regionsMeta)) {
        const meta = resolved.regionsMeta[id];
        expect(meta).toBeDefined();
        expect({
          id: meta?.id,
          name: meta?.name,
          countryCode: meta?.countryCode,
        }).toStrictEqual(legacyMeta);
        expect(meta?.landmassId.length).toBeGreaterThan(0);
        expect(meta?.languageGroup.length).toBeGreaterThan(0);
      }

      expect(Object.keys(resolved.bridgesMeta)).toHaveLength(30);
      for (const bridge of dataset.worldSeed.bridges) {
        const bridgeMeta = resolved.bridgesMeta[`${bridge.regionId}|${bridge.airportId}`];
        expect(bridgeMeta).toBeDefined();
        expect(bridgeMeta?.accessType).not.toBeNull();
      }

      expect(resolved.airlinesMeta).toStrictEqual(WORLD_SNAPSHOT.airlinesMeta);

      const legacyInput = advanceWorldMonth(WORLD_SNAPSHOT, legacyTurn);
      expect(canonicalizeDemandInput(resolved.demandInput)).toStrictEqual(
        canonicalizeDemandInput(legacyInput),
      );

      const newResult = resolveDemandTurn(resolved.demandInput);
      const legacyResult = resolveDemandTurn(legacyInput);
      expect(newResult.ok).toBe(true);
      expect(legacyResult.ok).toBe(true);
      if (!newResult.ok || !legacyResult.ok) {
        return;
      }
      expect(newResult.snapshot).toStrictEqual(legacyResult.snapshot);
    }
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
