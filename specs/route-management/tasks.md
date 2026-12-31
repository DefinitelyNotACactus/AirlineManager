# Tasks: Route Management, Home-Base Connected Graphs, Pricing, Granular Service & Turn Cashflow

Status values: `pending` | `in_progress` | `split` | `done`

## T1: Extend fleet/state domain contracts, orders, and in-place v2 persistence schema

- **Status:** `done`
- **Scope:** `src/engine/fleet/types.ts`, `src/engine/fleet/orders.ts`, `src/engine/fleet/lifecycle.ts`, `src/engine/state.ts`, `src/engine/turn.ts`, `src/engine/index.ts`, `src/persistence/schema.ts`, `src/persistence/index.ts`, `tests/engine/fleet/`, `tests/engine/cargo/`, `tests/engine/turn.test.ts`, `tests/engine/adversarial.test.ts`, `tests/persistence/`
- **Covers:** R1, R2, AC1, AC2
- **Done When:** `AirframeInstance.homeBaseAirportId`, optional `PlaceAircraftOrderRequest.homeBaseAirportId` (with `ENTITY_ID_PATTERN`/`FORBIDDEN_RECORD_KEYS` validation), `FleetState.nextRouteSeq` (default `1`, preserved by `placeAircraftOrder` and `advanceFleetTurn`), `RouteAssignment` (`directionMode`, `status`, `cargoRatePerTon`, `serviceByCabin`, integer `frequencyPerTurn`), `'CARGO_RATE_INVALID'` reason code, and `SimulationState.cashByAirline` (default `{}`, preserved by `advanceTurn`) are defined and exported; `src/persistence/schema.ts` validates all new fields in place at `CURRENT_SCHEMA_VERSION = 2` with `z.strictObject`, outer and inner `isPlainRecord`/`FORBIDDEN_RECORD_KEYS` rejection on `serviceByCabin`, `MAX_AIRLINES = 500`, integer `frequencyPerTurn`, and `serviceMode`/`cargoRatePerTon` consistency; existing fixtures and new adversarial persistence tests pass at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `RouteDirectionMode`, `RouteStatus`, `OnboardServiceItem`, `ServiceAvailability`, `OnboardServiceProfile`, `AirframeInstance.homeBaseAirportId`, `FleetState.nextRouteSeq` (`1`), extended `RouteAssignment`, `'CARGO_RATE_INVALID'`, `SimulationState.cashByAirline` (`{}`), and in-place v2 `schema.ts` validation (`MAX_AIRLINES = 500`, outer+inner `serviceByCabin` checks). Coverage: `state.ts`/`turn.ts`/`fleet/types.ts`/`schema.ts` 100%/100%, `lifecycle.ts` 100%/98.48%, `orders.ts` 98.71%/98.79%. Verifier added adversarial tests (`76/76` passing), 0 blockers, 3 nits.

## T2: Implement home-base connected-graph analysis and bridge pruning

- **Status:** `done`
- **Scope:** `src/engine/routes/types.ts`, `src/engine/routes/graph.ts`, `src/engine/index.ts`, `tests/engine/routes/graph.test.ts`
- **Covers:** R1, R3, AC1, AC3
- **Done When:** `RouteRemovalPreview`, `RoutePausePreview`, `AirframeRebaseCheck`, `getReachableAirports`, `canConnectRouteToAirframe`, `findOrphanedRoutes`, `previewRouteRemoval`, `previewRoutePause`, and `canRebaseAirframe` implement undirected BFS connectivity anchored at `homeBaseAirportId` (supporting parallel routes by `assignmentId`, missing-airframe and `null`-home-base handling, active-subgraph vs. full-graph invariants, and UTF-16-sorted outputs); unit tests verify chaining (`GRU <-> NAT` + `GRU <-> REC` + `REC <-> SSA`), triangular one-way loops, parallel-edge resilience, disconnected rejection, bridge removal pruning + auto-pausing, bridge pause cascading, and inside/outside/paused-only/`null`-base rebasing at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `src/engine/routes/types.ts` (`RouteRemovalPreview`, `RoutePausePreview`, `AirframeRebaseCheck`) and `src/engine/routes/graph.ts` (`getReachableAirports`, `canConnectRouteToAirframe`, `findOrphanedRoutes`, `previewRouteRemoval`, `previewRoutePause`, `canRebaseAirframe`), re-exported via `src/engine/index.ts`. Coverage: `graph.ts` 98.78% lines / 97.56% branches. Verifier added 11 adversarial tests (`34/34` passing), 0 blockers, 2 nits.

## T3: Unify 600-hour airframe utilization budget, block-time accounting, and route validation

- **Status:** `done`
- **Scope:** `src/engine/fleet/config.ts`, `src/engine/fleet/lifecycle.ts`, `src/engine/fleet/restrictions.ts`, `src/engine/routes/config.ts`, `src/engine/routes/types.ts`, `src/engine/routes/utilization.ts`, `src/engine/index.ts`, `tests/engine/routes/utilization.test.ts`, `tests/engine/fleet/restrictions.test.ts`, `tests/engine/fleet/lifecycle.test.ts`
- **Covers:** R1, R4, AC1, AC4
- **Done When:** `MAX_UTILIZATION_HOURS_PER_TURN = 600` (`MAX_AIRFRAME_UTILIZATION_MINUTES = 36_000`) is unified; `AirframeUtilization`, `getDirectionLegMultiplier`, `computeRouteBlockMinutes` (returning `0` on non-positive/non-finite frequency), and `computeAirframeUtilization` (returning zero-utilization summary on missing airframe/model) compute round-trip (`2x`) vs. one-way (`1x`) block + turnaround minutes for `'active'` routes only; `advanceFleetTurn` skips `'paused'` routes and applies `directionMode` to flight hours; `validateRouteAssignment` runs Check 8 in exact 3-step order (plain-record/key check -> required active-cabin fares with unified copy -> remaining non-required/cargo fare integer check), enforces positive safe-integer `frequencyPerTurn`, `cargoRatePerTon` rules (`'CARGO_RATE_INVALID'`), and `36_000`-minute cap with finite and non-finite calm copy (bypassing utilization for `'paused'` routes); `fleet/lifecycle.ts` has zero imports from `routes/`; unit tests pass at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Unified `MAX_UTILIZATION_HOURS_PER_TURN = 600` / `MAX_AIRFRAME_UTILIZATION_MINUTES = 36_000` (`routes/config.ts`), added `AirframeUtilization` (`routes/types.ts`) and `routes/utilization.ts` (`getDirectionLegMultiplier`, `computeRouteBlockMinutes`, `computeAirframeUtilization`), updated `lifecycle.ts` (`paused` = 0h, `round_trip` = `2x`) and `restrictions.ts` (3-step Check 8, Check 8b, integer Check 9, `36_000`m Check 10). Coverage: `fleet/config.ts`, `routes/config.ts`, `routes/utilization.ts` 100%/100%, `lifecycle.ts` 100%/98.57%, `restrictions.ts` 100%/99.27%. Verifier added adversarial tests (`42/42` passing), 0 blockers, 3 nits.

## T4: Implement granular onboard service scoring, haul-weighted quality blending, and variable service cost

- **Status:** `done`
- **Scope:** `src/engine/routes/config.ts`, `src/engine/routes/types.ts`, `src/engine/routes/service.ts`, `src/engine/index.ts`, `tests/engine/routes/service.test.ts`
- **Covers:** R1, R5, AC1, AC5
- **Done When:** `HaulBucket`, `PartialOnboardServiceByCabin`, `ONBOARD_SERVICE_ITEMS`, `EMPTY_ONBOARD_SERVICE_PROFILE`, `classifyHaulBucket` (mapping `NaN`/`<= 0` to `'short_haul'` and `+Infinity` to `'long_haul'`), `normalizeOnboardServiceProfile`, `computeOnboardServiceScore`, `blendCabinQuality` (clamping both inputs to `[0, 1]` before blending with `0.15 / 0.22 / 0.30` and clamping output to `[0.1, 1.0]`), and `computePerPassengerServiceCost` implement exact R5 tables without modifying `src/engine/fleet/cabin.ts`; unit tests verify haul boundaries, `NaN`/infinite edge cases, cabin expectations, monotonicity, omitted-profile defaults, and cost totals at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `HaulBucket`, `PartialOnboardServiceByCabin` (`routes/types.ts`), frozen R5 weight/cost tables (`routes/config.ts`), and `routes/service.ts` (`classifyHaulBucket`, `normalizeOnboardServiceProfile`, `computeOnboardServiceScore`, `blendCabinQuality`, `computePerPassengerServiceCost`), re-exported via `src/engine/index.ts`. Coverage: `routes/config.ts` and `routes/service.ts` 100%/100%. Verifier added full table & edge-case tests (`20/20` passing), 0 blockers, 3 nits.

## T5: Update passenger and cargo edge projection for direction modes, pause status, and blended quality

- **Status:** `done`
- **Scope:** `src/engine/routes/config.ts`, `src/engine/fleet/projectEdges.ts`, `src/engine/cargo/types.ts`, `src/engine/cargo/project.ts`, `src/engine/index.ts`, `tests/engine/fleet/projectEdges.test.ts`, `tests/engine/cargo/project.test.ts`
- **Covers:** R1, R6, AC1, AC5
- **Done When:** `ROUTE_RETURN_EDGE_SUFFIX` (`':return'`) and `resolveRouteAssignmentId` are exported from `src/engine/routes/config.ts`; `CargoEdge` adds optional `cargoRatePerTon?: number`; `projectFleetToFlightEdges` and `projectFleetToCargoEdges` skip `'paused'` routes, unrecognized `directionMode`, `assignmentId` ending in `':return'`, non-safe-integer `frequencyPerTurn`, and (for cargo) invalid/null `cargoRatePerTon`, guard `emittedIds` across outbound and return IDs, emit `assignmentId` (`'one_way'`) or `assignmentId` + `${assignmentId}:return` (`'round_trip'`) sorted via `compareUtf16`, populate `CabinOffer.quality` via `blendCabinQuality`, and attach `cargoRatePerTon` on `CargoEdge`; `src/engine/demand/` stays untouched; unit tests pass at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `ROUTE_RETURN_EDGE_SUFFIX` (`':return'`) and `resolveRouteAssignmentId` (`routes/config.ts`), `CargoEdge.cargoRatePerTon?` (`cargo/types.ts`), and updated `fleet/projectEdges.ts` (98.24%/97.75%) and `cargo/project.ts` (98.95%/99%) for `'round_trip'` paired cloned legs, `'paused'` skip, `:return`/direction/integer-freq guards, blended quality, and UTF-16 sorting (`routes/config.ts` 100%/100%). Also fixed a `readonly` assignment in `tests/engine/routes/service.test.ts`. Verifier added adversarial tests (`16/16` passing), 0 blockers, 3 nits.

## T6: Add distance-referenced, exploit-free cargo price elasticity to `resolveCargoTurn`

- **Status:** `done`
- **Scope:** `src/engine/cargo/config.ts`, `src/engine/cargo/resolve.ts`, `src/engine/index.ts`, `tests/engine/cargo/resolve.test.ts`
- **Covers:** R1, R6, AC1, AC5
- **Done When:** `CARGO_REFERENCE_RATE_BASE` (`400`), `CARGO_REFERENCE_RATE_PER_KM` (`0.45`), `CARGO_PRICE_ELASTICITY` (`1.8`), and `CARGO_MAX_DISCOUNT_BOOST` (`1.35`) are exported; `resolveCargoTurn` validates optional `edge.cargoRatePerTon` (`> 0` finite), remains bit-for-bit identical when omitted on all candidate edges, and applies the normalized base-weight-averaged `marketPriceFactor` and squared-price-factor `shareWeight_i = normBase_i * f_i * f_i` (clamping `Math.min(CARGO_MAX_DISCOUNT_BOOST, ...)` before the finite guard so ultra-low positive rates clamp to `1.35`); unit tests verify monopoly overpricing revenue decay, multi-edge cheap-decoy exploit immunity (`allocatedTons_k <= basePotentialTons * f_k`), competitive undercutting, extreme ultra-low/ultra-high rates, exact OD conservation (`1e-9`), and permutation invariance at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added cargo elasticity constants (`cargo/config.ts` 100%/100%) and rate validation + Cauchy-Schwarz-bounded `computeMarketAdjustedDemand` (`cargo/resolve.ts` 97.95%/93.47%), re-exported via `src/engine/index.ts`. Preserves bit-for-bit PR #15 behavior per unpriced OD pair. Verifier added 5 adversarial tests (`25/25` passing), 0 blockers, 2 nits.

## T7: Implement immutable route CRUD and airframe rebasing commands

- **Status:** `done`
- **Scope:** `src/engine/routes/types.ts`, `src/engine/routes/config.ts`, `src/engine/routes/commands.ts`, `src/engine/index.ts`, `tests/engine/routes/commands.test.ts`
- **Covers:** R1, R3, R4, R5, R7, AC1, AC3, AC4, AC5
- **Done When:** `CreateRouteInput`, `UpdateRoutePatch`, `RouteCommandResult`, `PauseRouteResult`, `DeleteRouteResult`, `RebaseAirframeOptions`, `RebaseAirframeResult`, `createRoute`, `updateRoute`, `pauseRoute`, `resumeRoute`, `deleteRoute`, `rebaseAirframe`, and `formatRouteRemovalPreviewMessage` enforce exact ordered checks (validating `fares` shape and normalizing `serviceByCabin` right before `validateRouteAssignment` so required-cabin vs. non-required-cabin fare copy stays unified), wholesale replacement for patched `fares`/`serviceByCabin`, deterministic collision-safe `rt-000001` sequencing, post-command `utilization`, inclusive UTF-16-sorted `pausedRouteIds`/`removedRouteIds`, atomic bridge pruning/auto-pausing with freed minutes, and airport certification/runway checks + `null`-safe copy on rebase without mutating input state; unit tests cover full lifecycle and failure modes at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `ROUTE_ID_PAD_LENGTH` (`6`), `DEFAULT_ROUTE_GROUND_QUALITY` (`0.7`), 7 command types (`routes/types.ts`), and `routes/commands.ts` (`createRoute`, `updateRoute`, `pauseRoute`, `resumeRoute`, `deleteRoute`, `rebaseAirframe`, `formatRouteRemovalPreviewMessage`, 99.60%/98.46%/100%), re-exported via `src/engine/index.ts`. Verifier added adversarial tests (`30/30` passing, `tsc --noEmit` green), 0 blockers, 3 nits.

## T8: Implement closed-loop turn cashflow and `resolveSimulationTurn`

- **Status:** `done`
- **Scope:** `src/engine/routes/types.ts`, `src/engine/routes/cashflow.ts`, `src/engine/turn.ts`, `src/engine/index.ts`, `tests/engine/routes/cashflow.test.ts`, `tests/engine/turn.test.ts`
- **Covers:** R1, R8, AC1, AC6
- **Done When:** `RouteFinancialRecord`, `AirlineFinancialSummary`, `TurnFinancialSnapshot`, `SimulationTurnOptions`, `SimulationTurnResult`, `resolveTurnCashflow`, and `resolveSimulationTurn` compute plain-JSON, UTF-16-sorted per-route, per-airline, and system financials (`total* = sum(byAirline.*)`), validate optional `fuelPricePerKg`, exclude inactive airports from `FleetTurnContext.airportCoordsById` (preventing closed-airport fuel leakage), account for retired airframes' final turns and stored airframes' maintenance, update `SimulationState.cashByAirline` immutably, step RNG/turn/modifiers, and preserve `advanceTurn` backwards compatibility; unit tests verify profitable, loss-making (negative cash), cargo-only, mixed, closed-airport, stored-maintenance, and final-turn retirement scenarios deterministically at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added 5 cashflow/turn types (`routes/types.ts`), `routes/cashflow.ts` (`resolveTurnCashflow`, 97.64%/95%), and `resolveSimulationTurn` in `src/engine/turn.ts` (97.72%/92%), re-exported via `src/engine/index.ts`. Preserves `advanceTurn` backwards compatibility, excludes inactive airports from `airportCoordsById`, and updates `cashByAirline` immutably. Verifier added adversarial tests (`28/28` passing, `tsc --noEmit` green), 0 blockers, 4 nits.

## T9: Verify renderer corridor parity for fleet-projected routes and run full verification gate

- **Status:** `in_progress`
- **Scope:** `tests/renderer/viewModel.test.ts`
- **Covers:** R1, R9, AC1, AC6
- **Done When:** Integration tests in `tests/renderer/viewModel.test.ts` confirm `buildGlobeViewModel` renders fleet-projected `'round_trip'` (paired outbound/return legs), `'one_way'`, `'paused'` (excluded), passenger, cargo-only, and mixed routes with `DemandSnapshot` and `CargoSnapshot` cleanly and deterministically without `@/data/*` imports in `src/renderer/**`; full `pnpm run verify` (`lint`, `format:check`, `typecheck`, `test`, `build`, `check:size`, `test:e2e`) exits `0`.
- **Handoff Notes:** _None yet._
