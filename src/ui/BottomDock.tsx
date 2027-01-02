import { createMemo, For, Show, type JSX } from 'solid-js';
import type { AttributionEntry, PreviewKpiBaseline } from '@/engine';
import type { GlobeViewModel } from '@/renderer/types';
import { AttributionPopover } from '@/ui/AttributionPopover';
import { formatCargoTons, formatInteger, formatMillions } from '@/ui/formatters';

export type DockModuleId = 'routes' | 'fleet' | 'service' | 'finance' | 'markets' | 'alliances';
export type RouteWorkspaceKind = 'table' | 'create';

interface DockModuleItem {
  readonly id: DockModuleId;
  readonly label: string;
}

const DOCK_MODULES: readonly DockModuleItem[] = [
  { id: 'routes', label: 'Routes' },
  { id: 'fleet', label: 'Fleet' },
  { id: 'service', label: 'Service' },
  { id: 'finance', label: 'Finance' },
  { id: 'markets', label: 'Markets' },
  { id: 'alliances', label: 'Alliances' },
];

interface PreviewMetric {
  readonly label: string;
  readonly value: string;
}

function buildModulePreview(
  moduleId: Exclude<DockModuleId, 'routes'>,
  vm: GlobeViewModel,
  baseline: PreviewKpiBaseline,
): {
  readonly title: string;
  readonly description: string;
  readonly metrics: readonly PreviewMetric[];
} {
  switch (moduleId) {
    case 'fleet':
      return {
        title: 'Fleet',
        description: 'Fleet acquisition and scheduling controls are planned for a future update.',
        metrics: [
          { label: 'Carriers Tracked', value: formatInteger(vm.airlineIds.length) },
          { label: 'Cargo Baseline', value: formatCargoTons(baseline.cargoTons) },
        ],
      };
    case 'service':
      return {
        title: 'Service',
        description: 'Cabin configuration, fare classes, and inflight service rules are read-only.',
        metrics: [
          { label: 'Player Revenue', value: formatMillions(vm.playerRevenueTotal) },
          { label: 'Spilled Demand', value: formatInteger(vm.playerSpilledTotal) },
        ],
      };
    case 'finance':
      return {
        title: 'Finance',
        description: 'Live revenue streams from the demand engine alongside preview baselines.',
        metrics: [
          { label: 'Revenue (Live)', value: formatMillions(vm.playerRevenueTotal) },
          { label: 'Cash (Preview)', value: formatMillions(baseline.cash) },
          { label: 'Profit / Loss (Preview)', value: formatMillions(baseline.profitLoss, true) },
          { label: 'Debt (Preview)', value: formatMillions(baseline.debt) },
        ],
      };
    case 'markets':
      return {
        title: 'Markets',
        description:
          'Regional origin-destination potential demand aggregated across catchment pairs.',
        metrics: [
          { label: 'OD Pairs Tracked', value: formatInteger(vm.allOdChords.length) },
          { label: 'Ground Bridges', value: formatInteger(vm.bridges.length) },
          { label: 'Regions', value: formatInteger(Object.keys(vm.regionsById).length) },
        ],
      };
    case 'alliances':
      return {
        title: 'Alliances',
        description: 'Alliance agreements and interline partner management are planned.',
        metrics: [
          { label: 'Carriers in World', value: formatInteger(vm.airlineIds.length) },
          { label: 'Total Corridors', value: formatInteger(vm.routes.length) },
        ],
      };
  }
}

export interface BottomDockProps {
  viewModel: GlobeViewModel;
  previewBaseline: PreviewKpiBaseline;
  attributions: readonly AttributionEntry[];
  activeModule: DockModuleId | null;
  attributionOpen: boolean;
  onSelectModule: (moduleId: DockModuleId | null) => void;
  onOpenRouteWorkspace: (kind: RouteWorkspaceKind, opener: HTMLButtonElement) => void;
  onToggleAttribution: () => void;
  onCloseAttribution: () => void;
}

export function BottomDock(props: BottomDockProps): JSX.Element {
  let viewRoutesButton: HTMLButtonElement | undefined;

  const previewContent = createMemo(() => {
    const active = props.activeModule;
    if (active === null || active === 'routes') {
      return null;
    }
    return buildModulePreview(active, props.viewModel, props.previewBaseline);
  });

  const handleDockClick = (moduleId: DockModuleId): void => {
    const nextModule = props.activeModule === moduleId ? null : moduleId;
    props.onSelectModule(nextModule);
    if (nextModule === 'routes') {
      viewRoutesButton?.focus();
    }
  };

  return (
    <div class="pointer-events-none z-20 flex w-full max-w-full flex-col items-center gap-2 px-2 pb-2 sm:px-3">
      <div class="flex w-full max-w-2xl items-end justify-end">
        <AttributionPopover
          open={props.attributionOpen}
          attributions={props.attributions}
          onClose={() => {
            props.onCloseAttribution();
          }}
        />
      </div>

      <Show when={props.activeModule === 'routes'}>
        <section
          id="route-dock-actions"
          aria-label="Route actions"
          class="pointer-events-auto flex w-full max-w-2xl flex-wrap items-center justify-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/95 p-3 text-slate-100 shadow-2xl backdrop-blur-md"
        >
          <button
            type="button"
            aria-haspopup="dialog"
            ref={viewRoutesButton}
            onClick={(event) => {
              props.onOpenRouteWorkspace('table', event.currentTarget);
            }}
            class="cursor-pointer rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
          >
            View Routes
          </button>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={(event) => {
              props.onOpenRouteWorkspace('create', event.currentTarget);
            }}
            class="cursor-pointer rounded-lg bg-sky-400 px-3 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
          >
            Create New Route
          </button>
        </section>
      </Show>

      <Show when={previewContent()}>
        {(content) => (
          <section
            data-testid="preview-drawer"
            role="region"
            aria-label={`${content().title} Preview`}
            class="pointer-events-auto w-full max-w-2xl rounded-xl border border-slate-700/80 bg-slate-900/95 p-3.5 text-slate-100 shadow-2xl backdrop-blur-md"
          >
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <h2 class="text-sm font-semibold text-white">{content().title}</h2>
                  <span class="rounded-full border border-amber-400/35 bg-amber-400/12 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-amber-300 uppercase">
                    Planned Feature · Preview
                  </span>
                </div>
                <p class="mt-1 text-xs text-slate-300">{content().description}</p>
              </div>
              <button
                type="button"
                aria-label="Close preview drawer"
                onClick={() => {
                  props.onSelectModule(null);
                }}
                class="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-semibold text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
              >
                ×
              </button>
            </div>

            <dl class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <For each={content().metrics}>
                {(metric) => (
                  <div class="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2">
                    <dt class="text-[10px] font-medium text-slate-400 uppercase">{metric.label}</dt>
                    <dd class="mt-0.5 font-mono text-xs font-semibold text-sky-200 tabular-nums sm:text-sm">
                      {metric.value}
                    </dd>
                  </div>
                )}
              </For>
            </dl>
          </section>
        )}
      </Show>

      <nav
        aria-label="Airline modules"
        class="hud-scrollbar pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-slate-800/90 bg-slate-950/92 p-1.5 shadow-2xl backdrop-blur-md"
      >
        <For each={DOCK_MODULES}>
          {(item) => (
            <button
              type="button"
              data-testid={`dock-${item.id}`}
              aria-pressed={item.id === 'routes' ? undefined : props.activeModule === item.id}
              aria-expanded={item.id === 'routes' ? props.activeModule === item.id : undefined}
              aria-controls={
                item.id === 'routes' && props.activeModule === item.id
                  ? 'route-dock-actions'
                  : undefined
              }
              onClick={() => {
                handleDockClick(item.id);
              }}
              class={`shrink-0 cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 ${
                props.activeModule === item.id
                  ? 'bg-sky-400/20 text-sky-200'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          )}
        </For>

        <span aria-hidden="true" class="mx-0.5 h-5 w-px shrink-0 bg-slate-800" />

        <button
          type="button"
          data-testid="btn-attribution"
          aria-expanded={props.attributionOpen}
          onClick={() => {
            props.onToggleAttribution();
          }}
          class={`shrink-0 cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 ${
            props.attributionOpen
              ? 'bg-sky-400/20 text-sky-200'
              : 'text-slate-400 hover:bg-slate-800 hover:text-white'
          }`}
        >
          Attribution
        </button>
      </nav>
    </div>
  );
}
