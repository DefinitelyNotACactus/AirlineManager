import { createMemo, For, Show, type JSX } from 'solid-js';
import {
  computeAirframeUtilization,
  getReachableAirports,
  preflightRouteEligibility,
  type ResolvedWorld,
  type SimulationState,
} from '@/engine';
import type { RouteEligibilityResult } from '@/engine';

interface AircraftStepProps {
  readonly state: SimulationState;
  readonly world: ResolvedWorld;
  readonly originAirportId: string;
  readonly destinationAirportId: string;
  readonly lockedEndpoints?: boolean;
  readonly onBack: () => void;
  readonly onSelect: (airframeId: string, stagedState: SimulationState) => void;
  readonly onGrantStarter: () => void;
  readonly canGrantStarter: boolean;
}

function rejectionReason(result: RouteEligibilityResult): string {
  return result.ok ? '' : result.message;
}

export function AircraftStep(props: AircraftStepProps): JSX.Element {
  const choices = createMemo(() =>
    props.state.fleet.airframes
      .filter(
        (airframe) =>
          airframe.ownerId === props.world.playerAirlineId && airframe.status === 'active',
      )
      .map((airframe) => {
        const utilization = computeAirframeUtilization(
          props.state.fleet,
          airframe.airframeId,
          props.world,
        );
        const reachable =
          airframe.homeBaseAirportId === null
            ? new Set<string>()
            : getReachableAirports(
                airframe.homeBaseAirportId,
                props.state.fleet.routeAssignments.filter(
                  (route) => route.airframeId === airframe.airframeId && route.status === 'active',
                ),
              );
        const homeBases =
          airframe.homeBaseAirportId === null
            ? [props.originAirportId, props.destinationAirportId]
            : [airframe.homeBaseAirportId];
        const checks = homeBases.map((baseId) => ({
          baseId,
          result: preflightRouteEligibility(props.state, props.world, {
            airframeId: airframe.airframeId,
            originAirportId: props.originAirportId,
            destinationAirportId: props.destinationAirportId,
            directionMode: 'round_trip',
            ...(airframe.homeBaseAirportId === null ? { stagedHomeBaseAirportId: baseId } : {}),
          }),
        }));
        return { airframe, utilization, reachable, checks };
      })
      .sort((a, b) => a.airframe.airframeId.localeCompare(b.airframe.airframeId)),
  );
  const availableChoices = createMemo(() =>
    choices().filter((choice) => choice.utilization.remainingMinutes > 0),
  );

  return (
    <section data-testid="route-aircraft-step" class="mx-auto max-w-4xl space-y-4">
      <div>
        <p class="text-xs font-semibold tracking-wide text-sky-300 uppercase">
          Route setup · Aircraft
        </p>
        <h3 tabindex="-1" class="mt-1 text-lg font-semibold text-white">
          Choose an aircraft
        </h3>
        <p class="mt-1 text-sm text-slate-300">
          Select an active aircraft with remaining operating time for this route.
        </p>
      </div>
      <Show
        when={availableChoices().length > 0}
        fallback={
          <div class="rounded-xl border border-slate-700 bg-slate-900/70 p-4">
            <p class="text-sm text-slate-200">
              {choices().length === 0
                ? 'No active aircraft are available in your fleet.'
                : 'Your active aircraft have no operating time remaining this turn.'}
            </p>
            <Show when={props.canGrantStarter}>
              <button
                type="button"
                class="mt-3 rounded-lg bg-sky-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-300"
                onClick={props.onGrantStarter}
              >
                Add Starter Aircraft
              </button>
            </Show>
          </div>
        }
      >
        <div class="space-y-3">
          <For each={availableChoices()}>
            {(choice) => (
              <article class="rounded-xl border border-slate-700 bg-slate-900/70 p-3">
                <div class="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 class="font-semibold text-white">
                      {choice.airframe.airframeId} ·{' '}
                      {props.world.aircraftModelsById[choice.airframe.modelId]?.name ??
                        'Unknown model'}
                    </h4>
                    <p class="mt-1 text-xs text-slate-300">
                      Base: {choice.airframe.homeBaseAirportId ?? 'Unbased'} · Remaining:{' '}
                      {Math.floor(choice.utilization.remainingMinutes / 60)} hr{' '}
                      {choice.utilization.remainingMinutes % 60} min
                    </p>
                    <Show when={choice.airframe.homeBaseAirportId !== null}>
                      <p class="mt-1 text-xs text-slate-400">
                        Reachable airports: {[...choice.reachable].join(', ')}
                      </p>
                    </Show>
                  </div>
                  <span class="rounded-full border border-slate-600 px-2 py-1 text-[11px] text-slate-300">
                    {choice.airframe.homeBaseAirportId === null ? 'Base required' : 'Based'}
                  </span>
                </div>
                <div class="mt-3 grid gap-2 sm:grid-cols-2">
                  <For each={choice.checks}>
                    {(check) => (
                      <Show
                        when={check.result.ok}
                        fallback={
                          <div class="rounded-lg border border-amber-400/30 bg-amber-400/5 p-2 text-xs text-amber-100">
                            <p>
                              {check.baseId}: {rejectionReason(check.result)}
                            </p>
                            <button
                              type="button"
                              disabled
                              class="mt-2 rounded-md border border-slate-700 px-2 py-1 text-slate-500"
                            >
                              {choice.airframe.homeBaseAirportId === null
                                ? `Assign Home Base at ${check.baseId}`
                                : 'Select Aircraft'}
                            </button>
                          </div>
                        }
                      >
                        <div class="rounded-lg border border-emerald-400/30 bg-emerald-400/5 p-2 text-xs text-emerald-100">
                          <p>
                            {choice.airframe.homeBaseAirportId === null
                              ? `Home base: ${check.baseId}`
                              : 'Route is reachable from this base.'}
                          </p>
                          <button
                            type="button"
                            class="mt-2 rounded-md bg-emerald-300 px-3 py-1.5 font-semibold text-slate-950 hover:bg-emerald-200"
                            onClick={(event) => {
                              if (check.result.ok) {
                                const dialog = event.currentTarget.closest('[role="dialog"]');
                                props.onSelect(
                                  choice.airframe.airframeId,
                                  check.result.stagedState,
                                );
                                queueMicrotask(() => {
                                  dialog
                                    ?.querySelector<HTMLElement>(
                                      '[data-testid="route-service-step"] h3',
                                    )
                                    ?.focus();
                                });
                              }
                            }}
                          >
                            {choice.airframe.homeBaseAirportId === null
                              ? `Assign Home Base at ${check.baseId}`
                              : 'Select Aircraft'}
                          </button>
                        </div>
                      </Show>
                    )}
                  </For>
                </div>
              </article>
            )}
          </For>
        </div>
      </Show>
      <Show when={!props.lockedEndpoints}>
        <div class="flex justify-between">
          <button
            type="button"
            class="rounded-lg border border-slate-600 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800"
            onClick={(event) => {
              const dialog = event.currentTarget.closest('[role="dialog"]');
              props.onBack();
              queueMicrotask(() => {
                dialog
                  ?.querySelector<HTMLElement>(
                    '[data-testid="route-airport-step"] select[aria-label="Destination"]',
                  )
                  ?.focus();
              });
            }}
          >
            Back to Airports
          </button>
        </div>
      </Show>
    </section>
  );
}
