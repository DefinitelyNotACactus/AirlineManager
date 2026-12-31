import { describe, expect, it } from 'vitest';
import {
  buildDefaultCabinTemplate,
  computeBlockMinutes,
  computeDistanceKm,
  createEmptyFleetState,
  createEmptyWorldDelta,
  EASA_COUNTRY_CODES,
  isCertifiedForAuthority,
  MAX_UTILIZATION_HOURS_PER_TURN,
  resolveEffectiveWorld,
  resolveRegulatoryAuthority,
  SERVICE_MODE_LABELS,
  validateRouteAssignment,
} from '@/engine';
import type {
  AircraftModelSeed,
  AirframeInstance,
  AirportDisplayMeta,
  AirportNode,
  CabinTemplate,
  FleetState,
  RegulatoryAuthority,
  ResolvedWorld,
  RouteAssignment,
} from '@/engine';
import { loadDiskDataset } from '@tests/helpers/loadDiskDataset';

const A320NEO: AircraftModelSeed = {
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
  certifications: ['ANAC', 'CAAC', 'EASA', 'FAA', 'JCAB', 'UK_CAA'],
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
};

const B777F: AircraftModelSeed = {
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
  certifications: ['ANAC', 'CAAC', 'EASA', 'FAA', 'JCAB', 'UK_CAA'],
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
};

const COMBI_MODEL: AircraftModelSeed = {
  ...A320NEO,
  id: 'b747_combi',
  name: 'Boeing 747 Combi',
  role: 'combi',
  rangeKm: 12000,
  totalCargoTons: 60,
};

const C919: AircraftModelSeed = {
  id: 'c919',
  manufacturerId: 'comac',
  family: 'C919',
  name: 'COMAC C919',
  role: 'passenger',
  launchYear: 2023,
  endOfProductionYear: null,
  cruiseSpeedKts: 450,
  rangeKm: 5555,
  minRunwayFt: 7200,
  certifications: ['CAAC'],
  cabinLengthIn: 1100,
  cabinWidthIn: 130,
  aisleCount: 1,
  aisleWidthIn: 18,
  galleyLavLengthIn: 180,
  maxExitLimit: 192,
  bellyCargoTons: 14,
  totalCargoTons: 14,
  listPrice: 99_000_000,
  fuelBurnPerHour: 2550,
  baseMaintenancePerTurn: 170_000,
  baseMaintenancePerFlightHour: 640,
  expectedLifespanTurns: 300,
  baseLeadTurns: 7,
  monthlyProductionRate: 4,
};

const JFK_NODE: AirportNode = {
  id: 'JFK',
  lat: 40.6413,
  lon: -73.7781,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const LAX_NODE: AirportNode = {
  id: 'LAX',
  lat: 33.9416,
  lon: -118.4085,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const FRA_NODE: AirportNode = {
  id: 'FRA',
  lat: 50.0379,
  lon: 8.5622,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const PVG_NODE: AirportNode = {
  id: 'PVG',
  lat: 31.1443,
  lon: 121.8083,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const PEK_NODE: AirportNode = {
  id: 'PEK',
  lat: 40.0799,
  lon: 116.6031,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const NRT_NODE: AirportNode = {
  id: 'NRT',
  lat: 35.772,
  lon: 140.3929,
  active: true,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

const CLOSED_NODE: AirportNode = {
  id: 'OLD',
  lat: 41.0,
  lon: -74.0,
  active: false,
  minConnectionMinutes: 60,
  transferFrictionMinutes: 15,
};

function makeMeta(id: string, countryCode: string, maxRunwayFt: number | null): AirportDisplayMeta {
  return {
    id,
    iata: id.slice(0, 3),
    icao: `K${id.slice(0, 3)}`,
    name: `${id} Airport`,
    city: id,
    countryCode,
    elevationFt: 100,
    maxRunwayFt,
    displayTier: 1,
    openedYear: null,
    closedYear: null,
  };
}

function buildWorld(overrides: Partial<ResolvedWorld> = {}): ResolvedWorld {
  return {
    asOf: '2026-01-01',
    datasetVersion: 'test',
    scenarioId: 'test',
    startYear: 2026,
    startMonthIndex: 0,
    playerAirlineId: 'air_1',
    demandInput: {
      regions: [],
      airports: [JFK_NODE, LAX_NODE, FRA_NODE, PVG_NODE, PEK_NODE, NRT_NODE, CLOSED_NODE],
      groundBridges: [],
      flightEdges: [],
    },
    airportsMeta: {
      JFK: makeMeta('JFK', 'US', 14511),
      LAX: makeMeta('LAX', 'US', 12923),
      FRA: makeMeta('FRA', 'DE', 13123),
      PVG: makeMeta('PVG', 'CN', 13123),
      PEK: makeMeta('PEK', 'CN', 12467),
      NRT: makeMeta('NRT', 'JP', null),
      OLD: makeMeta('OLD', 'US', 10000),
    },
    regionsMeta: {},
    bridgesMeta: {},
    airlinesMeta: {},
    manufacturersById: {},
    aircraftModelsById: {
      [A320NEO.id]: A320NEO,
      [B777F.id]: B777F,
      [COMBI_MODEL.id]: COMBI_MODEL,
      [C919.id]: C919,
    },
    previewBaseline: { cash: 0, profitLoss: 0, debt: 0, cargoTons: 0 },
    warnings: [],
    ...overrides,
  };
}

function makeTemplate(
  model: AircraftModelSeed = A320NEO,
  ownerId = 'air_1',
  templateId = 'tpl-1',
): CabinTemplate {
  const built = buildDefaultCabinTemplate(ownerId, model);
  if (built === null) {
    throw new Error('Expected default template');
  }
  return { ...built, templateId };
}

function makeAirframe(overrides: Partial<AirframeInstance> = {}): AirframeInstance {
  return {
    airframeId: 'af-000001',
    modelId: A320NEO.id,
    ownerId: 'air_1',
    ownershipType: 'owned',
    status: 'active',
    orderTurn: 0,
    deliveryTurn: 6,
    ageTurns: 0,
    flightHours: 0,
    condition: 1,
    cabinTemplateId: 'tpl-1',
    homeBaseAirportId: null,
    ...overrides,
  };
}

function makeAssignment(overrides: Partial<RouteAssignment> = {}): RouteAssignment {
  return {
    assignmentId: 'asg-1',
    airframeId: 'af-000001',
    airlineId: 'air_1',
    originAirportId: 'JFK',
    destinationAirportId: 'LAX',
    directionMode: 'round_trip',
    status: 'active',
    serviceMode: 'passenger',
    frequencyPerTurn: 10,
    fares: { economy: 300 },
    cargoRatePerTon: null,
    serviceByCabin: {},
    groundQuality: 0.7,
    ...overrides,
  };
}

function makeFleet(
  airframes: readonly AirframeInstance[] = [makeAirframe()],
  cabinTemplates: readonly CabinTemplate[] = [makeTemplate()],
  routeAssignments: readonly RouteAssignment[] = [],
): FleetState {
  return {
    ...createEmptyFleetState(),
    airframes,
    cabinTemplates,
    routeAssignments,
  };
}

describe('fleet restrictions constants', () => {
  it('exports utilization cap, readable service mode labels, and exact 31 EASA country codes', () => {
    expect(MAX_UTILIZATION_HOURS_PER_TURN).toBe(480);
    expect(SERVICE_MODE_LABELS).toEqual({
      passenger: 'passenger',
      cargo: 'cargo-only',
      both: 'combined passenger and cargo',
    });
    expect(EASA_COUNTRY_CODES).toHaveLength(31);
    expect(new Set(EASA_COUNTRY_CODES).size).toBe(31);
    expect(EASA_COUNTRY_CODES).toEqual([
      'AT',
      'BE',
      'BG',
      'CH',
      'CY',
      'CZ',
      'DE',
      'DK',
      'EE',
      'ES',
      'FI',
      'FR',
      'GR',
      'HR',
      'HU',
      'IE',
      'IS',
      'IT',
      'LI',
      'LT',
      'LU',
      'LV',
      'MT',
      'NL',
      'NO',
      'PL',
      'PT',
      'RO',
      'SE',
      'SI',
      'SK',
    ]);
  });
});

describe('resolveRegulatoryAuthority and isCertifiedForAuthority', () => {
  it('maps US, GB, CN, BR, JP, all 31 EASA countries, and fallback countries', () => {
    expect(resolveRegulatoryAuthority('US')).toBe('FAA');
    expect(resolveRegulatoryAuthority('GB')).toBe('UK_CAA');
    expect(resolveRegulatoryAuthority('CN')).toBe('CAAC');
    expect(resolveRegulatoryAuthority('BR')).toBe('ANAC');
    expect(resolveRegulatoryAuthority('JP')).toBe('JCAB');
    for (const code of EASA_COUNTRY_CODES) {
      expect(resolveRegulatoryAuthority(code)).toBe('EASA');
    }
    expect(resolveRegulatoryAuthority('AU')).toBe('DEFAULT');
    expect(resolveRegulatoryAuthority('SG')).toBe('DEFAULT');
    expect(resolveRegulatoryAuthority('AE')).toBe('DEFAULT');
  });

  it('evaluates certification matching and DEFAULT authority reciprocity', () => {
    const cases: readonly (readonly [
      readonly RegulatoryAuthority[],
      RegulatoryAuthority,
      boolean,
    ])[] = [
      [['FAA'], 'FAA', true],
      [['EASA'], 'EASA', true],
      [['CAAC'], 'FAA', false],
      [['CAAC'], 'EASA', false],
      [['FAA'], 'DEFAULT', true],
      [['EASA'], 'DEFAULT', true],
      [['DEFAULT'], 'DEFAULT', true],
      [['CAAC'], 'DEFAULT', false],
      [['JCAB', 'ANAC'], 'DEFAULT', false],
      [[], 'DEFAULT', false],
    ];
    for (const [certs, authority, expected] of cases) {
      expect(isCertifiedForAuthority(certs, authority)).toBe(expected);
    }
  });
});

describe('validateRouteAssignment ordered checks', () => {
  it('accepts valid passenger, both, cargo freighter, and combi assignments', () => {
    const world = buildWorld();

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ serviceMode: 'passenger' }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ serviceMode: 'both' }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: B777F.id, cabinTemplateId: null })], []),
        assignment: makeAssignment({ serviceMode: 'cargo', fares: {} }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    const combiTemplate = makeTemplate(COMBI_MODEL, 'air_1', 'tpl-combi');
    const combiFleet = makeFleet(
      [makeAirframe({ modelId: COMBI_MODEL.id, cabinTemplateId: 'tpl-combi' })],
      [combiTemplate],
    );
    expect(
      validateRouteAssignment({
        fleet: combiFleet,
        assignment: makeAssignment({ serviceMode: 'cargo', fares: {} }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });
    expect(
      validateRouteAssignment({
        fleet: combiFleet,
        assignment: makeAssignment({ serviceMode: 'passenger' }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });
    expect(
      validateRouteAssignment({
        fleet: combiFleet,
        assignment: makeAssignment({ serviceMode: 'both' }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });
  });

  it('check 1: rejects missing, non-active, or unknown-model airframes before ownership', () => {
    const world = buildWorld();
    const wrongOwnerAssignment = makeAssignment({ airlineId: 'other_air' });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([]),
        assignment: wrongOwnerAssignment,
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'AIRFRAME_INACTIVE' });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ status: 'stored' })]),
        assignment: wrongOwnerAssignment,
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'AIRFRAME_INACTIVE' });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: 'unknown_model' })]),
        assignment: wrongOwnerAssignment,
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'AIRFRAME_INACTIVE' });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: '__proto__' })]),
        assignment: makeAssignment(),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'AIRFRAME_INACTIVE' });
  });

  it('check 2: rejects ownership mismatch with exact copy before airport checks', () => {
    const result = validateRouteAssignment({
      fleet: makeFleet(),
      assignment: makeAssignment({
        airlineId: 'other_air',
        originAirportId: 'JFK',
        destinationAirportId: 'JFK',
      }),
      resolvedWorld: buildWorld(),
    });
    expect(result).toEqual({
      ok: false,
      reasonCode: 'OWNERSHIP_MISMATCH',
      message: 'Airframe af-000001 is not operated by the selected airline.',
    });
  });

  it('check 3: rejects coincident, missing, inactive, or forbidden-key airports', () => {
    const world = buildWorld();
    const fleet = makeFleet();

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ originAirportId: 'JFK', destinationAirportId: 'JFK' }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'AIRPORT_UNAVAILABLE' });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ originAirportId: 'JFK', destinationAirportId: 'NOPE' }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'AIRPORT_UNAVAILABLE' });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ originAirportId: 'OLD', destinationAirportId: 'LAX' }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'AIRPORT_UNAVAILABLE' });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({
          originAirportId: 'constructor',
          destinationAirportId: 'LAX',
        }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'AIRPORT_UNAVAILABLE' });
  });

  it('check 4: rejects incompatible role and serviceMode with exact readable label', () => {
    const world = buildWorld();

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ serviceMode: 'cargo', fares: {} }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'ROLE_INCOMPATIBLE',
      message: 'Airbus A320neo cannot operate in cargo-only service mode.',
    });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: B777F.id, cabinTemplateId: null })], []),
        assignment: makeAssignment({ serviceMode: 'passenger' }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'ROLE_INCOMPATIBLE',
      message: 'Boeing 777F cannot operate in passenger service mode.',
    });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: B777F.id, cabinTemplateId: null })], []),
        assignment: makeAssignment({ serviceMode: 'both' }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'ROLE_INCOMPATIBLE',
      message: 'Boeing 777F cannot operate in combined passenger and cargo service mode.',
    });
  });

  it('check 5: enforces certification in origin-then-destination order and blocks c919 on US/EU routes', () => {
    const world = buildWorld();
    const c919Template = makeTemplate(C919, 'air_1', 'tpl-c919');
    const c919Fleet = makeFleet(
      [makeAirframe({ modelId: C919.id, cabinTemplateId: 'tpl-c919' })],
      [c919Template],
    );

    expect(
      validateRouteAssignment({
        fleet: c919Fleet,
        assignment: makeAssignment({ originAirportId: 'PVG', destinationAirportId: 'PEK' }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    expect(
      validateRouteAssignment({
        fleet: c919Fleet,
        assignment: makeAssignment({ originAirportId: 'JFK', destinationAirportId: 'FRA' }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'CERTIFICATION_REQUIRED',
      message: 'COMAC C919 lacks regulatory certification for FAA airspace (JFK).',
    });

    expect(
      validateRouteAssignment({
        fleet: c919Fleet,
        assignment: makeAssignment({ originAirportId: 'PVG', destinationAirportId: 'FRA' }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'CERTIFICATION_REQUIRED',
      message: 'COMAC C919 lacks regulatory certification for EASA airspace (FRA).',
    });

    expect(
      validateRouteAssignment({
        fleet: c919Fleet,
        assignment: makeAssignment({ originAirportId: 'FRA', destinationAirportId: 'PVG' }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'CERTIFICATION_REQUIRED',
      message: 'COMAC C919 lacks regulatory certification for EASA airspace (FRA).',
    });

    expect(
      validateRouteAssignment({
        fleet: c919Fleet,
        assignment: makeAssignment({ originAirportId: 'PVG', destinationAirportId: 'JFK' }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'CERTIFICATION_REQUIRED',
      message: 'COMAC C919 lacks regulatory certification for FAA airspace (JFK).',
    });
  });

  it('check 6: enforces runway null and minRunwayFt in origin-then-destination order and respects CampaignWorldDelta extensions', () => {
    const baseWorld = buildWorld({
      airportsMeta: {
        ...buildWorld().airportsMeta,
        JFK: makeMeta('JFK', 'US', 6000),
        LAX: makeMeta('LAX', 'US', 6500),
      },
    });
    const fleet = makeFleet();

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ originAirportId: 'NRT', destinationAirportId: 'JFK' }),
        resolvedWorld: baseWorld,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'RUNWAY_UNKNOWN',
      message: 'NRT has no verified runway length on record for Airbus A320neo.',
    });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ originAirportId: 'FRA', destinationAirportId: 'NRT' }),
        resolvedWorld: baseWorld,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'RUNWAY_UNKNOWN',
      message: 'NRT has no verified runway length on record for Airbus A320neo.',
    });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ originAirportId: 'JFK', destinationAirportId: 'LAX' }),
        resolvedWorld: baseWorld,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'RUNWAY_TOO_SHORT',
      message: 'JFK runway (6000 ft) is shorter than the 6800 ft required for Airbus A320neo.',
    });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ originAirportId: 'FRA', destinationAirportId: 'LAX' }),
        resolvedWorld: baseWorld,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'RUNWAY_TOO_SHORT',
      message: 'LAX runway (6500 ft) is shorter than the 6800 ft required for Airbus A320neo.',
    });

    const dataset = loadDiskDataset();
    const originAirport = dataset.worldSeed.airports.find((airport) => airport.active);
    const destAirport = dataset.worldSeed.airports.find(
      (airport) =>
        airport.active &&
        originAirport !== undefined &&
        airport.id !== originAirport.id &&
        computeDistanceKm(airport, originAirport) <= A320NEO.rangeKm,
    );
    expect(originAirport).toBeDefined();
    expect(destAirport).toBeDefined();
    if (originAirport === undefined || destAirport === undefined) {
      return;
    }
    const worldUnverified = resolveEffectiveWorld(
      dataset.worldSeed,
      dataset.scenarioSeed,
      createEmptyWorldDelta(),
      0,
    );
    const worldBefore = resolveEffectiveWorld(
      dataset.worldSeed,
      dataset.scenarioSeed,
      {
        ...createEmptyWorldDelta(),
        airports: {
          [originAirport.id]: { maxRunwayFt: A320NEO.minRunwayFt - 500 },
          [destAirport.id]: { maxRunwayFt: A320NEO.minRunwayFt + 500 },
        },
      },
      0,
    );
    const worldAfter = resolveEffectiveWorld(
      dataset.worldSeed,
      dataset.scenarioSeed,
      {
        ...createEmptyWorldDelta(),
        airports: {
          [originAirport.id]: { maxRunwayFt: A320NEO.minRunwayFt + 500 },
          [destAirport.id]: { maxRunwayFt: A320NEO.minRunwayFt + 500 },
        },
      },
      0,
    );
    const realFleet = makeFleet([makeAirframe()], [makeTemplate(A320NEO)]);
    const realAssignment = makeAssignment({
      originAirportId: originAirport.id,
      destinationAirportId: destAirport.id,
      frequencyPerTurn: 1,
    });

    expect(
      validateRouteAssignment({
        fleet: realFleet,
        assignment: realAssignment,
        resolvedWorld: worldUnverified,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'RUNWAY_UNKNOWN' });

    expect(
      validateRouteAssignment({
        fleet: realFleet,
        assignment: realAssignment,
        resolvedWorld: worldBefore,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'RUNWAY_TOO_SHORT' });

    expect(
      validateRouteAssignment({
        fleet: realFleet,
        assignment: realAssignment,
        resolvedWorld: worldAfter,
      }),
    ).toEqual({ ok: true });
  });

  it('check 7: rejects routes exceeding model rangeKm with exact copy', () => {
    const world = buildWorld();
    const distanceKm = computeDistanceKm(JFK_NODE, PVG_NODE);
    const result = validateRouteAssignment({
      fleet: makeFleet(),
      assignment: makeAssignment({ originAirportId: 'JFK', destinationAirportId: 'PVG' }),
      resolvedWorld: world,
    });
    expect(result).toEqual({
      ok: false,
      reasonCode: 'RANGE_EXCEEDED',
      message: `Route distance (${String(distanceKm)} km) exceeds the 6300 km maximum range of Airbus A320neo.`,
    });
  });

  it('check 8: validates cabin template and positive safe-integer fares for passenger-carrying modes only', () => {
    const world = buildWorld();

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ cabinTemplateId: null })], []),
        assignment: makeAssignment(),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID' });

    const invalidTemplate: CabinTemplate = {
      ...makeTemplate(),
      sections: [
        {
          cabin: 'economy',
          lengthShare: 1,
          abreastLayout: '5-5',
          pitchIn: 30,
          seatType: 'standard',
          amenities: { wifi: false, power: false, ife: false },
        },
      ],
    };
    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe()], [invalidTemplate]),
        assignment: makeAssignment(),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID' });

    const inheritedFares = Object.create({ economy: 300 }) as Partial<Record<'economy', number>>;
    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: inheritedFares }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID' });

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: { economy: 199.5 } }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID' });

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: { economy: 0 } }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID' });
  });

  it('check 9: validates frequencyPerTurn, groundQuality, and safe-integer projected seatsOffered', () => {
    const world = buildWorld();
    const fleet = makeFleet();

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ frequencyPerTurn: 0 }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'SCHEDULE_INVALID' });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ frequencyPerTurn: Number.NaN }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'SCHEDULE_INVALID' });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ groundQuality: 1.2 }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'SCHEDULE_INVALID' });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ groundQuality: -0.1 }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'SCHEDULE_INVALID' });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ frequencyPerTurn: Number.MAX_SAFE_INTEGER }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'SCHEDULE_INVALID' });
  });

  it('check 10: allows exact 480-hour utilization, rejects > 480, skips invalid existing routes, and replaces same assignmentId', () => {
    const world = buildWorld();
    const jfkLaxKm = computeDistanceKm(JFK_NODE, LAX_NODE);
    const blockHours = computeBlockMinutes(jfkLaxKm, B777F.cruiseSpeedKts) / 60;
    const exactFreq = MAX_UTILIZATION_HOURS_PER_TURN / blockHours;
    const cargoAf = makeAirframe({ modelId: B777F.id, cabinTemplateId: null });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([cargoAf], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          fares: {},
          frequencyPerTurn: exactFreq,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([cargoAf], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          fares: {},
          frequencyPerTurn: exactFreq + 0.01,
        }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'UTILIZATION_EXCEEDED' });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([cargoAf], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          fares: {},
          frequencyPerTurn: Number.MAX_VALUE,
        }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'UTILIZATION_EXCEEDED' });

    const existingSameId = makeAssignment({
      assignmentId: 'asg-edit',
      serviceMode: 'cargo',
      fares: {},
      frequencyPerTurn: exactFreq,
    });
    const invalidExistingMissingAirport = makeAssignment({
      assignmentId: 'asg-missing',
      serviceMode: 'cargo',
      fares: {},
      destinationAirportId: 'UNKNOWN',
      frequencyPerTurn: 100,
    });
    const invalidExistingFreq = makeAssignment({
      assignmentId: 'asg-zero',
      serviceMode: 'cargo',
      fares: {},
      frequencyPerTurn: 0,
    });
    const fleetWithExisting = makeFleet(
      [cargoAf],
      [],
      [existingSameId, invalidExistingMissingAirport, invalidExistingFreq],
    );

    expect(
      validateRouteAssignment({
        fleet: fleetWithExisting,
        assignment: makeAssignment({
          assignmentId: 'asg-edit',
          serviceMode: 'cargo',
          fares: {},
          frequencyPerTurn: exactFreq,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    expect(
      validateRouteAssignment({
        fleet: fleetWithExisting,
        assignment: makeAssignment({
          assignmentId: 'asg-new',
          serviceMode: 'cargo',
          fares: {},
          frequencyPerTurn: 1,
        }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'UTILIZATION_EXCEEDED' });
  });
});
