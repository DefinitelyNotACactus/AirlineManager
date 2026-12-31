import { describe, expect, it } from 'vitest';
import {
  ABREAST_LAYOUT_PATTERN,
  buildDefaultCabinTemplate,
  CABIN_LABELS,
  calculateCabinLayout,
  computeCabinQuality,
  MIN_PITCH_BY_CABIN,
  MIN_SEAT_WIDTH_BY_CABIN,
  PITCH_SPAN_BY_CABIN,
  SEAT_TYPE_SCORE,
  WIDTH_SPAN_BY_CABIN,
} from '@/engine';
import type { AircraftModelSeed, CabinQualityInput, CabinSectionConfig } from '@/engine';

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
  listPrice: 110600000,
  fuelBurnPerHour: 2400,
  baseMaintenancePerTurn: 180000,
  baseMaintenancePerFlightHour: 620,
  expectedLifespanTurns: 300,
  baseLeadTurns: 6,
  monthlyProductionRate: 12,
};

const B787_9: AircraftModelSeed = {
  id: 'b787_9',
  manufacturerId: 'boeing',
  family: '787',
  name: 'Boeing 787-9',
  role: 'passenger',
  launchYear: 2014,
  endOfProductionYear: null,
  cruiseSpeedKts: 488,
  rangeKm: 14010,
  minRunwayFt: 9200,
  certifications: ['ANAC', 'CAAC', 'EASA', 'FAA', 'JCAB', 'UK_CAA'],
  cabinLengthIn: 1850,
  cabinWidthIn: 190,
  aisleCount: 2,
  aisleWidthIn: 18,
  galleyLavLengthIn: 300,
  maxExitLimit: 420,
  bellyCargoTons: 22,
  totalCargoTons: 22,
  listPrice: 292500000,
  fuelBurnPerHour: 5400,
  baseMaintenancePerTurn: 360000,
  baseMaintenancePerFlightHour: 1200,
  expectedLifespanTurns: 324,
  baseLeadTurns: 8,
  monthlyProductionRate: 5,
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
  listPrice: 352300000,
  fuelBurnPerHour: 6800,
  baseMaintenancePerTurn: 420000,
  baseMaintenancePerFlightHour: 1450,
  expectedLifespanTurns: 360,
  baseLeadTurns: 10,
  monthlyProductionRate: 3,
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
  listPrice: 99000000,
  fuelBurnPerHour: 2550,
  baseMaintenancePerTurn: 170000,
  baseMaintenancePerFlightHour: 640,
  expectedLifespanTurns: 300,
  baseLeadTurns: 7,
  monthlyProductionRate: 4,
};

function makeModel(overrides: Partial<AircraftModelSeed>): AircraftModelSeed {
  return { ...A320NEO, ...overrides };
}

function makeSection(overrides: Partial<CabinSectionConfig>): CabinSectionConfig {
  return {
    cabin: 'economy',
    lengthShare: 1,
    abreastLayout: '3-3',
    pitchIn: 30,
    seatType: 'standard',
    amenities: { wifi: false, power: false, ife: false },
    ...overrides,
  };
}

function makeQualityInput(overrides: Partial<CabinQualityInput>): CabinQualityInput {
  return {
    cabin: 'economy',
    seatWidthIn: 18,
    pitchIn: 31,
    seatType: 'standard',
    amenities: { wifi: false, power: false, ife: false },
    aisleCount: 1,
    ageTurns: 0,
    expectedLifespanTurns: 300,
    distanceKm: 2000,
    ...overrides,
  };
}

describe('fleet cabin configuration constants', () => {
  it('exports the exact cabin minimum, span, seat score, label, and pattern tables', () => {
    expect(MIN_SEAT_WIDTH_BY_CABIN).toEqual({
      economy: 16.5,
      premium_economy: 18.0,
      business: 20.0,
      first: 22.0,
    });
    expect(MIN_PITCH_BY_CABIN).toEqual({
      economy: 28,
      premium_economy: 35,
      business: 44,
      first: 60,
    });
    expect(WIDTH_SPAN_BY_CABIN).toEqual({
      economy: 4.5,
      premium_economy: 4.0,
      business: 8.0,
      first: 10.0,
    });
    expect(PITCH_SPAN_BY_CABIN).toEqual({
      economy: 8,
      premium_economy: 8,
      business: 34,
      first: 24,
    });
    expect(SEAT_TYPE_SCORE).toEqual({
      standard: 0.25,
      recliner: 0.5,
      angle_flat: 0.72,
      lie_flat: 0.9,
      suite: 1.0,
    });
    expect(CABIN_LABELS).toEqual({
      economy: 'Economy',
      premium_economy: 'Premium Economy',
      business: 'Business',
      first: 'First',
    });
    expect(ABREAST_LAYOUT_PATTERN.test('3-3')).toBe(true);
    expect(ABREAST_LAYOUT_PATTERN.test('2-4-2')).toBe(true);
    expect(ABREAST_LAYOUT_PATTERN.test('4')).toBe(true);
    expect(ABREAST_LAYOUT_PATTERN.test('0-3')).toBe(false);
    expect(ABREAST_LAYOUT_PATTERN.test('3-')).toBe(false);
    expect(ABREAST_LAYOUT_PATTERN.test('3--3')).toBe(false);
  });
});

describe('calculateCabinLayout', () => {
  it('computes single-class narrowbody layouts for a320neo and c919', () => {
    const a320 = calculateCabinLayout(A320NEO, [
      makeSection({ abreastLayout: '3-3', pitchIn: 30 }),
    ]);
    expect(a320.ok).toBe(true);
    if (a320.ok) {
      expect(a320.layout.usableLengthIn).toBe(900);
      expect(a320.layout.usableWidthIn).toBe(108);
      expect(a320.layout.totalSeats).toBe(180);
      expect(a320.layout.sections).toEqual([
        { cabin: 'economy', seatsPerRow: 6, seatWidthIn: 18, rows: 30, seats: 180 },
      ]);
    }

    const c919 = calculateCabinLayout(C919, [makeSection({ abreastLayout: '3-3', pitchIn: 30 })]);
    expect(c919.ok).toBe(true);
    if (c919.ok) {
      expect(c919.layout.usableLengthIn).toBe(920);
      expect(c919.layout.usableWidthIn).toBe(112);
      expect(c919.layout.totalSeats).toBe(180);
      expect(c919.layout.sections[0]?.seatWidthIn).toBeCloseTo(112 / 6, 10);
    }
  });

  it('computes widebody 3-3-3 and 2-4-2 layouts for b787_9', () => {
    const dense = calculateCabinLayout(B787_9, [
      makeSection({
        cabin: 'business',
        lengthShare: 0.3,
        abreastLayout: '2-2-2',
        pitchIn: 60,
        seatType: 'lie_flat',
      }),
      makeSection({
        cabin: 'economy',
        lengthShare: 0.7,
        abreastLayout: '3-3-3',
        pitchIn: 32,
      }),
    ]);
    expect(dense.ok).toBe(true);
    if (dense.ok) {
      expect(dense.layout.usableLengthIn).toBe(1550);
      expect(dense.layout.usableWidthIn).toBe(154);
      expect(dense.layout.sections[0]).toEqual({
        cabin: 'business',
        seatsPerRow: 6,
        seatWidthIn: 154 / 6,
        rows: 7,
        seats: 42,
      });
      expect(dense.layout.sections[1]).toEqual({
        cabin: 'economy',
        seatsPerRow: 9,
        seatWidthIn: 154 / 9,
        rows: 33,
        seats: 297,
      });
      expect(dense.layout.totalSeats).toBe(339);
    }

    const spacious = calculateCabinLayout(B787_9, [
      makeSection({
        cabin: 'economy',
        lengthShare: 1,
        abreastLayout: '2-4-2',
        pitchIn: 32,
      }),
    ]);
    expect(spacious.ok).toBe(true);
    if (spacious.ok) {
      expect(spacious.layout.sections[0]?.seatsPerRow).toBe(8);
      expect(spacious.layout.sections[0]?.seatWidthIn).toBe(19.25);
      expect(spacious.layout.totalSeats).toBe(48 * 8);
    }
  });

  it('supports single-block aircraft with aisleCount 0', () => {
    const regional = makeModel({
      id: 'prop_small',
      aisleCount: 0,
      aisleWidthIn: 0,
      cabinWidthIn: 76,
      cabinLengthIn: 400,
      galleyLavLengthIn: 40,
      maxExitLimit: 50,
    });
    const result = calculateCabinLayout(regional, [
      makeSection({ abreastLayout: '4', pitchIn: 30, lengthShare: 1 }),
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.layout.sections).toEqual([
        { cabin: 'economy', seatsPerRow: 4, seatWidthIn: 19, rows: 12, seats: 48 },
      ]);
      expect(result.layout.totalSeats).toBe(48);
    }

    const mismatch = calculateCabinLayout(regional, [
      makeSection({ abreastLayout: '2-2', pitchIn: 30 }),
    ]);
    expect(mismatch).toEqual({
      ok: false,
      message: "Abreast layout '2-2' must contain 1 seat block.",
    });
  });

  it('accepts lengthShare sums within floating-point epsilon and rejects larger sums', () => {
    const within = calculateCabinLayout(A320NEO, [
      makeSection({ cabin: 'business', lengthShare: 0.3, abreastLayout: '2-2', pitchIn: 44 }),
      makeSection({
        cabin: 'economy',
        lengthShare: 0.7 + 5e-10,
        abreastLayout: '3-3',
        pitchIn: 32,
      }),
    ]);
    expect(within.ok).toBe(true);

    const over = calculateCabinLayout(A320NEO, [
      makeSection({ cabin: 'business', lengthShare: 0.3, abreastLayout: '2-2', pitchIn: 44 }),
      makeSection({ cabin: 'economy', lengthShare: 0.7001, abreastLayout: '3-3', pitchIn: 32 }),
    ]);
    expect(over).toEqual({
      ok: false,
      message: 'Combined cabin length shares cannot exceed 100%.',
    });
  });

  it('rejects freighter models, empty sections, duplicate cabins, and invalid lengthShare', () => {
    expect(calculateCabinLayout(B777F, [makeSection({})])).toEqual({
      ok: false,
      message: 'Dedicated freighter models do not support passenger cabin layouts.',
    });
    expect(calculateCabinLayout(A320NEO, [])).toEqual({
      ok: false,
      message: 'At least one cabin section is required.',
    });
    expect(
      calculateCabinLayout(A320NEO, [
        makeSection({ cabin: 'economy', lengthShare: 0.5 }),
        makeSection({ cabin: 'economy', lengthShare: 0.5 }),
      ]),
    ).toEqual({
      ok: false,
      message: 'Duplicate Economy cabin section is not allowed.',
    });
    expect(
      calculateCabinLayout(A320NEO, [makeSection({ cabin: 'premium_economy', lengthShare: 0 })]),
    ).toEqual({
      ok: false,
      message: 'Length share for Premium Economy must be a positive number.',
    });
    expect(
      calculateCabinLayout(A320NEO, [makeSection({ cabin: 'first', lengthShare: Number.NaN })]),
    ).toEqual({
      ok: false,
      message: 'Length share for First must be a positive number.',
    });
  });

  it('rejects malformed abreastLayout and block-count mismatches', () => {
    expect(calculateCabinLayout(A320NEO, [makeSection({ abreastLayout: '0-3' })])).toEqual({
      ok: false,
      message: "Abreast layout '0-3' is invalid.",
    });
    expect(calculateCabinLayout(A320NEO, [makeSection({ abreastLayout: '3-3-3' })])).toEqual({
      ok: false,
      message: "Abreast layout '3-3-3' must contain 2 seat blocks.",
    });
  });

  it('rejects narrow seat width with exact formatted copy including non-finite widths', () => {
    expect(calculateCabinLayout(A320NEO, [makeSection({ abreastLayout: '4-3' })])).toEqual({
      ok: false,
      message: 'Abreast layout \'4-3\' leaves 15.4" per seat, below the 16.5" minimum for Economy.',
    });

    const businessTooNarrow = calculateCabinLayout(A320NEO, [
      makeSection({ cabin: 'business', abreastLayout: '3-3', pitchIn: 44 }),
    ]);
    expect(businessTooNarrow).toEqual({
      ok: false,
      message:
        'Abreast layout \'3-3\' leaves 18.0" per seat, below the 20.0" minimum for Business.',
    });

    const nanWidthModel = makeModel({ cabinWidthIn: Number.NaN });
    expect(calculateCabinLayout(nanWidthModel, [makeSection({ abreastLayout: '3-3' })])).toEqual({
      ok: false,
      message: 'Abreast layout \'3-3\' leaves 0.0" per seat, below the 16.5" minimum for Economy.',
    });
  });

  it('rejects tight or non-positive pitch with exact integer/decimal formatting', () => {
    expect(calculateCabinLayout(A320NEO, [makeSection({ pitchIn: 27 })])).toEqual({
      ok: false,
      message: 'Seat pitch of 27" is below the 28" minimum for Economy.',
    });
    expect(calculateCabinLayout(A320NEO, [makeSection({ pitchIn: 27.5 })])).toEqual({
      ok: false,
      message: 'Seat pitch of 27.5" is below the 28" minimum for Economy.',
    });
    expect(
      calculateCabinLayout(A320NEO, [
        makeSection({ cabin: 'first', abreastLayout: '2-2', pitchIn: Number.NaN }),
      ]),
    ).toEqual({
      ok: false,
      message: 'Seat pitch of 0" is below the 60" minimum for First.',
    });
  });

  it('rejects sections that fit zero rows and accepts configurations up to maxExitLimit', () => {
    expect(
      calculateCabinLayout(A320NEO, [
        makeSection({
          cabin: 'first',
          abreastLayout: '2-2',
          lengthShare: 0.05,
          pitchIn: 60,
        }),
      ]),
    ).toEqual({
      ok: false,
      message: 'First section length is too short for one row at 60" pitch.',
    });

    const atDensity = calculateCabinLayout(A320NEO, [
      makeSection({
        cabin: 'economy',
        abreastLayout: '3-3',
        lengthShare: 1,
        pitchIn: 28,
      }),
    ]);
    expect(atDensity.ok).toBe(true);
    if (atDensity.ok) {
      expect(atDensity.layout.totalSeats).toBe(192);
    }
  });

  it('rejects configurations strictly over maxExitLimit and handles combi role', () => {
    const tightExit = makeModel({ maxExitLimit: 150 });
    expect(calculateCabinLayout(tightExit, [makeSection({ pitchIn: 30 })])).toEqual({
      ok: false,
      message: 'Total seats (180) exceed the 150-seat certified exit limit.',
    });

    const combi = makeModel({
      id: 'combi_1',
      role: 'combi',
      cabinLengthIn: 700,
      galleyLavLengthIn: 100,
      maxExitLimit: 120,
    });
    const combiResult = calculateCabinLayout(combi, [makeSection({ pitchIn: 30 })]);
    expect(combiResult.ok).toBe(true);
    if (combiResult.ok) {
      expect(combiResult.layout.totalSeats).toBe(120);
    }
  });

  it('handles huge abreast integers, negative usable width, and floating-point floor tolerances', () => {
    const hugeLayout = `${'9'.repeat(400)}-1`;
    expect(calculateCabinLayout(A320NEO, [makeSection({ abreastLayout: hugeLayout })])).toEqual({
      ok: false,
      message: `Abreast layout '${hugeLayout}' is invalid.`,
    });

    const negativeWidthModel = makeModel({
      cabinWidthIn: 10,
      aisleCount: 1,
      aisleWidthIn: 18,
    });
    expect(
      calculateCabinLayout(negativeWidthModel, [makeSection({ abreastLayout: '1-1' })]),
    ).toEqual({
      ok: false,
      message: 'Aircraft fuselage width is insufficient for passenger seating.',
    });

    const nearFloorModel = makeModel({
      cabinWidthIn: 117 - 3e-9,
      aisleCount: 1,
      aisleWidthIn: 18,
    });
    const nearFloor = calculateCabinLayout(nearFloorModel, [
      makeSection({ abreastLayout: '3-3', pitchIn: 28 - 5e-10 }),
    ]);
    expect(nearFloor.ok).toBe(true);

    expect(calculateCabinLayout(A320NEO, [makeSection({ pitchIn: 27.99 })])).toEqual({
      ok: false,
      message: 'Seat pitch of 27.99" is below the 28" minimum for Economy.',
    });

    const justBelowWidthModel = makeModel({
      cabinWidthIn: 18 + 6 * 16.49,
      aisleCount: 1,
      aisleWidthIn: 18,
    });
    expect(
      calculateCabinLayout(justBelowWidthModel, [makeSection({ abreastLayout: '3-3' })]),
    ).toEqual({
      ok: false,
      message:
        'Abreast layout \'3-3\' leaves 16.49" per seat, below the 16.5" minimum for Economy.',
    });

    const zeroUsableLength = makeModel({
      cabinLengthIn: 100,
      galleyLavLengthIn: 180,
    });
    expect(calculateCabinLayout(zeroUsableLength, [makeSection({ pitchIn: 28 })])).toEqual({
      ok: false,
      message: 'Economy section length is too short for one row at 28" pitch.',
    });
  });
});

describe('buildDefaultCabinTemplate', () => {
  it('returns null for freighters and degenerate unbuildable models', () => {
    expect(buildDefaultCabinTemplate('al1', B777F)).toBeNull();

    expect(
      buildDefaultCabinTemplate(
        'al1',
        makeModel({ cabinWidthIn: 50, aisleCount: 1, aisleWidthIn: 18 }),
      ),
    ).toBeNull();
    expect(
      buildDefaultCabinTemplate(
        'al1',
        makeModel({ cabinLengthIn: 207.9999999999, galleyLavLengthIn: 180 }),
      ),
    ).toBeNull();
    expect(buildDefaultCabinTemplate('al1', makeModel({ maxExitLimit: 0 }))).toBeNull();
    expect(buildDefaultCabinTemplate('al1', makeModel({ cabinWidthIn: Number.NaN }))).toBeNull();
    expect(
      buildDefaultCabinTemplate('al1', makeModel({ cabinLengthIn: Number.POSITIVE_INFINITY })),
    ).toBeNull();
  });

  it('builds deterministic templates that round-trip cleanly through calculateCabinLayout', () => {
    for (const model of [A320NEO, B787_9, C919]) {
      const template = buildDefaultCabinTemplate('air-test', model);
      expect(template).not.toBeNull();
      if (template !== null) {
        expect(template.airlineId).toBe('air-test');
        expect(template.modelId).toBe(model.id);
        expect(template.name).toBe(`${model.name} Standard Economy`);
        expect(template.sections[0]?.seatType).toBe('standard');
        expect(template.sections[0]?.amenities).toEqual({
          wifi: false,
          power: false,
          ife: false,
        });
        const layoutResult = calculateCabinLayout(model, template.sections);
        expect(layoutResult.ok).toBe(true);
        if (layoutResult.ok) {
          expect(layoutResult.layout.totalSeats).toBeLessThanOrEqual(model.maxExitLimit);
        }
      }
    }

    const a320Tpl = buildDefaultCabinTemplate('al1', A320NEO);
    expect(a320Tpl?.sections[0]).toMatchObject({ abreastLayout: '3-3', pitchIn: 30 });

    const b787Tpl = buildDefaultCabinTemplate('al1', B787_9);
    expect(b787Tpl?.sections[0]).toMatchObject({ abreastLayout: '3-3-3', pitchIn: 33 });
  });

  it('partitions seats deterministically for 1, 2, and 3 blocks with center remainder', () => {
    const singleBlock = buildDefaultCabinTemplate(
      'al1',
      makeModel({
        id: 'sb',
        aisleCount: 0,
        aisleWidthIn: 0,
        cabinWidthIn: 66,
        cabinLengthIn: 209,
        galleyLavLengthIn: 180,
        maxExitLimit: 4,
      }),
    );
    expect(singleBlock?.sections[0]).toMatchObject({ abreastLayout: '4', pitchIn: 28 });

    const twoBlockRem = buildDefaultCabinTemplate(
      'al1',
      makeModel({
        id: 'tb',
        aisleCount: 1,
        aisleWidthIn: 18,
        cabinWidthIn: 100.5,
        cabinLengthIn: 300,
        galleyLavLengthIn: 180,
        maxExitLimit: 100,
      }),
    );
    expect(twoBlockRem?.sections[0]?.abreastLayout).toBe('2-3');

    const threeBlock7 = buildDefaultCabinTemplate(
      'al1',
      makeModel({
        id: 'wb7',
        aisleCount: 2,
        aisleWidthIn: 18,
        cabinWidthIn: 151.5,
        cabinLengthIn: 480,
        galleyLavLengthIn: 180,
        maxExitLimit: 200,
      }),
    );
    expect(threeBlock7?.sections[0]?.abreastLayout).toBe('2-3-2');

    const threeBlock8 = buildDefaultCabinTemplate(
      'al1',
      makeModel({
        id: 'wb8',
        aisleCount: 2,
        aisleWidthIn: 18,
        cabinWidthIn: 168,
        cabinLengthIn: 480,
        galleyLavLengthIn: 180,
        maxExitLimit: 200,
      }),
    );
    expect(threeBlock8?.sections[0]?.abreastLayout).toBe('2-4-2');

    const threeBlock10 = buildDefaultCabinTemplate(
      'al1',
      makeModel({
        id: 'wb10',
        aisleCount: 2,
        aisleWidthIn: 18,
        cabinWidthIn: 201,
        cabinLengthIn: 480,
        galleyLavLengthIn: 180,
        maxExitLimit: 200,
      }),
    );
    expect(threeBlock10?.sections[0]?.abreastLayout).toBe('3-4-3');
  });

  it('truncates templateId to 64 characters', () => {
    const longAirlineId = 'a'.repeat(50);
    const tpl = buildDefaultCabinTemplate(longAirlineId, A320NEO);
    expect(tpl).not.toBeNull();
    expect(tpl?.templateId.length).toBe(64);
    expect(tpl?.templateId).toBe(`tpl-default-${longAirlineId}-a320neo`.slice(0, 64));
  });

  it('enforces exact pitch scaling when exit limit constrains rows', () => {
    const exitConstrained = makeModel({
      cabinLengthIn: 270,
      galleyLavLengthIn: 180,
      cabinWidthIn: 126,
      aisleCount: 1,
      aisleWidthIn: 18,
      maxExitLimit: 12,
    });
    const tpl = buildDefaultCabinTemplate('al1', exitConstrained);
    expect(tpl).not.toBeNull();
    expect(tpl?.sections[0]?.pitchIn).toBe(31);
    const layout = tpl ? calculateCabinLayout(exitConstrained, tpl.sections) : null;
    expect(layout?.ok).toBe(true);
    if (layout?.ok) {
      expect(layout.layout.totalSeats).toBe(12);
    }

    const exitBelowRowWidth = makeModel({ maxExitLimit: 5 });
    const clampedTpl = buildDefaultCabinTemplate('al1', exitBelowRowWidth);
    expect(clampedTpl).not.toBeNull();
    expect(clampedTpl?.sections[0]).toMatchObject({ abreastLayout: '2-3', pitchIn: 451 });
    const clampedLayout = clampedTpl
      ? calculateCabinLayout(exitBelowRowWidth, clampedTpl.sections)
      : null;
    expect(clampedLayout?.ok).toBe(true);
    if (clampedLayout?.ok) {
      expect(clampedLayout.layout.totalSeats).toBe(5);
    }
  });
});

describe('computeCabinQuality', () => {
  it('increases monotonically with seat width, pitch, seat type, and hardware amenities', () => {
    const narrow = computeCabinQuality(makeQualityInput({ seatWidthIn: 16.5 }));
    const wide = computeCabinQuality(makeQualityInput({ seatWidthIn: 20 }));
    expect(wide).toBeGreaterThan(narrow);

    const tight = computeCabinQuality(makeQualityInput({ pitchIn: 28 }));
    const roomy = computeCabinQuality(makeQualityInput({ pitchIn: 35 }));
    expect(roomy).toBeGreaterThan(tight);

    const seatTypes = ['standard', 'recliner', 'angle_flat', 'lie_flat', 'suite'] as const;
    const scores = seatTypes.map((seatType) =>
      computeCabinQuality(makeQualityInput({ cabin: 'business', seatType })),
    );
    for (let i = 1; i < scores.length; i += 1) {
      expect(scores[i] ?? 0).toBeGreaterThan(scores[i - 1] ?? 0);
    }

    const bare = computeCabinQuality(
      makeQualityInput({ amenities: { wifi: false, power: false, ife: false } }),
    );
    const powerOnly = computeCabinQuality(
      makeQualityInput({ amenities: { wifi: false, power: true, ife: false } }),
    );
    const wifiOnly = computeCabinQuality(
      makeQualityInput({ amenities: { wifi: true, power: false, ife: false } }),
    );
    const ifeOnly = computeCabinQuality(
      makeQualityInput({ amenities: { wifi: false, power: false, ife: true } }),
    );
    const allAmenities = computeCabinQuality(
      makeQualityInput({ amenities: { wifi: true, power: true, ife: true } }),
    );
    expect(powerOnly).toBeGreaterThan(bare);
    expect(wifiOnly).toBeGreaterThan(powerOnly);
    expect(ifeOnly).toBeCloseTo(wifiOnly, 10);
    expect(allAmenities).toBeGreaterThan(wifiOnly);
  });

  it('applies age penalty and widebody long-haul premium bonus correctly', () => {
    const newPlane = computeCabinQuality(makeQualityInput({ ageTurns: 0 }));
    const agingPlane = computeCabinQuality(makeQualityInput({ ageTurns: 150 }));
    const endOfLife = computeCabinQuality(makeQualityInput({ ageTurns: 300 }));
    expect(agingPlane).toBeLessThan(newPlane);
    expect(endOfLife).toBeLessThan(agingPlane);

    const bizShort = computeCabinQuality(
      makeQualityInput({ cabin: 'business', aisleCount: 2, distanceKm: 3499 }),
    );
    const bizLong = computeCabinQuality(
      makeQualityInput({ cabin: 'business', aisleCount: 2, distanceKm: 3500 }),
    );
    expect(bizLong - bizShort).toBeCloseTo(0.08, 10);

    const firstLongNarrow = computeCabinQuality(
      makeQualityInput({ cabin: 'first', aisleCount: 1, distanceKm: 6000 }),
    );
    const firstLongWide = computeCabinQuality(
      makeQualityInput({ cabin: 'first', aisleCount: 2, distanceKm: 6000 }),
    );
    expect(firstLongWide - firstLongNarrow).toBeCloseTo(0.08, 10);

    const econLongWide = computeCabinQuality(
      makeQualityInput({ cabin: 'economy', aisleCount: 2, distanceKm: 6000 }),
    );
    const econLongNarrow = computeCabinQuality(
      makeQualityInput({ cabin: 'economy', aisleCount: 1, distanceKm: 6000 }),
    );
    expect(econLongWide).toBeCloseTo(econLongNarrow, 10);
  });

  it('clamps output strictly to [0.1, 1.0] and guards NaN and zero lifespan', () => {
    const low = computeCabinQuality(
      makeQualityInput({
        seatWidthIn: 10,
        pitchIn: 20,
        seatType: 'standard',
        ageTurns: 1000,
        expectedLifespanTurns: 0,
      }),
    );
    expect(low).toBe(0.1);

    const high = computeCabinQuality(
      makeQualityInput({
        cabin: 'first',
        seatWidthIn: 40,
        pitchIn: 100,
        seatType: 'suite',
        amenities: { wifi: true, power: true, ife: true },
        aisleCount: 2,
        ageTurns: 0,
        distanceKm: 10000,
      }),
    );
    expect(high).toBe(1.0);

    const withNaN = computeCabinQuality(makeQualityInput({ seatWidthIn: Number.NaN }));
    expect(withNaN).toBeGreaterThanOrEqual(0.1);
    expect(withNaN).toBeLessThanOrEqual(1.0);

    const withExtremeInputs = computeCabinQuality(
      makeQualityInput({
        seatWidthIn: Number.POSITIVE_INFINITY,
        pitchIn: Number.NaN,
        ageTurns: Number.POSITIVE_INFINITY,
        expectedLifespanTurns: Number.POSITIVE_INFINITY,
        distanceKm: Number.NaN,
      }),
    );
    expect(Number.isFinite(withExtremeInputs)).toBe(true);
    expect(withExtremeInputs).toBeGreaterThanOrEqual(0.1);
    expect(withExtremeInputs).toBeLessThanOrEqual(1.0);
  });
});
