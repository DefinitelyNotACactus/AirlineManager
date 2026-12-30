import { Show, type JSX } from 'solid-js';

export type StatusBannerTone = 'info' | 'warning' | 'error';

export interface StatusBannerProps {
  message: string;
  tone?: StatusBannerTone;
  retryTestId?: string | undefined;
  onRetry?: (() => void) | undefined;
  onDismiss?: (() => void) | undefined;
}

export function StatusBanner(props: StatusBannerProps): JSX.Element {
  const tone = (): StatusBannerTone => props.tone ?? 'info';

  const containerClasses = (): string => {
    switch (tone()) {
      case 'error':
        return 'border-rose-400/40 bg-rose-950/90 text-rose-100';
      case 'warning':
        return 'border-amber-400/40 bg-amber-950/90 text-amber-100';
      case 'info':
        return 'border-sky-400/40 bg-slate-900/92 text-sky-100';
    }
  };

  return (
    <div
      data-testid="status-banner"
      role={tone() === 'error' ? 'alert' : 'status'}
      class={`pointer-events-auto flex w-full max-w-full flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-xs shadow-md sm:flex-nowrap ${containerClasses()}`}
    >
      <span class="min-w-0 flex-1 leading-snug">{props.message}</span>
      <Show when={props.onRetry !== undefined}>
        <button
          type="button"
          data-testid={props.retryTestId ?? 'btn-retry-viewport'}
          onClick={() => props.onRetry?.()}
          class="shrink-0 cursor-pointer rounded-md border border-current/35 bg-white/10 px-2.5 py-1 text-xs font-semibold transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
        >
          Retry
        </button>
      </Show>
      <Show when={props.onDismiss !== undefined}>
        <button
          type="button"
          aria-label="Dismiss status message"
          onClick={() => props.onDismiss?.()}
          class="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-semibold opacity-80 transition-opacity hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
        >
          ×
        </button>
      </Show>
    </div>
  );
}
