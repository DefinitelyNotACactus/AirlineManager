import type { JSX } from 'solid-js';
import type { PreviewKpiBaseline } from '@/renderer/types';
import { formatCargoTons, formatCurrency, formatInteger, formatMillions } from '@/ui/formatters';
import { PREVIEW_TOOLTIP } from '@/ui/hudCopy';

export interface TopBarProps {
  playerAirlineName: string;
  playerRevenue: number;
  playerBoarded: number;
  turnLabel: string;
  previewBaseline: PreviewKpiBaseline;
  onNextTurn: () => void;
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

      <div
        aria-label="Key Performance Indicators"
        class="hud-scrollbar order-3 flex w-full min-w-0 items-stretch gap-2 overflow-x-auto pb-0.5 lg:order-2 lg:w-auto lg:flex-1 lg:justify-center lg:pb-0"
      >
        <div
          data-testid="kpi-revenue"
          title={formatCurrency(props.playerRevenue)}
          class="flex shrink-0 flex-col justify-center rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1"
        >
          <span class="text-[10px] font-medium tracking-wide text-slate-400 uppercase">
            Revenue
          </span>
          <span
            data-testid="kpi-revenue-value"
            class="font-mono text-xs font-semibold text-emerald-300 tabular-nums sm:text-sm"
          >
            {formatMillions(props.playerRevenue)}
          </span>
        </div>

        <div
          data-testid="kpi-pax"
          class="flex shrink-0 flex-col justify-center rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1"
        >
          <span class="text-[10px] font-medium tracking-wide text-slate-400 uppercase">
            Pax (Last Turn)
          </span>
          <span
            data-testid="kpi-pax-value"
            class="font-mono text-xs font-semibold text-sky-300 tabular-nums sm:text-sm"
          >
            {formatInteger(props.playerBoarded)}
          </span>
        </div>

        <div
          data-testid="kpi-turn"
          class="flex shrink-0 flex-col justify-center rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1"
        >
          <span class="text-[10px] font-medium tracking-wide text-slate-400 uppercase">
            Current Turn
          </span>
          <span
            data-testid="kpi-turn-value"
            class="font-mono text-xs font-semibold text-white tabular-nums sm:text-sm"
          >
            {props.turnLabel}
          </span>
        </div>

        <div
          data-testid="kpi-cash"
          data-preview="true"
          title={PREVIEW_TOOLTIP}
          class="flex shrink-0 flex-col justify-center rounded-lg border border-dashed border-slate-700/80 bg-slate-900/50 px-2.5 py-1"
        >
          <span class="flex items-center gap-1 text-[10px] font-medium tracking-wide text-slate-400 uppercase">
            Cash
            <span class="rounded bg-slate-800 px-1 py-px text-[9px] font-semibold tracking-normal text-amber-300 normal-case">
              Preview
            </span>
          </span>
          <span class="font-mono text-xs font-semibold text-slate-200 tabular-nums sm:text-sm">
            {formatMillions(props.previewBaseline.cash)}
          </span>
        </div>

        <div
          data-testid="kpi-profit-loss"
          data-preview="true"
          title={PREVIEW_TOOLTIP}
          class="flex shrink-0 flex-col justify-center rounded-lg border border-dashed border-slate-700/80 bg-slate-900/50 px-2.5 py-1"
        >
          <span class="flex items-center gap-1 text-[10px] font-medium tracking-wide text-slate-400 uppercase">
            Profit / Loss
            <span class="rounded bg-slate-800 px-1 py-px text-[9px] font-semibold tracking-normal text-amber-300 normal-case">
              Preview
            </span>
          </span>
          <span class="font-mono text-xs font-semibold text-slate-200 tabular-nums sm:text-sm">
            {formatMillions(props.previewBaseline.profitLoss, true)}
          </span>
        </div>

        <div
          data-testid="kpi-debt"
          data-preview="true"
          title={PREVIEW_TOOLTIP}
          class="flex shrink-0 flex-col justify-center rounded-lg border border-dashed border-slate-700/80 bg-slate-900/50 px-2.5 py-1"
        >
          <span class="flex items-center gap-1 text-[10px] font-medium tracking-wide text-slate-400 uppercase">
            Debt
            <span class="rounded bg-slate-800 px-1 py-px text-[9px] font-semibold tracking-normal text-amber-300 normal-case">
              Preview
            </span>
          </span>
          <span class="font-mono text-xs font-semibold text-slate-200 tabular-nums sm:text-sm">
            {formatMillions(props.previewBaseline.debt)}
          </span>
        </div>

        <div
          data-testid="kpi-cargo"
          data-preview="true"
          title={PREVIEW_TOOLTIP}
          class="flex shrink-0 flex-col justify-center rounded-lg border border-dashed border-slate-700/80 bg-slate-900/50 px-2.5 py-1"
        >
          <span class="flex items-center gap-1 text-[10px] font-medium tracking-wide text-slate-400 uppercase">
            Cargo (Last Turn)
            <span class="rounded bg-slate-800 px-1 py-px text-[9px] font-semibold tracking-normal text-amber-300 normal-case">
              Preview
            </span>
          </span>
          <span class="font-mono text-xs font-semibold text-slate-200 tabular-nums sm:text-sm">
            {formatCargoTons(props.previewBaseline.cargoTons)}
          </span>
        </div>
      </div>
    </header>
  );
}
