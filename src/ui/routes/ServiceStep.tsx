import { createMemo, For, Show, type JSX } from 'solid-js';
import {
  computeMaxWeeklyRouteFrequency,
  estimateRoute,
  ONBOARD_SERVICE_ITEMS,
  resolveServiceMode,
  weeklyFrequencyToPerTurn,
  type CabinClass,
  type OnboardServiceItem,
  type RouteAssignment,
  type RouteServiceMode,
  type ServiceAvailability,
  type OnboardServiceProfile,
  type SimulationState,
  type ResolvedWorld,
  type DemandSnapshot,
} from '@/engine';
import { formatCurrency, formatDecimal } from '@/ui/formatters';

export interface ServiceDraft {
  readonly weeklyFrequency: string;
  readonly fares: Readonly<Partial<Record<CabinClass, string>>>;
  readonly cargoRatePerTon: string;
  readonly serviceByCabin: Readonly<
    Partial<
      Record<CabinClass, Readonly<Partial<Record<OnboardServiceItem, 'free' | 'unavailable'>>>>
    >
  >;
}

interface ServiceStepProps {
  readonly state: SimulationState;
  readonly world: ResolvedWorld;
  readonly snapshot: DemandSnapshot;
  readonly airframeId: string;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly editing?: RouteAssignment | undefined;
  readonly draft: ServiceDraft | null;
  readonly onDraftChange: (draft: ServiceDraft) => void;
  readonly onBack: () => void;
  readonly onConfirm: (assignment: RouteAssignment) => void;
}

const SERVICE_LABELS: Readonly<Record<OnboardServiceItem, string>> = {
  light_snack: 'Light snack',
  hot_meal: 'Hot meal',
  non_alcoholic_beverages: 'Nonalcoholic beverages',
  alcoholic_beverages: 'Alcoholic beverages',
  headphones: 'Headphones',
  blanket_and_pillow: 'Blanket and pillow',
  amenity_kit: 'Amenity kit',
};

function initialDraft(cabins: readonly CabinClass[]): ServiceDraft {
  return {
    weeklyFrequency: '1',
    fares: Object.fromEntries(cabins.map((cabin) => [cabin, ''])),
    cargoRatePerTon: '',
    serviceByCabin: Object.fromEntries(
      cabins.map((cabin) => [
        cabin,
        Object.fromEntries(ONBOARD_SERVICE_ITEMS.map((item) => [item, 'unavailable'])),
      ]),
    ),
  };
}

function assignmentDraft(assignment: RouteAssignment, cabins: readonly CabinClass[]): ServiceDraft {
  return {
    weeklyFrequency: String(assignment.frequencyPerTurn / 4),
    fares: Object.fromEntries(
      cabins.map((cabin) => [cabin, String(assignment.fares[cabin] ?? '')]),
    ),
    cargoRatePerTon: assignment.cargoRatePerTon === null ? '' : String(assignment.cargoRatePerTon),
    serviceByCabin: Object.fromEntries(
      cabins.map((cabin) => [cabin, assignment.serviceByCabin[cabin] ?? {}]),
    ),
  };
}

function rangeLabel(
  low: number,
  center: number,
  high: number,
  format: (value: number) => string,
): string {
  return `${format(low)}–${format(center)}–${format(high)}`;
}

function serviceProfile(
  profile: Readonly<Partial<Record<OnboardServiceItem, ServiceAvailability>>> | undefined,
): OnboardServiceProfile {
  return {
    light_snack: profile?.light_snack ?? 'unavailable',
    hot_meal: profile?.hot_meal ?? 'unavailable',
    non_alcoholic_beverages: profile?.non_alcoholic_beverages ?? 'unavailable',
    alcoholic_beverages: profile?.alcoholic_beverages ?? 'unavailable',
    headphones: profile?.headphones ?? 'unavailable',
    blanket_and_pillow: profile?.blanket_and_pillow ?? 'unavailable',
    amenity_kit: profile?.amenity_kit ?? 'unavailable',
  };
}

export function ServiceStep(props: ServiceStepProps): JSX.Element {
  const airframe = () =>
    props.state.fleet.airframes.find((item) => item.airframeId === props.airframeId);
  const model = () => {
    const selected = airframe();
    return selected === undefined ? undefined : props.world.aircraftModelsById[selected.modelId];
  };
  const cabins = createMemo(() => {
    const selected = airframe();
    if (selected?.cabinTemplateId === null || selected === undefined) return [];
    const template = props.state.fleet.cabinTemplates.find(
      (item) => item.templateId === selected.cabinTemplateId && item.airlineId === selected.ownerId,
    );
    return [...new Set(template?.sections.map((section) => section.cabin) ?? [])];
  });
  const mode = (): RouteServiceMode =>
    props.editing?.serviceMode ??
    (model() === undefined ? 'both' : resolveServiceMode(model()?.role ?? 'passenger'));
  const initial = createMemo(() =>
    props.editing === undefined ? initialDraft(cabins()) : assignmentDraft(props.editing, cabins()),
  );
  const draft = createMemo(() => props.draft ?? initial());
  const maxWeekly = createMemo(() =>
    computeMaxWeeklyRouteFrequency(
      props.state.fleet,
      props.airframeId,
      props.originAirportId,
      props.destinationAirportId,
      props.editing?.directionMode ?? 'round_trip',
      props.world,
      props.editing?.assignmentId,
    ),
  );
  const weekly = createMemo(() => Number(draft().weeklyFrequency));
  const frequencyPerTurn = createMemo(() => {
    if (props.editing !== undefined && draft().weeklyFrequency === initial().weeklyFrequency) {
      return props.editing.frequencyPerTurn;
    }
    return weeklyFrequencyToPerTurn(weekly());
  });
  const fares = createMemo(() =>
    Object.fromEntries(cabins().map((cabin) => [cabin, Number(draft().fares[cabin] ?? '')])),
  );
  const valid = createMemo(() => {
    const current = draft();
    const unchangedFrequency =
      props.editing !== undefined && current.weeklyFrequency === initial().weeklyFrequency;
    const pausedFrequencyChange = props.editing?.status === 'paused' && !unchangedFrequency;
    return (
      (unchangedFrequency || (Number.isSafeInteger(weekly()) && weekly() > 0)) &&
      (unchangedFrequency || pausedFrequencyChange || weekly() <= maxWeekly()) &&
      (mode() === 'cargo' ||
        cabins().every(
          (cabin) => Number.isSafeInteger(fares()[cabin]) && (fares()[cabin] ?? 0) > 0,
        )) &&
      (mode() === 'passenger' ||
        (Number.isSafeInteger(Number(current.cargoRatePerTon)) &&
          Number(current.cargoRatePerTon) > 0))
    );
  });
  const assignment = createMemo<RouteAssignment | null>(() => {
    if (!valid() || frequencyPerTurn() === null) return null;
    const current = draft();
    const serviceByCabin: Partial<Record<CabinClass, OnboardServiceProfile>> = {
      ...props.editing?.serviceByCabin,
    };
    for (const cabin of cabins()) {
      const profile = serviceProfile(current.serviceByCabin[cabin]);
      const originalProfile = props.editing?.serviceByCabin[cabin];
      const changed =
        props.editing === undefined ||
        ONBOARD_SERVICE_ITEMS.some(
          (item) => profile[item] !== (originalProfile?.[item] ?? 'unavailable'),
        );
      if (changed) serviceByCabin[cabin] = profile;
    }
    const fareValues = Object.fromEntries(
      Object.entries(fares()).filter(([, fare]) => Number.isSafeInteger(fare) && fare > 0),
    );
    return {
      ...props.editing,
      assignmentId: 'draft-route',
      airframeId: props.airframeId,
      airlineId: props.world.playerAirlineId,
      originAirportId: props.originAirportId,
      destinationAirportId: props.destinationAirportId,
      directionMode: props.editing?.directionMode ?? 'round_trip',
      status: props.editing?.status ?? 'active',
      serviceMode: mode(),
      frequencyPerTurn: frequencyPerTurn() ?? 0,
      fares: mode() === 'cargo' ? {} : { ...props.editing?.fares, ...fareValues },
      cargoRatePerTon: mode() === 'passenger' ? null : Number(current.cargoRatePerTon),
      serviceByCabin,
      groundQuality: props.editing?.groundQuality ?? 0.7,
    };
  });
  const estimate = createMemo(() => {
    const current = assignment();
    return current === null
      ? null
      : estimateRoute(props.state.fleet, current, props.snapshot, props.world);
  });

  const update = (next: ServiceDraft): void => {
    props.onDraftChange(next);
  };

  return (
    <section data-testid="route-service-step" class="mx-auto max-w-4xl space-y-4">
      <div>
        <p class="text-xs font-semibold tracking-wide text-sky-300 uppercase">
          Route setup · Service
        </p>
        <h3 tabindex="-1" class="mt-1 text-lg font-semibold text-white">
          Configure service
        </h3>
        <p class="mt-1 text-sm text-slate-300">
          {props.originAirportId}–{props.destinationAirportId} · {props.airframeId} ·{' '}
          {props.editing?.directionMode === 'one_way' ? 'One way' : 'Round trip'}
        </p>
      </div>
      <label class="grid max-w-sm gap-1 text-sm text-slate-200">
        {props.editing?.directionMode === 'one_way' ? 'Weekly departures' : 'Weekly rotations'}
        <Show when={props.editing?.status !== 'paused'}>
          <span class="text-xs text-slate-400">Maximum: {maxWeekly()}</span>
        </Show>
        <input
          aria-label={
            props.editing?.directionMode === 'one_way' ? 'Weekly departures' : 'Weekly rotations'
          }
          type="number"
          min="1"
          max={props.editing?.status === 'paused' ? undefined : maxWeekly()}
          step={props.editing === undefined ? '1' : 'any'}
          value={draft().weeklyFrequency}
          onInput={(event) => {
            update({ ...draft(), weeklyFrequency: event.currentTarget.value });
          }}
          class="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white"
        />
      </label>
      <Show when={props.editing?.status === 'paused'}>
        <p class="text-xs text-amber-200">Aircraft capacity is checked when this route resumes.</p>
      </Show>
      <Show when={mode() !== 'cargo'}>
        <div class="grid gap-3 sm:grid-cols-2">
          <For each={cabins()}>
            {(cabin) => (
              <fieldset class="rounded-xl border border-slate-700 p-3">
                <legend class="px-1 text-sm font-semibold text-white">
                  {cabin.replace('_', ' ')}
                </legend>
                <label class="grid gap-1 text-xs text-slate-300">
                  Fare per seat
                  <input
                    aria-label={`${cabin} fare`}
                    type="number"
                    min="1"
                    step="1"
                    value={draft().fares[cabin] ?? ''}
                    onInput={(event) => {
                      update({
                        ...draft(),
                        fares: { ...draft().fares, [cabin]: event.currentTarget.value },
                      });
                    }}
                    class="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white"
                  />
                </label>
                <div class="mt-3 grid gap-2">
                  <For each={ONBOARD_SERVICE_ITEMS}>
                    {(item) => (
                      <label class="flex items-center justify-between gap-2 text-xs text-slate-300">
                        {SERVICE_LABELS[item]}
                        <select
                          aria-label={`${cabin} ${SERVICE_LABELS[item]}`}
                          value={draft().serviceByCabin[cabin]?.[item] ?? 'unavailable'}
                          onChange={(event) => {
                            const availability: ServiceAvailability =
                              event.currentTarget.value === 'free' ? 'free' : 'unavailable';
                            update({
                              ...draft(),
                              serviceByCabin: {
                                ...draft().serviceByCabin,
                                [cabin]: { ...draft().serviceByCabin[cabin], [item]: availability },
                              },
                            });
                          }}
                          class="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-white"
                        >
                          <option value="unavailable">Unavailable</option>
                          <option value="free">Free</option>
                        </select>
                      </label>
                    )}
                  </For>
                </div>
              </fieldset>
            )}
          </For>
        </div>
      </Show>
      <Show when={mode() !== 'passenger'}>
        <label class="grid max-w-sm gap-1 text-sm text-slate-200">
          Cargo rate per ton
          <input
            aria-label="Cargo rate per ton"
            type="number"
            min="1"
            step="1"
            value={draft().cargoRatePerTon}
            onInput={(event) => {
              update({ ...draft(), cargoRatePerTon: event.currentTarget.value });
            }}
            class="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white"
          />
        </label>
      </Show>
      <Show when={maxWeekly() === 0}>
        <p class="text-sm text-amber-200">
          This aircraft has no remaining time for the selected route.
        </p>
      </Show>
      <Show when={estimate()}>
        {(result) => (
          <section
            aria-label="Per-turn estimate"
            class="rounded-xl border border-sky-400/30 bg-sky-400/5 p-3 text-sm text-slate-200"
          >
            <h4 class="font-semibold text-white">Estimated per-turn results</h4>
            <Show when={result().passengers}>
              <p>
                Passengers:{' '}
                {rangeLabel(
                  result().passengers?.low ?? 0,
                  result().passengers?.center ?? 0,
                  result().passengers?.high ?? 0,
                  formatDecimal,
                )}
              </p>
            </Show>
            <Show when={result().load}>
              <p>
                Load:{' '}
                {rangeLabel(
                  (result().load?.low ?? 0) * 100,
                  (result().load?.center ?? 0) * 100,
                  (result().load?.high ?? 0) * 100,
                  (value) => `${formatDecimal(value)}%`,
                )}
              </p>
            </Show>
            <Show when={model()?.role === 'freighter' || model()?.role === 'combi'}>
              <p>
                Cargo tons:{' '}
                {rangeLabel(
                  result().cargoTons.low,
                  result().cargoTons.center,
                  result().cargoTons.high,
                  formatDecimal,
                )}
              </p>
            </Show>
            <p>
              Revenue:{' '}
              {rangeLabel(
                result().revenue.low,
                result().revenue.center,
                result().revenue.high,
                formatCurrency,
              )}
            </p>
            <p>
              Service cost:{' '}
              {rangeLabel(
                result().serviceCost.low,
                result().serviceCost.center,
                result().serviceCost.high,
                formatCurrency,
              )}
            </p>
            <p>
              Gross contribution:{' '}
              {rangeLabel(
                result().grossContribution.low,
                result().grossContribution.center,
                result().grossContribution.high,
                formatCurrency,
              )}
            </p>
            <p class="mt-2 text-xs text-slate-400">
              Estimate assumes half-full cargo, no competition or price response, and excludes
              operating costs.
            </p>
          </section>
        )}
      </Show>
      <div class="flex justify-between">
        <button
          type="button"
          onClick={(event) => {
            const dialog = event.currentTarget.closest('[role="dialog"]');
            props.onBack();
            queueMicrotask(() => {
              dialog?.querySelector<HTMLElement>('[data-testid="route-aircraft-step"] h3')?.focus();
            });
          }}
          class="rounded-lg border border-slate-600 px-4 py-2 text-sm text-slate-200"
        >
          {props.editing === undefined ? 'Back to Aircraft' : 'Cancel Edit'}
        </button>
        <button
          type="button"
          disabled={!valid()}
          onClick={() => {
            const current = assignment();
            if (current !== null) props.onConfirm(current);
          }}
          class="rounded-lg bg-sky-400 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50"
        >
          {props.editing === undefined ? 'Confirm & Open Route' : 'Save Route'}
        </button>
      </div>
    </section>
  );
}
