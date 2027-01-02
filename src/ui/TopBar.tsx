import type { JSX } from 'solid-js';
import { formatCargoTons, formatCurrency, formatInteger, formatMillions } from '@/ui/formatters';

interface PlayerTurnMetrics {
  readonly passengerRevenue: number;
  readonly netIncome: number;
  readonly passengersBoarded: number;
  readonly cargoCarriedTons: number;
}

export interface TopBarProps {
  playerAirlineName: string;
  playerCash: number;
  lastTurn: PlayerTurnMetrics | null;
  turnLabel: string;
  onNextTurn: () => void;
}

interface KpiTileProps {
  testId: string;
  label: string;
  value: string;
  valueColor: string;
  currency?: number | undefined;
}

function KpiTile(props: KpiTileProps): JSX.Element {
  return (
    <div
      data-testid={props.testId}
      title={props.currency === undefined ? undefined : formatCurrency(props.currency)}
      class="flex shrink-0 flex-col justify-center rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1"
    >
      <dt class="text-[10px] font-medium tracking-wide text-slate-400 uppercase">{props.label}</dt>
      <dd
        data-testid={`${props.testId}-value`}
        class={`font-mono text-xs font-semibold tabular-nums sm:text-sm ${props.valueColor}`}
      >
        {props.value}
      </dd>
    </div>
  );
}

function formatResult(value: number | undefined, format: (value: number) => string): string {
  return value === undefined ? '—' : format(value);
}

export function TopBar(props: TopBarProps): JSX.Element {
  return (
    <header class="z-20 flex w-full max-w-full shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/95 px-3 py-2 backdrop-blur-md lg:flex-nowrap lg:gap-4 lg:px-4">
      <div class="flex shrink-0 items-center gap-2.5">
        <div
          aria-hidden="true"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-400/30 bg-slate-900/90"
        >
          <svg viewBox="0 0 64 64" class="h-5 w-5" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M10 38L54 20L41 44L33 35L10 38Z" fill="#38bdf8" />
            <path d="M33 35L41 44L29 48L33 35Z" fill="#e0f2fe" />
          </svg>
        </div>
        <div class="leading-tight">
          <h1 class="text-sm font-bold tracking-tight text-white sm:text-base">AirlineManager</h1>
          <p class="text-[11px] font-medium text-sky-300">{props.playerAirlineName}</p>
        </div>
      </div>

      <button
        type="button"
        data-testid="btn-next-turn"
        onClick={() => {
          props.onNextTurn();
        }}
        class="order-2 shrink-0 cursor-pointer rounded-lg bg-sky-400 px-3.5 py-2 text-xs font-semibold text-slate-950 shadow-sm transition-colors hover:bg-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 lg:order-3"
      >
        Next Turn
      </button>

      <dl
        aria-label="Key Performance Indicators"
        class="hud-scrollbar order-3 flex w-full min-w-0 items-stretch gap-2 overflow-x-auto pb-0.5 lg:order-2 lg:w-auto lg:flex-1 lg:justify-center-safe lg:pb-0"
      >
        <KpiTile
          testId="kpi-turn"
          label="Current Turn"
          value={props.turnLabel}
          valueColor="text-white"
        />
        <KpiTile
          testId="kpi-cash"
          label="Cash"
          value={formatMillions(props.playerCash)}
          valueColor="text-white"
          currency={props.playerCash}
        />
        <KpiTile
          testId="kpi-revenue"
          label="Passenger Revenue (Last Turn)"
          value={formatResult(props.lastTurn?.passengerRevenue, formatMillions)}
          valueColor="text-emerald-300"
          currency={props.lastTurn?.passengerRevenue}
        />
        <KpiTile
          testId="kpi-net-income"
          label="Net Income (Last Turn)"
          value={formatResult(props.lastTurn?.netIncome, (value) => formatMillions(value, true))}
          valueColor="text-white"
          currency={props.lastTurn?.netIncome}
        />
        <KpiTile
          testId="kpi-pax"
          label="Boardings (Last Turn)"
          value={formatResult(props.lastTurn?.passengersBoarded, formatInteger)}
          valueColor="text-sky-300"
        />
        <KpiTile
          testId="kpi-cargo"
          label="Cargo (Last Turn)"
          value={formatResult(props.lastTurn?.cargoCarriedTons, formatCargoTons)}
          valueColor="text-sky-300"
        />
      </dl>
    </header>
  );
}
