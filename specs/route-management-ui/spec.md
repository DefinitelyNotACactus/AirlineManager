# Spec: Route management UI

## Goal

Let players open round trips from the dock or globe, manage individual assignments and see their financial results after advancing a turn.

## Non-Goals

- Purchasing, retrofits, additional fleet grants, changing an established base, timetables, new one-way services, paid service controls and reusable presets.
- Changing settlement, save schemas, renderer dependencies or adding cargo-only map layers.

## Requirements

### R1. Settle and display one turn

- Keep bootstrap demand resolution for map context only. On Next Turn call `resolveSimulationTurn(currentState, currentWorld)` once. On failure show the existing turn error without changing state, results, world or storage. Adapt App's injectable resolver tests to distinguish bootstrap from settlement.
- On success batch the returned state, newly resolved world (returned turn and delta), demand and cargo snapshots and financials. For settled map traffic pair the demand snapshot with the exact pre-turn fleet flight edges from `projectFleetToFlightEdges`, replacing scenario edges in the view input only. Keep this traffic fixed through route commands until the next settlement.
- TopBar shows current player cash (missing balance means zero). Label passenger revenue and net income from the player's byAirline summary, plus summed byRoute player boardings and tons, as last-turn results. Use zero for absent activity after settlement. Before settlement, including reload, show dashes for results. Never persist snapshots or advance on load.

### R2. Launch, navigate and save

- Replace the Routes dock preview with **View Routes** and **Create New Route**. Each opens a centered, named modal over the globe. Trap focus, block background input including Next Turn, scroll inside small viewports and restore focus to the opener on close. Escape closes only the top layer (warning before editor/table, then existing HUD order). Back retains compatible draft values, changing upstream choices resets dependent inputs. Close discards drafts.
- All commands run against current state and world as required by their signatures. Only commit successful results, once, via App and `saveGame`. Preserve the form and show actionable inline errors on rejection. Storage failure keeps the successful session change with a visible unsaved warning, including inside the overlay. Apply the same persistence policy to turns.

### R3. Inspect assignments

- List every player assignment by assignmentId, including paused and parallel services. Show current status, named endpoints with direction, airframe identifier, model, base, weekly departures (round trips for round-trip service), and single-leg `computeBlockMinutes` as hours and minutes. Show an empty state with Create New Route. Missing model or endpoint data yields dashes for derived values and disables affected actions while retaining deletion.
- Join last-turn financials by assignmentId. Show boarded passengers, carried tons, combined revenue, service cost and gross contribution. Calculate load as total boarded divided by total offered seats across matching flight cabins (assignment ID and return suffix), flag any positive spill. Show dashes for unavailable or inapplicable metrics including zero seat denominators. Keep historical values through edits and pauses, invalidate row history for every removed ID until next settlement even if an ID is reused. Keep map and airline totals intact.
- Selecting endpoints closes the table and focuses the globe on the pair via existing camera controls, even without a rendered corridor. Use endpoint coordinates and fall back to origin for antipodes.

### R4. Manage a route

- Edit opens a populated service form. Save through `updateRoute` and return to the table. Preserve endpoints, aircraft, status, direction, service mode, ground quality and untouched data. Support existing one-way and passenger-only services. Show exact weekly equivalents, preserving nonmultiples of four until frequency is explicitly changed.
- Use `pauseRoute`, `resumeRoute` and `deleteRoute`. Preview pause with `previewRoutePause` and confirm any additional pauses by count. Preview deletion with `previewRouteRemoval` and use `formatRouteRemovalPreviewMessage` for orphan or auto-pause impact. Confirm every deletion. Cancel changes nothing. Refresh all affected rows from returned state. Failed resume leaves the route paused.

### R5. Choose airports

- Dock creation starts with two distinct active airports. Use a pure engine helper for assignment counts and regional statistics. Compare player assignment counts touching each (both statuses) and airport-wide boarded/spilled totals from AirportNodeVM. For each distinct region linked via groundBridges show population, outbound OD potential summed over destinations, and player awareness, reputation and market share from regionAirlines. Label bootstrap traffic as preview, settled traffic as last turn and missing data with dashes.
- In the airport Inspector, **Choose Destination** pins the active origin. Accept a different active airport via globe or a new keyboard-accessible Inspector select listing active destinations by airport code and name. Invalid picks retain the origin with guidance. Cancel, clearing selection or advancing a turn resets pairing.
- Match unordered endpoints across player assignments only. Zero matches offers **Create New Route** starting at aircraft with locked endpoints. One offers **Manage Route** opening edit. Multiple opens a filtered table via **Manage Routes**. Dock creation permits parallel assignments subject to engine validation.

### R6. Select aircraft and base

- List active player-owned (ownerId) airframes with positive remaining minutes from `computeAirframeUtilization`. Explain empty fleet or no availability, with Back or Close. Show base and reachable airports via `getReachableAirports` on that aircraft's active assignments. Require `canConnectRouteToAirframe` (either endpoint reachable).
- For an unbased aircraft offer **Assign Home Base** at either endpoint. Stage `rebaseAirframe` without orphan clearing on a temporary state. Commit only together with successful creation. Disable incompatible choices with reasons using shared engine checks for range, both runways, authority, cabin compatibility, connectivity and minimum weekly capacity. Final command validation remains authoritative.

### R7. Configure and open

- New assignments use round_trip and both for passenger/combi, cargo for freighters. Default to one weekly rotation. In pure engine helpers convert positive whole weekly counts to four times that per turn. Maximum weekly count is floor(remaining minutes / block minutes for four rotations) via `computeRouteBlockMinutes` using actual direction and excluding the edited assignment from utilization. Disable creation at zero. Paused edits reserve no time and may exceed current availability until resume.
- Require positive safe integer fares per seated cabin and cargo rate per ton for cargo-capable modes. Start new prices blank. Hide irrelevant controls. Offer all seven ONBOARD_SERVICE_ITEMS per seated passenger cabin as free or unavailable, initially unavailable.
- For valid creation drafts update a per-turn estimate on each change using R8. Hide stale estimates on invalid input. **Confirm & Open Route** applies `createRoute` to the staged state. Replace the form in place with corridor, aircraft, weekly frequency and Done. Preserve the dialog bounding box at unchanged viewport size. Prevent duplicate submission.

### R8. Estimate without settlement

- In a pure engine helper project the draft assignment alone using existing passenger and cargo edge projectors. For each direction sum current snapshot OD potentialDemand from origin catchment regions to destination catchment regions, counting each distinct ordered region pair once. Allocate proportionally to cabin capacity (load = min(1, potential / offered seats)). Use zero for absent markets or seats. Estimate cargo at half projected ton capacity per leg. Sum both legs.
- Multiply unrounded cabin boardings by fares and `computePerPassengerServiceCost` respectively for passenger revenue and service cost. Add estimated tons times rate to revenue. Gross contribution equals total revenue less service cost. Show passengers, aggregate load, revenue, service cost and contribution as ordered ranges center ± 20% of absolute center. Clamp passengers to offered seats and load to 0–100%. Round only for display. Omit passenger metrics for freighters. Label assumptions including half-full cargo, no competition or price response and exclusion of operating costs.

### R9. Make a first route playable

- Populate maxRunwayFt for GRU, GIG and BSB in the static airport table from documented airport or aeronautical publications. Record sources, round meters to nearest foot, update manifest attribution and bump datasetVersion and DEFAULT_DATASET_VERSION together to world-prototype-2026.12.2. Retain existing mismatch notices and load behavior. Preserve unknown-runway rejection elsewhere. Suggest GRU–GIG in the airport step and flag missing runway data before aircraft selection.
- On fresh default campaign initialization grant one active, owned, unbased A320neo to the resolved player via a pure engine factory using the shipped a320neo model and buildDefaultCabinTemplate. Follow order allocation IDs and counters, zero age and hours, order and delivery at the grant turn, full condition, no cash change or backlog. No automatic base or assignment. If model or template unavailable keep the empty fleet with guidance.
- Leave loaded saves intact, including empty ones. For an existing default save at any turn with no airframes, templates or assignments, no queued units and both fleet counters at one, offer an explicit **Add Starter Aircraft** in the empty aircraft step using the same factory and normal save policy. This standalone grant survives wizard cancellation. Never offer a repeat grant.

## User-Facing Behavior & Copy

Use concise US English, shared formatters and airport codes or names. Keep opaque assignment keys, diagnostic codes and raw exceptions out of messages. Distinguish route gross contribution from airline net income.

## Acceptance Criteria

- [ ] **AC1:** Successful turns update player-only results and matching traffic. Failed turns preserve state. Reload restores cash and assignments without invented results.
- [ ] **AC2:** Dock, keyboard navigation and both map entry paths work, including reverse, paused and multiple matches.
- [ ] **AC3:** The table displays independent assignment results and focuses missing corridors. Edit, cascade cancellation, confirmation and failed resume preserve the specified data.
- [ ] **AC4:** Aircraft checks, staged base, weekly limits, cabin controls and bounded estimates work for passenger, combi and freighter cases. Canceled or rejected route drafts persist no route or base.
- [ ] **AC5:** One submission opens one route with unchanged dialog dimensions. Save failure is visible. Full verification passes.
- [ ] **AC6:** A fresh default game can fly GRU–GIG without fixtures. Reload never duplicates a grant and loaded saves receive no automatic changes.

## Verification Plan

- Engine and Solid tests cover R1–R8 including boundary values, empty campaigns, missing records, competing airlines, storage errors and legacy edits.
- Playwright starts with clean storage against the shipped default dataset. Create, measure confirmation, advance, inspect financials, pause and reload. Run pnpm run verify including bundle budgets and browser tests before merge.
