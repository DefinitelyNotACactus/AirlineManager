import { describe, expect, it } from 'vitest';
import {
  AIRFRAME_ID_PAD_LENGTH,
  buildDefaultCabinTemplate,
  createEmptyFleetState,
  formatTurnLabel,
  placeAircraftOrder,
  TEMPLATE_ID_MAX_LENGTH,
} from '@/engine';
import type {
  AircraftModelSeed,
  CabinTemplate,
  FleetState,
  ManufacturerBacklogState,
} from '@/engine';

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
  fuelBurnPerHour: 2_400,
  baseMaintenancePerTurn: 180_000,
  baseMaintenancePerFlightHour: 620,
  expectedLifespanTurns: 300,
  baseLeadTurns: 6,
  monthlyProductionRate: 3,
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
  fuelBurnPerHour: 6_800,
  baseMaintenancePerTurn: 420_000,
  baseMaintenancePerFlightHour: 1_450,
  expectedLifespanTurns: 360,
  baseLeadTurns: 10,
  monthlyProductionRate: 2,
};

const COMBI_MODEL: AircraftModelSeed = {
  ...A320NEO,
  id: 'b747_combi',
  name: 'Boeing 747 Combi',
  role: 'combi',
  launchYear: 2010,
  endOfProductionYear: 2026,
  bellyCargoTons: 18,
  totalCargoTons: 45,
};

function makeTemplate(overrides: Partial<CabinTemplate>): CabinTemplate {
  return {
    templateId: 'tpl-custom-1',
    airlineId: 'air_1',
    modelId: A320NEO.id,
    name: 'Custom Economy',
    sections: [
      {
        cabin: 'economy',
        lengthShare: 1,
        abreastLayout: '3-3',
        pitchIn: 30,
        seatType: 'standard',
        amenities: { wifi: true, power: false, ife: false },
      },
    ],
    ...overrides,
  };
}

function deepFreezeFleet(fleet: FleetState): FleetState {
  for (const af of fleet.airframes) {
    Object.freeze(af);
  }
  for (const tpl of fleet.cabinTemplates) {
    for (const section of tpl.sections) {
      Object.freeze(section.amenities);
      Object.freeze(section);
    }
    Object.freeze(tpl.sections);
    Object.freeze(tpl);
  }
  for (const entry of Object.values(fleet.manufacturerBacklog)) {
    Object.freeze(entry);
  }
  Object.freeze(fleet.airframes);
  Object.freeze(fleet.cabinTemplates);
  Object.freeze(fleet.manufacturerBacklog);
  Object.freeze(fleet.routeAssignments);
  return Object.freeze(fleet);
}

describe('fleet ordering constants', () => {
  it('exports template and airframe id formatting constants', () => {
    expect(TEMPLATE_ID_MAX_LENGTH).toBe(64);
    expect(AIRFRAME_ID_PAD_LENGTH).toBe(6);
  });
});

describe('placeAircraftOrder validation and era gating', () => {
  it('rejects invalid ownerId and forbidden prototype keys', () => {
    const fleet = createEmptyFleetState();

    for (const badOwner of [
      '',
      'bad id',
      'a'.repeat(65),
      '__proto__',
      'constructor',
      'prototype',
    ]) {
      const result = placeAircraftOrder(fleet, {
        model: A320NEO,
        ownerId: badOwner,
        currentTurn: 0,
        startYear: 2026,
        startMonthIndex: 0,
      });
      expect(result.ok).toBe(false);
    }

    for (const badModelId of [
      '',
      'bad id',
      'a'.repeat(65),
      '__proto__',
      'constructor',
      'prototype',
    ]) {
      const result = placeAircraftOrder(fleet, {
        model: { ...A320NEO, id: badModelId },
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 2026,
        startMonthIndex: 0,
      });
      expect(result.ok).toBe(false);
    }
  });

  it('rejects non-finite, non-integer, and overflowing calendar inputs calmly', () => {
    const fleet = createEmptyFleetState();

    expect(
      placeAircraftOrder(fleet, {
        model: A320NEO,
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: Number.NaN,
        startMonthIndex: 0,
      }).ok,
    ).toBe(false);

    expect(
      placeAircraftOrder(fleet, {
        model: A320NEO,
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 2026.5,
        startMonthIndex: 0,
      }).ok,
    ).toBe(false);

    expect(
      placeAircraftOrder(fleet, {
        model: A320NEO,
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 2026,
        startMonthIndex: Number.POSITIVE_INFINITY,
      }).ok,
    ).toBe(false);

    expect(
      placeAircraftOrder(fleet, {
        model: A320NEO,
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 1e308,
        startMonthIndex: 0,
      }).ok,
    ).toBe(false);
  });

  it('rejects invalid baseLeadTurns, monthlyProductionRate, and overflowing deliveryTurn calmly', () => {
    const fleet = createEmptyFleetState();

    expect(
      placeAircraftOrder(fleet, {
        model: { ...A320NEO, baseLeadTurns: -1 },
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 2026,
        startMonthIndex: 0,
      }).ok,
    ).toBe(false);

    expect(
      placeAircraftOrder(fleet, {
        model: { ...A320NEO, baseLeadTurns: Number.NaN },
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 2026,
        startMonthIndex: 0,
      }).ok,
    ).toBe(false);

    expect(
      placeAircraftOrder(fleet, {
        model: { ...A320NEO, monthlyProductionRate: 0 },
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 2026,
        startMonthIndex: 0,
      }).ok,
    ).toBe(false);

    expect(
      placeAircraftOrder(fleet, {
        model: { ...A320NEO, monthlyProductionRate: Number.POSITIVE_INFINITY },
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 2026,
        startMonthIndex: 0,
      }).ok,
    ).toBe(false);

    expect(
      placeAircraftOrder(fleet, {
        model: { ...A320NEO, baseLeadTurns: Number.MAX_SAFE_INTEGER },
        ownerId: 'air_1',
        currentTurn: 10,
        startYear: 2026,
        startMonthIndex: 0,
      }).ok,
    ).toBe(false);
  });

  it('enforces inclusive [launchYear, endOfProductionYear] era gating', () => {
    const fleet = createEmptyFleetState();

    const beforeLaunch = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 11,
      startYear: 2015,
      startMonthIndex: 0,
    });
    expect(beforeLaunch).toEqual({
      ok: false,
      message: 'Not yet available — launches in 2016.',
    });

    const atLaunch = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 12,
      startYear: 2015,
      startMonthIndex: 0,
    });
    expect(atLaunch.ok).toBe(true);

    const atEndOfProd = placeAircraftOrder(fleet, {
      model: COMBI_MODEL,
      ownerId: 'air_1',
      currentTurn: 11,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(atEndOfProd.ok).toBe(true);

    const afterEndOfProd = placeAircraftOrder(fleet, {
      model: COMBI_MODEL,
      ownerId: 'air_1',
      currentTurn: 12,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(afterEndOfProd).toEqual({
      ok: false,
      message: 'Boeing 747 Combi is no longer in production (ended in 2026).',
    });

    const openEnded = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2150,
      startMonthIndex: 5,
    });
    expect(openEnded.ok).toBe(true);
  });

  it('validates optional availableCash across omitted, exact, surplus, insufficient, and non-finite values', () => {
    const fleet = createEmptyFleetState();

    const omitted = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(omitted.ok).toBe(true);
    if (omitted.ok) {
      expect(omitted.remainingCash).toBeNull();
      expect(omitted.purchaseCost).toBe(A320NEO.listPrice);
    }

    const exact = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      availableCash: A320NEO.listPrice,
    });
    expect(exact.ok).toBe(true);
    if (exact.ok) {
      expect(exact.remainingCash).toBe(0);
    }

    const surplus = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      availableCash: A320NEO.listPrice + 5_000_000,
    });
    expect(surplus.ok).toBe(true);
    if (surplus.ok) {
      expect(surplus.remainingCash).toBe(5_000_000);
    }

    for (const badCash of [
      A320NEO.listPrice - 1,
      Number.NaN,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
    ]) {
      const rejected = placeAircraftOrder(fleet, {
        model: A320NEO,
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 2026,
        startMonthIndex: 0,
        availableCash: badCash,
      });
      expect(rejected).toEqual({
        ok: false,
        message: 'Insufficient funds to order Airbus A320neo.',
      });
    }
  });
});

describe('placeAircraftOrder cabin template binding', () => {
  it('binds null for freighters with unchanged templates and rejects non-null templateId', () => {
    const existing = makeTemplate({ templateId: 'tpl-existing' });
    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      cabinTemplates: [existing],
    });

    const omittedResult = placeAircraftOrder(fleet, {
      model: B777F,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(omittedResult.ok).toBe(true);
    if (omittedResult.ok) {
      expect(omittedResult.airframe.cabinTemplateId).toBeNull();
      expect(omittedResult.fleet.cabinTemplates).toBe(fleet.cabinTemplates);
    }

    const nullResult = placeAircraftOrder(fleet, {
      model: B777F,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      cabinTemplateId: null,
    });
    expect(nullResult.ok).toBe(true);
    if (nullResult.ok) {
      expect(nullResult.airframe.cabinTemplateId).toBeNull();
      expect(nullResult.fleet.cabinTemplates).toBe(fleet.cabinTemplates);
    }

    const rejected = placeAircraftOrder(fleet, {
      model: B777F,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      cabinTemplateId: 'tpl-existing',
    });
    expect(rejected).toEqual({
      ok: false,
      message: 'Dedicated freighter models do not support passenger cabin layouts.',
    });

    const emptyStringRejected = placeAircraftOrder(fleet, {
      model: B777F,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      cabinTemplateId: '',
    });
    expect(emptyStringRejected).toEqual({
      ok: false,
      message: 'Dedicated freighter models do not support passenger cabin layouts.',
    });
  });

  it('binds an explicit valid template and rejects missing, wrong-owner, wrong-model, or invalid templates', () => {
    const valid = makeTemplate({ templateId: 'tpl-valid' });
    const wrongOwner = makeTemplate({ templateId: 'tpl-other-owner', airlineId: 'air_2' });
    const wrongModel = makeTemplate({ templateId: 'tpl-other-model', modelId: COMBI_MODEL.id });
    const invalidLayout = makeTemplate({
      templateId: 'tpl-invalid',
      sections: [
        {
          cabin: 'economy',
          lengthShare: 1,
          abreastLayout: '4-3',
          pitchIn: 30,
          seatType: 'standard',
          amenities: { wifi: false, power: false, ife: false },
        },
      ],
    });

    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      cabinTemplates: [valid, wrongOwner, wrongModel, invalidLayout],
    });

    const okResult = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      cabinTemplateId: 'tpl-valid',
    });
    expect(okResult.ok).toBe(true);
    if (okResult.ok) {
      expect(okResult.airframe.cabinTemplateId).toBe('tpl-valid');
      expect(okResult.fleet.cabinTemplates).toBe(fleet.cabinTemplates);
    }

    for (const badId of ['tpl-missing', 'tpl-other-owner', 'tpl-other-model']) {
      const missing = placeAircraftOrder(fleet, {
        model: A320NEO,
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 2026,
        startMonthIndex: 0,
        cabinTemplateId: badId,
      });
      expect(missing).toEqual({
        ok: false,
        message: `Cabin template '${badId}' was not found for Airbus A320neo.`,
      });
    }

    const badLayout = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      cabinTemplateId: 'tpl-invalid',
    });
    expect(badLayout).toEqual({
      ok: false,
      message: 'Abreast layout \'4-3\' leaves 15.4" per seat, below the 16.5" minimum for Economy.',
    });
  });

  it('scans existing templates in UTF-16 order and skips invalid earlier templates when omitted', () => {
    const invalidEarly = makeTemplate({
      templateId: 'tpl-A-bad',
      sections: [
        {
          cabin: 'economy',
          lengthShare: 1,
          abreastLayout: '3-3',
          pitchIn: 20,
          seatType: 'standard',
          amenities: { wifi: false, power: false, ife: false },
        },
      ],
    });
    const validUpper = makeTemplate({ templateId: 'tpl-B-good' });
    const validLower = makeTemplate({ templateId: 'tpl-a-good' });

    const fleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      cabinTemplates: [validLower, validUpper, invalidEarly],
    });

    const result = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.airframe.cabinTemplateId).toBe('tpl-B-good');
      expect(result.fleet.cabinTemplates).toBe(fleet.cabinTemplates);
    }
  });

  it('auto-creates a default template when none exist or none are valid, with collision-free <=64-char suffixes', () => {
    const emptyFleet = deepFreezeFleet(createEmptyFleetState());
    const first = placeAircraftOrder(emptyFleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(first.ok).toBe(true);
    if (first.ok) {
      const expectedDefault = buildDefaultCabinTemplate('air_1', A320NEO);
      expect(expectedDefault).not.toBeNull();
      expect(first.airframe.cabinTemplateId).toBe(expectedDefault?.templateId);
      expect(first.fleet.cabinTemplates).toHaveLength(1);
    }

    const longOwnerId = 'a'.repeat(55);
    const baseTemplate = buildDefaultCabinTemplate(longOwnerId, A320NEO);
    expect(baseTemplate).not.toBeNull();
    if (baseTemplate === null) {
      return;
    }
    expect(baseTemplate.templateId.length).toBe(64);

    const collidingBase = makeTemplate({
      templateId: baseTemplate.templateId,
      airlineId: 'other_airline',
      modelId: A320NEO.id,
    });
    const collidingSuffix2 = makeTemplate({
      templateId: `${baseTemplate.templateId.slice(0, 62)}-2`,
      airlineId: 'other_airline',
      modelId: A320NEO.id,
    });
    const invalidOwn = makeTemplate({
      templateId: 'tpl-own-invalid',
      airlineId: longOwnerId,
      modelId: A320NEO.id,
      sections: [],
    });

    const crowdedFleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      cabinTemplates: [collidingBase, collidingSuffix2, invalidOwn],
    });

    const suffixed = placeAircraftOrder(crowdedFleet, {
      model: A320NEO,
      ownerId: longOwnerId,
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      cabinTemplateId: null,
    });
    expect(suffixed.ok).toBe(true);
    if (suffixed.ok) {
      const expectedId = `${baseTemplate.templateId.slice(0, 62)}-3`;
      expect(suffixed.airframe.cabinTemplateId).toBe(expectedId);
      expect(suffixed.airframe.cabinTemplateId?.length).toBe(64);
      expect(suffixed.fleet.cabinTemplates).toHaveLength(4);
    }

    const twoDigitColliders: CabinTemplate[] = [collidingBase];
    for (let suffixIndex = 2; suffixIndex <= 9; suffixIndex += 1) {
      twoDigitColliders.push(
        makeTemplate({
          templateId: `${baseTemplate.templateId.slice(0, 62)}-${String(suffixIndex)}`,
          airlineId: 'other_airline',
          modelId: A320NEO.id,
        }),
      );
    }
    const twoDigitFleet = deepFreezeFleet({
      ...createEmptyFleetState(),
      cabinTemplates: twoDigitColliders,
    });
    const twoDigitResult = placeAircraftOrder(twoDigitFleet, {
      model: A320NEO,
      ownerId: longOwnerId,
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(twoDigitResult.ok).toBe(true);
    if (twoDigitResult.ok) {
      const expectedId = `${baseTemplate.templateId.slice(0, 61)}-10`;
      expect(twoDigitResult.airframe.cabinTemplateId).toBe(expectedId);
      expect(twoDigitResult.airframe.cabinTemplateId?.length).toBe(64);
      expect(twoDigitResult.fleet.cabinTemplates).toHaveLength(twoDigitColliders.length + 1);
    }
  });

  it('supports combi models with omitted default creation and explicit template binding, and avoids colliding with an invalid same-owner default id', () => {
    const emptyFleet = deepFreezeFleet(createEmptyFleetState());
    const autoCombi = placeAircraftOrder(emptyFleet, {
      model: COMBI_MODEL,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(autoCombi.ok).toBe(true);
    if (!autoCombi.ok) {
      return;
    }
    const expectedCombiDefault = buildDefaultCabinTemplate('air_1', COMBI_MODEL);
    expect(expectedCombiDefault).not.toBeNull();
    expect(autoCombi.airframe.cabinTemplateId).toBe(expectedCombiDefault?.templateId);

    const explicitCombiTemplate = makeTemplate({
      templateId: 'tpl-combi-custom',
      airlineId: 'air_1',
      modelId: COMBI_MODEL.id,
    });
    const invalidDefaultCollision = makeTemplate({
      templateId: expectedCombiDefault?.templateId ?? 'fallback',
      airlineId: 'air_1',
      modelId: COMBI_MODEL.id,
      sections: [],
    });
    const combiFleetWithInvalidDefault = deepFreezeFleet({
      ...createEmptyFleetState(),
      cabinTemplates: [invalidDefaultCollision],
    });
    const collidedOwnDefault = placeAircraftOrder(combiFleetWithInvalidDefault, {
      model: COMBI_MODEL,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(collidedOwnDefault.ok).toBe(true);
    if (collidedOwnDefault.ok) {
      expect(collidedOwnDefault.airframe.cabinTemplateId).toBe(
        `${expectedCombiDefault?.templateId ?? 'fallback'}-2`,
      );
      expect(collidedOwnDefault.fleet.cabinTemplates).toHaveLength(2);
    }

    const combiFleetExplicit = deepFreezeFleet({
      ...createEmptyFleetState(),
      cabinTemplates: [explicitCombiTemplate],
    });
    const explicitCombi = placeAircraftOrder(combiFleetExplicit, {
      model: COMBI_MODEL,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      cabinTemplateId: 'tpl-combi-custom',
    });
    expect(explicitCombi.ok).toBe(true);
    if (explicitCombi.ok) {
      expect(explicitCombi.airframe.cabinTemplateId).toBe('tpl-combi-custom');
      expect(explicitCombi.fleet.cabinTemplates).toBe(combiFleetExplicit.cabinTemplates);
    }
  });

  it('rejects calmly when a passenger or combi model has no valid default cabin layout', () => {
    const degenerate: AircraftModelSeed = {
      ...A320NEO,
      id: 'degenerate_pax',
      name: 'Degenerate Jet',
      cabinWidthIn: 40,
      aisleCount: 1,
      aisleWidthIn: 18,
    };

    const result = placeAircraftOrder(createEmptyFleetState(), {
      model: degenerate,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(result).toEqual({
      ok: false,
      message: 'No valid default cabin layout is available for Degenerate Jet.',
    });
  });
});

describe('placeAircraftOrder sequencing, backlog queuing, and immutability', () => {
  it('assigns sequential airframe IDs, queues delivery turns across production rate boundaries, and formats confirmation copy', () => {
    let fleet = deepFreezeFleet(createEmptyFleetState());
    const expectedDeliveryTurns = [6, 6, 6, 7, 7, 7, 8];

    for (let i = 0; i < expectedDeliveryTurns.length; i += 1) {
      const result = placeAircraftOrder(fleet, {
        model: A320NEO,
        ownerId: 'air_1',
        currentTurn: -3,
        startYear: 2026,
        startMonthIndex: 0,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }

      const expectedSeq = i + 1;
      const expectedId = `af-${String(expectedSeq).padStart(6, '0')}`;
      const expectedDeliveryTurn = expectedDeliveryTurns[i] ?? 0;
      const expectedLabel = formatTurnLabel(2026, 0, expectedDeliveryTurn);

      expect(result.airframe).toEqual({
        airframeId: expectedId,
        modelId: A320NEO.id,
        ownerId: 'air_1',
        ownershipType: 'owned',
        status: 'on_order',
        orderTurn: 0,
        deliveryTurn: expectedDeliveryTurn,
        ageTurns: 0,
        flightHours: 0,
        condition: 1,
        cabinTemplateId: result.fleet.cabinTemplates[0]?.templateId,
        homeBaseAirportId: null,
      });
      expect(result.fleet.nextAirframeSeq).toBe(expectedSeq + 1);
      expect(result.fleet.nextRouteSeq).toBe(fleet.nextRouteSeq);
      expect(result.fleet.manufacturerBacklog[A320NEO.id]).toEqual({ queuedUnits: i + 1 });
      expect(result.message).toBe(
        `Order confirmed for Airbus A320neo. Estimated delivery: ${expectedLabel}.`,
      );
      expect(fleet.airframes).toHaveLength(i);

      fleet = deepFreezeFleet(result.fleet);
    }

    expect(fleet.airframes[0]?.airframeId).toBe('af-000001');
    expect(fleet.airframes[1]?.airframeId).toBe('af-000002');
    expect(fleet.cabinTemplates).toHaveLength(1);
  });

  it('guards non-finite, negative, and inherited backlog entries safely', () => {
    const inheritedBacklog = Object.create({
      [A320NEO.id]: { queuedUnits: 99 },
    }) as Record<string, ManufacturerBacklogState>;

    const fleetFromInherited: FleetState = {
      ...createEmptyFleetState(),
      manufacturerBacklog: inheritedBacklog,
    };

    const resInherited = placeAircraftOrder(fleetFromInherited, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 2,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(resInherited.ok).toBe(true);
    if (resInherited.ok) {
      expect(resInherited.airframe.deliveryTurn).toBe(8);
      expect(resInherited.fleet.manufacturerBacklog[A320NEO.id]).toEqual({ queuedUnits: 1 });
    }

    const fleetBadQueue = deepFreezeFleet({
      ...createEmptyFleetState(),
      manufacturerBacklog: {
        [A320NEO.id]: { queuedUnits: Number.NaN },
        [B777F.id]: { queuedUnits: -5 },
      },
    });

    const resNan = placeAircraftOrder(fleetBadQueue, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(resNan.ok).toBe(true);
    if (resNan.ok) {
      expect(resNan.airframe.deliveryTurn).toBe(A320NEO.baseLeadTurns);
      expect(resNan.fleet.manufacturerBacklog[A320NEO.id]).toEqual({ queuedUnits: 1 });
    }

    const resNeg = placeAircraftOrder(fleetBadQueue, {
      model: B777F,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(resNeg.ok).toBe(true);
    if (resNeg.ok) {
      expect(resNeg.airframe.deliveryTurn).toBe(B777F.baseLeadTurns);
      expect(resNeg.fleet.manufacturerBacklog[B777F.id]).toEqual({ queuedUnits: 1 });
    }
  });

  it('validates optional homeBaseAirportId, defaults to null, and preserves nextRouteSeq', () => {
    const fleet: FleetState = deepFreezeFleet({
      ...createEmptyFleetState(),
      nextRouteSeq: 17,
    });

    const explicitBase = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      homeBaseAirportId: 'JFK',
    });
    expect(explicitBase.ok).toBe(true);
    if (explicitBase.ok) {
      expect(explicitBase.airframe.homeBaseAirportId).toBe('JFK');
      expect(explicitBase.fleet.nextRouteSeq).toBe(17);
    }

    const nullBase = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      homeBaseAirportId: null,
    });
    expect(nullBase.ok).toBe(true);
    if (nullBase.ok) {
      expect(nullBase.airframe.homeBaseAirportId).toBeNull();
      expect(nullBase.fleet.nextRouteSeq).toBe(17);
    }

    const maxLengthBase = 'a'.repeat(64);
    const omittedBase = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
    });
    expect(omittedBase.ok).toBe(true);
    if (omittedBase.ok) {
      expect(omittedBase.airframe.homeBaseAirportId).toBeNull();
      expect(omittedBase.fleet.nextRouteSeq).toBe(17);
    }

    const maxBaseOrder = placeAircraftOrder(fleet, {
      model: A320NEO,
      ownerId: 'air_1',
      currentTurn: 0,
      startYear: 2026,
      startMonthIndex: 0,
      homeBaseAirportId: maxLengthBase,
    });
    expect(maxBaseOrder.ok).toBe(true);
    if (maxBaseOrder.ok) {
      expect(maxBaseOrder.airframe.homeBaseAirportId).toBe(maxLengthBase);
      expect(maxBaseOrder.fleet.nextRouteSeq).toBe(17);
    }

    for (const badHomeBase of [
      '',
      '   ',
      ' JFK',
      'JFK ',
      'bad id',
      'a'.repeat(65),
      '__proto__',
      'constructor',
      'prototype',
    ]) {
      const rejected = placeAircraftOrder(fleet, {
        model: A320NEO,
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 2026,
        startMonthIndex: 0,
        homeBaseAirportId: badHomeBase,
      });
      expect(rejected).toEqual({
        ok: false,
        message: 'Invalid home base airport identifier for aircraft order.',
      });
    }
  });

  it('queues fractional monthlyProductionRate models accurately and ignores prototype keys like toString', () => {
    const lowRateModel: AircraftModelSeed = {
      ...B777F,
      id: 'toString',
      baseLeadTurns: 4,
      monthlyProductionRate: 0.5,
    };
    let fleet = deepFreezeFleet(createEmptyFleetState());
    const expectedDeliveryTurns = [4, 6, 8];

    for (let i = 0; i < expectedDeliveryTurns.length; i += 1) {
      const result = placeAircraftOrder(fleet, {
        model: lowRateModel,
        ownerId: 'air_1',
        currentTurn: 0,
        startYear: 2026,
        startMonthIndex: 0,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.airframe.deliveryTurn).toBe(expectedDeliveryTurns[i]);
      expect(result.fleet.manufacturerBacklog[lowRateModel.id]).toEqual({ queuedUnits: i + 1 });
      fleet = deepFreezeFleet(result.fleet);
    }
  });
});
