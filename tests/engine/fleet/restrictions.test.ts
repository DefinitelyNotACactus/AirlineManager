import { describe, expect, it } from 'vitest';
import {
  buildDefaultCabinTemplate,
  computeBlockMinutes,
  computeDistanceKm,
  computeRouteBlockMinutes,
  createEmptyFleetState,
  createEmptyWorldDelta,
  EASA_COUNTRY_CODES,
  isCertifiedForAuthority,
  MAX_AIRFRAME_UTILIZATION_MINUTES,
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
    expect(MAX_UTILIZATION_HOURS_PER_TURN).toBe(600);
    expect(MAX_AIRFRAME_UTILIZATION_MINUTES).toBe(36_000);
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
        assignment: makeAssignment({ serviceMode: 'both', cargoRatePerTon: 1200 }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: B777F.id, cabinTemplateId: null })], []),
        assignment: makeAssignment({ serviceMode: 'cargo', fares: {}, cargoRatePerTon: 1500 }),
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
        assignment: makeAssignment({ serviceMode: 'cargo', fares: {}, cargoRatePerTon: 1500 }),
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
        assignment: makeAssignment({ serviceMode: 'both', cargoRatePerTon: 1200 }),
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

  it('check 8: validates fares in exact 3-step order across plain record, active cabins, and remaining/cargo keys', () => {
    const world = buildWorld();
    const malformedCopy = 'Ticket fares must be positive whole numbers for valid cabin classes.';

    const inheritedFares = Object.create({ economy: 300 }) as Partial<Record<'economy', number>>;
    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ cabinTemplateId: null })], []),
        assignment: makeAssignment({ fares: inheritedFares }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({
          fares: [] as unknown as Partial<Record<'economy', number>>,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });

    const protoFares = JSON.parse('{"__proto__": 300, "economy": 300}') as Partial<
      Record<'economy', number>
    >;
    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: protoFares }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });

    const unknownKeyFares = { economy: 300, super_first: 900 } as unknown as Partial<
      Record<'economy', number>
    >;
    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: B777F.id, cabinTemplateId: null })], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          cargoRatePerTon: 1200,
          fares: unknownKeyFares,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });

    const nullProtoFares = Object.assign(Object.create(null) as object, {
      economy: 300,
    }) as Partial<Record<'economy', number>>;
    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: nullProtoFares }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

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

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: { economy: 199.5, business: 0 } }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'CABIN_OR_FARE_INVALID',
      message: 'Set a valid ticket fare for Economy before opening this route.',
    });

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: { economy: 0 } }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'CABIN_OR_FARE_INVALID',
      message: 'Set a valid ticket fare for Economy before opening this route.',
    });

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: { business: 900 } }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'CABIN_OR_FARE_INVALID',
      message: 'Set a valid ticket fare for Economy before opening this route.',
    });

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: { economy: 300, business: 0 } }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: { economy: 300, first: 499.5 } }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: { economy: 300, business: 1200 } }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: B777F.id, cabinTemplateId: null })], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          cargoRatePerTon: 1200,
          fares: { economy: 0 },
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: B777F.id, cabinTemplateId: null })], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          cargoRatePerTon: 1200,
          fares: { economy: 250 },
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    for (const badEconomyFare of [-50, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(
        validateRouteAssignment({
          fleet: makeFleet(),
          assignment: makeAssignment({ fares: { economy: badEconomyFare } }),
          resolvedWorld: world,
        }),
      ).toEqual({
        ok: false,
        reasonCode: 'CABIN_OR_FARE_INVALID',
        message: 'Set a valid ticket fare for Economy before opening this route.',
      });
    }

    const twoCabinTemplate: CabinTemplate = {
      ...makeTemplate(),
      sections: [
        {
          cabin: 'economy',
          lengthShare: 0.6,
          abreastLayout: '3-3',
          pitchIn: 31,
          seatType: 'standard',
          amenities: { wifi: true, power: true, ife: true },
        },
        {
          cabin: 'business',
          lengthShare: 0.4,
          abreastLayout: '2-2',
          pitchIn: 48,
          seatType: 'recliner',
          amenities: { wifi: true, power: true, ife: true },
        },
      ],
    };
    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe()], [twoCabinTemplate]),
        assignment: makeAssignment({ fares: { economy: 300, business: -50 } }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'CABIN_OR_FARE_INVALID',
      message: 'Set a valid ticket fare for Business before opening this route.',
    });

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({
          fares: { economy: 200, unknownCabin: 100 } as unknown as Partial<
            Record<'economy', number>
          >,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });

    for (const forbiddenKey of ['__proto__', 'constructor', 'prototype']) {
      const nonEnumForbidden = { economy: 0 };
      Object.defineProperty(nonEnumForbidden, forbiddenKey, {
        value: 1,
        enumerable: false,
        configurable: true,
      });
      expect(
        validateRouteAssignment({
          fleet: makeFleet(),
          assignment: makeAssignment({
            fares: nonEnumForbidden as unknown as Partial<Record<'economy', number>>,
          }),
          resolvedWorld: world,
        }),
      ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });
    }

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({ fares: { economy: 200, business: -50 } }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });

    expect(
      validateRouteAssignment({
        fleet: makeFleet(),
        assignment: makeAssignment({
          fares: { economy: 200, business: undefined } as unknown as Partial<
            Record<'economy' | 'business', number>
          >,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: B777F.id, cabinTemplateId: null })], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          cargoRatePerTon: 1200,
          fares: { economy: 1.5 },
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: B777F.id, cabinTemplateId: null })], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          cargoRatePerTon: 1200,
          fares: { economy: undefined } as unknown as Partial<Record<'economy', number>>,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: false, reasonCode: 'CABIN_OR_FARE_INVALID', message: malformedCopy });
  });

  it('check 8b: validates cargoRatePerTon across passenger, cargo, and both service modes', () => {
    const world = buildWorld();
    const cargoFleet = makeFleet([makeAirframe({ modelId: B777F.id, cabinTemplateId: null })], []);

    for (const unexpectedRate of [0, 500, Number.NaN]) {
      expect(
        validateRouteAssignment({
          fleet: makeFleet(),
          assignment: makeAssignment({
            serviceMode: 'passenger',
            cargoRatePerTon: unexpectedRate,
          }),
          resolvedWorld: world,
        }),
      ).toEqual({
        ok: false,
        reasonCode: 'CARGO_RATE_INVALID',
        message: 'Cargo rate per ton cannot be set on a passenger-only route.',
      });
    }

    const badCargoRates = [
      null,
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ];
    for (const badRate of badCargoRates) {
      expect(
        validateRouteAssignment({
          fleet: cargoFleet,
          assignment: makeAssignment({
            serviceMode: 'cargo',
            fares: {},
            cargoRatePerTon: badRate,
          }),
          resolvedWorld: world,
        }),
      ).toEqual({
        ok: false,
        reasonCode: 'CARGO_RATE_INVALID',
        message: 'Set a valid cargo rate per ton before opening a cargo route.',
      });

      expect(
        validateRouteAssignment({
          fleet: makeFleet(),
          assignment: makeAssignment({ serviceMode: 'both', cargoRatePerTon: badRate }),
          resolvedWorld: world,
        }),
      ).toEqual({
        ok: false,
        reasonCode: 'CARGO_RATE_INVALID',
        message: 'Set a valid cargo rate per ton before opening a cargo route.',
      });
    }
  });

  it('check 9: validates integer frequencyPerTurn, directionMode, status, groundQuality, and safe-integer seatsOffered', () => {
    const world = buildWorld();
    const fleet = makeFleet();

    for (const badFreq of [
      0,
      -2,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(
        validateRouteAssignment({
          fleet,
          assignment: makeAssignment({ frequencyPerTurn: badFreq }),
          resolvedWorld: world,
        }),
      ).toMatchObject({ ok: false, reasonCode: 'SCHEDULE_INVALID' });
    }

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({
          directionMode: 'triangle' as unknown as RouteAssignment['directionMode'],
        }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'SCHEDULE_INVALID',
      message: 'Route direction mode must be round-trip or one-way.',
    });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({
          status: 'archived' as unknown as RouteAssignment['status'],
        }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'SCHEDULE_INVALID',
      message: 'Route status must be active or paused.',
    });

    for (const badGroundQuality of [
      1.2,
      -0.1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      expect(
        validateRouteAssignment({
          fleet,
          assignment: makeAssignment({ groundQuality: badGroundQuality }),
          resolvedWorld: world,
        }),
      ).toMatchObject({ ok: false, reasonCode: 'SCHEDULE_INVALID' });
    }

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ groundQuality: 0 }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ groundQuality: 1 }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    expect(
      validateRouteAssignment({
        fleet,
        assignment: makeAssignment({ frequencyPerTurn: Number.MAX_SAFE_INTEGER }),
        resolvedWorld: world,
      }),
    ).toMatchObject({ ok: false, reasonCode: 'SCHEDULE_INVALID' });
  });

  it('check 10: enforces unified 36000-minute cap with round-trip 2x, paused bypass, and finite/non-finite copy', () => {
    const world = buildWorld();
    const jfkLaxKm = computeDistanceKm(JFK_NODE, LAX_NODE);
    const oneWayMin = computeBlockMinutes(jfkLaxKm, B777F.cruiseSpeedKts);
    const roundTripMin = computeRouteBlockMinutes(jfkLaxKm, B777F.cruiseSpeedKts, 'round_trip', 1);
    const maxRoundTripFreq = Math.floor(MAX_AIRFRAME_UTILIZATION_MINUTES / roundTripMin);
    const maxOneWayFreq = Math.floor(MAX_AIRFRAME_UTILIZATION_MINUTES / oneWayMin);
    const cargoAf = makeAirframe({ modelId: B777F.id, cabinTemplateId: null });

    expect(maxOneWayFreq).toBeGreaterThan(maxRoundTripFreq);

    expect(
      validateRouteAssignment({
        fleet: makeFleet([cargoAf], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'round_trip',
          frequencyPerTurn: maxRoundTripFreq,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    const exceededRoundTripNeeded = roundTripMin * (maxRoundTripFreq + 1);
    expect(
      validateRouteAssignment({
        fleet: makeFleet([cargoAf], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'round_trip',
          frequencyPerTurn: maxRoundTripFreq + 1,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'UTILIZATION_EXCEEDED',
      message: `Insufficient aircraft hours: ${String(exceededRoundTripNeeded)} min required, ${String(MAX_AIRFRAME_UTILIZATION_MINUTES)} min remaining this turn.`,
    });

    expect(
      validateRouteAssignment({
        fleet: makeFleet([cargoAf], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'one_way',
          frequencyPerTurn: maxRoundTripFreq + 1,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    const existingSameId = makeAssignment({
      assignmentId: 'asg-edit',
      serviceMode: 'cargo',
      fares: {},
      cargoRatePerTon: 1200,
      directionMode: 'round_trip',
      frequencyPerTurn: maxRoundTripFreq,
    });
    const pausedExisting = makeAssignment({
      assignmentId: 'asg-paused',
      serviceMode: 'cargo',
      fares: {},
      cargoRatePerTon: 1200,
      directionMode: 'round_trip',
      status: 'paused',
      frequencyPerTurn: maxRoundTripFreq,
    });
    const invalidExistingMissingAirport = makeAssignment({
      assignmentId: 'asg-missing',
      serviceMode: 'cargo',
      fares: {},
      cargoRatePerTon: 1200,
      destinationAirportId: 'UNKNOWN',
      frequencyPerTurn: 100,
    });
    const invalidExistingFreq = makeAssignment({
      assignmentId: 'asg-zero',
      serviceMode: 'cargo',
      fares: {},
      cargoRatePerTon: 1200,
      frequencyPerTurn: 0,
    });
    const fleetWithExisting = makeFleet(
      [cargoAf],
      [],
      [existingSameId, pausedExisting, invalidExistingMissingAirport, invalidExistingFreq],
    );

    expect(
      validateRouteAssignment({
        fleet: fleetWithExisting,
        assignment: makeAssignment({
          assignmentId: 'asg-edit',
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'round_trip',
          frequencyPerTurn: maxRoundTripFreq,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    const editFleet = makeFleet(
      [cargoAf],
      [],
      [
        makeAssignment({
          assignmentId: 'asg-edit',
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'round_trip',
          frequencyPerTurn: maxRoundTripFreq - 5,
        }),
        makeAssignment({
          assignmentId: 'asg-other',
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'round_trip',
          frequencyPerTurn: 5,
        }),
      ],
    );
    const editNeeded = roundTripMin * (maxRoundTripFreq - 4);
    const editRemaining = MAX_AIRFRAME_UTILIZATION_MINUTES - roundTripMin * 5;
    expect(
      validateRouteAssignment({
        fleet: editFleet,
        assignment: makeAssignment({
          assignmentId: 'asg-edit',
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'round_trip',
          frequencyPerTurn: maxRoundTripFreq - 4,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'UTILIZATION_EXCEEDED',
      message: `Insufficient aircraft hours: ${String(editNeeded)} min required, ${String(editRemaining)} min remaining this turn.`,
    });

    const remainingAfterExisting =
      MAX_AIRFRAME_UTILIZATION_MINUTES - maxRoundTripFreq * roundTripMin;
    expect(
      validateRouteAssignment({
        fleet: fleetWithExisting,
        assignment: makeAssignment({
          assignmentId: 'asg-new',
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'round_trip',
          frequencyPerTurn: 1,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'UTILIZATION_EXCEEDED',
      message: `Insufficient aircraft hours: ${String(roundTripMin)} min required, ${String(remainingAfterExisting)} min remaining this turn.`,
    });

    const saturatedFleet = makeFleet(
      [cargoAf],
      [],
      [
        makeAssignment({
          assignmentId: 'asg-over',
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'round_trip',
          frequencyPerTurn: maxRoundTripFreq + 10,
        }),
      ],
    );
    expect(
      validateRouteAssignment({
        fleet: saturatedFleet,
        assignment: makeAssignment({
          assignmentId: 'asg-new-on-saturated',
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'round_trip',
          frequencyPerTurn: 1,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'UTILIZATION_EXCEEDED',
      message: `Insufficient aircraft hours: ${String(roundTripMin)} min required, 0 min remaining this turn.`,
    });

    expect(
      validateRouteAssignment({
        fleet: saturatedFleet,
        assignment: makeAssignment({
          assignmentId: 'asg-new-paused',
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'round_trip',
          status: 'paused',
          frequencyPerTurn: 500,
        }),
        resolvedWorld: world,
      }),
    ).toEqual({ ok: true });

    const ultraSlowModel: AircraftModelSeed = {
      ...B777F,
      id: 'ultra_slow',
      cruiseSpeedKts: 1e-305,
    };
    const overflowWorld = buildWorld({
      aircraftModelsById: {
        ...world.aircraftModelsById,
        [ultraSlowModel.id]: ultraSlowModel,
      },
    });
    expect(
      validateRouteAssignment({
        fleet: makeFleet([makeAirframe({ modelId: ultraSlowModel.id, cabinTemplateId: null })], []),
        assignment: makeAssignment({
          serviceMode: 'cargo',
          fares: {},
          cargoRatePerTon: 1200,
          directionMode: 'round_trip',
          frequencyPerTurn: 1,
        }),
        resolvedWorld: overflowWorld,
      }),
    ).toEqual({
      ok: false,
      reasonCode: 'UTILIZATION_EXCEEDED',
      message:
        'Insufficient aircraft hours: requested schedule exceeds the 36000 min monthly limit.',
    });
  });
});
