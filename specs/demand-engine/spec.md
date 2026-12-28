# Spec: Two-Graph Aviation Demand Engine

## Goal

Deliver a standalone, 100% pure TypeScript demand engine under `src/engine/demand/` that resolves single-turn (30-day) passenger flow across two interacting graphs (a Region-to-Region Demand Graph and a multi-cabin Airport-to-Airport Route Graph), returning an immutable, UI-ready `DemandSnapshot` with per-cabin boarding, exact integer revenue, load factors, and unmet spillover diagnostics.

## Non-Goals

- Aircraft purchasing, fleet scheduling, weekly departure timestamps, crew, fuel, cashflow, bankruptcy, or AI airline planning.
- UI screens, maps, 3D rendering, or browser storage / save-file migrations (`src/ui/`, `src/renderer/`, `src/persistence/` remain untouched).
- Multi-turn brand memory evolution (marketing spend decay, safety incident updates); the engine consumes per-turn brand memory as typed input.
- Real-world global airport/region datasets (tests use deterministic synthetic worlds and multi-era presets).

## Requirements

- **R1 (Pure Module Boundary, Public Contracts & Input Validation):**
  - Place all implementation under `src/engine/demand/` and re-export all public types, constants, and functions directly from `src/engine/index.ts` (no extra `src/engine/demand/index.ts` barrel).
  - Enforce 100% pure TypeScript: zero imports from `src/ui/`, `src/persistence/`, `src/renderer/`, or browser/DOM APIs; zero `Math.random()` or wall-clock calls; zero mutation of caller inputs; deterministic UTF-16 code-point tie-breaking (`a < b ? -1 : a > b ? 1 : 0`, never `localeCompare`).
  - Canonical turn horizon: `TURN_DURATION_MINUTES = 43_200` (30 days = 1 monthly turn).
  - Public entry point and stage helper signatures:
    - `validateDemandInput(input: DemandEngineInput): { ok: true; normalized: NormalizedDemandInput } | { ok: false; message: string }`
    - `computeDistanceKm(origin: { lat: number; lon: number }, destination: { lat: number; lon: number }): number`
    - `computeOdPotentialDemand(origin: RegionNode, destination: RegionNode, affinity?: RegionAffinity): OdPotentialMarket`
    - `discoverPhysicalPaths(input: NormalizedDemandInput): readonly PhysicalPath[]`
    - `buildCandidateItineraries(paths: readonly PhysicalPath[], input: NormalizedDemandInput): readonly OdCandidateSet[]`
    - `evaluateSegmentChoices(pool: ChoicePoolInput, eraConfig: EraConfig): SegmentChoiceResult`
    - `allocateCapacityWithSpillover(pools: readonly SpilloverPoolInput[], input: NormalizedDemandInput): SpilloverAllocationResult`
    - `resolveDemandTurn(input: DemandEngineInput): DemandEngineResult` where `DemandEngineResult = { ok: true; snapshot: DemandSnapshot } | { ok: false; message: string }`
  - `validateDemandInput` returns calm, player-safe US English `{ ok: false; message }` on any invalid input:
    - Empty or whitespace-only IDs (`id.trim().length === 0`) or duplicate IDs within each collection (`regions`, `airports`, `flightEdges`, `alliances`).
    - Non-finite numbers (`NaN`, `±Infinity`).
    - Invalid coordinates (`lat` outside `[-90, 90]`, `lon` outside `[-180, 180]`).
    - `RegionNode`: `population <= 0`, `gdpPerCapita <= 0`, `seasonalityFactor <= 0`, or `tourismAppeal` / `businessIndex` outside `[0, 1]`.
    - `RegionAffinity`: `regionAId === regionBId`, dangling region ID, duplicate unordered `{ regionAId, regionBId }`, `affinityMultiplier <= 0`, or optional `railCompetitionFactor` / `oneWayShareOverride` outside `[0, 1]`.
    - `AirportNode`: negative `minConnectionMinutes` or `transferFrictionMinutes`.
    - `GroundBridge`: dangling `regionId` or `airportId`, duplicate `(regionId, airportId)`, or negative `travelMinutes` / `transitCost`.
    - `FlightEdge`: `originAirportId === destinationAirportId`, dangling airport ID, empty/whitespace `airlineId`, `frequencyPerTurn <= 0`, `flightMinutes <= 0`, `reliability` / `groundQuality` outside `[0, 1]`, empty `cabins`, duplicate `CabinClass` within `cabins`, non-safe-integer or `<= 0` `seatsOffered` / `fare`, or `quality` outside `[0, 1]`.
    - `RegionalBrandMemory`: empty/whitespace `airlineId`, dangling `regionId`, duplicate `(airlineId, regionId)`, or `awareness` / `reputation` / `ffpLockIn` outside `[0, 1]`. (Any trimmed non-empty `airlineId` is valid even with `0` active flights.)
    - `AllianceGroup`: empty `airlineIds`, empty/whitespace `airlineId`, duplicate `airlineId` within the same alliance, or an `airlineId` appearing in multiple alliances.
    - `EraConfig` overrides: `maxStops` not `1 | 2`, `ultraRemoteDistanceKm <= 0`, `maxCircuityRatio < 1`, `maxElapsedTimeRatio < 1`, `otaAwarenessFloorBudget` / `otaAwarenessFloorLeisure` / `hsrCompetitiveness` outside `[0, 1]`, `hsrMaxDistanceKm < 0`, `minShareCutoff` outside `[0, 0.05]`, `maxSpilloverIterations` not an integer in `1..50`, or `spilloverResidualThreshold < 0`.

- **R2 (Graph Entities, Multi-Cabin Supply & Era Configuration):**
  - Core literal unions & canonical cabin rank:
    - `PassengerSegment = 'budget' | 'leisure' | 'business' | 'first'`
    - `CabinClass = 'economy' | 'premium_economy' | 'business' | 'first'` (`CABIN_RANK`: `0, 1, 2, 3`)
    - `TripType = 'round_trip' | 'one_way'`
  - `DemandEngineInput`:
    - `regions: readonly RegionNode[]`
    - `affinities?: readonly RegionAffinity[]` (defaults to `[]`)
    - `airports: readonly AirportNode[]`
    - `groundBridges: readonly GroundBridge[]`
    - `flightEdges: readonly FlightEdge[]`
    - `brandMemories?: readonly RegionalBrandMemory[]` (defaults to `[]`; omitted `(airlineId, regionId)` pairs use neutral defaults `{ awareness: 1, reputation: 0.5, ffpLockIn: 0 }`)
    - `alliances?: readonly AllianceGroup[]` (defaults to `[]`)
    - `eraConfig?: Partial<EraConfig>` (merged over `DEFAULT_ERA_CONFIG`)
  - Entity shapes and units:
    - `RegionNode`: `{ id, lat, lon, population, gdpPerCapita, tourismAppeal, businessIndex, seasonalityFactor }` (`population` in headcount, `gdpPerCapita` in USD, `tourismAppeal` and `businessIndex` in `[0, 1]`).
    - `RegionAffinity`: `{ regionAId, regionBId, affinityMultiplier, railCompetitionFactor?, oneWayShareOverride? }`.
    - `AirportNode`: `{ id, lat, lon, active, minConnectionMinutes, transferFrictionMinutes }`.
    - `GroundBridge`: `{ regionId, airportId, travelMinutes, transitCost }` (`transitCost` in USD).
    - `CabinOffer`: `{ cabin: CabinClass, seatsOffered: number, fare: number, quality: number }` (`seatsOffered` = total seats offered in that cabin across all departures on this edge during the 30-day turn, positive safe integer `>= 1`; `fare` = one-way USD fare, positive safe integer `>= 1`; `quality` in `[0, 1]`).
    - `FlightEdge`: `{ id, airlineId, originAirportId, destinationAirportId, frequencyPerTurn, flightMinutes, reliability, groundQuality, cabins: readonly CabinOffer[] }` (`frequencyPerTurn` = departures per 30-day turn, `> 0`).
    - `RegionalBrandMemory`: `{ airlineId, regionId, awareness, reputation, ffpLockIn }`.
    - `AllianceGroup`: `{ id, airlineIds: readonly string[] }`.
  - Concrete `DEFAULT_ERA_CONFIG`:
    - `maxStops: 1`
    - `ultraRemoteDistanceKm: 9_000`
    - `maxCircuityRatio: 1.6`
    - `maxElapsedTimeRatio: 2.5`
    - `otaAwarenessFloorBudget: 0.5`
    - `otaAwarenessFloorLeisure: 0.25`
    - `hsrMaxDistanceKm: 800`
    - `hsrCompetitiveness: 0.45`
    - `minShareCutoff: 0.005`
    - `maxSpilloverIterations: 10`
    - `spilloverResidualThreshold: 0.01`

- **R3 (Phase 1 — Supply-Independent Potential Market):**
  - `computeDistanceKm(origin, destination)`: deterministic Haversine great-circle distance (Earth radius `6371` km). If angular separation `< 1e-9` radians (including identical coordinates and antimeridian pairs `(lat, -180)` vs. `(lat, 180)`), return `0`; otherwise return `Math.max(1, Math.round(haversineKm))`.
  - For any ordered Point-of-Sale pair `(originRegion, destinationRegion)` with `originRegion.id !== destinationRegion.id`:
    - Clamp gravity distance below via `effectiveDistanceKm = Math.max(distanceKm, 50)` so zero-distance or ultra-short pairs never divide by zero.
    - Compute total 30-day potential trip demand strictly from supply-independent inputs (`originRegion.population`, `destinationRegion.population`, concave income propensity from `originRegion.gdpPerCapita`, destination `tourismAppeal` + bilateral `businessIndex`, `affinityMultiplier`, destination `seasonalityFactor`, and distance gravity decay). Never inspect flights, airports, or fares.
    - Split total potential demand across the 4 `PassengerSegment`s (shares finite, non-negative, summing to `1.0`) based on `originRegion.gdpPerCapita`, `effectiveDistanceKm`, and corridor business share `businessBalance = (businessSignal + tourismSignal) > 0 ? businessSignal / (businessSignal + tourismSignal) : 0.5`.
    - Split each segment volume into `round_trip` and `one_way` trip volumes using segment default one-way shares (`budget: 0.30`, `leisure: 0.15`, `business: 0.10`, `first: 0.08`, or `affinity.oneWayShareOverride` when provided). Each ordered pair `(A -> B)` and `(B -> A)` is computed independently so directional seasonality and one-way demand yield asymmetric leg flows naturally.

- **R4 (Phase 2 — Reachability-Pruned Physical Paths, Mixed-Cabin Expansion & Round-Trip Pairing):**
  - **Phase 2a (`discoverPhysicalPaths`):**
    - Build active flight adjacency from all `FlightEdge`s whose origin and destination `AirportNode`s have `active === true` (sorted deterministically by UTF-16 `id`). Pure airside connecting hubs do **not** require `GroundBridge`s; `GroundBridge`s are required only at first-leg origin access (`originRegion -> firstAirport`) and last-leg destination egress (`lastAirport -> destinationRegion`).
    - Traverse outward from regions with active bridged airports to discover reachable `(originRegionId, destinationRegionId)` pairs (`originRegionId !== destinationRegionId`) without enumerating unreachable pairs.
    - Enforce cycle-free airport paths (`no repeated airportId`), stop cap (`L <= 2` always; `L = 3` only when `eraConfig.maxStops === 2` or `odDistanceKm >= eraConfig.ultraRemoteDistanceKm`), and protected transfer rules (consecutive legs must share `airlineId` or belong to the same `AllianceGroup`; interline transfers incur an explicit alliance transfer flag/penalty; unrelated transfers are pruned).
    - Compute layover minutes at each intermediate airport as `airport.minConnectionMinutes + airport.transferFrictionMinutes + expectedWaitMinutes(nextLeg.frequencyPerTurn)` where `expectedWaitMinutes(f) = Math.min(360, Math.max(20, (TURN_DURATION_MINUTES / f) * 0.25))`.
    - Compute `idealDirectMinutes(odDistanceKm) = 90 + (odDistanceKm / 800) * 60` (90 min fixed access/terminal/climb baseline + 800 km/h cruise). Discard paths whose total flight distance `> Math.max(odDistanceKm, 100) * eraConfig.maxCircuityRatio` or whose total door-to-door elapsed minutes `> idealDirectMinutes(odDistanceKm) * eraConfig.maxElapsedTimeRatio`.
  - **Phase 2b (`buildCandidateItineraries`):**
    - Keep Phase 2 segment-independent (do not compute segment-specific `DO_NOT_FLY` utilities here).
    - **Canonical Mixed-Cabin Expansion (per target tier `t`):** For each surviving directed `PhysicalPath` and each target `CabinClass` `t` in `['economy', 'premium_economy', 'business', 'first']`, select on each leg the highest available cabin with `CABIN_RANK[c] <= CABIN_RANK[t]` (or the leg's lowest available cabin if all cabins exceed `CABIN_RANK[t]`). Weight per-leg quality and cabin-rank averages by `Math.max(1, legFlightDistanceKm)` so co-located distinct airports (`0` km) never divide `0 / 0`. Compute directed metrics: `airFare = sum(leg.cabin.fare)`, `totalCost = originBridge.transitCost + airFare + destBridge.transitCost`, `elapsedMinutes`, weighted `cabinQuality`, weighted `effectiveCabinRank`, weighted `groundQuality`, `effectiveFrequency = min(leg.frequencyPerTurn)`, `reliability = product(leg.reliability)`, `primaryAirlineId = legs[0].airlineId`, and `baseDisutility = (totalCost / 200) + (elapsedMinutes / 120) + stops * 0.75 + allianceTransfers * 0.4`.
    - **One-Way Candidates:** Deduplicate identical `(outboundLegCabins)` tuples per physical path, keeping the lowest `baseDisutility` (ties broken by ascending `CABIN_RANK[targetCabin]` then UTF-16 `itineraryKey`).
    - **Round-Trip Pairing (before deduplication):** For each outbound directed expansion `O` of target tier `t` on `(A -> B)`, find compatible return directed expansions `R` of the **same target tier `t`** on `(B -> A)` whose legs all belong to `O`'s `primaryAirlineId` or its `AllianceGroup` and are **flight-edge-disjoint** from `O` (zero shared `flightEdgeId`s, guaranteeing every candidate itinerary touches any `(flightEdgeId, cabin)` at most once even on shared-catchment airports). Evaluate pairing _before_ cross-tier deduplication so an all-Economy return flight still matches an outbound `business` target tier `t`. Pick the single best `R` by lowest `R.baseDisutility` (ties broken by ascending UTF-16 return leg-cabin key). Exclude `O` from `round_trip` candidates if no compatible `R` exists. Deduplicate identical `(outboundLegCabins, returnLegCabins)` round-trip tuples per `(outboundPhysicalPath, returnPhysicalPath)` pair using the same tie-breaker (lowest `baseDisutility`, ascending `CABIN_RANK[targetCabin]`, ascending UTF-16 `itineraryKey`).
    - **Round-Trip Combined Metrics:** `airFare = O.airFare + R.airFare` (exact sum of all legs), `totalCost = O.totalCost + R.totalCost`, `elapsedMinutes = O.elapsedMinutes + R.elapsedMinutes`, `isNonStop = (O.stops === 0 && R.stops === 0)`, `averageStops = (O.stops + R.stops) / 2`, `allianceTransfers = O.allianceTransfers + R.allianceTransfers`, `effectiveFrequency = Math.min(O.effectiveFrequency, R.effectiveFrequency)`, `reliability = Math.sqrt(O.reliability * R.reliability)` (per-direction geometric mean), and `Math.max(1, legFlightDistanceKm)`-weighted mean `cabinQuality`, `effectiveCabinRank`, and `groundQuality` across all outbound + return legs.
    - **Canonical `itineraryKey` & Candidate Cap:** Define `itineraryKey = "${tripType}|${originRegionId}>${destinationRegionId}|${targetCabin}|${outboundLegCabinsKey}|${returnLegCabinsKey}"` (where `legCabinsKey` joins `${flightEdgeId}:${cabin}` with `>`, empty string for `one_way` return). Cap retained candidates to `MAX_CANDIDATES_PER_CARRIER_CABIN = 4` per `(originRegionId, destinationRegionId, tripType, primaryAirlineId, targetCabin)` ranked by lowest `baseDisutility` (ties broken by ascending UTF-16 `itineraryKey`).

- **R5 (Phase 3 — Ordered $O(k)$ Brand Awareness Gate):**
  - Look up each candidate's `primaryAirlineId` in the Point-of-Sale `originRegion`'s `RegionalBrandMemory` (neutral default `{ awareness: 1, reputation: 0.5, ffpLockIn: 0 }` when omitted).
  - Apply OTA era relaxation: `effectiveAwareness = Math.max(rawAwareness, otaFloor(segment, eraConfig))` with `budget -> otaAwarenessFloorBudget`, `leisure -> otaAwarenessFloorLeisure`, `business -> 0`, `first -> 0`.
  - Sort distinct `primaryAirlineId`s present in the pool descending by `effectiveAwareness` (ties broken by ascending UTF-16 `airlineId`) into $v_1 \ge \dots \ge v_k$:
    - Emit at most $k$ positive-weight strata: stratum `i` (`1..k`) has weight `v_i - v_{i+1}` (`v_{k+1} = 0`) and includes only candidates with `primaryAirlineId` in `{1..i}` plus `DO_NOT_FLY`.
    - Assign residual weight `1 - v_1` directly to `DO_NOT_FLY`.
  - Apply an unfamiliarity disutility penalty proportional to `(1 - rawAwareness)` to candidate utility inside visible strata.

- **R6 (Phase 4 — Segment-Weighted Nested Logit Choice & Unified Stimulation):**
  - Normalize `round_trip` cost, elapsed time, and alliance transfers by `/ 2` (per-direction basis) so `one_way` and `round_trip` candidates share consistent utility calibration against `DO_NOT_FLY`.
  - Compute finite segment-specific utility $U_s(p)$ for each flight candidate `p`:
    - `budget`: sharp cost disutility; mild time/stop penalty; prefers `economy`.
    - `leisure`: balanced cost, time, directness, and `economy`/`premium_economy` comfort.
    - `business`: dominated by frequency S-curve (`1 / (1 + exp(-k * (freq - f0)))`), non-stop speed, low ground access time, `reliability`, `business` cabin fit, and origin `ffpLockIn`; low price sensitivity.
    - `first`: dominated by `first` cabin fit, `cabinQuality`/`groundQuality`, non-stop speed, `reliability`, and `reputation`; minimal price sensitivity.
  - Compute segment-specific `DO_NOT_FLY` utility $U_s(\text{DNF})$ in Phase 4 from `odDistanceKm`, effective modal rail competition `railFactor = affinity?.railCompetitionFactor ?? (odDistanceKm <= eraConfig.hsrMaxDistanceKm ? eraConfig.hsrCompetitiveness : 0)` (explicit bilateral `0` overrides HSR on island/over-water corridors), and segment baseline willingness-to-travel.
  - Evaluate choice probabilities via a 4-level McFadden GEV Nested Logit hierarchy satisfying $0 < \lambda_{\text{corridor}} \le \lambda_{\text{stop}} \le \lambda_{\text{fly}} \le 1$ (e.g., $\lambda_{\text{corridor}} = 0.35$, $\lambda_{\text{stop}} = 0.65$, $\lambda_{\text{fly}} = 0.85$), using log-sum-exp stabilized inclusive values $IV_g = \lambda_g \ln \sum_{j \in g} \exp(V_j / \lambda_g)$ (preserving $IV = V$ for singleton nests and preventing `NaN`/`Infinity`):
    1. Level 1: `Fly` nest vs. `DO_NOT_FLY` (supply improvements raise $IV_{\text{fly}}$ and organically shift travelers out of `DO_NOT_FLY`).
    2. Level 2 (under `Fly`): `non_stop` (`isNonStop === true`) vs. `connecting`.
    3. Level 3 (under each stop nest): carrier-corridor nest keyed by `(primaryAirlineId, outboundOriginAirportId, outboundDestinationAirportId)` so parallel duplicate flights or added cabins primarily cannibalize that carrier's own nest (**No Clone-Flight Exploit**).
    4. Level 4 (leaves): individual candidate itineraries.
  - **Guarded Ghost Leakage Cutoff:** Using `effectiveCutoff = Math.min(eraConfig.minShareCutoff, 0.25 / flightCandidates.length)`, discard any flight candidate with stratum probability `< effectiveCutoff` (if all flight candidates fall below cutoff while `P(Fly) >= eraConfig.minShareCutoff`, retain the single highest-probability flight candidate). Re-normalize remaining probabilities (including `DO_NOT_FLY`) once; if remaining probability mass is `<= 0`, assign `P(DO_NOT_FLY) = 1`.

- **R7 (Phase 5 — Coupled Capacity Rationing, Spillover Recapture & Bounded Integer Settlement):**
  - Track remaining continuous capacity `remCap[l, c]` initialized to `seatsOffered` for every `(flightEdgeId, cabin)`, saturated set `saturated`, and remaining continuous unplaced demand per `(OD, segment, tripType, awarenessStratum)` pool.
  - Run up to `eraConfig.maxSpilloverIterations` outer passes (returning `iterationsRun = 0` if `0` pools have flight candidates):
    1. Evaluate Phase 4 over each active pool's remaining unplaced demand using only candidates containing no `(l, c)` in `saturated` (always keeping `DO_NOT_FLY`); commit `DO_NOT_FLY` share permanently for that pass.
    2. **Inner Coupled Bottleneck Resolution (prevents phantom spill on unsaturated legs):** Starting with `activeItins` = all itineraries with tentative demand `> 0`:
       - While any `(l, c)` has `activeLoad[l, c] > remCap[l, c] + 1e-9`:
         - Find the global minimum overflow ratio `rMin = min_{(l, c) overflowing} (remCap[l, c] / activeLoad[l, c])`.
         - Identify all `(l*, c*)` overflowing legs with `remCap[l*, c*] / activeLoad[l*, c*] <= rMin + 1e-12`.
         - For every itinerary in `activeItins` touching at least one tightest bottleneck leg `(l*, c*)`: permanently commit `accepted = tentative * rMin` onto all its `(l, c)` legs (decrementing `remCap[l, c]`), return `spilled = tentative * (1 - rMin)` to its pool's next-pass unplaced demand, attribute `spilled / m` to each of its `m` touched `(l*, c*)` bottleneck legs for `flightCabins.spilledDemand`, and remove the itinerary from `activeItins`.
         - Unconditionally set `remCap[l*, c*] = 0` and mark every `(l*, c*)` in the tightest bottleneck set as `saturated`.
       - Commit `100%` of every remaining itinerary in `activeItins` onto its `(l, c)` legs (zero spill on unsaturated legs); then for every `(l, c)`, clamp `remCap[l, c] = Math.max(0, remCap[l, c])`, and if `remCap[l, c] <= 1e-9`, set `remCap[l, c] = 0` and mark `(l, c)` as `saturated`.
    3. Stop early if no `(l, c)` overflowed during the pass or total remaining unplaced demand across all pools `< eraConfig.spilloverResidualThreshold`.
  - Route any post-loop unplaced demand to `DO_NOT_FLY` and record it in `diagnostics.residualSpill`.
  - **Constrained Integer Settlement (Flow-Conserving):**
    - Group continuous committed trips by `(originRegionId, destinationRegionId, segment, tripType)` pool. If floating-point summation yields `poolContinuousCommitted > poolPotentialDemand`, scale that pool's itinerary committed values proportionally by `poolPotentialDemand / poolContinuousCommitted` before flooring so `sum(baseInt) <= poolTargetInt` holds unconditionally. Then compute `poolTargetInt = Math.min(Math.floor(poolPotentialDemand), Math.floor(poolContinuousCommitted))` and floor each itinerary `baseInt = Math.floor(itinContinuousCommitted)`, giving pool remainder budget `poolBudget = Math.max(0, poolTargetInt - sum(baseInt))`.
    - Run a single deterministic largest-remainder pass over all itineraries with `fractionalPart > 0`, ordered by `(fractionalPart DESC, itineraryKey ASC)`: grant `+1` trip iff the itinerary's pool still has `poolBudget >= 1` **and** every `(flightEdgeId, cabin)` leg touched by the itinerary has `usedSeats[l, c] + 1 <= seatsOffered[l, c]` (exact because flight-edge-disjoint round-trips touch every `(flightEdgeId, cabin)` at most once). Decrement `poolBudget` and increment `usedSeats[l, c]` on each grant.
    - Guarantees exact whole-passenger round-trip and connecting coupling, `0 <= passengersBoarded <= seatsOffered` on every `(flightEdgeId, cabin)`, `odMarkets.boardedDemand <= odMarkets.potentialDemand`, and exact integer revenue `passengersBoarded * cabin.fare`.

- **R8 (UI-Ready `DemandSnapshot` Output):**
  - Return plain, immutable, JSON-serializable objects and arrays:
    - `flightCabins: readonly FlightCabinSnapshot[]` — one entry per `(flightEdgeId, cabin)` in `input.flightEdges`, sorted by `(flightEdgeId ASC, CABIN_RANK[cabin] ASC)`:
      - `{ flightEdgeId, airlineId, originAirportId, destinationAirportId, cabin, seatsOffered, passengersBoarded, localPassengers, connectingPassengers, roundTripPassengers, oneWayPassengers, passengersBySegment: Record<PassengerSegment, number>, loadFactor, revenue, spilledDemand }`.
      - `localPassengers` counts boarded passengers for whom this leg's direction (`outbound` or `return`) is a 0-stop flight; `connectingPassengers` counts those for whom this leg's direction has `>= 1` stop (`localPassengers + connectingPassengers === passengersBoarded`).
      - `loadFactor = passengersBoarded / seatsOffered` (finite in `[0, 1]`, since `seatsOffered >= 1`).
      - `revenue = passengersBoarded * cabin.fare` (exact integer).
      - `spilledDemand` = non-negative finite bottleneck spill attributed to this `(flightEdgeId, cabin)` (`0` whenever the cabin did not saturate).
    - `odMarkets: readonly OdMarketSnapshot[]` — one entry per ordered `(originRegionId, destinationRegionId)` pair with `>= 1` surviving outbound physical path after Phase 2 pruning, sorted by `(originRegionId ASC, destinationRegionId ASC)`:
      - `{ originRegionId, destinationRegionId, distanceKm, potentialDemand, boardedDemand, doNotFlyDemand, spilledDemand, directShare, connectingShare, bySegment: Record<PassengerSegment, OdSegmentSnapshot>, airlineShares: readonly AirlineShareSnapshot[] }`.
      - `OdSegmentSnapshot`: `{ potentialDemand, boardedDemand, doNotFlyDemand, spilledDemand }`.
      - `AirlineShareSnapshot`: `{ airlineId, boardedDemand, marketShare }` (one entry per distinct `primaryAirlineId` with `>= 1` candidate itinerary on that OD market, sorted by `airlineId ASC`, attributed to `primaryAirlineId` for alliance itineraries; `0` boarded/share when unboarded).
      - `boardedDemand` is the exact settled integer trip count; `doNotFlyDemand = potentialDemand - boardedDemand` (`>= 0`, absorbing `DO_NOT_FLY` choices, unserved `round_trip` pools lacking returns, residual spill, and ungranted integer remainders); `spilledDemand = Math.max(0, unconstrainedPass1FlyDemand - continuousCommittedFlyDemand) + capBlockedIntegerRemainders` (computed identically at both `OdSegmentSnapshot` and `OdMarketSnapshot` levels, where `capBlockedIntegerRemainders = sum_pool (poolTargetInt - poolSettledInt)` counts only largest-remainder grants blocked by `seatsOffered`—strictly `0` whenever no capacity constraint binds, and never double-counted across passes).
      - `directShare` (`isNonStop === true`), `connectingShare` (`isNonStop === false`), and `airlineShares[i].marketShare` divide by `boardedDemand` when `boardedDemand > 0`, else `0`.
    - `regionAirlines: readonly RegionAirlineSnapshot[]` — one entry per `(regionId, airlineId)` observed in either `brandMemories` or `originPassengersBoarded > 0`, sorted by `(regionId ASC, airlineId ASC)`:
      - `{ regionId, airlineId, originPassengersBoarded, marketShare, awareness, reputation, ffpLockIn }` where `originPassengersBoarded` counts settled Point-of-Sale originating integer trips attributed to `primaryAirlineId`, and `marketShare = regionTotalBoarded > 0 ? originPassengersBoarded / regionTotalBoarded : 0`.
    - `diagnostics: DemandDiagnostics`:
      - `{ totalSystemPotentialDemand, reachablePotentialDemand, evaluatedOdPairs, reachablePaths, candidateItineraries, iterationsRun, residualSpill, totalBoardedTrips, totalDoNotFlyDemand }` where `totalSystemPotentialDemand` sums `computeOdPotentialDemand` over all ordered distinct region pairs in `input.regions`, `reachablePotentialDemand` sums `odMarkets[i].potentialDemand`, `reachablePaths` counts surviving directed physical paths after Phase 2a pruning, and `reachablePotentialDemand === totalBoardedTrips + totalDoNotFlyDemand` (within floating-point tolerance `1e-9`).

## User-Facing Behavior & Copy

- No UI components change in this feature.
- Validation error messages returned in `{ ok: false, message }` must be concise, calm US English with zero internal error codes or stack traces.

## Acceptance Criteria

- [ ] **AC1 (Input Validation & Purity):** `validateDemandInput` and `resolveDemandTurn` reject malformed inputs (whitespace/duplicate IDs, invalid coordinates/ranges, self-loops, self-affinities, dangling region/airport refs, duplicate cabins, invalid `seatsOffered`/`fare`, empty/duplicate/multi-alliance airline memberships, invalid `EraConfig`) with calm `{ ok: false, message }` without mutating input objects, and produce identical outputs across repeated calls.
- [ ] **AC2 (Supply-Independent Potential Demand):** `computeDistanceKm` handles identical and antimeridian coordinates cleanly (`0` km), and `computeOdPotentialDemand` produces identical potential demand regardless of active routes/fares, handles `tourismAppeal = businessIndex = 0` safely, responds smoothly to population, GDP, tourism/business indices, bilateral affinity, seasonality, and distance, and splits into 4 segments and `round_trip`/`one_way` shares summing to total volume.
- [ ] **AC3 (Pruned Pathfinding, Pure Hubs, Mixed-Cabin & Round-Trip Pairing):** `discoverPhysicalPaths` and `buildCandidateItineraries` allow pure connecting hubs without `GroundBridge`s, skip unreachable OD pairs, enforce era stop limits, circuity/time caps, online/alliance transfer rules, frequency-based layover time, canonical mixed-cabin expansion with exact sum-of-legs fares and `Math.max(1, legFlightDistanceKm)`-weighted quality (no `NaN` on co-located airports), and flight-edge-disjoint same-airline/alliance round-trip pairing before deduplication (so an outbound `business` leg pairs with an all-Economy return flight while one-way-only carriers and overlapping-catchment same-edge loops are excluded from `round_trip` pools).
- [ ] **AC4 (Ordered Brand Awareness & OTA Relaxation):** A monopoly carrier with `40%` origin awareness never exceeds `40%` share of `business`/`first` demand (leaving `>= 60%` in `DO_NOT_FLY`), `budget`/`leisure` visibility relaxes via `eraConfig` OTA floors, and unfamiliar carriers incur disutility compared to high-awareness equals.
- [ ] **AC5 (Nested Logit Behavioral Invariants):**
  - **No Winner-Take-All:** Close competitors split share smoothly (neither hits `100%`).
  - **No Clone-Flight Exploit:** Splitting one carrier's flight into duplicate parallel edges yields sharply diminishing marginal share vs. a rival.
  - **No Monopoly Price Gouging:** Escalating fares on a monopoly route shifts demand smoothly into `DO_NOT_FLY` (approaching `0` boarded at absurd fares).
  - **No Ghost Leakage (with Fragmented-Market Guard):** Poor paths below `effectiveCutoff` receive `0` flow, while fragmented competitive markets with many equal itineraries do not collapse to `100%` `DO_NOT_FLY` or produce `NaN`.
  - **Catchment Neutrality, Rail Overrides & Stimulation:** Secondary-airport LCCs capture `budget`/`leisure` while central high-frequency service retains `business`; explicit `railCompetitionFactor: 0` disables HSR on short over-water corridors; launching the first non-stop or lowering fares grows boarded trips via `IV_fly` without altering Phase 1 potential demand.
- [ ] **AC6 (Coupled Spillover, Zero Phantom Spill, Integer Conservation & Asymmetric Occupancy):**
  - Coupled bottleneck resolution prevents unsaturated legs from throttling local passengers or reporting phantom `spilledDemand`, unconditionally saturates tightest bottleneck legs and post-commit exact-fill legs (`remCap <= 1e-9`) so Pass 2 never produces negative `rMin` or zombie capacity, and redistributes spilled pax to uncrowded cabins, rival carriers, alternate airports, or `DO_NOT_FLY`.
  - Constrained integer settlement never over-boards beyond `seatsOffered` OR pool continuous demand (even with dozens of tiny fractional itineraries on an empty jet), preserves coupled round-trip and connecting integrity, reports `odMarkets.spilledDemand === 0` whenever no capacity constraint binds, and maintains `reachablePotentialDemand === totalBoardedTrips + totalDoNotFlyDemand`.
  - Asymmetric one-way/seasonal demand and hub flows yield different load factors on `A -> B` vs. `B -> A` while round-trip passengers hold balanced seats in both directions.
  - **No Double-Counted Hub Traffic:** Adding a connecting hub with spokes unlocks existing thin OD demand while keeping `diagnostics.totalSystemPotentialDemand` strictly unchanged.
- [ ] **AC7 (UI-Ready Snapshot & Scale Verification):** `DemandSnapshot` exposes exact integer revenue (`passengersBoarded * fare`), finite `loadFactor` in `[0, 1]`, local/connecting/trip-type/segment breakdowns, non-double-counted `odMarkets.spilledDemand`, and `regionAirlines` summaries; a synthetic multi-hub network (`25` regions, `35` airports, `120` multi-cabin flight edges, `6` airlines) resolves deterministically with bounded `diagnostics` counts and completes within CI-safe runtime guard (`< 1500 ms` under `v8` coverage; `< 250 ms` uninstrumented target).
- [ ] **AC8 (Quality Gates & Coverage):** `src/engine/**` maintains `>= 90%` line and branch coverage, zero source comments, `@/` imports only, strict TypeScript, and all repository gates (`lint`, `format:check`, `typecheck`, `test`, `build`, `check:size`, `test:e2e`) exit `0`.

## Verification Plan

- Unit & Property Tests: Vitest suites under `tests/engine/demand/` covering input validation, Phase 1 potential demand, Phase 2a pruned pathfinding, Phase 2b mixed-cabin expansion & round-trip pairing, Phase 3–4 ordered awareness & nested logit invariants, Phase 5 coupled bottleneck spillover & constrained integer settlement, and end-to-end `DemandSnapshot` + multi-hub scale tests (`>= 90%` lines/branches on `src/engine/**`).
- Full Pipeline Gates: `pnpm run lint`, `pnpm run format:check`, `pnpm run typecheck`, `pnpm run test`, `pnpm run build`, `pnpm run check:size`, `pnpm run test:e2e`.
