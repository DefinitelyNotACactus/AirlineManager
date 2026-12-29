import { describe, expect, it } from 'vitest';
import { DATA_ATTRIBUTIONS } from '@/data/attribution';
import {
  WORLD_SNAPSHOT,
  advanceWorldMonth,
  computeSeasonalFactor,
  formatTurnLabel,
} from '@/data/worldSnapshot';
import { CABIN_CLASSES, resolveDemandTurn } from '@/engine';
import type { WorldSnapshot } from '@/renderer/types';

describe('WORLD_SNAPSHOT and seasonality', () => {
  it('satisfies the engine-agnostic WorldSnapshot contract and spec topology bounds', () => {
    const typedWorld: WorldSnapshot = WORLD_SNAPSHOT;
    expect(typedWorld.asOf).toBe('2026-12');
    expect(typedWorld.startYear).toBe(2026);
    expect(typedWorld.startMonthIndex).toBe(11);

    const { regions, airports, groundBridges, flightEdges } = typedWorld.demandInput;
    expect(regions.length).toBeGreaterThanOrEqual(18);
    expect(regions.length).toBeLessThanOrEqual(25);
    expect(airports.length).toBeGreaterThanOrEqual(28);
    expect(airports.length).toBeLessThanOrEqual(40);
    expect(flightEdges.length).toBeGreaterThanOrEqual(70);
    expect(flightEdges.length).toBeLessThanOrEqual(120);
    expect(Object.keys(typedWorld.airlinesMeta)).toHaveLength(6);

    const airportIdsWithBridge = new Set(groundBridges.map((bridge) => bridge.airportId));
    const pureAirsideHubs = airports.filter((airport) => !airportIdsWithBridge.has(airport.id));
    expect(pureAirsideHubs.length).toBeGreaterThanOrEqual(1);
    expect(pureAirsideHubs.map((airport) => airport.id)).toContain('DOH');

    const airportsByRegion = new Map<string, string[]>();
    for (const bridge of groundBridges) {
      const list = airportsByRegion.get(bridge.regionId) ?? [];
      list.push(bridge.airportId);
      airportsByRegion.set(bridge.regionId, list);
    }
    expect(airportsByRegion.get('ne-br')).toEqual(expect.arrayContaining(['JPA', 'REC', 'NAT']));
    expect(airportsByRegion.get('sao')).toEqual(expect.arrayContaining(['GRU', 'CGH', 'VCP']));
    expect(airportsByRegion.get('nyc')).toEqual(expect.arrayContaining(['JFK', 'EWR']));
    expect(airportsByRegion.get('lon')).toEqual(expect.arrayContaining(['LHR', 'LGW']));
    expect(airportsByRegion.get('tyo')).toEqual(expect.arrayContaining(['HND', 'NRT']));

    const seenCabins = new Set(flightEdges.flatMap((edge) => edge.cabins.map((c) => c.cabin)));
    for (const cabinClass of CABIN_CLASSES) {
      expect(seenCabins.has(cabinClass)).toBe(true);
    }

    const pairSet = new Set(
      flightEdges.map((edge) => `${edge.originAirportId}-${edge.destinationAirportId}`),
    );
    expect(pairSet.has('SIN-SYD')).toBe(true);
    expect(pairSet.has('LAX-HND')).toBe(true);
    expect(pairSet.has('HND-LAX')).toBe(true);
    expect(pairSet.has('SYD-LAX')).toBe(true);
    expect(pairSet.has('LAX-SYD')).toBe(true);
  });

  it('computes non-cumulative hemisphere seasonality without mutating baseline WORLD_SNAPSHOT', () => {
    const baselineSnapshot = JSON.stringify(WORLD_SNAPSHOT.demandInput);
    const turn1 = advanceWorldMonth(WORLD_SNAPSHOT, 1);
    const turn7 = advanceWorldMonth(WORLD_SNAPSHOT, 7);
    const turn13 = advanceWorldMonth(WORLD_SNAPSHOT, 13);

    expect(JSON.stringify(WORLD_SNAPSHOT.demandInput)).toBe(baselineSnapshot);
    expect(turn13).toEqual(turn1);

    const northRegionT1 = turn1.regions.find((region) => region.id === 'lon');
    const northRegionT7 = turn7.regions.find((region) => region.id === 'lon');
    const southRegionT1 = turn1.regions.find((region) => region.id === 'syd');
    const southRegionT7 = turn7.regions.find((region) => region.id === 'syd');
    const eqRegionT1 = turn1.regions.find((region) => region.id === 'sin');
    const eqRegionT7 = turn7.regions.find((region) => region.id === 'sin');

    expect(northRegionT7?.seasonalityFactor).toBeGreaterThan(
      northRegionT1?.seasonalityFactor ?? Infinity,
    );
    expect(southRegionT1?.seasonalityFactor).toBeGreaterThan(
      southRegionT7?.seasonalityFactor ?? Infinity,
    );
    expect(Math.abs((eqRegionT1?.seasonalityFactor ?? 1) - 1)).toBeLessThanOrEqual(0.08 + 1e-12);
    expect(Math.abs((eqRegionT7?.seasonalityFactor ?? 1) - 1)).toBeLessThanOrEqual(0.08 + 1e-12);
    expect(computeSeasonalFactor(0.1, 50, 0)).toBe(0.25);

    expect(formatTurnLabel(2026, 11, 1)).toBe('Dec 2026');
    expect(formatTurnLabel(2026, 11, 2)).toBe('Jan 2027');
    expect(formatTurnLabel(2026, 11, 13)).toBe('Dec 2027');
  });

  it('resolves valid demand snapshots with player revenue and spillover across 12 sequential monthly turns', () => {
    let anySpillover = false;

    for (let turn = 1; turn <= 12; turn += 1) {
      const input = advanceWorldMonth(WORLD_SNAPSHOT, turn);
      const result = resolveDemandTurn(input);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      const playerCabins = result.snapshot.flightCabins.filter(
        (entry) => entry.airlineId === WORLD_SNAPSHOT.playerAirlineId,
      );
      const playerBoarded = playerCabins.reduce((sum, entry) => sum + entry.passengersBoarded, 0);
      const playerRevenue = playerCabins.reduce((sum, entry) => sum + entry.revenue, 0);

      expect(playerBoarded).toBeGreaterThan(0);
      expect(playerRevenue).toBeGreaterThan(0);

      if (result.snapshot.flightCabins.some((entry) => entry.spilledDemand > 0)) {
        anySpillover = true;
      }
    }

    expect(anySpillover).toBe(true);
  }, 30_000);

  it('provides Natural Earth and curated dataset attribution entries', () => {
    expect(DATA_ATTRIBUTIONS.length).toBeGreaterThanOrEqual(2);
    const naturalEarth = DATA_ATTRIBUTIONS.find(
      (entry) => entry.id === 'natural-earth-world-atlas',
    );
    expect(naturalEarth?.source).toContain('Natural Earth');
    expect(naturalEarth?.license).toContain('Public Domain');
  });
});
