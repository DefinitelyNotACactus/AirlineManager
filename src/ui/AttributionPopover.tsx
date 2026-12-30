import { For, Show, type JSX } from 'solid-js';
import type { AttributionEntry } from '@/engine';
import { EMPTY_ATTRIBUTIONS_MESSAGE } from '@/ui/hudCopy';

export interface AttributionPopoverProps {
  open: boolean;
  attributions: readonly AttributionEntry[];
  onClose: () => void;
}

export function AttributionPopover(props: AttributionPopoverProps): JSX.Element {
  return (
    <Show when={props.open}>
      <section
        data-testid="attribution-popover"
        role="dialog"
        aria-label="Data Attribution"
        class="pointer-events-auto w-[min(24rem,calc(100vw-1.5rem))] rounded-xl border border-slate-700/80 bg-slate-900/95 p-3.5 text-slate-100 shadow-2xl backdrop-blur-md"
      >
        <div class="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
          <h2 class="text-xs font-semibold tracking-wider text-sky-300 uppercase">
            Data Attribution
          </h2>
          <button
            type="button"
            aria-label="Close attribution"
            onClick={() => {
              props.onClose();
            }}
            class="cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-semibold text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
          >
            ×
          </button>
        </div>

        <Show
          when={props.attributions.length > 0}
          fallback={
            <p class="mt-2.5 text-xs leading-relaxed text-slate-300">
              {EMPTY_ATTRIBUTIONS_MESSAGE}
            </p>
          }
        >
          <ul class="mt-2.5 space-y-2.5">
            <For each={props.attributions}>
              {(entry) => (
                <li class="rounded-lg border border-slate-800/80 bg-slate-950/60 p-2.5">
                  <p class="text-xs font-semibold text-white">{entry.title}</p>
                  <p class="mt-0.5 text-[11px] text-sky-300">
                    {entry.source} · {entry.license}
                  </p>
                  <p class="mt-1 text-[11px] leading-relaxed text-slate-300">{entry.summary}</p>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>
    </Show>
  );
}
