import { compareUtf16 } from '@/engine/demand/config';
import { buildDefaultCabinTemplate, calculateCabinLayout } from '@/engine/fleet/cabin';
import { AIRFRAME_ID_PAD_LENGTH, TEMPLATE_ID_MAX_LENGTH } from '@/engine/fleet/config';
import type {
  AircraftModelSeed,
  AirframeInstance,
  CabinTemplate,
  FleetState,
  ManufacturerBacklogState,
  PlaceAircraftOrderRequest,
  PlaceAircraftOrderResult,
} from '@/engine/fleet/types';
import { formatTurnLabel, normalizeTurn } from '@/engine/world/calendar';
import { ENTITY_ID_PATTERN, FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';

type TemplateBindingResult =
  | {
      readonly ok: true;
      readonly cabinTemplateId: string | null;
      readonly cabinTemplates: readonly CabinTemplate[];
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

function readQueuedUnits(
  backlog: Readonly<Record<string, ManufacturerBacklogState>>,
  modelId: string,
): number {
  if (!Object.prototype.hasOwnProperty.call(backlog, modelId)) {
    return 0;
  }
  const entry = backlog[modelId];
  if (entry === undefined || !Number.isFinite(entry.queuedUnits)) {
    return 0;
  }
  return Math.max(0, Math.floor(entry.queuedUnits));
}

function allocateUniqueTemplateId(
  baseTemplateId: string,
  existingIds: ReadonlySet<string>,
): string {
  if (!existingIds.has(baseTemplateId)) {
    return baseTemplateId;
  }
  for (let suffixIndex = 2; ; suffixIndex += 1) {
    const suffix = `-${String(suffixIndex)}`;
    const prefix = baseTemplateId.slice(0, TEMPLATE_ID_MAX_LENGTH - suffix.length);
    const candidate = `${prefix}${suffix}`;
    if (!existingIds.has(candidate)) {
      return candidate;
    }
  }
}

function resolveCabinTemplateForOrder(
  fleet: Readonly<FleetState>,
  ownerId: string,
  model: Readonly<AircraftModelSeed>,
  requestedTemplateId: string | null | undefined,
): TemplateBindingResult {
  switch (model.role) {
    case 'freighter': {
      if (requestedTemplateId !== undefined && requestedTemplateId !== null) {
        return {
          ok: false,
          message: 'Dedicated freighter models do not support passenger cabin layouts.',
        };
      }
      return {
        ok: true,
        cabinTemplateId: null,
        cabinTemplates: fleet.cabinTemplates,
      };
    }
    case 'passenger':
    case 'combi': {
      if (requestedTemplateId !== undefined && requestedTemplateId !== null) {
        const matched = fleet.cabinTemplates.find(
          (template) =>
            template.templateId === requestedTemplateId &&
            template.airlineId === ownerId &&
            template.modelId === model.id,
        );
        if (matched === undefined) {
          return {
            ok: false,
            message: `Cabin template '${requestedTemplateId}' was not found for ${model.name}.`,
          };
        }
        const validation = calculateCabinLayout(model, matched.sections);
        if (!validation.ok) {
          return {
            ok: false,
            message: validation.message,
          };
        }
        return {
          ok: true,
          cabinTemplateId: matched.templateId,
          cabinTemplates: fleet.cabinTemplates,
        };
      }

      const candidates = fleet.cabinTemplates
        .filter((template) => template.airlineId === ownerId && template.modelId === model.id)
        .sort((a, b) => compareUtf16(a.templateId, b.templateId));

      for (const candidate of candidates) {
        if (calculateCabinLayout(model, candidate.sections).ok) {
          return {
            ok: true,
            cabinTemplateId: candidate.templateId,
            cabinTemplates: fleet.cabinTemplates,
          };
        }
      }

      const defaultTemplate = buildDefaultCabinTemplate(ownerId, model);
      if (defaultTemplate === null) {
        return {
          ok: false,
          message: `No valid default cabin layout is available for ${model.name}.`,
        };
      }

      const existingIds = new Set(fleet.cabinTemplates.map((template) => template.templateId));
      const uniqueTemplateId = allocateUniqueTemplateId(defaultTemplate.templateId, existingIds);
      const nextTemplate: CabinTemplate =
        uniqueTemplateId === defaultTemplate.templateId
          ? defaultTemplate
          : { ...defaultTemplate, templateId: uniqueTemplateId };

      return {
        ok: true,
        cabinTemplateId: nextTemplate.templateId,
        cabinTemplates: [...fleet.cabinTemplates, nextTemplate],
      };
    }
  }
}

export function placeAircraftOrder(
  fleet: Readonly<FleetState>,
  request: Readonly<PlaceAircraftOrderRequest>,
): PlaceAircraftOrderResult {
  const { model, ownerId } = request;

  if (!ENTITY_ID_PATTERN.test(ownerId) || FORBIDDEN_RECORD_KEYS.includes(ownerId)) {
    return {
      ok: false,
      message: 'Invalid airline identifier for aircraft order.',
    };
  }

  if (!ENTITY_ID_PATTERN.test(model.id) || FORBIDDEN_RECORD_KEYS.includes(model.id)) {
    return {
      ok: false,
      message: 'Invalid aircraft model identifier for order.',
    };
  }

  if (
    request.homeBaseAirportId !== undefined &&
    request.homeBaseAirportId !== null &&
    (!ENTITY_ID_PATTERN.test(request.homeBaseAirportId) ||
      FORBIDDEN_RECORD_KEYS.includes(request.homeBaseAirportId))
  ) {
    return {
      ok: false,
      message: 'Invalid home base airport identifier for aircraft order.',
    };
  }

  if (!Number.isSafeInteger(request.startYear) || !Number.isSafeInteger(request.startMonthIndex)) {
    return {
      ok: false,
      message: 'Invalid calendar date for aircraft order.',
    };
  }

  const normalizedTurn = normalizeTurn(request.currentTurn);
  const totalMonths = request.startYear * 12 + request.startMonthIndex + normalizedTurn;
  if (!Number.isSafeInteger(totalMonths)) {
    return {
      ok: false,
      message: 'Invalid calendar date for aircraft order.',
    };
  }
  const currentYear = Math.floor(totalMonths / 12);

  if (currentYear < model.launchYear) {
    return {
      ok: false,
      message: `Not yet available — launches in ${String(model.launchYear)}.`,
    };
  }

  if (model.endOfProductionYear !== null && currentYear > model.endOfProductionYear) {
    return {
      ok: false,
      message: `${model.name} is no longer in production (ended in ${String(model.endOfProductionYear)}).`,
    };
  }

  if (
    request.availableCash !== undefined &&
    (!Number.isFinite(request.availableCash) || request.availableCash < model.listPrice)
  ) {
    return {
      ok: false,
      message: `Insufficient funds to order ${model.name}.`,
    };
  }

  const remainingCash =
    request.availableCash !== undefined ? request.availableCash - model.listPrice : null;

  const templateResult = resolveCabinTemplateForOrder(
    fleet,
    ownerId,
    model,
    request.cabinTemplateId,
  );
  if (!templateResult.ok) {
    return templateResult;
  }

  if (!Number.isFinite(model.baseLeadTurns) || model.baseLeadTurns < 0) {
    return {
      ok: false,
      message: `Production lead time for ${model.name} is invalid.`,
    };
  }

  if (!Number.isFinite(model.monthlyProductionRate) || model.monthlyProductionRate <= 0) {
    return {
      ok: false,
      message: `Production rate for ${model.name} is invalid.`,
    };
  }

  const queuedUnits = readQueuedUnits(fleet.manufacturerBacklog, model.id);
  const deliveryTurn =
    normalizedTurn + model.baseLeadTurns + Math.floor(queuedUnits / model.monthlyProductionRate);
  if (!Number.isSafeInteger(deliveryTurn)) {
    return {
      ok: false,
      message: `Estimated delivery schedule for ${model.name} is invalid.`,
    };
  }

  const nextBacklog: Readonly<Record<string, ManufacturerBacklogState>> = {
    ...fleet.manufacturerBacklog,
    [model.id]: { queuedUnits: queuedUnits + 1 },
  };

  const airframeId = `af-${String(fleet.nextAirframeSeq).padStart(AIRFRAME_ID_PAD_LENGTH, '0')}`;
  const airframe: AirframeInstance = {
    airframeId,
    modelId: model.id,
    ownerId,
    ownershipType: 'owned',
    status: 'on_order',
    orderTurn: normalizedTurn,
    deliveryTurn,
    ageTurns: 0,
    flightHours: 0,
    condition: 1,
    cabinTemplateId: templateResult.cabinTemplateId,
    homeBaseAirportId: request.homeBaseAirportId ?? null,
  };

  const nextFleet: FleetState = {
    nextAirframeSeq: fleet.nextAirframeSeq + 1,
    nextRouteSeq: fleet.nextRouteSeq,
    airframes: [...fleet.airframes, airframe],
    cabinTemplates: templateResult.cabinTemplates,
    manufacturerBacklog: nextBacklog,
    routeAssignments: fleet.routeAssignments,
  };

  const deliveryLabel = formatTurnLabel(request.startYear, request.startMonthIndex, deliveryTurn);

  return {
    ok: true,
    fleet: nextFleet,
    airframe,
    purchaseCost: model.listPrice,
    remainingCash,
    message: `Order confirmed for ${model.name}. Estimated delivery: ${deliveryLabel}.`,
  };
}
