import { createMemo, For, Show, type JSX } from 'solid-js';
import { CABIN_CLASSES, compareUtf16, type PassengerSegment } from '@/engine';
import type {
  AirportNodeVM,
  CabinSliceVM,
  GlobeFilters,
  GlobeViewModel,
  RouteCorridorVM,
  RouteLegVM,
  SelectionEntity,
} from '@/renderer/types';
import { isRouteVisible, resolveLegSlice, type RouteSliceMetrics } from '@/renderer/viewModel';
import {
  formatCabinLabel,
  formatCurrency,
  formatDistanceKm,
  formatInteger,
  formatPercent,
  formatSegmentLabel,
} from '@/ui/formatters';
import {
  HIDDEN_BY_FILTERS_NOTICE,
  NO_SERVICE_IN_CABIN_NOTICE,
  PURE_AIRSIDE_HUB_NOTICE,
} from '@/ui/hudCopy';

const SEGMENT_KEYS: readonly PassengerSegment[] = ['budget', 'leisure', 'business', 'first'];

interface ServedConnectionRow {
  readonly corridor: RouteCorridorVM;
  readonly partnerAirportId: string;
  readonly outboundLeg: RouteLegVM | null;
  readonly inboundLeg: RouteLegVM | null;
}

interface CorridorLegEntry {
  readonly leg: RouteLegVM;
  readonly slice: RouteSliceMetrics | null;
}

function getOrderedLegCabins(leg: RouteLegVM): readonly CabinSliceVM[] {
  const result: CabinSliceVM[] = [];
  for (const cabin of CABIN_CLASSES) {
    const slice = leg.cabins[cabin];
    if (slice !== undefined) {
      result.push(slice);
    }
  }
  return result;
}

function getStructuralCorridorHeading(corridor: RouteCorridorVM): string {
  if (corridor.forwardLeg !== null && corridor.reverseLeg !== null) {
    return `${corridor.minAirportId} ↔ ${corridor.maxAirportId}`;
  }
  const singleLeg = corridor.forwardLeg ?? corridor.reverseLeg;
  if (singleLeg !== null) {
    return `${singleLeg.originAirportId} → ${singleLeg.destinationAirportId}`;
  }
  return `${corridor.minAirportId} ↔ ${corridor.maxAirportId}`;
}

function isOneWayCorridor(corridor: RouteCorridorVM): boolean {
  return corridor.forwardLeg === null || corridor.reverseLeg === null;
}

function ConnectionLegSummary(props: { label: string; leg: RouteLegVM | null }): JSX.Element {
  return (
    <div class="min-w-0 rounded border border-slate-800/80 bg-slate-950/60 px-2 py-1">
      <p class="text-[9px] font-semibold tracking-wide text-slate-400 uppercase">{props.label}</p>
      <Show when={props.leg} fallback={<p class="font-mono text-[10px] text-slate-500">—</p>}>
        {(leg) => (
          <div class="font-mono text-[10px] leading-tight text-slate-200 tabular-nums">
            <p class="break-words">
              {formatInteger(leg().passengersBoarded)}/{formatInteger(leg().seatsOffered)} ·{' '}
              {formatPercent(leg().loadFactor)}
            </p>
            <Show when={leg().spilledDemand > 0}>
              <p class="text-[9px] text-rose-300">{formatInteger(leg().spilledDemand)} spill</p>
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
}

function CorridorLegCard(props: {
  leg: RouteLegVM;
  slice: RouteSliceMetrics;
  showPerCabin: boolean;
}): JSX.Element {
  const cabinSlices = createMemo(() => (props.showPerCabin ? getOrderedLegCabins(props.leg) : []));

  return (
    <div
      data-testid={`corridor-leg-${props.leg.originAirportId}-${props.leg.destinationAirportId}`}
      class="space-y-2.5 rounded-lg border border-slate-800 bg-slate-900/50 p-2.5"
    >
      <h3 class="font-mono text-xs font-semibold text-white">
        {props.leg.originAirportId} → {props.leg.destinationAirportId}
      </h3>

      <dl class="grid grid-cols-2 gap-2">
        <div class="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
          <dt class="text-[10px] text-slate-400 uppercase">Seats Offered</dt>
          <dd class="mt-0.5 font-mono font-semibold text-white tabular-nums">
            {formatInteger(props.slice.seatsOffered)}
          </dd>
        </div>
        <div class="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
          <dt class="text-[10px] text-slate-400 uppercase">Boarded</dt>
          <dd class="mt-0.5 font-mono font-semibold text-sky-300 tabular-nums">
            {formatInteger(props.slice.passengersBoarded)}
          </dd>
        </div>
        <div class="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
          <dt class="text-[10px] text-slate-400 uppercase">Load Factor</dt>
          <dd class="mt-0.5 font-mono font-semibold text-white tabular-nums">
            {formatPercent(props.slice.loadFactor)}
          </dd>
        </div>
        <div class="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
          <dt class="text-[10px] text-slate-400 uppercase">Revenue</dt>
          <dd class="mt-0.5 font-mono font-semibold text-emerald-300 tabular-nums">
            {formatCurrency(props.slice.revenue)}
          </dd>
        </div>
        <div class="col-span-2 rounded-lg border border-slate-800 bg-slate-900/70 p-2">
          <dt class="text-[10px] text-slate-400 uppercase">Spilled Demand</dt>
          <dd
            class={`mt-0.5 font-mono font-semibold tabular-nums ${
              props.slice.spilledDemand > 0 ? 'text-rose-300' : 'text-slate-200'
            }`}
          >
            {formatInteger(props.slice.spilledDemand)}
          </dd>
        </div>
      </dl>

      <div class="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
        <h4 class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
          Passenger Mix
        </h4>
        <div class="mt-1.5 grid grid-cols-2 gap-1.5 text-[11px]">
          <p class="text-slate-300">
            Local:{' '}
            <span class="font-mono font-semibold text-white tabular-nums">
              {formatInteger(props.slice.localPassengers)}
            </span>
          </p>
          <p class="text-slate-300">
            Connecting:{' '}
            <span class="font-mono font-semibold text-white tabular-nums">
              {formatInteger(props.slice.connectingPassengers)}
            </span>
          </p>
          <p class="text-slate-300">
            Round-Trip:{' '}
            <span class="font-mono font-semibold text-white tabular-nums">
              {formatInteger(props.slice.roundTripPassengers)}
            </span>
          </p>
          <p class="text-slate-300">
            One-Way:{' '}
            <span class="font-mono font-semibold text-white tabular-nums">
              {formatInteger(props.slice.oneWayPassengers)}
            </span>
          </p>
        </div>
      </div>

      <div class="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
        <h4 class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
          By Segment
        </h4>
        <ul class="mt-1.5 space-y-1">
          <For each={SEGMENT_KEYS}>
            {(segment) => (
              <li class="flex items-center justify-between text-[11px]">
                <span class="text-slate-300">{formatSegmentLabel(segment)}</span>
                <span class="font-mono font-semibold text-white tabular-nums">
                  {formatInteger(props.slice.passengersBySegment[segment])}
                </span>
              </li>
            )}
          </For>
        </ul>
      </div>

      <Show when={cabinSlices().length > 0}>
        <div class="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5">
          <h4 class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            By Cabin
          </h4>
          <ul class="mt-1.5 space-y-1.5">
            <For each={cabinSlices()}>
              {(cabinSlice) => (
                <li class="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px]">
                  <span class="text-slate-300">{formatCabinLabel(cabinSlice.cabin)}</span>
                  <span class="font-mono text-[10px] text-slate-100 tabular-nums">
                    {formatInteger(cabinSlice.passengersBoarded)}/
                    {formatInteger(cabinSlice.seatsOffered)} ·{' '}
                    {formatPercent(cabinSlice.loadFactor)} · {formatCurrency(cabinSlice.revenue)}
                    <Show when={cabinSlice.spilledDemand > 0}>
                      <span class="text-rose-300">
                        {' '}
                        · {formatInteger(cabinSlice.spilledDemand)} spill
                      </span>
                    </Show>
                  </span>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>
    </div>
  );
}

export interface InspectorDrawerProps {
  viewModel: GlobeViewModel;
  filters: GlobeFilters;
  selected: SelectionEntity | null;
  onSelect: (entity: SelectionEntity | null) => void;
  onFocusAirport: (airport: AirportNodeVM) => void;
  onFocusRoute: (route: RouteCorridorVM) => void;
  pairOriginAirportId?: string | null;
  onChooseDestination?: (originAirport: AirportNodeVM, opener: HTMLElement) => void;
  onCancelPairing?: () => void;
  onCompleteAirportPair?: (destinationAirport: AirportNodeVM) => void;
  onClearAirportPairDestination?: () => void;
  pairDestinationAirportId?: string | null;
  pairMatchCount?: number;
  pairingFeedback?: string | null;
  onOpenPairedWorkspace?: (opener: HTMLElement) => void;
}

export function InspectorDrawer(props: InspectorDrawerProps): JSX.Element {
  const selectedAirport = createMemo<AirportNodeVM | null>(() => {
    const entity = props.selected;
    if (entity === null || entity.type !== 'airport') {
      return null;
    }
    return props.viewModel.airportsById[entity.id] ?? null;
  });

  const selectedRoute = createMemo<RouteCorridorVM | null>(() => {
    const entity = props.selected;
    if (entity === null || entity.type !== 'route') {
      return null;
    }
    return props.viewModel.routesById[entity.id] ?? null;
  });

  const servedConnections = createMemo<readonly ServedConnectionRow[]>(() => {
    const airport = selectedAirport();
    if (airport === null) {
      return [];
    }
    const rows: ServedConnectionRow[] = [];
    for (const corridor of props.viewModel.routes) {
      if (corridor.minAirportId === airport.id) {
        rows.push({
          corridor,
          partnerAirportId: corridor.maxAirportId,
          outboundLeg: corridor.forwardLeg,
          inboundLeg: corridor.reverseLeg,
        });
      } else if (corridor.maxAirportId === airport.id) {
        rows.push({
          corridor,
          partnerAirportId: corridor.minAirportId,
          outboundLeg: corridor.reverseLeg,
          inboundLeg: corridor.forwardLeg,
        });
      }
    }
    rows.sort((a, b) => {
      const partnerDiff = compareUtf16(a.partnerAirportId, b.partnerAirportId);
      if (partnerDiff !== 0) {
        return partnerDiff;
      }
      return compareUtf16(a.corridor.airlineId, b.corridor.airlineId);
    });
    return rows;
  });

  const corridorLegEntries = createMemo<readonly CorridorLegEntry[]>(() => {
    const route = selectedRoute();
    if (route === null) {
      return [];
    }
    const entries: CorridorLegEntry[] = [];
    if (route.forwardLeg !== null) {
      entries.push({
        leg: route.forwardLeg,
        slice: resolveLegSlice(route.forwardLeg, props.filters.cabinClass),
      });
    }
    if (route.reverseLeg !== null) {
      entries.push({
        leg: route.reverseLeg,
        slice: resolveLegSlice(route.reverseLeg, props.filters.cabinClass),
      });
    }
    return entries;
  });

  const hasMatchingCorridorLeg = createMemo(() =>
    corridorLegEntries().some((entry) => entry.slice !== null),
  );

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
                    onClick={(event) => {
                      props.onChooseDestination?.(airport(), event.currentTarget);
                    }}
                    class="cursor-pointer rounded-md border border-sky-400/40 bg-sky-400/10 px-2 py-1 text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-400/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
                  >
                    Choose Destination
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

              <Show
                when={props.pairOriginAirportId !== undefined && props.pairOriginAirportId !== null}
              >
                <div class="space-y-2 rounded-lg border border-sky-400/30 bg-sky-400/10 p-2.5">
                  <p class="text-[11px] text-sky-100">
                    Origin {props.pairOriginAirportId} pinned. Select a destination airport on the
                    globe or from this list.
                  </p>
                  <Show when={props.pairingFeedback}>
                    {(message) => (
                      <p role="status" class="text-[11px] text-amber-200">
                        {message()}
                      </p>
                    )}
                  </Show>
                  <label class="block text-[11px] font-medium text-slate-200">
                    Destination
                    <select
                      aria-label="Inspector destination airport"
                      value={
                        selectedAirport()?.id === props.pairOriginAirportId
                          ? ''
                          : (selectedAirport()?.id ?? '')
                      }
                      onChange={(event) => {
                        const destinationId = event.currentTarget.value;
                        if (destinationId.length === 0) {
                          props.onClearAirportPairDestination?.();
                          return;
                        }
                        const destination = props.viewModel.airportsById[destinationId];
                        if (
                          destination !== undefined &&
                          destination.id !== props.pairOriginAirportId
                        ) {
                          props.onCompleteAirportPair?.(destination);
                        }
                      }}
                      class="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
                    >
                      <option value="">Select destination</option>
                      <For
                        each={props.viewModel.airports.filter(
                          (candidate) => candidate.id !== props.pairOriginAirportId,
                        )}
                      >
                        {(candidate) => (
                          <option value={candidate.id}>
                            {candidate.id} · {candidate.name}
                          </option>
                        )}
                      </For>
                    </select>
                  </label>
                  <Show when={props.pairDestinationAirportId}>
                    <button
                      type="button"
                      onClick={(event) => props.onOpenPairedWorkspace?.(event.currentTarget)}
                      class="w-full rounded-md bg-sky-400 px-2.5 py-1.5 text-left text-[11px] font-semibold text-slate-950 hover:bg-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
                    >
                      {props.pairMatchCount === 0
                        ? 'Create New Route'
                        : props.pairMatchCount === 1
                          ? 'Manage Route'
                          : 'Manage Routes'}
                    </button>
                  </Show>
                  <button
                    type="button"
                    onClick={() => props.onCancelPairing?.()}
                    class="rounded-md px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
                  >
                    Cancel
                  </button>
                </div>
              </Show>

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
                  Served Connections ({servedConnections().length})
                </h3>
                <ul class="mt-1.5 space-y-1.5">
                  <For each={servedConnections()}>
                    {(row) => (
                      <li>
                        <button
                          type="button"
                          onClick={() => {
                            props.onSelect({ type: 'route', id: row.corridor.id });
                          }}
                          class="w-full cursor-pointer rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-2 text-left transition-colors hover:border-sky-400/40 hover:bg-slate-800/80 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300"
                        >
                          <div class="flex items-center justify-between gap-2">
                            <span class="font-mono font-semibold text-white">
                              {row.partnerAirportId}
                            </span>
                            <span class="truncate text-[10px] text-slate-400">
                              {row.corridor.airlineName}
                            </span>
                          </div>
                          <div class="mt-1.5 grid grid-cols-2 gap-1.5">
                            <ConnectionLegSummary label="DEP →" leg={row.outboundLeg} />
                            <ConnectionLegSummary label="← ARR" leg={row.inboundLeg} />
                          </div>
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
                  <div class="mt-0.5 flex flex-wrap items-center gap-1.5">
                    <h2 class="font-mono text-sm font-bold text-white">
                      {getStructuralCorridorHeading(route())}
                    </h2>
                    <Show when={isOneWayCorridor(route())}>
                      <span class="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                        One-way
                      </span>
                    </Show>
                  </div>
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
                  aria-label={`Inspect airport ${route().minAirportId}`}
                  onClick={() => {
                    const node = props.viewModel.airportsById[route().minAirportId];
                    props.onSelect({ type: 'airport', id: route().minAirportId });
                    if (node !== undefined) {
                      props.onFocusAirport(node);
                    }
                  }}
                  class="cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] font-semibold text-sky-300 transition-colors hover:border-sky-400/50 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300"
                >
                  {route().minAirportId}
                </button>
                <button
                  type="button"
                  aria-label={`Inspect airport ${route().maxAirportId}`}
                  onClick={() => {
                    const node = props.viewModel.airportsById[route().maxAirportId];
                    props.onSelect({ type: 'airport', id: route().maxAirportId });
                    if (node !== undefined) {
                      props.onFocusAirport(node);
                    }
                  }}
                  class="cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] font-semibold text-sky-300 transition-colors hover:border-sky-400/50 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300"
                >
                  {route().maxAirportId}
                </button>
              </div>

              <Show
                when={hasMatchingCorridorLeg()}
                fallback={
                  <p class="rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-2 text-[11px] text-slate-300">
                    {NO_SERVICE_IN_CABIN_NOTICE}
                  </p>
                }
              >
                <div class="space-y-2.5">
                  <For each={corridorLegEntries()}>
                    {(entry) => (
                      <Show
                        when={entry.slice}
                        fallback={
                          <p class="rounded-lg border border-slate-800 bg-slate-900/40 px-2.5 py-2 text-[11px] text-slate-400">
                            <span class="font-mono text-slate-300">
                              {entry.leg.originAirportId} → {entry.leg.destinationAirportId}
                            </span>
                            : {NO_SERVICE_IN_CABIN_NOTICE}
                          </p>
                        }
                      >
                        {(slice) => (
                          <CorridorLegCard
                            leg={entry.leg}
                            slice={slice()}
                            showPerCabin={props.filters.cabinClass === 'ALL'}
                          />
                        )}
                      </Show>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          )}
        </Show>
      </aside>
    </Show>
  );
}
