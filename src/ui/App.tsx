import type { JSX } from 'solid-js';
import { getBuildStamp } from '@/ui/buildInfo';

export interface AppProps {
  buildStamp?: string;
}

export function App(props: AppProps): JSX.Element {
  const buildStamp = (): string => props.buildStamp ?? getBuildStamp();

  return (
    <div class="relative flex min-h-dvh flex-col justify-between bg-slate-950 bg-[radial-gradient(ellipse_at_top,_rgba(56,189,248,0.16),_transparent_58%)] text-slate-100">
      <main class="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-6 py-12 text-center sm:px-8">
        <div
          aria-hidden="true"
          class="mb-6 flex h-12 w-12 items-center justify-center rounded-xl border border-sky-400/30 bg-slate-900/80 shadow-lg shadow-sky-950/50"
        >
          <svg viewBox="0 0 64 64" class="h-7 w-7" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M10 38L54 20L41 44L33 35L10 38Z" fill="#38bdf8" />
            <path d="M33 35L41 44L29 48L33 35Z" fill="#e0f2fe" />
          </svg>
        </div>

        <p class="inline-flex items-center rounded-full border border-sky-400/35 bg-sky-400/10 px-3.5 py-1 text-xs font-semibold tracking-[0.22em] text-sky-300 uppercase">
          COMING SOON
        </p>

        <h1 class="mt-5 text-4xl font-bold tracking-tight text-white sm:text-5xl md:text-6xl">
          AirlineManager
        </h1>

        <p class="mt-5 max-w-2xl text-base leading-relaxed text-slate-200 sm:text-lg">
          A standalone, single-player, turn-based airline simulation. Build routes, manage your
          fleet, and outmaneuver AI rivals—directly in your browser.
        </p>

        <div class="mt-8 inline-flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900/80 px-4 py-2.5 text-sm text-slate-300">
          <span aria-hidden="true" class="h-2 w-2 shrink-0 rounded-full bg-sky-400" />
          <p>In active development. Pre-flight systems are coming online.</p>
        </div>
      </main>

      <footer class="border-t border-slate-800/80 px-6 py-4 text-center">
        <p class="font-mono text-xs tracking-wide text-slate-400">{buildStamp()}</p>
      </footer>
    </div>
  );
}
