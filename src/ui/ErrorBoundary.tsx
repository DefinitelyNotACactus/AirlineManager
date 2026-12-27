import { ErrorBoundary, type JSX } from 'solid-js';

export interface AppErrorBoundaryProps {
  children: JSX.Element;
  onReload?: () => void;
}

function reloadWindow(): void {
  window.location.reload();
}

export function AppErrorBoundary(props: AppErrorBoundaryProps): JSX.Element {
  const handleReload = (): void => {
    if (props.onReload !== undefined) {
      props.onReload();
      return;
    }
    reloadWindow();
  };

  return (
    <ErrorBoundary
      fallback={() => (
        <main class="flex min-h-dvh items-center justify-center bg-slate-950 px-6 py-12 text-slate-100">
          <section
            role="alert"
            class="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/90 p-8 text-center shadow-2xl"
          >
            <p class="text-base leading-relaxed text-slate-100">
              Something went wrong while loading AirlineManager. Reload the page to try again.
            </p>
            <div class="mt-6">
              <button
                type="button"
                onClick={handleReload}
                class="inline-flex cursor-pointer items-center justify-center rounded-lg bg-sky-400 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
              >
                Reload
              </button>
            </div>
          </section>
        </main>
      )}
    >
      {props.children}
    </ErrorBoundary>
  );
}
