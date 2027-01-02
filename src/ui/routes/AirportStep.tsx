import { createMemo, createSignal, For, Show, untrack, type JSX } from 'solid-js';
import {
  deriveAirportRouteStatistics,
  type DemandSnapshot,
  type ResolvedWorld,
  type SimulationState,
} from '@/engine';
import type { AirportNodeVM, GlobeViewModel } from '@/renderer/types';
import { formatInteger, formatPercent } from '@/ui/formatters';

interface AirportStepProps {
  readonly world: ResolvedWorld;
  readonly state: SimulationState;
  readonly viewModel: GlobeViewModel;
  readonly snapshot: DemandSnapshot;
  readonly settled: boolean;
  readonly onContinue: (originAirportId: string, destinationAirportId: string) => void;
  readonly initialOriginAirportId?: string;
  readonly initialDestinationAirportId?: string;
}

const MISSING = '—';

function airportLabel(airport: AirportNodeVM): string {
  return `${airport.id} · ${airport.name}`;
}

export function AirportStep(props: AirportStepProps): JSX.Element {
  const initialAirports = untrack(() =>
    [...props.viewModel.airports].sort((a, b) => a.id.localeCompare(b.id)),
  );
  const airports = createMemo(() =>
    [...props.viewModel.airports].sort((a, b) => a.id.localeCompare(b.id)),
  );
  const suggestedPair = createMemo(() =>
    ['GRU', 'GIG'].every((id) => airports().some((airport) => airport.id === id)),
  );
  const initialOrigin =
    initialAirports.find((airport) => airport.id === 'GRU') ?? initialAirports[0];
  const initialDestination =
    initialAirports.find((airport) => airport.id === 'GIG' && airport.id !== initialOrigin?.id) ??
    initialAirports.find((airport) => airport.id !== initialOrigin?.id);
  const requestedOriginId = initialAirports.some(
    (airport) => airport.id === props.initialOriginAirportId,
  )
    ? (props.initialOriginAirportId ?? '')
    : (initialOrigin?.id ?? '');
  const [originId, setOriginId] = createSignal(requestedOriginId);
  const requestedDestinationId =
    initialAirports.some((airport) => airport.id === props.initialDestinationAirportId) &&
    props.initialDestinationAirportId !== requestedOriginId
      ? (props.initialDestinationAirportId ?? '')
      : (initialAirports.find((airport) => airport.id === 'GIG' && airport.id !== requestedOriginId)
          ?.id ??
        initialAirports.find((airport) => airport.id !== requestedOriginId)?.id ??
        initialDestination?.id ??
        '');
  const [destinationId, setDestinationId] = createSignal(requestedDestinationId);
  const selectedOrigin = (): AirportNodeVM | undefined =>
    airports().find((airport) => airport.id === originId());
  const selectedDestination = (): AirportNodeVM | undefined =>
    airports().find((airport) => airport.id === destinationId());
  const validPair = (): boolean =>
    selectedOrigin() !== undefined &&
    selectedDestination() !== undefined &&
    originId() !== destinationId();
  const statistics = (airport: AirportNodeVM) =>
    deriveAirportRouteStatistics(props.state.fleet, airport.id, props.snapshot, props.world);
  const runwayLabel = (airport: AirportNodeVM): string => {
    const runway = props.world.airportsMeta[airport.id]?.maxRunwayFt;
    return runway == null
      ? 'Runway data unavailable'
      : `Longest runway ${formatInteger(runway)} ft`;
  };

  return (
    <section data-testid="route-airport-step" class="mx-auto max-w-4xl space-y-4">
      <div>
        <p class="text-xs font-semibold tracking-wide text-sky-300 uppercase">
          Route setup · Airports
        </p>
        <h3 class="mt-1 text-lg font-semibold text-white">Choose two airports</h3>
        <p class="mt-1 text-sm text-slate-300">
          Select distinct active airports for the new service.
        </p>
      </div>
      <Show when={suggestedPair()}>
        <p class="rounded-lg border border-sky-400/30 bg-sky-400/10 px-3 py-2 text-xs text-sky-100">
          Suggested first route: GRU–GIG.
        </p>
      </Show>
      <div class="grid gap-3 md:grid-cols-2">
        <For
          each={[
            {
              label: 'Origin',
              value: originId,
              update: (value: string) => {
                const previousOriginId = originId();
                if (destinationId() === value) setDestinationId(previousOriginId);
                setOriginId(value);
              },
            },
            { label: 'Destination', value: destinationId, update: setDestinationId },
          ]}
        >
          {(field) => (
            <label class="block rounded-xl border border-slate-700 bg-slate-900/70 p-3">
              <span class="mb-1.5 block text-xs font-semibold text-slate-300">{field.label}</span>
              <select
                aria-label={field.label}
                value={field.value()}
                onChange={(event) => {
                  field.update(event.currentTarget.value);
                }}
                class="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
              >
                <For each={airports()}>
                  {(airport) => (
                    <option
                      value={airport.id}
                      disabled={field.label === 'Destination' && airport.id === originId()}
                    >
                      {airportLabel(airport)}
                    </option>
                  )}
                </For>
              </select>
            </label>
          )}
        </For>
      </div>
      <Show when={selectedOrigin() && selectedDestination()}>
        <div class="grid gap-3 md:grid-cols-2">
          <For
            each={[selectedOrigin(), selectedDestination()].filter(
              (airport): airport is AirportNodeVM => airport !== undefined,
            )}
          >
            {(airport) => {
              const stats = createMemo(() => statistics(airport));
              return (
                <article
                  class="rounded-xl border border-slate-700 bg-slate-900/55 p-3"
                  aria-label={`${airport.id} airport statistics`}
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <h4 class="font-semibold text-white">{airportLabel(airport)}</h4>
                    <span
                      class={`text-[11px] ${props.world.airportsMeta[airport.id]?.maxRunwayFt == null ? 'text-amber-300' : 'text-emerald-300'}`}
                    >
                      {runwayLabel(airport)}
                    </span>
                  </div>
                  <p class="mt-1 text-[11px] text-slate-400">
                    {props.settled ? 'Last turn traffic' : 'Preview traffic'}
                  </p>
                  <dl class="mt-2 grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <dt class="text-slate-400">Player assignments</dt>
                      <dd class="mt-0.5 font-mono text-white">
                        {formatInteger(stats().totalAssignmentCount)}
                      </dd>
                    </div>
                    <div>
                      <dt class="text-slate-400">Boarded</dt>
                      <dd class="mt-0.5 font-mono text-white">
                        {formatInteger(airport.boardedTotal)}
                      </dd>
                    </div>
                    <div>
                      <dt class="text-slate-400">Spilled</dt>
                      <dd class="mt-0.5 font-mono text-white">
                        {formatInteger(airport.spilledTotal)}
                      </dd>
                    </div>
                  </dl>
                  <Show
                    when={stats().regions.length > 0}
                    fallback={
                      <p class="mt-3 text-xs text-slate-400">No ground catchment regions.</p>
                    }
                  >
                    <div class="mt-3 space-y-2">
                      <For each={stats().regions}>
                        {(region) => (
                          <div class="rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                            <h5 class="font-medium text-slate-200">
                              {props.world.regionsMeta[region.regionId]?.name ?? region.regionId}
                            </h5>
                            <dl class="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] sm:grid-cols-3">
                              <div>
                                <dt class="text-slate-400">Population</dt>
                                <dd>
                                  {region.population == null
                                    ? MISSING
                                    : formatInteger(region.population)}
                                </dd>
                              </div>
                              <div>
                                <dt class="text-slate-400">Outbound OD potential</dt>
                                <dd>
                                  {region.outboundPotential == null
                                    ? MISSING
                                    : formatInteger(region.outboundPotential)}
                                </dd>
                              </div>
                              <div>
                                <dt class="text-slate-400">Player awareness</dt>
                                <dd>
                                  {region.playerAwareness == null
                                    ? MISSING
                                    : formatPercent(region.playerAwareness)}
                                </dd>
                              </div>
                              <div>
                                <dt class="text-slate-400">Player reputation</dt>
                                <dd>
                                  {region.playerReputation == null
                                    ? MISSING
                                    : formatPercent(region.playerReputation)}
                                </dd>
                              </div>
                              <div>
                                <dt class="text-slate-400">Player market share</dt>
                                <dd>
                                  {region.playerMarketShare == null
                                    ? MISSING
                                    : formatPercent(region.playerMarketShare)}
                                </dd>
                              </div>
                            </dl>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </article>
              );
            }}
          </For>
        </div>
      </Show>
      <div class="flex justify-end">
        <button
          type="button"
          disabled={!validPair()}
          class="rounded-lg bg-sky-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-200"
          onClick={(event) => {
            if (validPair()) {
              const dialog = event.currentTarget.closest('[role="dialog"]');
              props.onContinue(originId(), destinationId());
              queueMicrotask(() => {
                dialog
                  ?.querySelector<HTMLElement>('[data-testid="route-aircraft-step"] h3')
                  ?.focus();
              });
            }
          }}
        >
          Continue to Aircraft
        </button>
      </div>
    </section>
  );
}
