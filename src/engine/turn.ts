import { projectFleetToCargoEdges } from '@/engine/cargo/project';
import { resolveCargoTurn } from '@/engine/cargo/resolve';
import type { GeoPoint } from '@/engine/demand/geo';
import { resolveDemandTurn } from '@/engine/demand/resolve';
import { advanceFleetTurn } from '@/engine/fleet/lifecycle';
import { projectFleetToFlightEdges } from '@/engine/fleet/projectEdges';
import type { FleetTurnContext } from '@/engine/fleet/types';
import { nextRandom } from '@/engine/rng';
import { resolveTurnCashflow } from '@/engine/routes/cashflow';
import type { SimulationTurnOptions, SimulationTurnResult } from '@/engine/routes/types';
import type { SimulationState } from '@/engine/state';
import { FORBIDDEN_RECORD_KEYS } from '@/engine/world/types';
import type { CampaignWorldDelta, ResolvedWorld } from '@/engine/world/types';

function pruneExpiredModifiers(
  worldDelta: CampaignWorldDelta,
  nextTurn: number,
): CampaignWorldDelta {
  const activeModifiers = worldDelta.modifiers.filter(
    (modifier) => modifier.expiresTurn >= nextTurn,
  );
  if (activeModifiers.length === worldDelta.modifiers.length) {
    return worldDelta;
  }
  return {
    regions: worldDelta.regions,
    airports: worldDelta.airports,
    bridges: worldDelta.bridges,
    affinities: worldDelta.affinities,
    modifiers: activeModifiers,
  };
}

function buildActiveAirportCoords(
  resolvedWorld: Readonly<ResolvedWorld>,
): Record<string, GeoPoint> {
  const airportCoordsById: Record<string, GeoPoint> = {};
  for (const airport of resolvedWorld.demandInput.airports) {
    if (airport.active && !FORBIDDEN_RECORD_KEYS.includes(airport.id)) {
      airportCoordsById[airport.id] = { lat: airport.lat, lon: airport.lon };
    }
  }
  return airportCoordsById;
}

function cloneCashByAirline(
  cashByAirline: Readonly<Record<string, number>>,
): Record<string, number> {
  const nextCashByAirline: Record<string, number> = {};
  for (const airlineId of Object.keys(cashByAirline)) {
    if (FORBIDDEN_RECORD_KEYS.includes(airlineId)) {
      continue;
    }
    const balance = cashByAirline[airlineId];
    if (balance !== undefined) {
      nextCashByAirline[airlineId] = balance;
    }
  }
  return nextCashByAirline;
}

export function advanceTurn(
  state: Readonly<SimulationState>,
  fleetContext?: Readonly<FleetTurnContext>,
): SimulationState {
  const { nextState } = nextRandom(state.rngState);
  const nextTurn = state.turn + 1;
  const nextFleet =
    fleetContext !== undefined
      ? advanceFleetTurn(state.fleet, nextTurn, fleetContext).fleet
      : state.fleet;
  return {
    seed: state.seed,
    rngState: nextState,
    turn: nextTurn,
    datasetVersion: state.datasetVersion,
    scenarioId: state.scenarioId,
    worldDelta: pruneExpiredModifiers(state.worldDelta, nextTurn),
    fleet: nextFleet,
    cashByAirline: state.cashByAirline,
  };
}

export function resolveSimulationTurn(
  state: Readonly<SimulationState>,
  resolvedWorld: Readonly<ResolvedWorld>,
  options?: Readonly<SimulationTurnOptions>,
): SimulationTurnResult {
  if (
    options?.fuelPricePerKg !== undefined &&
    (!Number.isFinite(options.fuelPricePerKg) || options.fuelPricePerKg < 0)
  ) {
    return {
      ok: false,
      message: 'Fuel price per kilogram must be a non-negative finite number.',
    };
  }

  const nextTurn = state.turn + 1;
  const flightEdges = projectFleetToFlightEdges(state.fleet, resolvedWorld);
  const cargoEdges = projectFleetToCargoEdges(state.fleet, resolvedWorld);

  const demandResult = resolveDemandTurn({
    ...resolvedWorld.demandInput,
    flightEdges,
  });
  if (!demandResult.ok) {
    return { ok: false, message: demandResult.message };
  }

  const cargoResult = resolveCargoTurn(resolvedWorld, cargoEdges);
  if (!cargoResult.ok) {
    return { ok: false, message: cargoResult.message };
  }

  const currentYear = Math.floor(
    (resolvedWorld.startYear * 12 + resolvedWorld.startMonthIndex + nextTurn) / 12,
  );
  const airportCoordsById = buildActiveAirportCoords(resolvedWorld);
  const fleetContext: FleetTurnContext =
    options?.fuelPricePerKg !== undefined
      ? {
          modelsById: resolvedWorld.aircraftModelsById,
          airportCoordsById,
          currentYear,
          fuelPricePerKg: options.fuelPricePerKg,
        }
      : {
          modelsById: resolvedWorld.aircraftModelsById,
          airportCoordsById,
          currentYear,
        };
  const fleetTurn = advanceFleetTurn(state.fleet, nextTurn, fleetContext);

  const financials = resolveTurnCashflow(
    state.fleet,
    demandResult.snapshot,
    cargoResult.snapshot,
    fleetTurn.economics,
  );

  const nextCashByAirline = cloneCashByAirline(state.cashByAirline);
  for (const summary of financials.byAirline) {
    nextCashByAirline[summary.airlineId] =
      (nextCashByAirline[summary.airlineId] ?? 0) + summary.netIncome;
  }

  const { nextState: nextRngState } = nextRandom(state.rngState);
  const nextState: SimulationState = {
    seed: state.seed,
    rngState: nextRngState,
    turn: nextTurn,
    datasetVersion: state.datasetVersion,
    scenarioId: state.scenarioId,
    worldDelta: pruneExpiredModifiers(state.worldDelta, nextTurn),
    fleet: fleetTurn.fleet,
    cashByAirline: nextCashByAirline,
  };

  return {
    ok: true,
    state: nextState,
    fleetTurn,
    demandSnapshot: demandResult.snapshot,
    cargoSnapshot: cargoResult.snapshot,
    financials,
  };
}
