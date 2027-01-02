import { createMemo, For, Show, type JSX } from 'solid-js';
import type { AirportDisplayMeta, RouteAssignmentRow } from '@/engine';
import type { LatLon } from '@/renderer/types';
import {
  formatBlockTime,
  formatCargoTons,
  formatCurrency,
  formatDecimal,
  formatInteger,
  formatPercent,
} from '@/ui/formatters';

export type RouteTableAction = 'pause' | 'resume' | 'delete' | 'edit';

interface RouteTableProps {
  readonly rows: readonly RouteAssignmentRow[];
  readonly filteredPair?: readonly [string, string] | null;
  readonly onClearFilter?: () => void;
  readonly onCreate: () => void;
  readonly onFocusEndpoints: (origin: LatLon, destination: LatLon) => void;
  readonly onAction: (
    action: RouteTableAction,
    row: RouteAssignmentRow,
    opener: HTMLButtonElement,
  ) => void;
}

const MISSING_VALUE = '—';
const ACTION_BUTTON_CLASS =
  'rounded-md border border-slate-700 px-2 py-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 enabled:cursor-pointer enabled:hover:bg-slate-800 disabled:text-slate-500';

function airportCode(airport: AirportDisplayMeta | null | undefined): string {
  return airport?.iata ?? airport?.icao ?? airport?.id ?? MISSING_VALUE;
}

function formatMetric(
  value: number | null | undefined,
  formatter: (value: number) => string,
): string {
  return value == null ? MISSING_VALUE : formatter(value);
}

function AssignmentRow(props: {
  readonly row: RouteAssignmentRow;
  readonly onFocusEndpoints: RouteTableProps['onFocusEndpoints'];
  readonly onAction: RouteTableProps['onAction'];
}): JSX.Element {
  const row = () => props.row;
  const origin = () => row().origin?.metadata;
  const destination = () => row().destination?.metadata;
  const roundTrip = () => row().assignment.directionMode === 'round_trip';
  const paused = () => row().assignment.status === 'paused';
  const results = createMemo(() => {
    const metrics = row().lastTurn;
    return [
      { label: 'Boarded', value: formatMetric(metrics?.passengersBoarded, formatInteger) },
      { label: 'Cargo', value: formatMetric(metrics?.cargoCarriedTons, formatCargoTons) },
      { label: 'Load', value: formatMetric(metrics?.loadFactor, formatPercent) },
      { label: 'Revenue', value: formatMetric(metrics?.revenue, formatCurrency) },
      { label: 'Service cost', value: formatMetric(metrics?.serviceCost, formatCurrency) },
      {
        label: 'Gross contribution',
        value: formatMetric(metrics?.grossContribution, formatCurrency),
      },
    ];
  });

  return (
    <tr
      data-assignment-id={row().assignment.assignmentId}
      class="border-b border-slate-800 align-top last:border-b-0"
    >
      <th scope="row" class="px-3 py-3 text-left font-medium">
        <button
          type="button"
          disabled={row().origin === null || row().destination === null}
          onClick={() => {
            const { origin, destination } = row();
            if (origin !== null && destination !== null) {
              props.onFocusEndpoints(origin.node, destination.node);
            }
          }}
          class="block rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 enabled:cursor-pointer enabled:text-sky-300 enabled:hover:text-sky-200 disabled:text-slate-400"
        >
          <span class="sr-only">Focus on globe </span>
          <span class="block font-semibold whitespace-nowrap">
            {airportCode(origin())} <span aria-hidden="true">{roundTrip() ? '↔' : '→'}</span>
            <span class="sr-only"> to </span> {airportCode(destination())}
            <Show when={roundTrip()}>
              <span class="sr-only"> and return</span>
            </Show>
          </span>
          <span class="block text-xs text-slate-300">{origin()?.name ?? MISSING_VALUE}</span>
          <span class="block text-xs text-slate-300">{destination()?.name ?? MISSING_VALUE}</span>
        </button>
      </th>
      <td class={`px-3 py-3 font-medium ${paused() ? 'text-amber-300' : 'text-emerald-300'}`}>
        {paused() ? 'Paused' : 'Active'}
      </td>
      <td class="px-3 py-3">
        <div class="font-mono text-xs text-slate-300">{row().assignment.airframeId}</div>
        <div>{row().model?.name ?? MISSING_VALUE}</div>
        <div class="text-xs text-slate-300">Base {airportCode(row().homeBase)}</div>
      </td>
      <td class="px-3 py-3 whitespace-nowrap">
        <div>
          {formatDecimal(row().weeklyFrequency)} {roundTrip() ? 'round trip' : 'departure'}
          {row().weeklyFrequency === 1 ? '' : 's'} / week
        </div>
        <div class="text-xs text-slate-300">
          Single-leg block {formatMetric(row().blockMinutes, formatBlockTime)}
        </div>
      </td>
      <td class="px-3 py-3">
        <dl class="grid grid-cols-3 gap-x-4 gap-y-2">
          <For each={results()}>
            {(metric) => (
              <div>
                <dt class="text-xs text-slate-300">{metric.label}</dt>
                <dd class="font-medium whitespace-nowrap tabular-nums">{metric.value}</dd>
              </div>
            )}
          </For>
        </dl>
        <Show when={row().lastTurn?.hasSpill}>
          <div class="mt-2 text-xs font-medium text-amber-300">Passenger spill</div>
        </Show>
      </td>
      <td class="px-3 py-3">
        <div class="flex flex-wrap gap-2">
          <button
            data-route-status-action="true"
            type="button"
            disabled={paused() && !row().hasRequiredRouteData}
            onClick={(event) => {
              props.onAction(paused() ? 'resume' : 'pause', row(), event.currentTarget);
            }}
            class={ACTION_BUTTON_CLASS}
          >
            {paused() ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            disabled={!row().hasRequiredRouteData}
            onClick={(event) => {
              props.onAction('edit', row(), event.currentTarget);
            }}
            class={ACTION_BUTTON_CLASS}
          >
            Edit
          </button>
          <button
            type="button"
            onClick={(event) => {
              props.onAction('delete', row(), event.currentTarget);
            }}
            class={`${ACTION_BUTTON_CLASS} text-rose-200`}
          >
            Delete
          </button>
        </div>
      </td>
    </tr>
  );
}

export function RouteTable(props: RouteTableProps): JSX.Element {
  return (
    <div class="space-y-3">
      <Show when={props.filteredPair}>
        {(pair) => (
          <div class="flex items-center justify-between gap-3 rounded-lg border border-sky-400/30 bg-sky-400/10 px-3 py-2 text-xs text-sky-100">
            <span>
              Player assignments between {pair()[0]} and {pair()[1]}
            </span>
            <button
              type="button"
              onClick={props.onClearFilter}
              class="rounded px-2 py-1 font-semibold hover:bg-sky-400/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
            >
              Show all
            </button>
          </div>
        )}
      </Show>
      <Show
        when={props.rows.length > 0}
        fallback={
          <div class="grid justify-items-center gap-4 py-12 text-center">
            <p class="text-sm text-slate-300">No route assignments yet.</p>
            <button
              type="button"
              onClick={() => {
                props.onCreate();
              }}
              class="cursor-pointer rounded-lg bg-sky-400 px-3 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
            >
              Create New Route
            </button>
          </div>
        }
      >
        <table
          aria-label="Route assignments"
          class="w-full min-w-[46rem] border-collapse text-left text-sm text-slate-100"
        >
          <thead class="sticky top-0 bg-slate-900 text-xs font-semibold text-slate-300">
            <tr>
              <th scope="col" class="px-3 py-2">
                Route
              </th>
              <th scope="col" class="px-3 py-2">
                Status
              </th>
              <th scope="col" class="px-3 py-2">
                Aircraft
              </th>
              <th scope="col" class="px-3 py-2">
                Schedule
              </th>
              <th scope="col" class="px-3 py-2">
                Last Turn
              </th>
              <th scope="col" class="px-3 py-2">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            <For each={props.rows}>
              {(row) => (
                <AssignmentRow
                  row={row}
                  onFocusEndpoints={props.onFocusEndpoints}
                  onAction={props.onAction}
                />
              )}
            </For>
          </tbody>
        </table>
      </Show>
    </div>
  );
}
