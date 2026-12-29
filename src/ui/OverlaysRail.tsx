import { createMemo, createSignal, For, Show, type JSX } from 'solid-js';
import type { CabinClass } from '@/engine';
import type {
  AirlineDisplayMeta,
  GlobeFilters,
  OverlayDescriptor,
  OverlayVisibility,
  TerrainPreset,
} from '@/renderer/types';
import { formatCabinLabel } from '@/ui/formatters';

const CABIN_OPTIONS: readonly (CabinClass | 'ALL')[] = [
  'ALL',
  'economy',
  'premium_economy',
  'business',
  'first',
];

function isCabinOption(value: string): value is CabinClass | 'ALL' {
  return (
    value === 'ALL' ||
    value === 'economy' ||
    value === 'premium_economy' ||
    value === 'business' ||
    value === 'first'
  );
}

export interface OverlaysRailProps {
  overlays: readonly OverlayDescriptor[];
  visibility: OverlayVisibility;
  filters: GlobeFilters;
  airlineIds: readonly string[];
  airlinesById: Readonly<Record<string, AirlineDisplayMeta>>;
  engineKind: 'webgl' | 'canvas2d' | null;
  renderActive: boolean;
  onToggleOverlay: (overlayId: string) => void;
  onFiltersChange: (next: GlobeFilters) => void;
  onFocusGlobal: () => void;
  onFocusBrazil: () => void;
}

export function OverlaysRail(props: OverlaysRailProps): JSX.Element {
  const [mobileOpen, setMobileOpen] = createSignal(false);

  const toggleableOverlays = createMemo(() =>
    props.overlays.filter((descriptor) => descriptor.toggleable),
  );

  const handleTerrainToggle = (): void => {
    const nextPreset: TerrainPreset = props.filters.terrainPreset === 'earth' ? 'slate' : 'earth';
    props.onFiltersChange({ ...props.filters, terrainPreset: nextPreset });
  };

  const handleAirlineChange = (value: string): void => {
    props.onFiltersChange({ ...props.filters, airlineId: value });
  };

  const handleCabinChange = (value: string): void => {
    if (!isCabinOption(value)) {
      return;
    }
    props.onFiltersChange({ ...props.filters, cabinClass: value });
  };

  const handleSpillToggle = (): void => {
    props.onFiltersChange({ ...props.filters, spillOnly: !props.filters.spillOnly });
  };

  const engineLabel = (): string => props.engineKind ?? 'loading';
  const renderStateLabel = (): string => (props.renderActive ? 'Active' : 'Idle · 0 fps');

  return (
    <aside
      aria-label="Map overlays and filters"
      class="pointer-events-none z-10 flex max-h-full flex-col items-start gap-2"
    >
      <div class="pointer-events-auto flex items-center gap-1.5 sm:hidden">
        <button
          type="button"
          data-testid="btn-toggle-overlays-drawer"
          aria-expanded={mobileOpen()}
          onClick={() => setMobileOpen((prev) => !prev)}
          class="cursor-pointer rounded-lg border border-slate-700/80 bg-slate-900/92 px-2.5 py-1.5 text-xs font-semibold text-slate-100 shadow-lg backdrop-blur-md transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
        >
          {mobileOpen() ? 'Hide Layers' : 'Layers'}
        </button>
      </div>

      <div
        class={`hud-scrollbar pointer-events-auto max-h-[calc(100%-3rem)] w-52 flex-col gap-3 overflow-y-auto rounded-xl border border-slate-800/90 bg-slate-950/90 p-3 text-xs shadow-2xl backdrop-blur-md sm:flex sm:max-h-full ${mobileOpen() ? 'flex' : 'hidden'}`}
      >
        <section>
          <h2 class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            Overlays
          </h2>
          <Show
            when={toggleableOverlays().length > 0}
            fallback={<p class="mt-1.5 text-[11px] text-slate-400">Loading layers…</p>}
          >
            <div class="mt-1.5 flex flex-col gap-1">
              <For each={toggleableOverlays()}>
                {(descriptor) => {
                  const isActive = (): boolean =>
                    props.visibility[descriptor.id] ?? descriptor.defaultVisible;
                  return (
                    <button
                      type="button"
                      data-testid={`overlay-toggle-${descriptor.id}`}
                      aria-pressed={isActive()}
                      onClick={() => {
                        props.onToggleOverlay(descriptor.id);
                      }}
                      class={`flex cursor-pointer items-center justify-between rounded-lg border px-2.5 py-1.5 text-left font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 ${
                        isActive()
                          ? 'border-sky-400/40 bg-sky-400/12 text-sky-100'
                          : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span>{descriptor.label}</span>
                      <span
                        aria-hidden="true"
                        class={`h-2 w-2 rounded-full ${isActive() ? 'bg-sky-400' : 'bg-slate-600'}`}
                      />
                    </button>
                  );
                }}
              </For>
            </div>
          </Show>
        </section>

        <section class="border-t border-slate-800/80 pt-2.5">
          <h2 class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">Filters</h2>

          <label class="mt-2 block">
            <span class="text-[11px] text-slate-300">Airline</span>
            <select
              data-testid="filter-airline"
              value={props.filters.airlineId}
              onChange={(event) => {
                handleAirlineChange(event.currentTarget.value);
              }}
              class="mt-1 w-full rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300"
            >
              <option value="ALL">All Airlines</option>
              <For each={props.airlineIds}>
                {(airlineId) => (
                  <option value={airlineId}>
                    {props.airlinesById[airlineId]?.name ?? airlineId}
                  </option>
                )}
              </For>
            </select>
          </label>

          <label class="mt-2 block">
            <span class="text-[11px] text-slate-300">Cabin</span>
            <select
              data-testid="filter-cabin"
              value={props.filters.cabinClass}
              onChange={(event) => {
                handleCabinChange(event.currentTarget.value);
              }}
              class="mt-1 w-full rounded-lg border border-slate-700/80 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-300"
            >
              <For each={CABIN_OPTIONS}>
                {(cabin) => <option value={cabin}>{formatCabinLabel(cabin)}</option>}
              </For>
            </select>
          </label>

          <div class="mt-2 flex flex-col gap-1.5">
            <button
              type="button"
              data-testid="filter-spill-only"
              aria-pressed={props.filters.spillOnly}
              onClick={() => {
                handleSpillToggle();
              }}
              class={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-left font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 ${
                props.filters.spillOnly
                  ? 'border-rose-400/50 bg-rose-400/15 text-rose-100'
                  : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:bg-slate-800/80'
              }`}
            >
              Spillover Only
            </button>

            <button
              type="button"
              data-testid="filter-terrain"
              aria-pressed={props.filters.terrainPreset === 'slate'}
              onClick={() => {
                handleTerrainToggle();
              }}
              class="flex cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 font-medium text-slate-200 transition-colors hover:bg-slate-800/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
            >
              <span>Terrain</span>
              <span class="font-mono text-[11px] text-sky-300 capitalize">
                {props.filters.terrainPreset}
              </span>
            </button>
          </div>
        </section>

        <section class="border-t border-slate-800/80 pt-2.5">
          <h2 class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">Focus</h2>
          <div class="mt-1.5 flex flex-col gap-1">
            <button
              type="button"
              data-testid="btn-focus-global"
              onClick={() => {
                props.onFocusGlobal();
              }}
              class="cursor-pointer rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-left font-medium text-slate-200 transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
            >
              Global
            </button>
            <button
              type="button"
              data-testid="btn-focus-brazil"
              onClick={() => {
                props.onFocusBrazil();
              }}
              class="cursor-pointer rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-left font-medium text-slate-200 transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
            >
              Brazil (JPA–GRU)
            </button>
          </div>
        </section>
      </div>

      <div class="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-800/90 bg-slate-950/90 px-2.5 py-1.5 text-[11px] shadow-lg backdrop-blur-md">
        <span
          data-testid="render-engine-kind"
          class="rounded bg-slate-800 px-1.5 py-0.5 font-mono font-semibold text-sky-300"
        >
          {engineLabel()}
        </span>
        <span
          data-testid="render-state"
          data-render-state={props.renderActive ? 'active' : 'idle'}
          class={`rounded px-1.5 py-0.5 font-mono font-medium ${
            props.renderActive
              ? 'bg-emerald-500/15 text-emerald-300'
              : 'bg-slate-800/80 text-slate-300'
          }`}
        >
          {renderStateLabel()}
        </span>
      </div>
    </aside>
  );
}
