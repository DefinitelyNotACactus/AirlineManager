import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DATASET_VERSION,
  DEFAULT_SCENARIO_ID,
  buildDefaultCabinTemplate,
  createEmptyWorldDelta,
  createInitialState,
  createRoute,
  pauseRoute,
  projectFleetToFlightEdges,
  resolveDemandTurn,
  resolveEffectiveWorld,
  resolveSimulationTurn,
  type AirframeInstance,
  type AirportNode,
  type CargoSnapshot,
  type DemandDiagnostics,
  type DemandSnapshot,
  type FlightCabinSnapshot,
  type FlightCargoSnapshot,
  type FlightEdge,
  type GroundBridge,
  type OdMarketSnapshot,
  type RegionAirlineSnapshot,
  type RegionDisplayMeta,
  type RegionNode,
  type ResolvedWorld,
  type SimulationState,
} from '@/engine';
import { loadDiskDataset, resolveDiskWorld } from '@tests/helpers/loadDiskDataset';
import {
  ROUTE_COLOR_HIGH_LOAD_HEX,
  ROUTE_COLOR_NORMAL_HEX,
  ROUTE_COLOR_SPILL_HEX,
} from '@/renderer/math/colors';
import {
  computeCameraBasis,
  isPerspectivePointVisible,
  projectPoint,
} from '@/renderer/math/cameraMath';
import { pickEntity } from '@/renderer/math/picking';
import {
  computeArcFrame,
  evaluateGreatCirclePoint,
  latLonToUnitVec3,
  lengthVec3,
} from '@/renderer/math/spherical';
import {
  CAMERA_PRESET_GLOBAL,
  ROUTE_BASE_RADIUS,
  ROUTE_MAX_ARCH_HEIGHT,
  type GlobeFilters,
} from '@/renderer/types';
import {
  CABIN_BIT_MASK,
  MAX_GLOBAL_OD_CHORDS,
  MAX_REGION_OD_CHORDS,
  buildGlobeViewModel,
  filterVisibleRoutes,
  getSelectedAirportOdChords,
  isRouteVisible,
  resolveLegSlice,
  resolveRouteSlice,
} from '@/renderer/viewModel';

const EMPTY_DIAGNOSTICS: DemandDiagnostics = {
  totalSystemPotentialDemand: 0,
  reachablePotentialDemand: 0,
  evaluatedOdPairs: 0,
  reachablePaths: 0,
  candidateItineraries: 0,
  iterationsRun: 0,
  residualSpill: 0,
  totalBoardedTrips: 0,
  totalDoNotFlyDemand: 0,
};

function makeEmptySnapshot(): DemandSnapshot {
  return {
    flightCabins: [],
    odMarkets: [],
    regionAirlines: [],
    diagnostics: EMPTY_DIAGNOSTICS,
  };
}

function makeFixtureWorld(): ResolvedWorld {
  const regions: readonly RegionNode[] = [
    {
      id: 'reg-b',
      lat: 40.71,
      lon: -74.01,
      population: 10_000_000,
      gdpPerCapita: 60_000,
      tourismAppeal: 0.8,
      businessIndex: 0.9,
      seasonalityFactor: 1,
    },
    {
      id: 'reg-a',
      lat: -23.55,
      lon: -46.63,
      population: 15_000_000,
      gdpPerCapita: 25_000,
      tourismAppeal: 0.6,
      businessIndex: 0.8,
      seasonalityFactor: 1,
    },
    {
      id: 'reg-c',
      lat: 51.51,
      lon: -0.13,
      population: 12_000_000,
      gdpPerCapita: 55_000,
      tourismAppeal: 0.85,
      businessIndex: 0.92,
      seasonalityFactor: 1,
    },
  ];

  const airports: readonly AirportNode[] = [
    {
      id: 'BBB',
      lat: 40.64,
      lon: -73.78,
      active: true,
      minConnectionMinutes: 60,
      transferFrictionMinutes: 20,
    },
    {
      id: 'HUB',
      lat: 25.27,
      lon: 51.61,
      active: true,
      minConnectionMinutes: 45,
      transferFrictionMinutes: 12,
    },
    {
      id: 'OFF',
      lat: 10,
      lon: 10,
      active: false,
      minConnectionMinutes: 45,
      transferFrictionMinutes: 12,
    },
    {
      id: 'AAA',
      lat: -23.43,
      lon: -46.47,
      active: true,
      minConnectionMinutes: 60,
      transferFrictionMinutes: 20,
    },
    {
      id: 'COI',
      lat: -23.43,
      lon: -46.47,
      active: true,
      minConnectionMinutes: 45,
      transferFrictionMinutes: 15,
    },
    {
      id: 'CCC',
      lat: 51.47,
      lon: -0.45,
      active: true,
      minConnectionMinutes: 60,
      transferFrictionMinutes: 20,
    },
  ];

  const groundBridges: readonly GroundBridge[] = [
    { regionId: 'reg-b', airportId: 'BBB', travelMinutes: 40, transitCost: 20 },
    { regionId: 'reg-a', airportId: 'AAA', travelMinutes: 45, transitCost: 14 },
    { regionId: 'reg-c', airportId: 'CCC', travelMinutes: 35, transitCost: 22 },
    { regionId: 'reg-a', airportId: 'AAA', travelMinutes: 45, transitCost: 14 },
    { regionId: 'reg-a', airportId: 'OFF', travelMinutes: 20, transitCost: 5 },
    { regionId: 'missing-reg', airportId: 'AAA', travelMinutes: 20, transitCost: 5 },
  ];

  const flightEdges: readonly FlightEdge[] = [
    {
      id: 'r-ba',
      airlineId: 'air-2',
      originAirportId: 'BBB',
      destinationAirportId: 'AAA',
      frequencyPerTurn: 20,
      flightMinutes: 580,
      reliability: 0.92,
      groundQuality: 0.8,
      cabins: [
        { cabin: 'economy', seatsOffered: 200, fare: 400, quality: 0.6 },
        { cabin: 'business', seatsOffered: 40, fare: 1_800, quality: 0.85 },
      ],
    },
    {
      id: 'r-ab',
      airlineId: 'air-1',
      originAirportId: 'AAA',
      destinationAirportId: 'BBB',
      frequencyPerTurn: 20,
      flightMinutes: 585,
      reliability: 0.93,
      groundQuality: 0.82,
      cabins: [
        { cabin: 'economy', seatsOffered: 100, fare: 450, quality: 0.65 },
        { cabin: 'business', seatsOffered: 20, fare: 2_000, quality: 0.88 },
      ],
    },
    {
      id: 'r-hub',
      airlineId: 'air-1',
      originAirportId: 'AAA',
      destinationAirportId: 'HUB',
      frequencyPerTurn: 10,
      flightMinutes: 890,
      reliability: 0.92,
      groundQuality: 0.85,
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 700, quality: 0.7 }],
    },
    {
      id: 'r-coincident',
      airlineId: 'air-1',
      originAirportId: 'AAA',
      destinationAirportId: 'COI',
      frequencyPerTurn: 5,
      flightMinutes: 30,
      reliability: 0.9,
      groundQuality: 0.7,
      cabins: [{ cabin: 'economy', seatsOffered: 50, fare: 100, quality: 0.6 }],
    },
    {
      id: 'r-off',
      airlineId: 'air-1',
      originAirportId: 'AAA',
      destinationAirportId: 'OFF',
      frequencyPerTurn: 5,
      flightMinutes: 120,
      reliability: 0.9,
      groundQuality: 0.7,
      cabins: [{ cabin: 'economy', seatsOffered: 50, fare: 200, quality: 0.6 }],
    },
    {
      id: 'r-empty',
      airlineId: 'air-3',
      originAirportId: 'BBB',
      destinationAirportId: 'CCC',
      frequencyPerTurn: 10,
      flightMinutes: 420,
      reliability: 0.9,
      groundQuality: 0.8,
      cabins: [{ cabin: 'first', seatsOffered: 10, fare: 4_000, quality: 0.95 }],
    },
  ];

  return {
    asOf: '2026-12',
    datasetVersion: DEFAULT_DATASET_VERSION,
    scenarioId: DEFAULT_SCENARIO_ID,
    startYear: 2026,
    startMonthIndex: 11,
    playerAirlineId: 'air-1',
    demandInput: {
      regions,
      airports,
      groundBridges,
      flightEdges,
    },
    airportsMeta: {
      AAA: {
        id: 'AAA',
        iata: 'AAA',
        icao: 'SAAA',
        name: 'Alpha',
        city: 'Alpha City',
        countryCode: 'BR',
        elevationFt: 2461,
        maxRunwayFt: 12139,
        displayTier: 1,
        openedYear: null,
        closedYear: null,
      },
      BBB: {
        id: 'BBB',
        iata: 'BBB',
        icao: 'KBBB',
        name: 'Beta',
        city: 'Beta City',
        countryCode: 'US',
        elevationFt: 13,
        maxRunwayFt: 14511,
        displayTier: 1,
        openedYear: null,
        closedYear: null,
      },
      HUB: {
        id: 'HUB',
        iata: 'HUB',
        icao: 'OTHH',
        name: 'Airside Hub',
        city: 'Hub City',
        countryCode: 'QA',
        elevationFt: 13,
        maxRunwayFt: 15912,
        displayTier: 1,
        openedYear: null,
        closedYear: null,
      },
    },
    regionsMeta: {
      'reg-a': {
        id: 'reg-a',
        name: 'Region A',
        countryCode: 'BR',
        landmassId: 'south-america',
        languageGroup: 'portuguese',
      },
      'reg-b': {
        id: 'reg-b',
        name: 'Region B',
        countryCode: 'US',
        landmassId: 'north-america',
        languageGroup: 'english',
      },
      'reg-c': {
        id: 'reg-c',
        name: 'Region C',
        countryCode: 'GB',
        landmassId: 'great-britain',
        languageGroup: 'english',
      },
    },
    bridgesMeta: {
      'reg-a|AAA': {
        id: 'reg-a|AAA',
        regionId: 'reg-a',
        airportId: 'AAA',
        accessType: 'metro',
      },
      'reg-b|BBB': {
        id: 'reg-b|BBB',
        regionId: 'reg-b',
        airportId: 'BBB',
        accessType: 'urban',
      },
      'reg-c|CCC': {
        id: 'reg-c|CCC',
        regionId: 'reg-c',
        airportId: 'CCC',
        accessType: 'rail',
      },
    },
    airlinesMeta: {
      'air-1': { id: 'air-1', name: 'Meridian Test', iataCode: 'MT', colorHex: 0x38bdf8 },
      'air-2': { id: 'air-2', name: 'Beta Air', iataCode: 'BA', colorHex: 0xfbbf24 },
    },
    manufacturersById: {},
    aircraftModelsById: {},
    previewBaseline: {
      cash: 1,
      profitLoss: 2,
      debt: 3,
      cargoTons: 4,
    },
    warnings: [],
  };
}

function makeFixtureSnapshot(): DemandSnapshot {
  const flightCabins: readonly FlightCabinSnapshot[] = [
    {
      flightEdgeId: 'r-ab',
      airlineId: 'air-1',
      originAirportId: 'AAA',
      destinationAirportId: 'BBB',
      cabin: 'business',
      seatsOffered: 20,
      passengersBoarded: 16,
      localPassengers: 12,
      connectingPassengers: 4,
      roundTripPassengers: 14,
      oneWayPassengers: 2,
      passengersBySegment: { budget: 0, leisure: 2, business: 10, first: 4 },
      loadFactor: 0.8,
      revenue: 32_000,
      spilledDemand: 0,
    },
    {
      flightEdgeId: 'r-ab',
      airlineId: 'air-1',
      originAirportId: 'AAA',
      destinationAirportId: 'BBB',
      cabin: 'economy',
      seatsOffered: 100,
      passengersBoarded: 100,
      localPassengers: 70,
      connectingPassengers: 30,
      roundTripPassengers: 80,
      oneWayPassengers: 20,
      passengersBySegment: { budget: 50, leisure: 40, business: 10, first: 0 },
      loadFactor: 1.0,
      revenue: 45_000,
      spilledDemand: 18,
    },
    {
      flightEdgeId: 'r-ba',
      airlineId: 'air-2',
      originAirportId: 'BBB',
      destinationAirportId: 'AAA',
      cabin: 'economy',
      seatsOffered: 200,
      passengersBoarded: 100,
      localPassengers: 80,
      connectingPassengers: 20,
      roundTripPassengers: 80,
      oneWayPassengers: 20,
      passengersBySegment: { budget: 40, leisure: 50, business: 10, first: 0 },
      loadFactor: 0.5,
      revenue: 40_000,
      spilledDemand: 0,
    },
    {
      flightEdgeId: 'r-hub',
      airlineId: 'air-1',
      originAirportId: 'AAA',
      destinationAirportId: 'HUB',
      cabin: 'economy',
      seatsOffered: 100,
      passengersBoarded: 80,
      localPassengers: 0,
      connectingPassengers: 80,
      roundTripPassengers: 60,
      oneWayPassengers: 20,
      passengersBySegment: { budget: 20, leisure: 40, business: 20, first: 0 },
      loadFactor: 0.8,
      revenue: 56_000,
      spilledDemand: 0,
    },
  ];

  const odMarkets: readonly OdMarketSnapshot[] = [
    {
      originRegionId: 'reg-b',
      destinationRegionId: 'reg-a',
      distanceKm: 7_680,
      potentialDemand: 400,
      boardedDemand: 180,
      doNotFlyDemand: 220,
      spilledDemand: 10,
      directShare: 0.8,
      connectingShare: 0.2,
      bySegment: {
        budget: { potentialDemand: 100, boardedDemand: 45, doNotFlyDemand: 55, spilledDemand: 2 },
        leisure: { potentialDemand: 150, boardedDemand: 70, doNotFlyDemand: 80, spilledDemand: 4 },
        business: { potentialDemand: 100, boardedDemand: 45, doNotFlyDemand: 55, spilledDemand: 3 },
        first: { potentialDemand: 50, boardedDemand: 20, doNotFlyDemand: 30, spilledDemand: 1 },
      },
      airlineShares: [{ airlineId: 'air-2', boardedDemand: 180, marketShare: 1 }],
    },
    {
      originRegionId: 'reg-a',
      destinationRegionId: 'reg-b',
      distanceKm: 7_680,
      potentialDemand: 500,
      boardedDemand: 220,
      doNotFlyDemand: 280,
      spilledDemand: 8,
      directShare: 0.85,
      connectingShare: 0.15,
      bySegment: {
        budget: { potentialDemand: 120, boardedDemand: 55, doNotFlyDemand: 65, spilledDemand: 2 },
        leisure: { potentialDemand: 180, boardedDemand: 80, doNotFlyDemand: 100, spilledDemand: 3 },
        business: { potentialDemand: 140, boardedDemand: 60, doNotFlyDemand: 80, spilledDemand: 2 },
        first: { potentialDemand: 60, boardedDemand: 25, doNotFlyDemand: 35, spilledDemand: 1 },
      },
      airlineShares: [{ airlineId: 'air-1', boardedDemand: 220, marketShare: 1 }],
    },
    {
      originRegionId: 'reg-a',
      destinationRegionId: 'unknown-region',
      distanceKm: 1_000,
      potentialDemand: 999,
      boardedDemand: 0,
      doNotFlyDemand: 999,
      spilledDemand: 0,
      directShare: 0,
      connectingShare: 0,
      bySegment: {
        budget: { potentialDemand: 999, boardedDemand: 0, doNotFlyDemand: 999, spilledDemand: 0 },
        leisure: { potentialDemand: 0, boardedDemand: 0, doNotFlyDemand: 0, spilledDemand: 0 },
        business: { potentialDemand: 0, boardedDemand: 0, doNotFlyDemand: 0, spilledDemand: 0 },
        first: { potentialDemand: 0, boardedDemand: 0, doNotFlyDemand: 0, spilledDemand: 0 },
      },
      airlineShares: [],
    },
  ];

  const regionAirlines: readonly RegionAirlineSnapshot[] = [
    {
      regionId: 'reg-a',
      airlineId: 'air-2',
      originPassengersBoarded: 50,
      marketShare: 0.25,
      awareness: 0.6,
      reputation: 0.7,
      ffpLockIn: 0.2,
    },
    {
      regionId: 'reg-a',
      airlineId: 'air-1',
      originPassengersBoarded: 150,
      marketShare: 0.75,
      awareness: 0.9,
      reputation: 0.85,
      ffpLockIn: 0.5,
    },
  ];

  return {
    flightCabins,
    odMarkets,
    regionAirlines,
    diagnostics: EMPTY_DIAGNOSTICS,
  };
}

function rotateArray<T>(items: readonly T[], offset: number): readonly T[] {
  if (items.length === 0) {
    return [];
  }
  const shift = ((offset % items.length) + items.length) % items.length;
  return [...items.slice(shift), ...items.slice(0, shift)];
}

describe('buildGlobeViewModel', () => {
  it('excludes inactive airports, detects pure airside hubs, and computes bidirectional throughput', () => {
    const vm = buildGlobeViewModel(makeFixtureWorld(), makeFixtureSnapshot(), 1);

    expect(vm.airports.map((a) => a.id)).toEqual(['AAA', 'BBB', 'CCC', 'COI', 'HUB']);
    expect(vm.airportsById['OFF']).toBeUndefined();

    const hub = vm.airportsById['HUB'];
    expect(hub?.isPureAirsideHub).toBe(true);
    expect(hub?.regionIds).toEqual([]);
    expect(hub?.boardedTotal).toBe(80);
    expect(hub?.spilledTotal).toBe(0);
    expect(hub?.name).toBe('Airside Hub');

    const aaa = vm.airportsById['AAA'];
    expect(aaa?.isPureAirsideHub).toBe(false);
    expect(aaa?.regionIds).toEqual(['reg-a']);
    expect(aaa?.boardedTotal).toBe(16 + 100 + 100 + 80);
    expect(aaa?.spilledTotal).toBe(18);
    expect(aaa?.routeCount).toBe(3);
    expect(aaa?.airlineIds).toEqual(['air-1', 'air-2']);

    const ccc = vm.airportsById['CCC'];
    expect(ccc?.name).toBe('CCC');
    expect(ccc?.countryCode).toBe('');
  });

  it('groups flightCabins N:1 onto routes with cabinMask, per-cabin slices, and zero-seat fallback', () => {
    const vm = buildGlobeViewModel(makeFixtureWorld(), makeFixtureSnapshot(), 3);

    expect(vm.turnNumber).toBe(3);
    const ab = vm.routesById['air-1|AAA|BBB'];
    expect(ab).toBeDefined();
    if (ab === undefined) {
      return;
    }
    expect(ab.minAirportId).toBe('AAA');
    expect(ab.maxAirportId).toBe('BBB');
    expect(ab.forwardLeg?.flightEdgeIds).toEqual(['r-ab']);
    expect(ab.reverseLeg).toBeNull();
    expect(ab.cabinMask).toBe(CABIN_BIT_MASK.economy | CABIN_BIT_MASK.business);
    expect(ab.seatsOffered).toBe(120);
    expect(ab.passengersBoarded).toBe(116);
    expect(ab.revenue).toBe(77_000);
    expect(ab.spilledDemand).toBe(18);
    expect(ab.colorHex).toBe(ROUTE_COLOR_SPILL_HEX);
    expect(ab.apexRadius).toBeLessThanOrEqual(ROUTE_BASE_RADIUS + ROUTE_MAX_ARCH_HEIGHT + 1e-12);
    expect(ab.cabins.economy?.colorHex).toBe(ROUTE_COLOR_SPILL_HEX);
    expect(ab.cabins.business?.colorHex).toBe(ROUTE_COLOR_HIGH_LOAD_HEX);
    expect(ab.cabins.first).toBeUndefined();

    const ba = vm.routesById['air-2|AAA|BBB'];
    expect(ba?.minAirportId).toBe('AAA');
    expect(ba?.maxAirportId).toBe('BBB');
    expect(ba?.forwardLeg).toBeNull();
    expect(ba?.reverseLeg?.originAirportId).toBe('BBB');
    expect(ba?.reverseLeg?.destinationAirportId).toBe('AAA');
    expect(ba?.reverseLeg?.flightEdgeIds).toEqual(['r-ba']);
    expect(ba?.colorHex).toBe(ROUTE_COLOR_NORMAL_HEX);

    const emptyRoute = vm.routesById['air-3|BBB|CCC'];
    expect(emptyRoute?.seatsOffered).toBe(0);
    expect(emptyRoute?.loadFactor).toBe(0);
    expect(emptyRoute?.cabinMask).toBe(0);
    expect(emptyRoute?.airlineName).toBe('air-3');
    expect(vm.airlinesById['air-3']?.iataCode).toBe('AI');

    expect(vm.playerBoardedTotal).toBe(16 + 100 + 80);
    expect(vm.playerRevenueTotal).toBe(32_000 + 45_000 + 56_000);
    expect(vm.playerSpilledTotal).toBe(18);
  });

  it('fans multi-carrier corridors sharing (minAirportId, maxAirportId) sorted by compareUtf16(airlineId)', () => {
    const vm = buildGlobeViewModel(makeFixtureWorld(), makeFixtureSnapshot(), 1);
    const ab = vm.routesById['air-1|AAA|BBB'];
    const ba = vm.routesById['air-2|AAA|BBB'];
    expect(ab).toBeDefined();
    expect(ba).toBeDefined();
    if (ab === undefined || ba === undefined) {
      return;
    }

    expect(ab.startUnit).toEqual(ba.startUnit);
    expect(ab.endUnit).toEqual(ba.endUnit);
    expect(ab.laneRank).toBe(-0.5);
    expect(ba.laneRank).toBe(0.5);

    const frameAB = computeArcFrame(ab.startUnit, ab.endUnit);
    const frameBA = computeArcFrame(ba.startUnit, ba.endUnit);
    expect(frameAB).not.toBeNull();
    expect(frameBA).not.toBeNull();
    if (frameAB === null || frameBA === null) {
      return;
    }

    const midAB = evaluateGreatCirclePoint(frameAB, ab.startUnit, ab.endUnit, 0.5, ab.laneRank);
    const midBA = evaluateGreatCirclePoint(frameBA, ba.startUnit, ba.endUnit, 0.5, ba.laneRank);
    const separation = lengthVec3({
      x: midAB.x - midBA.x,
      y: midAB.y - midBA.y,
      z: midAB.z - midBA.z,
    });
    expect(separation).toBeGreaterThan(0.008);
  });

  it('collapses opposite-direction same-airline edges into one corridor with bottleneck LF and corridor routeCount', () => {
    const baseWorld = makeFixtureWorld();
    const baseSnapshot = makeFixtureSnapshot();
    const world: ResolvedWorld = {
      ...baseWorld,
      demandInput: {
        ...baseWorld.demandInput,
        flightEdges: [
          {
            id: 'e-fwd',
            airlineId: 'air-1',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            frequencyPerTurn: 10,
            flightMinutes: 580,
            reliability: 0.92,
            groundQuality: 0.8,
            cabins: [
              { cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 },
              { cabin: 'business', seatsOffered: 20, fare: 1_800, quality: 0.85 },
            ],
          },
          {
            id: 'e-rev',
            airlineId: 'air-1',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            frequencyPerTurn: 10,
            flightMinutes: 585,
            reliability: 0.92,
            groundQuality: 0.8,
            cabins: [
              { cabin: 'economy', seatsOffered: 200, fare: 420, quality: 0.6 },
              { cabin: 'first', seatsOffered: 10, fare: 4_000, quality: 0.95 },
            ],
          },
        ],
      },
    };
    const snapshot: DemandSnapshot = {
      ...baseSnapshot,
      flightCabins: [
        {
          flightEdgeId: 'e-fwd',
          airlineId: 'air-1',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          cabin: 'economy',
          seatsOffered: 100,
          passengersBoarded: 90,
          localPassengers: 70,
          connectingPassengers: 20,
          roundTripPassengers: 60,
          oneWayPassengers: 30,
          passengersBySegment: { budget: 30, leisure: 40, business: 20, first: 0 },
          loadFactor: 0.9,
          revenue: 36_000,
          spilledDemand: 5,
        },
        {
          flightEdgeId: 'e-fwd',
          airlineId: 'air-1',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          cabin: 'business',
          seatsOffered: 20,
          passengersBoarded: 10,
          localPassengers: 8,
          connectingPassengers: 2,
          roundTripPassengers: 6,
          oneWayPassengers: 4,
          passengersBySegment: { budget: 0, leisure: 2, business: 8, first: 0 },
          loadFactor: 0.5,
          revenue: 18_000,
          spilledDemand: 0,
        },
        {
          flightEdgeId: 'e-rev',
          airlineId: 'air-1',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          cabin: 'economy',
          seatsOffered: 200,
          passengersBoarded: 80,
          localPassengers: 60,
          connectingPassengers: 20,
          roundTripPassengers: 50,
          oneWayPassengers: 30,
          passengersBySegment: { budget: 20, leisure: 50, business: 10, first: 0 },
          loadFactor: 0.4,
          revenue: 33_600,
          spilledDemand: 0,
        },
        {
          flightEdgeId: 'e-rev',
          airlineId: 'air-1',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          cabin: 'first',
          seatsOffered: 10,
          passengersBoarded: 6,
          localPassengers: 6,
          connectingPassengers: 0,
          roundTripPassengers: 4,
          oneWayPassengers: 2,
          passengersBySegment: { budget: 0, leisure: 0, business: 1, first: 5 },
          loadFactor: 0.6,
          revenue: 24_000,
          spilledDemand: 0,
        },
      ],
    };

    const vm = buildGlobeViewModel(world, snapshot, 1);
    expect(vm.routes).toHaveLength(1);
    const corridor = vm.routesById['air-1|AAA|BBB'];
    expect(corridor).toBeDefined();
    if (corridor === undefined) {
      return;
    }

    expect(corridor.laneRank).toBe(0);
    expect(corridor.forwardLeg?.originAirportId).toBe('AAA');
    expect(corridor.forwardLeg?.destinationAirportId).toBe('BBB');
    expect(corridor.reverseLeg?.originAirportId).toBe('BBB');
    expect(corridor.reverseLeg?.destinationAirportId).toBe('AAA');
    const aaaAirport = world.demandInput.airports.find((airport) => airport.id === 'AAA');
    const bbbAirport = world.demandInput.airports.find((airport) => airport.id === 'BBB');
    expect(aaaAirport).toBeDefined();
    expect(bbbAirport).toBeDefined();
    if (aaaAirport === undefined || bbbAirport === undefined) {
      return;
    }
    expect(corridor.startUnit).toEqual(latLonToUnitVec3(aaaAirport));
    expect(corridor.endUnit).toEqual(latLonToUnitVec3(bbbAirport));

    expect(corridor.cabinMask).toBe(
      CABIN_BIT_MASK.economy | CABIN_BIT_MASK.business | CABIN_BIT_MASK.first,
    );
    expect(corridor.seatsOffered).toBe(330);
    expect(corridor.passengersBoarded).toBe(186);
    expect(corridor.localPassengers).toBe(144);
    expect(corridor.connectingPassengers).toBe(42);
    expect(corridor.roundTripPassengers).toBe(120);
    expect(corridor.oneWayPassengers).toBe(66);
    expect(corridor.passengersBySegment).toEqual({
      budget: 50,
      leisure: 92,
      business: 39,
      first: 5,
    });
    expect(corridor.revenue).toBe(111_600);
    expect(corridor.spilledDemand).toBe(5);
    const expectedBottleneck = Math.max(100 / 120, 86 / 210);
    expect(corridor.loadFactor).toBeCloseTo(expectedBottleneck, 12);
    expect(corridor.colorHex).toBe(ROUTE_COLOR_SPILL_HEX);

    expect(corridor.cabins.economy?.seatsOffered).toBe(300);
    expect(corridor.cabins.economy?.passengersBoarded).toBe(170);
    expect(corridor.cabins.economy?.loadFactor).toBeCloseTo(0.9, 12);
    expect(corridor.cabins.economy?.spilledDemand).toBe(5);
    expect(corridor.cabins.economy?.colorHex).toBe(ROUTE_COLOR_SPILL_HEX);
    expect(corridor.cabins.business?.seatsOffered).toBe(20);
    expect(corridor.cabins.first?.seatsOffered).toBe(10);

    expect(vm.airportsById['AAA']?.routeCount).toBe(1);
    expect(vm.airportsById['BBB']?.routeCount).toBe(1);
    expect(vm.airportsById['AAA']?.boardedTotal).toBe(186);
    expect(vm.airportsById['BBB']?.boardedTotal).toBe(186);
    expect(vm.airportsById['AAA']?.spilledTotal).toBe(5);
    expect(vm.airportsById['BBB']?.spilledTotal).toBe(5);

    expect(corridor.forwardLeg).not.toBeNull();
    if (corridor.forwardLeg !== null) {
      expect(resolveLegSlice(corridor.forwardLeg, 'ALL')?.passengersBoarded).toBe(100);
      expect(resolveLegSlice(corridor.forwardLeg, 'business')?.passengersBoarded).toBe(10);
      expect(resolveLegSlice(corridor.forwardLeg, 'first')).toBeNull();
    }

    const reversedVm = buildGlobeViewModel(
      {
        ...world,
        demandInput: {
          ...world.demandInput,
          flightEdges: [...world.demandInput.flightEdges].reverse(),
        },
      },
      {
        ...snapshot,
        flightCabins: [...snapshot.flightCabins].reverse(),
      },
      1,
    );
    expect(JSON.stringify(reversedVm)).toBe(JSON.stringify(vm));
  });

  it('folds multiple same-direction edges by summing volumes and recomputing loadFactor and colorHex', () => {
    const baseWorld = makeFixtureWorld();
    const baseSnapshot = makeFixtureSnapshot();
    const world: ResolvedWorld = {
      ...baseWorld,
      demandInput: {
        ...baseWorld.demandInput,
        flightEdges: [
          {
            id: 'e-3',
            airlineId: 'air-1',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.92,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 50, fare: 400, quality: 0.6 }],
          },
          {
            id: 'e-2',
            airlineId: 'air-1',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.92,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
          {
            id: 'e-1',
            airlineId: 'air-1',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.92,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
          {
            id: 'e-rev-2',
            airlineId: 'air-1',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.92,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
          {
            id: 'e-rev-1',
            airlineId: 'air-1',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.92,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
        ],
      },
    };
    const snapshot: DemandSnapshot = {
      ...baseSnapshot,
      flightCabins: [
        {
          flightEdgeId: 'e-1',
          airlineId: 'air-1',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          cabin: 'economy',
          seatsOffered: 100,
          passengersBoarded: 90,
          localPassengers: 80,
          connectingPassengers: 10,
          roundTripPassengers: 70,
          oneWayPassengers: 20,
          passengersBySegment: { budget: 40, leisure: 30, business: 15, first: 5 },
          loadFactor: 0.9,
          revenue: 36_000,
          spilledDemand: 0,
        },
        {
          flightEdgeId: 'e-2',
          airlineId: 'air-1',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          cabin: 'economy',
          seatsOffered: 100,
          passengersBoarded: 30,
          localPassengers: 20,
          connectingPassengers: 10,
          roundTripPassengers: 20,
          oneWayPassengers: 10,
          passengersBySegment: { budget: 10, leisure: 15, business: 5, first: 0 },
          loadFactor: 0.3,
          revenue: 12_000,
          spilledDemand: 0,
        },
        {
          flightEdgeId: 'e-rev-1',
          airlineId: 'air-1',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          cabin: 'economy',
          seatsOffered: 100,
          passengersBoarded: 40,
          localPassengers: 30,
          connectingPassengers: 10,
          roundTripPassengers: 30,
          oneWayPassengers: 10,
          passengersBySegment: { budget: 20, leisure: 15, business: 5, first: 0 },
          loadFactor: 0.4,
          revenue: 16_000,
          spilledDemand: 0,
        },
        {
          flightEdgeId: 'e-rev-2',
          airlineId: 'air-1',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          cabin: 'economy',
          seatsOffered: 100,
          passengersBoarded: 60,
          localPassengers: 50,
          connectingPassengers: 10,
          roundTripPassengers: 40,
          oneWayPassengers: 20,
          passengersBySegment: { budget: 30, leisure: 20, business: 10, first: 0 },
          loadFactor: 0.6,
          revenue: 24_000,
          spilledDemand: 0,
        },
      ],
    };

    const vm = buildGlobeViewModel(world, snapshot, 1);
    expect(vm.routes).toHaveLength(1);
    const corridor = vm.routesById['air-1|AAA|BBB'];
    expect(corridor).toBeDefined();
    if (corridor === undefined) {
      return;
    }

    expect(corridor.forwardLeg?.flightEdgeIds).toEqual(['e-1', 'e-2', 'e-3']);
    expect(corridor.reverseLeg?.flightEdgeIds).toEqual(['e-rev-1', 'e-rev-2']);
    expect(corridor.forwardLeg?.seatsOffered).toBe(200);
    expect(corridor.forwardLeg?.passengersBoarded).toBe(120);
    expect(corridor.forwardLeg?.passengersBySegment).toEqual({
      budget: 50,
      leisure: 45,
      business: 20,
      first: 5,
    });
    expect(corridor.forwardLeg?.revenue).toBe(48_000);
    expect(corridor.forwardLeg?.loadFactor).toBeCloseTo(0.6, 12);
    expect(corridor.forwardLeg?.colorHex).toBe(ROUTE_COLOR_NORMAL_HEX);
    expect(corridor.reverseLeg?.seatsOffered).toBe(200);
    expect(corridor.reverseLeg?.passengersBoarded).toBe(100);
    expect(corridor.reverseLeg?.loadFactor).toBeCloseTo(0.5, 12);
    expect(corridor.loadFactor).toBeCloseTo(0.6, 12);
    expect(corridor.seatsOffered).toBe(400);
    expect(corridor.passengersBoarded).toBe(220);
    expect(corridor.cabins.economy?.loadFactor).toBeCloseTo(0.6, 12);
    expect(corridor.cabins.economy?.colorHex).toBe(ROUTE_COLOR_NORMAL_HEX);
    expect(vm.airportsById['AAA']?.routeCount).toBe(1);
  });

  it('fans three carriers on one airport pair with symmetric lane ranks and deduplicates returning carrier edges', () => {
    const baseWorld = makeFixtureWorld();
    const world: ResolvedWorld = {
      ...baseWorld,
      demandInput: {
        ...baseWorld.demandInput,
        flightEdges: [
          {
            id: 'e-c',
            airlineId: 'air-3',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
          {
            id: 'e-a-fwd',
            airlineId: 'air-1',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
          {
            id: 'e-b',
            airlineId: 'air-2',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
          {
            id: 'e-a-rev-1',
            airlineId: 'air-1',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
          {
            id: 'e-a-rev-2',
            airlineId: 'air-1',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
          {
            id: 'e-a-rev-3',
            airlineId: 'air-1',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
        ],
      },
    };

    const vm = buildGlobeViewModel(world, makeEmptySnapshot(), 1);
    expect(vm.routes.map((r) => r.id)).toEqual(['air-1|AAA|BBB', 'air-2|AAA|BBB', 'air-3|AAA|BBB']);
    expect(vm.routes.map((r) => r.laneRank)).toEqual([-1, 0, 1]);
    expect(vm.routesById['air-1|AAA|BBB']?.reverseLeg?.flightEdgeIds).toEqual([
      'e-a-rev-1',
      'e-a-rev-2',
      'e-a-rev-3',
    ]);
    expect(vm.airportsById['AAA']?.routeCount).toBe(3);

    const oneWayMulti = buildGlobeViewModel(
      {
        ...baseWorld,
        demandInput: {
          ...baseWorld.demandInput,
          flightEdges: [
            {
              id: 'ow-1',
              airlineId: 'air-1',
              originAirportId: 'AAA',
              destinationAirportId: 'BBB',
              frequencyPerTurn: 5,
              flightMinutes: 580,
              reliability: 0.9,
              groundQuality: 0.8,
              cabins: [{ cabin: 'premium_economy', seatsOffered: 40, fare: 900, quality: 0.75 }],
            },
            {
              id: 'ow-2',
              airlineId: 'air-1',
              originAirportId: 'AAA',
              destinationAirportId: 'BBB',
              frequencyPerTurn: 5,
              flightMinutes: 580,
              reliability: 0.9,
              groundQuality: 0.8,
              cabins: [{ cabin: 'premium_economy', seatsOffered: 40, fare: 900, quality: 0.75 }],
            },
          ],
        },
      },
      {
        ...makeEmptySnapshot(),
        flightCabins: [
          {
            flightEdgeId: 'ow-1',
            airlineId: 'air-1',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            cabin: 'premium_economy',
            seatsOffered: 40,
            passengersBoarded: 30,
            localPassengers: 30,
            connectingPassengers: 0,
            roundTripPassengers: 20,
            oneWayPassengers: 10,
            passengersBySegment: { budget: 0, leisure: 20, business: 10, first: 0 },
            loadFactor: 0.75,
            revenue: 27_000,
            spilledDemand: 0,
          },
          {
            flightEdgeId: 'ow-2',
            airlineId: 'air-1',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            cabin: 'premium_economy',
            seatsOffered: 40,
            passengersBoarded: 10,
            localPassengers: 10,
            connectingPassengers: 0,
            roundTripPassengers: 10,
            oneWayPassengers: 0,
            passengersBySegment: { budget: 0, leisure: 10, business: 0, first: 0 },
            loadFactor: 0.25,
            revenue: 9_000,
            spilledDemand: 0,
          },
        ],
      },
      1,
    );
    const owCorridor = oneWayMulti.routesById['air-1|AAA|BBB'];
    expect(owCorridor?.reverseLeg).toBeNull();
    expect(owCorridor?.forwardLeg?.cabinMask).toBe(CABIN_BIT_MASK.premium_economy);
    expect(owCorridor?.forwardLeg?.seatsOffered).toBe(80);
    expect(owCorridor?.forwardLeg?.passengersBoarded).toBe(40);
    expect(owCorridor?.forwardLeg?.loadFactor).toBeCloseTo(0.5, 12);
    expect(owCorridor?.loadFactor).toBeCloseTo(0.5, 12);
  });

  it('handles reverse-only multi-edge, disjoint same-dir cabins, zero-seat edges, and bottleneck color parity', () => {
    const baseWorld = makeFixtureWorld();
    const aaaAirport = baseWorld.demandInput.airports.find((airport) => airport.id === 'AAA');
    const bbbAirport = baseWorld.demandInput.airports.find((airport) => airport.id === 'BBB');
    expect(aaaAirport).toBeDefined();
    expect(bbbAirport).toBeDefined();
    if (aaaAirport === undefined || bbbAirport === undefined) {
      return;
    }

    const revOnlyWorld: ResolvedWorld = {
      ...baseWorld,
      demandInput: {
        ...baseWorld.demandInput,
        flightEdges: [
          {
            id: 'rev-b',
            airlineId: 'air-2',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'business', seatsOffered: 20, fare: 1_800, quality: 0.85 }],
          },
          {
            id: 'rev-a',
            airlineId: 'air-2',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
        ],
      },
    };
    const revOnlySnapshot: DemandSnapshot = {
      ...makeEmptySnapshot(),
      flightCabins: [
        {
          flightEdgeId: 'rev-a',
          airlineId: 'air-2',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          cabin: 'economy',
          seatsOffered: 100,
          passengersBoarded: 90,
          localPassengers: 80,
          connectingPassengers: 10,
          roundTripPassengers: 70,
          oneWayPassengers: 20,
          passengersBySegment: { budget: 40, leisure: 40, business: 10, first: 0 },
          loadFactor: 0.9,
          revenue: 36_000,
          spilledDemand: 0,
        },
        {
          flightEdgeId: 'rev-b',
          airlineId: 'air-2',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          cabin: 'business',
          seatsOffered: 20,
          passengersBoarded: 10,
          localPassengers: 6,
          connectingPassengers: 4,
          roundTripPassengers: 8,
          oneWayPassengers: 2,
          passengersBySegment: { budget: 0, leisure: 2, business: 8, first: 0 },
          loadFactor: 0.5,
          revenue: 18_000,
          spilledDemand: 0,
        },
      ],
    };

    const revVm = buildGlobeViewModel(revOnlyWorld, revOnlySnapshot, 1);
    const revCorridor = revVm.routesById['air-2|AAA|BBB'];
    expect(revCorridor).toBeDefined();
    if (revCorridor === undefined) {
      return;
    }
    expect(revCorridor.minAirportId).toBe('AAA');
    expect(revCorridor.maxAirportId).toBe('BBB');
    expect(revCorridor.startUnit).toEqual(latLonToUnitVec3(aaaAirport));
    expect(revCorridor.endUnit).toEqual(latLonToUnitVec3(bbbAirport));
    expect(revCorridor.forwardLeg).toBeNull();
    expect(revCorridor.reverseLeg?.flightEdgeIds).toEqual(['rev-a', 'rev-b']);
    expect(revCorridor.cabinMask).toBe(CABIN_BIT_MASK.economy | CABIN_BIT_MASK.business);
    expect(revCorridor.seatsOffered).toBe(120);
    expect(revCorridor.passengersBoarded).toBe(100);
    expect(revCorridor.passengersBySegment).toEqual({
      budget: 40,
      leisure: 42,
      business: 18,
      first: 0,
    });
    expect(revCorridor.loadFactor).toBeCloseTo(100 / 120, 12);
    expect(revCorridor.colorHex).toBe(ROUTE_COLOR_HIGH_LOAD_HEX);
    expect(revCorridor.cabins.economy?.loadFactor).toBeCloseTo(0.9, 12);
    expect(revCorridor.cabins.business?.loadFactor).toBeCloseTo(0.5, 12);
    expect(revVm.airportsById['AAA']?.routeCount).toBe(1);
    expect(revVm.airportsById['BBB']?.routeCount).toBe(1);

    const bottleneckWorld: ResolvedWorld = {
      ...baseWorld,
      demandInput: {
        ...baseWorld.demandInput,
        flightEdges: [
          {
            id: 'bf',
            airlineId: 'air-1',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
          {
            id: 'br',
            airlineId: 'air-1',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
          {
            id: 'zf',
            airlineId: 'air-2',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 0, fare: 400, quality: 0.6 }],
          },
          {
            id: 'zr',
            airlineId: 'air-2',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            frequencyPerTurn: 5,
            flightMinutes: 580,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
          },
        ],
      },
    };
    const bottleneckSnapshot: DemandSnapshot = {
      ...makeEmptySnapshot(),
      flightCabins: [
        {
          flightEdgeId: 'bf',
          airlineId: 'air-1',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          cabin: 'economy',
          seatsOffered: 100,
          passengersBoarded: 80,
          localPassengers: 80,
          connectingPassengers: 0,
          roundTripPassengers: 80,
          oneWayPassengers: 0,
          passengersBySegment: { budget: 40, leisure: 40, business: 0, first: 0 },
          loadFactor: 0.8,
          revenue: 32_000,
          spilledDemand: 0,
        },
        {
          flightEdgeId: 'br',
          airlineId: 'air-1',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          cabin: 'economy',
          seatsOffered: 100,
          passengersBoarded: 20,
          localPassengers: 20,
          connectingPassengers: 0,
          roundTripPassengers: 20,
          oneWayPassengers: 0,
          passengersBySegment: { budget: 10, leisure: 10, business: 0, first: 0 },
          loadFactor: 0.2,
          revenue: 8_000,
          spilledDemand: 0,
        },
        {
          flightEdgeId: 'zf',
          airlineId: 'air-2',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          cabin: 'economy',
          seatsOffered: 0,
          passengersBoarded: 0,
          localPassengers: 0,
          connectingPassengers: 0,
          roundTripPassengers: 0,
          oneWayPassengers: 0,
          passengersBySegment: { budget: 0, leisure: 0, business: 0, first: 0 },
          loadFactor: 0,
          revenue: 0,
          spilledDemand: 3,
        },
        {
          flightEdgeId: 'zr',
          airlineId: 'air-2',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          cabin: 'economy',
          seatsOffered: 100,
          passengersBoarded: 40,
          localPassengers: 40,
          connectingPassengers: 0,
          roundTripPassengers: 40,
          oneWayPassengers: 0,
          passengersBySegment: { budget: 20, leisure: 20, business: 0, first: 0 },
          loadFactor: 0.4,
          revenue: 16_000,
          spilledDemand: 0,
        },
      ],
    };

    const bnVm = buildGlobeViewModel(bottleneckWorld, bottleneckSnapshot, 1);
    const bn = bnVm.routesById['air-1|AAA|BBB'];
    expect(bn?.loadFactor).toBeCloseTo(0.8, 12);
    expect(bn?.spilledDemand).toBe(0);
    expect(bn?.colorHex).toBe(ROUTE_COLOR_HIGH_LOAD_HEX);
    expect(bn?.cabins.economy?.loadFactor).toBeCloseTo(0.8, 12);
    expect(bn?.cabins.economy?.colorHex).toBe(ROUTE_COLOR_HIGH_LOAD_HEX);

    const zeroSpill = bnVm.routesById['air-2|AAA|BBB'];
    expect(zeroSpill?.forwardLeg?.seatsOffered).toBe(0);
    expect(zeroSpill?.forwardLeg?.loadFactor).toBe(0);
    expect(zeroSpill?.forwardLeg?.colorHex).toBe(ROUTE_COLOR_SPILL_HEX);
    expect(zeroSpill?.loadFactor).toBeCloseTo(0.4, 12);
    expect(zeroSpill?.spilledDemand).toBe(3);
    expect(zeroSpill?.colorHex).toBe(ROUTE_COLOR_SPILL_HEX);
    expect(zeroSpill?.cabins.economy?.loadFactor).toBeCloseTo(0.4, 12);
    expect(zeroSpill?.cabins.economy?.colorHex).toBe(ROUTE_COLOR_SPILL_HEX);
  });

  it('excludes date-gated unopened and closed airports from airports, bridges, routes, and regionsById', () => {
    const dataset = loadDiskDataset();
    const hasGru = dataset.worldSeed.airports.some((airport) => airport.id === 'GRU');
    const hasJfk = dataset.worldSeed.airports.some((airport) => airport.id === 'JFK');
    expect(hasGru).toBe(true);
    expect(hasJfk).toBe(true);

    const modifiedWorld = resolveEffectiveWorld(
      {
        ...dataset.worldSeed,
        airports: dataset.worldSeed.airports.map((airport) => {
          if (airport.id === 'GRU') {
            return { ...airport, openedYear: 2035 };
          }
          if (airport.id === 'JFK') {
            return { ...airport, closedYear: 2020 };
          }
          return airport;
        }),
      },
      dataset.scenarioSeed,
      createEmptyWorldDelta(),
      0,
    );
    const turn = resolveDemandTurn(modifiedWorld.demandInput);
    expect(turn.ok).toBe(true);
    if (!turn.ok) {
      return;
    }

    const vm = buildGlobeViewModel(modifiedWorld, turn.snapshot, 0);
    expect(vm.airportsById['GRU']).toBeUndefined();
    expect(vm.airportsById['JFK']).toBeUndefined();
    expect(vm.airports.some((a) => a.id === 'GRU' || a.id === 'JFK')).toBe(false);
    expect(vm.bridges.some((b) => b.airportId === 'GRU' || b.airportId === 'JFK')).toBe(false);
    expect(
      vm.routes.some(
        (r) =>
          r.minAirportId === 'GRU' ||
          r.maxAirportId === 'GRU' ||
          r.minAirportId === 'JFK' ||
          r.maxAirportId === 'JFK',
      ),
    ).toBe(false);
    expect(
      Object.keys(vm.routesById).some((id) => id.includes('|GRU|') || id.endsWith('|GRU')),
    ).toBe(false);
    expect(
      Object.keys(vm.routesById).some((id) => id.includes('|JFK|') || id.endsWith('|JFK')),
    ).toBe(false);
    for (const region of Object.values(vm.regionsById)) {
      expect(region.airportIds).not.toContain('GRU');
      expect(region.airportIds).not.toContain('JFK');
    }
  });

  it('suppresses coincident-endpoint routes and records a calm warning', () => {
    const vm = buildGlobeViewModel(makeFixtureWorld(), makeFixtureSnapshot(), 1);
    expect(vm.routesById['r-coincident']).toBeUndefined();
    expect(vm.routesById['r-off']).toBeUndefined();
    expect(vm.warnings).toHaveLength(1);
    expect(vm.warnings[0]).toContain('r-coincident');
  });

  it('merges upstream world warnings ahead of renderer warnings without mutating input warnings', () => {
    const upstreamWarnings = Object.freeze([
      'Skipped unknown region delta: reg-ghost.',
      'Skipped unknown airport delta: ZZZ.',
    ]);
    const world: ResolvedWorld = {
      ...makeFixtureWorld(),
      warnings: upstreamWarnings,
    };
    const vm = buildGlobeViewModel(world, makeFixtureSnapshot(), 0);
    expect(vm.warnings).not.toBe(upstreamWarnings);
    expect(upstreamWarnings).toEqual([
      'Skipped unknown region delta: reg-ghost.',
      'Skipped unknown airport delta: ZZZ.',
    ]);
    expect(vm.warnings).toHaveLength(3);
    expect(vm.warnings[0]).toBe('Skipped unknown region delta: reg-ghost.');
    expect(vm.warnings[1]).toBe('Skipped unknown airport delta: ZZZ.');
    expect(vm.warnings[2]).toContain('r-coincident');

    const orphanWorld = resolveDiskWorld(0, {
      ...createEmptyWorldDelta(),
      regions: { 'ghost-region': { populationMul: 1.1 } },
    });
    expect(orphanWorld.warnings.length).toBeGreaterThan(0);
    const orphanTurn = resolveDemandTurn(orphanWorld.demandInput);
    expect(orphanTurn.ok).toBe(true);
    if (!orphanTurn.ok) {
      return;
    }
    const orphanVm = buildGlobeViewModel(orphanWorld, orphanTurn.snapshot, 0);
    expect(orphanVm.warnings).toEqual(orphanWorld.warnings);
    expect(orphanVm.warnings).not.toBe(orphanWorld.warnings);
  });

  it('aggregates symmetric OD chords undirected and sorts region airlines deterministically', () => {
    const vm = buildGlobeViewModel(makeFixtureWorld(), makeFixtureSnapshot(), 1);
    expect(vm.odChords).toHaveLength(1);
    expect(vm.odChords[0]?.id).toBe('reg-a|reg-b');
    expect(vm.odChords[0]?.potentialDemand).toBe(900);
    expect(vm.odChords[0]?.boardedDemand).toBe(400);
    expect(vm.odChords[0]?.spilledDemand).toBe(18);
    expect(vm.odChords[0]?.doNotFlyDemand).toBe(500);

    expect(vm.regionsById['reg-a']?.airlines.map((entry) => entry.airlineId)).toEqual([
      'air-1',
      'air-2',
    ]);
    expect(vm.regionsById['reg-a']?.airportIds).toEqual(['AAA']);
    expect(vm.bridges.map((b) => b.id)).toEqual(['reg-a|AAA', 'reg-b|BBB', 'reg-c|CCC']);
  });

  it('is strictly permutation-invariant across shuffled inputs', () => {
    const baseWorld = makeFixtureWorld();
    const baseSnapshot = makeFixtureSnapshot();
    const baseline = JSON.stringify(buildGlobeViewModel(baseWorld, baseSnapshot, 1));

    const shuffledWorld: ResolvedWorld = {
      ...baseWorld,
      demandInput: {
        ...baseWorld.demandInput,
        regions: [...baseWorld.demandInput.regions].reverse(),
        airports: rotateArray(baseWorld.demandInput.airports, 2),
        groundBridges: [...baseWorld.demandInput.groundBridges].reverse(),
        flightEdges: rotateArray(baseWorld.demandInput.flightEdges, 3),
      },
    };
    const shuffledSnapshot: DemandSnapshot = {
      ...baseSnapshot,
      flightCabins: [...baseSnapshot.flightCabins].reverse(),
      odMarkets: [...baseSnapshot.odMarkets].reverse(),
      regionAirlines: [...baseSnapshot.regionAirlines].reverse(),
    };

    expect(JSON.stringify(buildGlobeViewModel(shuffledWorld, shuffledSnapshot, 1))).toBe(baseline);
  });

  it('supports route filtering, cabin slice resolution, and zero-route worlds', () => {
    const vm = buildGlobeViewModel(makeFixtureWorld(), makeFixtureSnapshot(), 1);
    const ab = vm.routesById['air-1|AAA|BBB'];
    expect(ab).toBeDefined();
    if (ab === undefined) {
      return;
    }

    expect(resolveRouteSlice(ab, 'ALL')?.passengersBoarded).toBe(116);
    expect(resolveRouteSlice(ab, 'business')?.passengersBoarded).toBe(16);
    expect(resolveRouteSlice(ab, 'first')).toBeNull();

    const businessSpillFilters: GlobeFilters = {
      airlineId: 'air-1',
      cabinClass: 'business',
      spillOnly: true,
      terrainPreset: 'earth',
    };
    expect(isRouteVisible(ab, businessSpillFilters)).toBe(false);

    const economySpillFilters: GlobeFilters = {
      airlineId: 'air-1',
      cabinClass: 'economy',
      spillOnly: true,
      terrainPreset: 'earth',
    };
    expect(filterVisibleRoutes(vm.routes, economySpillFilters).map((r) => r.id)).toEqual([
      'air-1|AAA|BBB',
    ]);
    expect(
      filterVisibleRoutes(vm.routes, {
        airlineId: 'air-2',
        cabinClass: 'ALL',
        spillOnly: false,
        terrainPreset: 'slate',
      }).map((r) => r.id),
    ).toEqual(['air-2|AAA|BBB']);
    expect(getSelectedAirportOdChords(vm, 'HUB')).toEqual([]);
    expect(getSelectedAirportOdChords(vm, 'AAA').map((c) => c.id)).toEqual(['reg-a|reg-b']);
    expect(getSelectedAirportOdChords(vm, 'MISSING')).toEqual([]);

    const dualBridgeWorld: ResolvedWorld = {
      ...makeFixtureWorld(),
      demandInput: {
        ...makeFixtureWorld().demandInput,
        groundBridges: [
          ...makeFixtureWorld().demandInput.groundBridges,
          { regionId: 'reg-b', airportId: 'AAA', travelMinutes: 60, transitCost: 25 },
        ],
      },
    };
    const dualVm = buildGlobeViewModel(dualBridgeWorld, makeFixtureSnapshot(), 1);
    expect(getSelectedAirportOdChords(dualVm, 'AAA').map((c) => c.id)).toEqual(['reg-a|reg-b']);

    const polarStart = { x: 0, y: 1, z: 0 };
    const polarEnd = { x: 0, y: -1, z: 0 };
    const polarHit = pickEntity({
      projectionMode: 'perspective',
      camera: { lat: 0, lon: 0, zoom: 1 },
      viewport: { width: 1280, height: 800 },
      pointerX: 640,
      pointerY: 400,
      pointerKind: 'mouse',
      airports: [],
      routes: [
        { id: 'POLAR', startUnit: polarStart, endUnit: polarEnd, laneRank: 0.5 },
        { id: 'POLAR_Z', startUnit: polarStart, endUnit: polarEnd, laneRank: 0.5 },
        { id: 'COINC', startUnit: polarStart, endUnit: polarStart, laneRank: 0 },
        {
          id: 'BACK',
          startUnit: { x: -0.9, y: 0, z: 0.43588989 },
          endUnit: { x: -0.9, y: 0, z: -0.43588989 },
          laneRank: 0,
        },
      ],
    });
    expect(polarHit?.type).toBe('route');
    expect(polarHit?.id).toBe('POLAR');
    expect(
      pickEntity({
        projectionMode: 'perspective',
        camera: { lat: 0, lon: 0, zoom: 1 },
        viewport: { width: 1280, height: 800 },
        pointerX: 640,
        pointerY: 400,
        pointerKind: 'mouse',
        airports: [],
        routes: [
          {
            id: 'BACK',
            startUnit: { x: -0.9, y: 0, z: 0.43588989 },
            endUnit: { x: -0.9, y: 0, z: -0.43588989 },
            laneRank: 0,
          },
        ],
      }),
    ).toBeNull();

    const emptyWorld: ResolvedWorld = {
      ...makeFixtureWorld(),
      demandInput: { regions: [], airports: [], groundBridges: [], flightEdges: [] },
    };
    const emptyVm = buildGlobeViewModel(emptyWorld, makeEmptySnapshot(), 1);
    expect(emptyVm.routes).toEqual([]);
    expect(emptyVm.odChords).toEqual([]);
    expect(emptyVm.warnings).toEqual([]);
  });

  it('caps global OD chords to 25 and per-region OD chords to 12', () => {
    const regions: RegionNode[] = [];
    const regionsMeta: Record<string, RegionDisplayMeta> = {};
    for (let i = 0; i < 16; i += 1) {
      const id = `r-${String(i).padStart(2, '0')}`;
      regions.push({
        id,
        lat: -40 + i * 5,
        lon: -120 + i * 15,
        population: 5_000_000,
        gdpPerCapita: 40_000,
        tourismAppeal: 0.6,
        businessIndex: 0.6,
        seasonalityFactor: 1,
      });
      regionsMeta[id] = {
        id,
        name: id,
        countryCode: 'XX',
        landmassId: 'test-landmass',
        languageGroup: 'test-lang',
      };
    }

    const odMarkets: OdMarketSnapshot[] = [];
    for (let i = 0; i < regions.length; i += 1) {
      for (let j = i + 1; j < regions.length; j += 1) {
        const origin = regions[i];
        const dest = regions[j];
        if (origin === undefined || dest === undefined) {
          continue;
        }
        odMarkets.push({
          originRegionId: origin.id,
          destinationRegionId: dest.id,
          distanceKm: 1_000,
          potentialDemand: i === 0 ? 1_000 - j : 500 - i - j,
          boardedDemand: 100,
          doNotFlyDemand: 100,
          spilledDemand: 0,
          directShare: 1,
          connectingShare: 0,
          bySegment: {
            budget: { potentialDemand: 0, boardedDemand: 0, doNotFlyDemand: 0, spilledDemand: 0 },
            leisure: { potentialDemand: 0, boardedDemand: 0, doNotFlyDemand: 0, spilledDemand: 0 },
            business: { potentialDemand: 0, boardedDemand: 0, doNotFlyDemand: 0, spilledDemand: 0 },
            first: { potentialDemand: 0, boardedDemand: 0, doNotFlyDemand: 0, spilledDemand: 0 },
          },
          airlineShares: [],
        });
      }
    }

    const world: ResolvedWorld = {
      ...makeFixtureWorld(),
      demandInput: { regions, airports: [], groundBridges: [], flightEdges: [] },
      regionsMeta,
    };
    const snapshot: DemandSnapshot = {
      flightCabins: [],
      odMarkets,
      regionAirlines: [],
      diagnostics: EMPTY_DIAGNOSTICS,
    };

    const vm = buildGlobeViewModel(world, snapshot, 1);
    expect(vm.allOdChords).toHaveLength((16 * 15) / 2);
    expect(vm.odChords).toHaveLength(MAX_GLOBAL_OD_CHORDS);
    expect(vm.odChordsByRegion['r-00']).toHaveLength(MAX_REGION_OD_CHORDS);
  });

  it('builds a real ViewModel from resolved disk world and resolves within 16ms at 120 regions / 250 airports / 2,000 edges', () => {
    const diskWorld = resolveDiskWorld(0);
    const turnResult = resolveDemandTurn(diskWorld.demandInput);
    expect(turnResult.ok).toBe(true);
    if (!turnResult.ok) {
      return;
    }
    const liveVm = buildGlobeViewModel(diskWorld, turnResult.snapshot, 0);
    expect(liveVm.airports.length).toBeGreaterThanOrEqual(28);
    expect(liveVm.routes.length).toBeGreaterThanOrEqual(35);
    expect(liveVm.playerRevenueTotal).toBeGreaterThan(0);

    const regions: RegionNode[] = [];
    const airports: AirportNode[] = [];
    const groundBridges: GroundBridge[] = [];
    const flightEdges: FlightEdge[] = [];
    const flightCabins: FlightCabinSnapshot[] = [];

    for (let i = 0; i < 120; i += 1) {
      regions.push({
        id: `syn-r-${String(i).padStart(3, '0')}`,
        lat: -60 + (i % 12) * 10,
        lon: -170 + Math.floor(i / 12) * 34,
        population: 5_000_000,
        gdpPerCapita: 40_000,
        tourismAppeal: 0.6,
        businessIndex: 0.6,
        seasonalityFactor: 1,
      });
    }

    for (let i = 0; i < 250; i += 1) {
      const airportId = `A${String(i).padStart(3, '0')}`;
      airports.push({
        id: airportId,
        lat: -60 + (i % 25) * 5,
        lon: -175 + Math.floor(i / 25) * 35,
        active: true,
        minConnectionMinutes: 45,
        transferFrictionMinutes: 15,
      });
      if (i < 240) {
        groundBridges.push({
          regionId: `syn-r-${String(i % 120).padStart(3, '0')}`,
          airportId,
          travelMinutes: 30,
          transitCost: 12,
        });
      }
    }

    for (let i = 0; i < 2_000; i += 1) {
      const originIdx = i % 250;
      const destIdx = (originIdx + 1 + (Math.floor(i / 250) % 249)) % 250;
      const originId = `A${String(originIdx).padStart(3, '0')}`;
      const destId = `A${String(destIdx).padStart(3, '0')}`;
      const edgeId = `e-${String(i).padStart(4, '0')}`;
      flightEdges.push({
        id: edgeId,
        airlineId: 'air-1',
        originAirportId: originId,
        destinationAirportId: destId,
        frequencyPerTurn: 10,
        flightMinutes: 180,
        reliability: 0.9,
        groundQuality: 0.8,
        cabins: [{ cabin: 'economy', seatsOffered: 1_000, fare: 250, quality: 0.7 }],
      });
      flightCabins.push({
        flightEdgeId: edgeId,
        airlineId: 'air-1',
        originAirportId: originId,
        destinationAirportId: destId,
        cabin: 'economy',
        seatsOffered: 1_000,
        passengersBoarded: 820,
        localPassengers: 700,
        connectingPassengers: 120,
        roundTripPassengers: 650,
        oneWayPassengers: 170,
        passengersBySegment: { budget: 300, leisure: 320, business: 180, first: 20 },
        loadFactor: 0.82,
        revenue: 205_000,
        spilledDemand: 0,
      });
    }

    const scaleWorld: ResolvedWorld = {
      ...makeFixtureWorld(),
      demandInput: { regions, airports, groundBridges, flightEdges },
    };
    const scaleSnapshot: DemandSnapshot = {
      flightCabins,
      odMarkets: [],
      regionAirlines: [],
      diagnostics: EMPTY_DIAGNOSTICS,
    };

    const warmed = buildGlobeViewModel(scaleWorld, scaleSnapshot, 1);
    pickEntity({
      projectionMode: 'perspective',
      camera: CAMERA_PRESET_GLOBAL,
      viewport: { width: 1280, height: 800 },
      pointerX: 640,
      pointerY: 400,
      pointerKind: 'mouse',
      airports: warmed.airports,
      routes: warmed.routes,
    });

    const vmSamples: number[] = [];
    const pickSamples: number[] = [];
    let scaledVm = warmed;
    for (let run = 0; run < 7; run += 1) {
      const t0 = performance.now();
      scaledVm = buildGlobeViewModel(scaleWorld, scaleSnapshot, 1);
      const t1 = performance.now();
      pickEntity({
        projectionMode: 'perspective',
        camera: CAMERA_PRESET_GLOBAL,
        viewport: { width: 1280, height: 800 },
        pointerX: 640,
        pointerY: 400,
        pointerKind: 'mouse',
        airports: scaledVm.airports,
        routes: scaledVm.routes,
      });
      const t2 = performance.now();
      vmSamples.push(t1 - t0);
      pickSamples.push(t2 - t1);
    }
    const min = (values: readonly number[]): number => Math.min(...values);
    const minVmMs = min(vmSamples);
    const minPickMs = min(pickSamples);
    const elapsedMs = minVmMs + minPickMs;

    expect(scaledVm.routes).toHaveLength(2_000);
    expect(elapsedMs, `min vmMs=${minVmMs.toFixed(2)} pickMs=${minPickMs.toFixed(2)}`).toBeLessThan(
      16,
    );
  });

  it('does not pick perspective-occluded front-hemisphere routes behind the globe horizon', () => {
    const camera = { lat: 0, lon: 0, zoom: 1.0 };
    const viewport = { width: 1280, height: 800 };
    const basis = computeCameraBasis(camera);
    const startUnit = latLonToUnitVec3({ lat: -2, lon: -85 });
    const endUnit = latLonToUnitVec3({ lat: 2, lon: -85 });
    const frame = computeArcFrame(startUnit, endUnit);
    expect(frame).not.toBeNull();
    if (frame === null) {
      return;
    }

    const midPoint = evaluateGreatCirclePoint(frame, startUnit, endUnit, 0.5, 0);
    expect(midPoint.x).toBeGreaterThan(0);
    expect(isPerspectivePointVisible(midPoint, basis.eye)).toBe(false);

    const projected = projectPoint(midPoint, camera, viewport, 'perspective');
    expect(projected.visible).toBe(false);

    const hit = pickEntity({
      projectionMode: 'perspective',
      camera,
      viewport,
      pointerX: projected.x,
      pointerY: projected.y,
      pointerKind: 'mouse',
      airports: [],
      routes: [{ id: 'OCCLUDED_LIMB', startUnit, endUnit, laneRank: 0 }],
    });
    expect(hit).toBeNull();
  });

  it('preserves fast-path picking for long, antipodal, lane-offset, and close-up routes without false culls', () => {
    const viewport = { width: 1280, height: 800 };
    const cases: readonly {
      readonly id: string;
      readonly startUnit: { readonly x: number; readonly y: number; readonly z: number };
      readonly endUnit: { readonly x: number; readonly y: number; readonly z: number };
      readonly laneRank: number;
      readonly camera: { readonly lat: number; readonly lon: number; readonly zoom: number };
      readonly mode: 'perspective' | 'orthographic';
      readonly sampleT: number;
    }[] = [
      {
        id: 'LONG_150_PERSP',
        startUnit: latLonToUnitVec3({ lat: 0, lon: -75 }),
        endUnit: latLonToUnitVec3({ lat: 0, lon: 75 }),
        laneRank: 3.5,
        camera: { lat: 0, lon: 0, zoom: 1.0 },
        mode: 'perspective',
        sampleT: 0.5,
      },
      {
        id: 'ZOOM4_OFFSET',
        startUnit: latLonToUnitVec3({ lat: -25, lon: -25 }),
        endUnit: latLonToUnitVec3({ lat: 25, lon: 25 }),
        laneRank: -4.5,
        camera: { lat: 0, lon: 0, zoom: 4.0 },
        mode: 'perspective',
        sampleT: 0.5,
      },
      {
        id: 'ANTIPODAL_BEHIND_ENDPOINTS',
        startUnit: latLonToUnitVec3({ lat: 0, lon: -95 }),
        endUnit: latLonToUnitVec3({ lat: 0, lon: 85 }),
        laneRank: 2.0,
        camera: { lat: 45, lon: 0, zoom: 1.0 },
        mode: 'perspective',
        sampleT: 0.5,
      },
      {
        id: 'LONG_150_ORTHO',
        startUnit: latLonToUnitVec3({ lat: 0, lon: -75 }),
        endUnit: latLonToUnitVec3({ lat: 0, lon: 75 }),
        laneRank: 3.5,
        camera: { lat: 0, lon: 0, zoom: 4.0 },
        mode: 'orthographic',
        sampleT: 0.5,
      },
    ];

    for (const testCase of cases) {
      const frame = computeArcFrame(testCase.startUnit, testCase.endUnit);
      expect(frame).not.toBeNull();
      if (frame === null) {
        continue;
      }
      const pt = evaluateGreatCirclePoint(
        frame,
        testCase.startUnit,
        testCase.endUnit,
        testCase.sampleT,
        testCase.laneRank,
      );
      const projected = projectPoint(pt, testCase.camera, viewport, testCase.mode);
      expect(projected.visible).toBe(true);
      const hit = pickEntity({
        projectionMode: testCase.mode,
        camera: testCase.camera,
        viewport,
        pointerX: projected.x,
        pointerY: projected.y,
        pointerKind: 'mouse',
        airports: [],
        routes: [
          {
            id: testCase.id,
            startUnit: testCase.startUnit,
            endUnit: testCase.endUnit,
            laneRank: testCase.laneRank,
          },
        ],
      });
      expect(hit?.id).toBe(testCase.id);
    }
  });

  it('is bit-identical under permutation on real floating-point DemandSnapshot outputs', () => {
    const diskWorld = resolveDiskWorld(0);
    const turnResult = resolveDemandTurn(diskWorld.demandInput);
    expect(turnResult.ok).toBe(true);
    if (!turnResult.ok) {
      return;
    }

    const baseVm = JSON.stringify(buildGlobeViewModel(diskWorld, turnResult.snapshot, 0));
    const shuffledWorld: ResolvedWorld = {
      ...diskWorld,
      demandInput: {
        ...diskWorld.demandInput,
        regions: [...diskWorld.demandInput.regions].reverse(),
        airports: rotateArray(diskWorld.demandInput.airports, 7),
        groundBridges: [...diskWorld.demandInput.groundBridges].reverse(),
        flightEdges: rotateArray(diskWorld.demandInput.flightEdges, 19),
      },
    };
    const shuffledSnapshot: DemandSnapshot = {
      ...turnResult.snapshot,
      flightCabins: [...turnResult.snapshot.flightCabins].reverse(),
      odMarkets: [...turnResult.snapshot.odMarkets].reverse(),
      regionAirlines: [...turnResult.snapshot.regionAirlines].reverse(),
    };

    expect(JSON.stringify(buildGlobeViewModel(shuffledWorld, shuffledSnapshot, 0))).toBe(baseVm);
  });

  describe('cargo corridor parity', () => {
    function makeCargoSnapshot(flightCargos: readonly FlightCargoSnapshot[]): CargoSnapshot {
      let totalCarriedTons = 0;
      let totalSpilledTons = 0;
      for (const entry of flightCargos) {
        totalCarriedTons += entry.carriedTons;
        totalSpilledTons += entry.spilledTons;
      }
      return {
        flightCargos,
        odCargoMarkets: [],
        diagnostics: {
          totalPotentialTons: totalCarriedTons + totalSpilledTons,
          totalCarriedTons,
          totalSpilledTons,
          evaluatedOdPairs: 0,
          activeCargoEdges: flightCargos.length,
        },
      };
    }

    const ALL_NO_SPILL: GlobeFilters = {
      airlineId: 'ALL',
      cabinClass: 'ALL',
      spillOnly: false,
      terrainPreset: 'earth',
    };

    const ALL_SPILL_ONLY: GlobeFilters = {
      airlineId: 'ALL',
      cabinClass: 'ALL',
      spillOnly: true,
      terrainPreset: 'earth',
    };

    const ECON_NO_SPILL: GlobeFilters = {
      airlineId: 'ALL',
      cabinClass: 'economy',
      spillOnly: false,
      terrainPreset: 'earth',
    };

    const ECON_SPILL_ONLY: GlobeFilters = {
      airlineId: 'ALL',
      cabinClass: 'economy',
      spillOnly: true,
      terrainPreset: 'earth',
    };

    it('produces bit-for-bit identical output when cargoSnapshot is omitted or empty', () => {
      const world = makeFixtureWorld();
      const snapshot = makeFixtureSnapshot();
      const baseVm = buildGlobeViewModel(world, snapshot, 2);
      const emptyCargoVm = buildGlobeViewModel(world, snapshot, 2, makeCargoSnapshot([]));

      expect(JSON.stringify(emptyCargoVm)).toBe(JSON.stringify(baseVm));
      for (const route of baseVm.routes) {
        expect(Object.prototype.hasOwnProperty.call(route, 'cargoCarriedTons')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(route, 'cargoCapacityTons')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(route, 'cargoSpilledTons')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(route, 'cargoLoadFactor')).toBe(false);
        if (route.forwardLeg !== null) {
          expect(Object.prototype.hasOwnProperty.call(route.forwardLeg, 'cargoCarriedTons')).toBe(
            false,
          );
        }
        if (route.reverseLeg !== null) {
          expect(Object.prototype.hasOwnProperty.call(route.reverseLeg, 'cargoCarriedTons')).toBe(
            false,
          );
        }
      }
    });

    it('attaches folded cargo metrics onto mixed passenger legs without altering passenger loadFactor or colorHex', () => {
      const world = makeFixtureWorld();
      const snapshot = makeFixtureSnapshot();
      const baseVm = buildGlobeViewModel(world, snapshot, 1);
      const baseBa = baseVm.routesById['air-2|AAA|BBB'];
      expect(baseBa).toBeDefined();
      if (baseBa === undefined) {
        return;
      }

      const cargoSnapshot = makeCargoSnapshot([
        {
          cargoEdgeId: 'c-ba-1',
          airlineId: 'air-2',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          serviceMode: 'both',
          capacityTons: 20,
          demandTons: 15,
          carriedTons: 15,
          spilledTons: 0,
          loadFactor: 0.75,
        },
        {
          cargoEdgeId: 'c-ba-2',
          airlineId: 'air-2',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          serviceMode: 'both',
          capacityTons: 30,
          demandTons: 35,
          carriedTons: 30,
          spilledTons: 5,
          loadFactor: 1.0,
        },
      ]);

      const vm = buildGlobeViewModel(world, snapshot, 1, cargoSnapshot);
      const ba = vm.routesById['air-2|AAA|BBB'];
      expect(ba).toBeDefined();
      if (ba === undefined) {
        return;
      }

      expect(ba.loadFactor).toBe(baseBa.loadFactor);
      expect(ba.colorHex).toBe(baseBa.colorHex);
      expect(ba.seatsOffered).toBe(baseBa.seatsOffered);
      expect(ba.passengersBoarded).toBe(baseBa.passengersBoarded);
      expect(ba.cabins).toEqual(baseBa.cabins);

      expect(ba.reverseLeg?.loadFactor).toBe(baseBa.reverseLeg?.loadFactor);
      expect(ba.reverseLeg?.colorHex).toBe(baseBa.reverseLeg?.colorHex);
      expect(ba.reverseLeg?.cargoCarriedTons).toBeCloseTo(45, 12);
      expect(ba.reverseLeg?.cargoCapacityTons).toBeCloseTo(50, 12);
      expect(ba.reverseLeg?.cargoSpilledTons).toBeCloseTo(5, 12);
      expect(ba.reverseLeg?.cargoLoadFactor).toBeCloseTo(0.9, 12);

      expect(ba.cargoCarriedTons).toBeCloseTo(45, 12);
      expect(ba.cargoCapacityTons).toBeCloseTo(50, 12);
      expect(ba.cargoSpilledTons).toBeCloseTo(5, 12);
      expect(ba.cargoLoadFactor).toBeCloseTo(0.9, 12);
      expect(ba.forwardLeg).toBeNull();
    });

    it('handles zero-capacity cargo legs gracefully with cargoLoadFactor 0', () => {
      const world = makeFixtureWorld();
      const snapshot = makeFixtureSnapshot();
      const vm = buildGlobeViewModel(
        world,
        snapshot,
        1,
        makeCargoSnapshot([
          {
            cargoEdgeId: 'c-zero',
            airlineId: 'cargo-z',
            originAirportId: 'BBB',
            destinationAirportId: 'CCC',
            serviceMode: 'cargo',
            capacityTons: 0,
            demandTons: 0,
            carriedTons: 0,
            spilledTons: 0,
            loadFactor: 0,
          },
        ]),
      );

      const route = vm.routesById['cargo-z|BBB|CCC'];
      expect(route).toBeDefined();
      expect(route?.cargoLoadFactor).toBe(0);
      expect(route?.colorHex).toBe(ROUTE_COLOR_NORMAL_HEX);
    });

    it('populates hybrid bidirectional corridors while preserving passenger loadFactor and colorHex', () => {
      const world = makeFixtureWorld();
      const snapshot = makeFixtureSnapshot();
      const baseVm = buildGlobeViewModel(world, snapshot, 1);
      const baseAb = baseVm.routesById['air-1|AAA|BBB'];
      const baseBa = baseVm.routesById['air-2|AAA|BBB'];
      expect(baseAb).toBeDefined();
      expect(baseBa).toBeDefined();
      if (baseAb === undefined || baseBa === undefined) {
        return;
      }

      const cargoSnapshot = makeCargoSnapshot([
        {
          cargoEdgeId: 'c-ab-belly',
          airlineId: 'air-1',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          serviceMode: 'both',
          capacityTons: 40,
          demandTons: 20,
          carriedTons: 20,
          spilledTons: 0,
          loadFactor: 0.5,
        },
        {
          cargoEdgeId: 'c-ba-freight',
          airlineId: 'air-1',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          serviceMode: 'cargo',
          capacityTons: 100,
          demandTons: 112,
          carriedTons: 100,
          spilledTons: 12,
          loadFactor: 1.0,
        },
        {
          cargoEdgeId: 'c-ab-air2-freight',
          airlineId: 'air-2',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          serviceMode: 'cargo',
          capacityTons: 50,
          demandTons: 46,
          carriedTons: 46,
          spilledTons: 0,
          loadFactor: 0.92,
        },
      ]);

      const vm = buildGlobeViewModel(world, snapshot, 1, cargoSnapshot);
      const ab = vm.routesById['air-1|AAA|BBB'];
      expect(ab).toBeDefined();
      if (ab === undefined) {
        return;
      }
      expect(ab.loadFactor).toBe(baseAb.loadFactor);
      expect(ab.colorHex).toBe(baseAb.colorHex);
      expect(ab.forwardLeg?.flightEdgeIds).toEqual(['r-ab']);
      expect(ab.forwardLeg?.cargoCarriedTons).toBe(20);
      expect(ab.reverseLeg?.flightEdgeIds).toEqual([]);
      expect(ab.reverseLeg?.cabinMask).toBe(0);
      expect(ab.reverseLeg?.seatsOffered).toBe(0);
      expect(ab.reverseLeg?.passengersBoarded).toBe(0);
      expect(ab.reverseLeg?.loadFactor).toBe(0);
      expect(ab.reverseLeg?.colorHex).toBe(ROUTE_COLOR_SPILL_HEX);
      expect(ab.reverseLeg?.cargoSpilledTons).toBe(12);
      expect(ab.reverseLeg?.cargoLoadFactor).toBe(1.0);
      expect(ab.cargoCarriedTons).toBe(120);
      expect(ab.cargoCapacityTons).toBe(140);
      expect(ab.cargoSpilledTons).toBe(12);
      expect(ab.cargoLoadFactor).toBe(1.0);

      const ba = vm.routesById['air-2|AAA|BBB'];
      expect(ba?.loadFactor).toBe(baseBa.loadFactor);
      expect(ba?.colorHex).toBe(baseBa.colorHex);
      expect(ba?.forwardLeg?.flightEdgeIds).toEqual([]);
      expect(ba?.forwardLeg?.colorHex).toBe(ROUTE_COLOR_HIGH_LOAD_HEX);
      expect(ba?.forwardLeg?.cargoLoadFactor).toBeCloseTo(0.92, 12);
      expect(ba?.reverseLeg?.flightEdgeIds).toEqual(['r-ba']);
    });

    it('merges bidirectional freighter-only corridors, registers cargo-only carriers, updates airport stats, and fans lanes', () => {
      const world = makeFixtureWorld();
      const snapshot = makeFixtureSnapshot();
      const cargoSnapshot = makeCargoSnapshot([
        {
          cargoEdgeId: 'f-fwd-1',
          airlineId: 'air-cargo',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          serviceMode: 'cargo',
          capacityTons: 50,
          demandTons: 25,
          carriedTons: 25,
          spilledTons: 0,
          loadFactor: 0.5,
        },
        {
          cargoEdgeId: 'f-fwd-2',
          airlineId: 'air-cargo',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          serviceMode: 'cargo',
          capacityTons: 50,
          demandTons: 25,
          carriedTons: 25,
          spilledTons: 0,
          loadFactor: 0.5,
        },
        {
          cargoEdgeId: 'f-rev-1',
          airlineId: 'air-cargo',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          serviceMode: 'cargo',
          capacityTons: 60,
          demandTons: 68,
          carriedTons: 60,
          spilledTons: 8,
          loadFactor: 1.0,
        },
        {
          cargoEdgeId: 'f-rev-2',
          airlineId: 'air-cargo',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          serviceMode: 'cargo',
          capacityTons: 40,
          demandTons: 40,
          carriedTons: 40,
          spilledTons: 0,
          loadFactor: 1.0,
        },
      ]);

      const vm = buildGlobeViewModel(world, snapshot, 1, cargoSnapshot);
      const corridor = vm.routesById['air-cargo|AAA|BBB'];
      expect(corridor).toBeDefined();
      if (corridor === undefined) {
        return;
      }

      expect(corridor.cabinMask).toBe(0);
      expect(corridor.seatsOffered).toBe(0);
      expect(corridor.passengersBoarded).toBe(0);
      expect(corridor.loadFactor).toBe(0);
      expect(corridor.spilledDemand).toBe(0);
      expect(corridor.cabins).toEqual({});
      expect(corridor.forwardLeg?.flightEdgeIds).toEqual([]);
      expect(corridor.reverseLeg?.flightEdgeIds).toEqual([]);
      expect(corridor.forwardLeg?.cargoLoadFactor).toBeCloseTo(0.5, 12);
      expect(corridor.reverseLeg?.cargoLoadFactor).toBeCloseTo(1.0, 12);
      expect(corridor.cargoCarriedTons).toBeCloseTo(150, 12);
      expect(corridor.cargoCapacityTons).toBeCloseTo(200, 12);
      expect(corridor.cargoSpilledTons).toBeCloseTo(8, 12);
      expect(corridor.cargoLoadFactor).toBeCloseTo(1.0, 12);
      expect(corridor.colorHex).toBe(ROUTE_COLOR_SPILL_HEX);

      expect(vm.airlineIds).toEqual(['air-1', 'air-2', 'air-3', 'air-cargo']);
      expect(vm.airlinesById['air-cargo']).toEqual({
        id: 'air-cargo',
        name: 'air-cargo',
        iataCode: 'AI',
        colorHex: 0x94a3b8,
      });

      expect(vm.airportsById['AAA']?.routeCount).toBe(4);
      expect(vm.airportsById['AAA']?.airlineIds).toEqual(['air-1', 'air-2', 'air-cargo']);
      expect(vm.airportsById['BBB']?.routeCount).toBe(4);
      expect(vm.airportsById['BBB']?.airlineIds).toEqual(['air-1', 'air-2', 'air-3', 'air-cargo']);

      expect(vm.routesById['air-1|AAA|BBB']?.laneRank).toBe(-1);
      expect(vm.routesById['air-2|AAA|BBB']?.laneRank).toBe(0);
      expect(vm.routesById['air-cargo|AAA|BBB']?.laneRank).toBe(1);
    });

    it('filters inactive cargo endpoints, warns on coincident endpoints, and excludes unregistered airlines', () => {
      const world = makeFixtureWorld();
      const snapshot = makeFixtureSnapshot();
      const cargoSnapshot = makeCargoSnapshot([
        {
          cargoEdgeId: 'c-inactive',
          airlineId: 'ghost-inactive',
          originAirportId: 'AAA',
          destinationAirportId: 'OFF',
          serviceMode: 'cargo',
          capacityTons: 50,
          demandTons: 10,
          carriedTons: 10,
          spilledTons: 0,
          loadFactor: 0.2,
        },
        {
          cargoEdgeId: 'c-coincident',
          airlineId: 'ghost-coincident',
          originAirportId: 'AAA',
          destinationAirportId: 'COI',
          serviceMode: 'cargo',
          capacityTons: 50,
          demandTons: 10,
          carriedTons: 10,
          spilledTons: 0,
          loadFactor: 0.2,
        },
      ]);

      const vm = buildGlobeViewModel(world, snapshot, 1, cargoSnapshot);
      expect(vm.warnings).toContain(
        'Route c-coincident has coincident endpoints and was omitted from the map.',
      );
      expect(vm.airlineIds).not.toContain('ghost-inactive');
      expect(vm.airlineIds).not.toContain('ghost-coincident');
      expect(vm.airlinesById['ghost-inactive']).toBeUndefined();
      expect(vm.airlinesById['ghost-coincident']).toBeUndefined();
      expect(vm.routesById['ghost-inactive|AAA|OFF']).toBeUndefined();
      expect(vm.routesById['ghost-coincident|AAA|COI']).toBeUndefined();
    });

    it('handles cargo visibility under cabinClass and spillOnly filters', () => {
      const world = makeFixtureWorld();
      const snapshot = makeFixtureSnapshot();
      const cargoSnapshot = makeCargoSnapshot([
        {
          cargoEdgeId: 'f-clean',
          airlineId: 'cargo-clean',
          originAirportId: 'BBB',
          destinationAirportId: 'CCC',
          serviceMode: 'cargo',
          capacityTons: 100,
          demandTons: 40,
          carriedTons: 40,
          spilledTons: 0,
          loadFactor: 0.4,
        },
        {
          cargoEdgeId: 'f-spill',
          airlineId: 'cargo-spill',
          originAirportId: 'AAA',
          destinationAirportId: 'HUB',
          serviceMode: 'cargo',
          capacityTons: 100,
          demandTons: 110,
          carriedTons: 100,
          spilledTons: 10,
          loadFactor: 1.0,
        },
        {
          cargoEdgeId: 'm-cargo-spill',
          airlineId: 'air-2',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          serviceMode: 'both',
          capacityTons: 20,
          demandTons: 24,
          carriedTons: 20,
          spilledTons: 4,
          loadFactor: 1.0,
        },
      ]);

      const vm = buildGlobeViewModel(world, snapshot, 1, cargoSnapshot);
      const cleanFreighter = vm.routesById['cargo-clean|BBB|CCC'];
      const spillFreighter = vm.routesById['cargo-spill|AAA|HUB'];
      const mixedCargoSpill = vm.routesById['air-2|AAA|BBB'];
      const paxSpillOnly = vm.routesById['air-1|AAA|BBB'];
      expect(cleanFreighter).toBeDefined();
      expect(spillFreighter).toBeDefined();
      expect(mixedCargoSpill).toBeDefined();
      expect(paxSpillOnly).toBeDefined();
      if (
        cleanFreighter === undefined ||
        spillFreighter === undefined ||
        mixedCargoSpill === undefined ||
        paxSpillOnly === undefined
      ) {
        return;
      }

      expect(isRouteVisible(cleanFreighter, ALL_NO_SPILL)).toBe(true);
      expect(isRouteVisible(cleanFreighter, ALL_SPILL_ONLY)).toBe(false);
      expect(isRouteVisible(cleanFreighter, ECON_NO_SPILL)).toBe(false);
      expect(isRouteVisible(cleanFreighter, ECON_SPILL_ONLY)).toBe(false);

      expect(isRouteVisible(spillFreighter, ALL_NO_SPILL)).toBe(true);
      expect(isRouteVisible(spillFreighter, ALL_SPILL_ONLY)).toBe(true);
      expect(isRouteVisible(spillFreighter, ECON_NO_SPILL)).toBe(false);
      expect(isRouteVisible(spillFreighter, ECON_SPILL_ONLY)).toBe(false);

      expect(isRouteVisible(mixedCargoSpill, ALL_SPILL_ONLY)).toBe(true);
      expect(isRouteVisible(mixedCargoSpill, ECON_SPILL_ONLY)).toBe(false);

      expect(isRouteVisible(paxSpillOnly, ALL_SPILL_ONLY)).toBe(true);
      expect(isRouteVisible(paxSpillOnly, ECON_SPILL_ONLY)).toBe(true);
    });

    it('is bit-identical under permutations of cargoSnapshot.flightCargos', () => {
      const world = makeFixtureWorld();
      const snapshot = makeFixtureSnapshot();
      const cargos: readonly FlightCargoSnapshot[] = [
        {
          cargoEdgeId: 'c-1',
          airlineId: 'air-cargo-b',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          serviceMode: 'cargo',
          capacityTons: 60,
          demandTons: 55,
          carriedTons: 55,
          spilledTons: 0,
          loadFactor: 55 / 60,
        },
        {
          cargoEdgeId: 'c-2',
          airlineId: 'air-cargo-a',
          originAirportId: 'BBB',
          destinationAirportId: 'AAA',
          serviceMode: 'cargo',
          capacityTons: 40,
          demandTons: 48,
          carriedTons: 40,
          spilledTons: 8,
          loadFactor: 1.0,
        },
        {
          cargoEdgeId: 'c-3',
          airlineId: 'air-cargo-a',
          originAirportId: 'AAA',
          destinationAirportId: 'COI',
          serviceMode: 'cargo',
          capacityTons: 10,
          demandTons: 10,
          carriedTons: 10,
          spilledTons: 0,
          loadFactor: 1.0,
        },
        {
          cargoEdgeId: 'c-4',
          airlineId: 'air-1',
          originAirportId: 'AAA',
          destinationAirportId: 'COI',
          serviceMode: 'both',
          capacityTons: 5,
          demandTons: 5,
          carriedTons: 5,
          spilledTons: 0,
          loadFactor: 1.0,
        },
        {
          cargoEdgeId: 'c-5',
          airlineId: 'air-1',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          serviceMode: 'both',
          capacityTons: 25,
          demandTons: 12.5,
          carriedTons: 12.5,
          spilledTons: 0,
          loadFactor: 0.5,
        },
        {
          cargoEdgeId: 'c-6',
          airlineId: 'air-cargo-a',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          serviceMode: 'cargo',
          capacityTons: 80,
          demandTons: 70,
          carriedTons: 70,
          spilledTons: 0,
          loadFactor: 0.875,
        },
        {
          cargoEdgeId: 'c-7',
          airlineId: 'air-cargo-b',
          originAirportId: 'AAA',
          destinationAirportId: 'BBB',
          serviceMode: 'cargo',
          capacityTons: 30,
          demandTons: 33,
          carriedTons: 30,
          spilledTons: 3,
          loadFactor: 1.0,
        },
      ];

      const base = JSON.stringify(
        buildGlobeViewModel(world, snapshot, 1, makeCargoSnapshot(cargos)),
      );
      const reversed = JSON.stringify(
        buildGlobeViewModel(world, snapshot, 1, makeCargoSnapshot([...cargos].reverse())),
      );
      const rotated = JSON.stringify(
        buildGlobeViewModel(world, snapshot, 1, makeCargoSnapshot(rotateArray(cargos, 3))),
      );

      expect(reversed).toBe(base);
      expect(rotated).toBe(base);
    });

    it('merges single-leg cargo onto a bidirectional passenger corridor without touching the opposite leg or passenger fields', () => {
      const baseWorld = makeFixtureWorld();
      const baseSnapshot = makeFixtureSnapshot();
      const world: ResolvedWorld = {
        ...baseWorld,
        demandInput: {
          ...baseWorld.demandInput,
          flightEdges: [
            {
              id: 'e-fwd',
              airlineId: 'air-1',
              originAirportId: 'AAA',
              destinationAirportId: 'BBB',
              frequencyPerTurn: 10,
              flightMinutes: 580,
              reliability: 0.92,
              groundQuality: 0.8,
              cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 400, quality: 0.6 }],
            },
            {
              id: 'e-rev',
              airlineId: 'air-1',
              originAirportId: 'BBB',
              destinationAirportId: 'AAA',
              frequencyPerTurn: 10,
              flightMinutes: 585,
              reliability: 0.92,
              groundQuality: 0.8,
              cabins: [{ cabin: 'economy', seatsOffered: 200, fare: 420, quality: 0.6 }],
            },
          ],
        },
      };
      const snapshot: DemandSnapshot = {
        ...baseSnapshot,
        flightCabins: [
          {
            flightEdgeId: 'e-fwd',
            airlineId: 'air-1',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            cabin: 'economy',
            seatsOffered: 100,
            passengersBoarded: 80,
            localPassengers: 80,
            connectingPassengers: 0,
            roundTripPassengers: 60,
            oneWayPassengers: 20,
            passengersBySegment: { budget: 30, leisure: 40, business: 10, first: 0 },
            loadFactor: 0.8,
            revenue: 32_000,
            spilledDemand: 0,
          },
          {
            flightEdgeId: 'e-rev',
            airlineId: 'air-1',
            originAirportId: 'BBB',
            destinationAirportId: 'AAA',
            cabin: 'economy',
            seatsOffered: 200,
            passengersBoarded: 100,
            localPassengers: 100,
            connectingPassengers: 0,
            roundTripPassengers: 80,
            oneWayPassengers: 20,
            passengersBySegment: { budget: 40, leisure: 50, business: 10, first: 0 },
            loadFactor: 0.5,
            revenue: 42_000,
            spilledDemand: 0,
          },
        ],
      };

      const baseVm = buildGlobeViewModel(world, snapshot, 1);
      const baseCorridor = baseVm.routesById['air-1|AAA|BBB'];
      expect(baseCorridor).toBeDefined();
      if (baseCorridor === undefined) {
        return;
      }

      const vm = buildGlobeViewModel(
        world,
        snapshot,
        1,
        makeCargoSnapshot([
          {
            cargoEdgeId: 'c-fwd-only',
            airlineId: 'air-1',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            serviceMode: 'both',
            capacityTons: 40,
            demandTons: 46,
            carriedTons: 40,
            spilledTons: 6,
            loadFactor: 1.0,
          },
          {
            cargoEdgeId: 'c-self-loop',
            airlineId: 'ghost-self',
            originAirportId: 'AAA',
            destinationAirportId: 'AAA',
            serviceMode: 'cargo',
            capacityTons: 20,
            demandTons: 10,
            carriedTons: 10,
            spilledTons: 0,
            loadFactor: 0.5,
          },
        ]),
      );

      expect(vm.warnings).toContain(
        'Route c-self-loop has coincident endpoints and was omitted from the map.',
      );
      expect(vm.airlineIds).not.toContain('ghost-self');

      const corridor = vm.routesById['air-1|AAA|BBB'];
      expect(corridor).toBeDefined();
      if (corridor === undefined) {
        return;
      }
      expect(corridor.loadFactor).toBe(baseCorridor.loadFactor);
      expect(corridor.colorHex).toBe(baseCorridor.colorHex);
      expect(corridor.seatsOffered).toBe(baseCorridor.seatsOffered);
      expect(corridor.passengersBoarded).toBe(baseCorridor.passengersBoarded);
      expect(corridor.forwardLeg?.cargoCarriedTons).toBe(40);
      expect(corridor.forwardLeg?.cargoCapacityTons).toBe(40);
      expect(corridor.forwardLeg?.cargoSpilledTons).toBe(6);
      expect(corridor.forwardLeg?.cargoLoadFactor).toBe(1.0);
      expect(corridor.reverseLeg).not.toBeNull();
      if (corridor.reverseLeg !== null) {
        expect(Object.prototype.hasOwnProperty.call(corridor.reverseLeg, 'cargoCarriedTons')).toBe(
          false,
        );
      }
      expect(corridor.cargoCarriedTons).toBe(40);
      expect(corridor.cargoCapacityTons).toBe(40);
      expect(corridor.cargoSpilledTons).toBe(6);
      expect(corridor.cargoLoadFactor).toBe(1.0);
    });

    it('skips cargo edges with forbidden airlineIds and preserves metadata for pre-registered cargo-only carriers', () => {
      const baseWorld = makeFixtureWorld();
      const world: ResolvedWorld = {
        ...baseWorld,
        airlinesMeta: {
          ...baseWorld.airlinesMeta,
          'cargo-meta': {
            id: 'cargo-meta',
            name: 'Global Freight Express',
            iataCode: 'GF',
            colorHex: 0x22c55e,
          },
        },
      };
      const snapshot = makeFixtureSnapshot();
      const vm = buildGlobeViewModel(
        world,
        snapshot,
        1,
        makeCargoSnapshot([
          {
            cargoEdgeId: 'c-forbidden',
            airlineId: '__proto__',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            serviceMode: 'cargo',
            capacityTons: 50,
            demandTons: 10,
            carriedTons: 10,
            spilledTons: 0,
            loadFactor: 0.2,
          },
          {
            cargoEdgeId: 'c-preregistered',
            airlineId: 'cargo-meta',
            originAirportId: 'AAA',
            destinationAirportId: 'BBB',
            serviceMode: 'cargo',
            capacityTons: 80,
            demandTons: 40,
            carriedTons: 40,
            spilledTons: 0,
            loadFactor: 0.5,
          },
        ]),
      );

      expect(vm.routesById['__proto__|AAA|BBB']).toBeUndefined();
      expect(vm.airlineIds).not.toContain('__proto__');
      expect(vm.airlinesById['cargo-meta']).toEqual({
        id: 'cargo-meta',
        name: 'Global Freight Express',
        iataCode: 'GF',
        colorHex: 0x22c55e,
      });
      const corridor = vm.routesById['cargo-meta|AAA|BBB'];
      expect(corridor?.airlineName).toBe('Global Freight Express');
    });
  });

  describe('fleet-projected route corridor parity', () => {
    interface FleetParityFixture {
      readonly projectedWorld: ResolvedWorld;
      readonly demandSnapshot: DemandSnapshot;
      readonly cargoSnapshot: CargoSnapshot;
      readonly turnNumber: number;
      readonly roundTripPaxId: string;
      readonly oneWayForwardId: string;
      readonly oneWayReverseId: string;
      readonly pausedId: string;
      readonly mixedRoundTripId: string;
      readonly cargoRoundTripId: string;
    }

    function createActiveAirframe(
      airframeId: string,
      modelId: string,
      ownerId: string,
      cabinTemplateId: string | null,
      homeBaseAirportId: string,
    ): AirframeInstance {
      return {
        airframeId,
        modelId,
        ownerId,
        ownershipType: 'owned',
        status: 'active',
        orderTurn: 0,
        deliveryTurn: 0,
        ageTurns: 6,
        flightHours: 1_200,
        condition: 0.96,
        cabinTemplateId,
        homeBaseAirportId,
      };
    }

    function buildFleetParityFixture(): FleetParityFixture {
      const baseDelta = createEmptyWorldDelta();
      const world = resolveDiskWorld(0, {
        ...baseDelta,
        airports: {
          BSB: { maxRunwayFt: 10_827 },
          CDG: { maxRunwayFt: 13_829 },
          GIG: { maxRunwayFt: 13_123 },
          GRU: { maxRunwayFt: 12_139 },
          JFK: { maxRunwayFt: 14_511 },
          LHR: { maxRunwayFt: 12_799 },
          LIS: { maxRunwayFt: 12_484 },
        },
      });
      const b787 = world.aircraftModelsById['b787_9'];
      const b777f = world.aircraftModelsById['b777f'];
      if (b787 === undefined || b777f === undefined) {
        throw new Error('Expected b787_9 and b777f models in disk world.');
      }
      const paxAirlineId = world.playerAirlineId;
      const paxTemplate = buildDefaultCabinTemplate(paxAirlineId, b787);
      const pausedTemplate = buildDefaultCabinTemplate('paused-carrier', b787);
      if (paxTemplate === null || pausedTemplate === null) {
        throw new Error('Expected default cabin templates for b787_9.');
      }

      let state: SimulationState = createInitialState(2026, {
        datasetVersion: world.datasetVersion,
        scenarioId: world.scenarioId,
        fleet: {
          nextAirframeSeq: 5,
          nextRouteSeq: 1,
          airframes: [
            createActiveAirframe('af-pax', b787.id, paxAirlineId, paxTemplate.templateId, 'GRU'),
            createActiveAirframe('af-mixed', b787.id, paxAirlineId, paxTemplate.templateId, 'GRU'),
            createActiveAirframe('af-cargo', b777f.id, paxAirlineId, null, 'GRU'),
            createActiveAirframe(
              'af-paused',
              b787.id,
              'paused-carrier',
              pausedTemplate.templateId,
              'GRU',
            ),
          ],
          cabinTemplates: [paxTemplate, pausedTemplate],
          manufacturerBacklog: {},
          routeAssignments: [],
        },
      });

      const rtPax = createRoute(state, world, {
        airframeId: 'af-pax',
        airlineId: paxAirlineId,
        originAirportId: 'GRU',
        destinationAirportId: 'JFK',
        directionMode: 'round_trip',
        serviceMode: 'passenger',
        frequencyPerTurn: 10,
        fares: { economy: 650 },
      });
      if (!rtPax.ok) {
        throw new Error(`rtPax failed: ${rtPax.message}`);
      }
      state = rtPax.state;

      const owFwd = createRoute(state, world, {
        airframeId: 'af-pax',
        airlineId: paxAirlineId,
        originAirportId: 'JFK',
        destinationAirportId: 'LHR',
        directionMode: 'one_way',
        serviceMode: 'passenger',
        frequencyPerTurn: 10,
        fares: { economy: 550 },
      });
      if (!owFwd.ok) {
        throw new Error(`owFwd failed: ${owFwd.message}`);
      }
      state = owFwd.state;

      const owRev = createRoute(state, world, {
        airframeId: 'af-pax',
        airlineId: paxAirlineId,
        originAirportId: 'GRU',
        destinationAirportId: 'GIG',
        directionMode: 'one_way',
        serviceMode: 'passenger',
        frequencyPerTurn: 10,
        fares: { economy: 140 },
      });
      if (!owRev.ok) {
        throw new Error(`owRev failed: ${owRev.message}`);
      }
      state = owRev.state;

      const pausedCreated = createRoute(state, world, {
        airframeId: 'af-paused',
        airlineId: 'paused-carrier',
        originAirportId: 'GRU',
        destinationAirportId: 'BSB',
        directionMode: 'round_trip',
        serviceMode: 'passenger',
        frequencyPerTurn: 5,
        fares: { economy: 180 },
      });
      if (!pausedCreated.ok) {
        throw new Error(`pausedCreated failed: ${pausedCreated.message}`);
      }
      const pausedRes = pauseRoute(pausedCreated.state, world, pausedCreated.route.assignmentId);
      if (!pausedRes.ok) {
        throw new Error(`pausedRes failed: ${pausedRes.message}`);
      }
      state = pausedRes.state;

      const mixedRt = createRoute(state, world, {
        airframeId: 'af-mixed',
        airlineId: paxAirlineId,
        originAirportId: 'GRU',
        destinationAirportId: 'CDG',
        directionMode: 'round_trip',
        serviceMode: 'both',
        frequencyPerTurn: 10,
        fares: { economy: 780 },
        cargoRatePerTon: 4_500,
      });
      if (!mixedRt.ok) {
        throw new Error(`mixedRt failed: ${mixedRt.message}`);
      }
      state = mixedRt.state;

      const cargoRt = createRoute(state, world, {
        airframeId: 'af-cargo',
        airlineId: paxAirlineId,
        originAirportId: 'GRU',
        destinationAirportId: 'LIS',
        directionMode: 'round_trip',
        serviceMode: 'cargo',
        frequencyPerTurn: 8,
        cargoRatePerTon: 3_800,
      });
      if (!cargoRt.ok) {
        throw new Error(`cargoRt failed: ${cargoRt.message}`);
      }
      state = cargoRt.state;

      const flightEdges = projectFleetToFlightEdges(state.fleet, world);
      const turnResult = resolveSimulationTurn(state, world);
      if (!turnResult.ok) {
        throw new Error(`resolveSimulationTurn failed: ${turnResult.message}`);
      }

      const projectedWorld: ResolvedWorld = {
        ...world,
        demandInput: {
          ...world.demandInput,
          flightEdges,
        },
      };

      return {
        projectedWorld,
        demandSnapshot: turnResult.demandSnapshot,
        cargoSnapshot: turnResult.cargoSnapshot,
        turnNumber: turnResult.state.turn,
        roundTripPaxId: rtPax.route.assignmentId,
        oneWayForwardId: owFwd.route.assignmentId,
        oneWayReverseId: owRev.route.assignmentId,
        pausedId: pausedCreated.route.assignmentId,
        mixedRoundTripId: mixedRt.route.assignmentId,
        cargoRoundTripId: cargoRt.route.assignmentId,
      };
    }

    it('folds round_trip passenger edges into paired legs and one_way routes into a single direction', () => {
      const fixture = buildFleetParityFixture();
      const vm = buildGlobeViewModel(
        fixture.projectedWorld,
        fixture.demandSnapshot,
        fixture.turnNumber,
        fixture.cargoSnapshot,
      );

      expect(vm.routes).toHaveLength(5);

      const rtCorridor = vm.routesById['meridian|GRU|JFK'];
      expect(rtCorridor).toBeDefined();
      expect(rtCorridor?.minAirportId).toBe('GRU');
      expect(rtCorridor?.maxAirportId).toBe('JFK');
      expect(rtCorridor?.forwardLeg?.originAirportId).toBe('GRU');
      expect(rtCorridor?.forwardLeg?.destinationAirportId).toBe('JFK');
      expect(rtCorridor?.forwardLeg?.flightEdgeIds).toEqual([fixture.roundTripPaxId]);
      expect(rtCorridor?.reverseLeg?.originAirportId).toBe('JFK');
      expect(rtCorridor?.reverseLeg?.destinationAirportId).toBe('GRU');
      expect(rtCorridor?.reverseLeg?.flightEdgeIds).toEqual([`${fixture.roundTripPaxId}:return`]);
      expect(rtCorridor?.cabinMask).toBe(CABIN_BIT_MASK.economy);
      expect(rtCorridor?.seatsOffered).toBeGreaterThan(0);

      const owFwdCorridor = vm.routesById['meridian|JFK|LHR'];
      expect(owFwdCorridor).toBeDefined();
      expect(owFwdCorridor?.minAirportId).toBe('JFK');
      expect(owFwdCorridor?.maxAirportId).toBe('LHR');
      expect(owFwdCorridor?.forwardLeg?.originAirportId).toBe('JFK');
      expect(owFwdCorridor?.forwardLeg?.destinationAirportId).toBe('LHR');
      expect(owFwdCorridor?.forwardLeg?.flightEdgeIds).toEqual([fixture.oneWayForwardId]);
      expect(owFwdCorridor?.reverseLeg).toBeNull();

      const owRevCorridor = vm.routesById['meridian|GIG|GRU'];
      expect(owRevCorridor).toBeDefined();
      expect(owRevCorridor?.minAirportId).toBe('GIG');
      expect(owRevCorridor?.maxAirportId).toBe('GRU');
      expect(owRevCorridor?.forwardLeg).toBeNull();
      expect(owRevCorridor?.reverseLeg?.originAirportId).toBe('GRU');
      expect(owRevCorridor?.reverseLeg?.destinationAirportId).toBe('GIG');
      expect(owRevCorridor?.reverseLeg?.flightEdgeIds).toEqual([fixture.oneWayReverseId]);
    });

    it('excludes paused routes from corridors and airport route counts and airlineIds', () => {
      const fixture = buildFleetParityFixture();
      const vm = buildGlobeViewModel(
        fixture.projectedWorld,
        fixture.demandSnapshot,
        fixture.turnNumber,
        fixture.cargoSnapshot,
      );

      expect(vm.routesById['paused-carrier|BSB|GRU']).toBeUndefined();
      expect(vm.airlineIds).not.toContain('paused-carrier');
      for (const route of vm.routes) {
        const edgeIds = [
          ...(route.forwardLeg?.flightEdgeIds ?? []),
          ...(route.reverseLeg?.flightEdgeIds ?? []),
        ];
        expect(edgeIds).not.toContain(fixture.pausedId);
        expect(edgeIds).not.toContain(`${fixture.pausedId}:return`);
      }

      expect(vm.airportsById['BSB']?.routeCount).toBe(0);
      expect(vm.airportsById['BSB']?.airlineIds).toEqual([]);
      expect(vm.airportsById['GRU']?.routeCount).toBe(4);
      expect(vm.airportsById['GRU']?.airlineIds).toEqual(['meridian']);
    });

    it('renders cargo-only and mixed round_trip corridors without clobbering passenger metrics', () => {
      const fixture = buildFleetParityFixture();
      const vmPaxOnly = buildGlobeViewModel(
        fixture.projectedWorld,
        fixture.demandSnapshot,
        fixture.turnNumber,
      );
      const vm = buildGlobeViewModel(
        fixture.projectedWorld,
        fixture.demandSnapshot,
        fixture.turnNumber,
        fixture.cargoSnapshot,
      );

      const cargoCorridor = vm.routesById['meridian|GRU|LIS'];
      expect(cargoCorridor).toBeDefined();
      if (cargoCorridor === undefined) {
        return;
      }
      expect(cargoCorridor.cabinMask).toBe(0);
      expect(cargoCorridor.seatsOffered).toBe(0);
      expect(cargoCorridor.passengersBoarded).toBe(0);
      expect(cargoCorridor.cabins).toEqual({});
      expect(cargoCorridor.forwardLeg?.originAirportId).toBe('GRU');
      expect(cargoCorridor.forwardLeg?.destinationAirportId).toBe('LIS');
      expect(cargoCorridor.forwardLeg?.flightEdgeIds).toEqual([]);
      expect(cargoCorridor.reverseLeg?.originAirportId).toBe('LIS');
      expect(cargoCorridor.reverseLeg?.destinationAirportId).toBe('GRU');
      expect(cargoCorridor.reverseLeg?.flightEdgeIds).toEqual([]);
      expect(cargoCorridor.forwardLeg?.cargoCapacityTons).toBeGreaterThan(0);
      expect(cargoCorridor.forwardLeg?.cargoCarriedTons).toBeGreaterThan(0);
      expect(cargoCorridor.forwardLeg?.cargoSpilledTons).toBeGreaterThanOrEqual(0);
      expect(cargoCorridor.forwardLeg?.cargoLoadFactor).toBeGreaterThan(0);
      expect(cargoCorridor.reverseLeg?.cargoCapacityTons).toBeGreaterThan(0);
      expect(cargoCorridor.reverseLeg?.cargoCarriedTons).toBeGreaterThan(0);
      expect(cargoCorridor.reverseLeg?.cargoSpilledTons).toBeGreaterThanOrEqual(0);
      expect(cargoCorridor.reverseLeg?.cargoLoadFactor).toBeGreaterThan(0);
      expect(cargoCorridor.cargoCarriedTons).toBeCloseTo(
        (cargoCorridor.forwardLeg?.cargoCarriedTons ?? 0) +
          (cargoCorridor.reverseLeg?.cargoCarriedTons ?? 0),
        12,
      );
      expect(cargoCorridor.cargoCapacityTons).toBeCloseTo(
        (cargoCorridor.forwardLeg?.cargoCapacityTons ?? 0) +
          (cargoCorridor.reverseLeg?.cargoCapacityTons ?? 0),
        12,
      );
      expect(cargoCorridor.cargoSpilledTons).toBeCloseTo(
        (cargoCorridor.forwardLeg?.cargoSpilledTons ?? 0) +
          (cargoCorridor.reverseLeg?.cargoSpilledTons ?? 0),
        12,
      );
      expect(cargoCorridor.cargoLoadFactor).toBeCloseTo(
        Math.max(
          cargoCorridor.forwardLeg?.cargoLoadFactor ?? 0,
          cargoCorridor.reverseLeg?.cargoLoadFactor ?? 0,
        ),
        12,
      );

      const mixedBase = vmPaxOnly.routesById['meridian|CDG|GRU'];
      const mixedCorridor = vm.routesById['meridian|CDG|GRU'];
      expect(mixedBase).toBeDefined();
      expect(mixedCorridor).toBeDefined();
      if (mixedBase === undefined || mixedCorridor === undefined) {
        return;
      }
      expect(mixedCorridor.forwardLeg?.originAirportId).toBe('CDG');
      expect(mixedCorridor.forwardLeg?.destinationAirportId).toBe('GRU');
      expect(mixedCorridor.forwardLeg?.flightEdgeIds).toEqual([
        `${fixture.mixedRoundTripId}:return`,
      ]);
      expect(mixedCorridor.reverseLeg?.originAirportId).toBe('GRU');
      expect(mixedCorridor.reverseLeg?.destinationAirportId).toBe('CDG');
      expect(mixedCorridor.reverseLeg?.flightEdgeIds).toEqual([fixture.mixedRoundTripId]);
      expect(mixedCorridor.forwardLeg?.cargoCapacityTons).toBeGreaterThan(0);
      expect(mixedCorridor.forwardLeg?.cargoCarriedTons).toBeGreaterThan(0);
      expect(mixedCorridor.reverseLeg?.cargoCapacityTons).toBeGreaterThan(0);
      expect(mixedCorridor.reverseLeg?.cargoCarriedTons).toBeGreaterThan(0);
      expect(mixedCorridor.loadFactor).toBe(mixedBase.loadFactor);
      expect(mixedCorridor.colorHex).toBe(mixedBase.colorHex);
      expect(mixedCorridor.seatsOffered).toBe(mixedBase.seatsOffered);
      expect(mixedCorridor.passengersBoarded).toBe(mixedBase.passengersBoarded);
      expect(mixedCorridor.cabinMask).toBe(mixedBase.cabinMask);
    });

    it('produces identical RouteCorridorVMs across repeated buildGlobeViewModel calls', () => {
      const fixture = buildFleetParityFixture();
      const first = buildGlobeViewModel(
        fixture.projectedWorld,
        fixture.demandSnapshot,
        fixture.turnNumber,
        fixture.cargoSnapshot,
      );
      const second = buildGlobeViewModel(
        fixture.projectedWorld,
        fixture.demandSnapshot,
        fixture.turnNumber,
        fixture.cargoSnapshot,
      );

      expect(second.routes).toEqual(first.routes);
      expect(JSON.stringify(second.routes)).toBe(JSON.stringify(first.routes));
    });
  });
});
