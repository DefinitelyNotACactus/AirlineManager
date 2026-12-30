# Tasks: Multi-Era Scaling, Bidirectional Corridors & Date-Driven Airports

Status values: `pending` | `in_progress` | `split` | `done`

## T1: Prune dormant regions in demand path discovery

- **Status:** `done`
- **Scope:** `src/engine/demand/paths.ts`, `tests/engine/demand/paths.test.ts`
- **Covers:** AC1
- **Done When:** `buildPathGraphIndex` derives sorted `servedOriginRegions` (bridged regions linked to active airports in `outgoingEdgesByAirport`) and `servedDestRegions` (bridged regions linked to active airports appearing as `destinationAirportId` on an active edge), `discoverPhysicalPaths` iterates `servedOriginRegions` and passes `servedDestRegions` into `computeOriginBounds`, dormant-region pruning tests pass, existing demand tests and Turn 0 / 5 / 11 golden snapshots match bit-for-bit, and `pnpm run verify:fast` passes.
- **Handoff Notes:** Replaced `bridgedRegions` in `PathGraphIndex` (`src/engine/demand/paths.ts`) with UTF-16-sorted `servedOriginRegions` and `servedDestRegions` (populated strictly from active-to-active edges and `incomingAirportIds`). Verified by Implementer (`verify:fast` 38/38 files, 461/461 tests; `paths.ts` 99.07% lines / 97.32% branches) and independent Verifier (3 extra adversarial tests, 31/31 in `paths.test.ts`, 0 blockers).

## T2: Benchmark 400-region / 1,200-airport / 200-edge demand turn and optimize only if > 500 ms

- **Status:** `done`
- **Scope:** `tests/engine/demand/resolve.test.ts` (and `src/engine/demand/potential.ts`, `src/engine/demand/resolve.ts` only if benchmark exceeds 500 ms)
- **Covers:** AC2
- **Done When:** Deterministic synthetic 400-region / 1,200-airport / 200-edge (~30–60 active airports) benchmark runs and records un-instrumented Node latency (`vitest run --no-coverage`) and informational `heapUsed` delta in handoff notes (no wall-clock assertion inside CI/coverage tests); if `> 500 ms`, `computeOdPotentialTotal` avoids unreachable `bySegment` allocations while preserving bit-for-bit `totalSystemPotentialDemand` and golden Turn 0 / 5 / 11 snapshots; `pnpm run verify:fast` passes.
- **Handoff Notes:** Un-instrumented `vitest run --no-coverage` on 400-region / 1,200-airport / 200-edge hub-and-spoke fixture (45 active airports, 300 OD pairs, 4 iterations) averaged `490.70 ms` (peak `530.00 ms`, heap delta `+18.9..+26.9 MB`). Extracted `computeTotalDemandFromDistance` + zero-allocation `computeOdPotentialTotal` in `src/engine/demand/potential.ts` and skipped `bySegment` / empty-affinity key allocations in `src/engine/demand/resolve.ts`, reducing latency to `392.36 ms` mean (385.76–401.37 ms; heap delta ~`+27.0 MB` informational). Verified by Implementer (`verify:fast` 38/38 files, 465/465 tests) and Verifier (added unreachable-pair affinity test; 13/13 in `resolve.test.ts`, 0 blockers).

## T3: Gate airport availability from openedYear and closedYear in world resolution

- **Status:** `done`
- **Scope:** `src/engine/world/resolve.ts`, `tests/engine/world/resolve.test.ts`
- **Covers:** AC6
- **Done When:** `resolveEffectiveWorld` tracks the latest timeline `'lifecycle'` event's `year` in `AirportTimelineAccum`, derives `dateAvailable = (openedYear === null || year >= openedYear) && (closedYear === null || year < closedYear)` and `baseActive = airport.active && dateAvailable`, applies chronological date-boundary precedence (`activeOverride` > strictly later `closedYear`/`openedYear` > latest timeline `'lifecycle'` > `baseActive`); invalid test fixture dates in `tests/engine/world/resolve.test.ts` are updated; inclusive `openedYear`, exclusive `closedYear`, same-year `openedYear === closedYear`, stale pre-closure reopen vs `closedYear`, heritage extension after `closedYear`, and `activeOverride` precedence tests pass; `pnpm run verify:fast` passes.
- **Handoff Notes:** Added `activeYear?: number` to `AirportTimelineAccum` and pure `resolveAirportActive` in `src/engine/world/resolve.ts` (checking `activeOverride`, then `closedYear > activeYear` → `false`, then `openedYear > activeYear` → `baseActive`, else `histActive`, else `baseActive`). Updated `JFK` test fixture (`1948..2050`). Verified by Implementer (`verify:fast` 38/38 files, 468/468 tests; `resolve.ts` 100% lines / 96.83% branches) and Verifier (added mid-year/same-year/active=false test; 16/16 passing, 0 blockers).

## T4: Support historical scenario start years in dataset codecs

- **Status:** `done`
- **Scope:** `src/data/codecs.ts`, `tests/data/codecs.test.ts`, `tests/data/parseDataset.test.ts`
- **Covers:** AC7
- **Done When:** `decodeScenarioSeed` removes the `scenario.startYear < worldSeed.baseYear` rejection; `scenarioSingletonSchema.startYear` validates integer `[1900, 2200]` with calm error messages; tests verify `startYear: 1970` and `1990` decode cleanly against `baseYear: 2026`, invalid years fail calmly, and `resolveEffectiveWorld` folds only events up to the resolved historical turn date; `pnpm run verify:fast` passes.
- **Handoff Notes:** Removed `scenario.startYear < worldSeed.baseYear` from `decodeScenarioSeed` and tightened `scenarioSingletonSchema.startYear` to `z.number().int().min(1900).max(2200)` in `src/data/codecs.ts` (returning `"Scenario configuration is invalid."` on encode and decode). Verified by Implementer (`verify:fast` 38/38 files, 471/471 tests; `codecs.ts` 96% lines / 94.63% branches) and Verifier (added non-finite/non-numeric/encode-bounds test; 13/13 in `codecs.test.ts`, 0 blockers).

## T5: Replace RouteArcVM with canonical bidirectional RouteCorridorVM

- **Status:** `done`
- **Scope:** `src/renderer/types.ts`, `src/renderer/viewModel.ts`, `tests/renderer/viewModel.test.ts`, plus mechanical compile-preserving field/type swaps (`RouteArcVM` → `RouteCorridorVM`, `originAirportId`/`destinationAirportId` → `minAirportId`/`maxAirportId`) in `src/renderer/globe/overlays/routesOverlay.ts`, `src/renderer/fallback/canvas2dGlobe.ts`, `src/ui/GlobeViewport.tsx`, `src/ui/InspectorDrawer.tsx`, `src/ui/App.tsx`, `tests/renderer/globe/dataOverlays.test.ts`, `tests/renderer/fallback/canvas2dGlobe.test.ts`, `tests/ui/App.test.tsx`, and `tests/ui/adversarial.test.tsx`
- **Covers:** AC3, AC6 (view-model exclusion of date-gated airports)
- **Done When:** `RouteCorridorVM` and `RouteLegVM` replace `RouteArcVM` in `GlobeViewModel.routes`/`routesById` with ID `${airlineId}|${minAirportId}|${maxAirportId}`, canonical `startUnit`/`endUnit`, `forwardLeg`/`reverseLeg`, same-direction multi-edge summing (including `passengersBySegment`, per-cabin sums, recomputed `colorHex`), cross-direction bottleneck `loadFactor` (`Math.max`), airline-only `compareUtf16` lane fanning, corridor-based `AirportNodeVM.routeCount`, `resolveLegSlice`, date-gated inactive-airport exclusion tests, and updated `tests/renderer/viewModel.test.ts` (`r-ab`/`r-ba` fanning and lookups), `tests/renderer/globe/dataOverlays.test.ts`, `tests/renderer/fallback/canvas2dGlobe.test.ts` (`route.originAirportId` → `route.minAirportId`), `tests/ui/App.test.tsx` (incl. `route.id` selection lookup at line 521), and `tests/ui/adversarial.test.tsx` compile and pass `pnpm run verify:fast`.
- **Handoff Notes:** Replaced `RouteArcVM` with `RouteCorridorVM` and `RouteLegVM` in `src/renderer/types.ts` and implemented canonical corridor grouping, single-edge fast path + multi-edge/bidirectional merging (same-direction sum, cross-direction `Math.max` bottleneck LF), airline-only `compareUtf16` lane fanning, corridor `routeCount`, and `resolveLegSlice` in `src/renderer/viewModel.ts`, plus mechanical consumer/test swaps. Verified by Implementer (`verify:fast` 38/38 files, 476/476 tests; `viewModel.ts` 98.38% lines / 92.22% branches) and Verifier (added reverse-only multi-edge/disjoint-cabin/zero-seat/bottleneck-color test; 18/18 in `viewModel.test.ts`, 0 blockers).

## T6: Ensure single-arc volume/bottleneck rendering and picking parity

- **Status:** `done`
- **Scope:** `src/renderer/globe/overlays/routesOverlay.ts`, `src/renderer/fallback/canvas2dGlobe.ts`, `tests/renderer/globe/dataOverlays.test.ts`, `tests/renderer/fallback/canvas2dGlobe.test.ts`, `tests/renderer/math/picking.test.ts`
- **Covers:** AC4
- **Done When:** Both WebGL and Canvas2D render exactly one arc per visible corridor with width scaled by combined `seatsOffered` (Canvas2D updated from fixed widths to `Math.min(1, seatsOffered / 20_000)` parity scaling) and color driven by bottleneck `loadFactor` + combined `spilledDemand`, Canvas2D matches WebGL airport-endpoint adjacency highlighting (`minAirportId`/`maxAirportId`), existing `routeCount` pin thresholds (`3`, `4`, `6`) remain unchanged, `pickEntity` returns `{ type: 'route', id: corridor.id }` and ignores inactive airports, and `pnpm run verify:fast` passes.
- **Handoff Notes:** Updated `drawRouteArc`/`drawRoutesLayer` in `src/renderer/fallback/canvas2dGlobe.ts` for WebGL parity (`volumeFactor = Math.min(1, seatsOffered / 20_000)`, `lineWidth = 1.2 + volumeFactor * 1.4`, spilled alpha `0.92`/`0.78`, `minAirportId`/`maxAirportId` adjacency boosts); confirmed `routesOverlay.ts`, `picking.ts`, and `airportsOverlay.ts` thresholds (`3`, `4`, `6`) unchanged. Verified by Implementer (`verify:fast` 38/38 files, 480/480 tests) and Verifier (added zero-spill bottleneck/cap/hover/`openedYear` corridor unpickable tests; 43/43 passing, 0 blockers).

## T7: Implement dual-leg hover tooltip, corridor inspector, and grouped airport overview

- **Status:** `done`
- **Scope:** `src/ui/GlobeViewport.tsx`, `src/ui/InspectorDrawer.tsx`, `src/ui/hudCopy.ts`, `tests/ui/App.test.tsx`, `tests/ui/adversarial.test.tsx` (regression run on `e2e/globe.spec.ts` via `pnpm run verify`)
- **Covers:** AC5, AC8
- **Done When:** Hover tooltip shows compact two-leg (or single-leg) stats and `"No service in selected cabin."` when absent; `InspectorDrawer` renders structural corridor header (`↔` vs `→` + `"One-way"` badge), endpoint jump buttons (`${minAirportId}`, `${maxAirportId}`), hidden notice, and per-leg breakdowns including per-cabin metrics when `cabinClass === 'ALL'`; Airport Overview lists unfiltered `Served Connections (${count})` grouped by `(airlineId, partnerAirportId)` with correctly oriented wrapping `DEP →` and `← ARR` columns and zero duplicate partner rows; unit tests cover dual-leg, one-way, missing-cabin, orientation, and `375px` layout expectations; full `pnpm run verify` (including `e2e/globe.spec.ts` regression) exits `0`.
- **Handoff Notes:** Added `NO_SERVICE_IN_CABIN_NOTICE` (`src/ui/hudCopy.ts`), dual-leg/one-way/missing-cabin hover tooltip (`src/ui/GlobeViewport.tsx`), structural corridor inspector with `By Cabin` metrics + asymmetric fallback, and unfiltered `Served Connections` 2-column grouped Airport Overview (`src/ui/InspectorDrawer.tsx`). Verified by independent Verifier (0 blockers, 4 nits) and unit tests (37/37 in `App.test.tsx` + `adversarial.test.tsx`).
