# Spec: Route Management, Home-Base Connected Graphs, Pricing, Granular Service & Turn Cashflow

Feature Slug: `route-management`
Depends On: `specs/demand-engine/`, `specs/static-world-data/`, `specs/multi-era-scaling-corridors/`, `specs/aircraft-purchasing/`

## Goal

Connect the demand and cargo engines (`src/engine/demand/`, `src/engine/cargo/`) with the discrete airframe and parametric cabin foundation (`src/engine/fleet/`) by introducing pure-engine route CRUD and airframe rebasing commands; home-base-anchored connected-graph routing per airframe with atomic bridge pruning and pause cascading; a unified 600-hour (`36_000`-minute) airframe utilization budget; integer route frequencies, per-cabin fares, and price-elastic cargo rates; granular per-cabin onboard amenity toggles (`'free' | 'unavailable'`) that blend with `CabinTemplate` hardware into `CabinOffer.quality` and per-passenger variable cost; and closed-loop turn cashflow updating per-airline cash in `SimulationState`—while keeping `src/engine/demand/` untouched and deferring UI screens and service-profile presets to a dedicated UI spec.

## Non-Goals

- Time-of-day departure/arrival slot timetables or airport `slotCapacity` caps (deferred to a future airport-congestion feature).
- Paid/ancillary onboard amenities (`'paid'` items or buy-on-board pricing) — only `'free' | 'unavailable'` is supported here.
- Airline-level reusable Route Service Profile presets and all `src/ui/` route-creation/pricing/service screens (deferred to the UI spec).
- Modifying `src/engine/demand/` algorithms, nested logit parameters, or `DemandEngineInput` core contracts.
- AI competitor route-creation heuristics, airline loans, debt servicing, or bankruptcy enforcement (only pure engine commands, turn cashflow, and signed per-airline cash balances ship here).
- Save-file schema version bump or `v2 -> v3` migration (no legacy player saves exist; update `src/persistence/schema.ts` in place at `CURRENT_SCHEMA_VERSION = 2`).

## Requirements

- **R1 (Architectural Boundaries, ESLint Rules & Coverage Gates):**
  - Keep `src/engine/demand/` completely untouched.
  - Add pure route-management and cashflow modules under `src/engine/routes/` (plus targeted extensions in `src/engine/fleet/`, `src/engine/cargo/`, `src/engine/state.ts`, and `src/engine/turn.ts`), re-exported via `src/engine/index.ts`, adhering to `src/engine/**` ESLint rules (`globals: {}`, zero `as` casts via `consistent-type-assertions: never`, `prefer-readonly-parameter-types`, `no-param-reassign`, `switch-exhaustiveness-check`, zero source comments, UTF-16 ordering via `compareUtf16`) and `>= 90%` per-file lines/branches coverage in `vitest.config.ts`.
  - Maintain a strictly acyclic file-level import DAG inside `src/engine/`:
    - `fleet/lifecycle.ts` must never import from `routes/`.
    - `fleet/restrictions.ts` may import pure helpers from `routes/utilization.ts` and `routes/config.ts`.
    - `fleet/projectEdges.ts` may import pure helpers from `routes/service.ts` and `routes/config.ts`.
    - `cargo/project.ts` may import `ROUTE_RETURN_EDGE_SUFFIX` from `routes/config.ts`.
    - `routes/` may import from `demand/`, `world/`, `fleet/`, and `cargo/types` (never `cargo/project` or `cargo/resolve`, and `routes/config.ts` / `routes/utilization.ts` / `routes/service.ts` must never import from `fleet/restrictions.ts` or `fleet/projectEdges.ts`).
  - Keep `src/data/` untouched and `src/renderer/**` free of `@/data/*` imports.

- **R2 (Extended Fleet/State Domain Contracts & In-Place v2 Schema — `src/engine/fleet/types.ts`, `src/engine/fleet/orders.ts`, `src/engine/fleet/lifecycle.ts`, `src/engine/state.ts`, `src/engine/turn.ts`, `src/persistence/schema.ts`):**
  - Extend `src/engine/fleet/types.ts`:
    - `RouteDirectionMode = 'round_trip' | 'one_way'`
    - `RouteStatus = 'active' | 'paused'`
    - `OnboardServiceItem = 'light_snack' | 'hot_meal' | 'non_alcoholic_beverages' | 'alcoholic_beverages' | 'headphones' | 'blanket_and_pillow' | 'amenity_kit'`
    - `ServiceAvailability = 'free' | 'unavailable'`
    - `OnboardServiceProfile = Readonly<Record<OnboardServiceItem, ServiceAvailability>>`
    - Add `readonly homeBaseAirportId: string | null` to `AirframeInstance`.
    - Add optional `readonly homeBaseAirportId?: string | null` to `PlaceAircraftOrderRequest` (defaults to `null` when omitted; when non-null, `placeAircraftOrder` validates `ENTITY_ID_PATTERN` and rejects `FORBIDDEN_RECORD_KEYS` with calm copy, and preserves `nextRouteSeq: fleet.nextRouteSeq`).
    - Add `readonly nextRouteSeq: number` to `FleetState` (initialized to `1` in `EMPTY_FLEET_STATE` and `createEmptyFleetState()`; preserved by `advanceFleetTurn` in `src/engine/fleet/lifecycle.ts`).
    - Extend existing `RouteAssignment` (preserving existing `fares` and `groundQuality` fields):
      - `readonly directionMode: RouteDirectionMode`
      - `readonly status: RouteStatus`
      - `readonly frequencyPerTurn: number` (positive safe integer `>= 1`)
      - `readonly cargoRatePerTon: number | null` (positive safe integer `>= 1` when `serviceMode !== 'passenger'`; `null` when `serviceMode === 'passenger'`)
      - `readonly serviceByCabin: Readonly<Partial<Record<CabinClass, OnboardServiceProfile>>>`
    - Add `'CARGO_RATE_INVALID'` to `RouteValidationReasonCode`.
  - Extend `SimulationState` (`src/engine/state.ts`):
    - Add `readonly cashByAirline: Readonly<Record<string, number>>` (finite USD balances; negative values allowed for loss-making airlines; initialized to `{}` in `createInitialState`, with optional `cashByAirline?: Readonly<Record<string, number>>` in `CreateInitialStateOptions`).
    - Existing `advanceTurn(state, fleetContext?) -> SimulationState` remains backwards-compatible and preserves `state.cashByAirline`.
  - Update `src/persistence/schema.ts` in place at `CURRENT_SCHEMA_VERSION = 2` (no migration code):
    - Export `MAX_AIRLINES = 500` via `src/persistence/index.ts`.
    - Validate `AirframeInstance.homeBaseAirportId` (`entityIdSchema.nullable()`), `FleetState.nextRouteSeq` (`positiveSafeIntSchema`), `RouteAssignment.directionMode`, `RouteAssignment.status`, `RouteAssignment.frequencyPerTurn` (`positiveSafeIntSchema`), `RouteAssignment.cargoRatePerTon` (`positiveSafeIntSchema.nullable()` with refinement `serviceMode === 'passenger' ? cargoRatePerTon === null : cargoRatePerTon !== null`), `RouteAssignment.serviceByCabin` (plain-record and `FORBIDDEN_RECORD_KEYS` validation via `isPlainRecord` + `hasForbiddenOwnKey` on both the outer `serviceByCabin` object and each inner `OnboardServiceProfile` object, strict 4-cabin optional keys with `exactOptionalPropertyTypes`-safe transform, each present cabin validated as a `z.strictObject` of all 7 `OnboardServiceItem` keys with `'free' | 'unavailable'`), and `SimulationState.cashByAirline` (`createBoundedRecordMapSchema(entityIdSchema, finiteNumberSchema, MAX_AIRLINES)`).

- **R3 (Home-Base Anchoring & Connected-Graph Airframe Routing — `src/engine/routes/types.ts`, `src/engine/routes/graph.ts`):**
  - Canonical exported types in `src/engine/routes/types.ts`:
    - `RouteRemovalPreview`: `{ readonly targetRouteId: string; readonly orphanedRouteIds: readonly string[]; readonly autoPausedRouteIds: readonly string[] }`
    - `RoutePausePreview`: `{ readonly targetRouteId: string; readonly autoPausedRouteIds: readonly string[] }`
    - `AirframeRebaseCheck`: `{ readonly allowed: true; readonly removedRouteIds: readonly string[] } | { readonly allowed: false; readonly currentHomeBaseId: string | null }`
  - Every airframe maintains two undirected-graph invariants (treating both `'round_trip'` and `'one_way'` routes as undirected edges `(originAirportId, destinationAirportId)`, supporting parallel routes keyed by `assignmentId`):
    1. **Active Subgraph Invariant:** Every `'active'` route assigned to an airframe belongs to the connected component containing `airframe.homeBaseAirportId` in the airframe's undirected graph of `'active'` routes.
    2. **Full Graph Invariant:** Every route (`'active'` or `'paused'`) assigned to an airframe belongs to the connected component containing `airframe.homeBaseAirportId` in the airframe's full undirected route graph.
  - Provide pure graph functions in `src/engine/routes/graph.ts`:
    - `getReachableAirports(homeBaseAirportId, routes)` — BFS from `homeBaseAirportId` over undirected edges of `routes`, returning `ReadonlySet<string>` (always containing `homeBaseAirportId`).
    - `canConnectRouteToAirframe(fleet, airframeId, originAirportId, destinationAirportId)` — returns `true` iff the airframe exists, `airframe.homeBaseAirportId !== null`, and at least one of `originAirportId` or `destinationAirportId` is in `getReachableAirports(airframe.homeBaseAirportId, activeRoutesOfAirframe)` (so the first route on an airframe must touch `homeBaseAirportId`).
    - `findOrphanedRoutes(homeBaseAirportId, routes)` — returns UTF-16-sorted (`compareUtf16`) `assignmentId[]` of routes in `routes` whose endpoints are not in `getReachableAirports(homeBaseAirportId, routes)`.
    - `previewRouteRemoval(fleet, airframeId, routeId): RouteRemovalPreview`:
      - If `airframeId` does not exist in `fleet.airframes`, return `{ targetRouteId: routeId, orphanedRouteIds: [], autoPausedRouteIds: [] }`.
      - If `airframe.homeBaseAirportId === null`, return all remaining routes on `airframeId` (excluding `routeId`) in `orphanedRouteIds` sorted by `compareUtf16`, with `autoPausedRouteIds: []`.
      - Otherwise:
        - `orphanedRouteIds`: remaining routes on `airframeId` (excluding `routeId`) unreachable from `homeBaseAirportId` in the full remaining graph, sorted by `compareUtf16`.
        - `autoPausedRouteIds`: surviving `'active'` routes (excluding `routeId` and `orphanedRouteIds`) unreachable from `homeBaseAirportId` in the remaining `'active'` subgraph (e.g., only connected via `'paused'` routes), sorted by `compareUtf16`.
    - `previewRoutePause(fleet, airframeId, routeId): RoutePausePreview`:
      - If `airframeId` does not exist in `fleet.airframes`, return `{ targetRouteId: routeId, autoPausedRouteIds: [] }`.
      - If `airframe.homeBaseAirportId === null`, return all remaining `'active'` routes on `airframeId` (excluding `routeId`) in `autoPausedRouteIds` sorted by `compareUtf16`.
      - Otherwise, `autoPausedRouteIds` is the UTF-16-sorted list of remaining `'active'` routes on `airframeId` (excluding `routeId`) unreachable from `homeBaseAirportId` in the remaining `'active'` subgraph.
    - `canRebaseAirframe(fleet, airframeId, targetAirportId, clearOrphaned = false): AirframeRebaseCheck`:
      - If the airframe does not exist, return `{ allowed: false, currentHomeBaseId: null }`.
      - If the airframe has zero routes, return `{ allowed: true, removedRouteIds: [] }`.
      - If the airframe has routes and `homeBaseAirportId !== null`:
        - When `activeRoutes.length > 0`, allowed in place (`removedRouteIds: []`) iff `targetAirportId` is in `getReachableAirports(homeBaseAirportId, activeRoutes)`.
        - When `activeRoutes.length === 0` (all routes are `'paused'`), allowed in place (`removedRouteIds: []`) iff `targetAirportId` is in `getReachableAirports(homeBaseAirportId, allRoutes)`.
      - Otherwise rejected (`{ allowed: false, currentHomeBaseId: airframe.homeBaseAirportId }`) unless `clearOrphaned === true`, in which case return `{ allowed: true, removedRouteIds }` with all route IDs on `airframeId` sorted by `compareUtf16`.

- **R4 (Unified 600-Hour Airframe Utilization Budget, Block-Time Accounting & Validation — `src/engine/fleet/config.ts`, `src/engine/fleet/lifecycle.ts`, `src/engine/fleet/restrictions.ts`, `src/engine/routes/utilization.ts`):**
  - Canonical exported type in `src/engine/routes/types.ts`:
    - `AirframeUtilization`: `{ readonly usedMinutes: number; readonly maxMinutes: number; readonly remainingMinutes: number; readonly utilizationRatio: number }`
  - Raise the single unified airframe utilization cap in `src/engine/fleet/config.ts`:
    - `MAX_UTILIZATION_HOURS_PER_TURN = 600` (20 block hours/day across a 30-day turn).
  - Export in `src/engine/routes/config.ts`:
    - `MAX_AIRFRAME_UTILIZATION_MINUTES = MAX_UTILIZATION_HOURS_PER_TURN * 60` (`36_000` minutes).
  - Export in `src/engine/routes/utilization.ts`:
    - `getDirectionLegMultiplier(directionMode)`: `'round_trip' -> 2`, `'one_way' -> 1`.
    - `computeRouteBlockMinutes(distanceKm, cruiseSpeedKts, directionMode, frequencyPerTurn)`: returns `0` if `!Number.isFinite(frequencyPerTurn) || frequencyPerTurn <= 0`; otherwise `computeBlockMinutes(distanceKm, cruiseSpeedKts) * getDirectionLegMultiplier(directionMode) * frequencyPerTurn`, reusing `computeBlockMinutes` from `src/engine/fleet/lifecycle.ts`.
    - `computeAirframeUtilization(fleet, airframeId, resolvedWorld, excludedAssignmentId?): AirframeUtilization`: if `airframeId` is not found in `fleet.airframes` or its model is not found in `resolvedWorld.aircraftModelsById`, returns `{ usedMinutes: 0, maxMinutes: MAX_AIRFRAME_UTILIZATION_MINUTES, remainingMinutes: MAX_AIRFRAME_UTILIZATION_MINUTES, utilizationRatio: 0 }`; otherwise sums `computeRouteBlockMinutes` over `'active'` routes on `airframeId` (skipping `'paused'` routes and `excludedAssignmentId`), returning `{ usedMinutes, maxMinutes: MAX_AIRFRAME_UTILIZATION_MINUTES, remainingMinutes: Math.max(0, MAX_AIRFRAME_UTILIZATION_MINUTES - usedMinutes), utilizationRatio: usedMinutes / MAX_AIRFRAME_UTILIZATION_MINUTES }`.
  - Update `advanceFleetTurn` (`src/engine/fleet/lifecycle.ts`):
    - `computeTurnFlightHours` skips `assignment.status === 'paused'` and applies `directionMode === 'round_trip' ? 2 : 1` to `computeBlockMinutes(...) * frequencyPerTurn`.
  - Update `validateRouteAssignment` (`src/engine/fleet/restrictions.ts`):
    - Check 8 (`CABIN_OR_FARE_INVALID`) in exact 3-step order:
      1. Reject if `assignment.fares` is not a plain record, has any own key in `FORBIDDEN_RECORD_KEYS`, or has any key outside `CABIN_CLASSES` (`"Ticket fares must be positive whole numbers for valid cabin classes."`).
      2. When `serviceMode !== 'cargo'`, verify a valid cabin template exists and every active layout cabin has a positive safe-integer fare (`Number.isSafeInteger(v) && v >= 1`), returning `"Set a valid ticket fare for {cabinLabel} before opening this route."` when missing or invalid.
      3. Verify every remaining own key in `assignment.fares` (unused cabins on passenger/both routes, or any keys in `'cargo'` mode) has a positive safe-integer value (`Number.isSafeInteger(v) && v >= 1`), returning `"Ticket fares must be positive whole numbers for valid cabin classes."`.
    - Check 8b (`CARGO_RATE_INVALID`): when `serviceMode === 'passenger'`, require `cargoRatePerTon === null`; when `serviceMode === 'cargo' || serviceMode === 'both'`, require `Number.isSafeInteger(cargoRatePerTon) && cargoRatePerTon >= 1`.
    - Check 9 (`SCHEDULE_INVALID`): require `Number.isSafeInteger(assignment.frequencyPerTurn) && assignment.frequencyPerTurn >= 1`, `directionMode` in `'round_trip' | 'one_way'`, `status` in `'active' | 'paused'`, and finite `groundQuality` in `[0, 1]`.
    - Check 10 (`UTILIZATION_EXCEEDED`): when `assignment.status === 'active'`, compute `utilization = computeAirframeUtilization(fleet, assignment.airframeId, resolvedWorld, assignment.assignmentId)` and `neededMinutes = computeRouteBlockMinutes(distanceKm, model.cruiseSpeedKts, assignment.directionMode, assignment.frequencyPerTurn)`; reject when `!Number.isFinite(neededMinutes) || !Number.isFinite(utilization.usedMinutes + neededMinutes) || utilization.usedMinutes + neededMinutes > MAX_AIRFRAME_UTILIZATION_MINUTES` with calm copy (`"Insufficient aircraft hours: {neededMinutes} min required, {remainingMinutes} min remaining this turn."` when `neededMinutes` is finite, or `"Insufficient aircraft hours: requested schedule exceeds the 36000 min monthly limit."` when non-finite). When `assignment.status === 'paused'`, utilization check passes.

- **R5 (Granular Onboard Service Matrix, Haul-Weighted Quality Blending & Variable Cost — `src/engine/routes/types.ts`, `src/engine/routes/config.ts`, `src/engine/routes/service.ts`):**
  - Canonical exported types in `src/engine/routes/types.ts`:
    - `HaulBucket = 'short_haul' | 'medium_haul' | 'long_haul'`
    - `PartialOnboardServiceByCabin = Readonly<Partial<Record<CabinClass, Readonly<Partial<OnboardServiceProfile>>>>>`
  - Canonical ordered list `ONBOARD_SERVICE_ITEMS`: `['light_snack', 'hot_meal', 'non_alcoholic_beverages', 'alcoholic_beverages', 'headphones', 'blanket_and_pillow', 'amenity_kit']`.
  - `EMPTY_ONBOARD_SERVICE_PROFILE`: frozen `OnboardServiceProfile` with every item set to `'unavailable'`.
  - `classifyHaulBucket(singleLegFlightMinutes): HaulBucket`:
    - `Number.isNaN(singleLegFlightMinutes)` or `singleLegFlightMinutes < 120` (including `<= 0` and `-Infinity`) -> `'short_haul'`
    - `120 <= singleLegFlightMinutes < 360` -> `'medium_haul'`
    - `singleLegFlightMinutes >= 360` (including `+Infinity`) -> `'long_haul'`
  - Exact haul weights (`SERVICE_ITEM_HAUL_WEIGHT`):
    - `short_haul`: `{ light_snack: 1.0, hot_meal: 0.1, non_alcoholic_beverages: 1.0, alcoholic_beverages: 0.4, headphones: 0.2, blanket_and_pillow: 0.05, amenity_kit: 0.05 }`
    - `medium_haul`: `{ light_snack: 0.7, hot_meal: 0.85, non_alcoholic_beverages: 0.9, alcoholic_beverages: 0.7, headphones: 0.6, blanket_and_pillow: 0.35, amenity_kit: 0.3 }`
    - `long_haul`: `{ light_snack: 0.4, hot_meal: 1.0, non_alcoholic_beverages: 0.7, alcoholic_beverages: 0.85, headphones: 0.8, blanket_and_pillow: 1.0, amenity_kit: 0.95 }`
  - Exact cabin expectation weights (`SERVICE_ITEM_CABIN_WEIGHT`):
    - `economy`: `{ light_snack: 1.0, hot_meal: 0.9, non_alcoholic_beverages: 1.0, alcoholic_beverages: 0.4, headphones: 0.6, blanket_and_pillow: 0.5, amenity_kit: 0.2 }`
    - `premium_economy`: `{ light_snack: 0.8, hot_meal: 1.0, non_alcoholic_beverages: 0.9, alcoholic_beverages: 0.7, headphones: 0.8, blanket_and_pillow: 0.8, amenity_kit: 0.6 }`
    - `business`: `{ light_snack: 0.5, hot_meal: 1.0, non_alcoholic_beverages: 0.7, alcoholic_beverages: 1.0, headphones: 0.9, blanket_and_pillow: 1.0, amenity_kit: 1.0 }`
    - `first`: `{ light_snack: 0.4, hot_meal: 1.0, non_alcoholic_beverages: 0.6, alcoholic_beverages: 1.0, headphones: 1.0, blanket_and_pillow: 1.0, amenity_kit: 1.0 }`
  - `computeOnboardServiceScore(cabin, singleLegFlightMinutes, profile?)`:
    - Missing `profile` defaults to `EMPTY_ONBOARD_SERVICE_PROFILE` (score `0`).
    - For each item, `w(item) = SERVICE_ITEM_HAUL_WEIGHT[haul][item] * SERVICE_ITEM_CABIN_WEIGHT[cabin][item]`.
    - Return `sum_{profile[item] === 'free'} w(item) / sum_{all items} w(item)` in `[0, 1]`.
  - Quality blending (`blendCabinQuality(hardwareQuality, onboardServiceScore, singleLegFlightMinutes)`):
    - `SERVICE_QUALITY_WEIGHT_BY_HAUL`: `{ short_haul: 0.15, medium_haul: 0.22, long_haul: 0.30 }`.
    - Clamp both `hardwareQuality` and `onboardServiceScore` to `[0, 1]` (mapping `NaN` to `0`) prior to blending, then return `clamp((1 - w) * clampedHardware + w * clampedService, 0.1, 1.0)`.
    - Keep `computeCabinQuality` in `src/engine/fleet/cabin.ts` untouched as pure hardware quality.
  - Per-passenger variable service cost (`UNIT_COST_BY_SERVICE_ITEM`, USD per boarded passenger per flown leg):
    - `{ light_snack: 3, hot_meal: 14, non_alcoholic_beverages: 2, alcoholic_beverages: 8, headphones: 3, blanket_and_pillow: 5, amenity_kit: 12 }`.
    - `computePerPassengerServiceCost(profile?)` sums `UNIT_COST_BY_SERVICE_ITEM[item]` for all items marked `'free'` (`0` when `profile` is omitted).
  - `normalizeOnboardServiceProfile(partial?)`: returns a complete `OnboardServiceProfile` defaulting omitted items to `'unavailable'`.

- **R6 (Edge Projection & Cargo Price Elasticity — `src/engine/routes/config.ts`, `src/engine/fleet/projectEdges.ts`, `src/engine/cargo/`):**
  - Export in `src/engine/routes/config.ts`:
    - `ROUTE_RETURN_EDGE_SUFFIX = ':return'` (collision-free with `ENTITY_ID_PATTERN`).
    - `resolveRouteAssignmentId(edgeId: string): string` — strips trailing `ROUTE_RETURN_EDGE_SUFFIX` if present.
  - **Passenger Projection (`projectFleetToFlightEdges`):**
    - Skip any `RouteAssignment` with `status !== 'active'`, `serviceMode === 'cargo'`, unrecognized `directionMode` (must be `'one_way' | 'round_trip'`), `assignmentId` ending in `ROUTE_RETURN_EDGE_SUFFIX`, or non-positive-safe-integer `frequencyPerTurn`.
    - Compute `hardwareQuality = computeCabinQuality(...)`, `serviceScore = computeOnboardServiceScore(section.cabin, flightMinutes, assignment.serviceByCabin[section.cabin])`, and `quality = blendCabinQuality(hardwareQuality, serviceScore, flightMinutes)`.
    - Track `emittedIds` across all emitted IDs (both outbound and return) so no duplicate `FlightEdge.id` can ever be emitted:
      - `directionMode === 'one_way'`: emit 1 directed `FlightEdge` (`id = assignment.assignmentId`, `origin -> dest`).
      - `directionMode === 'round_trip'`: emit 2 directed `FlightEdge`s (`id = assignment.assignmentId`, `origin -> dest`; and `id = "${assignment.assignmentId}:return"`, `dest -> origin`) only when neither ID is already in `emittedIds`.
    - Sort final `FlightEdge[]` by `compareUtf16(id)`.
  - **Cargo Projection (`projectFleetToCargoEdges`) & Price Elasticity (`resolveCargoTurn`):**
    - Extend `CargoEdge` (`src/engine/cargo/types.ts`) with optional `readonly cargoRatePerTon?: number`.
    - In `projectFleetToCargoEdges`: skip `status !== 'active'`, unrecognized `directionMode`, `assignmentId` ending in `ROUTE_RETURN_EDGE_SUFFIX`, non-positive-safe-integer `frequencyPerTurn`, or missing/invalid `cargoRatePerTon` (`!Number.isSafeInteger(rate) || rate < 1`); attach `cargoRatePerTon: assignment.cargoRatePerTon`; guard `emittedIds` for both outbound (`assignment.assignmentId`) and return (`"${assignment.assignmentId}:return"`) IDs; emit 1 `CargoEdge` for `'one_way'` and 2 `CargoEdge`s for `'round_trip'`, sorted by `compareUtf16(id)`.
    - Cargo pricing constants in `src/engine/cargo/config.ts`:
      - `CARGO_REFERENCE_RATE_BASE = 400` (USD/ton)
      - `CARGO_REFERENCE_RATE_PER_KM = 0.45` (USD/ton/km)
      - `CARGO_PRICE_ELASTICITY = 1.8` (`> 1` so overpricing drives revenue monotonically toward `0`)
      - `CARGO_MAX_DISCOUNT_BOOST = 1.35`
    - In `resolveCargoTurn`:
      - Validate `edge.cargoRatePerTon` when `edge.cargoRatePerTon !== undefined`: must be a positive finite number (`> 0`), else return `{ ok: false, message }` with calm copy.
      - For an OD region pair at `distanceKm`, compute `referenceRate = CARGO_REFERENCE_RATE_BASE + CARGO_REFERENCE_RATE_PER_KM * distanceKm`, `baseWeight_i = computeEdgeWeight(edge_i)`, and `maxBaseWeight = max(baseWeight_i)` (normalizing `normBase_i = baseWeight_i / maxBaseWeight` when `maxBaseWeight > 0 && Number.isFinite(maxBaseWeight)`).
      - When every candidate edge omits `cargoRatePerTon`: `marketPriceFactor = 1.0`, `effectivePotentialTons = basePotentialTons`, and `shareWeight_i = normBase_i` (100% bit-for-bit identical to PR #15).
      - When at least one candidate edge supplies `cargoRatePerTon`:
        - For each candidate edge `i`: when `edge.cargoRatePerTon === undefined`, `f_i = 1.0`; otherwise compute `rawFactor = Math.min(CARGO_MAX_DISCOUNT_BOOST, Math.pow(edge.cargoRatePerTon / referenceRate, -CARGO_PRICE_ELASTICITY))` and then `f_i = Number.isFinite(rawFactor) && rawFactor > 0 ? rawFactor : 0` (applying `Math.min` before the finite guard so `+Infinity` from ultra-low positive rates clamps to `CARGO_MAX_DISCOUNT_BOOST`).
        - `marketPriceFactor = clamp((sum_i normBase_i * f_i) / (sum_i normBase_i), 0, CARGO_MAX_DISCOUNT_BOOST)` (or `0` if `sum_i normBase_i <= 0`).
        - `effectivePotentialTons = basePotentialTons * marketPriceFactor`.
        - `shareWeight_i = normBase_i * f_i * f_i`, normalized by `maxShareWeight = max(shareWeight_i)` before dividing by `sum(shareWeight_i / maxShareWeight)` (if `maxShareWeight <= 0`, allocate `0` tons to all edges).
        - By Cauchy-Schwarz, this unconditionally bounds `allocatedTons_k <= basePotentialTons * f_k` for every edge `k` across all capacity/price combinations (eliminating decoy/multi-edge gouging exploits), preserves monopoly elasticity (`marketPriceFactor = f_1`), lets cheaper carriers win share, and maintains exact OD conservation (`od.carriedTons + od.spilledTons === od.potentialTons` and `sum(od.carriedTons) === sum(edge.carriedTons)` within `1e-9`) and permutation invariance.

- **R7 (Immutable Route CRUD & Airframe Rebasing Commands — `src/engine/routes/types.ts`, `src/engine/routes/config.ts`, `src/engine/routes/commands.ts`):**
  - Canonical exported types in `src/engine/routes/types.ts`:
    - `CreateRouteInput`: `{ readonly airframeId: string; readonly airlineId: string; readonly originAirportId: string; readonly destinationAirportId: string; readonly directionMode: RouteDirectionMode; readonly serviceMode: RouteServiceMode; readonly frequencyPerTurn: number; readonly fares?: Readonly<Partial<Record<CabinClass, number>>>; readonly cargoRatePerTon?: number | null; readonly serviceByCabin?: PartialOnboardServiceByCabin; readonly groundQuality?: number }`
    - `UpdateRoutePatch`: `{ readonly frequencyPerTurn?: number; readonly fares?: Readonly<Partial<Record<CabinClass, number>>>; readonly cargoRatePerTon?: number | null; readonly serviceByCabin?: PartialOnboardServiceByCabin; readonly serviceMode?: RouteServiceMode; readonly groundQuality?: number; readonly directionMode?: RouteDirectionMode }`
    - `RouteCommandResult`: `{ readonly ok: true; readonly state: SimulationState; readonly route: RouteAssignment; readonly utilization: AirframeUtilization } | { readonly ok: false; readonly message: string }`
    - `PauseRouteResult`: `{ readonly ok: true; readonly state: SimulationState; readonly pausedRouteIds: readonly string[]; readonly freedMinutes: number } | { readonly ok: false; readonly message: string }`
    - `DeleteRouteResult`: `{ readonly ok: true; readonly state: SimulationState; readonly removedRouteIds: readonly string[]; readonly autoPausedRouteIds: readonly string[]; readonly freedMinutes: number } | { readonly ok: false; readonly message: string }`
    - `RebaseAirframeOptions`: `{ readonly clearOrphaned?: boolean }`
    - `RebaseAirframeResult`: `{ readonly ok: true; readonly state: SimulationState; readonly airframe: AirframeInstance; readonly removedRouteIds: readonly string[] } | { readonly ok: false; readonly message: string }`
  - Provide pure immutable commands in `src/engine/routes/commands.ts` (never mutating input `state`):
    - `createRoute(state, resolvedWorld, input): RouteCommandResult`:
      - Defaults: `fares = {}`, `cargoRatePerTon = null`, `serviceByCabin = {}`, `groundQuality = DEFAULT_ROUTE_GROUND_QUALITY` (`0.7`), `status = 'active'`.
      - Checks in exact order:
        1. Airframe exists, `status === 'active'`, `airframe.ownerId === input.airlineId`.
        2. `airframe.homeBaseAirportId !== null` (else calm unset-home-base message) and `canConnectRouteToAirframe(...)` (else calm disconnected-route message).
        3. Validate `fares` shape (plain record, rejects `FORBIDDEN_RECORD_KEYS`, unknown keys outside `CABIN_CLASSES`, and non-`number` present values with `"Ticket fares must be positive whole numbers for valid cabin classes."`, cloning numeric values as-is into a clean `fares` record so Step 5 emits unified required-cabin vs. non-required-cabin copy) and validate/normalize `serviceByCabin` (plain record on outer and inner objects, rejects `FORBIDDEN_RECORD_KEYS` and invalid cabin/item/availability tokens, normalizing each present cabin via `normalizeOnboardServiceProfile`).
        4. Allocate deterministic `assignmentId = "rt-${String(seq).padStart(6, '0')}"` starting from `state.fleet.nextRouteSeq` (rejecting non-safe-integer or `< 1` or `>= Number.MAX_SAFE_INTEGER` `nextRouteSeq` calmly, and advancing `seq` past any colliding existing `assignmentId`, failing calmly if `seq >= Number.MAX_SAFE_INTEGER`).
        5. Run `validateRouteAssignment` (checking airport availability, role, certification, runway, range, required & non-required cabin fares, cargo rate, integer frequency, and `36_000`-minute utilization budget).
      - Appends the new `'active'` `RouteAssignment`, sets `nextRouteSeq = usedSeq + 1`, and returns `{ ok: true, state: nextState, route, utilization }` where `utilization` is computed on `nextState.fleet`.
    - `updateRoute(state, resolvedWorld, routeId, patch): RouteCommandResult`:
      - Checks in exact order:
        1. `routeId` exists in `state.fleet.routeAssignments` (else fail calmly).
        2. Validate any patched `fares` shape (same plain-record / key / `typeof v === 'number'` check and clean clone as `createRoute`, replacing existing `fares` wholesale when provided and preserving existing `fares` when omitted) and validate/normalize any patched `serviceByCabin` (replacing existing `serviceByCabin` wholesale when provided and preserving existing `serviceByCabin` when omitted).
        3. Build candidate route (topology fields `airframeId`, `originAirportId`, `destinationAirportId` are immutable; when switching `serviceMode` to `'passenger'` and `patch.cargoRatePerTon === undefined`, reset `cargoRatePerTon` to `null`) and validate via `validateRouteAssignment`.
      - Replaces the route immutably and returns `{ ok: true, state: nextState, route, utilization }` where `utilization` is computed on `nextState.fleet`.
    - `pauseRoute(state, resolvedWorld, routeId): PauseRouteResult`:
      - Fails calmly if `routeId` does not exist or is already `'paused'`.
      - Uses `previewRoutePause` to mark `routeId` and all `autoPausedRouteIds` as `'paused'`, computes `freedMinutes` across all newly paused routes, and returns `{ ok: true, state: nextState, pausedRouteIds, freedMinutes }` where `pausedRouteIds` is the inclusive UTF-16-sorted list containing `routeId` and all cascaded IDs.
    - `resumeRoute(state, resolvedWorld, routeId): RouteCommandResult`:
      - Checks in order: (1) `routeId` exists and `route.status === 'paused'` (else calm error); (2) airframe exists, `airframe.status === 'active'`, and `airframe.ownerId === route.airlineId` (else calm error); (3) `airframe.homeBaseAirportId !== null` and `canConnectRouteToAirframe(...)` (else calm unset-home-base or disconnected-route error); (4) `validateRouteAssignment({ fleet: state.fleet, assignment: { ...route, status: 'active' }, resolvedWorld })` (re-checking restrictions, pricing, and utilization).
      - Updates status to `'active'` and returns `{ ok: true, state: nextState, route, utilization }` where `utilization` is computed on `nextState.fleet`.
    - `deleteRoute(state, resolvedWorld, routeId): DeleteRouteResult`:
      - Fails calmly if `routeId` does not exist.
      - Uses `previewRouteRemoval` to remove `routeId` and all `orphanedRouteIds`, marks any `autoPausedRouteIds` as `'paused'`, computes `freedMinutes` from all previously `'active'` removed or auto-paused routes, and returns `{ ok: true, state: nextState, removedRouteIds, autoPausedRouteIds, freedMinutes }` where `removedRouteIds` is the inclusive UTF-16-sorted list containing `routeId` and all `orphanedRouteIds` and `autoPausedRouteIds` is UTF-16-sorted (disjoint from `removedRouteIds`).
    - `rebaseAirframe(state, resolvedWorld, airframeId, targetAirportId, options?): RebaseAirframeResult`:
      - Rejects missing or `'retired'` airframes and missing models; allows `'on_order'`, `'active'`, and `'stored'` airframes.
      - Validates `targetAirportId` exists and is `active` in `resolvedWorld`, model is certified for the airport's regulatory authority, and `maxRunwayFt !== null && model.minRunwayFt <= maxRunwayFt`.
      - Checks `canRebaseAirframe(state.fleet, airframeId, targetAirportId, options?.clearOrphaned ?? false)`, updates `homeBaseAirportId`, removes `removedRouteIds` (UTF-16-sorted) when `clearOrphaned === true`, and returns `{ ok: true, state: nextState, airframe, removedRouteIds }`.
    - `formatRouteRemovalPreviewMessage(originId: string, destId: string, homeBaseId: string | null, preview: Readonly<RouteRemovalPreview>): string | null`: formats calm preview copy per User-Facing Behavior & Copy.

- **R8 (Closed-Loop Turn Cashflow & Simulation Turn Runner — `src/engine/routes/types.ts`, `src/engine/routes/cashflow.ts`, `src/engine/turn.ts`):**
  - Canonical exported types in `src/engine/routes/types.ts`:
    - `RouteFinancialRecord`: `{ readonly assignmentId: string; readonly airframeId: string; readonly airlineId: string; readonly originAirportId: string; readonly destinationAirportId: string; readonly passengersBoarded: number; readonly cargoCarriedTons: number; readonly passengerRevenue: number; readonly cargoRevenue: number; readonly serviceCost: number; readonly grossContribution: number }`
    - `AirlineFinancialSummary`: `{ readonly airlineId: string; readonly passengerRevenue: number; readonly cargoRevenue: number; readonly fuelCost: number; readonly maintenanceCost: number; readonly operatingCost: number; readonly serviceCost: number; readonly netIncome: number }`
    - `TurnFinancialSnapshot`: `{ readonly byRoute: readonly RouteFinancialRecord[]; readonly byAirline: readonly AirlineFinancialSummary[]; readonly totalPassengerRevenue: number; readonly totalCargoRevenue: number; readonly totalOperatingCost: number; readonly totalServiceCost: number; readonly totalNetIncome: number }`
    - `SimulationTurnOptions`: `{ readonly fuelPricePerKg?: number }`
    - `SimulationTurnResult`: `{ readonly ok: true; readonly state: SimulationState; readonly fleetTurn: FleetTurnResult; readonly demandSnapshot: DemandSnapshot; readonly cargoSnapshot: CargoSnapshot; readonly financials: TurnFinancialSnapshot } | { readonly ok: false; readonly message: string }`
  - `resolveTurnCashflow(preTurnFleet, demandSnapshot, cargoSnapshot, fleetEconomics): TurnFinancialSnapshot`:
    - `byRoute`: sorted by `compareUtf16(assignmentId)`, one record per `'active'` pre-turn route, aggregating outbound/return `FlightCabinSnapshot`s and `FlightCargoSnapshot`s mapped via `resolveRouteAssignmentId`, with `serviceCost = sum(snap.passengersBoarded * computePerPassengerServiceCost(route.serviceByCabin[snap.cabin]))`, `cargoRevenue = sum(cargoSnap.carriedTons * route.cargoRatePerTon)` (when `cargoRatePerTon !== null`), and `grossContribution = passengerRevenue + cargoRevenue - serviceCost`.
    - `byAirline`: sorted by `compareUtf16(airlineId)` across all airlines present in pre-turn airframes, routes, demand snapshots, or cargo snapshots (excluding `FORBIDDEN_RECORD_KEYS`), aggregating `passengerRevenue` (including any unmatched demand snapshot revenues with `0` service cost), `cargoRevenue`, `fuelCost` and `maintenanceCost` from `fleetEconomics.byAirframe` matched to pre-turn `airframe.ownerId`, `operatingCost = fuelCost + maintenanceCost`, `serviceCost`, and `netIncome = passengerRevenue + cargoRevenue - operatingCost - serviceCost`.
    - System totals equal the sums across `byAirline`: `totalPassengerRevenue = sum(byAirline.passengerRevenue)`, `totalCargoRevenue = sum(byAirline.cargoRevenue)`, `totalOperatingCost = sum(byAirline.operatingCost)`, `totalServiceCost = sum(byAirline.serviceCost)`, `totalNetIncome = sum(byAirline.netIncome)`.
  - Add `resolveSimulationTurn(state, resolvedWorld, options?): SimulationTurnResult` in `src/engine/turn.ts` (preserving `advanceTurn(state, fleetContext?) -> SimulationState` for backwards compatibility):
    - Validate `options?.fuelPricePerKg` when provided: if `!Number.isFinite(fuelPricePerKg) || fuelPricePerKg < 0`, return `{ ok: false, message: 'Fuel price per kilogram must be a non-negative finite number.' }`.
    - Pipeline on `nextTurn = state.turn + 1`:
      1. Project `flightEdges = projectFleetToFlightEdges(state.fleet, resolvedWorld)` and `cargoEdges = projectFleetToCargoEdges(state.fleet, resolvedWorld)`.
      2. Run `resolveDemandTurn({ ...resolvedWorld.demandInput, flightEdges })` (strictly fleet-projected edges — zero phantom revenue from static scenario preview edges); return `{ ok: false, message }` if `!ok`.
      3. Run `resolveCargoTurn(resolvedWorld, cargoEdges)`; return `{ ok: false, message }` if `!ok`.
      4. Build `FleetTurnContext` from `resolvedWorld`: `currentYear = Math.floor((startYear * 12 + startMonthIndex + nextTurn) / 12)`, `modelsById: resolvedWorld.aircraftModelsById`, `airportCoordsById` built strictly from `resolvedWorld.demandInput.airports` where `airport.active === true && !FORBIDDEN_RECORD_KEYS.includes(airport.id)` (so grounded routes at closed airports incur `0` flight hours and `0` fuel burn matching their `0` projected flights), plus optional `fuelPricePerKg`, and run `fleetTurn = advanceFleetTurn(state.fleet, nextTurn, fleetContext)`.
      5. Run `financials = resolveTurnCashflow(state.fleet, demandSnapshot, cargoSnapshot, fleetTurn.economics)` using pre-turn `state.fleet` so final-turn retired airframes' revenue and operating costs match.
      6. Immutably update `cashByAirline`: clone `state.cashByAirline` (skipping `FORBIDDEN_RECORD_KEYS`) and add each airline's `netIncome` to `(cashByAirline[airlineId] ?? 0)`.
      7. Step `rngState` via `nextRandom`, advance `turn` to `nextTurn`, prune expired modifiers on `worldDelta`, attach `fleet: fleetTurn.fleet` and `cashByAirline`, and return `{ ok: true, state: nextState, fleetTurn, demandSnapshot, cargoSnapshot, financials }`.

- **R9 (Renderer ViewModel Integration Parity — `tests/renderer/viewModel.test.ts`):**
  - Verify `buildGlobeViewModel` handles fleet-projected `'round_trip'` (paired `assignmentId` + `${assignmentId}:return` forming `forwardLeg` and `reverseLeg`), `'one_way'` (single direction), `'paused'` (excluded), passenger, cargo-only, and mixed routes with `DemandSnapshot` and `CargoSnapshot` cleanly, preserving zero `@/data/*` imports in `src/renderer/**`.

## User-Facing Behavior & Copy

Calm US English (`en-US`) engine messages with zero stack traces, internal error codes, or developer jargon:

- Unset home base: `"Assign a home base airport to this aircraft before opening a route."`
- Disconnected route: `"Cannot assign {originId}–{destId} to this aircraft: neither airport connects to its home base ({homeBaseId}) or active route network."`
- Bridge removal preview (`formatRouteRemovalPreviewMessage`, using singular `"route"` for `1` and plural `"routes"` otherwise, returning `null` when both `orphanedRouteIds` and `autoPausedRouteIds` are empty):
  - Orphans only (`homeBaseId !== null`): `"Removing {originId}–{destId} will also unassign {orphanCount} disconnected {route|routes} unreachable from {homeBaseId}."`
  - Orphans only (`homeBaseId === null`): `"Removing {originId}–{destId} will also unassign {orphanCount} disconnected {route|routes}."`
  - Auto-paused only (`orphanCount === 0`, `autoPausedCount > 0`): `"Removing {originId}–{destId} will pause {autoPausedCount} active {route|routes} no longer connected via active flights."`
  - Both orphans and auto-paused: `"Removing {originId}–{destId} will also unassign {orphanCount} disconnected {route|routes} and pause {autoPausedCount} active {route|routes}."`
- Utilization exceeded (finite): `"Insufficient aircraft hours: {neededMinutes} min required, {remainingMinutes} min remaining this turn."`
- Utilization exceeded (non-finite overflow): `"Insufficient aircraft hours: requested schedule exceeds the 36000 min monthly limit."`
- Missing/invalid fare: `"Set a valid ticket fare for {cabinLabel} before opening this route."` (unified across `validateRouteAssignment` and route commands; for invalid non-required/unknown/malformed fares, `"Ticket fares must be positive whole numbers for valid cabin classes."`)
- Missing/invalid cargo rate: `"Set a valid cargo rate per ton before opening a cargo route."`
- Unexpected cargo rate on passenger-only route: `"Cargo rate per ton cannot be set on a passenger-only route."`
- Invalid rebase with active routes (`currentId !== null`): `"Cannot move home base to {targetId} while active routes are connected to {currentId}."`
- Invalid rebase with paused routes only (`currentId !== null`): `"Cannot move home base to {targetId} while routes are connected to {currentId}."`
- Invalid rebase with unset home base (`currentId === null`, routes exist): `"Cannot move home base to {targetId} while routes are assigned to this aircraft."`
- Retired airframe rebase: `"Retired aircraft cannot be rebased."`
- Invalid cargo edge rate: `"Cargo leg rate per ton must be a positive finite number."`
- Invalid fuel price option: `"Fuel price per kilogram must be a non-negative finite number."`

## Acceptance Criteria

- [ ] **AC1 (Layer Boundaries & Purity):** `src/engine/demand/` is untouched; `src/engine/routes/` and updated engine files pass ESLint (`globals: {}`, zero `as` casts, `prefer-readonly-parameter-types`, zero comments), maintain an acyclic file-level import DAG (`fleet/lifecycle.ts` never imports from `routes/`), and achieve `>= 90%` per-file lines/branches coverage; `src/renderer/**` has zero `@/data/*` imports.
- [ ] **AC2 (Domain Contracts & In-Place v2 Schema):** `AirframeInstance.homeBaseAirportId`, `FleetState.nextRouteSeq`, `RouteAssignment` (`directionMode`, `status`, `cargoRatePerTon`, `serviceByCabin`, integer `frequencyPerTurn`), and `SimulationState.cashByAirline` round-trip through `serializeSave`/`deserializeSave` at `CURRENT_SCHEMA_VERSION = 2` with strict validation, outer/inner `FORBIDDEN_RECORD_KEYS` rejection, and bounded caps (`MAX_AIRLINES = 500`), without adding save migrations.
- [ ] **AC3 (Home-Base Graph & Atomic Pruning/Cascading):** Disconnected routes and unset home bases are rejected; chaining via any connected endpoint succeeds; removing a bridge route previews and atomically prunes unreachable routes (and auto-pauses active routes bridged only by paused routes); pausing a bridge cascades pause to orphaned active routes; rebasing inside vs. outside the active/full component behaves as specified (including airport active/certification/runway checks and safe copy when `homeBaseAirportId === null`).
- [ ] **AC4 (Unified 600-Hour Utilization Budget & Strict Fare Validation):** `MAX_UTILIZATION_HOURS_PER_TURN = 600` (`36_000` minutes) is enforced consistently across `utilization.ts`, `restrictions.ts`, and `lifecycle.ts` with round-trip (`2x`) vs. one-way (`1x`), integer `frequencyPerTurn`, paused-route exclusion (`0` minutes / `0` flight hours), and strict `fares` validation across all `serviceMode`s so commands never produce unpersistable states.
- [ ] **AC5 (Pricing, Granular Service & Exploit-Free Cargo Elasticity):** Per-cabin `fares`, `cargoRatePerTon`, and `serviceByCabin` (`'free' | 'unavailable'`) validate cleanly, compute exact haul- and cabin-weighted `onboardServiceScore` and input-clamped `blendCabinQuality` into `CabinOffer.quality` in `[0.1, 1.0]`, compute per-passenger variable service cost, project `'round_trip'` as paired (`assignmentId` + `${assignmentId}:return`) and `'one_way'` as single directed `FlightEdge[]`/`CargoEdge[]` skipping `'paused'` and `:return`-colliding routes, and apply Cauchy-Schwarz-bounded distance-referenced price elasticity in `resolveCargoTurn` when `cargoRatePerTon` is provided (blocking both monopoly and multi-edge decoy overpricing exploits while staying bit-for-bit identical when omitted).
- [ ] **AC6 (Closed-Loop Turn Cashflow & Full Verification):** `resolveSimulationTurn` computes deterministic `passengerRevenue`, `cargoRevenue`, `fuelCost`, `maintenanceCost`, `operatingCost`, `serviceCost`, and `netIncome` (excluding closed airports from flight hours/fuel burn, accounting for retired airframes' final turns and stored airframes' maintenance), updates `SimulationState.cashByAirline` immutably (preserving `advanceTurn` backwards compatibility), projects cleanly through `buildGlobeViewModel`, and `pnpm run verify` (`lint`, `format:check`, `typecheck`, `test`, `build`, `check:size`, `test:e2e`) exits `0`.

## Verification Plan

- Unit & Simulation Tests: Vitest `node` suites (`tests/engine/routes/`, `tests/engine/fleet/`, `tests/engine/cargo/`, `tests/engine/turn.test.ts`, `tests/persistence/`, `tests/renderer/viewModel.test.ts`) at `>= 90%` per-file lines/branches coverage on all covered files.
- Full Gate: `pnpm run verify` (`lint`, `format:check`, `typecheck`, `test`, `build`, `check:size`, `test:e2e`).
