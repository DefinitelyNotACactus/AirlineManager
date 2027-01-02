# Tasks: Route management UI

Status values: `pending` | `in_progress` | `split` | `done`

Run pnpm run verify:fast per task and pnpm run verify before merge.

## T1: Source runway data

- **Status:** `done`
- **Scope:** public/data/{manifest.json,world/airports.json}, src/engine/world/types.ts, tests/engine/world/resolve.test.ts, tests/data
- **Covers:** R9, AC6
- **Done When:** Version pin and parity tests agree. Shipped GRU, GIG and BSB pass runway checks for the A320neo. Unknown runways still fail.
- **Handoff Notes:** `airports.json` and `manifest.json` now cover GRU, GIG and BSB with DECEA sources. `DEFAULT_DATASET_VERSION` and parity tests match 2026.12.2.

## T2: Build starter fleet

- **Status:** `done`
- **Scope:** src/engine/fleet, tests/engine
- **Covers:** R9, AC6
- **Done When:** Factory tests verify template, ownership, counters, missing model and existing fleet safeguards.
- **Handoff Notes:** `fleet/starter.ts` exports `grantStarterAircraft(state, world)` via `@/engine`. Returns null when ineligible. Orders and grants share `formatAirframeId`.

## T3: Initialize fresh campaigns

- **Status:** `done`
- **Scope:** src/ui/App.tsx, tests/ui/App.test.tsx
- **Covers:** R9, AC6
- **Done When:** Default initialization grants once, loaded saves remain unchanged and persistence round-trips.
- **Handoff Notes:** `App.tsx` grants on fresh sessions and saves only to an empty slot on startup. `App.test.tsx` covers reload, older datasets, fallback and storage failure. Clear stale write warnings on successful turn saves in T4.

## T4: Settle Next Turn

- **Status:** `done`
- **Scope:** src/ui/App.tsx, tests/ui/App.test.tsx
- **Covers:** R1, AC1
- **Done When:** Test resolver failure, save failure, world rollover and matching projected edges.
- **Handoff Notes:** `App.tsx` separates bootstrap `demandResolver` from `turnResolver`. `lastTurn()` keeps settlement snapshots and matching pre-turn flight edges. Updated both App and adversarial tests. T18 must replace outdated preview traffic expectations.

## T5: Replace preview KPIs

- **Status:** `done`
- **Scope:** src/ui/{App,TopBar}.tsx, tests/ui
- **Covers:** R1, AC1
- **Done When:** Assert player filtering, zero, loss and unavailable states across reload.
- **Handoff Notes:** `App.tsx` supplies player cash and last-turn totals to `TopBar.tsx`. `kpi-net-income` replaces `kpi-profit-loss` and preview debt is removed. Update both responsive and bootstrap assertions in `e2e/globe.spec.ts` at T18.

## T6: Build dock and dialog navigation

- **Status:** `done`
- **Scope:** src/ui/{App,BottomDock}.tsx, src/ui/routes, tests/ui
- **Covers:** R2, AC2
- **Done When:** Both launchers open named workspaces with tested keyboard order, focus and inert background.
- **Handoff Notes:** `BottomDock.tsx` launches both actions. `App.tsx` owns the workspace and opener, and `RouteDialog.tsx` handles focus and dismissal. T18 should update the old dock preview assertion.

## T7: Derive assignment rows

- **Status:** `done`
- **Scope:** src/engine/routes, tests/engine
- **Covers:** R3, AC3
- **Done When:** Test joins, directional load, spill, missing data, parallel and paused services.
- **Handoff Notes:** `@/engine` exports `deriveAssignmentRows(fleet, world, lastTurn?, invalidatedAssignmentIds?)` and `WEEKS_PER_TURN`. Use `hasRequiredRouteData` for resume and edit. Invalidate all removed IDs until settlement.

## T8: Display the route table

- **Status:** `done`
- **Scope:** src/ui/routes, src/ui/App.tsx, tests/ui
- **Covers:** R3, AC3
- **Done When:** Test row formatting, empty state and focus without corridor geometry.
- **Handoff Notes:** `RouteTable.tsx` renders `App.tsx` route rows and requests camera focus from coordinates. `formatters.ts` adds `formatDecimal` and `formatBlockTime`. Extend the table for T9 actions.

## T9: Commit route actions

- **Status:** `done`
- **Scope:** src/ui/App.tsx, src/ui/routes, tests/ui
- **Covers:** R2, R4, AC3
- **Done When:** Pause, resume and delete tests cover cascade prompts, cancellation, rejection, storage failure and deleted ID reuse from a lagging saved counter.
- **Handoff Notes:** `App.tsx` commits successful commands and invalidates removed IDs until settlement.
  `RouteTable.tsx` exposes row actions. `RouteDialog.tsx` keeps warnings visible above the scrolling table.

## T10: Check aircraft and weekly limits

- **Status:** `done`
- **Scope:** src/engine/{routes,fleet}, tests/engine
- **Covers:** R6–R7, AC4
- **Done When:** Test shared eligibility, staged rebase, both directions, edit exclusion and exact utilization boundaries.
- **Handoff Notes:** `eligibility.ts` exports `preflightRouteEligibility` for staged base and route checks. `utilization.ts` exports `weeklyFrequencyToPerTurn` and `computeMaxWeeklyRouteFrequency` via `@/engine`.

## T11: Calculate route estimates

- **Status:** `done`
- **Scope:** src/engine/routes, tests/engine
- **Covers:** R8, AC4
- **Done When:** Test known totals, saturation, zero capacity, negative range ordering and no state mutation.
- **Handoff Notes:** `estimate.ts` exports `estimateRoute(fleet, assignment, snapshot, world)` via `@/engine`. Passenger ranges are null only for cargo services. Estimates use half of projected cargo capacity.

## T11b: Aggregate airport statistics

- **Status:** `done`
- **Scope:** src/engine/routes, tests/engine
- **Covers:** R5, AC2
- **Done When:** Tests verify counts by player and status, distinct bridged regions, outbound OD sums and missing regional data.
- **Handoff Notes:** `@/engine` exports `deriveAirportRouteStatistics` for player counts and distinct bridged regions. Pair with `AirportNodeVM` for airport traffic.

## T12: Select airports

- **Status:** `done`
- **Scope:** src/ui/routes, tests/ui
- **Covers:** R5, AC2
- **Done When:** Dock picker tests cover distinct active airports, missing runways and regional stats.
- **Handoff Notes:** `AirportStep.tsx` shows regional and traffic statistics in the App creation dialog. Selecting the current destination as origin swaps the endpoints.

## T13: Select airframe and stage base

- **Status:** `done`
- **Scope:** src/ui/routes, src/ui/App.tsx, tests/ui
- **Covers:** R6, R9, AC4, AC6
- **Done When:** Test filtering, rejection reasons, cancel and explicit starter grant on eligible turn-zero and later saves.
- **Handoff Notes:** `AircraftStep.tsx` stages a base in App `routeSetup`. Explicit starter grants persist independently. Supply both initial endpoints to `AirportStep.tsx` together.

## T14: Configure services

- **Status:** `done`
- **Scope:** src/ui/routes, tests/ui
- **Covers:** R7–R8, AC4
- **Done When:** Test role-specific inputs, bounds, seven toggles and live estimate refresh.
- **Handoff Notes:** `ServiceStep.tsx` uses `resolveServiceMode` from the engine. App preserves compatible drafts across Back and clears them on aircraft or pair changes. T15 handles the confirmation callback.

## T15: Open and confirm

- **Status:** `done`
- **Scope:** src/ui/routes, src/ui/App.tsx, tests/ui
- **Covers:** R2, R7, AC5
- **Done When:** Test atomic base and route commit, retry, single submission and confirmation summary.
- **Handoff Notes:** `App.tsx` applies `createRoute` to staged state and persists once. `RouteOpenedSummary.tsx` focuses Done on mount. Rejections retain the form.

## T16: Edit existing services

- **Status:** `done`
- **Scope:** src/ui/routes, tests/ui
- **Covers:** R4, AC3
- **Done When:** Verify update patches preserve legacy values and paused state, with errors retaining edits.
- **Handoff Notes:** `RouteTable` opens the shared `ServiceStep` editor via App. `updateRoute` retains paused status, exact frequencies and untouched cabin settings.

## T17: Connect Inspector pairing

- **Status:** `done`
- **Scope:** src/ui/{App,InspectorDrawer}.tsx, src/ui/routes, tests/ui
- **Covers:** R5, AC2
- **Done When:** Build and test keyboard destination selection, pin, reset, reverse matches, multi-match filtering and locked wizard entry.
- **Handoff Notes:** `InspectorDrawer.tsx` supports keyboard and globe destination selection. `App.tsx` uses `pairMatches` for the action label and target, with locked creation endpoints.

## T18: Exercise the shipped campaign

- **Status:** `done`
- **Scope:** e2e/globe.spec.ts, affected e2e HUD assertions
- **Covers:** AC1–AC6
- **Done When:** Playwright creates GRU–GIG, compares dialog bounds, advances, checks results, pauses and reloads without console errors.
- **Handoff Notes:** `e2e/globe.spec.ts` covers GRU–GIG creation, full dialog bounds, settlement, pause and reload. Wizard steps restore keyboard focus in both directions.
