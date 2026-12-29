import { describe, expect, it } from 'vitest';
import {
  resolveDemandTurn,
  type AirportNode,
  type DemandEngineInput,
  type DemandSnapshot,
  type FlightEdge,
  type GroundBridge,
  type RegionNode,
} from '@/engine/index';

function makeRegion(
  id: string,
  lat: number,
  lon: number,
  overrides?: Partial<RegionNode>,
): RegionNode {
  return {
    id,
    lat,
    lon,
    population: 5_000_000,
    gdpPerCapita: 48_000,
    tourismAppeal: 0.7,
    businessIndex: 0.75,
    seasonalityFactor: 1,
    ...overrides,
  };
}

function makeAirport(
  id: string,
  lat: number,
  lon: number,
  overrides?: Partial<AirportNode>,
): AirportNode {
  return {
    id,
    lat,
    lon,
    active: true,
    minConnectionMinutes: 45,
    transferFrictionMinutes: 15,
    ...overrides,
  };
}

function makeBridge(
  regionId: string,
  airportId: string,
  travelMinutes = 30,
  transitCost = 15,
): GroundBridge {
  return { regionId, airportId, travelMinutes, transitCost };
}

function makeBiDirectionalFlights(
  prefix: string,
  airlineId: string,
  airportA: string,
  airportB: string,
  overrides?: Partial<FlightEdge>,
): readonly FlightEdge[] {
  return [
    {
      id: `${prefix}-ab`,
      airlineId,
      originAirportId: airportA,
      destinationAirportId: airportB,
      frequencyPerTurn: 35,
      flightMinutes: 180,
      reliability: 0.94,
      groundQuality: 0.8,
      cabins: [
        { cabin: 'economy', seatsOffered: 25_000, fare: 200, quality: 0.75 },
        { cabin: 'business', seatsOffered: 8_000, fare: 650, quality: 0.9 },
      ],
      ...overrides,
    },
    {
      id: `${prefix}-ba`,
      airlineId,
      originAirportId: airportB,
      destinationAirportId: airportA,
      frequencyPerTurn: 35,
      flightMinutes: 180,
      reliability: 0.94,
      groundQuality: 0.8,
      cabins: [
        { cabin: 'economy', seatsOffered: 25_000, fare: 200, quality: 0.75 },
        { cabin: 'business', seatsOffered: 8_000, fare: 650, quality: 0.9 },
      ],
      ...overrides,
    },
  ];
}

function unwrapSnapshot(input: DemandEngineInput): DemandSnapshot {
  const result = resolveDemandTurn(input);
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result.snapshot;
}

function getAirlineShare(
  snapshot: DemandSnapshot,
  originId: string,
  destId: string,
  airlineId: string,
): number {
  const market = snapshot.odMarkets.find(
    (m) => m.originRegionId === originId && m.destinationRegionId === destId,
  );
  const share = market?.airlineShares.find((a) => a.airlineId === airlineId);
  return share?.marketShare ?? 0;
}

function assertSnapshotAccountingInvariants(
  snapshot: DemandSnapshot,
  input: DemandEngineInput,
): void {
  const fareByKey = new Map<string, number>();
  for (const edge of input.flightEdges) {
    for (const offer of edge.cabins) {
      fareByKey.set(`${edge.id}:${offer.cabin}`, offer.fare);
    }
  }

  for (const fc of snapshot.flightCabins) {
    expect(Number.isInteger(fc.passengersBoarded)).toBe(true);
    expect(fc.passengersBoarded).toBeGreaterThanOrEqual(0);
    expect(fc.passengersBoarded).toBeLessThanOrEqual(fc.seatsOffered);
    expect(fc.localPassengers + fc.connectingPassengers).toBe(fc.passengersBoarded);
    expect(fc.roundTripPassengers + fc.oneWayPassengers).toBe(fc.passengersBoarded);
    expect(
      fc.passengersBySegment.budget +
        fc.passengersBySegment.leisure +
        fc.passengersBySegment.business +
        fc.passengersBySegment.first,
    ).toBe(fc.passengersBoarded);
    expect(fc.loadFactor).toBeGreaterThanOrEqual(0);
    expect(fc.loadFactor).toBeLessThanOrEqual(1);
    expect(fc.loadFactor).toBeCloseTo(fc.passengersBoarded / fc.seatsOffered, 12);
    expect(fc.revenue).toBe(
      fc.passengersBoarded * (fareByKey.get(`${fc.flightEdgeId}:${fc.cabin}`) ?? 0),
    );
    expect(Number.isSafeInteger(fc.revenue)).toBe(true);
    expect(Number.isFinite(fc.spilledDemand)).toBe(true);
    expect(fc.spilledDemand).toBeGreaterThanOrEqual(0);
  }

  for (const od of snapshot.odMarkets) {
    expect(Number.isInteger(od.boardedDemand)).toBe(true);
    expect(od.boardedDemand).toBeLessThanOrEqual(od.potentialDemand);
    expect(od.doNotFlyDemand).toBeGreaterThanOrEqual(0);
    expect(od.doNotFlyDemand).toBeCloseTo(od.potentialDemand - od.boardedDemand, 9);
    expect(od.spilledDemand).toBeGreaterThanOrEqual(0);
    const segSum =
      od.bySegment.budget.boardedDemand +
      od.bySegment.leisure.boardedDemand +
      od.bySegment.business.boardedDemand +
      od.bySegment.first.boardedDemand;
    expect(segSum).toBe(od.boardedDemand);
  }

  const diag = snapshot.diagnostics;
  expect(diag.reachablePotentialDemand).toBeCloseTo(
    diag.totalBoardedTrips + diag.totalDoNotFlyDemand,
    9,
  );
  expect(diag.reachablePotentialDemand).toBeLessThanOrEqual(diag.totalSystemPotentialDemand + 1e-9);
}

describe('Demand engine end-to-end invariants', () => {
  it('enforces No Winner-Take-All on close competitors', () => {
    const input: DemandEngineInput = {
      regions: [makeRegion('reg-a', 40.71, -74.0), makeRegion('reg-b', 41.88, -87.63)],
      airports: [makeAirport('JFK', 40.64, -73.78), makeAirport('ORD', 41.97, -87.9)],
      groundBridges: [makeBridge('reg-a', 'JFK'), makeBridge('reg-b', 'ORD')],
      flightEdges: [
        ...makeBiDirectionalFlights('a1', 'alpha', 'JFK', 'ORD', {
          cabins: [{ cabin: 'economy', seatsOffered: 25_000, fare: 175, quality: 0.78 }],
        }),
        ...makeBiDirectionalFlights('b1', 'beta', 'JFK', 'ORD', {
          cabins: [{ cabin: 'economy', seatsOffered: 25_000, fare: 185, quality: 0.76 }],
        }),
      ],
    };

    const snapshot = unwrapSnapshot(input);
    const alphaShare = getAirlineShare(snapshot, 'reg-a', 'reg-b', 'alpha');
    const betaShare = getAirlineShare(snapshot, 'reg-a', 'reg-b', 'beta');

    expect(alphaShare).toBeGreaterThan(0.2);
    expect(alphaShare).toBeLessThan(0.8);
    expect(betaShare).toBeGreaterThan(0.2);
    expect(betaShare).toBeLessThan(0.8);
    assertSnapshotAccountingInvariants(snapshot, input);
  });

  it('enforces No Clone-Flight Exploit with sharply diminishing marginal share', () => {
    const baseInput: DemandEngineInput = {
      regions: [makeRegion('reg-a', 40.71, -74.0), makeRegion('reg-b', 41.88, -87.63)],
      airports: [makeAirport('JFK', 40.64, -73.78), makeAirport('ORD', 41.97, -87.9)],
      groundBridges: [makeBridge('reg-a', 'JFK'), makeBridge('reg-b', 'ORD')],
      flightEdges: [
        ...makeBiDirectionalFlights('a1', 'alpha', 'JFK', 'ORD', {
          cabins: [{ cabin: 'economy', seatsOffered: 25_000, fare: 180, quality: 0.75 }],
        }),
        ...makeBiDirectionalFlights('b1', 'beta', 'JFK', 'ORD', {
          cabins: [{ cabin: 'economy', seatsOffered: 25_000, fare: 180, quality: 0.75 }],
        }),
      ],
    };

    const cloneInput: DemandEngineInput = {
      ...baseInput,
      flightEdges: [
        ...baseInput.flightEdges,
        ...makeBiDirectionalFlights('a2', 'alpha', 'JFK', 'ORD', {
          cabins: [{ cabin: 'economy', seatsOffered: 25_000, fare: 180, quality: 0.75 }],
        }),
        ...makeBiDirectionalFlights('a3', 'alpha', 'JFK', 'ORD', {
          cabins: [{ cabin: 'economy', seatsOffered: 25_000, fare: 180, quality: 0.75 }],
        }),
        ...makeBiDirectionalFlights('a4', 'alpha', 'JFK', 'ORD', {
          cabins: [{ cabin: 'economy', seatsOffered: 25_000, fare: 180, quality: 0.75 }],
        }),
      ],
    };

    const baseSnap = unwrapSnapshot(baseInput);
    const cloneSnap = unwrapSnapshot(cloneInput);
    const baseAlpha = getAirlineShare(baseSnap, 'reg-a', 'reg-b', 'alpha');
    const cloneAlpha = getAirlineShare(cloneSnap, 'reg-a', 'reg-b', 'alpha');

    expect(cloneAlpha - baseAlpha).toBeLessThan(0.18);
    expect(getAirlineShare(cloneSnap, 'reg-a', 'reg-b', 'beta')).toBeGreaterThan(0.32);
    assertSnapshotAccountingInvariants(cloneSnap, cloneInput);
  });

  it('enforces No Monopoly Price Gouging smoothly toward DO_NOT_FLY', () => {
    const buildWithFare = (fare: number): DemandEngineInput => ({
      regions: [makeRegion('reg-a', 40.71, -74.0), makeRegion('reg-b', 41.88, -87.63)],
      airports: [makeAirport('JFK', 40.64, -73.78), makeAirport('ORD', 41.97, -87.9)],
      groundBridges: [makeBridge('reg-a', 'JFK'), makeBridge('reg-b', 'ORD')],
      flightEdges: makeBiDirectionalFlights('mono', 'alpha', 'JFK', 'ORD', {
        cabins: [{ cabin: 'economy', seatsOffered: 30_000, fare, quality: 0.75 }],
      }),
    });

    const low = unwrapSnapshot(buildWithFare(120));
    const high = unwrapSnapshot(buildWithFare(800));
    const absurd = unwrapSnapshot(buildWithFare(10_000));

    expect(low.diagnostics.totalBoardedTrips).toBeGreaterThan(high.diagnostics.totalBoardedTrips);
    expect(high.diagnostics.totalBoardedTrips).toBeGreaterThan(
      absurd.diagnostics.totalBoardedTrips,
    );
    expect(absurd.diagnostics.totalBoardedTrips).toBeLessThan(
      low.diagnostics.totalBoardedTrips * 0.05,
    );
  });

  it('enforces No Ghost Leakage and preserves fragmented competitive markets', () => {
    const ghostInput: DemandEngineInput = {
      regions: [makeRegion('reg-a', 40, -80), makeRegion('reg-b', 40, -70)],
      airports: [
        makeAirport('AAA', 40, -80),
        makeAirport('HUB', 41, -75),
        makeAirport('BBB', 40, -70),
      ],
      groundBridges: [makeBridge('reg-a', 'AAA'), makeBridge('reg-b', 'BBB')],
      flightEdges: [
        ...makeBiDirectionalFlights('good', 'alpha', 'AAA', 'BBB', {
          flightMinutes: 110,
          cabins: [{ cabin: 'economy', seatsOffered: 40_000, fare: 140, quality: 0.85 }],
        }),
        ...makeBiDirectionalFlights('bad1', 'beta', 'AAA', 'HUB', {
          flightMinutes: 100,
          cabins: [{ cabin: 'economy', seatsOffered: 40_000, fare: 2_500, quality: 0.2 }],
        }),
        ...makeBiDirectionalFlights('bad2', 'beta', 'HUB', 'BBB', {
          flightMinutes: 100,
          cabins: [{ cabin: 'economy', seatsOffered: 40_000, fare: 2_500, quality: 0.2 }],
        }),
      ],
    };

    const ghostSnap = unwrapSnapshot(ghostInput);
    expect(getAirlineShare(ghostSnap, 'reg-a', 'reg-b', 'beta')).toBe(0);
    expect(ghostSnap.diagnostics.totalBoardedTrips).toBeGreaterThan(0);

    const fragmentedEdges: FlightEdge[] = [];
    for (let i = 0; i < 16; i += 1) {
      fragmentedEdges.push(
        ...makeBiDirectionalFlights(`frag-${String(i)}`, `carrier-${String(i)}`, 'AAA', 'BBB', {
          flightMinutes: 110,
          cabins: [{ cabin: 'economy', seatsOffered: 20_000, fare: 160, quality: 0.75 }],
        }),
      );
    }

    const fragmentedSnap = unwrapSnapshot({
      regions: [makeRegion('reg-a', 40, -80), makeRegion('reg-b', 40, -70)],
      airports: [makeAirport('AAA', 40, -80), makeAirport('BBB', 40, -70)],
      groundBridges: [makeBridge('reg-a', 'AAA'), makeBridge('reg-b', 'BBB')],
      flightEdges: fragmentedEdges,
    });

    expect(fragmentedSnap.diagnostics.totalBoardedTrips).toBeGreaterThan(0);
    for (const od of fragmentedSnap.odMarkets) {
      expect(Number.isFinite(od.boardedDemand)).toBe(true);
      expect(od.boardedDemand).toBeGreaterThan(0);
    }
  });

  it('supports catchment neutrality, IV_fly stimulation, and bilateral HSR override', () => {
    const catchmentSnap = unwrapSnapshot({
      regions: [
        makeRegion('reg-a', 51.5, -0.12, { businessIndex: 0.85, tourismAppeal: 0.75 }),
        makeRegion('reg-b', 40.42, -3.7, { businessIndex: 0.75, tourismAppeal: 0.85 }),
      ],
      airports: [
        makeAirport('LHR', 51.47, -0.45),
        makeAirport('STN', 51.89, 0.23),
        makeAirport('MAD', 40.47, -3.56),
      ],
      groundBridges: [
        makeBridge('reg-a', 'LHR', 25, 18),
        makeBridge('reg-a', 'STN', 75, 12),
        makeBridge('reg-b', 'MAD', 25, 12),
      ],
      flightEdges: [
        ...makeBiDirectionalFlights('legacy', 'legacy-air', 'LHR', 'MAD', {
          frequencyPerTurn: 90,
          flightMinutes: 145,
          reliability: 0.96,
          groundQuality: 0.9,
          cabins: [
            { cabin: 'economy', seatsOffered: 30_000, fare: 260, quality: 0.82 },
            { cabin: 'business', seatsOffered: 10_000, fare: 850, quality: 0.94 },
          ],
        }),
        ...makeBiDirectionalFlights('lcc', 'lcc-air', 'STN', 'MAD', {
          frequencyPerTurn: 20,
          flightMinutes: 155,
          reliability: 0.88,
          groundQuality: 0.5,
          cabins: [{ cabin: 'economy', seatsOffered: 30_000, fare: 80, quality: 0.55 }],
        }),
      ],
    });

    const legacyBiz = catchmentSnap.flightCabins
      .filter((fc) => fc.airlineId === 'legacy-air' && fc.originAirportId === 'LHR')
      .reduce((sum, fc) => sum + fc.passengersBySegment.business, 0);
    const lccBiz = catchmentSnap.flightCabins
      .filter((fc) => fc.airlineId === 'lcc-air' && fc.originAirportId === 'STN')
      .reduce((sum, fc) => sum + fc.passengersBySegment.business, 0);
    const legacyBudget = catchmentSnap.flightCabins
      .filter((fc) => fc.airlineId === 'legacy-air' && fc.originAirportId === 'LHR')
      .reduce((sum, fc) => sum + fc.passengersBySegment.budget, 0);
    const lccBudget = catchmentSnap.flightCabins
      .filter((fc) => fc.airlineId === 'lcc-air' && fc.originAirportId === 'STN')
      .reduce((sum, fc) => sum + fc.passengersBySegment.budget, 0);

    expect(legacyBiz).toBeGreaterThan(lccBiz);
    expect(lccBudget).toBeGreaterThan(legacyBudget);

    const connectingOnly: DemandEngineInput = {
      regions: [makeRegion('reg-a', 40, -80), makeRegion('reg-b', 40, -70)],
      airports: [
        makeAirport('AAA', 40, -80),
        makeAirport('HUB', 41, -75),
        makeAirport('BBB', 40, -70),
      ],
      groundBridges: [makeBridge('reg-a', 'AAA'), makeBridge('reg-b', 'BBB')],
      flightEdges: [
        ...makeBiDirectionalFlights('l1', 'alpha', 'AAA', 'HUB', {
          flightMinutes: 80,
          cabins: [{ cabin: 'economy', seatsOffered: 30_000, fare: 140, quality: 0.75 }],
        }),
        ...makeBiDirectionalFlights('l2', 'alpha', 'HUB', 'BBB', {
          flightMinutes: 80,
          cabins: [{ cabin: 'economy', seatsOffered: 30_000, fare: 140, quality: 0.75 }],
        }),
      ],
    };

    const withNonStop: DemandEngineInput = {
      ...connectingOnly,
      flightEdges: [
        ...connectingOnly.flightEdges,
        ...makeBiDirectionalFlights('direct', 'alpha', 'AAA', 'BBB', {
          flightMinutes: 110,
          cabins: [{ cabin: 'economy', seatsOffered: 30_000, fare: 240, quality: 0.8 }],
        }),
      ],
    };

    const withLowerFare: DemandEngineInput = {
      ...connectingOnly,
      flightEdges: [
        ...connectingOnly.flightEdges,
        ...makeBiDirectionalFlights('direct', 'alpha', 'AAA', 'BBB', {
          flightMinutes: 110,
          cabins: [{ cabin: 'economy', seatsOffered: 30_000, fare: 120, quality: 0.8 }],
        }),
      ],
    };

    const snapConn = unwrapSnapshot(connectingOnly);
    const snapDirect = unwrapSnapshot(withNonStop);
    const snapCheap = unwrapSnapshot(withLowerFare);

    expect(snapDirect.diagnostics.totalBoardedTrips).toBeGreaterThan(
      snapConn.diagnostics.totalBoardedTrips,
    );
    expect(snapCheap.diagnostics.totalBoardedTrips).toBeGreaterThan(
      snapDirect.diagnostics.totalBoardedTrips,
    );
    expect(snapConn.diagnostics.totalSystemPotentialDemand).toBe(
      snapDirect.diagnostics.totalSystemPotentialDemand,
    );
    expect(snapDirect.diagnostics.totalSystemPotentialDemand).toBe(
      snapCheap.diagnostics.totalSystemPotentialDemand,
    );

    const railBase: DemandEngineInput = {
      regions: [makeRegion('reg-a', 48.85, 2.35), makeRegion('reg-b', 51.5, -0.12)],
      airports: [makeAirport('PAR', 49.0, 2.55), makeAirport('LON', 51.47, -0.45)],
      groundBridges: [makeBridge('reg-a', 'PAR'), makeBridge('reg-b', 'LON')],
      flightEdges: makeBiDirectionalFlights('sh', 'air-a', 'PAR', 'LON', {
        flightMinutes: 75,
        cabins: [{ cabin: 'economy', seatsOffered: 30_000, fare: 140, quality: 0.75 }],
      }),
    };

    const snapWithDefaultHsr = unwrapSnapshot(railBase);
    const snapWithNoRail = unwrapSnapshot({
      ...railBase,
      affinities: [
        {
          regionAId: 'reg-a',
          regionBId: 'reg-b',
          affinityMultiplier: 1,
          railCompetitionFactor: 0,
        },
      ],
    });

    expect(snapWithNoRail.diagnostics.totalBoardedTrips).toBeGreaterThan(
      snapWithDefaultHsr.diagnostics.totalBoardedTrips,
    );
  });

  it('never double-counts system potential demand when adding a pure connecting hub', () => {
    const regions = [
      makeRegion('reg-a', 40, -85),
      makeRegion('reg-b', 40, -65),
      makeRegion('reg-c', 45, -75),
    ];
    const airports = [
      makeAirport('AAA', 40, -85),
      makeAirport('BBB', 40, -65),
      makeAirport('CCC', 45, -75),
      makeAirport('HUB', 41, -75),
    ];
    const groundBridges = [
      makeBridge('reg-a', 'AAA'),
      makeBridge('reg-b', 'BBB'),
      makeBridge('reg-c', 'CCC'),
    ];

    const disconnected = unwrapSnapshot({
      regions,
      airports,
      groundBridges,
      flightEdges: [],
    });

    const connected = unwrapSnapshot({
      regions,
      airports,
      groundBridges,
      flightEdges: [
        ...makeBiDirectionalFlights('h-a', 'hub-air', 'AAA', 'HUB', {
          frequencyPerTurn: 120,
          flightMinutes: 100,
          cabins: [{ cabin: 'economy', seatsOffered: 30_000, fare: 140, quality: 0.75 }],
        }),
        ...makeBiDirectionalFlights('h-b', 'hub-air', 'BBB', 'HUB', {
          frequencyPerTurn: 120,
          flightMinutes: 100,
          cabins: [{ cabin: 'economy', seatsOffered: 30_000, fare: 140, quality: 0.75 }],
        }),
        ...makeBiDirectionalFlights('h-c', 'hub-air', 'CCC', 'HUB', {
          frequencyPerTurn: 120,
          flightMinutes: 80,
          cabins: [{ cabin: 'economy', seatsOffered: 30_000, fare: 140, quality: 0.75 }],
        }),
      ],
    });

    expect(connected.diagnostics.totalSystemPotentialDemand).toBe(
      disconnected.diagnostics.totalSystemPotentialDemand,
    );
    expect(disconnected.diagnostics.evaluatedOdPairs).toBe(0);
    expect(connected.diagnostics.evaluatedOdPairs).toBe(6);
    expect(connected.diagnostics.totalBoardedTrips).toBeGreaterThan(0);
  });

  it('prevents phantom spill on unsaturated trunks and reports zero spill when unconstrained', () => {
    const unconstrainedInput: DemandEngineInput = {
      regions: [makeRegion('reg-a', 40, -80), makeRegion('reg-b', 40, -70)],
      airports: [makeAirport('AAA', 40, -80), makeAirport('BBB', 40, -70)],
      groundBridges: [makeBridge('reg-a', 'AAA'), makeBridge('reg-b', 'BBB')],
      flightEdges: makeBiDirectionalFlights('wide', 'alpha', 'AAA', 'BBB', {
        cabins: [{ cabin: 'economy', seatsOffered: 50_000, fare: 180, quality: 0.75 }],
      }),
    };

    const unconstrained = unwrapSnapshot(unconstrainedInput);
    for (const fc of unconstrained.flightCabins) {
      expect(fc.spilledDemand).toBe(0);
    }
    for (const od of unconstrained.odMarkets) {
      expect(od.spilledDemand).toBe(0);
    }
    assertSnapshotAccountingInvariants(unconstrained, unconstrainedInput);

    const coupledInput: DemandEngineInput = {
      regions: [
        makeRegion('reg-a', 40, -85, { population: 2_000_000 }),
        makeRegion('reg-h', 40, -75, { population: 8_000_000 }),
        makeRegion('reg-b', 40, -65, { population: 8_000_000 }),
      ],
      airports: [
        makeAirport('AAA', 40, -85),
        makeAirport('HUB', 40, -75),
        makeAirport('BBB', 40, -65),
      ],
      groundBridges: [
        makeBridge('reg-a', 'AAA'),
        makeBridge('reg-h', 'HUB'),
        makeBridge('reg-b', 'BBB'),
      ],
      flightEdges: [
        {
          id: 'feeder-ah',
          airlineId: 'alpha',
          originAirportId: 'AAA',
          destinationAirportId: 'HUB',
          frequencyPerTurn: 15,
          flightMinutes: 90,
          reliability: 0.94,
          groundQuality: 0.8,
          cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 120, quality: 0.75 }],
        },
        {
          id: 'trunk-hb',
          airlineId: 'alpha',
          originAirportId: 'HUB',
          destinationAirportId: 'BBB',
          frequencyPerTurn: 60,
          flightMinutes: 90,
          reliability: 0.94,
          groundQuality: 0.8,
          cabins: [{ cabin: 'economy', seatsOffered: 50_000, fare: 120, quality: 0.8 }],
        },
      ],
    };

    const coupled = unwrapSnapshot(coupledInput);
    const feeder = coupled.flightCabins.find((fc) => fc.flightEdgeId === 'feeder-ah');
    const trunk = coupled.flightCabins.find((fc) => fc.flightEdgeId === 'trunk-hb');

    expect(feeder).toBeDefined();
    expect(trunk).toBeDefined();
    if (feeder === undefined || trunk === undefined) {
      return;
    }

    expect(feeder.passengersBoarded).toBeGreaterThan(90);
    expect(feeder.passengersBoarded).toBeLessThanOrEqual(100);
    expect(feeder.spilledDemand).toBeGreaterThan(0);
    expect(trunk.localPassengers).toBeGreaterThan(0);
    expect(trunk.passengersBoarded).toBeLessThan(trunk.seatsOffered);
    expect(trunk.spilledDemand).toBe(0);
    assertSnapshotAccountingInvariants(coupled, coupledInput);
  });

  it('produces asymmetric load factors across directions while balancing round-trip seats', () => {
    const input: DemandEngineInput = {
      regions: [
        makeRegion('reg-a', 40.71, -74.0, { seasonalityFactor: 0.7, tourismAppeal: 0.3 }),
        makeRegion('reg-b', 25.76, -80.19, { seasonalityFactor: 1.8, tourismAppeal: 0.95 }),
      ],
      affinities: [
        {
          regionAId: 'reg-a',
          regionBId: 'reg-b',
          affinityMultiplier: 1.2,
          oneWayShareOverride: 0.35,
        },
      ],
      airports: [makeAirport('JFK', 40.64, -73.78), makeAirport('MIA', 25.79, -80.29)],
      groundBridges: [makeBridge('reg-a', 'JFK'), makeBridge('reg-b', 'MIA')],
      flightEdges: makeBiDirectionalFlights('sun', 'alpha', 'JFK', 'MIA', {
        cabins: [{ cabin: 'economy', seatsOffered: 30_000, fare: 160, quality: 0.75 }],
      }),
    };

    const snapshot = unwrapSnapshot(input);
    const ab = snapshot.flightCabins.find((fc) => fc.flightEdgeId === 'sun-ab');
    const ba = snapshot.flightCabins.find((fc) => fc.flightEdgeId === 'sun-ba');

    expect(ab).toBeDefined();
    expect(ba).toBeDefined();
    if (ab === undefined || ba === undefined) {
      return;
    }

    expect(ab.roundTripPassengers).toBe(ba.roundTripPassengers);
    expect(ab.loadFactor).not.toBeCloseTo(ba.loadFactor, 4);
    assertSnapshotAccountingInvariants(snapshot, input);
  });

  it('resolves a 25-region / 35-airport / 120-edge / 6-airline network deterministically within budget', () => {
    const regions: RegionNode[] = [];
    const airports: AirportNode[] = [];
    const groundBridges: GroundBridge[] = [];
    const flightEdges: FlightEdge[] = [];

    for (let i = 0; i < 25; i += 1) {
      const row = Math.floor(i / 5);
      const col = i % 5;
      const lat = 25 + row * 7;
      const lon = -100 + col * 10;
      const regionId = `reg-${String(i).padStart(2, '0')}`;
      regions.push(
        makeRegion(regionId, lat, lon, {
          population: 2_000_000 + (i % 7) * 1_500_000,
          gdpPerCapita: 25_000 + (i % 5) * 12_000,
          tourismAppeal: 0.35 + (i % 6) * 0.1,
          businessIndex: 0.3 + (i % 5) * 0.15,
          seasonalityFactor: 0.8 + (i % 4) * 0.15,
        }),
      );

      const airportId = `AP${String(i).padStart(2, '0')}`;
      airports.push(makeAirport(airportId, lat + 0.1, lon - 0.1));
      groundBridges.push(makeBridge(regionId, airportId, 25 + (i % 3) * 10, 12 + (i % 4) * 4));
    }

    for (let i = 0; i < 5; i += 1) {
      const row = i;
      const lat = 28 + row * 6;
      const lon = -95 + i * 7;
      const secondaryId = `SC${String(i).padStart(2, '0')}`;
      airports.push(makeAirport(secondaryId, lat + 0.3, lon + 0.3));
      groundBridges.push(makeBridge(`reg-${String(i * 5).padStart(2, '0')}`, secondaryId, 55, 10));
    }

    for (let i = 0; i < 5; i += 1) {
      const hubId = `HB${String(i).padStart(2, '0')}`;
      airports.push(makeAirport(hubId, 36 + i * 2, -88 + i * 5));
    }

    const airlines = ['air-0', 'air-1', 'air-2', 'air-3', 'air-4', 'air-5'];

    for (let i = 0; i < 60; i += 1) {
      const airlineId = airlines[i % airlines.length] ?? 'air-0';
      let originAirportId: string;
      let destAirportId: string;

      if (i < 25) {
        originAirportId = `AP${String(i).padStart(2, '0')}`;
        destAirportId = `HB${String(i % 5).padStart(2, '0')}`;
      } else if (i < 35) {
        const idx = i - 25;
        originAirportId = `HB${String(idx % 5).padStart(2, '0')}`;
        destAirportId = `HB${String((idx + 1) % 5).padStart(2, '0')}`;
      } else if (i < 45) {
        const idx = i - 35;
        originAirportId = `SC${String(idx % 5).padStart(2, '0')}`;
        destAirportId = `AP${String((idx * 2 + 1) % 25).padStart(2, '0')}`;
      } else {
        const a = (i * 3) % 25;
        const b = (a + 1 + (i % 7)) % 25;
        originAirportId = `AP${String(a).padStart(2, '0')}`;
        destAirportId = `AP${String(b).padStart(2, '0')}`;
      }

      const seatsEcon = 1_200 + (i % 5) * 800;
      const seatsBiz = 200 + (i % 4) * 150;
      const fareEcon = 110 + (i % 6) * 45;
      const fareBiz = fareEcon * 3;
      const flightMinutes = 90 + (i % 5) * 55;
      const frequencyPerTurn = 18 + (i % 4) * 12;

      flightEdges.push({
        id: `E${String(i * 2).padStart(3, '0')}`,
        airlineId,
        originAirportId,
        destinationAirportId: destAirportId,
        frequencyPerTurn,
        flightMinutes,
        reliability: 0.9 + (i % 5) * 0.015,
        groundQuality: 0.65 + (i % 4) * 0.08,
        cabins: [
          {
            cabin: 'economy',
            seatsOffered: seatsEcon,
            fare: fareEcon,
            quality: 0.65 + (i % 3) * 0.08,
          },
          {
            cabin: 'business',
            seatsOffered: seatsBiz,
            fare: fareBiz,
            quality: 0.85 + (i % 2) * 0.08,
          },
        ],
      });
      flightEdges.push({
        id: `E${String(i * 2 + 1).padStart(3, '0')}`,
        airlineId,
        originAirportId: destAirportId,
        destinationAirportId: originAirportId,
        frequencyPerTurn,
        flightMinutes,
        reliability: 0.9 + (i % 5) * 0.015,
        groundQuality: 0.65 + (i % 4) * 0.08,
        cabins: [
          {
            cabin: 'economy',
            seatsOffered: seatsEcon,
            fare: fareEcon,
            quality: 0.65 + (i % 3) * 0.08,
          },
          {
            cabin: 'business',
            seatsOffered: seatsBiz,
            fare: fareBiz,
            quality: 0.85 + (i % 2) * 0.08,
          },
        ],
      });
    }

    const input: DemandEngineInput = {
      regions,
      airports,
      groundBridges,
      flightEdges,
      alliances: [
        { id: 'alliance-sky', airlineIds: ['air-0', 'air-1'] },
        { id: 'alliance-star', airlineIds: ['air-2', 'air-3'] },
      ],
      brandMemories: regions.flatMap((region, idx) =>
        airlines.map((airlineId, aIdx) => ({
          airlineId,
          regionId: region.id,
          awareness: 0.45 + ((idx + aIdx) % 6) * 0.1,
          reputation: 0.5 + ((idx + aIdx) % 5) * 0.1,
          ffpLockIn: ((idx + aIdx) % 4) * 0.15,
        })),
      ),
    };

    expect(regions).toHaveLength(25);
    expect(airports).toHaveLength(35);
    expect(flightEdges).toHaveLength(120);

    const start = performance.now();
    const first = resolveDemandTurn(input);
    const elapsedMs = performance.now() - start;
    const second = resolveDemandTurn(input);

    expect(first.ok).toBe(true);
    if (!first.ok) {
      return;
    }

    expect(first).toEqual(second);
    expect(elapsedMs).toBeLessThan(1_500);
    expect(first.snapshot.flightCabins).toHaveLength(240);
    expect(first.snapshot.diagnostics.evaluatedOdPairs).toBeGreaterThan(0);
    expect(first.snapshot.diagnostics.reachablePaths).toBeGreaterThan(0);
    expect(first.snapshot.diagnostics.candidateItineraries).toBeGreaterThan(0);
    expect(first.snapshot.diagnostics.iterationsRun).toBeLessThanOrEqual(10);
    expect(first.snapshot.diagnostics.totalBoardedTrips).toBeGreaterThan(0);
    assertSnapshotAccountingInvariants(first.snapshot, input);
  });
});
