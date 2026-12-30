# Decisions: Multi-Era Scaling, Bidirectional Corridors & Date-Driven Airports

## D1: Replace `RouteArcVM` with `RouteCorridorVM` on `GlobeViewModel.routes`

- **Context:** Keeping a separate `corridors` array alongside legacy directed `RouteArcVM` entries would duplicate view-model memory, picking geometry, and overlay logic.
- **Decision:** Replace `RouteArcVM` with `RouteCorridorVM` directly in `GlobeViewModel.routes` and `GlobeViewModel.routesById` using canonical ID `` `${airlineId}|${minAirportId}|${maxAirportId}` ``.
- **Alternatives Rejected:** Additive `corridors` field keeping directed `RouteArcVM` entries in `routes`.
- **Trade-offs:** All renderer and UI consumers update together, eliminating duplicated state and guaranteeing render/pick/UI parity.

## D2: Combine Date Availability as `airport.active && dateAvailable`

- **Context:** An airport record carries a boolean `active` seed flag, nullable `openedYear`/`closedYear` bounds, and optional `timeline.json` `'lifecycle'` events (e.g., temporary closures/reopens).
- **Decision:** Compute `baseActive = airport.active && dateAvailable`, then apply `campaign.activeOverride` first; otherwise, compare the latest applicable timeline `'lifecycle'` event's year against `closedYear`/`openedYear` so a boundary strictly after the last lifecycle event (`closedYear > hist.activeYear` -> `false`; `openedYear > hist.activeYear` -> `baseActive`) takes effect, while explicit lifecycle events on or after a boundary win.
- **Alternatives Rejected:** Letting `dateAvailable` override `airport.active = false` whenever years are non-null (would unexpectedly activate permanently disabled airports); letting any historical lifecycle event unconditionally override later `closedYear` bounds (a stale temporary reopen in `1982` would silently keep a `2010`-closed airport open forever).
- **Trade-offs:** Seed records that are permanently disabled remain off unless explicitly overridden by a timeline `'lifecycle'` event (with no later `closedYear` or `openedYear`) or campaign `activeOverride`.

## D3: Benchmark First Before Modifying `potential.ts` / `resolve.ts`

- **Context:** `computePotentialMarkets` runs `computeOdPotentialDemand` over $R \times (R - 1)$ ordered region pairs to preserve exact `totalSystemPotentialDemand`, though it already skips storing unreachable OD entries in `reachablePotentialByOd`.
- **Decision:** Run a synthetic 400-region / 1,200-airport / 200-edge benchmark first. Only if un-instrumented Node latency exceeds `500 ms`, add a zero-allocation scalar `computeOdPotentialTotal` helper for unreachable pairs so `totalSystemPotentialDemand` and golden Turn 0 / 5 / 11 snapshots remain bit-for-bit identical.
- **Alternatives Rejected:** Introducing an arbitrary minimum-demand pruning threshold that would drop pairs and break exact `totalSystemPotentialDemand` conservation and golden snapshots.
- **Trade-offs:** Preserves full mathematical parity and avoids premature optimization when latency is already well within budget.

## D4: Allow `startYear < worldSeed.baseYear` with Bounded Year Range

- **Context:** `decodeScenarioSeed` previously rejected any scenario with `startYear < worldSeed.baseYear`, blocking historical scenarios (e.g., `1970`, `1990`) against a single canonical `world/` catalog with `baseYear: 2026`.
- **Decision:** Remove the `startYear < worldSeed.baseYear` check and constrain `startYear` to integer `[1900, 2200]` in `scenarioSingletonSchema`.
- **Alternatives Rejected:** Maintaining separate duplicated `world/` directories per era (causes drift and maintenance burden).
- **Trade-offs:** Future timeline events relative to a historical start date stay dormant until reached; historical world baselines rely on future era/timeline data authoring.
