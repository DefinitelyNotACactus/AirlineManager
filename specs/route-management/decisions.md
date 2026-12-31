# Decisions: Route Management, Home-Base Connected Graphs, Pricing, Granular Service & Turn Cashflow

## D1: Home-Base-Anchored Connected Graph per Airframe Instead of Timetables or Flight Banks

- **Context:** Assigning an aircraft to `GRU <-> REC` and `GIG <-> NAT` without a connecting leg causes aircraft teleportation, while full time-of-day departure/arrival timetables add heavy UI and engine complexity. Decoupled airport flight banks lose per-tail accountability.
- **Decision:** Give every `AirframeInstance` a `homeBaseAirportId` and enforce two undirected-graph invariants per airframe: every `'active'` route must lie in the `'active'` connected component of `homeBaseAirportId`, and every route (`'active'` or `'paused'`) must lie in the full connected component of `homeBaseAirportId`. Removing a bridge route previews and atomically prunes unreachable routes (and auto-pauses active routes left bridged only by paused routes); pausing a bridge route cascades pause to orphaned active routes.
- **Alternatives Rejected:** (1) Time-of-day slot timetables; (2) Airport flight banks decoupled from airframes; (3) Blocking bridge deletion/pause instead of previewing and cascading.
- **Trade-offs:** Preserves 1-to-1 physical tail accountability for range, runway, utilization, and maintenance while keeping route creation as simple `A <-> B` (or triangular `A -> B -> C -> A`) legs.

## D2: Unified 600-Hour (`36_000`-Minute) Airframe Utilization Budget and Integer Frequencies

- **Context:** PR #15 introduced `MAX_UTILIZATION_HOURS_PER_TURN = 480` and allowed fractional `frequencyPerTurn`, whereas turn-based route scheduling models whole flights per turn and a higher 20 h/day ceiling (`36_000` minutes per 30-day turn) for intensive narrowbody/long-haul rotations.
- **Decision:** Unify `MAX_UTILIZATION_HOURS_PER_TURN = 600` (`MAX_AIRFRAME_UTILIZATION_MINUTES = 36_000`) across `fleet/config.ts`, `fleet/restrictions.ts`, `fleet/lifecycle.ts`, and `routes/utilization.ts`, deducting `computeBlockMinutes(distanceKm, cruiseSpeedKts) * (directionMode === 'round_trip' ? 2 : 1) * frequencyPerTurn` for `'active'` routes only (`'paused'` routes consume `0`), and enforce positive safe integer `frequencyPerTurn >= 1` across validation, commands, and persistence.
- **Alternatives Rejected:** (1) Maintaining two conflicting caps (`480h` in `restrictions.ts` vs. `600h` in `routes/`); (2) Arbitrary max-route-count caps; (3) Allowing fractional `frequencyPerTurn` in persisted state.
- **Trade-offs:** Requires updating the existing PR #15 fractional-frequency and 480h-cap boundary tests, in exchange for a single consistent utilization contract.

## D3: Granular Per-Route, Per-Cabin Onboard Amenities (`'free' | 'unavailable'`) Separate from `CabinTemplate`

- **Context:** `CabinTemplate` (PR #15) models installed aircraft hardware (`wifi`, `power`, `ife`, seat geometry), whereas airlines vary catering and comfort items by haul length and cabin class.
- **Decision:** Keep `computeCabinQuality` (`src/engine/fleet/cabin.ts`) as pure hardware quality, store a per-cabin matrix of 7 `OnboardServiceItem`s toggled as `'free' | 'unavailable'` on each `RouteAssignment`, blend haul- and cabin-weighted `onboardServiceScore` into projected `CabinOffer.quality` (with haul-dependent service weight `0.15 / 0.22 / 0.30`), and charge per-boarded-passenger variable costs per flown leg.
- **Alternatives Rejected:** (1) Baking catering into `CabinTemplate`; (2) Adding `'paid'` ancillary pricing in this milestone; (3) Airline-level Service Profile presets (deferred to the UI spec).
- **Trade-offs:** `'free' | 'unavailable'` leaves room for `'paid'` later without breaking existing schemas while keeping `src/engine/fleet/cabin.ts` untouched.

## D4: Optional Distance-Referenced, Exploit-Free Cargo Price Elasticity in `resolveCargoTurn`

- **Context:** PR #15's `resolveCargoTurn` allocates cargo demand purely by capacity, reliability, and flight time. Introducing `cargoRevenue = carriedTons * cargoRatePerTon` with price-inelastic demand—or with a naive `max(f_i)` market factor—would allow monopoly gouging or multi-edge cheap-decoy exploits for unbounded revenue.
- **Decision:** Add optional `cargoRatePerTon?: number` to `CargoEdge` and apply distance-referenced elasticity (`referenceRate = 400 + 0.45 * distanceKm`, elasticity `1.8 > 1`, discount boost cap `1.35`) in `resolveCargoTurn` using a base-weight-averaged market factor `sum(normBase_i * f_i) / sum(normBase_i)` and squared price-factor share weights `normBase_i * f_i^2`, while preserving bit-for-bit PR #15 behavior when `cargoRatePerTon` is omitted on all candidate edges.
- **Alternatives Rejected:** (1) Price-inelastic cargo demand with an arbitrary price cap; (2) `Math.max(f_i)` market factor (vulnerable to tiny-decoy + huge-overpriced-freighter exploits); (3) Rewriting cargo demand into a full nested logit model in this milestone.
- **Trade-offs:** By Cauchy-Schwarz, `allocatedTons_k <= basePotentialTons * f_k` holds unconditionally for every edge `k`, guaranteeing both monopoly and multi-edge overpricing drive revenue toward `0`, cheaper carriers win share, and exact OD ton conservation holds without breaking PR #15 cargo tests.

## D5: Keep `RouteAssignment.fares`, Add `resolveSimulationTurn` Alongside `advanceTurn`, and Update Schema v2 In Place

- **Context:** PR #15 already shipped `RouteAssignment.fares`, `advanceTurn(state, fleetContext?) -> SimulationState` (used by `src/ui/App.tsx`), and `CURRENT_SCHEMA_VERSION = 2` with zero production player saves.
- **Decision:** Preserve the existing `fares` and `groundQuality` field names on `RouteAssignment`; keep `advanceTurn` backwards-compatible while adding `resolveSimulationTurn(state, resolvedWorld, options?)` for the full closed-loop demand + cargo + fleet + cashflow pipeline; add `cashByAirline` to `SimulationState`; and update `src/persistence/schema.ts` in place at `CURRENT_SCHEMA_VERSION = 2`.
- **Alternatives Rejected:** (1) Renaming `fares` to `faresByCabin` across PR #15 files; (2) Breaking `advanceTurn`'s return type and forcing premature `src/ui/App.tsx` rewrites; (3) Bumping to schema `v3` with throwaway migration code.
- **Trade-offs:** Zero UI churn and zero dead migration code while giving the upcoming UI spec a clean, single closed-loop turn API.
