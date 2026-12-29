import { createMemo, For, Show, type JSX } from 'solid-js';
import type { PassengerSegment } from '@/engine';
import type {
  AirportNodeVM,
  GlobeFilters,
  GlobeViewModel,
  RouteArcVM,
  SelectionEntity,
} from '@/renderer/types';
import { isRouteVisible, resolveRouteSlice } from '@/renderer/viewModel';
import {
  formatCabinLabel,
  formatCurrency,
  formatDistanceKm,
  formatInteger,
  formatPercent,
  formatSegmentLabel,
} from '@/ui/formatters';
import { HIDDEN_BY_FILTERS_NOTICE, PURE_AIRSIDE_HUB_NOTICE } from '@/ui/hudCopy';

const SEGMENT_KEYS: readonly PassengerSegment[] = ['budget', 'leisure', 'business', 'first'];

export interface InspectorDrawerProps {
  viewModel: GlobeViewModel;
  filters: GlobeFilters;
  selected: SelectionEntity | null;
  onSelect: (entity: SelectionEntity | null) => void;
  onFocusAirport: (airport: AirportNodeVM) => void;
  onFocusRoute: (route: RouteArcVM) => void;
}

export function InspectorDrawer(props: InspectorDrawerProps): JSX.Element {
  const selectedAirport = createMemo<AirportNodeVM | null>(() => {
    const entity = props.selected;
    if (entity === null || entity.type !== 'airport') {
      return null;
    }
    return props.viewModel.airportsById[entity.id] ?? null;
  });

  const selectedRoute = createMemo<RouteArcVM | null>(() => {
    const entity = props.selected;
    if (entity === null || entity.type !== 'route') {
      return null;
    }
    return props.viewModel.routesById[entity.id] ?? null;
  });

  const servedRoutes = createMemo<readonly RouteArcVM[]>(() => {
    const airport = selectedAirport();
    if (airport === null) {
      return [];
    }
    return props.viewModel.routes.filter(
      (route) => route.originAirportId === airport.id || route.destinationAirportId === airport.id,
    );
  });

  const activeRouteSlice = createMemo(() => {
    const route = selectedRoute();
    if (route === null) {
      return null;
    }
    return resolveRouteSlice(route, props.filters.cabinClass);
  });

  const routeIsHidden = createMemo(() => {
    const route = selectedRoute();
    if (route === null) {
      return false;
    }
    return !isRouteVisible(route, props.filters);
  });

  return (
    <Show when={selectedAirport() !== null || selectedRoute() !== null}>
      <aside
        data-testid="inspector-drawer"
        role="complementary"
        aria-label="Inspector"
        class="hud-scrollbar pointer-events-auto z-10 max-h-full w-[min(21rem,calc(100vw-1rem))] overflow-y-auto rounded-xl border border-slate-700/80 bg-slate-950/94 p-3.5 text-xs text-slate-100 shadow-2xl backdrop-blur-md"
      >
        <Show when={selectedAirport()}>
          {(airport) => (
            <div class="space-y-3">
              <div class="flex items-start justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span class="rounded bg-sky-400/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-300">
                      {airport().id}
                    </span>
                    <span class="text-[10px] font-medium tracking-wide text-slate-400 uppercase">
                      Airport
                    </span>
                  </div>
                  <h2 class="mt-1 text-sm font-semibold text-white">{airport().name}</h2>
                  <p class="text-[11px] text-slate-400">
                    {airport().city}
                    <Show when={airport().countryCode.length > 0}>
                      <span> · {airport().countryCode}</span>
                    </Show>
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      props.onFocusAirport(airport());
                    }}
                    class="cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
                  >
                    Focus
                  </button>
                  <button
                    type="button"
                    aria-label="Close inspector"
                    onClick={() => {
                      props.onSelect(null);
                    }}
                    class="cursor-pointer rounded-md px-1.5 py-1 text-xs font-semibold text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
                  >
                    ×
                  </button>
                </div>
              </div>

              <dl class="grid grid-cols-3 gap-2">
                <div class="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                  <dt class="text-[10px] text-slate-400 uppercase">Boarded</dt>
                  <dd class="mt-0.5 font-mono font-semibold text-sky-300 tabular-nums">
                    {formatInteger(airport().boardedTotal)}
                  </dd>
                </div>
                <div class="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                  <dt class="text-[10px] text-slate-400 uppercase">Spilled</dt>
                  <dd
                    class={`mt-0.5 font-mono font-semibold tabular-nums ${
                      airport().spilledTotal > 0 ? 'text-rose-300' : 'text-slate-200'
                    }`}
                  >
                    {formatInteger(airport().spilledTotal)}
                  </dd>
                </div>
                <div class="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                  <dt class="text-[10px] text-slate-400 uppercase">Routes</dt>
                  <dd class="mt-0.5 font-mono font-semibold text-white tabular-nums">
                    {formatInteger(airport().routeCount)}
                  </dd>
                </div>
              </dl>

              <section>
                <h3 class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  Ground Catchments
                </h3>
                <Show
                  when={!airport().isPureAirsideHub}
                  fallback={
                    <p
                      data-testid="pure-airside-hub-notice"
                      class="mt-1.5 rounded-lg border border-purple-400/35 bg-purple-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-purple-100"
                    >
                      {PURE_AIRSIDE_HUB_NOTICE}
                    </p>
                  }
                >
                  <div class="mt-1.5 space-y-2.5">
                    <For each={airport().regionIds}>
                      {(regionId) => {
                        const region = () => props.viewModel.regionsById[regionId];
                        const siblings = () =>
                          (region()?.airportIds ?? []).filter((id) => id !== airport().id);
                        const filteredAirlines = () => {
                          const list = region()?.airlines ?? [];
                          if (props.filters.airlineId === 'ALL') {
                            return list;
                          }
                          return list.filter(
                            (entry) => entry.airlineId === props.filters.airlineId,
                          );
                        };
                        return (
                          <Show when={region()}>
                            {(currentRegion) => (
                              <div class="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
                                <div class="flex items-center justify-between gap-2">
                                  <p class="font-semibold text-slate-100">{currentRegion().name}</p>
                                  <span class="font-mono text-[10px] text-slate-400">
                                    {currentRegion().countryCode}
                                  </span>
                                </div>

                                <Show when={siblings().length > 0}>
                                  <div class="mt-2 flex flex-wrap items-center gap-1">
                                    <span class="text-[10px] text-slate-400">Siblings:</span>
                                    <For each={siblings()}>
                                      {(siblingId) => (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const node = props.viewModel.airportsById[siblingId];
                                            props.onSelect({ type: 'airport', id: siblingId });
                                            if (node !== undefined) {
                                              props.onFocusAirport(node);
                                            }
                                          }}
                                          class="cursor-pointer rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300 transition-colors hover:border-sky-400/50 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300"
                                        >
                                          {siblingId}
                                        </button>
                                      )}
                                    </For>
                                  </div>
                                </Show>

                                <Show
                                  when={filteredAirlines().length > 0}
                                  fallback={
                                    <p class="mt-2 text-[11px] text-slate-400">
                                      No carrier share rows for the current filter.
                                    </p>
                                  }
                                >
                                  <ul class="mt-2 space-y-1">
                                    <For each={filteredAirlines()}>
                                      {(entry) => (
                                        <li class="flex items-center justify-between gap-2 text-[11px]">
                                          <span class="truncate text-slate-200">
                                            {props.viewModel.airlinesById[entry.airlineId]?.name ??
                                              entry.airlineId}
                                          </span>
                                          <span class="shrink-0 font-mono text-slate-300 tabular-nums">
                                            {formatInteger(entry.originPassengersBoarded)} ·{' '}
                                            {formatPercent(entry.marketShare)}
                                          </span>
                                        </li>
                                      )}
                                    </For>
                                  </ul>
                                </Show>
                              </div>
                            )}
                          </Show>
                        );
                      }}
                    </For>
                  </div>
                </Show>
              </section>

              <section>
                <h3 class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  Served Routes ({servedRoutes().length})
                </h3>
                <ul class="mt-1.5 space-y-1">
                  <For each={servedRoutes()}>
                    {(route) => (
                      <li>
                        <button
                          type="button"
                          onClick={() => {
                            props.onSelect({ type: 'route', id: route.id });
                          }}
                          class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 text-left transition-colors hover:border-sky-400/40 hover:bg-slate-800/80 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300"
                        >
                          <span class="min-w-0">
                            <span class="font-mono font-semibold text-white">
                              {route.originAirportId} → {route.destinationAirportId}
                            </span>
                            <span class="block truncate text-[10px] text-slate-400">
                              {route.airlineName}
                            </span>
                          </span>
                          <span class="shrink-0 font-mono text-[11px] text-sky-300 tabular-nums">
                            {formatPercent(route.loadFactor)}
                          </span>
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </section>
            </div>
          )}
        </Show>

        <Show when={selectedRoute()}>
          {(route) => (
            <div class="space-y-3">
              <div class="flex items-start justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div class="min-w-0">
                  <span class="text-[10px] font-medium tracking-wide text-slate-400 uppercase">
                    Route · {formatCabinLabel(props.filters.cabinClass)}
                  </span>
                  <h2 class="mt-0.5 font-mono text-sm font-bold text-white">
                    {route().originAirportId} → {route().destinationAirportId}
                  </h2>
                  <p class="text-[11px] text-slate-400">
                    {route().airlineName} · {formatDistanceKm(route().distanceKm)}
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      props.onFocusRoute(route());
                    }}
                    class="cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
                  >
                    Focus
                  </button>
                  <button
                    type="button"
                    aria-label="Close inspector"
                    onClick={() => {
                      props.onSelect(null);
                    }}
                    class="cursor-pointer rounded-md px-1.5 py-1 text-xs font-semibold text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
                  >
                    ×
                  </button>
                </div>
              </div>

              <Show when={routeIsHidden()}>
                <p
                  data-testid="inspector-hidden-notice"
                  class="rounded-lg border border-amber-400/40 bg-amber-500/12 px-2.5 py-2 text-[11px] font-medium text-amber-100"
                >
                  {HIDDEN_BY_FILTERS_NOTICE}
                </p>
              </Show>

              <div class="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const node = props.viewModel.airportsById[route().originAirportId];
                    props.onSelect({ type: 'airport', id: route().originAirportId });
                    if (node !== undefined) {
                      props.onFocusAirport(node);
                    }
                  }}
                  class="cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] font-semibold text-sky-300 transition-colors hover:border-sky-400/50 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300"
                >
                  Origin: {route().originAirportId}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const node = props.viewModel.airportsById[route().destinationAirportId];
                    props.onSelect({ type: 'airport', id: route().destinationAirportId });
                    if (node !== undefined) {
                      props.onFocusAirport(node);
                    }
                  }}
                  class="cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] font-semibold text-sky-300 transition-colors hover:border-sky-400/50 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300"
                >
                  Dest: {route().destinationAirportId}
                </button>
              </div>

              <Show
                when={activeRouteSlice()}
                fallback={
                  <p class="rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-2 text-[11px] text-slate-300">
                    This route does not offer the selected cabin class.
                  </p>
                }
              >
                {(slice) => (
                  <div class="space-y-2.5">
                    <dl class="grid grid-cols-2 gap-2">
                      <div class="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                        <dt class="text-[10px] text-slate-400 uppercase">Seats Offered</dt>
                        <dd class="mt-0.5 font-mono font-semibold text-white tabular-nums">
                          {formatInteger(slice().seatsOffered)}
                        </dd>
                      </div>
                      <div class="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                        <dt class="text-[10px] text-slate-400 uppercase">Boarded</dt>
                        <dd class="mt-0.5 font-mono font-semibold text-sky-300 tabular-nums">
                          {formatInteger(slice().passengersBoarded)}
                        </dd>
                      </div>
                      <div class="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                        <dt class="text-[10px] text-slate-400 uppercase">Load Factor</dt>
                        <dd class="mt-0.5 font-mono font-semibold text-white tabular-nums">
                          {formatPercent(slice().loadFactor)}
                        </dd>
                      </div>
                      <div class="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                        <dt class="text-[10px] text-slate-400 uppercase">Revenue</dt>
                        <dd class="mt-0.5 font-mono font-semibold text-emerald-300 tabular-nums">
                          {formatCurrency(slice().revenue)}
                        </dd>
                      </div>
                      <div class="col-span-2 rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                        <dt class="text-[10px] text-slate-400 uppercase">Spilled Demand</dt>
                        <dd
                          class={`mt-0.5 font-mono font-semibold tabular-nums ${
                            slice().spilledDemand > 0 ? 'text-rose-300' : 'text-slate-200'
                          }`}
                        >
                          {formatInteger(slice().spilledDemand)}
                        </dd>
                      </div>
                    </dl>

                    <div class="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
                      <h3 class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                        Passenger Mix
                      </h3>
                      <div class="mt-1.5 grid grid-cols-2 gap-1.5 text-[11px]">
                        <p class="text-slate-300">
                          Local:{' '}
                          <span class="font-mono font-semibold text-white tabular-nums">
                            {formatInteger(slice().localPassengers)}
                          </span>
                        </p>
                        <p class="text-slate-300">
                          Connecting:{' '}
                          <span class="font-mono font-semibold text-white tabular-nums">
                            {formatInteger(slice().connectingPassengers)}
                          </span>
                        </p>
                        <p class="text-slate-300">
                          Round-Trip:{' '}
                          <span class="font-mono font-semibold text-white tabular-nums">
                            {formatInteger(slice().roundTripPassengers)}
                          </span>
                        </p>
                        <p class="text-slate-300">
                          One-Way:{' '}
                          <span class="font-mono font-semibold text-white tabular-nums">
                            {formatInteger(slice().oneWayPassengers)}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div class="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
                      <h3 class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                        By Segment
                      </h3>
                      <ul class="mt-1.5 space-y-1">
                        <For each={SEGMENT_KEYS}>
                          {(segment) => (
                            <li class="flex items-center justify-between text-[11px]">
                              <span class="text-slate-300">{formatSegmentLabel(segment)}</span>
                              <span class="font-mono font-semibold text-white tabular-nums">
                                {formatInteger(slice().passengersBySegment[segment])}
                              </span>
                            </li>
                          )}
                        </For>
                      </ul>
                    </div>
                  </div>
                )}
              </Show>
            </div>
          )}
        </Show>
      </aside>
    </Show>
  );
}
