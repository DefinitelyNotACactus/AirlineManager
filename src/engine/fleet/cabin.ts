import type { CabinClass } from '@/engine/demand/types';
import {
  ABREAST_LAYOUT_PATTERN,
  CABIN_LABELS,
  MIN_PITCH_BY_CABIN,
  MIN_SEAT_WIDTH_BY_CABIN,
  PITCH_SPAN_BY_CABIN,
  SEAT_TYPE_SCORE,
  TEMPLATE_ID_MAX_LENGTH,
  WIDTH_SPAN_BY_CABIN,
} from '@/engine/fleet/config';
import type {
  AircraftModelSeed,
  CabinAmenities,
  CabinSectionConfig,
  CabinTemplate,
  SeatType,
} from '@/engine/fleet/types';

const LAYOUT_EPSILON = 1e-9;
const DEFAULT_STANDARD_PITCH_IN = 30;
const WIDEBODY_LONG_HAUL_DISTANCE_KM = 3_500;
const WIDEBODY_LONG_HAUL_BONUS = 0.08;

export interface CalculatedCabinSection {
  readonly cabin: CabinClass;
  readonly seatsPerRow: number;
  readonly seatWidthIn: number;
  readonly rows: number;
  readonly seats: number;
}

export interface CabinLayout {
  readonly sections: readonly CalculatedCabinSection[];
  readonly totalSeats: number;
  readonly usableLengthIn: number;
  readonly usableWidthIn: number;
}

export type CabinLayoutResult =
  | { readonly ok: true; readonly layout: CabinLayout }
  | { readonly ok: false; readonly message: string };

export interface CabinQualityInput {
  readonly cabin: CabinClass;
  readonly seatWidthIn: number;
  readonly pitchIn: number;
  readonly seatType: SeatType;
  readonly amenities: CabinAmenities;
  readonly aisleCount: 0 | 1 | 2;
  readonly ageTurns: number;
  readonly expectedLifespanTurns: number;
  readonly distanceKm: number;
}

function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function formatBelowFloor(value: number, floor: number, floorFormatted: string): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  const initial = Number.isInteger(value) ? String(value) : value.toFixed(1);
  if (initial !== floorFormatted && Number(initial) !== floor) {
    return initial;
  }
  for (let decimals = 2; decimals <= 6; decimals += 1) {
    const candidate = value.toFixed(decimals);
    if (candidate !== floorFormatted && Number(candidate) !== floor) {
      return candidate;
    }
  }
  return value.toFixed(6);
}

function formatPitch(pitchIn: number): string {
  if (!Number.isFinite(pitchIn)) {
    return '0';
  }
  return Number.isInteger(pitchIn) ? String(pitchIn) : pitchIn.toFixed(1);
}

function formatSeatWidthBelowFloor(widthIn: number, minWidthIn: number): string {
  if (!Number.isFinite(widthIn)) {
    return '0.0';
  }
  const floorFormatted = minWidthIn.toFixed(1);
  const initial = widthIn.toFixed(1);
  if (initial !== floorFormatted) {
    return initial;
  }
  for (let decimals = 2; decimals <= 6; decimals += 1) {
    const candidate = widthIn.toFixed(decimals);
    if (Number(candidate) !== minWidthIn) {
      return candidate;
    }
  }
  return widthIn.toFixed(6);
}

function partitionSeatsAcrossBlocks(seatsPerRow: number, aisleCount: 0 | 1 | 2): readonly number[] {
  const blockCount = aisleCount + 1;
  const base = Math.floor(seatsPerRow / blockCount);
  const rem = seatsPerRow % blockCount;
  switch (aisleCount) {
    case 0:
      return [seatsPerRow];
    case 1:
      return [base, base + rem];
    case 2:
      return [base, base + rem, base];
  }
}

export function calculateCabinLayout(
  model: Readonly<AircraftModelSeed>,
  sections: readonly Readonly<CabinSectionConfig>[],
): CabinLayoutResult {
  if (model.role === 'freighter') {
    return {
      ok: false,
      message: 'Dedicated freighter models do not support passenger cabin layouts.',
    };
  }

  if (sections.length === 0) {
    return {
      ok: false,
      message: 'At least one cabin section is required.',
    };
  }

  const seenCabins = new Set<CabinClass>();
  let lengthShareSum = 0;

  for (const section of sections) {
    const cabinLabel = CABIN_LABELS[section.cabin];
    if (seenCabins.has(section.cabin)) {
      return {
        ok: false,
        message: `Duplicate ${cabinLabel} cabin section is not allowed.`,
      };
    }
    seenCabins.add(section.cabin);

    if (!Number.isFinite(section.lengthShare) || section.lengthShare <= 0) {
      return {
        ok: false,
        message: `Length share for ${cabinLabel} must be a positive number.`,
      };
    }
    lengthShareSum += section.lengthShare;
  }

  if (lengthShareSum > 1.0 + LAYOUT_EPSILON) {
    return {
      ok: false,
      message: 'Combined cabin length shares cannot exceed 100%.',
    };
  }

  const usableLengthIn = Math.max(0, model.cabinLengthIn - model.galleyLavLengthIn);
  const usableWidthIn = model.cabinWidthIn - model.aisleCount * model.aisleWidthIn;
  if (usableWidthIn <= 0) {
    return {
      ok: false,
      message: 'Aircraft fuselage width is insufficient for passenger seating.',
    };
  }
  const expectedBlockCount = model.aisleCount + 1;
  const calculatedSections: CalculatedCabinSection[] = [];
  let totalSeats = 0;

  for (const section of sections) {
    const cabinLabel = CABIN_LABELS[section.cabin];
    if (!ABREAST_LAYOUT_PATTERN.test(section.abreastLayout)) {
      return {
        ok: false,
        message: `Abreast layout '${section.abreastLayout}' is invalid.`,
      };
    }

    const blocks = section.abreastLayout.split('-').map((part) => Number(part));
    if (blocks.length !== expectedBlockCount) {
      const noun = expectedBlockCount === 1 ? 'block' : 'blocks';
      return {
        ok: false,
        message: `Abreast layout '${section.abreastLayout}' must contain ${String(expectedBlockCount)} seat ${noun}.`,
      };
    }

    let seatsPerRow = 0;
    let layoutValid = true;
    for (const block of blocks) {
      if (!Number.isSafeInteger(block) || block <= 0) {
        layoutValid = false;
        break;
      }
      seatsPerRow += block;
    }
    if (!layoutValid || !Number.isSafeInteger(seatsPerRow) || seatsPerRow <= 0) {
      return {
        ok: false,
        message: `Abreast layout '${section.abreastLayout}' is invalid.`,
      };
    }

    const seatWidthIn = usableWidthIn / seatsPerRow;
    const minWidth = MIN_SEAT_WIDTH_BY_CABIN[section.cabin];
    if (!Number.isFinite(seatWidthIn) || seatWidthIn + LAYOUT_EPSILON < minWidth) {
      const displayedWidth = formatSeatWidthBelowFloor(seatWidthIn, minWidth);
      return {
        ok: false,
        message: `Abreast layout '${section.abreastLayout}' leaves ${displayedWidth}" per seat, below the ${minWidth.toFixed(1)}" minimum for ${cabinLabel}.`,
      };
    }

    const minPitch = MIN_PITCH_BY_CABIN[section.cabin];
    if (
      !Number.isFinite(section.pitchIn) ||
      section.pitchIn <= 0 ||
      section.pitchIn + LAYOUT_EPSILON < minPitch
    ) {
      const minPitchText = formatPitch(minPitch);
      return {
        ok: false,
        message: `Seat pitch of ${formatBelowFloor(section.pitchIn, minPitch, minPitchText)}" is below the ${minPitchText}" minimum for ${cabinLabel}.`,
      };
    }

    const rows = Math.floor((usableLengthIn * section.lengthShare) / section.pitchIn);
    if (!Number.isFinite(rows) || rows < 1) {
      return {
        ok: false,
        message: `${cabinLabel} section length is too short for one row at ${formatPitch(section.pitchIn)}" pitch.`,
      };
    }

    const seats = rows * seatsPerRow;
    totalSeats += seats;
    calculatedSections.push({
      cabin: section.cabin,
      seatsPerRow,
      seatWidthIn,
      rows,
      seats,
    });
  }

  if (totalSeats <= 0) {
    return {
      ok: false,
      message: 'Cabin layout must contain at least one seat.',
    };
  }

  if (totalSeats > model.maxExitLimit) {
    return {
      ok: false,
      message: `Total seats (${String(totalSeats)}) exceed the ${String(model.maxExitLimit)}-seat certified exit limit.`,
    };
  }

  return {
    ok: true,
    layout: {
      sections: calculatedSections,
      totalSeats,
      usableLengthIn,
      usableWidthIn,
    },
  };
}

export function buildDefaultCabinTemplate(
  airlineId: string,
  model: Readonly<AircraftModelSeed>,
): CabinTemplate | null {
  if (model.role === 'freighter') {
    return null;
  }

  const usableWidthIn = model.cabinWidthIn - model.aisleCount * model.aisleWidthIn;
  const usableLengthIn = model.cabinLengthIn - model.galleyLavLengthIn;
  const blockCount = model.aisleCount + 1;
  const maxSeatsPerRow = Math.floor(
    (usableWidthIn + LAYOUT_EPSILON) / MIN_SEAT_WIDTH_BY_CABIN.economy,
  );
  const seatsPerRow = Math.min(maxSeatsPerRow, model.maxExitLimit);

  if (
    !Number.isFinite(usableWidthIn) ||
    !Number.isFinite(usableLengthIn) ||
    seatsPerRow < blockCount ||
    usableLengthIn < MIN_PITCH_BY_CABIN.economy ||
    model.maxExitLimit < 1
  ) {
    return null;
  }

  const abreastLayout = partitionSeatsAcrossBlocks(seatsPerRow, model.aisleCount).join('-');
  const basePitch =
    usableLengthIn >= DEFAULT_STANDARD_PITCH_IN
      ? DEFAULT_STANDARD_PITCH_IN
      : MIN_PITCH_BY_CABIN.economy;
  const maxAllowedRows = Math.floor(model.maxExitLimit / seatsPerRow);
  const pitchIn =
    Math.floor(usableLengthIn / basePitch) <= maxAllowedRows
      ? basePitch
      : Math.max(basePitch, Math.floor(usableLengthIn / (maxAllowedRows + 1)) + 1);

  const rows = Math.floor(usableLengthIn / pitchIn);
  if (!Number.isFinite(rows) || rows < 1 || rows > maxAllowedRows) {
    return null;
  }

  return {
    templateId: `tpl-default-${airlineId}-${model.id}`.slice(0, TEMPLATE_ID_MAX_LENGTH),
    airlineId,
    modelId: model.id,
    name: `${model.name} Standard Economy`,
    sections: [
      {
        cabin: 'economy',
        lengthShare: 1,
        abreastLayout,
        pitchIn,
        seatType: 'standard',
        amenities: { wifi: false, power: false, ife: false },
      },
    ],
  };
}

export function computeCabinQuality(input: Readonly<CabinQualityInput>): number {
  const widthScore = clamp(
    (input.seatWidthIn - MIN_SEAT_WIDTH_BY_CABIN[input.cabin]) / WIDTH_SPAN_BY_CABIN[input.cabin],
    0,
    1,
  );
  const pitchScore = clamp(
    (input.pitchIn - MIN_PITCH_BY_CABIN[input.cabin]) / PITCH_SPAN_BY_CABIN[input.cabin],
    0,
    1,
  );
  const seatTypeScore = SEAT_TYPE_SCORE[input.seatType];
  const amenityScore =
    (input.amenities.wifi ? 0.35 : 0) +
    (input.amenities.power ? 0.3 : 0) +
    (input.amenities.ife ? 0.35 : 0);

  const base = 0.22 * widthScore + 0.23 * pitchScore + 0.3 * seatTypeScore + 0.25 * amenityScore;
  const agePenalty = 0.12 * clamp(input.ageTurns / Math.max(1, input.expectedLifespanTurns), 0, 1);
  const widebodyBonus =
    input.aisleCount === 2 &&
    (input.cabin === 'business' || input.cabin === 'first') &&
    input.distanceKm >= WIDEBODY_LONG_HAUL_DISTANCE_KM
      ? WIDEBODY_LONG_HAUL_BONUS
      : 0;

  return clamp(0.15 + 0.85 * base - agePenalty + widebodyBonus, 0.1, 1.0);
}
