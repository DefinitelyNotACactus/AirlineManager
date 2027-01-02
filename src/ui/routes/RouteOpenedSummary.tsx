import { onMount, type JSX } from 'solid-js';
import type { ResolvedWorld, RouteAssignment, SimulationState } from '@/engine';

interface RouteOpenedSummaryProps {
  readonly assignment: RouteAssignment;
  readonly state: SimulationState;
  readonly world: ResolvedWorld;
  readonly onDone: () => void;
}

export function RouteOpenedSummary(props: RouteOpenedSummaryProps): JSX.Element {
  let doneButton: HTMLButtonElement | undefined;
  const origin = () => props.world.airportsMeta[props.assignment.originAirportId];
  const destination = () => props.world.airportsMeta[props.assignment.destinationAirportId];
  const airframe = () =>
    props.state.fleet.airframes.find((item) => item.airframeId === props.assignment.airframeId);
  const model = () => {
    const selected = airframe();
    return selected === undefined ? undefined : props.world.aircraftModelsById[selected.modelId];
  };

  onMount(() => doneButton?.focus());

  return (
    <section aria-label="Route opened" class="grid gap-4" data-testid="route-open-summary">
      <h3 class="text-lg font-semibold text-white">Route opened</h3>
      <dl class="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt class="text-slate-400">Corridor</dt>
          <dd>
            {origin()?.iata ?? props.assignment.originAirportId} –{' '}
            {destination()?.iata ?? props.assignment.destinationAirportId}
          </dd>
        </div>
        <div>
          <dt class="text-slate-400">Aircraft</dt>
          <dd>
            {airframe()?.airframeId ?? '—'} · {model()?.name ?? '—'}
          </dd>
        </div>
        <div>
          <dt class="text-slate-400">Weekly rotations</dt>
          <dd>{props.assignment.frequencyPerTurn / 4}</dd>
        </div>
      </dl>
      <div class="flex justify-end">
        <button
          ref={doneButton}
          type="button"
          onClick={() => {
            props.onDone();
          }}
          class="rounded-lg bg-sky-400 px-4 py-2 text-sm font-semibold text-slate-950"
        >
          Done
        </button>
      </div>
    </section>
  );
}
