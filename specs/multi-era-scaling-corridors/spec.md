# Spec: Multi-Era Scaling, Bidirectional Corridors & Date-Driven Airports

Feature Slug: `multi-era-scaling-corridors`
Depends On: `specs/demand-engine/`, `specs/rendering-engine/`, `specs/static-world-data/`

## Goal

Prepare `AirlineManager`'s demand engine, world lifecycle resolution, data codecs, and globe UI for a 1,200-airport multi-era world by pruning dormant regions in path discovery, auditing remaining $O(R^2)$ demand work, gating airport availability from `openedYear`/`closedYear`, supporting historical scenario start years against the single canonical `world/` catalog, and collapsing opposite-direction same-airline flight edges into single bidirectional corridors with dual-leg inspection.

## Non-Goals

- Merging or removing directed `FlightEdge` legs inside `src/engine/demand/` (asymmetric fares, jet-stream durations, one-way demand, and directional capacity bottlenecks remain strictly directed).
- Changing `totalSystemPotentialDemand` semantics or breaking golden Turn 0 / 5 / 11 snapshots.
- Shipping the 1,200-airport dataset or new historical scenario JSON files (this feature prepares the engine, codec, renderer, and UI contracts).
- Adding zoom-based airport LOD tiers, Web Worker offloading, or GPU color-ID picking.
- Modifying `src/persistence/` save schema version or save format.

## Requirements

- **R1 (Active-Region Pruning in `src/engine/demand/paths.ts`):**
  - Inside `buildPathGraphIndex`, derive two deterministic sorted subsets alongside `outgoingEdgesByAirport`:
    - `servedOriginRegions`: bridged regions linked (via `originBridgesByRegion`) to at least one active airport present as a key in `outgoingEdgesByAirport`.
    - `servedDestRegions`: bridged regions linked (via `destBridgesByAirport`) to at least one active airport appearing as `edge.destinationAirportId` on an active-to-active `FlightEdge` in `outgoingEdgesByAirport`.
  - Iterate `discoverPhysicalPaths` over `servedOriginRegions` only, and pass `servedDestRegions` (instead of all `bridgedRegions`) into `computeOriginBounds` so dormant airports and unserved regions incur zero $O(R^2)$ Haversine work.
  - Because `outgoingEdgesByAirport` already excludes edges touching inactive airports, output must remain bit-for-bit identical to the current implementation for all existing test cases.

- **R2 (Synthetic Scale Benchmark & Conditional $O(R^2)$ Audit in `src/engine/demand/`):**
  - Benchmark `resolveDemandTurn` latency and heap usage against a deterministic synthetic **400-region / 1,200-airport / 200-directed-edge** world with ~30–60 active airports (remaining airports dormant, unserved regions bridged only to dormant airports or without edges).
  - Preserve exact `totalSystemPotentialDemand` and golden Turn 0 / 5 / 11 snapshots.
  - Target interactive turn latency budget: **<= 500 ms** measured un-instrumented in Node (`vitest run --no-coverage`); record measured latency and informational `process.memoryUsage().heapUsed` delta (noting GC variance without `--expose-gc`) in task handoff notes. Do not assert the `<= 500 ms` wall-clock cap inside CI/coverage unit tests.
  - If un-instrumented latency exceeds `500 ms`, introduce a zero-allocation scalar potential helper (`computeOdPotentialTotal`) in `src/engine/demand/potential.ts` and call it from `computePotentialMarkets` (`src/engine/demand/resolve.ts`) for unreachable region pairs so `bySegment` objects are only materialized for reachable OD pairs—preserving bit-for-bit identical `totalSystemPotentialDemand` and all demand invariants. If latency is already `<= 500 ms`, leave `potential.ts` and `resolve.ts` untouched.

- **R3 (Keep Engine Strictly Directed):**
  - Do not merge `FlightEdge` legs or alter directional choice, spillover, or snapshot contracts inside `src/engine/demand/`.

- **R4 (Canonical Bidirectional Corridor Grouping in `src/renderer/`):**
  - Replace `RouteArcVM` with `RouteCorridorVM` (and add `RouteLegVM`) in `src/renderer/types.ts`, keeping the `GlobeViewModel.routes` and `GlobeViewModel.routesById` property names.
  - Group active, non-coincident directed `FlightEdge`s by `(airlineId, minAirportId, maxAirportId)` where `compareUtf16(minAirportId, maxAirportId) < 0`.
  - Canonical corridor ID: `` `${airlineId}|${minAirportId}|${maxAirportId}` ``.
  - Canonical orientation: `startUnit` is `minAirportId`'s unit vector and `endUnit` is `maxAirportId`'s unit vector.
  - `RouteLegVM` carries: `originAirportId`, `destinationAirportId`, `flightEdgeIds` (sorted `compareUtf16`), `cabinMask`, `seatsOffered`, `passengersBoarded`, `localPassengers`, `connectingPassengers`, `roundTripPassengers`, `oneWayPassengers`, `passengersBySegment`, `loadFactor`, `revenue`, `spilledDemand`, `colorHex`, and `cabins: Readonly<Partial<Record<CabinClass, CabinSliceVM>>>`. If multiple directed edges share the same `(airlineId, originAirportId, destinationAirportId)`, deterministically fold them into that leg by summing all volume metrics (`seatsOffered`, `passengersBoarded`, `localPassengers`, `connectingPassengers`, `roundTripPassengers`, `oneWayPassengers`, each `passengersBySegment` field, `revenue`, `spilledDemand`) and summing matching per-cabin `CabinSliceVM` volumes/revenue/spill (never `Math.max` within the same direction), recomputing `loadFactor = seatsOffered > 0 ? passengersBoarded / seatsOffered : 0` and `colorHex = getRouteLoadColorHex(loadFactor, spilledDemand)` at both leg and per-cabin level.
  - `RouteCorridorVM` carries: `id`, `airlineId`, `airlineName`, `minAirportId`, `maxAirportId`, `startUnit`, `endUnit`, `distanceKm`, `angularSeparationRad`, `archHeight`, `apexRadius`, `laneRank`, `forwardLeg: RouteLegVM | null` (`minAirportId -> maxAirportId`), `reverseLeg: RouteLegVM | null` (`maxAirportId -> minAirportId`), plus combined/bottleneck aggregates:
    - `cabinMask`: bitwise OR of present legs' masks.
    - `seatsOffered`, `passengersBoarded`, `localPassengers`, `connectingPassengers`, `roundTripPassengers`, `oneWayPassengers`, `passengersBySegment`, `revenue`, `spilledDemand`: sum across present legs (`forward + reverse`).
    - `loadFactor`: worst-case (bottleneck) leg (`Math.max(forwardLeg.loadFactor, reverseLeg.loadFactor)` across present legs; single leg's LF if one-way; `0` if neither).
    - `colorHex`: `getRouteLoadColorHex(loadFactor, spilledDemand)` (using bottleneck LF and `forwardSpill + reverseSpill > 0`).
    - `cabins`: per-cabin `CabinSliceVM` merged across present legs offering that cabin (volumes/revenue/spill summed, `loadFactor` = `Math.max` over legs offering that cabin, `colorHex` recomputed from merged bottleneck LF and summed spill).
  - `resolveRouteSlice(corridor, cabinFilter)` returns the corridor-level aggregate for `'ALL'` or `corridor.cabins[cabinFilter] ?? null` for a specific cabin.
  - `resolveLegSlice(leg, cabinFilter)` returns the leg's metrics for `'ALL'` or `leg.cabins[cabinFilter] ?? null` for a specific cabin.
  - `isRouteVisible(corridor, filters)` returns `true` iff airline matches (or `'ALL'`), at least one leg offers the selected cabin (or `'ALL'`), and when `spillOnly` is true, `slice.spilledDemand > 0`.
  - Lateral lane fanning (`assignRouteLaneRanks`): group corridors by undirected airport pair `(minAirportId, maxAirportId)`, sort siblings deterministically by `compareUtf16(a.airlineId, b.airlineId)`, and assign `laneRank = idx - (count - 1) / 2` (zero opposite-direction fanning for the same carrier, no `dirSign` flip needed because `startUnit -> endUnit` is always canonical).
  - `AirportNodeVM.routeCount` counts unique served corridors touching that airport (matching Airport Overview rows); `boardedTotal` and `spilledTotal` continue summing all directed legs touching that airport.
  - Both `airports` and `routes` remain filtered to active airports only (so inactive airports and corridors touching them are omitted from `GlobeViewModel.airports`, `GlobeViewModel.airportsById`, `GlobeViewModel.bridges`, `GlobeViewModel.routes`, `GlobeViewModel.routesById`, and `regionsById[id].airportIds`).

- **R5 (Renderer & Picking Parity):**
  - `src/renderer/globe/overlays/routesOverlay.ts` (WebGL) and `src/renderer/fallback/canvas2dGlobe.ts` (Canvas2D) render exactly one arc per visible corridor in `vm.routes`.
  - Both renderers drive:
    - Arc width/thickness from combined corridor volume (`slice.seatsOffered`): keep WebGL `halfWidthPx = 1.15 + Math.min(1, seatsOffered / 20_000) * 0.9` (plus existing selection/hover/adjacency boosts), and update Canvas2D default `lineWidth` to scale from the same `Math.min(1, seatsOffered / 20_000)` volume factor (e.g., `1.2 + volumeFactor * 1.4` base, plus existing selection/hover/adjacency boosts).
    - Arc color emphasis from bottleneck load factor and combined spill (`slice.colorHex`).
    - Selection/hover highlighting from `state.selected.id === corridor.id` / `state.hovered.id === corridor.id` and airport endpoint adjacency against `corridor.minAirportId` / `corridor.maxAirportId` (aligning Canvas2D with WebGL adjacency highlighting).
  - Keep existing `airport.routeCount` pin sizing/color thresholds (`3`, `4`, `6` in `airportsOverlay.ts` and `canvas2dGlobe.ts`) unchanged.
  - `pickEntity` in `src/renderer/math/picking.ts` resolves hover and click hit-testing to `{ type: 'route', id: corridor.id }`, matching the single rendered corridor arc and canonical `laneRank`.

- **R6 (Hover Tooltip, Corridor Inspector & Airport Overview in `src/ui/`):**
  - **Hover tooltip (`GlobeViewport.tsx`):**
    - Two-way corridor (both legs present for active `cabinClass`): primary line `${minAirportId} ↔ ${maxAirportId}`, airline label, and compact per-leg stats for each matching leg (`${orig} → ${dest}: ${boarded}/${seats} · ${LF%}`, appending ` · ${spill} spill` when `spilledDemand > 0`).
    - One-way corridor (single leg matching active `cabinClass`): primary line `${orig} → ${dest}`, airline label, and that single leg's compact stats line.
    - When selected cabin is absent on both legs (e.g., hovered before filter change): primary line uses corridor endpoints (`${minAirportId} ↔ ${maxAirportId}` if both legs exist on the corridor, else `${leg.originAirportId} → ${leg.destinationAirportId}`), airline label, and `"No service in selected cabin."`.
  - **Corridor Inspector (`InspectorDrawer.tsx`):**
    - Header reflects the corridor's structural direction (independent of `cabinClass` filter so headings do not flip when filtering cabins): `${minAirportId} ↔ ${maxAirportId}` when both `forwardLeg` and `reverseLeg` exist, or `${leg.originAirportId} → ${leg.destinationAirportId}` with a `"One-way"` badge when only one leg exists; displays airline name, distance, and `Focus` / `Close` buttons.
    - Endpoint quick-jump buttons render exact labels `${minAirportId}` and `${maxAirportId}` (with `aria-label="Inspect airport ${id}"`) and navigate to the respective airport.
    - Displays `HIDDEN_BY_FILTERS_NOTICE` when `!isRouteVisible(corridor, filters)`.
    - If neither leg offers the active `cabinClass`, render `"No service in selected cabin."`. Otherwise, render one breakdown card per structural leg present (`forwardLeg` and/or `reverseLeg`): if the leg matches the active `cabinClass`, show direction header (`A → B` / `B → A`), seats offered, boarded, load factor, revenue, spilled demand, passenger mix (local, connecting, round-trip, one-way), segment breakdown, and per-cabin metrics when `filters.cabinClass === 'ALL'`; if that single leg lacks the active `cabinClass`, show a compact muted line `${orig} → ${dest}: No service in selected cabin.`.
  - **Airport Overview (`InspectorDrawer.tsx`):**
    - List **all** corridors touching the selected airport (unfiltered by `props.filters`, matching `AirportNodeVM.routeCount` and existing `Served Routes` behavior), grouped by `(airlineId, partnerAirportId)` into one row per corridor (zero duplicate partner rows) and sorted deterministically by `compareUtf16(partnerAirportId)`, then `compareUtf16(airlineId)`.
    - Section heading: `Served Connections (${count})`.
    - For selected airport `X`, orient outbound/inbound relative to `X`: if `corridor.minAirportId === X`, outbound is `forwardLeg` and inbound is `reverseLeg`; else outbound is `reverseLeg` and inbound is `forwardLeg`.
    - Display partner code, airline name, and side-by-side `DEP →` (outbound) and `← ARR` (inbound) compact stats (`boarded/seats · LF%` plus spill indicator when `> 0`, or `—` when absent) using a wrapping 2-column grid sized cleanly for the `w-[min(21rem,calc(100vw-1rem))]` drawer down to `375px` viewports. Clicking a row selects `{ type: 'route', id: corridor.id }`.

- **R7 (Date-Driven Airport Lifecycle Gating in `src/engine/world/resolve.ts`):**
  - Track the latest applicable timeline `'lifecycle'` event's `{ active, year }` in `AirportTimelineAccum`.
  - Compute `dateAvailable = (airport.openedYear === null || currentYear >= airport.openedYear) && (airport.closedYear === null || currentYear < airport.closedYear)` and `baseActive = airport.active && dateAvailable` where `currentYear = Math.floor((startYear * 12 + startMonthIndex + normalizedTurn) / 12)`.
  - Resolve final `active` with chronological date-boundary precedence:
    1. If `delta?.activeOverride !== undefined`, return `delta.activeOverride`.
    2. Else if a timeline `'lifecycle'` event has fired at `hist.activeYear`:
       - If `airport.closedYear !== null && currentYear >= airport.closedYear && airport.closedYear > hist.activeYear`, return `false` (prevents a stale pre-closure reopen from overriding `closedYear`).
       - If `airport.openedYear !== null && currentYear >= airport.openedYear && airport.openedYear > hist.activeYear`, return `baseActive` (allows a scheduled opening strictly after an earlier `lifecycle: false` event).
       - Otherwise return `hist.active` (explicit timeline event on or after a boundary wins, e.g., heritage extension or delayed opening).
    3. Else return `baseActive`.
  - Unopened future airports (`currentYear < openedYear`) and closed legacy airports (`currentYear >= closedYear`) resolve to `active: false` unless explicitly overridden on/after that boundary by timeline or by `activeOverride`, and therefore never enter `paths.ts`, `GlobeViewModel.airports`, either renderer, or `picking.ts`.

- **R8 (Historical Scenario Start Dates in `src/data/codecs.ts`):**
  - Remove the `scenario.startYear < worldSeed.baseYear` rejection from `decodeScenarioSeed` so historical scenarios (e.g., `startYear: 1970`, `1990`) load cleanly against a single canonical `world/` catalog (e.g., `manifest.json` with `baseYear: 2026`).
  - Tighten `scenarioSingletonSchema.startYear` to `z.number().int().min(1900).max(2200)`, returning the existing calm validation message `"Scenario configuration is invalid."` on non-integer, out-of-range, `NaN`, or non-numeric years.
  - Preserve deterministic `foldTimeline` ordering in `resolveEffectiveWorld` (events with dates after the current turn simply do not fire until the simulation reaches them).

## User-Facing Behavior & Copy

- Corridor heading uses `↔` for bidirectional corridors (`GRU ↔ JFK`) and `→` for one-way corridors (`GRU → JFK`) with a concise `"One-way"` badge in the inspector header.
- Inspector endpoint quick-jump button labels: `${minAirportId}` and `${maxAirportId}` (`aria-label="Inspect airport ${id}"`).
- Hover tooltip leg line format: `${orig} → ${dest}: ${boarded}/${seats} · ${LF%}` (plus ` · ${spill} spill` when `spilledDemand > 0`).
- Airport Overview section heading: `Served Connections (${count})`, with side-by-side `DEP →` and `← ARR` columns showing `—` when a direction is absent.
- Missing cabin fallback (tooltip and inspector): `"No service in selected cabin."`.
- Invalid scenario start year copy: `"Scenario configuration is invalid."`.

## Acceptance Criteria

- [ ] **AC1 (Active-Region Pruning & Bit-for-Bit Parity):** `discoverPhysicalPaths` iterates `servedOriginRegions` only and calls `computeOriginBounds` with `servedDestRegions` only; unit test verifies dormant airports/regions trigger zero extra Haversine calls and all existing `tests/engine/demand/**` and Turn 0 / 5 / 11 golden snapshots match bit-for-bit.
- [ ] **AC2 (400-Region / 1,200-Airport / 200-Edge Benchmark):** Deterministic synthetic benchmark resolves cleanly (`ok: true`) with measured un-instrumented Node latency recorded; if `> 500 ms`, unreachable pairs use a zero-allocation scalar path preserving bit-for-bit `totalSystemPotentialDemand` and all invariants.
- [ ] **AC3 (Canonical Bidirectional Corridors & Fanning):** `buildGlobeViewModel` produces exactly one `RouteCorridorVM` per `(airlineId, minAirportId, maxAirportId)` with ID `${airlineId}|${minAirportId}|${maxAirportId}`, canonical `startUnit`/`endUnit`, `forwardLeg`/`reverseLeg`, combined volumes/revenue/spill, bottleneck `loadFactor` (`Math.max`), per-cabin merged bottleneck slices, same-carrier opposite-direction fanning eliminated, multi-carrier `compareUtf16` fanning preserved, `AirportNodeVM.routeCount` equal to unique served corridors, and permutation invariance maintained.
- [ ] **AC4 (Renderer & Picking Parity):** WebGL `routesOverlay.ts` and Canvas2D `canvas2dGlobe.ts` render exactly one arc per visible corridor with volume-scaled width and bottleneck color emphasis, and `pickEntity` returns `{ type: 'route', id: corridor.id }`.
- [ ] **AC5 (Dual-Leg Hover, Inspector & Airport Overview):** Hover tooltip displays two-leg (or single-leg) compact stats; `InspectorDrawer` shows both outbound and return leg breakdowns including per-cabin metrics; Airport Overview groups by `(airlineId, partnerAirportId)` with correctly oriented side-by-side `DEP →` and `← ARR` stats and zero duplicate partner rows.
- [ ] **AC6 (Date-Driven Airport Availability):** `resolveEffectiveWorld` computes `baseActive = airport.active && (openedYear === null || year >= openedYear) && (closedYear === null || year < closedYear)` with chronological date-boundary precedence (`activeOverride` > `closedYear`/`openedYear` strictly newer than last timeline `'lifecycle'` event > last timeline `'lifecycle'` event > `baseActive`), ensuring a stale pre-closure reopen never overrides `closedYear`; inclusive `openedYear` and exclusive `closedYear` boundaries tested; unopened/closed airports are absent from `paths.ts`, `GlobeViewModel.airports`, `GlobeViewModel.bridges`, `GlobeViewModel.routes`, and `pickEntity`.
- [ ] **AC7 (Historical Scenario Start Years):** `decodeScenarioSeed` and `parseWorldDataset` accept valid historical scenarios (`startYear: 1970`, `1990`) against `baseYear: 2026`, reject invalid years (non-integer, `< 1900`, `> 2200`) with calm errors, and `resolveEffectiveWorld` folds only events up to the resolved historical turn date.
- [ ] **AC8 (Verification Gates):** `pnpm run verify` (`lint`, `format:check`, `typecheck`, `test`, `build`, `check:size`, `test:e2e`) exits `0` with `>= 90%` per-file lines/branches coverage preserved on all covered files.

## Verification Plan

- Unit / Simulation: `tests/engine/demand/paths.test.ts`, synthetic 400/1200/200 benchmark in `tests/engine/demand/resolve.test.ts`, `tests/engine/world/resolve.test.ts`, `tests/data/codecs.test.ts`, `tests/data/parseDataset.test.ts`, `tests/data/worldDatasetParity.test.ts`, `tests/renderer/viewModel.test.ts`, `tests/renderer/globe/dataOverlays.test.ts`, `tests/renderer/fallback/canvas2dGlobe.test.ts`, `tests/renderer/math/picking.test.ts`, `tests/ui/App.test.tsx`, `tests/ui/adversarial.test.tsx`.
- E2E / Build: `pnpm run verify` including `e2e/globe.spec.ts` and `e2e/landing.spec.ts`.
