# Tasks: Aircraft Purchasing, Parametric Cabins & Cargo-Capable Fleet Operations

Status values: `pending` | `in_progress` | `split` | `done`

## T1: Define core fleet and catalog domain types and empty-state factory

- **Status:** `done`
- **Scope:** `src/engine/fleet/types.ts`, `src/engine/index.ts`, `tests/engine/fleet/types.test.ts`
- **Covers:** R1, R2, R5, AC1
- **Done When:** `src/engine/fleet/types.ts` defines fleet and catalog types (`RegulatoryAuthority`, `AircraftRole`, `ManufacturerSeed`, `AircraftModelSeed`, `OwnershipType`, `AirframeStatus`, `SeatType`, `CabinAmenities`, `CabinSectionConfig`, `CabinTemplate`, `RouteServiceMode`, `RouteAssignment`, `AirframeInstance`, `ManufacturerBacklogState`, `FleetState`, `EMPTY_FLEET_STATE`, `createEmptyFleetState`) and re-exports them via `src/engine/index.ts`; `tests/engine/fleet/types.test.ts` verifies `createEmptyFleetState()` (`nextAirframeSeq: 1`, fresh mutable-safe collections) and `EMPTY_FLEET_STATE` immutability at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `src/engine/fleet/types.ts` (15 types, `EMPTY_FLEET_STATE`, `createEmptyFleetState` with `nextAirframeSeq: 1` and hardware-only `CabinAmenities`), re-exported via `src/engine/index.ts`, and tested in `tests/engine/fleet/types.test.ts` (100% Stmts/Branch/Funcs/Lines). Independent Verifier reported 0 blockers, 2 nits.

## T2: Wire static aircraft and manufacturer catalog codecs, loader, bundle check, and 4 seed models

- **Status:** `done`
- **Scope:** `src/engine/world/types.ts`, `src/engine/world/resolve.ts`, `src/engine/index.ts`, `src/data/codecs.ts`, `src/data/fetchDataset.ts`, `src/data/index.ts`, `public/data/manifest.json`, `public/data/world/manufacturers.json`, `public/data/world/aircraft-models.json`, `scripts/check-bundle-size.mjs`, `tests/helpers/loadDiskDataset.ts`, `tests/data/`, `tests/engine/world/resolve.test.ts`, `tests/renderer/viewModel.test.ts`
- **Covers:** R1, R2, AC1, AC2
- **Done When:** `WorldSeed` and `ResolvedWorld` carry `manufacturers`/`aircraftModels` (`manufacturersById`/`aircraftModelsById`); `src/data/codecs.ts` and `src/data/fetchDataset.ts` decode/encode/fetch `manufacturers.json` and `aircraft-models.json` with FK, canonical UTF-16 `certifications`, year-bound (`<= 2200`), duplicate-ID, and role-geometry validation; `public/data/world/` seeds 3 manufacturers (`airbus`, `boeing`, `comac`) and 4 2026 models (`a320neo`, `b787_9`, `b777f`, `c919`); `scripts/check-bundle-size.mjs` requires `manufacturers` and `aircraftModels` in `worldFiles`; all updated fixture tests and new codec/parity tests pass at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `manufacturers`/`aircraftModels` to `WorldSeed` and `manufacturersById`/`aircraftModelsById` (shallow-cloned, skipping `FORBIDDEN_RECORD_KEYS`) to `ResolvedWorld`. Extended `src/data/codecs.ts` (`codecs.ts` 96.19%/94.85%), `fetchDataset.ts` (98.59%/98.21%), `resolve.ts` (100%/96.91%), `manifest.json`, `check-bundle-size.mjs` (13 JSON, 10.51 KiB gzipped), and seeded `airbus`, `boeing`, `comac` + `a320neo`, `b777f`, `b787_9`, `c919` (`CAAC`-only). Verifier added adversarial codec tests (`15/15` passing), 0 blockers, 2 nits.

## T3: Implement parametric cabin geometry calculator, default templates, and cabin quality scoring

- **Status:** `done`
- **Scope:** `src/engine/fleet/config.ts`, `src/engine/fleet/cabin.ts`, `src/engine/index.ts`, `tests/engine/fleet/cabin.test.ts`
- **Covers:** R1, R3, AC1, AC3
- **Done When:** `src/engine/fleet/config.ts` exports cabin/quality constants (`MIN_SEAT_WIDTH_BY_CABIN`, `MIN_PITCH_BY_CABIN`, span/score tables); `calculateCabinLayout(model, sections)` validates role, unique cabins, `lengthShare`, `abreastLayout` (`aisleCount + 1` blocks), width/pitch floors, `rows >= 1`, and `maxExitLimit` with calm formatted copy; `buildDefaultCabinTemplate` builds exact deterministic defaults (`[base, base + rem, base]` center-remainder widebody split, integer pitch scaling, `seatType: 'standard'`, hardware-only all-off `{ wifi: false, power: false, ife: false }` amenities) and returns `null` for freighters or degenerate unbuildable models; `computeCabinQuality` combines cabin geometry and installed hardware amenities (`wifi`, `power`, `ife`) monotonically into `[0.1, 1.0]`; unit tests pass at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `src/engine/fleet/config.ts` (100% Stmts/Branch/Funcs/Lines) and `src/engine/fleet/cabin.ts` (97.75% Lines / 97.36% Branch: `calculateCabinLayout`, `buildDefaultCabinTemplate`, `computeCabinQuality`), re-exported via `src/engine/index.ts`. Verifier added adversarial edge-case tests (`20/20` passing in `cabin.test.ts`), 0 blockers, 3 nits.

## T4: Implement airframe operating costs, market-value depreciation, and fleet economics summary

- **Status:** `done`
- **Scope:** `src/engine/fleet/config.ts`, `src/engine/fleet/types.ts`, `src/engine/fleet/economics.ts`, `src/engine/index.ts`, `tests/engine/fleet/economics.test.ts`
- **Covers:** R1, R4, AC1, AC4
- **Done When:** `computeAgingMultiplier`, `computeAirframeOperatingCost` (with optional `statusOverride`), `computeAirframeMarketValue` (`0` for `'on_order'`, scrap-floored depreciation for delivered statuses), and `summarizeFleetEconomics` (with optional `operatingStatusByAirframe`, graceful missing-model skip, UTF-16-sorted `byAirframe`) implement exact R4 formulas; unit tests cover all statuses, out-of-production depreciation, missing models, and scrap-floor boundaries at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added economics constants (`config.ts`), types (`types.ts`: `AirframeOperatingCost`, `AirframeEconomicsRecord`, `FleetEconomicsSummary`), and `src/engine/fleet/economics.ts` (`computeAgingMultiplier`, `computeAirframeOperatingCost`, `computeAirframeMarketValue`, `summarizeFleetEconomics`), re-exported via `src/engine/index.ts`. All 3 files at 100% Stmts/Branch/Funcs/Lines; `pnpm run verify:fast` exited `0`. Verifier added adversarial tests (`21/21` passing in `economics.test.ts`), 0 blockers, 4 nits.

## T5: Implement manufacturer ordering and backlog queue

- **Status:** `done`
- **Scope:** `src/engine/fleet/config.ts`, `src/engine/fleet/types.ts`, `src/engine/fleet/orders.ts`, `src/engine/index.ts`, `tests/engine/fleet/orders.test.ts`
- **Covers:** R1, R5, AC1, AC5
- **Done When:** `placeAircraftOrder` validates `ownerId`, `[launchYear, endOfProductionYear]` gating, finite `availableCash` check (`NaN`/insufficient rejected calmly), freighter `null` vs. passenger/combi template binding (scanning valid existing templates in UTF-16 order or appending `buildDefaultCabinTemplate` with collision-free suffix, rejecting calmly if `null`), deterministic `af-000001` sequencing, and `deliveryTurn = currentTurn + baseLeadTurns + Math.floor(queuedUnits / monthlyProductionRate)` backlog incrementing with calm confirmation copy; unit tests pass at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `placeAircraftOrder` (`src/engine/fleet/orders.ts`), `PlaceAircraftOrderRequest`/`PlaceAircraftOrderResult` (`src/engine/fleet/types.ts`), and `TEMPLATE_ID_MAX_LENGTH`/`AIRFRAME_ID_PAD_LENGTH` (`src/engine/fleet/config.ts`), re-exported via `src/engine/index.ts`. All 3 files at 100% Stmts/Branch/Funcs/Lines; lint/format/typecheck/build/check:size green. Verifier added adversarial tests (`14/14` passing in `orders.test.ts`), 0 blockers, 4 nits.

## T6: Implement airframe turn lifecycle and shared block-time helper

- **Status:** `done`
- **Scope:** `src/engine/fleet/config.ts`, `src/engine/fleet/types.ts`, `src/engine/fleet/lifecycle.ts`, `src/engine/index.ts`, `tests/engine/fleet/lifecycle.test.ts`
- **Covers:** R1, R5, AC1, AC5
- **Done When:** `computeBlockMinutes(distanceKm, cruiseSpeedKts)` and `advanceFleetTurn(fleet, nextTurn, context)` transition `on_order -> active` at `deliveryTurn` (decrementing `queuedUnits` clamped `>= 0`, `0` operating cost on delivery turn), accumulate `nextAgeTurns` and `flightHours`, degrade `condition` using `nextAgeTurns` for active and stored airframes, retire expired/worn airframes while removing their `routeAssignments`, compute `FleetEconomicsSummary` using pre-retirement operating status and post-turn market value, and emit UTF-16-sorted delivery and retirement `FleetTurnNotification`s without mutating input state; unit tests pass at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added lifecycle constants (`config.ts`), types (`types.ts`: `FleetTurnContext`, `FleetTurnNotificationKind`, `FleetTurnNotification`, `FleetTurnResult`), and `src/engine/fleet/lifecycle.ts` (`computeBlockMinutes`, `advanceFleetTurn`), re-exported via `src/engine/index.ts`. Coverage: `lifecycle.ts` 99.15%/95.23%, `config.ts` and `types.ts` 100%/100%. Verifier added 4 adversarial tests (`17/17` passing in `lifecycle.test.ts`), 0 blockers, 4 nits.

## T7: Implement operational/regulatory route validation and passenger FlightEdge projection

- **Status:** `done`
- **Scope:** `src/engine/fleet/config.ts`, `src/engine/fleet/types.ts`, `src/engine/fleet/restrictions.ts`, `src/engine/fleet/projectEdges.ts`, `src/engine/index.ts`, `tests/engine/fleet/restrictions.test.ts`, `tests/engine/fleet/projectEdges.test.ts`
- **Covers:** R1, R6, AC1, AC6
- **Done When:** `resolveRegulatoryAuthority` and `isCertifiedForAuthority` map ISO-2 country codes (`FAA`, `EASA`, `UK_CAA`, `CAAC`, `ANAC`, `JCAB`, `DEFAULT`); `validateRouteAssignment` enforces checks 1–10 in deterministic order (active airframe, ownership mismatch, airport availability, role/serviceMode compatibility with readable `{serviceModeLabel}`, origin-then-destination certification and resolved `maxRunwayFt` blocking `null` runways, range, positive safe-integer fares, schedule/groundQuality bounds, and `480`-hour utilization cap replacing same `assignmentId`); `projectFleetToFlightEdges` skips invalid/duplicate assignments and emits UTF-16-sorted `FlightEdge[]` passing `resolveDemandTurn` without modifying `src/engine/demand/`; unit tests pass at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `MAX_UTILIZATION_HOURS_PER_TURN`/`SERVICE_MODE_LABELS`/`EASA_COUNTRY_CODES` (`config.ts`), `RouteValidationReasonCode`/`ValidateRouteAssignmentInput`/`RouteValidationResult` (`types.ts`), `src/engine/fleet/restrictions.ts` (100% Lines / 99.1% Branch), and `src/engine/fleet/projectEdges.ts` (98.9% Lines / 97.14% Branch), re-exported via `src/engine/index.ts`. Independent Verifier reported 0 blockers, 4 nits.

## T8: Implement sibling cargo demand engine and belly/freighter allocation

- **Status:** `done`
- **Scope:** `src/engine/cargo/types.ts`, `src/engine/cargo/config.ts`, `src/engine/cargo/project.ts`, `src/engine/cargo/resolve.ts`, `src/engine/index.ts`, `tests/engine/cargo/`
- **Covers:** R1, R7, AC1, AC7
- **Done When:** `src/engine/cargo/` implements `computeEffectiveCargoTons` (returning `0` for incompatible role/mode or invalid distance, tapering above `75%` range), `projectFleetToCargoEdges`, and `resolveCargoTurn(resolvedWorld, cargoEdges)` validating edges (including unknown airports), deduplicating bridges, evaluating only directly connected active bridged region pairs with symmetric affinity lookup, allocating proportionally with capacity clamping and exact OD conservation (`carriedTons + spilledTons === potentialTons`), and returning UTF-16-sorted `CargoSnapshot`; unit tests cover validation, freighter-only, belly-cargo, mixed routes, range taper, conservation, and permutation invariance at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `src/engine/cargo/` (`types.ts`, `config.ts`, `project.ts` 96.2%/96.42%, `resolve.ts` 98.06%/94.44%), re-exported via `src/engine/index.ts` (`src/engine/demand/` untouched). Verifier added 2 adversarial tests (multi-airport congested+uncongested hub conservation and zero-potential OD; `10/10` passing in `resolve.test.ts`), 0 blockers, 4 nits.

## T9: Wire SimulationState fleet ownership, advanceTurn integration, and in-place v2 persistence schema

- **Status:** `done`
- **Scope:** `src/engine/state.ts`, `src/engine/turn.ts`, `src/engine/index.ts`, `src/persistence/schema.ts`, `src/persistence/index.ts`, `tests/engine/turn.test.ts`, `tests/engine/adversarial.test.ts`, `tests/persistence/storage.test.ts`, `tests/persistence/migrations.test.ts`, `tests/persistence/adversarial.test.ts`
- **Covers:** R8, AC8
- **Done When:** `SimulationState` owns `fleet: FleetState` initialized by `createEmptyFleetState()` in `createInitialState`; `advanceTurn(state, fleetContext?)` immutably advances fleet when `fleetContext` is supplied and preserves `state.fleet` when omitted; `src/persistence/schema.ts` validates `fleet` in place at `CURRENT_SCHEMA_VERSION = 2` with `z.strictObject`, `FORBIDDEN_RECORD_KEYS` rejection, unique ID checks, field/fare safe-integer bounds, and bounded caps (`5_000` airframes, `1_000` templates, `10_000` assignments, `500` backlog models) without adding save migrations; engine and adversarial persistence tests pass at `>= 90%` per-file coverage with `pnpm run verify:fast` green.
- **Handoff Notes:** Added `SimulationState.fleet` (`state.ts`, 100%/100%), optional `fleetContext` on `advanceTurn` (`turn.ts`, 100%/100%), and in-place v2 `fleetStateSchema` + cap constants (`schema.ts`, re-exported via `src/persistence/index.ts`, no migrations). Verifier added comprehensive adversarial persistence tests (`30/30` passing in `tests/persistence/adversarial.test.ts`), 0 blockers, 3 nits.

## T10: Add renderer cargo corridor view-model parity and run full verification

- **Status:** `done`
- **Scope:** `src/renderer/types.ts`, `src/renderer/viewModel.ts`, `tests/renderer/viewModel.test.ts`
- **Covers:** R1, R7, AC1, AC7, AC8
- **Done When:** `RouteLegVM` and `RouteCorridorVM` expose optional `cargoCarriedTons`, `cargoCapacityTons`, `cargoSpilledTons`, and `cargoLoadFactor`; `buildGlobeViewModel(world, snapshot, turnNumber, cargoSnapshot?)` preserves bit-for-bit output when `cargoSnapshot` is omitted, registers cargo-only airlines in `airlineIds`/`airlinesById`, folds multi-edge cargo legs, attaches cargo onto mixed legs without altering passenger `colorHex`/`loadFactor`, supports hybrid passenger/cargo corridors and bidirectional freighter-only corridors (`flightEdgeIds: []`, `cabinMask: 0`, bottleneck `cargoLoadFactor`, lane fanning, `routeCount`, coincident warnings), and updates `isRouteVisible` for `spillOnly` under `cabinClass === 'ALL'`; unit tests pass at `>= 90%` per-file coverage, and full `pnpm run verify` (including `test:e2e`) exits `0`.
- **Handoff Notes:** Added optional `cargo*` fields on `RouteLegVM`/`RouteCorridorVM` (`src/renderer/types.ts`), cargo folding/hybrid/freighter-only corridor parity in `buildGlobeViewModel`, and `spillOnly` update in `isRouteVisible` (`src/renderer/viewModel.ts`, 97.81% Lines / 91.53% Branch). Verifier added adversarial tests (`27/27` passing in `tests/renderer/viewModel.test.ts`), 0 blockers, 3 nits.
